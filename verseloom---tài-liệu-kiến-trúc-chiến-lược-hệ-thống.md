# VerseLoom: Mạng xã hội Thế giới Tương tác (The TikTok of Playable Worlds)

> **Phiên bản tài liệu:** 1.0.0\
> **Trạng thái:** Blueprint / Kiến trúc chuẩn (Architecture Decision Record)\
> **Định vị:** AI-Native Playable Media & Social Remixing Platform (B2C / Prosumer)

---

## 1. Tóm tắt Điều hành (Executive Summary)

### 1.1. Cơ hội Thị trường (The Shift to Playable Media)

Ngành tiêu dùng nội dung số đang bước vào làn sóng chuyển dịch lớn tiếp theo: từ **Nội dung thụ động** (Video ngắn trên TikTok, YouTube Shorts) sang **Nội dung tương tác có thể chơi được (Playable Media)**. Tuy nhiên, thị trường hiện tại đang bị đứt gãy ở 3 điểm:

1. **Rào cản sáng tạo quá cao:** Các nền tảng như Roblox, Unity, Unreal đòi hỏi kỹ năng lập trình và dựng hình 3D phức tạp, loại bỏ 99% người dùng phổ thông có ý tưởng cốt truyện hay.
2. **AI Video chỉ để xem:** Các mô hình như Sora hay Veo tạo ra video thụ động, không có luật chơi, không có trạng thái vật lý bền vững và không thể tương tác sâu.
3. **AI Chat thiếu không gian và tính nhất quán:** Các ứng dụng như Character.ai chỉ dừng ở giao diện nhắn tin văn bản, nhân vật dễ quên bối cảnh sau vài chục lượt hội thoại.

### 1.2. Giải pháp VerseLoom

**VerseLoom** là nền tảng cho phép bất kỳ ai tạo ra một thế giới/trò chơi tương tác hoàn chỉnh (có bản đồ, luật chơi, nhân vật NPC có trí nhớ thật) chỉ bằng ngôn ngữ tự nhiên, chia sẻ qua một đường link để bạn bè chơi ngay trên trình duyệt trong 3 giây, và **Remix (rẽ nhánh)** thế giới của nhau như cách người dùng Duet trên TikTok.

* **Triết lý xây dựng (Nguyên tắc 80/20):** Tái sử dụng 80% sức mạnh từ các game engine web, mô hình sinh đa phương thức mã nguồn mở và hạ tầng thời gian thực. Dồn toàn lực xây dựng **20% lõi độc quyền (The Moat)** để giải quyết triệt để bài toán nhất quán logic và hiệu ứng mạng lưới.

---

## 2. Kiến trúc Tổng thể (System Architecture)

```text
+-----------------------------------------------------------------------------------+
|                    TRÌNH DUYỆT NGƯỜI DÙNG (WEB / MOBILE BROWSER)                  |
|  +-----------------------------------------------------------------------------+  |
|  | TẦNG 1: ZERO-FRICTION RUNTIME (Phaser / PixiJS WebGPU hoặc Godot WASM)      |  |
|  | - Deterministic DSL Interpreter (Thực thi luật chơi cục bộ 60 FPS)          |  |
|  | - Local State Sync & Asset Streaming (CDN / Edge Cache)                     |  |
|  +-----------------------------------------------------------------------------+  |
+-----------------------------------------|-----------------------------------------+
                                          | (WebSockets / WebRTC)
                                          v
+-----------------------------------------------------------------------------------+
|                             VERSELOOM CLOUD FABRIC                                |
|                                                                                   |
|  +------------------------------------+    +-----------------------------------+  |
|  | TẦNG 2: ASSET & MEDIA PIPELINE     |    | TẦNG 3: WORLD MEMORY & MULTIPLAYER|  |
|  | - Image/Sprite: Flux / SDXL        |    | - Colyseus / LiveKit (Real-time)  |  |
|  | - 3D Light: TripoSR                |    | - KùzuDB / SQLite-vec (NPC Memory)|  |
|  | - Audio/Voice: Kokoro TTS / Audio  |    | - Object Storage (R2/S3 + CDN)    |  |
|  +------------------------------------+    +-----------------------------------+  |
|                     ^                                        ^                    |
|                     |                                        |                    |
|  +-----------------------------------------------------------------------------+  |
|  | TẦNG 4: PROPRIETARY CORE ENGINE (20% Core IP #1, #2 & #3)                   |  |
|  | 1. Intent-to-DSL Compiler: Dịch ngôn ngữ tự nhiên -> World DSL an toàn      |  |
|  | 2. Neuro-Symbolic World State: Tách bạch LLM (kể chuyện) & State Machine    |  |
|  | 3. Git-for-Worlds (Remix Graph): Lưu trữ phân nhánh, Attribution & Forking  |  |
|  +-----------------------------------------------------------------------------+  |
+-----------------------------------------------------------------------------------+
```

