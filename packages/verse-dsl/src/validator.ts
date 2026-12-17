import yaml from 'js-yaml';
import { VerseWorldDSL, VerseWorldDSLSchema } from './schema.js';
import { parseActionChain, parseExpression, parseTrigger } from './expression.js';

export interface ValidationIssue {
  code: string;
  severity: 'error' | 'warning';
  path: string;
  message: string;
}

export interface ValidationResult {
  valid: boolean;
  world?: VerseWorldDSL;
  issues: ValidationIssue[];
  stats: {
    walkableTiles: number;
    reachableTiles: number;
    ruleCount: number;
    npcCount: number;
    itemCount: number;
    clueCount: number;
  };
}

const ALLOWED_ACTIONS = new Set([
  'unlock_door',
  'lock_door',
  'update_quest',
  'give_item',
  'remove_item',
  'add_clue',
  'set_flag',
  'clear_flag',
  'adjust_trust',
  'damage_player',
  'heal_player',
  'kill_npc',
  'say',
  'win_game',
  'lose_game',
]);

const ALLOWED_TRIGGERS = new Set([
  'player.interact',
  'player.pickup',
  'player.enter_door',
  'player.inspect',
  'player.accuse',
  'player.talk',
  'quest.completed',
  'clock.expired',
]);

function isWalkableChar(ch: string): boolean {
  // '#' = wall, '~' = void/water, '.' = floor, ',' = rug/accent floor, '+' = door frame
  return ch !== '#' && ch !== '~';
}

