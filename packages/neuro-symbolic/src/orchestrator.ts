import { MemoryRecord, normalizeText, WorldMemoryStore } from '@verseloom/npc-memory';
import { NpcDef } from '@verseloom/verse-dsl';
import {
  ProposalAudit,
  ProposedMutation,
  SymbolicWorldEngine,
  WorldSnapshot,
} from './symbolic-engine.js';
import { SemanticDialogueCache } from './semantic-cache.js';

export type ModelTier = 'local_symbolic' | 'semantic_cache' | 'fast_llm' | 'frontier_llm';

export interface ModelAdapter {
  completeStructured(params: {
    tier: 'fast' | 'frontier';
    systemPrompt: string;
    userPrompt: string;
  }): Promise<{
    replyText: string;
    emotion: string;
    proposals: ProposedMutation[];
  }>;
}

export interface UnitEconomicsMetrics {
  localZeroCostOps: number;
  semanticCacheHits: number;
  fastTierCalls: number;
  frontierTierCalls: number;
  estimatedCostUsd: number;
  estimatedSavingsVsAllFrontierPct: number;
  avgLatencyMs: number;
}

export interface NpcDialogueResponse {
  npcId: string;
  npcName: string;
  replyText: string;
  emotion: string;
  tierUsed: ModelTier;
  cacheHit: boolean;
  cacheSimilarity: number;
  latencyMs: number;
  estimatedCostUsd: number;
  recalledMemories: MemoryRecord[];
  reflectionTriggered: boolean;
  currentPlan: string | null;
  ruleMessages: string[];
  proposalAudits: ProposalAudit[];
  snapshot: WorldSnapshot;
  voiceProfile: NpcDef['voiceProfile'];
}

// Per-turn reference pricing from docs/unit-economics.md
const COST_USD = {
  local_symbolic: 0,
  semantic_cache: 0,
  fast_llm: 0.00018, // Gemini Flash-Lite / Llama-3-8B
  frontier_llm: 0.0038, // Frontier model
};

/**
 * Neuro-Symbolic Orchestrator (Core IP #2 + Unit Economics Tiered Router):
 * 1. Checks Symbolic invariants first (dead NPCs cannot speak!)
 * 2. Executes deterministic VerseDSL interaction rules ($0)
 * 3. Retrieves Stanford Generative Agents memories
 * 4. Checks Semantic Cache ($0, <5ms)
 * 5. Routes routine chat -> fast tier; pivotal confrontation -> frontier tier
 * 6. Passes every Neural proposal through SymbolicWorldEngine.proposeAndApply()
 * 7. Writes new observations & triggers Reflection/Planning
 */
export class NeuroSymbolicOrchestrator {
  private readonly cache: SemanticDialogueCache;
  private readonly adapter?: ModelAdapter;
  private totalLatencyMs = 0;
  private totalTurns = 0;
  private metrics = {
    localZeroCostOps: 0,
    semanticCacheHits: 0,
    fastTierCalls: 0,
    frontierTierCalls: 0,
    estimatedCostUsd: 0,
  };

  constructor(options?: { cache?: SemanticDialogueCache; adapter?: ModelAdapter }) {
    this.cache = options?.cache ?? new SemanticDialogueCache();
    this.adapter = options?.adapter;
  }

  recordLocalOp(): void {
    this.metrics.localZeroCostOps += 1;
  }

  getEconomics(): UnitEconomicsMetrics {
    const totalDialogue =
      this.metrics.semanticCacheHits + this.metrics.fastTierCalls + this.metrics.frontierTierCalls;
    const naiveAllFrontierCost = Math.max(0.000001, totalDialogue * COST_USD.frontier_llm);
    const savings =
      totalDialogue === 0
        ? 100
        : Math.max(0, Math.min(99.9, (1 - this.metrics.estimatedCostUsd / naiveAllFrontierCost) * 100));

    return {
      ...this.metrics,
      estimatedCostUsd: Number(this.metrics.estimatedCostUsd.toFixed(6)),
      estimatedSavingsVsAllFrontierPct: Number(savings.toFixed(1)),
      avgLatencyMs: this.totalTurns > 0 ? Math.round(this.totalLatencyMs / this.totalTurns) : 0,
    };
  }