---

## 3. Phân rã Chi tiết 4 Tầng Kiến trúc & Tech Stack

### Tầng 1: Trình chạy Không ma sát (Zero-Friction Runtime)

* **Tái sử dụng (80%):**
  * **PixiJS / Phaser (WebGPU):** Cho các thế giới 2D Top-down RPG, sinh tồn, phiêu lưu, Visual Novel. Dung lượng tải ban đầu cực nhẹ ($< 2\text{MB}$), khởi chạy tức thì trên mọi trình duyệt điện thoại.
  * **Godot Engine (WebAssembly export):** Lộ trình mở rộng cho các thế giới 2.5D và 3D nhẹ ở giai đoạn sau.
* **Lợi ích:** Triệt tiêu hoàn toàn bước tải ứng dụng từ App Store/Google Play — yếu tố sống còn để kích hoạt vòng lặp lan truyền (Viral Loop) trên mạng xã hội.

### Tầng 2: Đường ống Sinh Tài nguyên Đa phương thức (Asset Pipeline)

* **Tái sử dụng (80%):**
  * **Flux / SDXL (với LoRA chuyên biệt):** Sinh bản đồ (tileset), nhân vật (sprite sheet), vật phẩm và khung cảnh theo phong cách đồng nhất (Pixel Art, Anime, Cyberpunk, Watercolor).
  * **Kokoro TTS / Stable Audio:** Tạo giọng nói biểu cảm theo thời gian thực cho NPC và nhạc nền (BGM) thay đổi theo nhịp độ câu chuyện.
  * **TripoSR:** Chuyển đổi ảnh 2D sang mô hình 3D nhẹ (`.glb`) trong vài giây khi mở rộng sang 3D.

### Tầng 3: Bộ nhớ Thế giới & Đa người chơi (World Memory & Multiplayer)

* **Tái sử dụng (80%):**
  * **KùzuDB hoặc SQLite-vec:** Cơ sở dữ liệu đồ thị/vector nhúng siêu nhẹ. Mỗi thế giới (World Instance) có thể chạy trên một tệp cơ sở dữ liệu độc lập, giúp cô lập dữ liệu và mở rộng quy mô (horizontal scaling) với chi phí cực thấp.
  * **Kiến trúc *Generative Agents* (Stanford):** Cài đặt cơ chế Ghi nhớ (Memory Stream) $\rightarrow$ Phản chiếu (Reflection) $\rightarrow$ Lập kế hoạch (Planning) cho từng NPC.
  * **Colyseus / LiveKit:** Đồng bộ vị trí, hành động và trò chuyện giọng nói (WebRTC) giữa nhiều người chơi trong cùng một phòng.

---

## 4. Đặc tả 20% Lõi Độc Quyền (The Proprietary Moat)

Đây là 3 thành phần kỹ thuật cốt lõi cần tự xây dựng để đảm bảo hệ thống không bị vỡ logic và không thể bị sao chép dễ dàng:

### 4.1. Intent-to-DSL Compiler (Trình biên dịch Ý định sang Luật chơi)

