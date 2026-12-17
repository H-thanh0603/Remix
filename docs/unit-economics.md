# VerseLoom B2C Unit Economics & AI Cost Optimization

> **Nguyên tắc sống còn:** Không để mô hình "càng nhiều người chơi miễn phí càng đốt tiền API". Chi phí biên cho 1 lượt chơi bổ sung tiến dần về **$0**.

---

## 1. Kiến trúc Tối ưu Chi phí 3 Lớp

### Lớp 1: Sinh 1 lần, Chơi 1 triệu lần (Generate Once, Play Millions)
- Toàn bộ `VerseDSL`, ảnh bìa, tileset, sprite sheet và âm thanh TTS được sinh một lần duy nhất ở giai đoạn **Creation** (hoặc lần truy vấn đầu tiên) và lưu bằng khóa nội dung (SHA-256) trên CDN / Cloudflare R2 (`services/asset-worker` → `/cdn/*`).
- Khi 100.000 người chơi bấm link chơi cùng một thế giới:
  - Chi phí tải `VerseDSL` (~12 KB JSON) + Asset SVG/Sprite tĩnh qua CDN: **~$0.00001 / người chơi**.
  - Lưu trữ Remix bằng **Git-for-Worlds CAS** (`packages/remix-graph`): chỉ lưu phần `diff_patch` (thường tiết kiệm **40%–85%** dung lượng so với nhân bản toàn bộ thế giới).

### Lớp 2: Phân tầng Mô hình Thông minh (Tiered Model Routing)

| Loại tương tác | Tầng xử lý | Độ trễ mục tiêu | Chi phí / lượt | Tỷ trọng trong 1 phiên 15 phút |
|---|---|---:|---:|---:|
| Di chuyển, va chạm, nhặt đồ, mở cửa, kiểm tra đồ vật, thực thi luật `VerseDSL` | **Local Symbolic Engine** (trình duyệt / CPU) | `< 1 ms` | `$0.00000` | **~75%** |
| Câu hỏi lặp lại với cùng NPC trong cùng trạng thái biểu tượng | **Semantic Dialogue Cache** (`cosine >= 0.88`) | `< 5 ms` | `$0.00000` | **~12%** |
| Hội thoại NPC thông thường (thăm hỏi, ngoại phạm) | **Fast LLM Tier** (`Gemini Flash-Lite` / `Llama-3-8B`) | `< 300 ms` | `$0.00018` | **~10%** |
| Đối chất bước ngoặt, vạch trần bí mật, suy luận cốt truyện | **Frontier LLM Tier** (`Gemini Pro` / `GPT-4o`) | `~800 ms` | `$0.00380` | **~3%** |

### Lớp 3: So sánh Chi phí 1 Phiên Chơi 15 Phút (80 tương tác, 20 lượt chat NPC)

- **Kiến trúc ngây thơ (All-Frontier LLM cho mọi lượt):**
  - 20 lượt chat × `$0.0038` = **$0.076 / phiên** → 1.000.000 phiên/tháng = **$76,000 / tháng** (lỗ nặng).
- **Kiến trúc VerseLoom (Neuro-Symbolic + Semantic Cache + Tiered Routing):**
  - 60 thao tác di chuyển/luật chơi: **$0.0000**
  - 8 lượt trúng Semantic Cache (40% hit rate ở thế giới viral): **$0.0000**
  - 9 lượt Fast LLM: `9 × $0.00018` = **$0.00162**
  - 3 lượt Frontier LLM: `3 × $0.00380` = **$0.01140**
  - **Tổng chi phí biên / phiên 15 phút:** **~$0.0130** (**giảm 82.9%** so với All-Frontier; và **$0.000** ở chế độ local Neuro-Symbolic zero-key!).

---

## 2. Mô hình Doanh thu & Chia Sẻ Tự Động (Creator Economy)

| Hạng mục | Giá / Tỷ lệ | Cơ chế trên hệ thống |
|---|---|---|
| **Free Tier** | `$0` | Chơi không giới hạn thế giới công khai; tạo 3 thế giới mới/tháng (`apps/api-gateway`) |
| **Creator Pro** | `$12 – $19 / tháng` (mặc định `$15`) | Hạn mức tạo không giới hạn, ưu tiên Frontier NPC, giọng nói tùy chỉnh, phòng chơi riêng tư |
| **Tipping / Marketplace (Thế giới gốc)** | **80% Tác giả / 20% Nền tảng** | Tính tự động qua `RemixGraphStore.calculateRevenueSplit()` |
| **Tipping / Marketplace (Thế giới Remix)** | **70% Người Remix / 10% Chuỗi Tác giả gốc / 20% Nền tảng** | Truy vết bất biến theo Attribution DAG (`packages/remix-graph`) |

### Hòa vốn (Break-even) ở quy mô 100,000 MAU
- Giả sử 100,000 người chơi/tháng, trung bình 4 phiên/người → 400,000 phiên × `$0.013` = **$5,200 / tháng** chi phí AI + CDN.
- Chỉ cần **3.5% chuyển đổi sang Creator Pro ($15/tháng)** = 3,500 Creators × `$15` = **$52,500 MRR** → Biên lợi nhuận gộp **> 88%** chưa kể doanh thu phí 20% Marketplace/Tipping.