  /**
   * Decides whether a turn is a pivotal plot moment (Frontier) or routine dialogue (Fast).
   */
  selectRoutingTier(playerMessage: string, npcDef: NpcDef, snapshot: WorldSnapshot): 'fast' | 'frontier' {
    const lower = normalizeText(playerMessage);
    const pivotalPattern = /(thua nhan|hung thu|hon ma|android|su that|1983|2148|vach mat|bang chung|bi mat|vault|ket toi|accuse|truth|secret|confess)/;
    if (pivotalPattern.test(lower) || snapshot.player.clues.length >= 3 || npcDef.isCulprit) {
      return 'frontier';
    }
    return 'fast';
  }

  async talkToNpc(params: {
    engine: SymbolicWorldEngine;
    memoryStore: WorldMemoryStore;
    npcId: string;
    playerMessage: string;
  }): Promise<NpcDialogueResponse> {
    const start = Date.now();
    const { engine, memoryStore, npcId, playerMessage } = params;
    const snapBefore = engine.getSnapshot();
    const npcDef = engine.dsl.npcs.find((n) => n.id === npcId);
    const npcState = snapBefore.npcs[npcId];

    if (!npcDef || !npcState) {
      throw new Error(`NPC '${npcId}' not found in world '${engine.dsl.world.id}'`);
    }

    // Hard Symbolic Invariant #1: Dead NPCs NEVER speak or hallucinate back to life
    if (!npcState.alive) {
      const latency = Date.now() - start;
      this.metrics.localZeroCostOps += 1;
      return {
        npcId,
        npcName: npcDef.name,
        replyText: `[Trạng thái Biểu tượng khóa cứng] ${npcDef.name} đã tử vong và không thể đối thoại.`,
        emotion: 'dead',
        tierUsed: 'local_symbolic',
        cacheHit: false,
        cacheSimilarity: 0,
        latencyMs: latency,
        estimatedCostUsd: 0,
        recalledMemories: [],
        reflectionTriggered: false,
        currentPlan: null,
        ruleMessages: [],
        proposalAudits: [],
        snapshot: engine.getSnapshot(),
        voiceProfile: npcDef.voiceProfile,
      };
    }

    // 1. Run deterministic VerseDSL interaction rules first (0$ cost)
    const ruleExec = engine.interactTarget(npcId);
    engine.tickClock(1);

    // 2. Retrieve relevant memories from Stanford Generative Agents memory stream
    const recalled = memoryStore.retrieve({
      npcId,
      playerId: snapBefore.playerId,
      query: playerMessage,
      limit: 5,
      scope: npcDef.memory_scope,
    });
    const currentPlan = memoryStore.getCurrentPlan(npcId, snapBefore.playerId);

    // 3. Semantic Cache Lookup
    const fingerprint = engine.getStateFingerprint(npcId);
    const cached = this.cache.lookup(engine.dsl.world.id, npcId, fingerprint, playerMessage);

    let replyText = '';
    let emotion = 'calm';
    let proposals: ProposedMutation[] = [];
    let tierUsed: ModelTier = 'local_symbolic';
    let turnCost = 0;

    if (cached.hit && cached.entry) {
      replyText = cached.entry.replyText;
      emotion = cached.entry.emotion;
      proposals = cached.entry.proposals;
      tierUsed = 'semantic_cache';
      this.metrics.semanticCacheHits += 1;
    } else {
      const chosenTier = this.selectRoutingTier(playerMessage, npcDef, engine.getSnapshot());
      if (this.adapter) {
        const systemPrompt = this.buildCompressedNeuralContext(
          engine,
          npcDef,
          recalled,
          currentPlan
        );
        const out = await this.adapter.completeStructured({
          tier: chosenTier,
          systemPrompt,
          userPrompt: playerMessage,
        });
        replyText = out.replyText;
        emotion = out.emotion;
        proposals = out.proposals;
        tierUsed = chosenTier === 'frontier' ? 'frontier_llm' : 'fast_llm';
        turnCost = COST_USD[tierUsed];
        if (chosenTier === 'frontier') this.metrics.frontierTierCalls += 1;
        else this.metrics.fastTierCalls += 1;
      } else {
        // Zero-key local Neuro-Symbolic persona engine (deterministic + memory-aware + structured proposals)
        const local = this.generateLocalNeuroResponse(
          engine,
          npcDef,
          playerMessage,
          recalled,
          currentPlan,
          chosenTier
        );
        replyText = local.replyText;
        emotion = local.emotion;
        proposals = local.proposals;
        tierUsed = 'local_symbolic';
        turnCost = 0;
        this.metrics.localZeroCostOps += 1;
      }

      this.cache.store(engine.dsl.world.id, npcId, fingerprint, playerMessage, {
        replyText,
        emotion,
        proposals,
        tier: this.adapter ? chosenTier : 'local_symbolic',
      });
    }

    // 4. Symbolic Approval Gate — strictly approves or rejects every proposed mutation
    const proposalAudits = engine.proposeAndApply(proposals, npcId);
    const snapAfter = engine.getSnapshot();

    // 5. Append observation to NPC Memory Stream + maybe trigger Reflection & Planning
    const importance =
      proposalAudits.some((a) => a.approved && a.proposal.type === 'reveal_clue')
        ? 9
        : npcDef.keywords.some((k) => normalizeText(playerMessage).includes(normalizeText(k)))
        ? 8
        : 6;

    memoryStore.addMemory({
      npcId,
      playerId: snapAfter.playerId,
      kind: 'observation',
      content: `Người chơi nói: "${playerMessage.slice(0, 140)}". Tôi đáp (${emotion}): "${replyText.slice(0, 140)}"`,
      importance,
      turn: snapAfter.turn,
      scope: npcDef.memory_scope,
    });

    const reflection = memoryStore.maybeReflectAndPlan({
      npcId,
      npcName: npcDef.name,
      playerId: snapAfter.playerId,
      trust: snapAfter.npcs[npcId].trust,
      turn: snapAfter.turn,
      scope: npcDef.memory_scope,
    });

    const latencyMs = Date.now() - start;
    this.totalLatencyMs += latencyMs;
    this.totalTurns += 1;
    this.metrics.estimatedCostUsd += turnCost;

    return {
      npcId,
      npcName: npcDef.name,
      replyText,
      emotion,
      tierUsed,
      cacheHit: cached.hit,
      cacheSimilarity: cached.similarity,
      latencyMs,
      estimatedCostUsd: turnCost,
      recalledMemories: recalled,
      reflectionTriggered: reflection.triggered,
      currentPlan: reflection.plan?.content ?? currentPlan,
      ruleMessages: ruleExec.messages,
      proposalAudits,
      snapshot: snapAfter,
      voiceProfile: npcDef.voiceProfile,
    };
  }

