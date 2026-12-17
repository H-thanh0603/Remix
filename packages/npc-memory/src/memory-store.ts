import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  bufferToFloat32,
  cosineSimilarity,
  embedTextLocal,
  float32ToBuffer,
} from './embeddings.js';

export type MemoryKind = 'observation' | 'reflection' | 'plan';

export interface MemoryRecord {
  id: number;
  npcId: string;
  playerId: string;
  kind: MemoryKind;
  content: string;
  importance: number; // 1..10
  createdAt: number;
  lastAccessedAt: number;
  turn: number;
  score?: number;
}

export interface RetrieveOptions {
  npcId: string;
  playerId: string;
  query: string;
  limit?: number;
  scope?: 'persistent_per_player' | 'shared_world' | 'ephemeral';
  alphaRecency?: number;
  betaImportance?: number;
  gammaRelevance?: number;
}

export interface ReflectionResult {
  triggered: boolean;
  reflection?: MemoryRecord;
  plan?: MemoryRecord;
}

/**
 * Stanford Generative Agents Memory Store backed by per-world isolated SQLite file
 * (SQLite-vec Float32 blob vector storage).
 * Implements: Memory Stream -> Reflection -> Planning.
 */
export class WorldMemoryStore {
  private readonly db: DatabaseSync;
  private closed = false;
  private readonly reflectionThreshold: number;

  constructor(dbPath: string = ':memory:', reflectionThreshold = 22) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.reflectionThreshold = reflectionThreshold;
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS memory_stream (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        npc_id TEXT NOT NULL,
        player_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('observation', 'reflection', 'plan')),
        content TEXT NOT NULL,
        importance INTEGER NOT NULL DEFAULT 5,
        embedding BLOB NOT NULL,
        created_at INTEGER NOT NULL,
        last_accessed_at INTEGER NOT NULL,
        turn INTEGER NOT NULL DEFAULT 0,
        reflected INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_mem_npc_player ON memory_stream(npc_id, player_id, kind);
      CREATE TABLE IF NOT EXISTS npc_plans (
        npc_id TEXT NOT NULL,
        player_id TEXT NOT NULL,
        current_plan TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (npc_id, player_id)
      );
    `);
  }

  addMemory(params: {
    npcId: string;
    playerId: string;
    kind: MemoryKind;
    content: string;
    importance?: number;
    turn?: number;
    scope?: 'persistent_per_player' | 'shared_world' | 'ephemeral';
  }): MemoryRecord {
    const scopePlayer = params.scope === 'shared_world' ? '__shared__' : params.playerId;
    const importance = Math.max(1, Math.min(10, Math.round(params.importance ?? 5)));
    const now = Date.now();
    const vec = embedTextLocal(params.content);
    const blob = float32ToBuffer(vec);

    const stmt = this.db.prepare(`
      INSERT INTO memory_stream (npc_id, player_id, kind, content, importance, embedding, created_at, last_accessed_at, turn)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const info = stmt.run(
      params.npcId,
      scopePlayer,
      params.kind,
      params.content,
      importance,
      blob,
      now,
      now,
      params.turn ?? 0
    );

