/**
 * Safe Zero-Eval Expression Parser & Evaluator for VerseDSL.
 * Supports triggers, boolean conditions, and chained actions without eval() or new Function().
 */

export type TokenKind =
  | 'IDENT'
  | 'STRING'
  | 'NUMBER'
  | 'LPAREN'
  | 'RPAREN'
  | 'DOT'
  | 'COMMA'
  | 'AND'
  | 'OR'
  | 'NOT'
  | 'EQ'
  | 'NEQ'
  | 'GTE'
  | 'LTE'
  | 'GT'
  | 'LT'
  | 'EOF';

export interface Token {
  kind: TokenKind;
  value: string;
  pos: number;
}

export function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ kind: 'LPAREN', value: '(', pos: i++ });
      continue;
    }
    if (ch === ')') {
      tokens.push({ kind: 'RPAREN', value: ')', pos: i++ });
      continue;
    }
    if (ch === '.') {
      tokens.push({ kind: 'DOT', value: '.', pos: i++ });
      continue;
    }
    if (ch === ',') {
      tokens.push({ kind: 'COMMA', value: ',', pos: i++ });
      continue;
    }
    if (ch === '&' && input[i + 1] === '&') {
      tokens.push({ kind: 'AND', value: '&&', pos: i });
      i += 2;
      continue;
    }
    if (ch === '|' && input[i + 1] === '|') {
      tokens.push({ kind: 'OR', value: '||', pos: i });
      i += 2;
      continue;
    }
    if (ch === '=' && input[i + 1] === '=') {
      tokens.push({ kind: 'EQ', value: '==', pos: i });
      i += 2;
      continue;
    }
    if (ch === '!' && input[i + 1] === '=') {
      tokens.push({ kind: 'NEQ', value: '!=', pos: i });
      i += 2;
      continue;
    }
    if (ch === '>') {
      if (input[i + 1] === '=') {
        tokens.push({ kind: 'GTE', value: '>=', pos: i });
        i += 2;
      } else {
        tokens.push({ kind: 'GT', value: '>', pos: i++ });
      }
      continue;
    }
    if (ch === '<') {
      if (input[i + 1] === '=') {
        tokens.push({ kind: 'LTE', value: '<=', pos: i });
        i += 2;
      } else {
        tokens.push({ kind: 'LT', value: '<', pos: i++ });
      }
      continue;
    }
    if (ch === '!') {
      tokens.push({ kind: 'NOT', value: '!', pos: i++ });
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      const start = i++;
      let str = '';
      while (i < input.length && input[i] !== quote) {
        if (input[i] === '\\' && i + 1 < input.length) {
          i++;
          str += input[i++];
        } else {
          str += input[i++];
        }
      }
      if (i >= input.length) {
        throw new Error(`Unterminated string literal at position ${start}`);
      }
      i++; // closing quote
      tokens.push({ kind: 'STRING', value: str, pos: start });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '-' && /[0-9]/.test(input[i + 1] ?? ''))) {
      const start = i;
      if (ch === '-') i++;
      while (i < input.length && /[0-9.]/.test(input[i])) i++;
      tokens.push({ kind: 'NUMBER', value: input.slice(start, i), pos: start });
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      const start = i;
      while (i < input.length && /[a-zA-Z0-9_-]/.test(input[i])) i++;
      tokens.push({ kind: 'IDENT', value: input.slice(start, i), pos: start });
      continue;
    }
    throw new Error(`Unexpected character '${ch}' at position ${i}`);
  }
  tokens.push({ kind: 'EOF', value: '', pos: i });
  return tokens;
}

export type ExprNode =
  | { type: 'Literal'; value: string | number | boolean }
  | { type: 'Path'; segments: string[] }
  | { type: 'Call'; path: string[]; args: ExprNode[] }
  | { type: 'Unary'; op: '!'; arg: ExprNode }
  | { type: 'Binary'; op: '&&' | '||' | '==' | '!=' | '>' | '>=' | '<' | '<='; left: ExprNode; right: ExprNode };

