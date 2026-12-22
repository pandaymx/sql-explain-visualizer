export type PredicateKind =
  | 'eq'
  | 'in'
  | 'range'
  | 'is_null'
  | 'is_not_null'
  | 'like_prefix'
  | 'like_contains'
  | 'jsonb'
  | 'array'
  | 'vector'
  | 'func_expr';

export interface ParsedPredicate {
  column: string;
  operator: string;
  kind: PredicateKind;
  rawFragment: string;
  literalValue?: string;
  funcExpr?: string;
  isPartialCandidate: boolean;
}

export interface ParsedSortKey {
  column: string;
  direction: 'ASC' | 'DESC';
  nulls?: 'FIRST' | 'LAST';
  isVectorOrder: boolean;
  vectorExpr?: string;
  raw: string;
}

const PG_KEYWORDS = new Set([
  'and',
  'or',
  'not',
  'is',
  'null',
  'true',
  'false',
  'any',
  'all',
  'in',
  'like',
  'ilike',
  'similar',
  'to',
  'exists',
  'case',
  'when',
  'then',
  'else',
  'end',
  'cast',
  'text',
  'integer',
  'int',
  'bigint',
  'smallint',
  'numeric',
  'boolean',
  'bool',
  'timestamp',
  'timestamptz',
  'date',
  'json',
  'jsonb',
  'uuid',
  'varchar',
  'character',
  'varying',
  'double',
  'precision',
  'time',
  'without',
  'with',
  'zone',
  'interval',
  'vector',
]);

function stripOuterParens(input: string): string {
  let s = input.trim();
  while (s.startsWith('(') && s.endsWith(')')) {
    let depth = 0;
    let balanced = true;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '(') depth++;
      else if (s[i] === ')') depth--;
      if (depth === 0 && i < s.length - 1) {
        balanced = false;
        break;
      }
    }
    if (!balanced) break;
    s = s.slice(1, -1).trim();
  }
  return s;
}