    return {
      id: Number(info.lastInsertRowid),
      npcId: params.npcId,
      playerId: scopePlayer,
      kind: params.kind,
      content: params.content,
      importance,
      createdAt: now,
      lastAccessedAt: now,
      turn: params.turn ?? 0,
    };
  }

  /**
   * Retrieve top-K memories using Generative Agents composite score:
   * score = α * recency + β * importance + γ * relevance
   */
  retrieve(options: RetrieveOptions): MemoryRecord[] {
    const scopePlayer = options.scope === 'shared_world' ? '__shared__' : options.playerId;
    const limit = options.limit ?? 6;
    const alpha = options.alphaRecency ?? 0.3;
    const beta = options.betaImportance ?? 0.25;
    const gamma = options.gammaRelevance ?? 0.45;

    const rows = this.db
      .prepare(
        `SELECT id, npc_id, player_id, kind, content, importance, embedding, created_at, last_accessed_at, turn
         FROM memory_stream
         WHERE npc_id = ? AND (player_id = ? OR player_id = '__shared__')
         ORDER BY created_at DESC
         LIMIT 200`
      )
      .all(options.npcId, scopePlayer) as Array<{
      id: number;
      npc_id: string;
      player_id: string;
      kind: MemoryKind;
      content: string;
      importance: number;
      embedding: Uint8Array;
      created_at: number;
      last_accessed_at: number;
      turn: number;
    }>;

    if (rows.length === 0) return [];

    const queryVec = embedTextLocal(options.query);
    const now = Date.now();

    const scored: MemoryRecord[] = rows.map((r) => {
      const hoursAgo = Math.max(0, (now - r.last_accessed_at) / 3_600_000);
      const recency = Math.pow(0.95, hoursAgo);
      const importanceNorm = r.importance / 10;
      const emb = bufferToFloat32(r.embedding);
      const relevance = Math.max(0, (cosineSimilarity(queryVec, emb) + 1) / 2);
      const kindBonus = r.kind === 'reflection' ? 0.08 : r.kind === 'plan' ? 0.05 : 0;
      const score = alpha * recency + beta * importanceNorm + gamma * relevance + kindBonus;
      return {
        id: r.id,
        npcId: r.npc_id,
        playerId: r.player_id,
        kind: r.kind,
        content: r.content,
        importance: r.importance,
        createdAt: r.created_at,
        lastAccessedAt: r.last_accessed_at,
        turn: r.turn,
        score: Number(score.toFixed(4)),
      };
    });

    scored.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    const top = scored.slice(0, limit);

    // Update last_accessed_at for retrieved memories
    const updateStmt = this.db.prepare('UPDATE memory_stream SET last_accessed_at = ? WHERE id = ?');
    for (const item of top) {
      updateStmt.run(now, item.id);
    }

    return top;
  }

  /**
   * Generative Agents Reflection + Planning step.
   * Fires automatically once unreflected observation importance sum exceeds threshold.
   */
  maybeReflectAndPlan(params: {
    npcId: string;
    npcName: string;
    playerId: string;
    trust: number;
    turn: number;
    scope?: 'persistent_per_player' | 'shared_world' | 'ephemeral';
  }): ReflectionResult {
    const scopePlayer = params.scope === 'shared_world' ? '__shared__' : params.playerId;

    const unreflected = this.db
      .prepare(
        `SELECT id, content, importance FROM memory_stream
         WHERE npc_id = ? AND player_id = ? AND kind = 'observation' AND reflected = 0
         ORDER BY created_at ASC`
      )
      .all(params.npcId, scopePlayer) as Array<{ id: number; content: string; importance: number }>;

    const importanceSum = unreflected.reduce((acc, row) => acc + row.importance, 0);
    if (importanceSum < this.reflectionThreshold || unreflected.length < 2) {
      return { triggered: false };
    }

    const highlights = unreflected.slice(-4).map((u) => u.content).join(' | ');
    const stance =
      params.trust >= 30
        ? 'tin tưởng người chơi và sẵn sàng hé lộ sự thật quan trọng'
        : params.trust <= -10
        ? 'đề phòng cao độ vì cảm thấy bị dồn ép hoặc nghi ngờ'
        : 'cẩn trọng quan sát thái độ của người chơi';

    const reflectionContent = `[Phản chiếu của ${params.npcName}]: Sau ${unreflected.length} lượt tương tác (niềm tin ${params.trust}), tôi nhận ra người chơi đang truy sâu vào các chi tiết: ${highlights.slice(0, 220)}. Hiện tại tôi ${stance}.`;

    const planContent =
      params.trust >= 30
        ? `Kế hoạch: Hỗ trợ người chơi với manh mối rõ ràng nhất trong lần nói chuyện tiếp theo.`
        : params.trust <= -10
        ? `Kế hoạch: Giữ kín bí mật, trả lời ngắn gọn và đánh lạc hướng câu hỏi.`
        : `Kế hoạch: Thử thách xem người chơi đã nắm được bằng chứng thực sự hay chưa.`;

    const reflection = this.addMemory({
      npcId: params.npcId,
      playerId: scopePlayer,
      kind: 'reflection',
      content: reflectionContent,
      importance: 8,
      turn: params.turn,
      scope: params.scope,
    });

    const plan = this.addMemory({
      npcId: params.npcId,
      playerId: scopePlayer,
      kind: 'plan',
      content: planContent,
      importance: 7,
      turn: params.turn,
      scope: params.scope,
    });

    this.db
      .prepare(
        `INSERT INTO npc_plans (npc_id, player_id, current_plan, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(npc_id, player_id) DO UPDATE SET current_plan = excluded.current_plan, updated_at = excluded.updated_at`
      )
      .run(params.npcId, scopePlayer, planContent, Date.now());

    const markStmt = this.db.prepare('UPDATE memory_stream SET reflected = 1 WHERE id = ?');
    for (const row of unreflected) {
      markStmt.run(row.id);
    }

    return { triggered: true, reflection, plan };
  }

  getCurrentPlan(npcId: string, playerId: string): string | null {
    const row = this.db
      .prepare("SELECT current_plan FROM npc_plans WHERE npc_id = ? AND (player_id = ? OR player_id = '__shared__') LIMIT 1")
      .get(npcId, playerId) as { current_plan: string } | undefined;
    return row?.current_plan ?? null;
  }

  getAllMemoriesForNpc(npcId: string, playerId: string, limit = 30): MemoryRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, npc_id, player_id, kind, content, importance, created_at, last_accessed_at, turn
         FROM memory_stream
         WHERE npc_id = ? AND (player_id = ? OR player_id = '__shared__')
         ORDER BY id DESC
         LIMIT ?`
      )
      .all(npcId, playerId, limit) as Array<{
      id: number;
      npc_id: string;
      player_id: string;
      kind: MemoryKind;
      content: string;
      importance: number;
      created_at: number;
      last_accessed_at: number;
      turn: number;
    }>;

    return rows.map((r) => ({
      id: r.id,
      npcId: r.npc_id,
      playerId: r.player_id,
      kind: r.kind,
      content: r.content,
      importance: r.importance,
      createdAt: r.created_at,
      lastAccessedAt: r.last_accessed_at,
      turn: r.turn,
    }));
  }

  close(): void {
    if (!this.closed) {
      this.db.close();
      this.closed = true;
    }
  }
}

/**
 * Isolated per-world SQLite DB pool: 1 World Instance = 1 independent SQLite DB file.
 */
export class WorldMemoryManager {
  private readonly stores = new Map<string, WorldMemoryStore>();

  constructor(private readonly baseDir: string | ':memory:' = ':memory:') {}

  getStore(worldId: string): WorldMemoryStore {
    let store = this.stores.get(worldId);
    if (!store) {
      const safeId = worldId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const dbPath =
        this.baseDir === ':memory:'
          ? ':memory:'
          : path.join(this.baseDir, 'worlds_memory', `${safeId}.sqlite`);
      store = new WorldMemoryStore(dbPath);
      this.stores.set(worldId, store);
    }
    return store;
  }

  closeAll(): void {
    for (const store of this.stores.values()) {
      store.close();
    }
    this.stores.clear();
  }
}
