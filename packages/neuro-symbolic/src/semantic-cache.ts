import { cosineSimilarity, embedTextLocal, normalizeText } from '@verseloom/npc-memory';
import { ProposedMutation } from './symbolic-engine.js';

export interface CachedNpcReply {
  replyText: string;
  emotion: string;
  proposals: ProposedMutation[];
  tier: 'fast' | 'frontier' | 'local_symbolic';
}

interface CacheEntry {
  key: string;
  worldId: string;
  npcId: string;
  stateFingerprint: string;
  promptNormalized: string;
  embedding: Float32Array;
  value: CachedNpcReply;
  hits: number;
  createdAt: number;
}

/**
 * Semantic Cache (Architecture Section 5.3):
 * Deduplicates recurring player questions to the same NPC under equivalent symbolic state,
 * achieving near-zero API cost and <5ms response time.
 */
export class SemanticDialogueCache {
  private readonly entries: CacheEntry[] = [];
  private readonly maxEntries: number;
  private readonly similarityThreshold: number;

  constructor(maxEntries = 1000, similarityThreshold = 0.88) {
    this.maxEntries = maxEntries;
    this.similarityThreshold = similarityThreshold;
  }

  lookup(
    worldId: string,
    npcId: string,
    stateFingerprint: string,
    prompt: string
  ): { hit: boolean; similarity: number; entry?: CachedNpcReply } {
    const norm = normalizeText(prompt);
    const vec = embedTextLocal(prompt);

    let best: CacheEntry | undefined;
    let bestSim = 0;

    for (const item of this.entries) {
      if (
        item.worldId !== worldId ||
        item.npcId !== npcId ||
        item.stateFingerprint !== stateFingerprint
      ) {
        continue;
      }
      if (item.promptNormalized === norm) {
        item.hits += 1;
        return { hit: true, similarity: 1.0, entry: item.value };
      }
      const sim = cosineSimilarity(vec, item.embedding);
      if (sim > bestSim) {
        bestSim = sim;
        best = item;
      }
    }

    if (best && bestSim >= this.similarityThreshold) {
      best.hits += 1;
      return { hit: true, similarity: Number(bestSim.toFixed(4)), entry: best.value };
    }

    return { hit: false, similarity: Number(bestSim.toFixed(4)) };
  }

  store(
    worldId: string,
    npcId: string,
    stateFingerprint: string,
    prompt: string,
    value: CachedNpcReply
  ): void {
    if (this.entries.length >= this.maxEntries) {
      this.entries.shift();
    }
    this.entries.push({
      key: `${worldId}:${npcId}:${Date.now()}`,
      worldId,
      npcId,
      stateFingerprint,
      promptNormalized: normalizeText(prompt),
      embedding: embedTextLocal(prompt),
      value,
      hits: 0,
      createdAt: Date.now(),
    });
  }

  getStats(): { size: number; totalHits: number } {
    return {
      size: this.entries.length,
      totalHits: this.entries.reduce((acc, e) => acc + e.hits, 0),
    };
  }
}