function splitTopLevelAnd(expr: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inSingle = false;
  let current = '';

  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (ch === "'" && expr[i - 1] !== '\\') {
      inSingle = !inSingle;
      current += ch;
      continue;
    }
    if (!inSingle) {
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      else if (depth === 0 && /^\s+AND\s+/i.test(expr.slice(i))) {
        parts.push(current.trim());
        const match = expr.slice(i).match(/^\s+AND\s+/i);
        i += (match?.[0].length ?? 5) - 1;
        current = '';
        continue;
      }
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function stripCast(token: string): string {
  return token.replace(/::[a-zA-Z_][a-zA-Z0-9_.\s"[\]]*(?:\(\d+(?:,\s*\d+)?\))?/g, '').trim();
}

export function cleanColumnRef(ref: string, alias?: string, table?: string): string {
  let cleaned = stripOuterParens(stripCast(ref.trim()));
  cleaned = cleaned.replace(/"/g, '');
  const dotIdx = cleaned.lastIndexOf('.');
  if (dotIdx !== -1) {
    const prefix = cleaned.slice(0, dotIdx).trim();
    const col = cleaned.slice(dotIdx + 1).trim();
    if (!alias && !table) return col;
    if (
      (alias && prefix.toLowerCase() === alias.toLowerCase()) ||
      (table && prefix.toLowerCase() === table.toLowerCase()) ||
      /^[a-z_][a-z0-9_]*$/i.test(prefix)
    ) {
      return col;
    }
  }
  return cleaned;
}

function isSimpleColumn(token: string): boolean {
  let c = token.trim();
  // Alternately strip outer parens and trailing ::type casts until stable
  for (let i = 0; i < 4; i++) {
    const next = stripOuterParens(stripCast(stripOuterParens(c)));
    if (next === c) break;
    c = next;
  }
  c = c.replace(/"/g, '').trim();
  if (!/^[a-z_][a-z0-9_]*(?:\.[a-z_][a-z0-9_]*)?$/i.test(c)) return false;
  const tail = c.includes('.') ? c.split('.').pop()! : c;
  return !PG_KEYWORDS.has(tail.toLowerCase());
}

export function parsePredicates(
  expr: string | undefined,
  alias?: string,
  table?: string,
): ParsedPredicate[] {
  if (!expr) return [];
  const root = stripOuterParens(expr);
  // Skip top-level OR disjunctions except for detecting specialized operators inside
  const fragments = splitTopLevelAnd(root);
  const results: ParsedPredicate[] = [];
  const seen = new Set<string>();

  const pushUnique = (item: ParsedPredicate) => {
    const key = `${item.kind}:${item.column}:${item.operator}`;
    if (seen.has(key)) return;
    seen.add(key);
    results.push(item);
  };

  for (const rawFrag of fragments) {
    const frag = stripOuterParens(rawFrag);
    if (!frag) continue;

    // 1. Vector distance operator (<=>, <->, <#>)
    const vectorMatch = frag.match(/^([a-zA-Z_"][a-zA-Z0-9_."]*)\s*(<=>|<->|<#>)\s*(.+)$/);
    if (vectorMatch && isSimpleColumn(vectorMatch[1])) {
      pushUnique({
        column: cleanColumnRef(vectorMatch[1], alias, table),
        operator: vectorMatch[2],
        kind: 'vector',
        rawFragment: frag,
        isPartialCandidate: false,
      });
      continue;
    }

    // 2. IS NULL / IS NOT NULL
    const nullMatch = frag.match(/^([a-zA-Z_"][a-zA-Z0-9_."]*)\s+IS\s+(NOT\s+)?NULL$/i);
    if (nullMatch && isSimpleColumn(nullMatch[1])) {
      const col = cleanColumnRef(nullMatch[1], alias, table);
      const isNot = Boolean(nullMatch[2]);
      pushUnique({
        column: col,
        operator: isNot ? 'IS NOT NULL' : 'IS NULL',
        kind: isNot ? 'is_not_null' : 'is_null',
        rawFragment: `${col} ${isNot ? 'IS NOT NULL' : 'IS NULL'}`,
        isPartialCandidate: true,
      });
      continue;
    }

    // 3. Function expression on column (e.g., lower(email) = 'foo', lower((d.source_code)::text) = 'docs', date_trunc('day', created_at) >= ...)
    const funcMatch = frag.match(
      /^([a-z_][a-z0-9_]*\s*\(((?:[^()]|\([^()]*\))*)\))\s*(=|<>|!=|>=|<=|>|<|~~\*?|ILIKE|LIKE)\s*(.+)$/i,
    );
    if (funcMatch) {
      const fnExprRaw = funcMatch[1].trim();
      const argsText = funcMatch[2];
      const op = funcMatch[3].trim().toUpperCase();
      const argColMatch = argsText.match(/\b([a-z_][a-z0-9_]*(?:\.[a-z_][a-z0-9_]*)?)\b/gi);
      const colCandidate = argColMatch?.find((tok) => {
        const lower = tok.toLowerCase();
        return !PG_KEYWORDS.has(lower) && isSimpleColumn(tok);
      });
      if (colCandidate) {
        const cleanCol = cleanColumnRef(colCandidate, alias, table);
        const normalizedFn = fnExprRaw.replace(colCandidate, cleanCol);
        pushUnique({
          column: cleanCol,
          operator: op,
          kind: 'func_expr',
          rawFragment: frag,
          funcExpr: normalizedFn,
          isPartialCandidate: false,
        });
        continue;
      }
    }

    // 4. LIKE / ILIKE / ~~ / ~~*
    const likeMatch = frag.match(
      /^(.+?)\s+(~~\*?|!~~\*?|ILIKE|LIKE)\s+'([^']*)'(?:::[a-zA-Z0-9_\s]+)?$/i,
    );
    if (likeMatch && isSimpleColumn(likeMatch[1])) {
      const col = cleanColumnRef(likeMatch[1], alias, table);
      const op = likeMatch[2].toUpperCase();
      const pattern = likeMatch[3];
      const isContains =
        pattern.startsWith('%') || pattern.includes('_') || op === '~~*' || op === 'ILIKE';
      pushUnique({
        column: col,
        operator: op === '~~' ? 'LIKE' : op === '~~*' ? 'ILIKE' : op,
        kind: isContains ? 'like_contains' : 'like_prefix',
        rawFragment: frag,
        literalValue: pattern,
        isPartialCandidate: false,
      });
      continue;
    }

    // 5. JSONB / Array operators (@>, &&, ?, ?|, ?&)
    const specialMatch = frag.match(/^(.+?)\s+(@>|&&|\?\||\?&|\?)\s+(.+)$/);
    if (specialMatch && isSimpleColumn(specialMatch[1])) {
      const col = cleanColumnRef(specialMatch[1], alias, table);
      const op = specialMatch[2];
      const rhs = specialMatch[3];
      const isArray = /::[a-zA-Z0-9_]+\[\]|\bARRAY\[/i.test(rhs) || op === '&&';
      pushUnique({
        column: col,
        operator: op,
        kind: isArray ? 'array' : 'jsonb',
        rawFragment: frag,
        literalValue: rhs,
        isPartialCandidate: false,
      });
      continue;
    }

    // 6. = ANY (...)
    const anyMatch = frag.match(/^(.+?)\s*=\s*ANY\s*\((.+)\)$/i);
    if (anyMatch && isSimpleColumn(anyMatch[1])) {
      const col = cleanColumnRef(anyMatch[1], alias, table);
      pushUnique({
        column: col,
        operator: 'IN',
        kind: 'in',
        rawFragment: frag,
        literalValue: anyMatch[2],
        isPartialCandidate: false,
      });
      continue;
    }

    // 7. Standard equality / range (=, >=, <=, >, <)
    const cmpMatch = frag.match(/^(.+?)\s*(=|>=|<=|>|<|<>|!=)\s*(.+)$/);
    if (cmpMatch && isSimpleColumn(cmpMatch[1])) {
      const col = cleanColumnRef(cmpMatch[1], alias, table);
      const op = cmpMatch[2];
      const rhs = cmpMatch[3].trim();
      if (op === '=') {
        const cleanLit = rhs.replace(/::[a-zA-Z0-9_.\s"[\]]+$/, '').trim();
        const isPartial =
          /^'(?:true|false|published|active|enabled|open|paid|normal|0|1)'$/i.test(cleanLit) ||
          /^(?:true|false)$/i.test(cleanLit) ||
          /(?:status|state|deleted|is_|flag|type)$/i.test(col);
        pushUnique({
          column: col,
          operator: '=',
          kind: 'eq',
          rawFragment: `${col} = ${cleanLit}`,
          literalValue: cleanLit,
          isPartialCandidate: isPartial && /^['\w.-]+$/.test(cleanLit),
        });
      } else if (op !== '<>' && op !== '!=') {
        pushUnique({
          column: col,
          operator: op,
          kind: 'range',
          rawFragment: frag,
          literalValue: rhs,
          isPartialCandidate: false,
        });
      } else if (/^'(?:deleted|archived|cancelled)'$/i.test(stripCast(rhs))) {
        pushUnique({
          column: col,
          operator: op,
          kind: 'eq',
          rawFragment: `${col} ${op} ${stripCast(rhs)}`,
          literalValue: stripCast(rhs),
          isPartialCandidate: true,
        });
      }
      continue;
    }

    // 8. Standalone boolean column predicate (e.g. `is_active` or `NOT is_deleted`)
    const boolNeg = frag.match(/^NOT\s+([a-z_][a-z0-9_]*(?:\.[a-z_][a-z0-9_]*)?)$/i);
    if (boolNeg && isSimpleColumn(boolNeg[1])) {
      const col = cleanColumnRef(boolNeg[1], alias, table);
      pushUnique({
        column: col,
        operator: '= false',
        kind: 'eq',
        rawFragment: `${col} = false`,
        literalValue: 'false',
        isPartialCandidate: true,
      });
      continue;
    }
    if (isSimpleColumn(frag)) {
      const col = cleanColumnRef(frag, alias, table);
      pushUnique({
        column: col,
        operator: '= true',
        kind: 'eq',
        rawFragment: `${col} = true`,
        literalValue: 'true',
        isPartialCandidate: true,
      });
    }
  }

  return results;
}

export function parseSortKeys(
  sortKeys: string[] | undefined,
  alias?: string,
  table?: string,
): ParsedSortKey[] {
  if (!sortKeys || sortKeys.length === 0) return [];
  return sortKeys.map((raw) => {
    const trimmed = stripOuterParens(raw.trim());
    const vecMatch = trimmed.match(
      /^([a-zA-Z_"][a-zA-Z0-9_."]*)\s*(<=>|<->|<#>)\s*(.+?)(?:\s+(ASC|DESC))?(?:\s+NULLS\s+(FIRST|LAST))?$/i,
    );
    if (vecMatch && isSimpleColumn(vecMatch[1])) {
      const col = cleanColumnRef(vecMatch[1], alias, table);
      return {
        column: col,
        direction: (vecMatch[4]?.toUpperCase() as 'ASC' | 'DESC') || 'ASC',
        nulls: vecMatch[5]?.toUpperCase() as 'FIRST' | 'LAST' | undefined,
        isVectorOrder: true,
        vectorExpr: `${col} ${vecMatch[2]} ${vecMatch[3]}`,
        raw: trimmed,
      };
    }

    const match = trimmed.match(/^(.+?)(?:\s+(ASC|DESC))?(?:\s+NULLS\s+(FIRST|LAST))?$/i);
    const colExpr = match?.[1] ?? trimmed;
    const col = isSimpleColumn(colExpr) ? cleanColumnRef(colExpr, alias, table) : colExpr.trim();
    return {
      column: col,
      direction: (match?.[2]?.toUpperCase() as 'ASC' | 'DESC') || 'ASC',
      nulls: match?.[3]?.toUpperCase() as 'FIRST' | 'LAST' | undefined,
      isVectorOrder: false,
      raw: trimmed,
    };
  });
}

export function parseJoinColumns(
  cond: string | undefined,
  targetAlias?: string,
  targetTable?: string,
): string[] {
  if (!cond) return [];
  const cols: string[] = [];
  const seen = new Set<string>();
  const matches = cond.matchAll(/\b([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b/gi);
  for (const m of matches) {
    const prefix = m[1].toLowerCase();
    const col = m[2];
    if (
      (targetAlias && prefix === targetAlias.toLowerCase()) ||
      (targetTable && prefix === targetTable.toLowerCase())
    ) {
      if (!seen.has(col)) {
        seen.add(col);
        cols.push(col);
      }
    }
  }
  return cols;
}

export function buildIndexName(table: string, cols: string[], suffix?: string): string {
  const safeTable = table.replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase();
  const safeCols = cols
    .map((c) =>
      c
        .replace(/[^a-zA-Z0-9_]/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_|_$/g, '')
        .toLowerCase(),
    )
    .filter(Boolean);
  const parts = ['idx', safeTable, ...safeCols];
  if (suffix) parts.push(suffix.toLowerCase());
  let name = parts.join('_');
  if (name.length > 63) {
    // Keep prefix & deterministic short hash suffix
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
      hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
    }
    const h = hash.toString(36).slice(0, 6);
    name = `${name.slice(0, 56)}_${h}`;
  }
  return name;
}