class Parser {
  private idx = 0;
  constructor(private readonly tokens: Token[]) {}

  private peek(): Token {
    return this.tokens[this.idx];
  }

  private consume(expected?: TokenKind): Token {
    const tok = this.tokens[this.idx];
    if (expected && tok.kind !== expected) {
      throw new Error(`Expected ${expected} but got ${tok.kind} ('${tok.value}') at pos ${tok.pos}`);
    }
    this.idx++;
    return tok;
  }

  parseExpression(): ExprNode {
    const expr = this.parseOr();
    if (this.peek().kind !== 'EOF') {
      throw new Error(`Unexpected trailing token '${this.peek().value}' at pos ${this.peek().pos}`);
    }
    return expr;
  }

  private parseOr(): ExprNode {
    let left = this.parseAnd();
    while (this.peek().kind === 'OR') {
      this.consume('OR');
      const right = this.parseAnd();
      left = { type: 'Binary', op: '||', left, right };
    }
    return left;
  }

  private parseAnd(): ExprNode {
    let left = this.parseComparison();
    while (this.peek().kind === 'AND') {
      this.consume('AND');
      const right = this.parseComparison();
      left = { type: 'Binary', op: '&&', left, right };
    }
    return left;
  }

  private parseComparison(): ExprNode {
    let left = this.parseUnary();
    while (['EQ', 'NEQ', 'GT', 'GTE', 'LT', 'LTE'].includes(this.peek().kind)) {
      const tok = this.consume();
      const right = this.parseUnary();
      left = {
        type: 'Binary',
        op: tok.value as '==' | '!=' | '>' | '>=' | '<' | '<=',
        left,
        right,
      };
    }
    return left;
  }

