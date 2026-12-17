/**
 * Compact JSON Diff / Patch Engine for Git-for-Worlds (Core IP #3).
 * Stores only kilobyte-scale diffs between parent and remixed worlds.
 */

export type DiffOp =
  | { op: 'replace'; path: string; value: unknown }
  | { op: 'add'; path: string; value: unknown }
  | { op: 'remove'; path: string };

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function computeJsonDiff(base: unknown, target: unknown, prefix = ''): DiffOp[] {
  if (Object.is(base, target)) return [];

  if (Array.isArray(base) && Array.isArray(target)) {
    const ops: DiffOp[] = [];
    const maxLen = Math.max(base.length, target.length);
    for (let i = 0; i < maxLen; i++) {
      const p = `${prefix}/${i}`;
      if (i >= base.length) {
        ops.push({ op: 'add', path: p, value: target[i] });
      } else if (i >= target.length) {
        ops.push({ op: 'remove', path: p });
      } else {
        ops.push(...computeJsonDiff(base[i], target[i], p));
      }
    }
    return ops;
  }

  if (isPlainObject(base) && isPlainObject(target)) {
    const ops: DiffOp[] = [];
    const keys = new Set([...Object.keys(base), ...Object.keys(target)]);
    for (const k of keys) {
      const p = `${prefix}/${k}`;
      if (!(k in base)) {
        ops.push({ op: 'add', path: p, value: target[k] });
      } else if (!(k in target)) {
        ops.push({ op: 'remove', path: p });
      } else {
        ops.push(...computeJsonDiff(base[k], target[k], p));
      }
    }
    return ops;
  }

  return [{ op: 'replace', path: prefix || '/', value: target }];
}

export function applyJsonDiff<T>(base: T, ops: DiffOp[]): T {
  const clone = JSON.parse(JSON.stringify(base)) as Record<string, unknown>;
  for (const op of ops) {
    if (op.path === '/' && op.op === 'replace') {
      return JSON.parse(JSON.stringify(op.value)) as T;
    }
    const parts = op.path.split('/').filter(Boolean);
    let curr: unknown = clone;
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      if (Array.isArray(curr)) {
        curr = curr[Number(seg)];
      } else if (isPlainObject(curr)) {
        curr = curr[seg];
      }
    }
    const last = parts[parts.length - 1];
    if (Array.isArray(curr)) {
      const idx = Number(last);
      if (op.op === 'remove') curr.splice(idx, 1);
      else curr[idx] = JSON.parse(JSON.stringify(op.value));
    } else if (isPlainObject(curr)) {
      if (op.op === 'remove') delete curr[last];
      else curr[last] = JSON.parse(JSON.stringify(op.value));
    }
  }
  return clone as T;
}