* **Vấn đề:** Để AI tự sinh code JavaScript/C# trực tiếp sẽ dẫn đến tỷ lệ lỗi runtime cao, khó kiểm soát hiệu năng và tiềm ẩn lỗ hổng bảo mật (XSS/Injection).
* **Giải pháp:** Tự thiết kế một ngôn ngữ đặc tả thế giới gọn nhẹ (**VerseDSL** dựa trên JSON/YAML Schema nghiêm ngặt).
  * LLM chỉ thực hiện nhiệm vụ dịch ý tưởng của người dùng sang các khối cấu trúc `VerseDSL` (thực thể, bản đồ, quy tắc va chạm, điều kiện thắng/thua, cây nhiệm vụ).
  * Mọi gói `VerseDSL` đều đi qua bộ kiểm tra tính hợp lệ (Static Validator) trước khi gửi xuống Runtime, đảm bảo **100% thế giới sinh ra đều chạy được không lỗi**.

```yaml
# Ví dụ cấu trúc rút gọn của VerseDSL
world:
  id: "w_cyber_heist_01"
  style: "pixel_art_cyberpunk"
  rules:
    - trigger: "player.interact(npc_hacker)"
      condition: "player.inventory.has('encrypted_drive')"
      action: "unlock_door('vault_01') && update_quest('escape_city')"
npcs:
  - id: "npc_hacker"
    persona: "Kỹ sư mạng hoài nghi, chỉ tin người mang dữ liệu thật"
    memory_scope: "persistent_per_player"
```

### 4.2. Neuro-Symbolic World State (Động cơ Trạng thái Thần kinh - Biểu tượng)

* **Vấn đề:** LLM rất giỏi sáng tạo hội thoại nhưng cực kỳ kém trong việc giữ nguyên sự thật (ví dụ: nhân vật đã chết ở phút thứ 5 nhưng phút thứ 15 lại tự nhiên xuất hiện).
* **Giải pháp:** Tách bạch hoàn toàn hai lớp:
  * **Lớp Biểu tượng (Symbolic / Deterministic Engine):** Nắm giữ *Nguồn chân lý duy nhất* (Single Source of Truth) gồm tọa độ, chỉ số HP, túi đồ, trạng thái sống/chết, và đồ thị quan hệ.
  * **Lớp Thần kinh (Neural / LLM):** Nhận ngữ cảnh nén từ Lớp Biểu tượng để sinh hội thoại và đề xuất hành động dưới dạng Structured Output (Function Calling). Mọi đề xuất của LLM đều phải được Lớp Biểu tượng phê duyệt dựa trên luật chơi trước khi cập nhật trạng thái thật.

### 4.3. Git-for-Worlds (Đồ thị Rẽ nhánh & Remix)

* **Vấn đề:** Làm sao để hàng triệu người dùng có thể chỉnh sửa, chế lại thế giới của nhau mà không làm tốn dung lượng lưu trữ khổng lồ?
* **Giải pháp:** Áp dụng cấu trúc **Content-Addressable Storage (CAS)** tương tự Git.
  * Mỗi thế giới là một tập hợp các hash trỏ đến: `[DSL Snapshot] + [Asset Manifest] + [NPC Seeds]`.
  * Khi người dùng B bấm **Remix** thế giới của người dùng A để đổi cốt truyện nhưng giữ nguyên bản đồ và nhân vật, hệ thống chỉ lưu phần sai khác (diff) tính bằng kilobyte.
  * Duy trì **Cây Phả hệ (Attribution Graph)** bất biến để ghi nhận công lao và chia sẻ doanh thu tự động cho chuỗi tác giả gốc.

---

## 5. Bài toán Kinh tế Đơn vị & Tối ưu Chi phí AI (B2C Unit Economics)

Sai lầm chết người của các startup AI B2C là **càng nhiều người chơi miễn phí thì càng lỗ nặng tiền API**. VerseLoom giải quyết bài toán này bằng kiến trúc tối ưu 3 lớp:

1. **Nguyên tắc "Sinh 1 lần, Chơi 1 triệu lần" (Generate Once, Play Millions):**
   * Toàn bộ bản đồ, hình ảnh, nhạc nền và cấu trúc `VerseDSL` được tạo ra ở giai đoạn **Creation** và lưu vĩnh viễn trên Cloudflare R2 / CDN.
   * Khi 100.000 người dùng bấm vào link để chơi, chi phí tài nguyên tĩnh gần như bằng $0$.