  private parseUnary(): ExprNode {
    if (this.peek().kind === 'NOT') {
      this.consume('NOT');
      return { type: 'Unary', op: '!', arg: this.parseUnary() };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): ExprNode {
    const tok = this.peek();
    if (tok.kind === 'LPAREN') {
      this.consume('LPAREN');
      const expr = this.parseOr();
      this.consume('RPAREN');
      return expr;
    }
    if (tok.kind === 'STRING') {
      this.consume('STRING');
      return { type: 'Literal', value: tok.value };
    }
    if (tok.kind === 'NUMBER') {
      this.consume('NUMBER');
      return { type: 'Literal', value: Number(tok.value) };
    }
    if (tok.kind === 'IDENT') {
      if (tok.value === 'true' || tok.value === 'false') {
        this.consume('IDENT');
        return { type: 'Literal', value: tok.value === 'true' };
      }
      const segments: string[] = [this.consume('IDENT').value];
      while (this.peek().kind === 'DOT') {
        this.consume('DOT');
        segments.push(this.consume('IDENT').value);
      }
      if (this.peek().kind === 'LPAREN') {
        this.consume('LPAREN');
        const args: ExprNode[] = [];
        if (this.peek().kind !== 'RPAREN') {
          args.push(this.parseOr());
          while (this.peek().kind === 'COMMA') {
            this.consume('COMMA');
            args.push(this.parseOr());
          }
        }
        this.consume('RPAREN');
        return { type: 'Call', path: segments, args };
      }
      return { type: 'Path', segments };
    }
    throw new Error(`Unexpected token '${tok.value}' (${tok.kind}) at pos ${tok.pos}`);
  }
}

export function parseExpression(source: string): ExprNode {
  const tokens = tokenize(source);
  return new Parser(tokens).parseExpression();
}

export interface ParsedTrigger {
  event: string;
  args: (string | number | boolean)[];
}

export function parseTrigger(trigger: string): ParsedTrigger {
  const ast = parseExpression(trigger);
  if (ast.type === 'Call') {
    const args = ast.args.map((a) => {
      if (a.type === 'Literal') return a.value;
      if (a.type === 'Path') return a.segments.join('.');
      throw new Error(`Trigger arguments must be literals or identifiers in '${trigger}'`);
    });
    return { event: ast.path.join('.'), args };
  }
  if (ast.type === 'Path') {
    return { event: ast.segments.join('.'), args: [] };
  }
  throw new Error(`Invalid trigger syntax: '${trigger}'`);
}

export interface ParsedActionCall {
  name: string;
  args: (string | number | boolean)[];
}

export function parseActionChain(actionExpr: string): ParsedActionCall[] {
  const ast = parseExpression(actionExpr);
  const calls: ParsedActionCall[] = [];

  function collect(node: ExprNode): void {
    if (node.type === 'Binary' && node.op === '&&') {
      collect(node.left);
      collect(node.right);
      return;
    }
    if (node.type === 'Call') {
      const args = node.args.map((a) => {
        if (a.type === 'Literal') return a.value;
        if (a.type === 'Path') return a.segments.join('.');
        throw new Error(`Action arguments must be simple values in '${actionExpr}'`);
      });
      calls.push({ name: node.path.join('.'), args });
      return;
    }
    throw new Error(`Expected action call or '&&' chain in '${actionExpr}'`);
  }

  collect(ast);
  return calls;
}

export interface ConditionEvalContext {
  hasItem: (itemId: string) => boolean;
  hasClue: (clueId: string) => boolean;
  hasFlag: (flag: string) => boolean;
  isDoorUnlocked: (doorId: string) => boolean;
  isNpcAlive: (npcId: string) => boolean;
  getNpcTrust: (npcId: string) => number;
  getQuestStatus: (questId: string) => string;
  getPlayerHp: () => number;
  getClueCount: () => number;
  getTimeRemaining: () => number;
}

export function evaluateCondition(expr: string, ctx: ConditionEvalContext): boolean {
  if (!expr.trim()) return true;
  const ast = parseExpression(expr);

  function evalNode(node: ExprNode): unknown {
    switch (node.type) {
      case 'Literal':
        return node.value;
      case 'Unary':
        return !Boolean(evalNode(node.arg));
      case 'Binary': {
        if (node.op === '&&') return Boolean(evalNode(node.left)) && Boolean(evalNode(node.right));
        if (node.op === '||') return Boolean(evalNode(node.left)) || Boolean(evalNode(node.right));
        const l = evalNode(node.left);
        const r = evalNode(node.right);
        switch (node.op) {
          case '==': return l === r;
          case '!=': return l !== r;
          case '>': return Number(l) > Number(r);
          case '>=': return Number(l) >= Number(r);
          case '<': return Number(l) < Number(r);
          case '<=': return Number(l) <= Number(r);
        }
        return false;
      }
      case 'Path': {
        const key = node.segments.join('.');
        if (key === 'player.hp') return ctx.getPlayerHp();
        if (key === 'player.clues.count' || key === 'clues.count') return ctx.getClueCount();
        if (key === 'world.time_remaining' || key === 'clock.remaining') return ctx.getTimeRemaining();
        return key;
      }
      case 'Call': {
        const fn = node.path.join('.');
        const args = node.args.map((a) => evalNode(a));
        const arg0 = String(args[0] ?? '');
        switch (fn) {
          case 'player.inventory.has':
          case 'inventory.has':
            return ctx.hasItem(arg0);
          case 'player.clues.has':
          case 'clues.has':
            return ctx.hasClue(arg0);
          case 'flags.has':
          case 'world.flags.has':
            return ctx.hasFlag(arg0);
          case 'door.unlocked':
          case 'doors.unlocked':
            return ctx.isDoorUnlocked(arg0);
          case 'npc.alive':
            return ctx.isNpcAlive(arg0);
          case 'npc.trust':
            return ctx.getNpcTrust(arg0);
          case 'quest.status':
            return ctx.getQuestStatus(arg0);
          case 'quest.completed':
            return ctx.getQuestStatus(arg0) === 'completed';
          default:
            throw new Error(`Unsupported condition function '${fn}'`);
        }
      }
    }
  }

  return Boolean(evalNode(ast));
}
