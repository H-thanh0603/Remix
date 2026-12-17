import { describe, it, expect, afterAll } from 'vitest';
import { buildApiServer } from './server.js';

describe('VerseLoom API Gateway End-to-End Integration', async () => {
  const { app } = await buildApiServer({ dataDir: ':memory:' });

  afterAll(async () => {
    await app.close();
  });

  it('serves health and seeded TikTok-style playable discovery feed', async () => {
    const health = await app.inject({ method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json().status).toBe('ok');

    const feed = await app.inject({ method: 'GET', url: '/api/feed' });
    expect(feed.statusCode).toBe(200);
    const items = feed.json().items;
    expect(items.length).toBe(3);
    expect(items.some((w: { id: string }) => w.id === 'w_dalat_cafe_1990')).toBe(true);
    expect(items.some((w: { id: string }) => w.id === 'w_starship_2150')).toBe(true);
  });

  it('compiles a natural prompt, creates a session, chats with NPC, remixes, and splits tips 70/10/20', async () => {
    // 1. Compile prompt -> playable world
    const compileRes = await app.inject({
      method: 'POST',
      url: '/api/worlds/compile',
      payload: {
        prompt: 'Tạo hầm ngục rồng cổ đại nơi người chơi tìm viên ngọc bị đánh cắp',
        authorId: 'u_test_author',
        authorName: 'Test Creator',
      },
    });
    expect(compileRes.statusCode).toBe(201);
    const createdWorld = compileRes.json().world;
    expect(createdWorld.id).toBeTruthy();

    // 2. Start playable session
    const sessRes = await app.inject({
      method: 'POST',
      url: '/api/sessions',
      payload: { worldId: 'w_dalat_cafe_1990', playerId: 'p_tester' },
    });
    expect(sessRes.statusCode).toBe(201);
    const sessionId = sessRes.json().sessionId;

    // 3. Inspect counter prop -> gains clue_ledger_1983
    const inspectRes = await app.inject({
      method: 'POST',
      url: `/api/sessions/${sessionId}/interact`,
      payload: { targetId: 'prop_counter' },
    });
    expect(inspectRes.statusCode).toBe(200);
    expect(inspectRes.json().snapshot.player.clues).toContain('clue_ledger_1983');

    // 4. Talk to Bà Lan -> rule triggers & gives brass_key + memory recorded
    const talkRes = await app.inject({
      method: 'POST',
      url: `/api/sessions/${sessionId}/talk`,
      payload: { npcId: 'npc_ba_lan', message: 'Cháu đọc sổ năm 1983 rồi, cho cháu xin chìa khóa kho được không?' },
    });
    expect(talkRes.statusCode).toBe(200);
    expect(talkRes.json().snapshot.player.inventory).toContain('brass_key');

    // 5. Inspect NPC Memory Stream
    const memRes = await app.inject({
      method: 'GET',
      url: `/api/sessions/${sessionId}/memories/npc_ba_lan`,
    });
    expect(memRes.statusCode).toBe(200);
    expect(memRes.json().memories.length).toBeGreaterThanOrEqual(1);

    // 6. Accuse Trịnh Lâm -> wins game!
    const accuseRes = await app.inject({
      method: 'POST',
      url: `/api/sessions/${sessionId}/accuse`,
      payload: { npcId: 'npc_trinh_lam' },
    });
    expect(accuseRes.statusCode).toBe(200);
    expect(accuseRes.json().snapshot.status).toBe('won');

    // 7. 1-Click Remix & Tip with 70/10/20 automatic attribution revenue split
    const remixRes = await app.inject({
      method: 'POST',
      url: `/api/worlds/${createdWorld.id}/remix`,
      payload: {
        remixPrompt: 'Đổi sang phong cách cyberpunk neon năm 2099',
        authorId: 'u_remixer',
        authorName: 'Cyber Remixer',
      },
    });
    expect(remixRes.statusCode).toBe(201);
    const remixedId = remixRes.json().world.id;
    expect(remixRes.json().attributionGraph.lineage.length).toBe(2);

    const tipRes = await app.inject({
      method: 'POST',
      url: `/api/worlds/${remixedId}/tip`,
      payload: { tipperName: 'SuperFan', amountUsd: 10 },
    });
    expect(tipRes.statusCode).toBe(201);
    const splits = tipRes.json().ledger.splits;
    expect(splits.find((s: { role: string }) => s.role === 'remixer').amountUsd).toBe(7);
    expect(splits.find((s: { role: string }) => s.role === 'original_creator').amountUsd).toBe(1);
    expect(splits.find((s: { role: string }) => s.role === 'platform').amountUsd).toBe(2);
  });
});
