'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/api';

const SAMPLE_PROMPTS = [
  {
    label: 'Quán Cà Phê Ma Ám Đà Lạt 1990',
    prompt:
      'Tạo một quán cà phê ma ám ở Đà Lạt năm 1990, người chơi phải tìm ra ai là hồn ma trong 5 vị khách trước nửa đêm',
    style: 'retro_dalat_1990',
    genre: 'mystery',
  },
  {
    label: 'Cyberpunk Heist (Vault 01)',
    prompt:
      'Create a cyberpunk pixel art heist world where player finds encrypted_drive and interacts with skeptical npc_hacker to unlock vault_01 and escape_city',
    style: 'pixel_art_cyberpunk',
    genre: 'rpg',
  },
  {
    label: 'Học Viện Phép Thuật Anime',
    prompt:
      'Tạo học viện pháp thuật phong cách anime nơi một học viên bí ẩn đang che giấu cấm thuật trong thư viện cổ',
    style: 'anime_fantasy',
    genre: 'mystery',
  },
  {
    label: 'Tàu Vũ Trụ S.S. Aether 2150',
    prompt: 'Tạo tàu vũ trụ năm 2150 tìm bản sao android giả mạo trong phi hành đoàn trước khi hết oxy',
    style: 'scifi_2150',
    genre: 'mystery',
  },
];

interface CompileResponse {
  world: { id: string; title: string; style: string; genre: string; commitHash: string };
  commit: { hash: string; fullBytes: number };
  validation: {
    valid: boolean;
    stats: {
      walkableTiles: number;
      reachableTiles: number;
      ruleCount: number;
      npcCount: number;
      itemCount: number;
      clueCount: number;
    };
  };
  compilerMode: string;
  compileTimeMs: number;
  yaml: string;
}