export function validateVerseDSL(input: unknown): ValidationResult {
  const issues: ValidationIssue[] = [];
  const parsed = VerseWorldDSLSchema.safeParse(input);

  if (!parsed.success) {
    for (const err of parsed.error.issues) {
      issues.push({
        code: 'SCHEMA_ERROR',
        severity: 'error',
        path: err.path.join('.'),
        message: err.message,
      });
    }
    return {
      valid: false,
      issues,
      stats: { walkableTiles: 0, reachableTiles: 0, ruleCount: 0, npcCount: 0, itemCount: 0, clueCount: 0 },
    };
  }

  const dsl = parsed.data;
  const { map, spawn, rules } = dsl.world;

  // 1. Validate map grid dimensions
  if (map.grid.length !== map.height) {
    issues.push({
      code: 'MAP_HEIGHT_MISMATCH',
      severity: 'error',
      path: 'world.map.grid',
      message: `Grid has ${map.grid.length} rows, expected ${map.height}`,
    });
  }
  map.grid.forEach((row, y) => {
    if (row.length !== map.width) {
      issues.push({
        code: 'MAP_WIDTH_MISMATCH',
        severity: 'error',
        path: `world.map.grid[${y}]`,
        message: `Row ${y} has length ${row.length}, expected ${map.width}`,
      });
    }
  });

  const inBounds = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < map.width && y < map.height && y < map.grid.length && x < map.grid[y].length;

  const isTileWalkable = (x: number, y: number) =>
    inBounds(x, y) && isWalkableChar(map.grid[y][x]);

  // 2. Validate spawn
  if (!isTileWalkable(spawn.x, spawn.y)) {
    issues.push({
      code: 'INVALID_SPAWN',
      severity: 'error',
      path: 'world.spawn',
      message: `Spawn (${spawn.x}, ${spawn.y}) is out of bounds or blocked by wall`,
    });
  }

  // Build entity lookup sets
  const npcIds = new Set<string>();
  const itemIds = new Set<string>();
  const clueIds = new Set<string>();
  const doorIds = new Set<string>();
  const questIds = new Set<string>();
  const propIds = new Set<string>();

  for (const npc of dsl.npcs) {
    if (npcIds.has(npc.id)) {
      issues.push({ code: 'DUPLICATE_NPC_ID', severity: 'error', path: `npcs.${npc.id}`, message: `Duplicate NPC id '${npc.id}'` });
    }
    npcIds.add(npc.id);
    if (!isTileWalkable(npc.position.x, npc.position.y)) {
      issues.push({ code: 'NPC_BLOCKED', severity: 'error', path: `npcs.${npc.id}.position`, message: `NPC '${npc.id}' placed on blocked tile` });
    }
  }

  for (const item of dsl.items) {
    if (itemIds.has(item.id)) {
      issues.push({ code: 'DUPLICATE_ITEM_ID', severity: 'error', path: `items.${item.id}`, message: `Duplicate item id '${item.id}'` });
    }
    itemIds.add(item.id);
    if (item.position && !isTileWalkable(item.position.x, item.position.y)) {
      issues.push({ code: 'ITEM_BLOCKED', severity: 'error', path: `items.${item.id}.position`, message: `Item '${item.id}' placed on blocked tile` });
    }
  }

  for (const clue of dsl.clues) {
    if (clueIds.has(clue.id)) {
      issues.push({ code: 'DUPLICATE_CLUE_ID', severity: 'error', path: `clues.${clue.id}`, message: `Duplicate clue id '${clue.id}'` });
    }
    clueIds.add(clue.id);
    if (clue.suspectId && !npcIds.has(clue.suspectId)) {
      issues.push({ code: 'UNKNOWN_SUSPECT_REF', severity: 'warning', path: `clues.${clue.id}.suspectId`, message: `Clue references unknown suspect '${clue.suspectId}'` });
    }
  }

  for (const door of map.doors) {
    doorIds.add(door.id);
    if (!inBounds(door.position.x, door.position.y)) {
      issues.push({ code: 'DOOR_OUT_OF_BOUNDS', severity: 'error', path: `world.map.doors.${door.id}`, message: `Door '${door.id}' out of bounds` });
    }
    if (door.requiredItem && !itemIds.has(door.requiredItem)) {
      issues.push({ code: 'UNKNOWN_DOOR_KEY', severity: 'error', path: `world.map.doors.${door.id}.requiredItem`, message: `Door '${door.id}' requires unknown item '${door.requiredItem}'` });
    }
  }

  const solidPropCoords = new Set<string>();
  for (const prop of map.props) {
    propIds.add(prop.id);
    if (!inBounds(prop.position.x, prop.position.y)) {
      issues.push({ code: 'PROP_OUT_OF_BOUNDS', severity: 'error', path: `world.map.props.${prop.id}`, message: `Prop '${prop.id}' out of bounds` });
    }
    if (prop.solid) {
      solidPropCoords.add(`${prop.position.x},${prop.position.y}`);
    }
    if (prop.clueId && !clueIds.has(prop.clueId)) {
      issues.push({ code: 'UNKNOWN_PROP_CLUE', severity: 'error', path: `world.map.props.${prop.id}.clueId`, message: `Prop '${prop.id}' references unknown clue '${prop.clueId}'` });
    }
  }

  for (const q of dsl.quests) {
    questIds.add(q.id);
  }

  // 3. Validate rules (safe AST parsing + referential integrity)
  for (const rule of rules) {
    try {
      const trig = parseTrigger(rule.trigger);
      if (!ALLOWED_TRIGGERS.has(trig.event)) {
        issues.push({
          code: 'UNKNOWN_TRIGGER',
          severity: 'error',
          path: `world.rules.${rule.id}.trigger`,
          message: `Unknown trigger '${trig.event}'`,
        });
      }
      if (trig.event === 'player.interact' && trig.args[0]) {
        const target = String(trig.args[0]);
        if (!npcIds.has(target) && !doorIds.has(target) && !propIds.has(target)) {
          issues.push({
            code: 'UNKNOWN_TRIGGER_TARGET',
            severity: 'error',
            path: `world.rules.${rule.id}.trigger`,
            message: `Trigger target '${target}' does not exist in npcs, doors, or props`,
          });
        }
      }
    } catch (e) {
      issues.push({
        code: 'TRIGGER_PARSE_ERROR',
        severity: 'error',
        path: `world.rules.${rule.id}.trigger`,
        message: (e as Error).message,
      });
    }

    if (rule.condition) {
      try {
        parseExpression(rule.condition);
      } catch (e) {
        issues.push({
          code: 'CONDITION_PARSE_ERROR',
          severity: 'error',
          path: `world.rules.${rule.id}.condition`,
          message: (e as Error).message,
        });
      }
    }

    try {
      const calls = parseActionChain(rule.action);
      for (const call of calls) {
        if (!ALLOWED_ACTIONS.has(call.name)) {
          issues.push({
            code: 'UNKNOWN_ACTION',
            severity: 'error',
            path: `world.rules.${rule.id}.action`,
            message: `Action '${call.name}' is not in the safe VerseDSL allowlist`,
          });
          continue;
        }
        const arg0 = String(call.args[0] ?? '');
        if ((call.name === 'unlock_door' || call.name === 'lock_door') && !doorIds.has(arg0)) {
          issues.push({ code: 'UNKNOWN_DOOR_REF', severity: 'error', path: `world.rules.${rule.id}.action`, message: `Action references unknown door '${arg0}'` });
        }
        if (call.name === 'update_quest' && !questIds.has(arg0)) {
          issues.push({ code: 'UNKNOWN_QUEST_REF', severity: 'error', path: `world.rules.${rule.id}.action`, message: `Action references unknown quest '${arg0}'` });
        }
        if ((call.name === 'give_item' || call.name === 'remove_item') && !itemIds.has(arg0)) {
          issues.push({ code: 'UNKNOWN_ITEM_REF', severity: 'error', path: `world.rules.${rule.id}.action`, message: `Action references unknown item '${arg0}'` });
        }
        if (call.name === 'add_clue' && !clueIds.has(arg0)) {
          issues.push({ code: 'UNKNOWN_CLUE_REF', severity: 'error', path: `world.rules.${rule.id}.action`, message: `Action references unknown clue '${arg0}'` });
        }
        if ((call.name === 'adjust_trust' || call.name === 'kill_npc') && !npcIds.has(arg0)) {
          issues.push({ code: 'UNKNOWN_NPC_REF', severity: 'error', path: `world.rules.${rule.id}.action`, message: `Action references unknown npc '${arg0}'` });
        }
      }
    } catch (e) {
      issues.push({
        code: 'ACTION_PARSE_ERROR',
        severity: 'error',
        path: `world.rules.${rule.id}.action`,
        message: (e as Error).message,
      });
    }
  }

  // 4. Validate win/lose conditions parse cleanly
  try {
    parseExpression(dsl.world.winCondition);
  } catch (e) {
    issues.push({ code: 'WIN_CONDITION_ERROR', severity: 'error', path: 'world.winCondition', message: (e as Error).message });
  }
  try {
    parseExpression(dsl.world.loseCondition);
  } catch (e) {
    issues.push({ code: 'LOSE_CONDITION_ERROR', severity: 'error', path: 'world.loseCondition', message: (e as Error).message });
  }

  // 5. BFS Reachability check (treats doors as passable once unlocked so we check topological connectivity)
  let walkableTiles = 0;
  for (let y = 0; y < map.grid.length; y++) {
    for (let x = 0; x < map.grid[y].length; x++) {
      if (isWalkableChar(map.grid[y][x])) walkableTiles++;
    }
  }

  const visited = new Set<string>();
  const doorCoordSet = new Set(map.doors.map((d) => `${d.position.x},${d.position.y}`));

  if (isTileWalkable(spawn.x, spawn.y)) {
    const queue: [number, number][] = [[spawn.x, spawn.y]];
    visited.add(`${spawn.x},${spawn.y}`);
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    while (queue.length > 0) {
      const [cx, cy] = queue.shift()!;
      for (const [dx, dy] of dirs) {
        const nx = cx + dx;
        const ny = cy + dy;
        const key = `${nx},${ny}`;
        if (visited.has(key) || !inBounds(nx, ny)) continue;
        const passable = (isWalkableChar(map.grid[ny][nx]) || doorCoordSet.has(key)) && !solidPropCoords.has(key);
        if (passable) {
          visited.add(key);
          queue.push([nx, ny]);
        }
      }
    }
  }

  const isAdjacentOrReachable = (x: number, y: number) => {
    if (visited.has(`${x},${y}`)) return true;
    return (
      visited.has(`${x + 1},${y}`) ||
      visited.has(`${x - 1},${y}`) ||
      visited.has(`${x},${y + 1}`) ||
      visited.has(`${x},${y - 1}`)
    );
  };

  for (const npc of dsl.npcs) {
    if (!isAdjacentOrReachable(npc.position.x, npc.position.y)) {
      issues.push({
        code: 'UNREACHABLE_NPC',
        severity: 'error',
        path: `npcs.${npc.id}`,
        message: `NPC '${npc.id}' at (${npc.position.x}, ${npc.position.y}) is unreachable from spawn`,
      });
    }
  }

  for (const item of dsl.items) {
    if (item.position && !isAdjacentOrReachable(item.position.x, item.position.y)) {
      issues.push({
        code: 'UNREACHABLE_ITEM',
        severity: 'error',
        path: `items.${item.id}`,
        message: `Item '${item.id}' at (${item.position.x}, ${item.position.y}) is unreachable from spawn`,
      });
    }
  }

  const hasErrors = issues.some((i) => i.severity === 'error');
  return {
    valid: !hasErrors,
    world: hasErrors ? undefined : dsl,
    issues,
    stats: {
      walkableTiles,
      reachableTiles: visited.size,
      ruleCount: rules.length,
      npcCount: dsl.npcs.length,
      itemCount: dsl.items.length,
      clueCount: dsl.clues.length,
    },
  };
}

export function serializeVerseDSLToYaml(world: VerseWorldDSL): string {
  return yaml.dump(world, { noRefs: true, lineWidth: 110 });
}

export function parseVerseDSLFromYaml(yamlStr: string): ValidationResult {
  try {
    const parsed = yaml.load(yamlStr);
    return validateVerseDSL(parsed);
  } catch (e) {
    return {
      valid: false,
      issues: [
        {
          code: 'YAML_SYNTAX_ERROR',
          severity: 'error',
          path: '',
          message: (e as Error).message,
        },
      ],
      stats: { walkableTiles: 0, reachableTiles: 0, ruleCount: 0, npcCount: 0, itemCount: 0, clueCount: 0 },
    };
  }
}
