import crypto from 'node:crypto';
import { ArtStyle, VerseWorldDSL, WorldGenre } from './schema.js';
import { validateVerseDSL, ValidationResult } from './validator.js';
import {
  CYBER_HEIST_01_PRESET,
  DALAT_CAFE_1990_PRESET,
  STARSHIP_2150_REMIX_PRESET,
} from './presets.js';

export interface CompileOptions {
  prompt: string;
  style?: ArtStyle;
  genre?: WorldGenre;
  authorId?: string;
  llmComplete?: (systemPrompt: string, userPrompt: string) => Promise<string>;
}

export interface CompileResult {
  world: VerseWorldDSL;
  validation: ValidationResult;
  compilerMode: 'llm_verified' | 'deterministic_template' | 'deterministic_procedural';
  compileTimeMs: number;
}

const STYLE_PALETTES: Record<
  ArtStyle,
  { ambient: string; floor: string; wall: string; accent: string; bgm: string }
> = {
  retro_dalat_1990: {
    ambient: '#13111c',
    floor: '#2d231c',
    wall: '#1a120d',
    accent: '#e6a15c',
    bgm: 'dalat_rain_vinyl_1990',
  },
  pixel_art_cyberpunk: {
    ambient: '#090b16',
    floor: '#131a2e',
    wall: '#090e1a',
    accent: '#22d3ee',
    bgm: 'synthwave_cyber_heist',
  },
  scifi_2150: {
    ambient: '#060c18',
    floor: '#111c2e',
    wall: '#070d18',
    accent: '#38bdf8',
    bgm: 'deep_space_ambient_2150',
  },
  anime_fantasy: {
    ambient: '#141026',
    floor: '#241e38',
    wall: '#120e21',
    accent: '#c084fc',
    bgm: 'orchestral_fantasy_tavern',
  },
  watercolor_noir: {
    ambient: '#12151a',
    floor: '#252930',
    wall: '#0e1116',
    accent: '#fb7185',
    bgm: 'rainy_jazz_noir',
  },
  pixel_dungeon: {
    ambient: '#120d0d',
    floor: '#29211e',
    wall: '#171210',
    accent: '#f97316',
    bgm: 'dungeon_torch_ambient',
  },
};

function slugifyId(prompt: string): string {
  const hash = crypto.createHash('sha256').update(prompt + Date.now().toString()).digest('hex').slice(0, 8);
  const clean = prompt
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 22);
  return `w_${clean || 'world'}_${hash}`;
}

export function detectStyleFromPrompt(prompt: string, explicit?: ArtStyle): ArtStyle {
  if (explicit) return explicit;
  const p = prompt.toLowerCase();
  if (/(đà lạt|dalat|1990|cà phê|hoài cổ|retro|phố cổ)/.test(p)) return 'retro_dalat_1990';
  if (/(cyberpunk|neon|hacker|vault|2099|mạng|matrix)/.test(p)) return 'pixel_art_cyberpunk';
  if (/(vũ trụ|space|starship|2150|phi hành|mars|hành tinh|sci-fi|android)/.test(p)) return 'scifi_2150';
  if (/(anime|phép thuật|ma thuật|isekai|guild|học viện|fantasy|kiếm)/.test(p)) return 'anime_fantasy';
  if (/(hầm ngục|dungeon|rồng|dragon|quái vật|hang động|sinh tồn)/.test(p)) return 'pixel_dungeon';
  return 'watercolor_noir';
}

export function detectGenreFromPrompt(prompt: string, explicit?: WorldGenre): WorldGenre {
  if (explicit) return explicit;
  const p = prompt.toLowerCase();
  if (/(ma ám|hồn ma|phá án|thám tử|ai là|hung thủ|bí ẩn|mystery|murder|ghost|suspect|android)/.test(p)) {
    return 'mystery';
  }
  if (/(sinh tồn|survival|zombie|oxy|thoát hiểm|escape)/.test(p)) return 'survival';
  if (/(hội thoại|tình cảm|visual novel|hẹn hò|nhật ký)/.test(p)) return 'visual_novel';
  return 'rpg';
}

function cloneWorld<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T;
}

