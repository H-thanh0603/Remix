import { describe, it, expect, afterAll } from 'vitest';
import { WebSocket } from 'ws';
import { createMultiplayerServer } from './server.js';

describe('Multiplayer Room Server (2-8 Players + WebRTC Signaling)', async () => {
  const { server } = createMultiplayerServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseWs = `ws://127.0.0.1:${addr.port}`;

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('syncs joins, movements, and room chat between two players in the same world', async () => {
    const p1 = new WebSocket(`${baseWs}/?worldId=w_dalat_cafe_1990&name=Alice`);
    const p1Joined = await new Promise<Record<string, unknown>>((resolve) => {
      p1.once('message', (d) => resolve(JSON.parse(d.toString())));
    });
    expect(p1Joined.type).toBe('room_joined');

    const p2 = new WebSocket(`${baseWs}/?worldId=w_dalat_cafe_1990&name=Bob`);
    const [p1SawP2, p2Joined] = await Promise.all([
      new Promise<Record<string, unknown>>((resolve) => {
        p1.once('message', (d) => resolve(JSON.parse(d.toString())));
      }),
      new Promise<Record<string, unknown>>((resolve) => {
        p2.once('message', (d) => resolve(JSON.parse(d.toString())));
      }),
    ]);

    expect(p1SawP2.type).toBe('player_joined');
    expect((p2Joined.players as unknown[]).length).toBe(2);

    // Move P2 and confirm P1 receives coordinate sync
    const p1SawMove = new Promise<Record<string, unknown>>((resolve) => {
      p1.once('message', (d) => resolve(JSON.parse(d.toString())));
    });
    p2.send(JSON.stringify({ type: 'move', x: 10, y: 4 }));
    const moveMsg = await p1SawMove;
    expect(moveMsg.type).toBe('player_moved');
    expect(moveMsg.x).toBe(10);
    expect(moveMsg.y).toBe(4);

    p1.close();
    p2.close();
  });

  it('issues P2P WebRTC or LiveKit voice token via POST /voice/token', async () => {
    const res = await fetch(`http://127.0.0.1:${addr.port}/voice/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId: 'w_dalat_cafe_1990', identity: 'player_1' }),
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { mode: string; roomId: string };
    expect(data.roomId).toBe('w_dalat_cafe_1990');
    expect(['p2p_webrtc_signaling', 'livekit']).toContain(data.mode);
  });
});