2. **Phân tầng Mô hình Thông minh (Tiered Model Routing):**
   * Các tương tác cơ bản (di chuyển, chiến đấu, nhặt đồ): Chạy 100% cục bộ trên trình duyệt (chi phí $= 0$).
   * Hội thoại NPC thông thường: Dùng các mô hình nhỏ siêu rẻ (như Llama-3-8B, Qwen, Gemini Flash-Lite) có tốc độ phản hồi $< 300\text{ms}$.
   * Cốt truyện chính / Sự kiện bước ngoặt: Mới gọi mô hình lớn (Frontier Models).
3. **Bộ nhớ đệm Ngữ nghĩa (Semantic Caching):**
   * Các câu hỏi/tương tác lặp lại của nhiều người chơi với cùng một NPC sẽ được truy xuất từ bộ nhớ đệm ngữ nghĩa thay vì gọi lại LLM.

---

## 6. Luồng Vận hành Đầu-Cuối (End-to-End Lifecycle)

1. **Khởi tạo (Create - 30 giây):** Người dùng nhập ý tưởng: *"Tạo một quán cà phê ma ám ở Đà Lạt năm 1990, người chơi phải tìm ra ai là hồn ma trong 5 vị khách trước nửa đêm"*.
2. **Biên dịch & Sinh tài nguyên:** `Intent-to-DSL Compiler` sinh bản đồ 2D, 5 hồ sơ NPC với bí mật riêng và hệ thống manh mối. `Asset Pipeline` sinh hình ảnh đồng bộ phong cách hoài cổ.
3. **Chơi & Lan truyền (Play & Share):** Tác giả chơi thử, chỉnh sửa nhanh bằng chat rồi bấm **Publish**. Hệ thống tạo link rút gọn + ảnh xem trước động (Open Graph) để đăng lên TikTok/Discord.
4. **Rẽ nhánh (Remix):** Người chơi khác phá đảo màn chơi, bấm **Remix** để đổi bối cảnh sang *"Tàu vũ trụ năm 2150"* giữ nguyên cơ chế phá án, tạo thành một nhánh mới trên đồ thị VerseLoom.

---

## 7. Chiến lược Kinh doanh & Go-To-Market (GTM)

### 7.1. Chiến lược Đánh chiếm Thị trường Ngách (Beachhead Markets)

Thay vì quảng cáo đại trà, tập trung đánh vào 3 cộng đồng có sẵn văn hóa sáng tạo và thích chia sẻ cực mạnh:

1. **Cộng đồng Fan Fiction / Anime / Manga:** Tự tạo ra các thế giới "What-if" (nếu nhân vật chính chọn con đường khác) để chơi cùng bạn bè.
2. **Cộng đồng Tabletop RPG (Dungeons & Dragons):** Dùng VerseLoom làm "Quản trò AI" (AI Dungeon Master) có bản đồ trực quan.
3. **Nhà sáng tạo nội dung (Streamers / YouTubers):** Tạo ra các thử thách sinh tồn hoặc giải đố độc bản cho khán giả (viewers) vào chơi trực tiếp trên sóng livestream.

### 7.2. Mô hình Doanh thu (Freemium + Creator Economy)

* **Free Tier:** Chơi không giới hạn tất cả các thế giới công khai; tặng hạn mức tạo 3 thế giới mới/tháng.
* **Creator Pro (\$12 – \$19/tháng):** Hạn mức tạo tài nguyên AI chất lượng cao, NPC sử dụng mô hình thông minh hơn, tùy chỉnh giọng nói riêng và tạo thế giới riêng tư (Private Rooms) cho nhóm bạn.
* **Marketplace & Tipping (Phí nền tảng 20–30%):** Người chơi mua vé mở khóa chương truyện đặc biệt, trang phục nhân vật hoặc donate cho tác giả. Doanh thu từ các bản Remix được tự động chia tỷ lệ (ví dụ: 70% người Remix, 10% tác giả gốc, 20% nền tảng).

