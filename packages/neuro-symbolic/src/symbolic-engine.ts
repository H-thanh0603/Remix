import {
  ConditionEvalContext,
  evaluateCondition,
  parseActionChain,
  parseTrigger,
  Vec2,
  VerseWorldDSL,
} from '@verseloom/verse-dsl';

export type GameStatus = 'playing' | 'won' | 'lost';

export interface NpcRuntimeState {
  id: string;
  name: string;
  role: string;
  position: Vec2;
  hp: number;
  maxHp: number;
  alive: boolean;
  trust: number;
  clueShared: boolean;
  itemGiven: boolean;
  lastSpokenTurn: number;
}

export interface WorldEventLog {
  turn: number;
  timestamp: number;
  kind: 'system' | 'rule' | 'dialogue' | 'mutation' | 'rejected_proposal';
  message: string;
  details?: Record<string, unknown>;
}

export interface WorldSnapshot {
  sessionId: string;
  worldId: string;
  playerId: string;
  turn: number;
  status: GameStatus;
  statusMessage?: string;
  timeRemaining: number;
  player: {
    position: Vec2;
    hp: number;
    maxHp: number;
    inventory: string[];
    clues: string[];
  };
  npcs: Record<string, NpcRuntimeState>;
  doors: Record<string, { id: string; name: string; locked: boolean; position: Vec2 }>;
  worldItems: Record<string, { id: string; name: string; position: Vec2; pickedUp: boolean }>;
  quests: Record<string, { id: string; title: string; description: string; status: string }>;
  flags: string[];
  firedRules: string[];
  relationships: Array<{ from: string; to: string; weight: number; label: string }>;
  eventLog: WorldEventLog[];
}

export type ProposedMutation =
  | { type: 'adjust_trust'; npcId: string; delta: number }
  | { type: 'reveal_clue'; npcId: string; clueId: string }
  | { type: 'give_item'; npcId: string; itemId: string }
  | { type: 'unlock_door'; npcId: string; doorId: string }
  | { type: 'update_quest'; questId: string; status: 'locked' | 'active' | 'completed' | 'failed' }
  | { type: 'set_flag'; flag: string }
  | { type: 'kill_npc'; npcId: string }
  | { type: 'revive_npc'; npcId: string } // Always rejected by invariant!
  | { type: 'damage_player'; amount: number };

export interface ProposalAudit {
  proposal: ProposedMutation;
  approved: boolean;
  reason: string;
}

export interface ActionExecutionResult {
  ok: boolean;
  messages: string[];
  triggeredRules: string[];
  snapshot: WorldSnapshot;
}

/**
 * Symbolic / Deterministic World Engine (Single Source of Truth)
 * Enforces physics/tile collisions, inventory, HP, alive/dead invariants,
 * VerseDSL rules, and strictly gates every Neural proposal.
 */
export class SymbolicWorldEngine {
  private state: WorldSnapshot;
  private readonly firedOnce = new Set<string>();
  private readonly flags = new Set<string>();

