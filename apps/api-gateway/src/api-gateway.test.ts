import { describe, it, expect, afterAll } from 'vitest';
import { buildApiServer } from './server.js';

describe('VerseLoom API Gateway — Auth, Quota, SQLite Persistence & End-to-End Integration', async () => {
  const { app, repo } = await buildApiServer({
    dataDir: ':memory:',
    authSecret: 'test-suite-hmac-secret',
  });

  afterAll(async () => {
    await app.close();
  });

  async function createAuthHeaders(displayName: string) {
    const authRes = await app.inject({
      method: 'POST',
      url: '/api/auth/session',
      payload: { displayName },
    });
    expect(authRes.statusCode).toBe(201);
    const { token, user } = authRes.json() as { token: string; user: { id: string; name: string } };
    return { headers: { authorization: `Bearer ${token}` }, user };
  }

  it('serves health, security headers, and seeded TikTok-style playable discovery feed', async () => {
    const health = await app.inject({ method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json().status).toBe('ok');
    expect(health.json().sessionPersistence).toBe('sqlite');
    expect(health.headers['x-frame-options']).toBe('DENY');
    expect(health.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(health.headers['x-content-type-options']).toBe('nosniff');

    const feed = await app.inject({ method: 'GET', url: '/api/feed' });
    expect(feed.statusCode).toBe(200);
    const items = feed.json().items;
    expect(items.length).toBe(3);
    expect(items.some((w: { id: string }) => w.id === 'w_dalat_cafe_1990')).toBe(true);
    expect(items.some((w: { id: string }) => w.id === 'w_starship_2150')).toBe(true);
  });

  it('rejects unauthenticated mutations with 401 and blocks cross-user session IDOR with 403', async () => {
    const unauthCompile = await app.inject({
      method: 'POST',
      url: '/api/worlds/compile',
      payload: { prompt: 'Unauthorized attempt to create world' },
    });
    expect(unauthCompile.statusCode).toBe(401);

    const unauthUpgrade = await app.inject({
      method: 'POST',
      url: '/api/billing/upgrade',
      payload: { plan: 'creator_pro', confirmDemoUpgrade: true },
    });
    expect(unauthUpgrade.statusCode).toBe(401);

    // Player A creates a session; Player B cannot access or mutate it (403 Forbidden)
    const playerA = await createAuthHeaders('Player A');
    const playerB = await createAuthHeaders('Player B');

    const sessRes = await app.inject({
      method: 'POST',
      url: '/api/sessions',
      headers: playerA.headers,
      payload: { worldId: 'w_dalat_cafe_1990' },
    });
    expect(sessRes.statusCode).toBe(201);
    const sessionId = sessRes.json().sessionId as string;

    const hijack = await app.inject({
      method: 'POST',
      url: `/api/sessions/${sessionId}/move`,
      headers: playerB.headers,
      payload: { dx: 1, dy: 0 },
    });
    expect(hijack.statusCode).toBe(403);
  });

  it('enforces Free monthly quota (3 worlds -> 402) and unlocks after Creator Pro upgrade', async () => {
    const creator = await createAuthHeaders('Quota Creator');

    for (let i = 1; i <= 3; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/worlds/compile',
        headers: creator.headers,
        payload: { prompt: `Thế giới phiêu lưu số ${i} với 5 nhân vật bí ẩn` },
      });
      expect(res.statusCode).toBe(201);
    }

    // 4th world blocked by Free tier quota
    const blocked = await app.inject({
      method: 'POST',
      url: '/api/worlds/compile',
      headers: creator.headers,
      payload: { prompt: 'Thế giới thứ 4 vượt hạn mức miễn phí' },
    });
    expect(blocked.statusCode).toBe(402);

    // Upgrade authenticated user to Creator Pro -> 4th world now succeeds
    const upgrade = await app.inject({
      method: 'POST',
      url: '/api/billing/upgrade',
      headers: creator.headers,
      payload: { plan: 'creator_pro', confirmDemoUpgrade: true },
    });
    expect(upgrade.statusCode).toBe(200);
    expect(upgrade.json().profile.plan).toBe('creator_pro');

    const allowed = await app.inject({
      method: 'POST',
      url: '/api/worlds/compile',
      headers: creator.headers,
      payload: { prompt: 'Thế giới thứ 4 sau khi lên Creator Pro' },
    });
    expect(allowed.statusCode).toBe(201);
  });

  it('compiles world, persists session to SQLite, chats with NPC, remixes, and splits tips 70/10/20', async () => {
    const alice = await createAuthHeaders('Test Creator');
    const bob = await createAuthHeaders('Cyber Remixer');

    const compileRes = await app.inject({
      method: 'POST',
      url: '/api/worlds/compile',
      headers: alice.headers,
      payload: {
        prompt: 'Tạo hầm ngục rồng cổ đại nơi người chơi tìm viên ngọc bị đánh cắp',
      },
    });
    expect(compileRes.statusCode).toBe(201);
    const createdWorld = compileRes.json().world;

    const sessRes = await app.inject({
      method: 'POST',
      url: '/api/sessions',
      headers: alice.headers,
      payload: { worldId: 'w_dalat_cafe_1990' },
    });
    expect(sessRes.statusCode).toBe(201);
    const sessionId = sessRes.json().sessionId as string;

    const inspectRes = await app.inject({
      method: 'POST',
      url: `/api/sessions/${sessionId}/interact`,
      headers: alice.headers,
      payload: { targetId: 'prop_counter' },
    });
    expect(inspectRes.statusCode).toBe(200);
    expect(inspectRes.json().snapshot.player.clues).toContain('clue_ledger_1983');

    // Verify SQLite session persistence stored the updated clue
    const saved = repo.loadSession(sessionId);
    expect(saved?.snapshot.player.clues).toContain('clue_ledger_1983');

    const talkRes = await app.inject({
      method: 'POST',
      url: `/api/sessions/${sessionId}/talk`,
      headers: alice.headers,
      payload: { npcId: 'npc_ba_lan', message: 'Cháu đọc sổ năm 1983 rồi, cho cháu xin chìa khóa kho được không?' },
    });
    expect(talkRes.statusCode).toBe(200);
    expect(talkRes.json().snapshot.player.inventory).toContain('brass_key');

    const memRes = await app.inject({
      method: 'GET',
      url: `/api/sessions/${sessionId}/memories/npc_ba_lan`,
      headers: alice.headers,
    });
    expect(memRes.statusCode).toBe(200);
    expect(memRes.json().memories.length).toBeGreaterThanOrEqual(1);

    const accuseRes = await app.inject({
      method: 'POST',
      url: `/api/sessions/${sessionId}/accuse`,
      headers: alice.headers,
      payload: { npcId: 'npc_trinh_lam' },
    });
    expect(accuseRes.statusCode).toBe(200);
    expect(accuseRes.json().snapshot.status).toBe('won');

    const remixRes = await app.inject({
      method: 'POST',
      url: `/api/worlds/${createdWorld.id}/remix`,
      headers: bob.headers,
      payload: {
        remixPrompt: 'Đổi sang phong cách cyberpunk neon năm 2099',
      },
    });
    expect(remixRes.statusCode).toBe(201);
    const remixedId = remixRes.json().world.id;
    expect(remixRes.json().attributionGraph.lineage.length).toBe(2);

    const tipRes = await app.inject({
      method: 'POST',
      url: `/api/worlds/${remixedId}/tip`,
      headers: alice.headers,
      payload: { amountUsd: 10 },
    });
    expect(tipRes.statusCode).toBe(201);
    const splits = tipRes.json().ledger.splits;
    expect(splits.find((s: { role: string }) => s.role === 'remixer').amountUsd).toBe(7);
    expect(splits.find((s: { role: string }) => s.role === 'original_creator').amountUsd).toBe(1);
    expect(splits.find((s: { role: string }) => s.role === 'platform').amountUsd).toBe(2);

    // Owner Live Chat-to-Edit commits in-place revision + /diff exposes CAS JSON DiffOps
    const ownerEdit = await app.inject({
      method: 'POST',
      url: `/api/worlds/${createdWorld.id}/edit`,
      headers: alice.headers,
      payload: { instruction: 'Đổi thời gian thành 18 phút, thêm NPC Thám Tử Minh' },
    });
    expect(ownerEdit.statusCode).toBe(200);
    expect(ownerEdit.json().mode).toBe('in_place_revision');
    expect(ownerEdit.json().world.dsl.world.timeLimitMinutes).toBe(18);

    const diffRes = await app.inject({
      method: 'GET',
      url: `/api/worlds/${createdWorld.id}/diff`,
    });
    expect(diffRes.statusCode).toBe(200);
    expect(diffRes.json().ops.length).toBeGreaterThan(0);

    // Non-owner Live Chat-to-Edit safely auto-forks instead of mutating owner's world (0 IDOR)
    const nonOwnerEdit = await app.inject({
      method: 'POST',
      url: `/api/worlds/${createdWorld.id}/edit`,
      headers: bob.headers,
      payload: { instruction: 'Đổi phong cách sang cyberpunk' },
    });
    expect(nonOwnerEdit.statusCode).toBe(201);
    expect(nonOwnerEdit.json().mode).toBe('forked_revision');
    expect(nonOwnerEdit.json().world.id).not.toBe(createdWorld.id);
  });
});
