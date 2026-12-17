import crypto from 'node:crypto';
import Fastify, { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import { z } from 'zod';
import {
  ArtStyleSchema,
  compileIntentToDSL,
  compileRemixDSL,
  compileWorldEditDSL,
  serializeVerseDSLToYaml,
  WorldGenreSchema,
} from '@verseloom/verse-dsl';
import type { DiffOp } from '@verseloom/remix-graph';
import { WorldMemoryManager } from '@verseloom/npc-memory';
import {
  createCompilerTextCompleter,
  createGeminiAdapter,
  createOpenAICompatAdapter,
  ModelAdapter,
  NeuroSymbolicOrchestrator,
  SymbolicWorldEngine,
} from '@verseloom/neuro-symbolic';
import { AuthTokenPayload, SessionAuthService } from './auth.js';
import { GatewayRepository, WorldRecord } from './repository.js';

export interface ServerOptions {
  dataDir?: string | ':memory:';
  assetWorkerUrl?: string;
  authSecret?: string;
  billingWebhookSecret?: string;
  allowedOrigins?: string[];
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderOpenGraphSvg(world: WorldRecord): string {
  const accent = world.dsl.world.map.accentColor;
  const bg = world.dsl.world.map.ambientColor;
  const floor = world.dsl.world.map.floorColor;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${bg}"/>
      <stop offset="100%" stop-color="${floor}"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#g)"/>
  <rect x="44" y="44" width="1112" height="542" rx="28" fill="none" stroke="${accent}" stroke-opacity="0.45" stroke-width="3"/>
  <text x="86" y="122" fill="${accent}" font-family="system-ui,sans-serif" font-size="26" font-weight="700" letter-spacing="3">VERSELOOM • PLAYABLE WORLD</text>
  <text x="86" y="230" fill="#f8fafc" font-family="system-ui,sans-serif" font-size="54" font-weight="800">${escapeXml(world.title.slice(0, 42))}</text>
  <text x="86" y="295" fill="#cbd5e1" font-family="system-ui,sans-serif" font-size="28">${escapeXml(world.subtitle.slice(0, 74))}</text>
  <rect x="86" y="360" width="260" height="54" rx="14" fill="${accent}" fill-opacity="0.18" stroke="${accent}"/>
  <text x="112" y="395" fill="#f8fafc" font-family="monospace" font-size="22">${escapeXml(world.style)}</text>
  <text x="86" y="495" fill="#94a3b8" font-family="monospace" font-size="22">NPCs: ${world.dsl.npcs.length} • Rules: ${world.dsl.world.rules.length} • Plays: ${world.playCount} • Remixes: ${world.remixCount}</text>
  <text x="86" y="540" fill="${accent}" font-family="monospace" font-size="20">commit:${world.commitHash} • Click to Play in 3s</text>
</svg>`;
}

export async function buildApiServer(options: ServerOptions = {}): Promise<{
  app: FastifyInstance;
  repo: GatewayRepository;
  memoryManager: WorldMemoryManager;
  orchestrator: NeuroSymbolicOrchestrator;
  auth: SessionAuthService;
}> {
  const dataDir = options.dataDir ?? process.env.VERSELOOM_DATA_DIR ?? './data';
  const assetWorkerUrl = options.assetWorkerUrl ?? process.env.ASSET_WORKER_URL ?? 'http://localhost:4003';
  const billingWebhookSecret = options.billingWebhookSecret ?? process.env.BILLING_WEBHOOK_SECRET;
  const allowedOrigins = options.allowedOrigins ??
    (process.env.ALLOWED_ORIGINS ?? 'http://localhost:3000,http://127.0.0.1:3000')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  const app = Fastify({ logger: false });

  await app.register(cors, {
    origin(origin, cb) {
      if (!origin || allowedOrigins.includes(origin)) {
        cb(null, true);
      } else {
        cb(new Error('Origin not allowed by CORS policy'), false);
      }
    },
    credentials: true,
  });

  const repo = new GatewayRepository(dataDir);
  const memoryManager = new WorldMemoryManager(dataDir);
  const auth = new SessionAuthService(options.authSecret);

  // Wire Tiered Model Router: Gemini native OR OpenAI-compatible OR $0 local Neuro-Symbolic
  let llmAdapter: ModelAdapter | undefined;
  let llmMode = 'local_neuro_symbolic_zero_cost';
  if (process.env.LLM_PROVIDER !== 'local') {
    if (process.env.GEMINI_API_KEY) {
      llmAdapter = createGeminiAdapter({
        apiKey: process.env.GEMINI_API_KEY,
        fastModel: process.env.LLM_FAST_MODEL,
        frontierModel: process.env.LLM_FRONTIER_MODEL,
      });
      llmMode = 'gemini_tiered';
    } else if (process.env.OPENAI_API_KEY) {
      llmAdapter = createOpenAICompatAdapter({
        apiKey: process.env.OPENAI_API_KEY,
        baseUrl: process.env.OPENAI_BASE_URL,
        fastModel: process.env.LLM_FAST_MODEL,
        frontierModel: process.env.LLM_FRONTIER_MODEL,
      });
      llmMode = 'openai_compat_tiered';
    }
  }

  const compilerLlmComplete =
    process.env.LLM_PROVIDER !== 'local'
      ? createCompilerTextCompleter({
          geminiApiKey: process.env.GEMINI_API_KEY,
          openaiApiKey: process.env.OPENAI_API_KEY,
          openaiBaseUrl: process.env.OPENAI_BASE_URL,
          model: process.env.LLM_FRONTIER_MODEL,
        })
      : undefined;

  const orchestrator = new NeuroSymbolicOrchestrator({ adapter: llmAdapter });
  const sessions = new Map<string, SymbolicWorldEngine>();

  function requireAuth(req: FastifyRequest, reply: FastifyReply): AuthTokenPayload | null {
    const payload = auth.extractFromRequest(req);
    if (!payload) {
      reply.code(401).send({ error: 'Authentication required. Call POST /api/auth/session first.' });
      return null;
    }
    return payload;
  }

  function getOrRestoreSession(sessionId: string): SymbolicWorldEngine | null {
    const cached = sessions.get(sessionId);
    if (cached) return cached;
    const persisted = repo.loadSession(sessionId);
    if (!persisted) return null;
    const world = repo.getWorld(persisted.worldId);
    if (!world) return null;
    const restored = SymbolicWorldEngine.restore(world.dsl, persisted.snapshot);
    sessions.set(sessionId, restored);
    return restored;
  }

  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Content-Security-Policy', "frame-ancestors 'none'");
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    return payload;
  });

  app.addHook('onClose', async () => {
    memoryManager.closeAll();
    repo.close();
  });

  app.get('/', async () => ({
    service: 'verseloom-api-gateway',
    status: 'ok',
    health: '/health',
    feed: '/api/feed',
  }));

  app.get('/health', async () => ({
    status: 'ok',
    service: 'verseloom-api-gateway',
    llmMode,
    compilerLlmWired: Boolean(compilerLlmComplete),
    sessionPersistence: 'sqlite',
    casStats: repo.remixGraph.getCasStats(),
  }));

  // 0. Zero-Friction Signed Session Auth (prevents authorId/playerId spoofing & IDOR)
  const AuthSessionBody = z.object({
    displayName: z.string().trim().min(1).max(48).default('Bạn (Creator)'),
  });

  app.post('/api/auth/session', async (req, reply) => {
    const parsed = AuthSessionBody.safeParse(req.body ?? {});
    const displayName = parsed.success ? parsed.data.displayName : 'Bạn (Creator)';
    const userId = `u_${crypto.randomBytes(6).toString('hex')}`;
    const user = repo.ensureUser(userId, displayName, 'free');
    const token = auth.signToken(user.id, user.name);
    return reply.code(201).send({ token, user });
  });

  app.get('/api/auth/me', async (req, reply) => {
    const claims = requireAuth(req, reply);
    if (!claims) return;
    const user = repo.ensureUser(claims.sub, claims.name);
    return { user };
  });

  // 1. Discovery Feed (TikTok-style playable worlds)
  const FeedQuerySchema = z.object({
    sort: z.enum(['trending', 'newest', 'remixes']).default('trending'),
  });

  app.get('/api/feed', async (req) => {
    const parsed = FeedQuerySchema.safeParse(req.query);
    const sort = parsed.success ? parsed.data.sort : 'trending';
    const worlds = repo.listWorlds(sort);
    return {
      items: worlds.map((w) => ({
        id: w.id,
        title: w.title,
        subtitle: w.subtitle,
        description: w.description,
        style: w.style,
        genre: w.genre,
        authorId: w.authorId,
        authorName: w.authorName,
        commitHash: w.commitHash,
        parentWorldId: w.parentWorldId,
        playCount: w.playCount,
        likeCount: w.likeCount,
        remixCount: w.remixCount,
        tags: w.tags,
        npcCount: w.dsl.npcs.length,
        ruleCount: w.dsl.world.rules.length,
        accentColor: w.dsl.world.map.accentColor,
        ambientColor: w.dsl.world.map.ambientColor,
        ogImageUrl: `/api/worlds/${w.id}/og.svg`,
        createdAt: w.createdAt,
      })),
    };
  });

  // 2. Get full World detail + YAML + Attribution Graph
  app.get('/api/worlds/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const world = repo.getWorld(id);
    if (!world) return reply.code(404).send({ error: 'World not found' });
    const graph = repo.remixGraph.getAttributionGraph(world.commitHash);
    return {
      world,
      yaml: serializeVerseDSLToYaml(world.dsl),
      attributionGraph: graph,
    };
  });

  app.get('/api/worlds/:id/og.svg', async (req, reply) => {
    const { id } = req.params as { id: string };
    const world = repo.getWorld(id);
    if (!world) return reply.code(404).send('Not found');
    return reply.type('image/svg+xml').send(renderOpenGraphSvg(world));
  });

  // 3. Intent-to-DSL Compiler (Authenticated + Monthly Quota Enforced + Wired LLM Complete)
  const CompileBodySchema = z.object({
    prompt: z.string().min(4).max(1000),
    style: ArtStyleSchema.optional(),
    genre: WorldGenreSchema.optional(),
    authorName: z.string().trim().min(1).max(48).optional(),
  });

  app.post('/api/worlds/compile', async (req, reply) => {
    const claims = requireAuth(req, reply);
    if (!claims) return;

    const parsed = CompileBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid compile payload', issues: parsed.error.issues });
    }

    const user = repo.ensureUser(claims.sub, parsed.data.authorName || claims.name);
    if (user.worldsCreatedThisMonth >= user.monthlyQuota) {
      return reply.code(402).send({
        error: 'MONTHLY_QUOTA_EXCEEDED',
        message: `Gói Free chỉ tạo tối đa ${user.monthlyQuota} thế giới/tháng. Nâng cấp Creator Pro để tạo không giới hạn.`,
        quota: { used: user.worldsCreatedThisMonth, limit: user.monthlyQuota, plan: user.plan },
      });
    }

    const { prompt, style, genre } = parsed.data;
    const authorId = user.id;
    const authorName = parsed.data.authorName || user.name;

    const compiled = await compileIntentToDSL({
      prompt,
      style,
      genre,
      authorId,
      llmComplete: compilerLlmComplete,
    });

    // Best-effort asset pipeline warm-up ("Generate Once, Play Millions")
    try {
      const assetRes = await fetch(`${assetWorkerUrl}/api/assets/generate-bundle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          world_id: compiled.world.world.id,
          title: compiled.world.world.title,
          style: compiled.world.world.style,
          accent_color: compiled.world.world.map.accentColor,
          npcs: compiled.world.npcs.map((n) => ({ id: n.id, name: n.name, color: n.accentColor })),
        }),
        signal: AbortSignal.timeout(2500),
      });
      if (assetRes.ok) {
        const bundle = (await assetRes.json()) as { cover_url?: string; tileset_url?: string };
        compiled.world.assetManifest.coverUrl = bundle.cover_url;
        compiled.world.assetManifest.tilesetUrl = bundle.tileset_url;
      }
    } catch {
      // Asset worker optional in standalone mode
    }

    const published = repo.publishWorld({
      dsl: compiled.world,
      authorId,
      authorName,
      message: `Prompt-to-Playable: ${prompt.slice(0, 80)}`,
    });

    return reply.code(201).send({
      world: published.world,
      commit: published.commit,
      validation: compiled.validation,
      compilerMode: compiled.compilerMode,
      compileTimeMs: compiled.compileTimeMs,
      yaml: serializeVerseDSLToYaml(compiled.world),
    });
  });

  // 4. 1-Click Remix (Authenticated + Git-for-Worlds CAS Diff + Attribution Graph)
  const RemixBodySchema = z.object({
    remixPrompt: z.string().min(3).max(800),
    newTitle: z.string().max(120).optional(),
    newStyle: ArtStyleSchema.optional(),
    authorName: z.string().trim().min(1).max(48).optional(),
  });

  app.post('/api/worlds/:id/remix', async (req, reply) => {
    const claims = requireAuth(req, reply);
    if (!claims) return;

    const { id } = req.params as { id: string };
    const base = repo.getWorld(id);
    if (!base) return reply.code(404).send({ error: 'Base world not found' });

    const parsed = RemixBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid remix payload', issues: parsed.error.issues });
    }

    const user = repo.ensureUser(claims.sub, parsed.data.authorName || claims.name);
    if (user.worldsCreatedThisMonth >= user.monthlyQuota) {
      return reply.code(402).send({
        error: 'MONTHLY_QUOTA_EXCEEDED',
        message: `Đã hết hạn mức ${user.monthlyQuota} thế giới/tháng của gói Free.`,
      });
    }

    const compiled = compileRemixDSL({
      baseWorld: base.dsl,
      remixPrompt: parsed.data.remixPrompt,
      newTitle: parsed.data.newTitle,
      newStyle: parsed.data.newStyle,
    });

    const published = repo.publishWorld({
      dsl: compiled.world,
      authorId: user.id,
      authorName: parsed.data.authorName || user.name,
      message: `Remix from ${base.id}: ${parsed.data.remixPrompt.slice(0, 80)}`,
      parentWorldId: base.id,
    });

    const graph = repo.remixGraph.getAttributionGraph(published.commit.hash);

    return reply.code(201).send({
      world: published.world,
      commit: published.commit,
      attributionGraph: graph,
      compileTimeMs: compiled.compileTimeMs,
    });
  });

  app.get('/api/worlds/:id/graph', async (req, reply) => {
    const { id } = req.params as { id: string };
    const world = repo.getWorld(id);
    if (!world) return reply.code(404).send({ error: 'World not found' });
    return {
      graph: repo.remixGraph.getAttributionGraph(world.commitHash),
      casStats: repo.remixGraph.getCasStats(),
    };
  });

  // Compact JSON Diff Viewer endpoint (reads immutable CAS diff_patch blob)
  app.get('/api/worlds/:id/diff', async (req, reply) => {
    const { id } = req.params as { id: string };
    const world = repo.getWorld(id);
    if (!world) return reply.code(404).send({ error: 'World not found' });
    const commit = repo.remixGraph.getCommit(world.commitHash);
    if (!commit) return reply.code(404).send({ error: 'Commit not found' });
    const ops = commit.diffBlobHash
      ? repo.remixGraph.getBlob<DiffOp[]>(commit.diffBlobHash) ?? []
      : [];
    return {
      worldId: world.id,
      commitHash: commit.hash,
      parentHash: commit.parentHash,
      diffBytes: commit.diffBytes,
      fullBytes: commit.fullBytes,
      storageSavingsPct: commit.storageSavingsPct,
      ops,
    };
  });

  // Live Chat-to-Edit World (in-place commit for author; safe auto-fork for non-author -> 0 IDOR)
  const EditWorldBodySchema = z.object({
    instruction: z.string().min(3).max(800),
  });

  app.post('/api/worlds/:id/edit', async (req, reply) => {
    const claims = requireAuth(req, reply);
    if (!claims) return;

    const { id } = req.params as { id: string };
    const base = repo.getWorld(id);
    if (!base) return reply.code(404).send({ error: 'World not found' });

    const parsed = EditWorldBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid edit instruction', issues: parsed.error.issues });
    }

    const edited = await compileWorldEditDSL({
      baseWorld: base.dsl,
      instruction: parsed.data.instruction,
      llmComplete: compilerLlmComplete,
    });

    const isOwner = base.authorId === claims.sub;
    if (isOwner) {
      const updated = repo.updateWorldRevision({
        worldId: base.id,
        dsl: edited.world,
        authorId: claims.sub,
        authorName: claims.name,
        message: `Live Edit: ${parsed.data.instruction.slice(0, 80)}`,
      });
      const graph = repo.remixGraph.getAttributionGraph(updated.commit.hash);
      return reply.code(200).send({
        mode: 'in_place_revision',
        world: updated.world,
        commit: updated.commit,
        appliedChanges: edited.appliedChanges,
        validation: edited.validation,
        attributionGraph: graph,
        yaml: serializeVerseDSLToYaml(updated.world.dsl),
      });
    }

    // Non-owner editing a community world automatically forks a safe Remix branch (enforcing quota)
    const user = repo.ensureUser(claims.sub, claims.name);
    if (user.worldsCreatedThisMonth >= user.monthlyQuota) {
      return reply.code(402).send({
        error: 'MONTHLY_QUOTA_EXCEEDED',
        message: `Cần tạo nhánh Remix cho thế giới người khác nhưng đã hết hạn mức ${user.monthlyQuota} thế giới/tháng gói Free.`,
      });
    }

    const forkDsl = JSON.parse(JSON.stringify(edited.world)) as typeof edited.world;
    forkDsl.world.id = `${base.id.slice(0, 18)}_edit_${crypto.randomBytes(3).toString('hex')}`;
    const forked = repo.publishWorld({
      dsl: forkDsl,
      authorId: claims.sub,
      authorName: claims.name,
      message: `Live Edit Fork: ${parsed.data.instruction.slice(0, 80)}`,
      parentWorldId: base.id,
    });
    const graph = repo.remixGraph.getAttributionGraph(forked.commit.hash);
    return reply.code(201).send({
      mode: 'forked_revision',
      world: forked.world,
      commit: forked.commit,
      appliedChanges: edited.appliedChanges,
      validation: edited.validation,
      attributionGraph: graph,
      yaml: serializeVerseDSLToYaml(forked.world.dsl),
    });
  });

  app.post('/api/worlds/:id/like', async (req, reply) => {
    const { id } = req.params as { id: string };
    const world = repo.getWorld(id);
    if (!world) return reply.code(404).send({ error: 'World not found' });
    const likeCount = repo.incrementLike(id);
    return { id, likeCount };
  });

  const TipBodySchema = z.object({
    amountUsd: z.number().min(0.5).max(500).default(5),
  });

  app.post('/api/worlds/:id/tip', async (req, reply) => {
    const claims = requireAuth(req, reply);
    if (!claims) return;

    const { id } = req.params as { id: string };
    const parsed = TipBodySchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid tip amount' });
    try {
      const ledger = repo.recordTip({
        worldId: id,
        tipperName: claims.name,
        grossAmountUsd: parsed.data.amountUsd,
      });
      return reply.code(201).send({ ledger });
    } catch (e) {
      return reply.code(404).send({ error: (e as Error).message });
    }
  });

  // 5. Playable Runtime Sessions (Authenticated Ownership + SQLite Persisted)
  const CreateSessionSchema = z.object({
    worldId: z.string().min(1),
  });

  app.post('/api/sessions', async (req, reply) => {
    const claims = requireAuth(req, reply);
    if (!claims) return;

    const parsed = CreateSessionSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid session payload' });
    const world = repo.getWorld(parsed.data.worldId);
    if (!world) return reply.code(404).send({ error: 'World not found' });

    repo.incrementPlay(world.id);
    const sessionId = `sess_${crypto.randomBytes(8).toString('hex')}`;
    const engine = new SymbolicWorldEngine(world.dsl, sessionId, claims.sub);
    const snap = engine.getSnapshot();
    sessions.set(sessionId, engine);
    repo.saveSession(snap);

    return reply.code(201).send({
      sessionId,
      world: world.dsl,
      snapshot: snap,
      attributionGraph: repo.remixGraph.getAttributionGraph(world.commitHash),
    });
  });

  function requireOwnedSession(sessionId: string, claims: AuthTokenPayload, reply: FastifyReply): SymbolicWorldEngine | null {
    const engine = getOrRestoreSession(sessionId);
    if (!engine) {
      reply.code(404).send({ error: 'Session not found' });
      return null;
    }
    if (engine.getSnapshot().playerId !== claims.sub) {
      reply.code(403).send({ error: 'Forbidden: session belongs to another player' });
      return null;
    }
    return engine;
  }

  app.get('/api/sessions/:sessionId', async (req, reply) => {
    const claims = requireAuth(req, reply);
    if (!claims) return;
    const { sessionId } = req.params as { sessionId: string };
    const engine = requireOwnedSession(sessionId, claims, reply);
    if (!engine) return;
    return { snapshot: engine.getSnapshot(), world: engine.dsl };
  });

  app.post('/api/sessions/:sessionId/move', async (req, reply) => {
    const claims = requireAuth(req, reply);
    if (!claims) return;
    const { sessionId } = req.params as { sessionId: string };
    const engine = requireOwnedSession(sessionId, claims, reply);
    if (!engine) return;
    const body = req.body as { dx?: number; dy?: number };
    orchestrator.recordLocalOp();
    const res = engine.movePlayer(Number(body.dx ?? 0), Number(body.dy ?? 0));
    repo.saveSession(res.snapshot);
    return res;
  });

  app.post('/api/sessions/:sessionId/interact', async (req, reply) => {
    const claims = requireAuth(req, reply);
    if (!claims) return;
    const { sessionId } = req.params as { sessionId: string };
    const engine = requireOwnedSession(sessionId, claims, reply);
    if (!engine) return;
    const body = req.body as { targetId?: string };
    if (!body.targetId) return reply.code(400).send({ error: 'targetId required' });
    orchestrator.recordLocalOp();
    const res = engine.interactTarget(body.targetId);
    repo.saveSession(res.snapshot);
    return res;
  });

  app.post('/api/sessions/:sessionId/talk', async (req, reply) => {
    const claims = requireAuth(req, reply);
    if (!claims) return;
    const { sessionId } = req.params as { sessionId: string };
    const engine = requireOwnedSession(sessionId, claims, reply);
    if (!engine) return;
    const body = req.body as { npcId?: string; message?: string };
    if (!body.npcId || !body.message) {
      return reply.code(400).send({ error: 'npcId and message required' });
    }
    const memStore = memoryManager.getStore(engine.dsl.world.id);
    const result = await orchestrator.talkToNpc({
      engine,
      memoryStore: memStore,
      npcId: body.npcId,
      playerMessage: body.message,
    });
    repo.saveSession(result.snapshot);
    return result;
  });

  app.post('/api/sessions/:sessionId/accuse', async (req, reply) => {
    const claims = requireAuth(req, reply);
    if (!claims) return;
    const { sessionId } = req.params as { sessionId: string };
    const engine = requireOwnedSession(sessionId, claims, reply);
    if (!engine) return;
    const body = req.body as { npcId?: string };
    if (!body.npcId) return reply.code(400).send({ error: 'npcId required' });
    const res = engine.accuseNpc(body.npcId);
    repo.saveSession(res.snapshot);
    return res;
  });

  app.get('/api/sessions/:sessionId/memories/:npcId', async (req, reply) => {
    const claims = requireAuth(req, reply);
    if (!claims) return;
    const { sessionId, npcId } = req.params as { sessionId: string; npcId: string };
    const engine = requireOwnedSession(sessionId, claims, reply);
    if (!engine) return;
    const snap = engine.getSnapshot();
    const memStore = memoryManager.getStore(engine.dsl.world.id);
    return {
      npcId,
      memories: memStore.getAllMemoriesForNpc(npcId, snap.playerId, 30),
      currentPlan: memStore.getCurrentPlan(npcId, snap.playerId),
    };
  });

  // 6. Live B2C Unit Economics + Authenticated Billing
  app.get('/api/economics', async (req) => {
    const claims = auth.extractFromRequest(req);
    const userProfile = claims
      ? repo.ensureUser(claims.sub, claims.name)
      : repo.ensureUser('u_guest', 'Bạn (Player)');
    return {
      economics: orchestrator.getEconomics(),
      casStats: repo.remixGraph.getCasStats(),
      recentTips: repo.listTips(15),
      userProfile,
    };
  });

  const UpgradeBodySchema = z.object({
    plan: z.enum(['free', 'creator_pro']),
    confirmDemoUpgrade: z.boolean().optional(),
  });

  app.post('/api/billing/upgrade', async (req, reply) => {
    const claims = requireAuth(req, reply);
    if (!claims) return;

    const parsed = UpgradeBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid plan payload' });
    }

    // Enforce signed billing webhook header whenever BILLING_WEBHOOK_SECRET is configured
    if (billingWebhookSecret) {
      const sig = req.headers['x-billing-signature'] as string | undefined;
      const raw = JSON.stringify({ sub: claims.sub, plan: parsed.data.plan });
      if (!auth.verifyBillingSignature(raw, sig, billingWebhookSecret)) {
        return reply.code(403).send({ error: 'Invalid billing signature' });
      }
    } else if (!parsed.data.confirmDemoUpgrade) {
      return reply.code(403).send({ error: 'Missing confirmDemoUpgrade flag in local demo billing mode' });
    }

    const profile = repo.upgradeUserPlan(claims.sub, claims.name, parsed.data.plan);
    return { profile };
  });

  return { app, repo, memoryManager, orchestrator, auth };
}
