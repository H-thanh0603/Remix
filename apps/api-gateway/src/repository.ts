import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  CYBER_HEIST_01_PRESET,
  DALAT_CAFE_1990_PRESET,
  STARSHIP_2150_REMIX_PRESET,
  VerseWorldDSL,
} from '@verseloom/verse-dsl';
import { RemixGraphStore, RevenueSplitShare, WorldCommit } from '@verseloom/remix-graph';

export interface WorldRecord {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  style: string;
  genre: string;
  authorId: string;
  authorName: string;
  commitHash: string;
  parentWorldId: string | null;
  playCount: number;
  likeCount: number;
  remixCount: number;
  tags: string[];
  createdAt: number;
  dsl: VerseWorldDSL;
}

export interface TipLedgerEntry {
  id: string;
  worldId: string;
  commitHash: string;
  tipperName: string;
  grossAmountUsd: number;
  splits: RevenueSplitShare[];
  createdAt: number;
}

export interface UserProfile {
  id: string;
  name: string;
  plan: 'free' | 'creator_pro';
  worldsCreatedThisMonth: number;
  monthlyQuota: number;
  totalEarnedUsd: number;
}

export class GatewayRepository {
  private readonly db: DatabaseSync;
  public readonly remixGraph: RemixGraphStore;
  private closed = false;

