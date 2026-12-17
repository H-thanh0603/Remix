/**
 * Lightweight 128-dim local semantic embedder (character trigrams + normalized tokens).
 * Zero API latency/cost, cosine-similarity compatible with SQLite-vec Float32Array blobs.
 * Pluggable with remote embeddings if configured.
 */

export const EMBEDDING_DIM = 128;

function fnv1a32(str: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function embedTextLocal(text: string): Float32Array {
  const vec = new Float32Array(EMBEDDING_DIM);
  const norm = normalizeText(text);
  if (!norm) return vec;

  const words = norm.split(' ');
  for (const w of words) {
    if (!w) continue;
    const h = fnv1a32(`w:${w}`);
    const idx = h % EMBEDDING_DIM;
    const sign = (h & 1) === 0 ? 1 : -1;
    vec[idx] += sign * 2.0;

    // Character trigrams capture Vietnamese/English morphological & typo similarity
    const padded = `^${w}$`;
    for (let i = 0; i <= padded.length - 3; i++) {
      const tri = padded.slice(i, i + 3);
      const th = fnv1a32(`t:${tri}`);
      vec[th % EMBEDDING_DIM] += (th & 1) === 0 ? 1.0 : -1.0;
    }
  }

  let mag = 0;
  for (let i = 0; i < EMBEDDING_DIM; i++) mag += vec[i] * vec[i];
  mag = Math.sqrt(mag);
  if (mag > 0) {
    for (let i = 0; i < EMBEDDING_DIM; i++) vec[i] /= mag;
  }
  return vec;
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom === 0 ? 0 : dot / denom;
}

export function float32ToBuffer(vec: Float32Array): Uint8Array {
  return new Uint8Array(vec.buffer, vec.byteOffset, vec.byteLength);
}

export function bufferToFloat32(buf: Uint8Array): Float32Array {
  const copy = new Uint8Array(buf);
  return new Float32Array(copy.buffer);
}