  constructor(
    public readonly dsl: VerseWorldDSL,
    sessionId: string,
    playerId = 'player_local'
  ) {
    const npcs: Record<string, NpcRuntimeState> = {};
    for (const n of dsl.npcs) {
      npcs[n.id] = {
        id: n.id,
        name: n.name,
        role: n.role,
        position: { ...n.position },
        hp: n.hp,
        maxHp: n.maxHp,
        alive: n.alive,
        trust: n.startingTrust,
        clueShared: false,
        itemGiven: false,
        lastSpokenTurn: 0,
      };
    }

    const doors: WorldSnapshot['doors'] = {};
    for (const d of dsl.world.map.doors) {
      doors[d.id] = { id: d.id, name: d.name, locked: d.locked, position: { ...d.position } };
    }

    const worldItems: WorldSnapshot['worldItems'] = {};
    for (const item of dsl.items) {
      if (item.position) {
        worldItems[item.id] = {
          id: item.id,
          name: item.name,
          position: { ...item.position },
          pickedUp: false,
        };
      }
    }

    const quests: WorldSnapshot['quests'] = {};
    for (const q of dsl.quests) {
      quests[q.id] = { id: q.id, title: q.title, description: q.description, status: q.status };
    }

    const relationships = dsl.npcs.map((n) => ({
      from: playerId,
      to: n.id,
      weight: n.startingTrust,
      label: n.startingTrust >= 20 ? 'friendly' : n.startingTrust <= -10 ? 'hostile' : 'neutral',
    }));

    this.state = {
      sessionId,
      worldId: dsl.world.id,
      playerId,
      turn: 0,
      status: 'playing',
      timeRemaining: dsl.world.timeLimitMinutes,
      player: {
        position: { ...dsl.world.spawn },
        hp: 100,
        maxHp: 100,
        inventory: [],
        clues: [],
      },
      npcs,
      doors,
      worldItems,
      quests,
      flags: [],
      firedRules: [],
      relationships,
      eventLog: [
        {
          turn: 0,
          timestamp: Date.now(),
          kind: 'system',
          message: `Khởi tạo thế giới "${dsl.world.title}" (${dsl.world.style}).`,
        },
      ],
    };
  }

  getSnapshot(): WorldSnapshot {
    this.state.flags = Array.from(this.flags);
    this.state.firedRules = Array.from(this.firedOnce);
    return JSON.parse(JSON.stringify(this.state)) as WorldSnapshot;
  }

  /**
   * Rehydrates a SymbolicWorldEngine from a SQLite-persisted WorldSnapshot.
   */
  static restore(dsl: VerseWorldDSL, snapshot: WorldSnapshot): SymbolicWorldEngine {
    const engine = new SymbolicWorldEngine(dsl, snapshot.sessionId, snapshot.playerId);
    engine.state = JSON.parse(JSON.stringify(snapshot)) as WorldSnapshot;
    engine.flags.clear();
    for (const f of snapshot.flags ?? []) engine.flags.add(f);
    engine.firedOnce.clear();
    for (const r of snapshot.firedRules ?? []) engine.firedOnce.add(r);
    return engine;
  }

  /**
   * Compact symbolic state fingerprint used as part of Semantic Cache key.
   */
  getStateFingerprint(npcId?: string): string {
    const inv = [...this.state.player.inventory].sort().join(',');
    const clues = [...this.state.player.clues].sort().join(',');
    const doors = Object.values(this.state.doors)
      .map((d) => `${d.id}:${d.locked ? 1 : 0}`)
      .sort()
      .join(',');
    const npcState = npcId && this.state.npcs[npcId]
      ? `|npc:${npcId}:a${this.state.npcs[npcId].alive ? 1 : 0}:t${Math.floor(this.state.npcs[npcId].trust / 10)}:c${this.state.npcs[npcId].clueShared ? 1 : 0}`
      : '';
    return `inv[${inv}]|cl[${clues}]|dr[${doors}]|st[${this.state.status}]${npcState}`;
  }

  private getEvalContext(): ConditionEvalContext {
    return {
      hasItem: (id) => this.state.player.inventory.includes(id),
      hasClue: (id) => this.state.player.clues.includes(id),
      hasFlag: (flag) => this.flags.has(flag),
      isDoorUnlocked: (doorId) => this.state.doors[doorId]?.locked === false,
      isNpcAlive: (npcId) => this.state.npcs[npcId]?.alive === true,
      getNpcTrust: (npcId) => this.state.npcs[npcId]?.trust ?? 0,
      getQuestStatus: (questId) => this.state.quests[questId]?.status ?? 'locked',
      getPlayerHp: () => this.state.player.hp,
      getClueCount: () => this.state.player.clues.length,
      getTimeRemaining: () => this.state.timeRemaining,
    };
  }

