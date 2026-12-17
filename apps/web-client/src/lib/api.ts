import type { VerseWorldDSL } from '@verseloom/verse-dsl';

export const API_URL =
  process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4001';
export const MULTIPLAYER_WS_URL =
  process.env.NEXT_PUBLIC_MULTIPLAYER_WS_URL ?? 'ws://localhost:4002';
export const ASSET_URL =
  process.env.NEXT_PUBLIC_ASSET_URL ?? 'http://localhost:4003';

const TOKEN_STORAGE_KEY = 'verseloom_auth_token_v1';

export interface FeedWorldItem {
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
  npcCount: number;
  ruleCount: number;
  accentColor: string;
  ambientColor: string;
  ogImageUrl: string;
  createdAt: number;
}

export interface WorldCommitInfo {
  hash: string;
  worldId: string;
  title: string;
  parentHash: string | null;
  rootHash: string;
  depth: number;
  authorId: string;
  authorName: string;
  message: string;
  diffBytes: number;
  fullBytes: number;
  storageSavingsPct: number;
  createdAt: number;
}

export interface RevenueSplitShare {
  recipientId: string;
  recipientName: string;
  role: string;
  sharePct: number;
  amountUsd: number;
}

export interface AttributionGraph {
  commit: WorldCommitInfo;
  lineage: WorldCommitInfo[];
  children: WorldCommitInfo[];
  revenueSplitSample10Usd: RevenueSplitShare[];
}

export interface WorldSnapshot {
  sessionId: string;
  worldId: string;
  playerId: string;
  turn: number;
  status: 'playing' | 'won' | 'lost';
  statusMessage?: string;
  timeRemaining: number;
  player: {
    position: { x: number; y: number };
    hp: number;
    maxHp: number;
    inventory: string[];
    clues: string[];
  };
  npcs: Record<
    string,
    {
      id: string;
      name: string;
      role: string;
      position: { x: number; y: number };
      hp: number;
      maxHp: number;
      alive: boolean;
      trust: number;
      clueShared: boolean;
      itemGiven: boolean;
    }
  >;
  doors: Record<string, { id: string; name: string; locked: boolean; position: { x: number; y: number } }>;
  worldItems: Record<string, { id: string; name: string; position: { x: number; y: number }; pickedUp: boolean }>;
  quests: Record<string, { id: string; title: string; description: string; status: string }>;
  flags: string[];
  eventLog: Array<{ turn: number; timestamp: number; kind: string; message: string }>;
}

export interface NpcDialogueReply {
  npcId: string;
  npcName: string;
  replyText: string;
  emotion: string;
  tierUsed: string;
  cacheHit: boolean;
  cacheSimilarity: number;
  latencyMs: number;
  estimatedCostUsd: number;
  recalledMemories: Array<{ id: number; kind: string; content: string; importance: number; score?: number }>;
  reflectionTriggered: boolean;
  currentPlan: string | null;
  ruleMessages: string[];
  proposalAudits: Array<{ proposal: Record<string, unknown>; approved: boolean; reason: string }>;
  snapshot: WorldSnapshot;
  voiceProfile: { voiceId: string; pitch: number; rate: number; tone: string };
}

let inFlightAuth: Promise<string> | null = null;

export async function ensureAuthToken(forceRefresh = false): Promise<string> {
  if (typeof window !== 'undefined' && !forceRefresh) {
    const existing = window.localStorage.getItem(TOKEN_STORAGE_KEY);
    if (existing) return existing;
  }
  if (!inFlightAuth) {
    inFlightAuth = fetch(`${API_URL}/api/auth/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'Bạn (Player)' }),
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Auth bootstrap failed (${res.status})`);
        const data = (await res.json()) as { token: string };
        if (typeof window !== 'undefined') {
          window.localStorage.setItem(TOKEN_STORAGE_KEY, data.token);
        }
        return data.token;
      })
      .finally(() => {
        inFlightAuth = null;
      });
  }
  return inFlightAuth;
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const isPrivateGet =
    path.startsWith('/api/sessions') ||
    path.startsWith('/api/auth/me') ||
    path.startsWith('/api/economics');
  const needsAuth = method !== 'GET' || isPrivateGet;

  let token = '';
  if (needsAuth) {
    try {
      token = await ensureAuthToken();
    } catch {
      // Let request proceed and surface error if endpoint enforces auth
    }
  }

  const doRequest = (bearer: string) =>
    fetch(`${API_URL}${path}`, {
      ...init,
      headers: {
        ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
        ...init?.headers,
      },
      cache: 'no-store',
    });

  let res = await doRequest(token);

  // If server restarted with a fresh ephemeral secret, refresh guest session transparently once
  if (res.status === 401 && path !== '/api/auth/session') {
    const freshToken = await ensureAuthToken(true);
    res = await doRequest(freshToken);
  }

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`API ${res.status}: ${text}`);
  }
  return (await res.json()) as T;
}

export interface SessionCreateResponse {
  sessionId: string;
  world: VerseWorldDSL;
  snapshot: WorldSnapshot;
  attributionGraph: AttributionGraph | null;
}