  constructor(dataDir: string | ':memory:' = ':memory:') {
    if (dataDir === ':memory:') {
      this.db = new DatabaseSync(':memory:');
      this.remixGraph = new RemixGraphStore(':memory:');
    } else {
      fs.mkdirSync(dataDir, { recursive: true });
      this.db = new DatabaseSync(path.join(dataDir, 'gateway.sqlite'));
      this.remixGraph = new RemixGraphStore(path.join(dataDir, 'remix_graph.sqlite'));
    }
    this.initSchema();
    this.seedDefaults();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS worlds (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        subtitle TEXT NOT NULL,
        description TEXT NOT NULL,
        style TEXT NOT NULL,
        genre TEXT NOT NULL,
        author_id TEXT NOT NULL,
        author_name TEXT NOT NULL,
        commit_hash TEXT NOT NULL,
        parent_world_id TEXT,
        play_count INTEGER NOT NULL DEFAULT 0,
        like_count INTEGER NOT NULL DEFAULT 0,
        remix_count INTEGER NOT NULL DEFAULT 0,
        tags_json TEXT NOT NULL DEFAULT '[]',
        dsl_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        plan TEXT NOT NULL DEFAULT 'free',
        worlds_created_month INTEGER NOT NULL DEFAULT 0,
        total_earned_usd REAL NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS tip_ledger (
        id TEXT PRIMARY KEY,
        world_id TEXT NOT NULL,
        commit_hash TEXT NOT NULL,
        tipper_name TEXT NOT NULL,
        gross_amount_usd REAL NOT NULL,
        splits_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);
  }

  private seedDefaults(): void {
    const countRow = this.db.prepare('SELECT COUNT(*) as c FROM worlds').get() as { c: number };
    if (countRow.c > 0) return;

    this.ensureUser('u_creator_vn', 'Minh Anh (Creator)', 'creator_pro');
    this.ensureUser('u_cyber_dev', 'Khai Neo', 'creator_pro');
    this.ensureUser('u_space_remixer', 'Linh Orbit', 'free');
    this.ensureUser('u_guest', 'Bạn (Player)', 'free');

    // Seed 1: Dalat 1990 Haunted Cafe
    const dalatCommit = this.remixGraph.commitWorld({
      dsl: DALAT_CAFE_1990_PRESET,
      authorId: 'u_creator_vn',
      authorName: 'Minh Anh (Creator)',
      message: 'Khởi tạo Quán Cà Phê Sương Mù Đà Lạt 1990',
    });
    this.insertWorldRecord({
      dsl: DALAT_CAFE_1990_PRESET,
      authorId: 'u_creator_vn',
      authorName: 'Minh Anh (Creator)',
      commitHash: dalatCommit.hash,
      parentWorldId: null,
      playCount: 18420,
      likeCount: 3410,
      remixCount: 1,
    });

    // Seed 2: Cyber Heist 01
    const cyberCommit = this.remixGraph.commitWorld({
      dsl: CYBER_HEIST_01_PRESET,
      authorId: 'u_cyber_dev',
      authorName: 'Khai Neo',
      message: 'Canonical VerseDSL v0.1 Cyber Heist 01',
    });
    this.insertWorldRecord({
      dsl: CYBER_HEIST_01_PRESET,
      authorId: 'u_cyber_dev',
      authorName: 'Khai Neo',
      commitHash: cyberCommit.hash,
      parentWorldId: null,
      playCount: 12950,
      likeCount: 2190,
      remixCount: 0,
    });

    // Seed 3: Starship 2150 — Official Remix child of Dalat 1990!
    const starshipCommit = this.remixGraph.commitWorld({
      dsl: STARSHIP_2150_REMIX_PRESET,
      authorId: 'u_space_remixer',
      authorName: 'Linh Orbit',
      message: 'Remix từ Đà Lạt 1990 sang Tàu Vũ Trụ năm 2150 giữ nguyên cơ chế phá án',
      parentHash: dalatCommit.hash,
    });
    this.insertWorldRecord({
      dsl: STARSHIP_2150_REMIX_PRESET,
      authorId: 'u_space_remixer',
      authorName: 'Linh Orbit',
      commitHash: starshipCommit.hash,
      parentWorldId: DALAT_CAFE_1990_PRESET.world.id,
      playCount: 9640,
      likeCount: 1825,
      remixCount: 0,
    });
  }

  ensureUser(id: string, name: string, plan: 'free' | 'creator_pro' = 'free'): UserProfile {
    const existing = this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as
      | { id: string; name: string; plan: 'free' | 'creator_pro'; worlds_created_month: number; total_earned_usd: number }
      | undefined;
    if (existing) {
      return {
        id: existing.id,
        name: existing.name,
        plan: existing.plan,
        worldsCreatedThisMonth: existing.worlds_created_month,
        monthlyQuota: existing.plan === 'creator_pro' ? 999 : 3,
        totalEarnedUsd: Number(existing.total_earned_usd.toFixed(4)),
      };
    }
    this.db
      .prepare('INSERT INTO users (id, name, plan, worlds_created_month, total_earned_usd) VALUES (?, ?, ?, 0, 0)')
      .run(id, name, plan);
    return {
      id,
      name,
      plan,
      worldsCreatedThisMonth: 0,
      monthlyQuota: plan === 'creator_pro' ? 999 : 3,
      totalEarnedUsd: 0,
    };
  }

  upgradeUserPlan(id: string, plan: 'free' | 'creator_pro'): UserProfile {
    this.ensureUser(id, 'Bạn (Player)', plan);
    this.db.prepare('UPDATE users SET plan = ? WHERE id = ?').run(plan, id);
    return this.ensureUser(id, 'Bạn (Player)', plan);
  }

  private insertWorldRecord(params: {
    dsl: VerseWorldDSL;
    authorId: string;
    authorName: string;
    commitHash: string;
    parentWorldId: string | null;
    playCount?: number;
    likeCount?: number;
    remixCount?: number;
  }): WorldRecord {
    const now = Date.now();
    const { dsl } = params;
    this.db
      .prepare(
        `INSERT INTO worlds (
          id, title, subtitle, description, style, genre,
          author_id, author_name, commit_hash, parent_world_id,
          play_count, like_count, remix_count, tags_json, dsl_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        dsl.world.id,
        dsl.world.title,
        dsl.world.subtitle,
        dsl.world.description,
        dsl.world.style,
        dsl.world.genre,
        params.authorId,
        params.authorName,
        params.commitHash,
        params.parentWorldId,
        params.playCount ?? 1,
        params.likeCount ?? 0,
        params.remixCount ?? 0,
        JSON.stringify(dsl.world.tags),
        JSON.stringify(dsl),
        now
      );
    return this.getWorld(dsl.world.id)!;
  }

  publishWorld(params: {
    dsl: VerseWorldDSL;
    authorId: string;
    authorName: string;
    message: string;
    parentWorldId?: string | null;
  }): { world: WorldRecord; commit: WorldCommit } {
    this.ensureUser(params.authorId, params.authorName);

    let parentHash: string | null = null;
    if (params.parentWorldId) {
      const parent = this.getWorld(params.parentWorldId);
      if (parent) {
        parentHash = parent.commitHash;
        this.db.prepare('UPDATE worlds SET remix_count = remix_count + 1 WHERE id = ?').run(parent.id);
      }
    }

    const commit = this.remixGraph.commitWorld({
      dsl: params.dsl,
      authorId: params.authorId,
      authorName: params.authorName,
      message: params.message,
      parentHash,
    });

    this.db
      .prepare('UPDATE users SET worlds_created_month = worlds_created_month + 1 WHERE id = ?')
      .run(params.authorId);

    const world = this.insertWorldRecord({
      dsl: params.dsl,
      authorId: params.authorId,
      authorName: params.authorName,
      commitHash: commit.hash,
      parentWorldId: params.parentWorldId ?? null,
    });

    return { world, commit };
  }

  private mapWorldRow(row: Record<string, unknown>): WorldRecord {
    return {
      id: String(row.id),
      title: String(row.title),
      subtitle: String(row.subtitle),
      description: String(row.description),
      style: String(row.style),
      genre: String(row.genre),
      authorId: String(row.author_id),
      authorName: String(row.author_name),
      commitHash: String(row.commit_hash),
      parentWorldId: row.parent_world_id ? String(row.parent_world_id) : null,
      playCount: Number(row.play_count),
      likeCount: Number(row.like_count),
      remixCount: Number(row.remix_count),
      tags: JSON.parse(String(row.tags_json)) as string[],
      createdAt: Number(row.created_at),
      dsl: JSON.parse(String(row.dsl_json)) as VerseWorldDSL,
    };
  }

  listWorlds(sort: 'trending' | 'newest' | 'remixes' = 'trending'): WorldRecord[] {
    const orderBy =
      sort === 'newest'
        ? 'created_at DESC'
        : sort === 'remixes'
        ? 'remix_count DESC, play_count DESC'
        : '(play_count + like_count * 4 + remix_count * 50) DESC';
    const rows = this.db.prepare(`SELECT * FROM worlds ORDER BY ${orderBy}`).all() as Array<
      Record<string, unknown>
    >;
    return rows.map((r) => this.mapWorldRow(r));
  }

  getWorld(id: string): WorldRecord | null {
    const row = this.db.prepare('SELECT * FROM worlds WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapWorldRow(row) : null;
  }

  incrementPlay(id: string): void {
    this.db.prepare('UPDATE worlds SET play_count = play_count + 1 WHERE id = ?').run(id);
  }

  incrementLike(id: string): number {
    this.db.prepare('UPDATE worlds SET like_count = like_count + 1 WHERE id = ?').run(id);
    const row = this.db.prepare('SELECT like_count FROM worlds WHERE id = ?').get(id) as
      | { like_count: number }
      | undefined;
    return row?.like_count ?? 0;
  }

  recordTip(params: { worldId: string; tipperName: string; grossAmountUsd: number }): TipLedgerEntry {
    const world = this.getWorld(params.worldId);
    if (!world) throw new Error(`World '${params.worldId}' not found`);
    const splits = this.remixGraph.calculateRevenueSplit(world.commitHash, params.grossAmountUsd);
    const entry: TipLedgerEntry = {
      id: `tip_${crypto.randomBytes(6).toString('hex')}`,
      worldId: world.id,
      commitHash: world.commitHash,
      tipperName: params.tipperName,
      grossAmountUsd: params.grossAmountUsd,
      splits,
      createdAt: Date.now(),
    };
    this.db
      .prepare(
        'INSERT INTO tip_ledger (id, world_id, commit_hash, tipper_name, gross_amount_usd, splits_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        entry.id,
        entry.worldId,
        entry.commitHash,
        entry.tipperName,
        entry.grossAmountUsd,
        JSON.stringify(entry.splits),
        entry.createdAt
      );

    for (const s of splits) {
      if (s.role !== 'platform') {
        this.ensureUser(s.recipientId, s.recipientName);
        this.db
          .prepare('UPDATE users SET total_earned_usd = total_earned_usd + ? WHERE id = ?')
          .run(s.amountUsd, s.recipientId);
      }
    }

    return entry;
  }

  listTips(limit = 20): TipLedgerEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM tip_ledger ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      worldId: String(r.world_id),
      commitHash: String(r.commit_hash),
      tipperName: String(r.tipper_name),
      grossAmountUsd: Number(r.gross_amount_usd),
      splits: JSON.parse(String(r.splits_json)) as RevenueSplitShare[],
      createdAt: Number(r.created_at),
    }));
  }

  close(): void {
    if (!this.closed) {
      this.remixGraph.close();
      this.db.close();
      this.closed = true;
    }
  }
}