  private log(kind: WorldEventLog['kind'], message: string, details?: Record<string, unknown>): void {
    this.state.eventLog.push({
      turn: this.state.turn,
      timestamp: Date.now(),
      kind,
      message,
      details,
    });
    if (this.state.eventLog.length > 100) {
      this.state.eventLog.shift();
    }
  }

  private updateRelationship(npcId: string): void {
    const npc = this.state.npcs[npcId];
    if (!npc) return;
    const edge = this.state.relationships.find((r) => r.to === npcId);
    const label = npc.trust >= 25 ? 'trusting' : npc.trust <= -10 ? 'suspicious' : 'neutral';
    if (edge) {
      edge.weight = npc.trust;
      edge.label = label;
    } else {
      this.state.relationships.push({ from: this.state.playerId, to: npcId, weight: npc.trust, label });
    }
  }

  private evaluateWinLose(): void {
    if (this.state.status !== 'playing') return;
    const ctx = this.getEvalContext();
    if (evaluateCondition(this.dsl.world.winCondition, ctx)) {
      this.state.status = 'won';
      this.state.statusMessage = this.state.statusMessage || 'Chiến thắng! Bạn đã phá giải thành công thế giới này.';
    } else if (evaluateCondition(this.dsl.world.loseCondition, ctx)) {
      this.state.status = 'lost';
      this.state.statusMessage = this.state.statusMessage || 'Thất bại! Thời gian đã hết hoặc bạn đã đưa ra phán đoán sai.';
    }
  }

  private runMatchingRules(eventName: string, targetId?: string): { messages: string[]; triggered: string[] } {
    const messages: string[] = [];
    const triggered: string[] = [];
    const ctx = this.getEvalContext();

    for (const rule of this.dsl.world.rules) {
      if (rule.once && this.firedOnce.has(rule.id)) continue;
      const parsedTrig = parseTrigger(rule.trigger);
      if (parsedTrig.event !== eventName) continue;
      if (parsedTrig.args.length > 0 && targetId !== undefined && String(parsedTrig.args[0]) !== targetId) {
        continue;
      }
      if (rule.condition && !evaluateCondition(rule.condition, ctx)) continue;

      const actions = parseActionChain(rule.action);
      for (const act of actions) {
        const arg0 = String(act.args[0] ?? '');
        const arg1 = act.args[1];
        switch (act.name) {
          case 'unlock_door':
            if (this.state.doors[arg0]) {
              this.state.doors[arg0].locked = false;
              this.log('rule', `Mở khóa cửa ${this.state.doors[arg0].name} (${arg0}).`);
            }
            break;
          case 'lock_door':
            if (this.state.doors[arg0]) this.state.doors[arg0].locked = true;
            break;
          case 'update_quest':
            if (this.state.quests[arg0]) {
              this.state.quests[arg0].status = String(arg1 ?? 'active');
              this.log('rule', `Nhiệm vụ "${this.state.quests[arg0].title}" -> ${this.state.quests[arg0].status}`);
            }
            break;
          case 'give_item':
            if (!this.state.player.inventory.includes(arg0)) {
              this.state.player.inventory.push(arg0);
              const def = this.dsl.items.find((i) => i.id === arg0);
              this.log('rule', `Nhận vật phẩm: ${def?.name ?? arg0}`);
            }
            break;
          case 'remove_item':
            this.state.player.inventory = this.state.player.inventory.filter((i) => i !== arg0);
            break;
          case 'add_clue':
            if (!this.state.player.clues.includes(arg0)) {
              this.state.player.clues.push(arg0);
              const cdef = this.dsl.clues.find((c) => c.id === arg0);
              this.log('rule', `Ghi nhận manh mối: ${cdef?.title ?? arg0}`);
            }
            break;
          case 'set_flag':
            this.flags.add(arg0);
            break;
          case 'clear_flag':
            this.flags.delete(arg0);
            break;
          case 'adjust_trust':
            if (this.state.npcs[arg0]) {
              this.state.npcs[arg0].trust = Math.max(-100, Math.min(100, this.state.npcs[arg0].trust + Number(arg1 ?? 0)));
              this.updateRelationship(arg0);
            }
            break;
          case 'damage_player':
            this.state.player.hp = Math.max(0, this.state.player.hp - Number(act.args[0] ?? 10));
            break;
          case 'heal_player':
            this.state.player.hp = Math.min(this.state.player.maxHp, this.state.player.hp + Number(act.args[0] ?? 10));
            break;
          case 'kill_npc':
            if (this.state.npcs[arg0]) {
              this.state.npcs[arg0].alive = false;
              this.state.npcs[arg0].hp = 0;
              this.log('mutation', `NPC ${this.state.npcs[arg0].name} đã tử vong (trạng thái khóa cứng).`);
            }
            break;
          case 'say':
            messages.push(arg0);
            this.log('rule', arg0);
            break;
          case 'win_game':
            this.state.status = 'won';
            this.state.statusMessage = arg0 || 'Bạn đã chiến thắng!';
            messages.push(this.state.statusMessage);
            break;
          case 'lose_game':
            this.state.status = 'lost';
            this.state.statusMessage = arg0 || 'Bạn đã thất bại!';
            messages.push(this.state.statusMessage);
            break;
        }
      }

      if (rule.once) this.firedOnce.add(rule.id);
      triggered.push(rule.id);
    }

    this.evaluateWinLose();
    return { messages, triggered };
  }