  private buildCompressedNeuralContext(
    engine: SymbolicWorldEngine,
    npcDef: NpcDef,
    memories: MemoryRecord[],
    plan: string | null
  ): string {
    const snap = engine.getSnapshot();
    const npcState = snap.npcs[npcDef.id];
    const memLines = memories.map((m) => `- [${m.kind}|imp=${m.importance}] ${m.content}`).join('\n');
    return [
      `World: ${engine.dsl.world.title} (${engine.dsl.world.style})`,
      `NPC: ${npcDef.name} (${npcDef.role})`,
      `Persona: ${npcDef.persona}`,
      `Secret: ${npcDef.secret}`,
      `Alibi: ${npcDef.alibi}`,
      `Symbolic State: alive=${npcState.alive}, trust=${npcState.trust}, playerClues=${snap.player.clues.join(',') || 'none'}, playerItems=${snap.player.inventory.join(',') || 'none'}`,
      plan ? `Current Plan: ${plan}` : '',
      memLines ? `Recalled Memories:\n${memLines}` : '',
      `Output JSON: { "replyText": string, "emotion": string, "proposals": ProposedMutation[] }`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  private generateLocalNeuroResponse(
    engine: SymbolicWorldEngine,
    npcDef: NpcDef,
    playerMessage: string,
    memories: MemoryRecord[],
    plan: string | null,
    tier: 'fast' | 'frontier'
  ): { replyText: string; emotion: string; proposals: ProposedMutation[] } {
    const snap = engine.getSnapshot();
    const npcState = snap.npcs[npcDef.id];
    const normMsg = normalizeText(playerMessage);
    const proposals: ProposedMutation[] = [];

    const matchedKeywords = npcDef.keywords.filter((k) => normMsg.includes(normalizeText(k)));
    const isPolite = /(lam on|cam on|xin|giup|please|thanks|chao|hi|hello)/.test(normMsg);
    const isHostile = /(noi doi|hung thu|ma|do xao|nghi ngo|giet|lie|ghost|killer|fake)/.test(normMsg);
    const asksAlibi = /(o dau|alibi|lam gi|tu dau|toi day|chung cu|where|when)/.test(normMsg);
    const asksClue = /(manh moi|bi mat|chia khoa|clue|secret|key|vault|drive|anh|so)/.test(normMsg);

    let trustDelta = 0;
    if (isPolite) trustDelta += 8;
    if (matchedKeywords.length > 0) trustDelta += npcDef.isCulprit ? -4 : 10;
    if (isHostile) trustDelta -= npcDef.isCulprit ? 12 : 6;
    if (trustDelta === 0) trustDelta = 4;

    proposals.push({ type: 'adjust_trust', npcId: npcDef.id, delta: trustDelta });

    const projectedTrust = npcState.trust + trustDelta;
    const clueDef = npcDef.clueId ? engine.dsl.clues.find((c) => c.id === npcDef.clueId) : undefined;
    const memoryReference =
      memories.length > 0
        ? ` (Tôi vẫn nhớ lần trước bạn nhắc chuyện cũ: "${memories[0].content.slice(0, 65)}...")`
        : '';

    let emotion = 'calm';
    let replyText = '';

    // Culprit reacts defensively under pressure, accidentally slipping up on frontier confrontation
    if (npcDef.isCulprit) {
      if (isHostile || matchedKeywords.length >= 1) {
        emotion = 'nervous';
        if (snap.player.clues.length >= 2 || tier === 'frontier') {
          replyText = `Bạn hỏi quá sâu vào chuyện ${matchedKeywords[0] ?? 'quá khứ'} rồi... Tôi đã nói rồi: ${npcDef.alibi}. Nhưng sao đêm nay cứ lạnh như năm cũ ấy nhỉ...${memoryReference}`;
          if (clueDef && !snap.player.clues.includes(clueDef.id)) {
            // Propose revealing culprit slip-up clue (gated by symbolic trust/threshold or high clue pressure)
            proposals.push({ type: 'adjust_trust', npcId: npcDef.id, delta: 20 });
            proposals.push({ type: 'reveal_clue', npcId: npcDef.id, clueId: clueDef.id });
          }
        } else {
          replyText = `Đừng vội kết luận khi bạn chưa có bằng chứng rõ ràng. ${npcDef.alibi}.${memoryReference}`;
        }
      } else if (asksAlibi) {
        emotion = 'evasive';
        replyText = `${npcDef.alibi} — bạn không tin thì cứ hỏi những người khác trong phòng.${memoryReference}`;
      } else {
        emotion = 'melancholic';
        replyText = `${npcDef.greeting}${memoryReference}`;
      }
      return { replyText, emotion, proposals };
    }

    // Cooperative/neutral NPCs
    if ((asksClue || matchedKeywords.length > 0) && clueDef && !snap.player.clues.includes(clueDef.id)) {
      if (projectedTrust >= npcDef.trustThresholdForClue) {
        emotion = 'helpful';
        proposals.push({ type: 'reveal_clue', npcId: npcDef.id, clueId: clueDef.id });
        replyText = `Vì bạn hỏi đúng trọng tâm${matchedKeywords.length ? ` về "${matchedKeywords.join(', ')}"` : ''}, tôi nói thật: ${clueDef.detail} (${npcDef.secret})${memoryReference}`;
      } else {
        emotion = 'cautious';
        replyText = `Tôi biết vài điều quan trọng liên quan đến "${matchedKeywords[0] ?? 'chuyện này'}", nhưng tôi cần tin tưởng bạn thêm một chút (hiện tại ${projectedTrust}/${npcDef.trustThresholdForClue}).${memoryReference}`;
      }
    } else if (asksAlibi) {
      emotion = 'direct';
      replyText = `Về phần tôi: ${npcDef.alibi}. Nếu muốn tìm sự thật, hãy để ý những chi tiết bất thường quanh khu vực đông bắc.${memoryReference}`;
    } else if (npcDef.heldItemId && !snap.player.inventory.includes(npcDef.heldItemId) && snap.player.clues.length >= 1) {
      emotion = 'serious';
      proposals.push({ type: 'give_item', npcId: npcDef.id, itemId: npcDef.heldItemId });
      const itemDef = engine.dsl.items.find((i) => i.id === npcDef.heldItemId);
      replyText = `Bạn đã điều tra tới mức này rồi sao? Vậy hãy cầm lấy ${itemDef?.name ?? npcDef.heldItemId} — nó sẽ giúp bạn mở cánh cửa bị khóa.${memoryReference}`;
    } else {
      emotion = plan ? 'reflective' : 'neutral';
      replyText = `${npcDef.greeting} ${
        clueDef && snap.player.clues.includes(clueDef.id)
          ? 'Tôi đã kể hết điều tôi biết rồi — hãy đối chiếu với các manh mối khác!'
          : `Gợi ý: hãy hỏi tôi về ${npcDef.keywords.slice(0, 3).join(', ')}.`
      }${memoryReference}`;
    }

    return { replyText, emotion, proposals };
  }
}

/**
 * Optional OpenAI-compatible HTTP LLM Adapter (supports OpenAI, OpenRouter, Gemini OpenAI-compat, Ollama).
 */
export function createOpenAICompatAdapter(config: {
  apiKey: string;
  baseUrl?: string;
  fastModel?: string;
  frontierModel?: string;
}): ModelAdapter {
  const baseUrl = (config.baseUrl ?? 'https://api.openai.com/v1').replace(/\/$/, '');
  const fastModel = config.fastModel ?? 'gpt-4o-mini';
  const frontierModel = config.frontierModel ?? 'gpt-4o';

  return {
    async completeStructured({ tier, systemPrompt, userPrompt }) {
      const model = tier === 'frontier' ? frontierModel : fastModel;
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify({
          model,
          response_format: { type: 'json_object' },
          temperature: 0.5,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      if (!res.ok) {
        throw new Error(`LLM HTTP ${res.status}: ${await res.text()}`);
      }
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = json.choices?.[0]?.message?.content ?? '{}';
      const parsed = JSON.parse(text) as {
        replyText?: string;
        emotion?: string;
        proposals?: ProposedMutation[];
      };
      return {
        replyText: parsed.replyText || '...',
        emotion: parsed.emotion || 'neutral',
        proposals: Array.isArray(parsed.proposals) ? parsed.proposals : [],
      };
    },
  };
}

/**
 * Native Google Gemini REST API Adapter (supports Tiered Model Routing:
 * Gemini Flash-Lite for routine NPC chat, Gemini Pro for pivotal plot turns).
 */
export function createGeminiAdapter(config: {
  apiKey: string;
  fastModel?: string;
  frontierModel?: string;
}): ModelAdapter {
  const fastModel = config.fastModel ?? 'gemini-2.0-flash-lite';
  const frontierModel = config.frontierModel ?? 'gemini-2.5-pro';

  return {
    async completeStructured({ tier, systemPrompt, userPrompt }) {
      const model = tier === 'frontier' ? frontierModel : fastModel;
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(config.apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature: 0.5,
            responseMimeType: 'application/json',
          },
        }),
      });
      if (!res.ok) {
        throw new Error(`Gemini HTTP ${res.status}: ${await res.text()}`);
      }
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = json.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
      const parsed = JSON.parse(text) as {
        replyText?: string;
        emotion?: string;
        proposals?: ProposedMutation[];
      };
      return {
        replyText: parsed.replyText || '...',
        emotion: parsed.emotion || 'neutral',
        proposals: Array.isArray(parsed.proposals) ? parsed.proposals : [],
      };
    },
  };
}

