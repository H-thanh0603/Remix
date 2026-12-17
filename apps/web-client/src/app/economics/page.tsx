'use client';

import React, { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';

interface EconomicsData {
  economics: {
    localZeroCostOps: number;
    semanticCacheHits: number;
    fastTierCalls: number;
    frontierTierCalls: number;
    estimatedCostUsd: number;
    estimatedSavingsVsAllFrontierPct: number;
    avgLatencyMs: number;
  };
  casStats: {
    totalBlobs: number;
    totalCommits: number;
    totalStoredBytes: number;
  };
  recentTips: Array<{
    id: string;
    worldId: string;
    tipperName: string;
    grossAmountUsd: number;
    splits: Array<{ recipientName: string; role: string; sharePct: number; amountUsd: number }>;
  }>;
  userProfile: {
    id: string;
    name: string;
    plan: 'free' | 'creator_pro';
    worldsCreatedThisMonth: number;
    monthlyQuota: number;
    totalEarnedUsd: number;
  };
}

export default function EconomicsPage() {
  const [data, setData] = useState<EconomicsData | null>(null);
  const [upgrading, setUpgrading] = useState(false);

  async function load() {
    const res = await apiFetch<EconomicsData>('/api/economics');
    setData(res);
  }

  useEffect(() => {
    load();
  }, []);

  async function togglePlan() {
    if (!data) return;
    setUpgrading(true);
    try {
      const next = data.userProfile.plan === 'free' ? 'creator_pro' : 'free';
      await apiFetch('/api/billing/upgrade', {
        method: 'POST',
        body: JSON.stringify({ userId: data.userProfile.id, plan: next }),
      });
      await load();
    } finally {
      setUpgrading(false);
    }
  }

  return (
    <main style={{ maxWidth: 1120, margin: '0 auto', padding: '24px 20px 60px' }}>
      <div style={{ marginBottom: 22 }}>
        <span className="badge badge-green" style={{ marginBottom: 10 }}>
          Section 5 &amp; 7 • B2C Unit Economics + Creator Economy
        </span>
        <h1 style={{ fontSize: '2rem', fontWeight: 800, marginBottom: 8 }}>
          Tối Ưu Chi Phí AI &amp; Kinh Tế Sáng Tạo
        </h1>
        <p style={{ color: 'var(--muted)', maxWidth: 740 }}>
          Theo dõi trực tiếp hiệu quả 3 tầng tối ưu: <strong>Sinh 1 lần, Chơi 1 triệu lần (CDN/CAS)</strong>,{' '}
          <strong>Phân tầng Mô hình Thông minh</strong> (Local $0 → Fast LLM → Frontier), và{' '}
          <strong>Bộ nhớ đệm Ngữ nghĩa (Semantic Caching)</strong>.
        </p>
      </div>

      {!data ? (
        <div className="card">Đang tải số liệu thời gian thực...</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
            <div className="card">
              <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>Tương tác Local ($0)</div>
              <div style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--success)' }}>
                {data.economics.localZeroCostOps}
              </div>
              <small style={{ color: 'var(--muted)' }}>Di chuyển, nhặt đồ, luật DSL cục bộ</small>
            </div>
            <div className="card">
              <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>Semantic Cache Hits ($0)</div>
              <div style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--accent)' }}>
                {data.economics.semanticCacheHits}
              </div>
              <small style={{ color: 'var(--muted)' }}>Trả lời &lt;5ms từ vector cache</small>
            </div>
            <div className="card">
              <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>Tiết kiệm vs All-Frontier</div>
              <div style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--gold)' }}>
                {data.economics.estimatedSavingsVsAllFrontierPct}%
              </div>
              <small style={{ color: 'var(--muted)' }}>
                Chi phí phiên hiện tại: ${data.economics.estimatedCostUsd}
              </small>
            </div>
            <div className="card">
              <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>Git-for-Worlds CAS Blobs</div>
              <div style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--accent-2)' }}>
                {data.casStats.totalCommits} commits / {data.casStats.totalBlobs} blobs
              </div>
              <small style={{ color: 'var(--muted)' }}>
                Tổng dung lượng nén: {(data.casStats.totalStoredBytes / 1024).toFixed(1)} KB
              </small>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            <div className="card">
              <h2 style={{ fontSize: '1.05rem', marginBottom: 10 }}>Gói Thành Viên (Freemium + Creator Pro)</h2>
              <p style={{ fontSize: '0.86rem', color: 'var(--muted)', marginBottom: 12 }}>
                Tài khoản hiện tại: <strong>{data.userProfile.name}</strong> • Gói:{' '}
                <span className={`badge ${data.userProfile.plan === 'creator_pro' ? 'badge-gold' : ''}`}>
                  {data.userProfile.plan === 'creator_pro' ? 'Creator Pro ($15/tháng)' : 'Free Tier (3 thế giới/tháng)'}
                </span>
              </p>
              <p style={{ fontSize: '0.85rem', marginBottom: 14 }}>
                Đã tạo tháng này: <strong>{data.userProfile.worldsCreatedThisMonth}</strong> /{' '}
                {data.userProfile.monthlyQuota} thế giới • Tổng thu nhập chia sẻ:{' '}
                <strong>${data.userProfile.totalEarnedUsd}</strong>
              </p>
              <button type="button" className="btn btn-gold" onClick={togglePlan} disabled={upgrading}>
                {data.userProfile.plan === 'free'
                  ? '⚡ Nâng cấp Creator Pro ($15/tháng — Demo)'
                  : 'Chuyển về Free Tier'}
              </button>
            </div>

            <div className="card">
              <h2 style={{ fontSize: '1.05rem', marginBottom: 10 }}>
                Sổ Cái Chia Doanh Thu Tự Động (70% Remixer / 10% Gốc / 20% Nền tảng)
              </h2>
              {data.recentTips.length === 0 ? (
                <p style={{ fontSize: '0.84rem', color: 'var(--muted)' }}>
                  Chưa có giao dịch tip nào. Hãy thử bấm nút <strong>$ Tip</strong> trên Feed Khám Phá để xem chia
                  doanh thu theo Cây Phả Hệ!
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 240, overflowY: 'auto' }}>
                  {data.recentTips.map((t) => (
                    <div key={t.id} style={{ padding: 10, borderRadius: 10, background: '#0b0f1b', fontSize: '0.8rem' }}>
                      <div>
                        <strong>{t.tipperName}</strong> tip <strong>${t.grossAmountUsd}</strong> cho{' '}
                        <code className="mono">{t.worldId}</code>
                      </div>
                      <div style={{ color: 'var(--muted)', marginTop: 4 }}>
                        {t.splits.map((s) => `${s.recipientName} (${s.sharePct}% = $${s.amountUsd})`).join(' • ')}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