  isTileBlocked(x: number, y: number): boolean {
    const map = this.dsl.world.map;
    if (x < 0 || y < 0 || x >= map.width || y >= map.height) return true;
    const ch = map.grid[y][x];
    if (ch === '#' || ch === '~') return true;
    for (const door of Object.values(this.state.doors)) {
      if (door.position.x === x && door.position.y === y && door.locked) {
        return true;
      }
    }
    for (const prop of map.props) {
      if (prop.solid && prop.position.x === x && prop.position.y === y) return true;
    }
    for (const npc of Object.values(this.state.npcs)) {
      if (npc.alive && npc.position.x === x && npc.position.y === y) return true;
    }
    return false;
  }

  /**
   * 100% Local deterministic movement ($0 LLM cost)
   */
  movePlayer(dx: number, dy: number): ActionExecutionResult {
    if (this.state.status !== 'playing') {
      return { ok: false, messages: ['Trò chơi đã kết thúc.'], triggeredRules: [], snapshot: this.getSnapshot() };
    }
    const nx = this.state.player.position.x + Math.sign(dx);
    const ny = this.state.player.position.y + Math.sign(dy);

    // Check if bumping into a locked door — try triggering door interaction automatically
    const bumpedDoor = Object.values(this.state.doors).find(
      (d) => d.position.x === nx && d.position.y === ny && d.locked
    );
    if (bumpedDoor) {
      return this.interactTarget(bumpedDoor.id);
    }

    if (this.isTileBlocked(nx, ny)) {
      return { ok: false, messages: [], triggeredRules: [], snapshot: this.getSnapshot() };
    }

    this.state.player.position = { x: nx, y: ny };
    const messages: string[] = [];
    const triggeredRules: string[] = [];

    // Auto-pickup items on tile
    for (const item of Object.values(this.state.worldItems)) {
      if (!item.pickedUp && item.position.x === nx && item.position.y === ny) {
        item.pickedUp = true;
        if (!this.state.player.inventory.includes(item.id)) {
          this.state.player.inventory.push(item.id);
        }
        const def = this.dsl.items.find((i) => i.id === item.id);
        messages.push(`Nhặt được: ${item.name}${def?.clueText ? ` — ${def.clueText}` : ''}`);
        this.log('mutation', `Người chơi nhặt vật phẩm ${item.name}`);
        const res = this.runMatchingRules('player.pickup', item.id);
        messages.push(...res.messages);
        triggeredRules.push(...res.triggered);
      }
    }

    // Check non-solid portal/props on tile
    const standingProp = this.dsl.world.map.props.find(
      (p) => !p.solid && p.position.x === nx && p.position.y === ny
    );
    if (standingProp) {
      const res = this.runMatchingRules('player.interact', standingProp.id);
      messages.push(...res.messages);
      triggeredRules.push(...res.triggered);
    }

    this.evaluateWinLose();
    return { ok: true, messages, triggeredRules, snapshot: this.getSnapshot() };
  }