function buildProceduralWorld(prompt: string, style: ArtStyle, genre: WorldGenre): VerseWorldDSL {
  const palette = STYLE_PALETTES[style];
  const id = slugifyId(prompt);
  const shortTitle =
    prompt.length > 54 ? `${prompt.slice(0, 51).trim()}...` : prompt.trim();
  const isMystery = genre === 'mystery' || /(tìm ra|bí ẩn|ma|hung thủ|gián điệp|kẻ phản bội)/.test(prompt.toLowerCase());

  const world: VerseWorldDSL = {
    dslVersion: '0.1',
    world: {
      id,
      title: shortTitle || 'Thế Giới Tương Tác Mới',
      subtitle: isMystery
        ? 'Điều tra manh mối, thẩm vấn NPC và tìm ra sự thật'
        : 'Khám phá bản đồ, thu thập vật phẩm và hoàn thành nhiệm vụ',
      description: `Thế giới tương tác được biên dịch trực tiếp từ ý tưởng: "${prompt}". Mọi luật chơi, va chạm và trạng thái nhân vật đều chạy xác định 100% trên VerseDSL.`,
      style,
      genre,
      seed: id,
      timeLimitMinutes: 30,
      clockStartLabel: '23:30',
      spawn: { x: 8, y: 9 },
      isAccusationGame: isMystery,
      renderMode: '2d_topdown',
      authorPrompt: prompt,
      tags: [genre, style.replace(/_/g, '-'), 'prompt-generated', 'playable-2d'],
      winCondition: isMystery ? "flags.has('culprit_exposed')" : "quest.completed('q_main')",
      loseCondition: isMystery
        ? "flags.has('wrong_accusation') || world.time_remaining <= 0"
        : 'player.hp <= 0 || world.time_remaining <= 0',
      map: {
        width: 16,
        height: 12,
        tileSize: 48,
        ambientColor: palette.ambient,
        floorColor: palette.floor,
        wallColor: palette.wall,
        accentColor: palette.accent,
        grid: [
          '################',
          '#....#.........#',
          '#....+..,,,,,..#',
          '#....#..,,,,,..#',
          '###.##..,,,,,..#',
          '#..............#',
          '#..,,,....,,,..#',
          '#..,,,....,,,..#',
          '#..............#',
          '#......,,......#',
          '#..............#',
          '################',
        ],
        doors: [
          {
            id: 'door_secret',
            name: 'Cánh Cửa Mật',
            position: { x: 5, y: 2 },
            locked: true,
            requiredItem: 'access_key',
            targetZone: 'inner_sanctum',
          },
        ],
        props: [
          {
            id: 'prop_archive',
            name: 'Bàn Tư Liệu Cổ',
            kind: 'terminal',
            position: { x: 8, y: 1 },
            solid: true,
            inspectText: `Tài liệu liên quan trực tiếp đến bối cảnh "${shortTitle}" tiết lộ dấu vết của kẻ che giấu thân phận.`,
            clueId: 'clue_archive',
          },
          {
            id: 'prop_artifact_altar',
            name: 'Bệ Hiện Vật',
            kind: 'altar',
            position: { x: 13, y: 1 },
            solid: true,
            inspectText: 'Một dấu vết bất thường còn sót lại ngay cạnh khu vực trung tâm.',
            clueId: 'clue_anomaly',
          },
        ],
      },
      rules: [
        {
          id: 'rule_get_key',
          trigger: "player.interact('npc_keeper')",
          condition: "clues.has('clue_archive') && !player.inventory.has('access_key')",
          action:
            "give_item('access_key') && say('Người Gác Đền gật đầu: \"Bạn đã đọc tư liệu mật. Cầm chìa khóa này mở Cánh Cửa Mật đi!\"')",
          once: true,
        },
        {
          id: 'rule_open_secret_door',
          trigger: "player.interact('door_secret')",
          condition: "player.inventory.has('access_key') && !door.unlocked('door_secret')",
          action:
            "unlock_door('door_secret') && say('Cánh Cửa Mật mở ra, để lộ bằng chứng quyết định bên trong!')",
          once: true,
        },
        {
          id: 'rule_final_evidence',
          trigger: "player.pickup('core_relic')",
          action: isMystery
            ? "add_clue('clue_smoking_gun') && update_quest('q_main', 'completed') && say('Bạn đã tìm thấy bằng chứng chí mạng vạch trần kẻ ẩn mặt!')"
            : "add_clue('clue_smoking_gun') && update_quest('q_main', 'completed') && win_game('Bạn đã chinh phục bí mật của thế giới này!')",
          once: true,
        },
      ],
    },
    npcs: [
      {
        id: 'npc_keeper',
        name: 'Người Gác Lối',
        role: 'Người nắm giữ lịch sử khu vực',
        persona: `Am hiểu mọi góc khuất trong "${shortTitle}". Trầm tĩnh và chỉ tin người đã tự mình kiểm tra bàn tư liệu.`,
        secret: 'Giữ chìa khóa mở Cánh Cửa Mật ở góc tây bắc.',
        alibi: 'Luôn đứng gần sảnh trung tâm.',
        isCulprit: false,
        memory_scope: 'persistent_per_player',
        position: { x: 9, y: 2 },
        hp: 100,
        maxHp: 100,
        alive: true,
        spriteKey: 'npc_host',
        accentColor: palette.accent,
        startingTrust: 25,
        heldItemId: 'access_key',
        clueId: 'clue_keeper_note',
        trustThresholdForClue: 15,
        voiceProfile: { voiceId: 'kokoro_vn_female_warm', pitch: 1.0, rate: 0.96, tone: 'wise' },
        greeting: `Chào mừng tới "${shortTitle}". Hãy kiểm tra Bàn Tư Liệu trước rồi quay lại gặp tôi.`,
        keywords: ['tư liệu', 'chìa khóa', 'cửa mật', 'bí mật'],
      },
      {
        id: 'npc_shadow',
        name: 'Nhân Vật Áo Choàng (Nghi Phạm)',
        role: 'Kẻ ẩn mặt bí ẩn',
        persona: 'Nói chuyện lấp lửng, cố lái sự chú ý sang người khác, luôn né tránh câu hỏi về quá khứ.',
        secret: 'Chính là kẻ chủ mưu đứng sau hiện tượng kỳ lạ trong thế giới này.',
        alibi: 'Tự nhận chỉ tình cờ đi ngang qua nhưng chứng cứ tại hiện trường lại mâu thuẫn.',
        isCulprit: true,
        memory_scope: 'persistent_per_player',
        position: { x: 12, y: 3 },
        hp: 100,
        maxHp: 100,
        alive: true,
        spriteKey: 'npc_violinist',
        accentColor: '#f43f5e',
        startingTrust: 10,
        clueId: 'clue_contradiction',
        trustThresholdForClue: 25,
        voiceProfile: { voiceId: 'kokoro_vn_male_echo', pitch: 0.86, rate: 0.9, tone: 'evasive' },
        greeting: 'Đừng nhìn tôi bằng ánh mắt nghi ngờ như vậy. Mọi chuyện ở đây vốn đã an bài rồi.',
        keywords: ['bằng chứng', 'cửa mật', 'quá khứ', 'bí mật'],
      },
      {
        id: 'npc_scholar',
        name: 'Học Giả Minh',
        role: 'Chuyên gia phân tích dấu vết',
        persona: 'Cẩn trọng, dựa hoàn toàn vào dữ kiện đo đạc được.',
        secret: 'Phát hiện tín hiệu dị thường phát ra từ phía đông bắc.',
        alibi: 'Ghi chép nhật ký tại bàn phía tây nam.',
        isCulprit: false,
        memory_scope: 'persistent_per_player',
        position: { x: 4, y: 7 },
        hp: 100,
        maxHp: 100,
        alive: true,
        spriteKey: 'npc_doctor',
        accentColor: '#34d399',
        startingTrust: 20,
        clueId: 'clue_anomaly',
        trustThresholdForClue: 15,
        voiceProfile: { voiceId: 'kokoro_vn_male_calm', pitch: 1.0, rate: 1.02, tone: 'analytical' },
        greeting: 'Dữ liệu hiện trường không nói dối — hãy kiểm tra Bệ Hiện Vật góc đông bắc.',
        keywords: ['dấu vết', 'đông bắc', 'bệ hiện vật'],
      },
      {
        id: 'npc_scout',
        name: 'Trinh Sát Linh',
        role: 'Người quan sát hiện trường',
        persona: 'Nhanh nhạy, thẳng thắn, sẵn sàng chia sẻ điều mình thấy.',
        secret: 'Chứng kiến Nhân Vật Áo Choàng xuất hiện trước khi mọi người tới.',
        alibi: 'Canh giữ lối vào phía nam.',
        isCulprit: false,
        memory_scope: 'persistent_per_player',
        position: { x: 11, y: 7 },
        hp: 100,
        maxHp: 100,
        alive: true,
        spriteKey: 'npc_photographer',
        accentColor: '#60a5fa',
        startingTrust: 20,
        clueId: 'clue_witness',
        trustThresholdForClue: 15,
        voiceProfile: { voiceId: 'kokoro_vn_female_bright', pitch: 1.08, rate: 1.05, tone: 'alert' },
        greeting: 'Tôi để mắt tới mọi lối ra vào từ đầu buổi. Có kẻ đã vào đây không qua cửa chính!',
        keywords: ['cửa chính', 'áo choàng', 'nhân chứng'],
      },
    ],
    items: [
      {
        id: 'access_key',
        name: 'Chìa Khóa Cửa Mật',
        description: 'Mở Cánh Cửa Mật ở góc tây bắc bản đồ.',
        icon: 'key',
        isClue: false,
      },
      {
        id: 'core_relic',
        name: 'Bằng Chứng Cốt Lõi',
        description: 'Hiện vật quan trọng nằm sau Cánh Cửa Mật, phơi bày toàn bộ sự thật.',
        position: { x: 2, y: 2 },
        icon: 'relic',
        isClue: true,
        clueText: 'Bằng chứng chỉ thẳng vào Nhân Vật Áo Choàng.',
      },
    ],
    clues: [
      {
        id: 'clue_archive',
        title: 'Hồ sơ từ Bàn Tư Liệu',
        detail: 'Tư liệu cũ ghi lại dấu vết sự kiện khởi nguồn của thế giới này.',
        suspectId: 'npc_shadow',
      },
      {
        id: 'clue_anomaly',
        title: 'Dấu vết dị thường đông bắc',
        detail: 'Học Giả Minh xác nhận dị thường xuất phát gần vị trí Nhân Vật Áo Choàng.',
        suspectId: 'npc_shadow',
      },
      {
        id: 'clue_keeper_note',
        title: 'Lời cảnh báo của Người Gác Lối',
        detail: 'Chỉ kẻ từng tới đây trước đó mới biết cách đi xuyên qua bóng tối.',
        suspectId: 'npc_shadow',
      },
      {
        id: 'clue_witness',
        title: 'Lời khai của Trinh Sát Linh',
        detail: 'Nhân Vật Áo Choàng không hề đi qua cổng chính.',
        suspectId: 'npc_shadow',
      },
      {
        id: 'clue_contradiction',
        title: 'Lời khai mâu thuẫn',
        detail: 'Nhân Vật Áo Choàng lỡ miệng nhắc tới sự kiện không ai ngoài chủ mưu biết.',
        suspectId: 'npc_shadow',
      },
      {
        id: 'clue_smoking_gun',
        title: 'Bằng chứng chí mạng sau Cánh Cửa Mật',
        detail: 'Bằng Chứng Cốt Lõi xác nhận 100% Nhân Vật Áo Choàng là thủ phạm.',
        suspectId: 'npc_shadow',
      },
    ],
    quests: [
      {
        id: 'q_main',
        title: isMystery ? 'Phá giải bí ẩn & vạch mặt thủ phạm' : 'Mở Cánh Cửa Mật & thu hồi Bằng Chứng Cốt Lõi',
        description: 'Kiểm tra Bàn Tư Liệu, nhận chìa khóa từ Người Gác Lối và khám phá phòng mật.',
        status: 'active',
        objectiveHint: 'Kiểm tra Bàn Tư Liệu (8,1) rồi nói chuyện với Người Gác Lối.',
      },
    ],
    assetManifest: {
      bgmMood: palette.bgm,
      spriteSheetStyle: style,
    },
  };

  return world;
}