export default function CreateWorldPage() {
  const [prompt, setPrompt] = useState(SAMPLE_PROMPTS[0].prompt);
  const [style, setStyle] = useState<string>('');
  const [genre, setGenre] = useState<string>('');
  const [authorName, setAuthorName] = useState('Bạn (Creator)');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CompileResponse | null>(null);

  async function handleCompile(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const payload: Record<string, string> = { prompt, authorName };
      if (style) payload.style = style;
      if (genre) payload.genre = genre;
      const res = await apiFetch<CompileResponse>('/api/worlds/compile', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setResult(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main style={{ maxWidth: 1120, margin: '0 auto', padding: '24px 20px 60px' }}>
      <div style={{ marginBottom: 22 }}>
        <span className="badge badge-purple" style={{ marginBottom: 10 }}>
          Core IP #1 • Intent-to-DSL Compiler
        </span>
        <h1 style={{ fontSize: '2rem', fontWeight: 800, marginBottom: 8 }}>
          Prompt-to-Playable trong 30 giây
        </h1>
        <p style={{ color: 'var(--muted)', maxWidth: 740, lineHeight: 1.6 }}>
          Nhập 1–3 câu mô tả ý tưởng thế giới của bạn. <strong>Intent-to-DSL Compiler</strong> dịch sang{' '}
          <code className="mono">VerseDSL</code> an toàn (không <code className="mono">eval</code>), chạy Static
          Validator kiểm tra 100% tính đi được (BFS Reachability), lưu CAS commit trên Git-for-Worlds và xuất bản link
          chơi ngay trên trình duyệt.
        </p>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.1fr) minmax(0, 0.9fr)', gap: 20 }}>
        <form onSubmit={handleCompile} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <div style={{ fontSize: '0.82rem', color: 'var(--muted)', marginBottom: 8 }}>Chọn nhanh ý tưởng mẫu:</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {SAMPLE_PROMPTS.map((sp) => (
                <button
                  key={sp.label}
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setPrompt(sp.prompt);
                    setStyle(sp.style);
                    setGenre(sp.genre);
                  }}
                >
                  {sp.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="world-prompt" style={{ display: 'block', fontSize: '0.86rem', fontWeight: 600, marginBottom: 6 }}>
              Ý tưởng thế giới (Tiếng Việt hoặc English)
            </label>
            <textarea
              id="world-prompt"
              className="textarea"
              rows={4}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Ví dụ: Tạo một quán cà phê ma ám ở Đà Lạt năm 1990..."
              required
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div>
              <label htmlFor="world-style" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: 6 }}>
                Phong cách đồ họa (Asset Pipeline)
              </label>
              <select
                id="world-style"
                className="select"
                value={style}
                onChange={(e) => setStyle(e.target.value)}
              >
                <option value="">Tự động nhận diện từ prompt</option>
                <option value="retro_dalat_1990">Retro Đà Lạt 1990</option>
                <option value="pixel_art_cyberpunk">Pixel Art Cyberpunk</option>
                <option value="scifi_2150">Sci-Fi Tàu Vũ Trụ 2150</option>
                <option value="anime_fantasy">Anime Fantasy</option>
                <option value="watercolor_noir">Watercolor Noir</option>
                <option value="pixel_dungeon">Pixel Dungeon</option>
              </select>
            </div>

            <div>
              <label htmlFor="world-genre" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: 6 }}>
                Thể loại luật chơi
              </label>
              <select
                id="world-genre"
                className="select"
                value={genre}
                onChange={(e) => setGenre(e.target.value)}
              >
                <option value="">Tự động nhận diện</option>
                <option value="mystery">Mystery / Phá án 2D</option>
                <option value="rpg">RPG Phiêu lưu</option>
                <option value="survival">Sinh tồn (Survival)</option>
                <option value="visual_novel">Visual Novel</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="author-name" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: 6 }}>
              Tên tác giả (ghi nhận trên Attribution Graph)
            </label>
            <input
              id="author-name"
              className="input"
              value={authorName}
              onChange={(e) => setAuthorName(e.target.value)}
            />
          </div>

          {error && (
            <div style={{ color: 'var(--danger)', fontSize: '0.86rem' }}>
              Lỗi biên dịch: {error}{' '}
              {error.includes('402') && (
                <Link href="/economics" style={{ textDecoration: 'underline', color: 'var(--gold)' }}>
                  → Nâng cấp Creator Pro ngay
                </Link>
              )}
            </div>
          )}

          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Đang biên dịch VerseDSL & chạy Static Validator...' : '⚡ Biên Dịch & Xuất Bản Thế Giới Ngay'}
          </button>
        </form>

        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h2 style={{ fontSize: '1.05rem', fontWeight: 700 }}>Kết Quả Static Validator &amp; VerseDSL</h2>
          {!result ? (
            <p style={{ color: 'var(--muted)', fontSize: '0.88rem', lineHeight: 1.6 }}>
              Bấm nút biên dịch để xem đầu ra <code className="mono">VerseDSL</code> hợp lệ 100%, báo cáo kiểm tra
              đường đi BFS Reachability, và mã commit Content-Addressable Storage.
            </p>
          ) : (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <span className="badge badge-green">✓ Static Validator PASS (0 errors)</span>
                <span className="badge mono">{result.compileTimeMs}ms</span>
                <span className="badge badge-gold mono">commit:{result.commit.hash}</span>
                <span className="badge badge-purple">{result.compilerMode}</span>
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, 1fr)',
                  gap: 8,
                  fontSize: '0.84rem',
                }}
              >
                <div className="card" style={{ padding: 10 }}>
                  <div style={{ color: 'var(--muted)' }}>NPCs</div>
                  <strong>{result.validation.stats.npcCount}</strong>
                </div>
                <div className="card" style={{ padding: 10 }}>
                  <div style={{ color: 'var(--muted)' }}>Luật DSL</div>
                  <strong>{result.validation.stats.ruleCount}</strong>
                </div>
                <div className="card" style={{ padding: 10 }}>
                  <div style={{ color: 'var(--muted)' }}>Ô đi tới được</div>
                  <strong>
                    {result.validation.stats.reachableTiles}/{result.validation.stats.walkableTiles}
                  </strong>
                </div>
              </div>

              <Link href={`/play/${result.world.id}`} className="btn btn-primary">
                ▶ Mở Thế Giới &amp; Chơi Ngay ({result.world.title})
              </Link>

              <pre
                className="mono"
                style={{
                  background: '#060810',
                  border: '1px solid var(--border)',
                  borderRadius: 10,
                  padding: 12,
                  fontSize: '0.74rem',
                  maxHeight: 280,
                  overflow: 'auto',
                  color: '#cbd5e1',
                }}
              >
                {result.yaml}
              </pre>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