  /**
   * Interact with NPC, Door, or Prop by ID
   */
  interactTarget(targetId: string): ActionExecutionResult {
    if (this.state.status !== 'playing') {
      return { ok: false, messages: ['Trò chơi đã kết thúc.'], triggeredRules: [], snapshot: this.getSnapshot() };
    }
    this.state.turn += 1;
    const messages: string[] = [];
    const triggeredRules: string[] = [];

    // 1. Check Prop inspection
    const prop = this.dsl.world.map.props.find((p) => p.id === targetId);
    if (prop) {
      if (prop.inspectText) {
        messages.push(`[${prop.name}] ${prop.inspectText}`);
        this.log('system', `Kiểm tra ${prop.name}`);
      }
      if (prop.clueId && !this.state.player.clues.includes(prop.clueId)) {
        this.state.player.clues.push(prop.clueId);
        const clue = this.dsl.clues.find((c) => c.id === prop.clueId);
        if (clue) {
          messages.push(`Manh mối mới: "${clue.title}" — ${clue.detail}`);
          this.log('mutation', `Thu thập manh mối ${clue.title}`);
        }
      }
      const res = this.runMatchingRules('player.interact', targetId);
      messages.push(...res.messages);
      triggeredRules.push(...res.triggered);
      return { ok: true, messages, triggeredRules, snapshot: this.getSnapshot() };
    }

    // 2. Check Door
    const door = this.state.doors[targetId];
    if (door) {
      const res = this.runMatchingRules('player.interact', targetId);
      messages.push(...res.messages);
      triggeredRules.push(...res.triggered);
      if (door.locked) {
        const doorDef = this.dsl.world.map.doors.find((d) => d.id === targetId);
        if (doorDef?.requiredItem && this.state.player.inventory.includes(doorDef.requiredItem)) {
          door.locked = false;
          messages.push(`Đã mở khóa ${door.name}.`);
        } else {
          const reqDef = this.dsl.items.find((i) => i.id === doorDef?.requiredItem);
          messages.push(`${door.name} đang bị khóa.${reqDef ? ` Cần: ${reqDef.name}.` : ''}`);
        }
      }
      return { ok: true, messages, triggeredRules, snapshot: this.getSnapshot() };
    }

    // 3. Check NPC
    const npc = this.state.npcs[targetId];
    if (npc) {
      if (!npc.alive) {
        messages.push(`${npc.name} đã tử vong và không thể phản hồi.`);
        return { ok: false, messages, triggeredRules, snapshot: this.getSnapshot() };
      }
      const res = this.runMatchingRules('player.interact', targetId);
      messages.push(...res.messages);
      triggeredRules.push(...res.triggered);
      return { ok: true, messages, triggeredRules, snapshot: this.getSnapshot() };
    }

    return { ok: false, messages: [`Không tìm thấy mục tiêu '${targetId}'.`], triggeredRules, snapshot: this.getSnapshot() };
  }

