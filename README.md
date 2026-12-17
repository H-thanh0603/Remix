# VerseLoom — The TikTok of Playable Worlds

Nền tảng mạng xã hội thế giới tương tác **AI-Native Playable Media & Social Remixing**: nhập ngôn ngữ tự nhiên → biên dịch ra thế giới 2D có luật chơi xác định và NPC có trí nhớ thật → chia sẻ qua link chơi ngay trên trình duyệt trong 3 giây → **1-Click Remix** trên đồ thị **Git-for-Worlds**.

## Cấu trúc Monorepo

```text
verseloom/
├── apps/
│   ├── web-client/          # Next.js 15 + PixiJS v8 (2D/2.5D Iso, Pixel Sprites, WebAudio BGM, Live Chat-to-Edit, DAG & Diff)
│   └── api-gateway/         # Fastify TypeScript API Gateway (Feed, Compiler, Neuro-Symbolic Sessions, Billing/Tips)
├── packages/
│   ├── verse-dsl/           # [Core IP #1] VerseDSL v0.1/v0.2 Schema, Zero-Eval AST, Static Validator, Intent Compiler
│   ├── neuro-symbolic/      # [Core IP #2] Deterministic Symbolic Engine + Approval Gate + Semantic Cache + Tiered Router
│   ├── remix-graph/         # [Core IP #3] Git-for-Worlds SHA-256 CAS, Compact Diff, Attribution DAG & 70/10/20 Split
│   └── npc-memory/          # Per-world isolated SQLite vector store + Stanford Generative Agents (Stream -> Reflect -> Plan)
├── services/
│   ├── asset-worker/        # Python FastAPI Asset Pipeline (Generate-Once-Play-Millions CDN cache, SVG/Tileset/WAV TTS)
│   └── multiplayer-server/  # Real-time WebSocket Room Server (2-8 players sync, chat, WebRTC voice signaling)
├── docs/
│   ├── dsl-spec.md          # Đặc tả ngôn ngữ VerseDSL v0.1 / v0.2
│   └── unit-economics.md    # Mô hình kinh tế đơn vị B2C & tối ưu chi phí AI
└── scripts/
    └── dev-all.mjs          # Khởi chạy đồng thời toàn bộ 4 dịch vụ cục bộ
```

## Thế giới Mẫu Tích Hợp Sẵn (Seeded Worlds)

1. **`w_dalat_cafe_1990`** — *Quán Cà Phê Sương Mù — Đà Lạt 1990*: 5 vị khách trú mưa, thu thập manh mối và vạch mặt hồn ma trước 00:00.
2. **`w_cyber_heist_01`** — *Neon Vault — Cyber Heist 01*: Triển khai trực tiếp ví dụ `VerseDSL` chuẩn (`encrypted_drive` + `npc_hacker` → `unlock_door('vault_01')` & `update_quest('escape_city')`).
3. **`w_starship_2150`** — *S.S. Aether — Tàu Vũ Trụ 2150*: Nhánh **Remix chính thức** từ `w_dalat_cafe_1990` trên Git-for-Worlds với cây phả hệ và chia doanh thu 70/10/20.

## Cài Đặt & Khởi Chạy

Hoạt động **ngay lập tức không cần API key** (chế độ Local Neuro-Symbolic $0), đồng thời hỗ trợ cắm thêm `OPENAI_API_KEY` / Gemini / Flux / Kokoro TTS / LiveKit qua `.env` (xem `.env.example`).

```bash
# 1. Cài dependencies Node.js monorepo
pnpm install

# 2. Cài dependencies Python cho Asset Worker
cd services/asset-worker && uv sync --extra dev && cd ../..

# 3. Build toàn bộ packages + apps
pnpm build

# 4. Chạy toàn bộ unit & integration tests
pnpm test
cd services/asset-worker && uv run pytest && cd ../..

# 5. Khởi chạy toàn bộ 4 dịch vụ (Web :3000, API :4001, Multiplayer WS :4002, Asset Worker :4003)
pnpm dev

# Hoặc khởi chạy trọn bộ 4 container bằng Docker Compose
docker compose up --build
```

### Truy cập cục bộ
- **Discovery Feed & Playable Runtime:** http://localhost:3000
- **Prompt-to-Playable Creator (30s):** http://localhost:3000/create
- **Unit Economics & Creator Economy:** http://localhost:3000/economics
- **API Gateway Health:** http://localhost:4001/health
- **Multiplayer Rooms:** http://localhost:4002/rooms
- **Asset Worker Health:** http://localhost:4003/health
