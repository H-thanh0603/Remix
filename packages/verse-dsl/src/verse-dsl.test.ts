import { describe, it, expect } from 'vitest';
import {
  PRESET_WORLDS,
  DALAT_CAFE_1990_PRESET,
  CYBER_HEIST_01_PRESET,
  validateVerseDSL,
  serializeVerseDSLToYaml,
  parseVerseDSLFromYaml,
  compileIntentToDSL,
  compileRemixDSL,
  compileWorldEditDSL,
  evaluateCondition,
  parseActionChain,
  parseTrigger,
} from './index.js';

describe('VerseDSL Core IP #1', () => {
  it('validates all built-in flagship presets with 0 errors and full reachability', () => {
    for (const preset of PRESET_WORLDS) {
      const result = validateVerseDSL(preset);
      expect(result.valid, JSON.stringify(result.issues)).toBe(true);
      expect(result.stats.reachableTiles).toBeGreaterThan(20);
    }
  });

  it('round-trips YAML serialization and validation cleanly', () => {
    const yamlStr = serializeVerseDSLToYaml(CYBER_HEIST_01_PRESET);
    expect(yamlStr).toContain('npc_hacker');
    expect(yamlStr).toContain('encrypted_drive');
    const parsed = parseVerseDSLFromYaml(yamlStr);
    expect(parsed.valid).toBe(true);
    expect(parsed.world?.world.id).toBe('w_cyber_heist_01');
  });

  it('evaluates safe zero-eval conditions and actions', () => {
    const ok = evaluateCondition(
      "player.inventory.has('encrypted_drive') && !door.unlocked('vault_01') && npc.alive('npc_hacker')",
      {
        hasItem: (id) => id === 'encrypted_drive',
        hasClue: () => false,
        hasFlag: () => false,
        isDoorUnlocked: () => false,
        isNpcAlive: (id) => id === 'npc_hacker',
        getNpcTrust: () => 20,
        getQuestStatus: () => 'active',
        getPlayerHp: () => 100,
        getClueCount: () => 2,
        getTimeRemaining: () => 20,
      }
    );
    expect(ok).toBe(true);

    const actions = parseActionChain("unlock_door('vault_01') && update_quest('escape_city', 'active')");
    expect(actions).toEqual([
      { name: 'unlock_door', args: ['vault_01'] },
      { name: 'update_quest', args: ['escape_city', 'active'] },
    ]);

    const trig = parseTrigger("player.interact('npc_hacker')");
    expect(trig).toEqual({ event: 'player.interact', args: ['npc_hacker'] });
  });

  it('rejects disallowed actions and unreachable NPCs in static validator', () => {
    const broken = structuredClone(CYBER_HEIST_01_PRESET);
    broken.world.rules.push({
      id: 'evil_rule',
      trigger: "player.interact('npc_hacker')",
      action: "exec_shell('rm -rf /')",
      once: false,
    });
    const res = validateVerseDSL(broken);
    expect(res.valid).toBe(false);
    expect(res.issues.some((i) => i.code === 'UNKNOWN_ACTION')).toBe(true);
  });

  it('compiles natural Vietnamese prompts and 1-Click Remixes into 100% valid worlds', async () => {
    const dalat = await compileIntentToDSL({
      prompt: 'Tạo một quán cà phê ma ám ở Đà Lạt năm 1990, tìm ra ai là hồn ma trong 5 vị khách trước nửa đêm',
    });
    expect(dalat.validation.valid).toBe(true);
    expect(dalat.world.npcs.length).toBe(5);

    const custom = await compileIntentToDSL({
      prompt: 'Học viện pháp thuật Anime nơi 1 học viên giấu bí mật hắc ám',
    });
    expect(custom.validation.valid).toBe(true);
    expect(custom.world.world.style).toBe('anime_fantasy');

    const remix = compileRemixDSL({
      baseWorld: DALAT_CAFE_1990_PRESET,
      remixPrompt: 'Đổi bối cảnh sang Tàu vũ trụ năm 2150 giữ nguyên cơ chế phá án',
    });
    expect(remix.validation.valid).toBe(true);
    expect(remix.world.world.style).toBe('scifi_2150');
  });

  it('applies live Chat-to-Edit mutations while keeping BFS reachability 100% valid', async () => {
    const edited = await compileWorldEditDSL({
      baseWorld: DALAT_CAFE_1990_PRESET,
      instruction: 'Đổi thời gian thành 15 phút, thêm NPC Thám Tử Phong, bật chế độ 2.5D',
    });
    expect(edited.validation.valid).toBe(true);
    expect(edited.world.world.timeLimitMinutes).toBe(15);
    expect(edited.world.world.renderMode).toBe('2.5d_iso');
    expect(edited.world.npcs.length).toBe(DALAT_CAFE_1990_PRESET.npcs.length + 1);
    expect(edited.world.npcs.some((n) => n.name === 'Thám Tử Phong')).toBe(true);
    expect(edited.appliedChanges.length).toBeGreaterThanOrEqual(3);
  });
});