  /**
   * Accuse an NPC in mystery games (deterministic verdict).
   */
  accuseNpc(npcId: string): ActionExecutionResult {
    if (this.state.status !== 'playing') {
      return { ok: false, messages: ['Trò chơi đã kết thúc.'], triggeredRules: [], snapshot: this.getSnapshot() };
    }
    const npcDef = this.dsl.npcs.find((n) => n.id === npcId);
    if (!npcDef) {
      return { ok: false, messages: [`Không tìm thấy NPC '${npcId}'.`], triggeredRules: [], snapshot: this.getSnapshot() };
    }

    this.state.turn += 1;
    if (npcDef.isCulprit) {
      this.flags.add('culprit_exposed');
      this.state.status = 'won';
      this.state.statusMessage = `CHÍNH XÁC! ${npcDef.name} chính là đối tượng ẩn mặt! Bí mật: ${npcDef.secret}`;
      if (this.state.quests['q_expose']) this.state.quests['q_expose'].status = 'completed';
      this.log('mutation', this.state.statusMessage);
      return { ok: true, messages: [this.state.statusMessage], triggeredRules: [], snapshot: this.getSnapshot() };
    } else {
      this.flags.add('wrong_accusation');
      const culprit = this.dsl.npcs.find((n) => n.isCulprit);
      this.state.status = 'lost';
      this.state.statusMessage = `KẾT TỘI NHẦM! ${npcDef.name} vô tội (${npcDef.alibi}). Kẻ thật sự là ${culprit?.name ?? 'ẩn số'}!`;
      this.log('mutation', this.state.statusMessage);
      return { ok: true, messages: [this.state.statusMessage], triggeredRules: [], snapshot: this.getSnapshot() };
    }
  }

  tickClock(minutes = 1): void {
    if (this.state.status !== 'playing') return;
    this.state.timeRemaining = Math.max(0, this.state.timeRemaining - minutes);
    this.evaluateWinLose();
  }