/**
 * Text completer wired into Intent-to-DSL Compiler for OpenAI-compatible or Gemini providers.
 */
export function createCompilerTextCompleter(config: {
  openaiApiKey?: string;
  openaiBaseUrl?: string;
  geminiApiKey?: string;
  model?: string;
}): ((systemPrompt: string, userPrompt: string) => Promise<string>) | undefined {
  if (config.geminiApiKey) {
    const model = config.model ?? 'gemini-2.5-pro';
    const apiKey = config.geminiApiKey;
    return async (systemPrompt, userPrompt) => {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { temperature: 0.3, responseMimeType: 'application/json' },
        }),
      });
      if (!res.ok) throw new Error(`Gemini Compiler HTTP ${res.status}`);
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      return json.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    };
  }

  if (config.openaiApiKey) {
    const baseUrl = (config.openaiBaseUrl ?? 'https://api.openai.com/v1').replace(/\/$/, '');
    const model = config.model ?? 'gpt-4o-mini';
    const apiKey = config.openaiApiKey;
    return async (systemPrompt, userPrompt) => {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          response_format: { type: 'json_object' },
          temperature: 0.3,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      if (!res.ok) throw new Error(`OpenAI Compiler HTTP ${res.status}`);
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      return json.choices?.[0]?.message?.content ?? '';
    };
  }

  return undefined;
}
