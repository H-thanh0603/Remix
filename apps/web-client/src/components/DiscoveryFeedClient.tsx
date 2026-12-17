'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { API_URL, apiFetch, FeedWorldItem } from '@/lib/api';
import { ModalDialog } from '@/components/ModalDialog';

interface DiscoveryFeedClientProps {
  initialWorlds: FeedWorldItem[];
}

export function DiscoveryFeedClient({ initialWorlds }: DiscoveryFeedClientProps) {
  const router = useRouter();
  const [worlds, setWorlds] = useState<FeedWorldItem[]>(initialWorlds);
  const [activeId, setActiveId] = useState<string>(initialWorlds[0]?.id ?? '');
  const [sort, setSort] = useState<'trending' | 'newest' | 'remixes'>('trending');
  const [loading, setLoading] = useState(initialWorlds.length === 0);
  const [error, setError] = useState<string | null>(null);

  const [remixTarget, setRemixTarget] = useState<FeedWorldItem | null>(null);
  const [remixPrompt, setRemixPrompt] = useState('Đổi bối cảnh sang Tàu vũ trụ năm 2150 giữ nguyên cơ chế phá án');
  const [remixBusy, setRemixBusy] = useState(false);

  const [tipTarget, setTipTarget] = useState<FeedWorldItem | null>(null);
  const [tipAmount, setTipAmount] = useState(10);
  const [tipResult, setTipResult] = useState<string | null>(null);

  const scrollerRef = useRef<HTMLDivElement>(null);
  const hasHydratedInitial = useRef(initialWorlds.length > 0);

  async function loadFeed(selectedSort: 'trending' | 'newest' | 'remixes') {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<{ items: FeedWorldItem[] }>(`/api/feed?sort=${selectedSort}`);
      setWorlds(data.items);
      if (data.items[0]) setActiveId(data.items[0].id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (hasHydratedInitial.current && sort === 'trending') {
      hasHydratedInitial.current = false;
      return;
    }
    void loadFeed(sort);
  }, [sort]);

  // Modern Web Guidance: scrollsnapchange with IntersectionObserver fallback
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || worlds.length === 0) return;

    if ('onscrollsnapchange' in HTMLElement.prototype) {
      const onSnap = (ev: Event) => {
        const snapTarget = (ev as unknown as { snapTargetBlock?: HTMLElement }).snapTargetBlock;
        if (snapTarget?.dataset.worldId) {
          setActiveId(snapTarget.dataset.worldId);
        }
      };
      scroller.addEventListener('scrollsnapchange', onSnap);
      return () => scroller.removeEventListener('scrollsnapchange', onSnap);
    }

    const cards = Array.from(scroller.querySelectorAll<HTMLElement>('[data-world-id]'));
    const observer = new IntersectionObserver(
      () => {
        const scrollportTop = scroller.getBoundingClientRect().top + scroller.clientTop;
        const topCard = cards.reduce<HTMLElement | undefined>((best, card) => {
          const { bottom } = card.getBoundingClientRect();
          if (bottom <= scrollportTop + 1) return best;
          if (!best) return card;
          return bottom < best.getBoundingClientRect().bottom ? card : best;
        }, undefined);
        if (topCard?.dataset.worldId) setActiveId(topCard.dataset.worldId);
      },
      { root: scroller, rootMargin: '-1px 0px 0px 0px', threshold: [0, 0.9] }
    );
    cards.forEach((c) => observer.observe(c));
    return () => observer.disconnect();
  }, [worlds]);

  async function handleLike(worldId: string) {
    const res = await apiFetch<{ id: string; likeCount: number }>(`/api/worlds/${worldId}/like`, {
      method: 'POST',
    });
    setWorlds((prev) => prev.map((w) => (w.id === worldId ? { ...w, likeCount: res.likeCount } : w)));
  }

  async function handleRemixSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!remixTarget || !remixPrompt.trim()) return;
    setRemixBusy(true);
    try {
      const res = await apiFetch<{ world: { id: string } }>(`/api/worlds/${remixTarget.id}/remix`, {
        method: 'POST',
        body: JSON.stringify({ remixPrompt }),
      });
      setRemixTarget(null);
      router.push(`/play/${res.world.id}`);
    } finally {
      setRemixBusy(false);
    }
  }

  async function handleTipSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!tipTarget) return;
    const res = await apiFetch<{
      ledger: { splits: Array<{ recipientName: string; role: string; sharePct: number; amountUsd: number }> };
    }>(`/api/worlds/${tipTarget.id}/tip`, {
      method: 'POST',
      body: JSON.stringify({ amountUsd: tipAmount }),
    });
    const summary = res.ledger.splits
      .map((s) => `${s.recipientName} (${s.sharePct}% = $${s.amountUsd})`)
      .join(' • ');
    setTipResult(`Đã chia doanh thu tự động: ${summary}`);
  }

  return (
    <main className="feed-layout">
      <aside className="feed-sidebar">
        <div className="card" style={{ position: 'sticky', top: 76 }}>
          <h2 style={{ fontSize: '0.95rem', marginBottom: 10 }}>Bảng Tin Thế Giới</h2>
          <div style={{ display: 'flex', gap: 6, marginBottom: 14, flexWrap: 'wrap' }}>
            {(['trending', 'remixes', 'newest'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSort(s)}
                className={`btn btn-sm ${sort === s ? 'btn-primary' : ''}`}
              >
                {s === 'trending' ? 'Nổi bật' : s === 'remixes' ? 'Remix nhiều' : 'Mới nhất'}
              </button>
            ))}
          </div>

          <nav aria-label="Danh sách thế giới trong feed">
            <ul style={{ listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 6 }}>
              {worlds.map((w) => (
                <li key={w.id}>
                  <a
                    href={`#card-${w.id}`}
                    className="feed-toc-link"
                    aria-current={activeId === w.id ? 'location' : undefined}
                    onClick={() => setActiveId(w.id)}
                  >
                    <div>{w.title.slice(0, 28)}</div>
                    <small style={{ color: 'var(--muted)' }}>
                      {w.genre} • {w.npcCount} NPC
                    </small>
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          <hr style={{ borderColor: 'var(--border)', margin: '16px 0' }} />
          <p style={{ fontSize: '0.8rem', color: 'var(--muted)', lineHeight: 1.5 }}>
            Cuộn dọc như TikTok — bấm vào bất kỳ thế giới nào để chơi ngay trên trình duyệt trong 3 giây, hoặc bấm{' '}
            <strong>1-Click Remix</strong> để rẽ nhánh bằng Git-for-Worlds.
          </p>
        </div>
      </aside>

      <section
        ref={scrollerRef}
        className="feed-scroller"
        tabIndex={0}
        role="region"
        aria-label="Feed thế giới tương tác cuộn dọc"
      >
        {loading && <div className="card">Đang tải thế giới từ VerseLoom API...</div>}
        {error && (
          <div className="card" style={{ borderColor: 'var(--danger)' }}>
            Không kết nối được API Gateway ({API_URL}): {error}
          </div>
        )}

        {worlds.map((world, idx) => (
          <article
            key={world.id}
            id={`card-${world.id}`}
            data-world-id={world.id}
            tabIndex={-1}
            className="feed-card"
            style={{
              background: `radial-gradient(circle at 80% 15%, ${world.accentColor}26, transparent 52%), linear-gradient(160deg, ${world.ambientColor}, #0d1220 75%)`,
              ...(idx > 0
                ? { contentVisibility: 'auto' as const, containIntrinsicSize: '560px' }
                : {}),
            }}
          >
            <div style={{ padding: '24px 26px 0' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
                <span className="badge">{world.style}</span>
                <span className="badge badge-purple">{world.genre.toUpperCase()}</span>
                <span className="badge badge-green">{world.npcCount} NPC có trí nhớ</span>
                <span className="badge badge-gold mono">commit:{world.commitHash}</span>
                {world.parentWorldId && (
                  <span className="badge badge-purple">↳ Remix từ {world.parentWorldId}</span>
                )}
              </div>

              <h1 style={{ fontSize: 'clamp(1.5rem, 2.6vw, 2.2rem)', fontWeight: 800, marginBottom: 8 }}>
                {world.title}
              </h1>
              <p style={{ color: world.accentColor, fontWeight: 600, marginBottom: 12 }}>{world.subtitle}</p>
              <p style={{ color: '#cbd5e1', maxWidth: 680, lineHeight: 1.6, marginBottom: 18 }}>
                {world.description}
              </p>

              <div
                style={{
                  borderRadius: 14,
                  overflow: 'hidden',
                  border: `1px solid ${world.accentColor}44`,
                  maxWidth: 620,
                  marginBottom: 18,
                  background: '#060912',
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`${API_URL}${world.ogImageUrl}`}
                  alt={`Xem trước thế giới ${world.title}`}
                  width={1200}
                  height={630}
                  loading={idx === 0 ? 'eager' : 'lazy'}
                  decoding="async"
                  fetchPriority={idx === 0 ? 'high' : 'low'}
                  style={{ width: '100%', height: 'auto', display: 'block' }}
                />
              </div>
            </div>

            <div
              style={{
                padding: '16px 26px 22px',
                background: 'rgba(8, 10, 18, 0.78)',
                borderTop: '1px solid var(--border)',
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', fontSize: '0.88rem' }}>
                <span>
                  Tác giả: <strong>{world.authorName}</strong>
                </span>
                <span style={{ color: 'var(--muted)' }}>▶ {world.playCount.toLocaleString()} lượt chơi</span>
                <span style={{ color: 'var(--muted)' }}>♥ {world.likeCount.toLocaleString()}</span>
                <span style={{ color: 'var(--muted)' }}>⑂ {world.remixCount} nhánh Remix</span>
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <Link href={`/play/${world.id}`} className="btn btn-primary">
                  ▶ Chơi Ngay (3s)
                </Link>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setRemixTarget(world);
                    setRemixPrompt('Đổi bối cảnh sang Tàu vũ trụ năm 2150 giữ nguyên cơ chế phá án');
                  }}
                >
                  ⑂ 1-Click Remix
                </button>
                <button type="button" className="btn" onClick={() => handleLike(world.id)}>
                  ♥ Thích
                </button>
                <button
                  type="button"
                  className="btn btn-gold"
                  onClick={() => {
                    setTipResult(null);
                    setTipTarget(world);
                  }}
                >
                  $ Tip (Chia 70/10/20)
                </button>
              </div>
            </div>
          </article>
        ))}
      </section>

      <ModalDialog
        open={Boolean(remixTarget)}
        onClose={() => setRemixTarget(null)}
        title={`1-Click Remix (Git-for-Worlds): ${remixTarget?.title ?? ''}`}
      >
        <form onSubmit={handleRemixSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <p style={{ fontSize: '0.88rem', color: 'var(--muted)' }}>
            Hệ thống lưu sai khác (diff) bằng kilobyte trên Content-Addressable Storage và ghi nhận cây phả hệ chia
            doanh thu tự động (70% bạn / 10% tác giả gốc / 20% nền tảng).
          </p>
          <label htmlFor="remix-prompt" style={{ fontSize: '0.85rem', fontWeight: 600 }}>
            Mô tả biến thể Remix của bạn
          </label>
          <textarea
            id="remix-prompt"
            className="textarea"
            rows={3}
            value={remixPrompt}
            onChange={(e) => setRemixPrompt(e.target.value)}
            required
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
            <button type="button" className="btn" onClick={() => setRemixTarget(null)}>
              Hủy
            </button>
            <button type="submit" className="btn btn-primary" disabled={remixBusy}>
              {remixBusy ? 'Đang biên dịch nhánh mới...' : 'Tạo Nhánh Remix & Chơi Ngay'}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={Boolean(tipTarget)}
        onClose={() => setTipTarget(null)}
        title={`Donate / Tip cho ${tipTarget?.title ?? ''}`}
      >
        <form onSubmit={handleTipSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <p style={{ fontSize: '0.88rem', color: 'var(--muted)' }}>
            Nếu đây là bản Remix, doanh thu được chia tự động theo Cây Phả Hệ Attribution Graph (70% Remixer, 10% chuỗi
            tác giả gốc, 20% nền tảng).
          </p>
          <div style={{ display: 'flex', gap: 8 }}>
            {[2, 5, 10, 25].map((amt) => (
              <button
                key={amt}
                type="button"
                className={`btn btn-sm ${tipAmount === amt ? 'btn-gold' : ''}`}
                onClick={() => setTipAmount(amt)}
              >
                ${amt}
              </button>
            ))}
          </div>
          {tipResult && (
            <div className="card" style={{ borderColor: 'var(--success)', fontSize: '0.85rem' }}>
              {tipResult}
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn" onClick={() => setTipTarget(null)}>
              Đóng
            </button>
            <button type="submit" className="btn btn-gold">
              Gửi Tip ${tipAmount}
            </button>
          </div>
        </form>
      </ModalDialog>
    </main>
  );
}