/**
 * Intent-to-DSL Compiler (Core IP #1)
 * Guarantees every output passes validateVerseDSL() with 0 errors.
 */
export async function compileIntentToDSL(options: CompileOptions): Promise<CompileResult> {
  const start = Date.now();
  const { prompt, llmComplete } = options;
  const style = detectStyleFromPrompt(prompt, options.style);
  const genre = detectGenreFromPrompt(prompt, options.genre);

  // Path A: Optional LLM compilation with static validator repair gate
  if (llmComplete) {
    try {
      const systemPrompt =
        'You are the VerseLoom Intent-to-DSL Compiler. Return ONLY valid JSON matching VerseWorldDSL schema (world, npcs, items, clues, quests, assetManifest). No markdown fences.';
      const raw = await llmComplete(
        systemPrompt,
        `Prompt: ${prompt}\nStyle: ${style}\nGenre: ${genre}\nReturn compact valid JSON.`
      );
      const cleaned = raw.trim().replace(/^```json\s*/i, '').replace(/```$/, '');
      const parsed = JSON.parse(cleaned);
      const validation = validateVerseDSL(parsed);
      if (validation.valid && validation.world) {
        return {
          world: validation.world,
          validation,
          compilerMode: 'llm_verified',
          compileTimeMs: Date.now() - start,
        };
      }
    } catch {
      // Fallback cleanly to deterministic validated compilation
    }
  }

  // Path B: Canonical preset match for flagship prompts
  const lower = prompt.toLowerCase();
  let candidate: VerseWorldDSL;
  let mode: CompileResult['compilerMode'] = 'deterministic_procedural';

  if (/(đà lạt|dalat)/.test(lower) && /(cà phê|cafe|ma ám|hồn ma)/.test(lower)) {
    candidate = cloneWorld(DALAT_CAFE_1990_PRESET);
    candidate.world.id = slugifyId(prompt);
    candidate.world.authorPrompt = prompt;
    mode = 'deterministic_template';
  } else if (/(cyber|heist|vault_01|encrypted_drive|npc_hacker)/.test(lower)) {
    candidate = cloneWorld(CYBER_HEIST_01_PRESET);
    candidate.world.id = slugifyId(prompt);
    candidate.world.authorPrompt = prompt;
    mode = 'deterministic_template';
  } else if (/(tàu vũ trụ|starship|2150)/.test(lower)) {
    candidate = cloneWorld(STARSHIP_2150_REMIX_PRESET);
    candidate.world.id = slugifyId(prompt);
    candidate.world.authorPrompt = prompt;
    mode = 'deterministic_template';
  } else {
    candidate = buildProceduralWorld(prompt, style, genre);
  }

  const validation = validateVerseDSL(candidate);
  if (!validation.valid || !validation.world) {
    throw new Error(
      `Intent-to-DSL compiler produced invalid DSL: ${validation.issues.map((i) => i.message).join('; ')}`
    );
  }

  return {
    world: validation.world,
    validation,
    compilerMode: mode,
    compileTimeMs: Date.now() - start,
  };
}

