'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { apiFetch, AttributionGraph } from '@/lib/api';

interface DiffOp {
  op: 'add' | 'replace' | 'remove';
  path: string;
  value?: unknown;
}

interface WorldDiffResponse {
  worldId: string;
  commitHash: string;
  parentHash: string | null;
  diffBytes: number;
  fullBytes: number;
  storageSavingsPct: number;
  ops: DiffOp[];
}

interface AttributionTreeProps {
  worldId: string;
  commitHash: string;
  graph: AttributionGraph;
}

/**
 * Interactive Git-for-Worlds Attribution DAG + CAS JSON Diff Viewer.
 */
export function AttributionTree({ worldId, commitHash, graph }: AttributionTreeProps) {
  const [diff, setDiff] = useState<WorldDiffResponse | null>(null);
  const [showDiff, setShowDiff] = useState(true);

  useEffect(() => {
    let cancelled = false;
    apiFetch<WorldDiffResponse>(`/api/worlds/${worldId}/diff`)
      .then((res) => {
        if (!cancelled) setDiff(res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [worldId, commitHash]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* Interactive Visual DAG */}
      <div
        style={{
          padding: 12,
          borderRadius: 12,
          background: '#080c17',
          border: '1px solid var(--border)',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 10,
            flexWrap: 'wrap',
            gap: 6,
          }}
        >
          <strong style={{ fontSize: '0.84rem' }}>⑂ Đồ Thị Phả Hệ (Git-for-Worlds DAG)</strong>
          <span className="badge badge-green">
            Tiết kiệm CAS: {graph.commit.storageSavingsPct}% ({(graph.commit.diffBytes / 1024).toFixed(1)} KB diff)
          </span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {graph.lineage.map((node, idx) => {
            const isCurrent = node.hash === graph.commit.hash;
            return (
              <div key={node.hash} style={{ display: 'flex', alignItems: 'center', gap: 8, paddingLeft: idx * 14 }}>
                {idx > 0 && (
                  <span className="mono" style={{ color: 'var(--accent)', fontSize: '0.85rem' }}>
                    └─▶
                  </span>
                )}
                <Link
                  href={`/play/${node.worldId}`}
                  style={{
                    flex: 1,
                    padding: '8px 10px',
                    borderRadius: 10,
                    background: isCurrent ? 'rgba(56, 189, 248, 0.16)' : '#111728',
                    border: `1px solid ${isCurrent ? 'var(--accent)' : 'var(--border)'}`,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: '0.78rem',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700 }}>
                      {isCurrent ? '● ' : ''}
                      {node.title}
                    </div>
                    <div style={{ color: 'var(--muted)', fontSize: '0.72rem' }}>
                      {node.authorName} • <span className="mono">{node.hash}</span>
                    </div>
                  </div>
                  <span className={`badge ${idx === 0 ? 'badge-gold' : 'badge-purple'}`}>
                    {idx === 0 ? 'ROOT' : `GEN #${idx}`}
                  </span>
                </Link>
              </div>
            );
          })}

          {graph.children.length > 0 && (
            <div style={{ paddingLeft: graph.lineage.length * 14, marginTop: 4 }}>
              <div style={{ fontSize: '0.74rem', color: 'var(--muted)', marginBottom: 6 }}>
                Nhánh Remix con ({graph.children.length}):
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {graph.children.map((child) => (
                  <Link
                    key={child.hash}
                    href={`/play/${child.worldId}`}
                    style={{
                      padding: '6px 10px',
                      borderRadius: 9,
                      background: '#13192b',
                      border: '1px solid rgba(168, 85, 247, 0.35)',
                      fontSize: '0.76rem',
                      display: 'flex',
                      justifyContent: 'space-between',
                    }}
                  >
                    <span>
                      ↳ <strong>{child.title}</strong> ({child.authorName})
                    </span>
                    <span className="mono" style={{ color: '#d8b4fe' }}>
                      {child.hash}
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Automatic Revenue Split visual bar */}
        <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
          <div style={{ fontSize: '0.76rem', fontWeight: 600, marginBottom: 6 }}>
            Chia doanh thu tự động (mẫu Tip $10):
          </div>
          <div style={{ display: 'flex', height: 8, borderRadius: 99, overflow: 'hidden', marginBottom: 6 }}>
            {graph.revenueSplitSample10Usd.map((s, i) => (
              <div
                key={i}
                style={{
                  width: `${s.sharePct}%`,
                  background:
                    s.role === 'remixer' || s.role === 'original_creator'
                      ? i === 0
                        ? '#38bdf8'
                        : '#f59e0b'
                      : '#64748b',
                }}
                title={`${s.recipientName}: ${s.sharePct}%`}
              />
            ))}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, fontSize: '0.72rem', color: 'var(--muted)' }}>
            {graph.revenueSplitSample10Usd.map((s, i) => (
              <span key={i}>
                {s.recipientName}: <strong>{s.sharePct}%</strong> (${s.amountUsd})
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Compact CAS JSON Diff Viewer */}
      {diff && (
        <div
          style={{
            padding: 10,
            borderRadius: 10,
            background: '#060912',
            border: '1px solid var(--border)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <strong style={{ fontSize: '0.78rem' }}>
              CAS Diff Patch ({diff.ops.length} thay đổi so với commit cha)
            </strong>
            <button
              type="button"
              className="btn btn-sm"
              style={{ padding: '2px 8px', fontSize: '0.72rem' }}
              onClick={() => setShowDiff((v) => !v)}
            >
              {showDiff ? 'Ẩn Diff' : 'Xem Diff'}
            </button>
          </div>
          {showDiff && (
            <div
              className="mono"
              style={{
                maxHeight: 160,
                overflowY: 'auto',
                fontSize: '0.7rem',
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
              }}
            >
              {diff.ops.length === 0 ? (
                <span style={{ color: 'var(--muted)' }}>Commit gốc (chưa có diff so với bản cha).</span>
              ) : (
                diff.ops.slice(0, 30).map((op, i) => (
                  <div
                    key={i}
                    style={{
                      padding: '3px 6px',
                      borderRadius: 5,
                      background:
                        op.op === 'add'
                          ? 'rgba(52, 211, 153, 0.12)'
                          : op.op === 'remove'
                          ? 'rgba(244, 63, 94, 0.12)'
                          : 'rgba(56, 189, 248, 0.12)',
                      color: op.op === 'add' ? '#6ee7b7' : op.op === 'remove' ? '#fda4af' : '#7dd3fc',
                    }}
                  >
                    <strong>{op.op === 'add' ? '+' : op.op === 'remove' ? '-' : '~'}</strong> {op.path}
                    {op.value !== undefined && (
                      <span style={{ color: '#cbd5e1' }}>
                        {' '}
                        = {JSON.stringify(op.value).slice(0, 80)}
                      </span>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
