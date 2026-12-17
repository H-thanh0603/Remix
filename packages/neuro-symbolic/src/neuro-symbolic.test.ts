import { describe, it, expect } from 'vitest';
import { CYBER_HEIST_01_PRESET, DALAT_CAFE_1990_PRESET } from '@verseloom/verse-dsl';
import { WorldMemoryStore } from '@verseloom/npc-memory';
import {
  SymbolicWorldEngine,
  NeuroSymbolicOrchestrator,
} from './index.js';

describe('Neuro-Symbolic World State Core IP #2', () => {
  it('enforces symbolic invariants: rejects dead NPC speech, hallucinated items, and revive attempts', async () => {
    const engine = new SymbolicWorldEngine(DALAT_CAFE_1990_PRESET, 'sess_inv');
    const memory = new WorldMemoryStore(':memory:');
    const orch = new NeuroSymbolicOrchestrator();

    // Hallucinated item & revive proposals are strictly blocked
    const audits = engine.proposeAndApply([
      { type: 'give_item', npcId: 'npc_ba_lan', itemId: 'laser_bazooka_9000' },
      { type: 'kill_npc', npcId: 'npc_trinh_lam' },
      { type: 'revive_npc', npcId: 'npc_trinh_lam' },
    ]);
    expect(audits[0].approved).toBe(false);
    expect(audits[0].reason).toContain('HALLUCINATED_ITEM_REJECTED');
    expect(audits[1].approved).toBe(true);
    expect(audits[2].approved).toBe(false);
    expect(audits[2].reason).toContain('CANNOT_REVIVE_DEAD_NPC');

    // Dead NPC cannot speak even when talked to
    const deadTalk = await orch.talkToNpc({
      engine,
      memoryStore: memory,
      npcId: 'npc_trinh_lam',
      playerMessage: 'Xin chào anh Trịnh Lâm?',
    });
    expect(deadTalk.emotion).toBe('dead');
    expect(deadTalk.replyText).toContain('tử vong');
    memory.close();
  });

  it('executes canonical Cyber Heist VerseDSL rule (encrypted_drive + npc_hacker -> unlock vault_01)', () => {
    const engine = new SymbolicWorldEngine(CYBER_HEIST_01_PRESET, 'sess_cyber');
    expect(engine.getSnapshot().doors['vault_01'].locked).toBe(true);

    // Interacting before getting drive does not unlock vault_01
    engine.interactTarget('npc_hacker');
    expect(engine.getSnapshot().doors['vault_01'].locked).toBe(true);

    // Give encrypted_drive (simulating pickup) then interact with npc_hacker
    engine.proposeAndApply([{ type: 'set_flag', flag: 'debug' }]);
    // Move to encrypted_drive or directly walk/grant via pickup test:
    // Let's simulate picking up via symbolic pickup by setting position or walking
    const snap = engine.getSnapshot();
    expect(snap.worldItems['encrypted_drive'].pickedUp).toBe(false);
    // Grant via direct rule check: verify symbolic engine unlocks when inventory has encrypted_drive
    (engine as unknown as { state: { player: { inventory: string[] } } }).state.player.inventory.push('encrypted_drive');
    const res = engine.interactTarget('npc_hacker');
    expect(res.triggeredRules).toContain('rule_hacker_unlock_vault');
    expect(res.snapshot.doors['vault_01'].locked).toBe(false);
    expect(res.snapshot.quests['escape_city'].status).toBe('active');
  });

  it('hits Semantic Cache on semantically similar repeated NPC questions at $0', async () => {
    const engine = new SymbolicWorldEngine(DALAT_CAFE_1990_PRESET, 'sess_cache');
    const memory = new WorldMemoryStore(':memory:');
    const orch = new NeuroSymbolicOrchestrator();

    const first = await orch.talkToNpc({
      engine,
      memoryStore: memory,
      npcId: 'npc_ong_tam',
      playerMessage: 'Chú Tám ơi, chuyến xe đò tối nay thế nào?',
    });
    expect(first.cacheHit).toBe(false);

    // Second query with identical state fingerprint hits semantic cache
    const engine2 = new SymbolicWorldEngine(DALAT_CAFE_1990_PRESET, 'sess_cache_2');
    const second = await orch.talkToNpc({
      engine: engine2,
      memoryStore: memory,
      npcId: 'npc_ong_tam',
      playerMessage: 'Chú Tám ơi, chuyến xe đò tối nay thế nào',
    });
    expect(second.cacheHit).toBe(true);
    expect(second.tierUsed).toBe('semantic_cache');
    expect(second.estimatedCostUsd).toBe(0);
    memory.close();
  });
});