export interface RemixOptions {
  baseWorld: VerseWorldDSL;
  remixPrompt: string;
  newTitle?: string;
  newStyle?: ArtStyle;
}

/**
 * 1-Click Remix compiler: preserves proven map topology & core mechanics
 * while transforming setting, palette, title, and narrative skin.
 */
export function compileRemixDSL(options: RemixOptions): CompileResult {
  const start = Date.now();
  const { baseWorld, remixPrompt, newTitle, newStyle } = options;
  const lower = remixPrompt.toLowerCase();

  // Special flagship remix: Dalat 1990 -> Starship 2150 keeping mystery mechanics
  if (/(tàu vũ trụ|starship|2150|không gian|space)/.test(lower) && baseWorld.world.isAccusationGame) {
    const remixed = cloneWorld(STARSHIP_2150_REMIX_PRESET);
    remixed.world.id = slugifyId(`remix_${remixPrompt}`);
    remixed.world.title = newTitle?.trim() || remixed.world.title;
    remixed.world.authorPrompt = remixPrompt;
    remixed.world.subtitle = `Remix từ "${baseWorld.world.title}" • ${remixPrompt}`;
    const validation = validateVerseDSL(remixed);
    return {
      world: validation.world!,
      validation,
      compilerMode: 'deterministic_template',
      compileTimeMs: Date.now() - start,
    };
  }

  const targetStyle = detectStyleFromPrompt(remixPrompt, newStyle);
  const palette = STYLE_PALETTES[targetStyle];
  const remixed = cloneWorld(baseWorld);
  remixed.world.id = slugifyId(`remix_${baseWorld.world.id}_${remixPrompt}`);
  remixed.world.title =
    newTitle?.trim() || `${baseWorld.world.title} — Remix (${remixPrompt.slice(0, 32)})`;
  remixed.world.subtitle = `Remix từ "${baseWorld.world.title}" • ${remixPrompt}`;
  remixed.world.description = `${baseWorld.world.description}\n\n[Biến thể Remix]: ${remixPrompt}`;
  remixed.world.style = targetStyle;
  remixed.world.authorPrompt = remixPrompt;
  remixed.world.tags = Array.from(new Set([...baseWorld.world.tags, 'remix', targetStyle.replace(/_/g, '-')]));
  remixed.world.map.ambientColor = palette.ambient;
  remixed.world.map.floorColor = palette.floor;
  remixed.world.map.wallColor = palette.wall;
  remixed.world.map.accentColor = palette.accent;
  remixed.assetManifest = {
    ...baseWorld.assetManifest,
    bgmMood: palette.bgm,
    spriteSheetStyle: targetStyle,
  };

  // Lightly adapt NPC greetings & personas to reflect the remix twist while preserving IDs and rule soundness
  remixed.npcs = remixed.npcs.map((npc) => ({
    ...npc,
    persona: `${npc.persona} (Biến thể bối cảnh: ${remixPrompt})`,
    greeting: `${npc.greeting} [${remixPrompt.slice(0, 48)}]`,
  }));

  const validation = validateVerseDSL(remixed);
  if (!validation.valid || !validation.world) {
    throw new Error(`Remix failed static validation: ${validation.issues.map((i) => i.message).join('; ')}`);
  }

  return {
    world: validation.world,
    validation,
    compilerMode: 'deterministic_procedural',
    compileTimeMs: Date.now() - start,
  };
}
