import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { VerseWorldDSL } from '@verseloom/verse-dsl';
import { computeJsonDiff, DiffOp } from './diff.js';

export type BlobKind = 'dsl_snapshot' | 'asset_manifest' | 'npc_seeds' | 'diff_patch';

export interface WorldCommit {
  hash: string;
  worldId: string;
  title: string;
  parentHash: string | null;
  rootHash: string;
  depth: number;
  authorId: string;
  authorName: string;
  message: string;
  dslBlobHash: string;
  assetManifestHash: string;
  npcSeedsHash: string;
  diffBlobHash: string | null;
  diffBytes: number;
  fullBytes: number;
  storageSavingsPct: number;
  createdAt: number;
}

export interface RevenueSplitShare {
  recipientId: string;
  recipientName: string;
  role: 'remixer' | 'original_creator' | 'ancestor_creator' | 'platform';
  sharePct: number;
  amountUsd: number;
}

export interface AttributionGraphResult {
  commit: WorldCommit;
  lineage: WorldCommit[]; // from root -> ... -> current
  children: WorldCommit[];
  revenueSplitSample10Usd: RevenueSplitShare[];
}

function sha256(data: string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function canonicalJson(obj: unknown): string {
  return JSON.stringify(obj);
}

/**
 * Git-for-Worlds Content-Addressable Storage (CAS) & Attribution DAG (Core IP #3)
 * Every world commit stores immutable SHA-256 pointers to:
 * [DSL Snapshot] + [Asset Manifest] + [NPC Seeds] + [Compact Diff Patch]
 */
export class RemixGraphStore {
  private readonly db: DatabaseSync;
  private closed = false;

  constructor(dbPath: string = ':memory:') {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS cas_blobs (
        hash TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        content TEXT NOT NULL,
        byte_size INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS world_commits (
        hash TEXT PRIMARY KEY,
        world_id TEXT NOT NULL,
        title TEXT NOT NULL,
        parent_hash TEXT,
        root_hash TEXT NOT NULL,
        depth INTEGER NOT NULL DEFAULT 0,
        author_id TEXT NOT NULL,
        author_name TEXT NOT NULL,
        message TEXT NOT NULL,
        dsl_blob_hash TEXT NOT NULL,
        asset_manifest_hash TEXT NOT NULL,
        npc_seeds_hash TEXT NOT NULL,
        diff_blob_hash TEXT,
        diff_bytes INTEGER NOT NULL,
        full_bytes INTEGER NOT NULL,
        storage_savings_pct REAL NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_commits_world ON world_commits(world_id);
      CREATE INDEX IF NOT EXISTS idx_commits_parent ON world_commits(parent_hash);
      CREATE INDEX IF NOT EXISTS idx_commits_root ON world_commits(root_hash);
    `);
  }

  putBlob(kind: BlobKind, payload: unknown): { hash: string; bytes: number; deduplicated: boolean } {
    const content = canonicalJson(payload);
    const hash = sha256(`${kind}:${content}`);
    const bytes = Buffer.byteLength(content, 'utf8');

    const existing = this.db.prepare('SELECT hash FROM cas_blobs WHERE hash = ?').get(hash);
    if (existing) {
      return { hash, bytes, deduplicated: true };
    }

    this.db
      .prepare('INSERT INTO cas_blobs (hash, kind, content, byte_size, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(hash, kind, content, bytes, Date.now());
    return { hash, bytes, deduplicated: false };
  }

  getBlob<T = unknown>(hash: string): T | null {
    const row = this.db.prepare('SELECT content FROM cas_blobs WHERE hash = ?').get(hash) as
      | { content: string }
      | undefined;
    return row ? (JSON.parse(row.content) as T) : null;
  }

  commitWorld(params: {
    dsl: VerseWorldDSL;
    authorId: string;
    authorName: string;
    message: string;
    parentHash?: string | null;
  }): WorldCommit {
    const { dsl, authorId, authorName, message } = params;
    const parentCommit = params.parentHash ? this.getCommit(params.parentHash) : null;

    const dslBlob = this.putBlob('dsl_snapshot', dsl);
    const assetBlob = this.putBlob('asset_manifest', dsl.assetManifest);
    const npcSeeds = dsl.npcs.map((n) => ({
      id: n.id,
      name: n.name,
      persona: n.persona,
      secret: n.secret,
      memory_scope: n.memory_scope,
    }));
    const npcBlob = this.putBlob('npc_seeds', npcSeeds);

    let diffBlobHash: string | null = null;
    let diffBytes = dslBlob.bytes;
    let storageSavingsPct = 0;

    if (parentCommit) {
      const parentDsl = this.getBlob<VerseWorldDSL>(parentCommit.dslBlobHash);
      if (parentDsl) {
        const diffOps: DiffOp[] = computeJsonDiff(parentDsl, dsl);
        const diffBlob = this.putBlob('diff_patch', diffOps);
        diffBlobHash = diffBlob.hash;
        diffBytes = diffBlob.bytes;
        storageSavingsPct = Number(
          Math.max(0, (1 - diffBytes / Math.max(1, dslBlob.bytes)) * 100).toFixed(1)
        );
      }
    }

    const createdAt = Date.now();
    const depth = parentCommit ? parentCommit.depth + 1 : 0;
    const commitHash = sha256(
      `${dsl.world.id}:${parentCommit?.hash ?? 'root'}:${dslBlob.hash}:${assetBlob.hash}:${npcBlob.hash}:${authorId}:${createdAt}`
    ).slice(0, 16);
    const rootHash = parentCommit ? parentCommit.rootHash : commitHash;

    this.db
      .prepare(
        `INSERT INTO world_commits (
          hash, world_id, title, parent_hash, root_hash, depth,
          author_id, author_name, message,
          dsl_blob_hash, asset_manifest_hash, npc_seeds_hash,
          diff_blob_hash, diff_bytes, full_bytes, storage_savings_pct, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        commitHash,
        dsl.world.id,
        dsl.world.title,
        parentCommit?.hash ?? null,
        rootHash,
        depth,
        authorId,
        authorName,
        message,
        dslBlob.hash,
        assetBlob.hash,
        npcBlob.hash,
        diffBlobHash,
        diffBytes,
        dslBlob.bytes,
        storageSavingsPct,
        createdAt
      );

    return this.getCommit(commitHash)!;
  }

  private mapRow(row: Record<string, unknown>): WorldCommit {
    return {
      hash: String(row.hash),
      worldId: String(row.world_id),
      title: String(row.title),
      parentHash: row.parent_hash ? String(row.parent_hash) : null,
      rootHash: String(row.root_hash),
      depth: Number(row.depth),
      authorId: String(row.author_id),
      authorName: String(row.author_name),
      message: String(row.message),
      dslBlobHash: String(row.dsl_blob_hash),
      assetManifestHash: String(row.asset_manifest_hash),
      npcSeedsHash: String(row.npc_seeds_hash),
      diffBlobHash: row.diff_blob_hash ? String(row.diff_blob_hash) : null,
      diffBytes: Number(row.diff_bytes),
      fullBytes: Number(row.full_bytes),
      storageSavingsPct: Number(row.storage_savings_pct),
      createdAt: Number(row.created_at),
    };
  }

  private static readonly COMMIT_COLS = `hash, world_id, title, parent_hash, root_hash, depth,
    author_id, author_name, message, dsl_blob_hash, asset_manifest_hash, npc_seeds_hash,
    diff_blob_hash, diff_bytes, full_bytes, storage_savings_pct, created_at`;

  getCommit(hash: string): WorldCommit | null {
    const row = this.db
      .prepare(`SELECT ${RemixGraphStore.COMMIT_COLS} FROM world_commits WHERE hash = ?`)
      .get(hash) as Record<string, unknown> | undefined;
    return row ? this.mapRow(row) : null;
  }

  getLatestCommitForWorld(worldId: string): WorldCommit | null {
    const row = this.db
      .prepare(`SELECT ${RemixGraphStore.COMMIT_COLS} FROM world_commits WHERE world_id = ? ORDER BY created_at DESC LIMIT 1`)
      .get(worldId) as Record<string, unknown> | undefined;
    return row ? this.mapRow(row) : null;
  }

  getLineage(commitHash: string): WorldCommit[] {
    const lineage: WorldCommit[] = [];
    let cursor = this.getCommit(commitHash);
    const guard = new Set<string>();
    while (cursor && !guard.has(cursor.hash)) {
      guard.add(cursor.hash);
      lineage.unshift(cursor);
      cursor = cursor.parentHash ? this.getCommit(cursor.parentHash) : null;
    }
    return lineage;
  }

  getChildren(commitHash: string): WorldCommit[] {
    const rows = this.db
      .prepare(`SELECT ${RemixGraphStore.COMMIT_COLS} FROM world_commits WHERE parent_hash = ? ORDER BY created_at DESC`)
      .all(commitHash) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapRow(r));
  }

  /**
   * Automatic Creator Economy Revenue Split (Architecture Section 7.2):
   * - Original World (no parent): 80% Original Creator, 20% Platform
   * - Remixed World: 70% Current Remixer, 10% Original/Ancestor Lineage, 20% Platform
   */
  calculateRevenueSplit(commitHash: string, grossAmountUsd: number): RevenueSplitShare[] {
    const lineage = this.getLineage(commitHash);
    if (lineage.length === 0) return [];

    const current = lineage[lineage.length - 1];
    const shares: RevenueSplitShare[] = [];

    if (lineage.length === 1) {
      shares.push({
        recipientId: current.authorId,
        recipientName: current.authorName,
        role: 'original_creator',
        sharePct: 80,
        amountUsd: Number((grossAmountUsd * 0.8).toFixed(4)),
      });
    } else {
      shares.push({
        recipientId: current.authorId,
        recipientName: current.authorName,
        role: 'remixer',
        sharePct: 70,
        amountUsd: Number((grossAmountUsd * 0.7).toFixed(4)),
      });

      const ancestors = lineage.slice(0, -1);
      const ancestorPoolPct = 10;
      const perAncestorPct = Number((ancestorPoolPct / ancestors.length).toFixed(2));
      ancestors.forEach((anc, idx) => {
        shares.push({
          recipientId: anc.authorId,
          recipientName: anc.authorName,
          role: idx === 0 ? 'original_creator' : 'ancestor_creator',
          sharePct: perAncestorPct,
          amountUsd: Number(((grossAmountUsd * perAncestorPct) / 100).toFixed(4)),
        });
      });
    }

    shares.push({
      recipientId: 'platform_verseloom',
      recipientName: 'VerseLoom Platform',
      role: 'platform',
      sharePct: 20,
      amountUsd: Number((grossAmountUsd * 0.2).toFixed(4)),
    });

    return shares;
  }

  getAttributionGraph(commitHash: string): AttributionGraphResult | null {
    const commit = this.getCommit(commitHash);
    if (!commit) return null;
    return {
      commit,
      lineage: this.getLineage(commitHash),
      children: this.getChildren(commitHash),
      revenueSplitSample10Usd: this.calculateRevenueSplit(commitHash, 10),
    };
  }

  getCasStats(): { totalBlobs: number; totalCommits: number; totalStoredBytes: number } {
    const b = this.db
      .prepare('SELECT COUNT(*) as c, COALESCE(SUM(byte_size), 0) as s FROM cas_blobs')
      .get() as { c: number; s: number };
    const cm = this.db.prepare('SELECT COUNT(*) as c FROM world_commits').get() as { c: number };
    return {
      totalBlobs: b.c,
      totalCommits: cm.c,
      totalStoredBytes: b.s,
    };
  }

  close(): void {
    if (!this.closed) {
      this.db.close();
      this.closed = true;
    }
  }
}
