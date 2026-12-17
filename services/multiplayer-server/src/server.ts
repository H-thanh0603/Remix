import http from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';

export interface RoomPlayer {
  id: string;
  name: string;
  color: string;
  x: number;
  y: number;
  voiceMuted: boolean;
  joinedAt: number;
}

interface ConnectedClient {
  ws: WebSocket;
  player: RoomPlayer;
  roomId: string;
}

const MAX_PLAYERS_PER_ROOM = 8;
const PLAYER_COLORS = ['#38bdf8', '#f472b6', '#34d399', '#fbbf24', '#a78bfa', '#fb7185', '#2dd4bf', '#f97316'];

function signLiveKitJwt(apiKey: string, apiSecret: string, roomName: string, identity: string): string {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      iss: apiKey,
      sub: identity,
      nbf: now,
      exp: now + 3600,
      video: { roomJoin: true, room: roomName, canPublish: true, canSubscribe: true },
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', apiSecret).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
}

export function createMultiplayerServer() {
  const rooms = new Map<string, Map<string, ConnectedClient>>();
  const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? 'http://localhost:3000,http://127.0.0.1:3000')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const server = http.createServer((req, res) => {
    const reqOrigin = req.headers.origin;
    if (reqOrigin && allowedOrigins.includes(reqOrigin)) {
      res.setHeader('Access-Control-Allow-Origin', reqOrigin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'ok',
          service: 'verseloom-multiplayer-server',
          activeRooms: rooms.size,
          maxPlayersPerRoom: MAX_PLAYERS_PER_ROOM,
          voiceTransport: process.env.LIVEKIT_URL ? 'livekit_webrtc' : 'p2p_webrtc_signaling',
        })
      );
      return;
    }

    if (req.url === '/rooms') {
      const summary = Array.from(rooms.entries()).map(([roomId, members]) => ({
        roomId,
        playerCount: members.size,
        maxPlayers: MAX_PLAYERS_PER_ROOM,
        players: Array.from(members.values()).map((c) => c.player),
      }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ rooms: summary }));
      return;
    }

    if (req.url === '/voice/token' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk.toString();
        if (body.length > 8192) req.destroy();
      });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}') as { roomId?: string; identity?: string };
          const roomId = (parsed.roomId || 'lobby').slice(0, 64);
          const identity = (parsed.identity || `player_${crypto.randomBytes(3).toString('hex')}`).slice(0, 48);
          const lkUrl = process.env.LIVEKIT_URL;
          const lkKey = process.env.LIVEKIT_API_KEY;
          const lkSecret = process.env.LIVEKIT_API_SECRET;

          if (lkUrl && lkKey && lkSecret) {
            const token = signLiveKitJwt(lkKey, lkSecret, roomId, identity);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ mode: 'livekit', url: lkUrl, roomId, identity, token }));
          } else {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                mode: 'p2p_webrtc_signaling',
                roomId,
                identity,
                iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
              })
            );
          }
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid JSON payload' }));
        }
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  const wss = new WebSocketServer({ server });

  function broadcast(roomId: string, payload: unknown, excludeId?: string): void {
    const room = rooms.get(roomId);
    if (!room) return;
    const raw = JSON.stringify(payload);
    for (const [pid, client] of room.entries()) {
      if (excludeId && pid === excludeId) continue;
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(raw);
      }
    }
  }

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const roomId = (url.searchParams.get('worldId') || 'lobby').slice(0, 64);
    const playerName = (url.searchParams.get('name') || `Player_${crypto.randomBytes(2).toString('hex')}`)
      .replace(/[<>]/g, '')
      .slice(0, 24);
    const spawnX = Number(url.searchParams.get('x') ?? 8);
    const spawnY = Number(url.searchParams.get('y') ?? 9);

    let room = rooms.get(roomId);
    if (!room) {
      room = new Map();
      rooms.set(roomId, room);
    }

    if (room.size >= MAX_PLAYERS_PER_ROOM) {
      ws.send(JSON.stringify({ type: 'error', message: `Room '${roomId}' is full (${MAX_PLAYERS_PER_ROOM} players max).` }));
      ws.close();
      return;
    }

    const playerId = `mp_${crypto.randomBytes(4).toString('hex')}`;
    const player: RoomPlayer = {
      id: playerId,
      name: playerName,
      color: PLAYER_COLORS[room.size % PLAYER_COLORS.length],
      x: spawnX,
      y: spawnY,
      voiceMuted: true,
      joinedAt: Date.now(),
    };

    const client: ConnectedClient = { ws, player, roomId };
    room.set(playerId, client);

    ws.send(
      JSON.stringify({
        type: 'room_joined',
        roomId,
        self: player,
        players: Array.from(room.values()).map((c) => c.player),
      })
    );

    broadcast(roomId, { type: 'player_joined', player }, playerId);

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString()) as {
          type: string;
          x?: number;
          y?: number;
          text?: string;
          event?: string;
          targetId?: string;
          muted?: boolean;
          sdp?: unknown;
          candidate?: unknown;
        };

        switch (msg.type) {
          case 'move':
            if (typeof msg.x === 'number' && typeof msg.y === 'number') {
              player.x = msg.x;
              player.y = msg.y;
              broadcast(roomId, { type: 'player_moved', playerId, x: player.x, y: player.y }, playerId);
            }
            break;
          case 'chat':
            if (msg.text && msg.text.trim()) {
              broadcast(roomId, {
                type: 'chat',
                playerId,
                playerName: player.name,
                color: player.color,
                text: msg.text.slice(0, 300),
                timestamp: Date.now(),
              });
            }
            break;
          case 'world_event':
            broadcast(
              roomId,
              {
                type: 'world_event',
                playerId,
                playerName: player.name,
                event: msg.event ?? 'sync',
                timestamp: Date.now(),
              },
              playerId
            );
            break;
          case 'voice_toggle':
            player.voiceMuted = Boolean(msg.muted);
            broadcast(roomId, { type: 'voice_state', playerId, muted: player.voiceMuted });
            break;
          case 'rtc_offer':
          case 'rtc_answer':
          case 'rtc_ice':
            if (msg.targetId) {
              const target = room?.get(msg.targetId);
              if (target && target.ws.readyState === WebSocket.OPEN) {
                target.ws.send(
                  JSON.stringify({
                    type: msg.type,
                    fromId: playerId,
                    sdp: msg.sdp,
                    candidate: msg.candidate,
                  })
                );
              }
            }
            break;
        }
      } catch {
        // Ignore malformed packets
      }
    });

    ws.on('close', () => {
      room?.delete(playerId);
      broadcast(roomId, { type: 'player_left', playerId });
      if (room && room.size === 0) {
        rooms.delete(roomId);
      }
    });
  });

  return { server, wss, rooms };
}
