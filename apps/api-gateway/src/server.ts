import crypto from 'node:crypto';
import Fastify, { FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import { z } from 'zod';
import {
  ArtStyleSchema,
  compileIntentToDSL,
  compileRemixDSL,
  serializeVerseDSLToYaml,
  WorldGenreSchema,
} from '@verseloom/verse-dsl';
import { WorldMemoryManager } from '@verseloom/npc-memory';
import {
  createOpenAICompatAdapter,
  NeuroSymbolicOrchestrator,
  SymbolicWorldEngine,
} from '@verseloom/neuro-symbolic';
import { GatewayRepository, WorldRecord } from './repository.js';

export interface ServerOptions {
  dataDir?: string | ':memory:';
  assetWorkerUrl?: string;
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
}> {
  const dataDir = options.dataDir ?? process.env.VERSELOOM_DATA_DIR ?? './data';
  const assetWorkerUrl = options.assetWorkerUrl ?? process.env.ASSET_WORKER_URL ?? 'http://localhost:4003';
  const app = Fastify({ logger: false });

  await app.register(cors, { origin: true });

  const repo = new GatewayRepository(dataDir);
  const memoryManager = new WorldMemoryManager(dataDir);

  const llmAdapter =
    process.env.OPENAI_API_KEY && process.env.LLM_PROVIDER !== 'local'
      ? createOpenAICompatAdapter({
          apiKey: process.env.OPENAI_API_KEY,
          baseUrl: process.env.OPENAI_BASE_URL,
          fastModel: process.env.LLM_FAST_MODEL,
          frontierModel: process.env.LLM_FRONTIER_MODEL,
        })
      : undefined;

  const orchestrator = new NeuroSymbolicOrchestrator({ adapter: llmAdapter });
  const sessions = new Map<string, SymbolicWorldEngine>();

  app.addHook('onClose', async () => {
    memoryManager.closeAll();
    repo.close();
  });

  app.get('/health', async () => ({
    status: 'ok',
    service: 'verseloom-api-gateway',
    llmMode: llmAdapter ? 'remote_tiered' : 'local_neuro_symbolic_zero_cost',
    casStats: repo.remixGraph.getCasStats(),
  }));

  // 1. Discovery Feed (TikTok-style playable worlds)
  app.get('/api/feed', async (req) => {
    const query = req.query as { sort?: 'trending' | 'newest' | 'remixes' };
    const worlds = repo.listWorlds(query.sort ?? 'trending');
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

  // Dynamic OpenGraph preview SVG
  app.get('/api/worlds/:id/og.svg', async (req, reply) => {
    const { id } = req.params as { id: string };
    const world = repo.getWorld(id);
    if (!world) return reply.code(404).send('Not found');
    return reply.type('image/svg+xml').send(renderOpenGraphSvg(world));
  });

  // 3. Intent-to-DSL Compiler (Prompt -> Validated Playable World in <30s)
  const CompileBodySchema = z.object({
    prompt: z.string().min(4).max(1000),
    style: ArtStyleSchema.optional(),
    genre: WorldGenreSchema.optional(),
    authorId: z.string().default('u_guest'),
    authorName: z.string().default('Bạn (Creator)'),
  });

  app.post('/api/worlds/compile', async (req, reply) => {
    const parsed = CompileBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid compile payload', issues: parsed.error.issues });
    }
    const { prompt, style, genre, authorId, authorName } = parsed.data;
    const compiled = await compileIntentToDSL({ prompt, style, genre, authorId });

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
        signal: AbortSignal.timeout(1500),
      });
      if (assetRes.ok) {
        const bundle = (await assetRes.json()) as { cover_url?: string; tileset_url?: string };
        compiled.world.assetManifest.coverUrl = bundle.cover_url;
        compiled.world.assetManifest.tilesetUrl = bundle.tileset_url;
      }
    } catch {
      // Asset worker is optional during local standalone mode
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

  // 4. 1-Click Remix (Git-for-Worlds Fork + CAS Diff + Attribution Graph)
  const RemixBodySchema = z.object({
    remixPrompt: z.string().min(3).max(800),
    newTitle: z.string().max(120).optional(),
    newStyle: ArtStyleSchema.optional(),
    authorId: z.string().default('u_guest'),
    authorName: z.string().default('Bạn (Remixer)'),
  });

  app.post('/api/worlds/:id/remix', async (req, reply) => {
    const { id } = req.params as { id: string };
    const base = repo.getWorld(id);
    if (!base) return reply.code(404).send({ error: 'Base world not found' });

    const parsed = RemixBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid remix payload', issues: parsed.error.issues });
    }

    const compiled = compileRemixDSL({
      baseWorld: base.dsl,
      remixPrompt: parsed.data.remixPrompt,
      newTitle: parsed.data.newTitle,
      newStyle: parsed.data.newStyle,
    });

    const published = repo.publishWorld({
      dsl: compiled.world,
      authorId: parsed.data.authorId,
      authorName: parsed.data.authorName,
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

  app.post('/api/worlds/:id/like', async (req, reply) => {
    const { id } = req.params as { id: string };
    const world = repo.getWorld(id);
    if (!world) return reply.code(404).send({ error: 'World not found' });
    const likeCount = repo.incrementLike(id);
    return { id, likeCount };
  });

  // Creator Economy Tipping with Automatic 70/10/20 Attribution Split
  const TipBodySchema = z.object({
    tipperName: z.string().min(1).default('Fan #1'),
    amountUsd: z.number().min(0.5).max(500).default(5),
  });

  app.post('/api/worlds/:id/tip', async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = TipBodySchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid tip amount' });
    try {
      const ledger = repo.recordTip({
        worldId: id,
        tipperName: parsed.data.tipperName,
        grossAmountUsd: parsed.data.amountUsd,
      });
      return reply.code(201).send({ ledger });
    } catch (e) {
      return reply.code(404).send({ error: (e as Error).message });
    }
  });

  // 5. Playable Runtime Sessions (Neuro-Symbolic World State)
  const CreateSessionSchema = z.object({
    worldId: z.string().min(1),
    playerId: z.string().default('player_local'),
  });

  app.post('/api/sessions', async (req, reply) => {
    const parsed = CreateSessionSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid session payload' });
    const world = repo.getWorld(parsed.data.worldId);
    if (!world) return reply.code(404).send({ error: 'World not found' });

    repo.incrementPlay(world.id);
    const sessionId = `sess_${crypto.randomBytes(6).toString('hex')}`;
    const engine = new SymbolicWorldEngine(world.dsl, sessionId, parsed.data.playerId);
    sessions.set(sessionId, engine);

    return reply.code(201).send({
      sessionId,
      world: world.dsl,
      snapshot: engine.getSnapshot(),
      attributionGraph: repo.remixGraph.getAttributionGraph(world.commitHash),
    });
  });

  app.get('/api/sessions/:sessionId', async (req, reply) => {
    const { sessionId } = req.params as { sessionId: string };
    const engine = sessions.get(sessionId);
    if (!engine) return reply.code(404).send({ error: 'Session not found' });
    return { snapshot: engine.getSnapshot(), world: engine.dsl };
  });

  app.post('/api/sessions/:sessionId/move', async (req, reply) => {
    const { sessionId } = req.params as { sessionId: string };
    const engine = sessions.get(sessionId);
    if (!engine) return reply.code(404).send({ error: 'Session not found' });
    const body = req.body as { dx?: number; dy?: number };
    orchestrator.recordLocalOp();
    return engine.movePlayer(Number(body.dx ?? 0), Number(body.dy ?? 0));
  });

  app.post('/api/sessions/:sessionId/interact', async (req, reply) => {
    const { sessionId } = req.params as { sessionId: string };
    const engine = sessions.get(sessionId);
    if (!engine) return reply.code(404).send({ error: 'Session not found' });
    const body = req.body as { targetId?: string };
    if (!body.targetId) return reply.code(400).send({ error: 'targetId required' });
    orchestrator.recordLocalOp();
    return engine.interactTarget(body.targetId);
  });

  app.post('/api/sessions/:sessionId/talk', async (req, reply) => {
    const { sessionId } = req.params as { sessionId: string };
    const engine = sessions.get(sessionId);
    if (!engine) return reply.code(404).send({ error: 'Session not found' });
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
    return result;
  });

  app.post('/api/sessions/:sessionId/accuse', async (req, reply) => {
    const { sessionId } = req.params as { sessionId: string };
    const engine = sessions.get(sessionId);
    if (!engine) return reply.code(404).send({ error: 'Session not found' });
    const body = req.body as { npcId?: string };
    if (!body.npcId) return reply.code(400).send({ error: 'npcId required' });
    return engine.accuseNpc(body.npcId);
  });

  app.get('/api/sessions/:sessionId/memories/:npcId', async (req, reply) => {
    const { sessionId, npcId } = req.params as { sessionId: string; npcId: string };
    const engine = sessions.get(sessionId);
    if (!engine) return reply.code(404).send({ error: 'Session not found' });
    const snap = engine.getSnapshot();
    const memStore = memoryManager.getStore(engine.dsl.world.id);
    return {
      npcId,
      memories: memStore.getAllMemoriesForNpc(npcId, snap.playerId, 30),
      currentPlan: memStore.getCurrentPlan(npcId, snap.playerId),
    };
  });

  // 6. Live B2C Unit Economics + Billing
  app.get('/api/economics', async () => ({
    economics: orchestrator.getEconomics(),
    casStats: repo.remixGraph.getCasStats(),
    recentTips: repo.listTips(15),
    userProfile: repo.ensureUser('u_guest', 'Bạn (Player)'),
  }));

  app.post('/api/billing/upgrade', async (req) => {
    const body = req.body as { userId?: string; plan?: 'free' | 'creator_pro' };
    const profile = repo.upgradeUserPlan(body.userId ?? 'u_guest', body.plan ?? 'creator_pro');
    return { profile };
  });

  return { app, repo, memoryManager, orchestrator };
}