### 7.3. Tiềm năng Thoái vốn & Sáp nhập (Strategic M&A Targets)

* **ByteDance (TikTok) / Meta:** Cần định dạng nội dung tương tác thế hệ mới để duy trì thời gian on-screen của Gen Z & Gen Alpha.
* **Roblox / Discord / Epic Games:** Cần công cụ tạo thế giới không cần code (Zero-code) để biến mọi người dùng thành nhà sáng tạo.
* **Netflix / Disney:** Mở rộng các thương hiệu phim ảnh (IP) thành thế giới tương tác cho người hâm mộ.

---

## 8. Lộ trình Triển khai (Implementation Roadmap)

### Giai đoạn 1: MVP — "Prompt-to-Playable 2D" (Tháng 1 – 2)

* **Mục tiêu:** Chứng minh trải nghiệm "nhập 3 câu $\rightarrow$ chơi được ngay trên web trong 30 giây".
* **Công việc:**
  * Xây dựng phiên bản `VerseDSL v0.1` hỗ trợ 1 thể loại duy nhất: **2D Top-down Mystery / RPG**.
  * Dựng Web Runtime bằng `PixiJS` + `Neuro-Symbolic Engine` cơ bản.
  * Tích hợp 1 pipeline sinh ảnh 2D (`Flux`) và 1 LLM tốc độ cao cho hội thoại NPC.
  * *Tiêu chí thành công:* 100 người dùng thử nghiệm đầu tiên có thời gian chơi trung bình $> 10$ phút và tỷ lệ chia sẻ link $> 15\%$.

### Giai đoạn 2: Vòng lặp Remix & Cộng đồng (Tháng 3 – 4)

* **Mục tiêu:** Kích hoạt tăng trưởng tự nhiên (Organic Viral Growth).
* **Công việc:**
  * Ra mắt tính năng **1-Click Remix** trên nền `Git-for-Worlds`.
  * Xây dựng bảng tin khám phá (Discovery Feed) dạng cuộn dọc giống TikTok nhưng mỗi thẻ là một thế giới có thể bấm vào chơi ngay.
  * Tích hợp `Kokoro TTS` để NPC có giọng nói sống động.

### Giai đoạn 3: Đa người chơi & Mở rộng Kinh tế Sáng tạo (Tháng 5 – 8)

* **Mục tiêu:** Đạt độ giữ chân cao (Retention) và dòng tiền định kỳ đầu tiên.
* **Công việc:**
  * Tích hợp `Colyseus` / `LiveKit` cho phép nhóm 2–8 người bạn cùng vào một thế giới và nói chuyện bằng giọng nói.
  * Mở gói **Creator Pro** và hệ thống chia sẻ doanh thu cho các tác giả hàng đầu.
  * Thử nghiệm mở rộng `VerseDSL v0.2` sang không gian 2.5D/3D nhẹ qua `Godot WebAssembly`.

---

## 9. Cấu trúc Thư mục Dự án Đề xuất (Monorepo)

```text
verseloom/
├── apps/
│   ├── web-client/          # Next.js + PixiJS/Phaser Runtime (Chạy trên trình duyệt)
│   └── api-gateway/         # Node.js/Go API quản lý user, feed, billing
├── packages/
│   ├── verse-dsl/           # [Core IP #1] Schema, Static Validator & Compiler
│   ├── neuro-symbolic/      # [Core IP #2] State Machine + LLM Structured Orchestrator
│   ├── remix-graph/         # [Core IP #3] Content-Addressable Storage & Attribution
│   └── npc-memory/          # Tích hợp KùzuDB / SQLite-vec & Generative Agents
├── services/
│   ├── asset-worker/        # Hàng đợi Python gọi Flux / Kokoro TTS / TripoSR
│   └── multiplayer-server/  # Colyseus / LiveKit đồng bộ phòng chơi thời gian thực
├── docs/
│   ├── dsl-spec.md          # Đặc tả chi tiết ngôn ngữ VerseDSL
│   └── unit-economics.md    # Bảng tính chi phí API & chiến lược caching
└── README.md
```