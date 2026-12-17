import { describe, it, expect } from 'vitest';
import { WorldMemoryStore, embedTextLocal, cosineSimilarity } from './index.js';

describe('NPC Memory — Stanford Generative Agents + SQLite Vector Store', () => {
  it('computes high cosine similarity for semantically overlapping Vietnamese queries', () => {
    const v1 = embedTextLocal('tấm ảnh năm 1983 trong kho cà phê');
    const v2 = embedTextLocal('ảnh 1983 ở kho cà phê cũ');
    const v3 = embedTextLocal('động cơ tàu vũ trụ sao thổ');
    expect(cosineSimilarity(v1, v2)).toBeGreaterThan(cosineSimilarity(v1, v3));
  });

  it('stores observations, retrieves by recency+importance+relevance, and triggers reflection & planning', () => {
    const store = new WorldMemoryStore(':memory:', 15);
    store.addMemory({
      npcId: 'npc_ba_lan',
      playerId: 'p1',
      kind: 'observation',
      content: 'Người chơi hỏi về sổ ghi nợ năm 1983 và nghệ sĩ Trịnh Lâm.',
      importance: 8,
      turn: 1,
    });
    store.addMemory({
      npcId: 'npc_ba_lan',
      playerId: 'p1',
      kind: 'observation',
      content: 'Người chơi đưa bằng chứng vé xe đèo Prenn và xin chìa khóa kho.',
      importance: 9,
      turn: 2,
    });

    const reflected = store.maybeReflectAndPlan({
      npcId: 'npc_ba_lan',
      npcName: 'Bà Lan',
      playerId: 'p1',
      trust: 35,
      turn: 2,
    });
    expect(reflected.triggered).toBe(true);
    expect(reflected.reflection?.kind).toBe('reflection');
    expect(store.getCurrentPlan('npc_ba_lan', 'p1')).toContain('Hỗ trợ người chơi');

    const recalled = store.retrieve({
      npcId: 'npc_ba_lan',
      playerId: 'p1',
      query: 'sổ ghi nợ 1983 Trịnh Lâm',
      limit: 3,
    });
    expect(recalled.length).toBeGreaterThanOrEqual(2);
    expect(recalled[0].score).toBeGreaterThan(0.4);
    store.close();
  });
});