  /**
   * Neuro-Symbolic Approval Gate (Core IP #2):
   * Every structured action proposed by the Neural/LLM layer MUST pass symbolic invariants!
   */
  proposeAndApply(proposals: ProposedMutation[], speakerNpcId?: string): ProposalAudit[] {
    const audits: ProposalAudit[] = [];

    // Hard invariant: A dead NPC can NEVER execute or initiate actions
    if (speakerNpcId && this.state.npcs[speakerNpcId] && !this.state.npcs[speakerNpcId].alive) {
      for (const proposal of proposals) {
        const audit: ProposalAudit = {
          proposal,
          approved: false,
          reason: `INVARIANT_VIOLATION: DEAD_NPC_CANNOT_ACT (${speakerNpcId} is dead)`,
        };
        this.log('rejected_proposal', audit.reason, { proposal });
        audits.push(audit);
      }
      return audits;
    }

    for (const proposal of proposals) {
      let approved = false;
      let reason = '';

      switch (proposal.type) {
        case 'revive_npc': {
          approved = false;
          reason = `INVARIANT_VIOLATION: CANNOT_REVIVE_DEAD_NPC (${proposal.npcId})`;
          break;
        }
        case 'adjust_trust': {
          const npc = this.state.npcs[proposal.npcId];
          if (!npc) {
            reason = `UNKNOWN_NPC: ${proposal.npcId}`;
          } else if (!npc.alive) {
            reason = `INVARIANT_VIOLATION: DEAD_NPC_TRUST_FROZEN (${proposal.npcId})`;
          } else {
            const clamped = Math.max(-20, Math.min(20, proposal.delta));
            npc.trust = Math.max(-100, Math.min(100, npc.trust + clamped));
            this.updateRelationship(proposal.npcId);
            approved = true;
            reason = `Trust adjusted by ${clamped} -> ${npc.trust}`;
          }
          break;
        }
        case 'reveal_clue': {
          const npc = this.state.npcs[proposal.npcId];
          const npcDef = this.dsl.npcs.find((n) => n.id === proposal.npcId);
          const clueDef = this.dsl.clues.find((c) => c.id === proposal.clueId);
          if (!npc || !npcDef || !npc.alive) {
            reason = `INVALID_OR_DEAD_NPC: ${proposal.npcId}`;
          } else if (!clueDef) {
            reason = `HALLUCINATED_CLUE_REJECTED: '${proposal.clueId}' does not exist in VerseDSL`;
          } else if (npc.trust < npcDef.trustThresholdForClue && npcDef.clueId === proposal.clueId) {
            reason = `INSUFFICIENT_TRUST: need ${npcDef.trustThresholdForClue}, have ${npc.trust}`;
          } else {
            if (!this.state.player.clues.includes(proposal.clueId)) {
              this.state.player.clues.push(proposal.clueId);
            }
            npc.clueShared = true;
            approved = true;
            reason = `Clue '${clueDef.title}' approved and recorded in Symbolic State`;
          }
          break;
        }
        case 'give_item': {
          const npc = this.state.npcs[proposal.npcId];
          const npcDef = this.dsl.npcs.find((n) => n.id === proposal.npcId);
          const itemDef = this.dsl.items.find((i) => i.id === proposal.itemId);
          if (!npc || !npcDef || !npc.alive) {
            reason = `INVALID_OR_DEAD_NPC: ${proposal.npcId}`;
          } else if (!itemDef) {
            reason = `HALLUCINATED_ITEM_REJECTED: '${proposal.itemId}' does not exist in VerseDSL`;
          } else if (npcDef.heldItemId !== proposal.itemId) {
            reason = `OWNERSHIP_VIOLATION: NPC '${proposal.npcId}' does not hold '${proposal.itemId}'`;
          } else if (npc.itemGiven) {
            reason = `ALREADY_GIVEN: '${proposal.itemId}' already transferred`;
          } else {
            npc.itemGiven = true;
            if (!this.state.player.inventory.includes(proposal.itemId)) {
              this.state.player.inventory.push(proposal.itemId);
            }
            approved = true;
            reason = `Item '${itemDef.name}' transferred from ${npc.name}`;
          }
          break;
        }
        case 'unlock_door': {
          const door = this.state.doors[proposal.doorId];
          const doorDef = this.dsl.world.map.doors.find((d) => d.id === proposal.doorId);
          if (!door || !doorDef) {
            reason = `UNKNOWN_DOOR: ${proposal.doorId}`;
          } else if (doorDef.requiredItem && !this.state.player.inventory.includes(doorDef.requiredItem)) {
            reason = `RULE_GATE_BLOCKED: player lacks required item '${doorDef.requiredItem}'`;
          } else {
            door.locked = false;
            approved = true;
            reason = `Door '${door.name}' unlocked`;
          }
          break;
        }
        case 'update_quest': {
          const q = this.state.quests[proposal.questId];
          if (!q) {
            reason = `UNKNOWN_QUEST: ${proposal.questId}`;
          } else {
            q.status = proposal.status;
            approved = true;
            reason = `Quest '${q.title}' -> ${proposal.status}`;
          }
          break;
        }
        case 'set_flag': {
          this.flags.add(proposal.flag);
          approved = true;
          reason = `Flag '${proposal.flag}' set`;
          break;
        }
        case 'kill_npc': {
          const npc = this.state.npcs[proposal.npcId];
          if (!npc) {
            reason = `UNKNOWN_NPC: ${proposal.npcId}`;
          } else {
            npc.alive = false;
            npc.hp = 0;
            approved = true;
            reason = `NPC '${npc.name}' marked dead in Symbolic State`;
          }
          break;
        }
        case 'damage_player': {
          const dmg = Math.max(0, Math.min(50, proposal.amount));
          this.state.player.hp = Math.max(0, this.state.player.hp - dmg);
          approved = true;
          reason = `Player took ${dmg} damage`;
          break;
        }
      }

      this.log(approved ? 'mutation' : 'rejected_proposal', reason, { proposal });
      audits.push({ proposal, approved, reason });
    }

    this.evaluateWinLose();
    return audits;
  }
}
