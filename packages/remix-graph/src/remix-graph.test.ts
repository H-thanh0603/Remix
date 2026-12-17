import { describe, it, expect } from 'vitest';
import {
  DALAT_CAFE_1990_PRESET,
  compileRemixDSL,
} from '@verseloom/verse-dsl';
import { RemixGraphStore, computeJsonDiff, applyJsonDiff } from './index.js';

describe('Git-for-Worlds Remix Graph Core IP #3', () => {
  it('computes and applies compact JSON diffs cleanly', () => {
    const base = { title: 'Dalat 1990', style: 'retro', npcs: [{ id: 'a', name: 'Lan' }] };
    const target = { title: 'Starship 2150', style: 'scifi', npcs: [{ id: 'a', name: 'Lyra' }] };
    const ops = computeJsonDiff(base, target);
    expect(ops.length).toBe(3);
    const patched = applyJsonDiff(base, ops);
    expect(patched).toEqual(target);
  });

  it('stores CAS commits, deduplicates blobs, tracks lineage, and splits remix revenue 70/10/20', () => {
    const store = new RemixGraphStore(':memory:');
    const rootCommit = store.commitWorld({
      dsl: DALAT_CAFE_1990_PRESET,
      authorId: 'u_alice',
      authorName: 'Alice (Creator)',
      message: 'Initial Dalat 1990 Haunted Cafe',
    });

    const remix = compileRemixDSL({
      baseWorld: DALAT_CAFE_1990_PRESET,
      remixPrompt: 'Đổi phong cách sang watercolor noir mưa đêm',
      newStyle: 'watercolor_noir',
    });

    const childCommit = store.commitWorld({
      dsl: remix.world,
      authorId: 'u_bob',
      authorName: 'Bob (Remixer)',
      message: 'Remix to Watercolor Noir',
      parentHash: rootCommit.hash,
    });

    expect(childCommit.parentHash).toBe(rootCommit.hash);
    expect(childCommit.rootHash).toBe(rootCommit.hash);
    expect(childCommit.depth).toBe(1);
    expect(childCommit.diffBytes).toBeLessThan(childCommit.fullBytes);
    expect(childCommit.storageSavingsPct).toBeGreaterThan(20);

    const graph = store.getAttributionGraph(childCommit.hash);
    expect(graph?.lineage.length).toBe(2);
    expect(graph?.revenueSplitSample10Usd).toEqual([
      { recipientId: 'u_bob', recipientName: 'Bob (Remixer)', role: 'remixer', sharePct: 70, amountUsd: 7 },
      { recipientId: 'u_alice', recipientName: 'Alice (Creator)', role: 'original_creator', sharePct: 10, amountUsd: 1 },
      { recipientId: 'platform_verseloom', recipientName: 'VerseLoom Platform', role: 'platform', sharePct: 20, amountUsd: 2 },
    ]);

    store.close();
  });
});
