import { z } from 'zod';

export const ArtStyleSchema = z.enum([
  'pixel_art_cyberpunk',
  'retro_dalat_1990',
  'scifi_2150',
  'anime_fantasy',
  'watercolor_noir',
  'pixel_dungeon',
]);
export type ArtStyle = z.infer<typeof ArtStyleSchema>;

export const WorldGenreSchema = z.enum([
  'mystery',
  'rpg',
  'survival',
  'visual_novel',
]);
export type WorldGenre = z.infer<typeof WorldGenreSchema>;

export const MemoryScopeSchema = z.enum([
  'persistent_per_player',
  'shared_world',
  'ephemeral',
]);
export type MemoryScope = z.infer<typeof MemoryScopeSchema>;

export const Vec2Schema = z.object({
  x: z.number().int().min(0),
  y: z.number().int().min(0),
});
export type Vec2 = z.infer<typeof Vec2Schema>;

export const DoorSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  position: Vec2Schema,
  locked: z.boolean().default(true),
  requiredItem: z.string().optional(),
  targetZone: z.string().optional(),
});
export type DoorDef = z.infer<typeof DoorSchema>;

export const PropSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: z.enum(['table', 'lamp', 'terminal', 'bookshelf', 'counter', 'altar', 'crate', 'portal', 'fireplace', 'cryopod']),
  position: Vec2Schema,
  solid: z.boolean().default(true),
  inspectText: z.string().optional(),
  clueId: z.string().optional(),
});
export type PropDef = z.infer<typeof PropSchema>;

export const ItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().min(1),
  position: Vec2Schema.optional(),
  icon: z.string().default('key'),
  isClue: z.boolean().default(false),
  clueText: z.string().optional(),
  hiddenUntilFlag: z.string().optional(),
});
export type ItemDef = z.infer<typeof ItemSchema>;

export const ClueSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  detail: z.string().min(1),
  suspectId: z.string().optional(),
});
export type ClueDef = z.infer<typeof ClueSchema>;

export const VoiceProfileSchema = z.object({
  voiceId: z.string().default('kokoro_vn_neutral'),
  pitch: z.number().min(0.5).max(2.0).default(1.0),
  rate: z.number().min(0.6).max(1.6).default(1.0),
  tone: z.string().default('mysterious'),
});
export type VoiceProfile = z.infer<typeof VoiceProfileSchema>;

export const NpcSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  role: z.string().min(1),
  persona: z.string().min(1),
  secret: z.string().min(1),
  alibi: z.string().default(''),
  isCulprit: z.boolean().default(false),
  memory_scope: MemoryScopeSchema.default('persistent_per_player'),
  position: Vec2Schema,
  hp: z.number().int().min(0).default(100),
  maxHp: z.number().int().min(1).default(100),
  alive: z.boolean().default(true),
  spriteKey: z.string().default('npc_default'),
  accentColor: z.string().default('#38bdf8'),
  startingTrust: z.number().int().min(-100).max(100).default(10),
  heldItemId: z.string().optional(),
  clueId: z.string().optional(),
  trustThresholdForClue: z.number().int().min(-100).max(100).default(25),
  voiceProfile: VoiceProfileSchema.prefault({}),
  greeting: z.string().default('...'),
  keywords: z.array(z.string()).default([]),
});
export type NpcDef = z.infer<typeof NpcSchema>;

export const QuestSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().min(1),
  status: z.enum(['locked', 'active', 'completed', 'failed']).default('active'),
  objectiveHint: z.string().optional(),
});
export type QuestDef = z.infer<typeof QuestSchema>;

export const RuleSchema = z.object({
  id: z.string().min(1),
  trigger: z.string().min(1),
  condition: z.string().optional(),
  action: z.string().min(1),
  once: z.boolean().default(false),
  description: z.string().optional(),
});
export type RuleDef = z.infer<typeof RuleSchema>;

export const MapSchema = z.object({
  width: z.number().int().min(6).max(64),
  height: z.number().int().min(6).max(64),
  tileSize: z.number().int().min(16).max(96).default(48),
  grid: z.array(z.string()).min(6),
  ambientColor: z.string().default('#141824'),
  floorColor: z.string().default('#1f2937'),
  wallColor: z.string().default('#0f172a'),
  accentColor: z.string().default('#f59e0b'),
  doors: z.array(DoorSchema).default([]),
  props: z.array(PropSchema).default([]),
});
export type MapDef = z.infer<typeof MapSchema>;

export const AssetManifestSchema = z.object({
  tilesetUrl: z.string().optional(),
  coverUrl: z.string().optional(),
  bgmMood: z.string().default('noir_rain'),
  spriteSheetStyle: ArtStyleSchema.optional(),
  model3dGlbUrl: z.string().optional(), // VerseDSL v0.2 2.5D/3D Godot WASM hook
});
export type AssetManifest = z.infer<typeof AssetManifestSchema>;

export const VerseWorldDSLSchema = z.object({
  dslVersion: z.enum(['0.1', '0.2']).default('0.1'),
  world: z.object({
    id: z.string().min(1),
    title: z.string().min(1),
    subtitle: z.string().default(''),
    description: z.string().min(1),
    style: ArtStyleSchema,
    genre: WorldGenreSchema.default('mystery'),
    seed: z.string().default('seed_01'),
    timeLimitMinutes: z.number().int().min(5).max(180).default(30),
    clockStartLabel: z.string().default('23:30'),
    spawn: Vec2Schema,
    map: MapSchema,
    rules: z.array(RuleSchema).default([]),
    winCondition: z.string().min(1),
    loseCondition: z.string().min(1),
    tags: z.array(z.string()).default([]),
    isAccusationGame: z.boolean().default(true),
    authorPrompt: z.string().default(''),
    renderMode: z.enum(['2d_topdown', '2.5d_iso', '3d_godot_wasm']).default('2d_topdown'),
  }),
  npcs: z.array(NpcSchema).min(1),
  items: z.array(ItemSchema).default([]),
  clues: z.array(ClueSchema).default([]),
  quests: z.array(QuestSchema).default([]),
  assetManifest: AssetManifestSchema.prefault({}),
});

export type VerseWorldDSL = z.infer<typeof VerseWorldDSLSchema>;
