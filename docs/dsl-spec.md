# VerseDSL Specification (v0.1 & v0.2)

> **Package:** `packages/verse-dsl` (`@verseloom/verse-dsl`)  
> **Mục tiêu:** Đặc tả 100% luật chơi, bản đồ 2D/2.5D, thực thể NPC, nhiệm vụ và điều kiện thắng/thua dưới dạng schema nghiêm ngặt, thực thi **Zero-Eval** (không `eval()`, không `new Function()`), đảm bảo 100% thế giới sinh bởi AI đều chạy không lỗi trên Zero-Friction Runtime.

---

## 1. Cấu trúc Gốc (`VerseWorldDSL`)

```yaml
dslVersion: "0.1" # "0.1" = 2D Top-down PixiJS | "0.2" = mở rộng 2.5D/3D Godot WASM hook
world:
  id: "w_cyber_heist_01"
  title: "Neon Vault — Cyber Heist 01"
  style: "pixel_art_cyberpunk" # retro_dalat_1990 | pixel_art_cyberpunk | scifi_2150 | anime_fantasy | watercolor_noir | pixel_dungeon
  genre: "rpg"                 # mystery | rpg | survival | visual_novel
  timeLimitMinutes: 25
  spawn: { x: 2, y: 9 }
  isAccusationGame: false
  winCondition: "quest.completed('escape_city')"
  loseCondition: "player.hp <= 0 || world.time_remaining <= 0"
  map:
    width: 16
    height: 12
    tileSize: 48
    grid:
      - "################"
      - "#........#.....#"
      # '#' = wall, '.' = walkable floor, ',' = accent rug/zone, '+' = door frame, '~' = void
    doors:
      - id: "vault_01"
        name: "Cửa Hầm An Ninh Vault 01"
        position: { x: 9, y: 2 }
        locked: true
        requiredItem: "encrypted_drive"
  rules:
    - id: "rule_hacker_unlock_vault"
      trigger: "player.interact('npc_hacker')"
      condition: "player.inventory.has('encrypted_drive') && !door.unlocked('vault_01')"
      action: "unlock_door('vault_01') && update_quest('escape_city', 'active')"
      once: true
npcs:
  - id: "npc_hacker"
    name: "Zero-K (Kỹ Sư Mạng)"
    persona: "Kỹ sư mạng hoài nghi, chỉ tin người mang dữ liệu thật"
    memory_scope: "persistent_per_player" # persistent_per_player | shared_world | ephemeral
    position: { x: 6, y: 3 }
    alive: true
```

---

## 2. Safe AST Expression Grammar (Zero-Eval)

`packages/verse-dsl/src/expression.ts` phân tích cú pháp bằng Recursive-Descent Parser độc lập, chỉ cho phép các hàm trong allowlist:

### Triggers hợp lệ
- `player.interact('<npc_id | door_id | prop_id>')`
- `player.pickup('<item_id>')`
- `player.enter_door('<door_id>')`
- `player.inspect('<prop_id>')`
- `player.accuse('<npc_id>')`
- `player.talk('<npc_id>')`
- `quest.completed('<quest_id>')`
- `clock.expired()`

### Condition Predicates hợp lệ
- `player.inventory.has('<item_id>')`
- `clues.has('<clue_id>')` / `player.clues.has('<clue_id>')`
- `flags.has('<flag>')`
- `door.unlocked('<door_id>')`
- `npc.alive('<npc_id>')`
- `npc.trust('<npc_id>')` (trả về số nguyên `-100..100`)
- `quest.status('<quest_id>')` / `quest.completed('<quest_id>')`
- Giá trị trạng thái: `player.hp`, `clues.count`, `world.time_remaining`
- Toán tử: `&&`, `||`, `!`, `==`, `!=`, `>`, `>=`, `<`, `<=`, ngoặc `()`

### Action Allowlist (chỉ cho phép nối bằng `&&`)
`unlock_door`, `lock_door`, `update_quest`, `give_item`, `remove_item`, `add_clue`, `set_flag`, `clear_flag`, `adjust_trust`, `damage_player`, `heal_player`, `kill_npc`, `say`, `win_game`, `lose_game`.

---

## 3. Static Validator (`validateVerseDSL`)

Trước khi thế giới được commit vào Git-for-Worlds hay gửi xuống trình duyệt, `validateVerseDSL` kiểm tra 5 lớp:
1. **Zod Schema Validation**: Kiểu dữ liệu, giới hạn bản đồ `6x6` đến `64x64`, tối thiểu 1 NPC.
2. **Grid & Placement Soundness**: Kích thước `grid` khớp `width × height`; `spawn`, tất cả `npcs`, `items` đều nằm trên ô đi được.
3. **Zero-Eval AST Check**: Mọi `trigger`, `condition`, `action`, `winCondition`, `loseCondition` parse thành công và chỉ gọi hàm trong allowlist.
4. **Referential Integrity**: Mọi ID cửa, vật phẩm, manh mối, nhiệm vụ, NPC được tham chiếu trong `rules` và `doors` đều tồn tại thực sự.
5. **BFS Reachability Proof**: Chạy BFS từ `world.spawn` qua mọi ô đi được (và cửa có thể mở khóa) để đảm bảo **mọi NPC và vật phẩm đều tiếp cận được** — loại bỏ lỗi kẹt map (soft-lock) trước khi phát hành.
