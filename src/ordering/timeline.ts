import { appendKey, compareKeys, keyBetween } from './keys';
import { type MoveType, MoveTypeValues } from './move';

// Rules that hold for a period, one rule per owner at any time (a supplier's sourcing rule for an item at a site). A
// rule with a key has a place in the order on the days it holds; the order on a day is the rules holding then, by key,
// and a position (#1, #2…) is worked out per day, never stored. Dates are ISO days; null is an open start or end.
export interface TimelineRule {
  // Missing on a rule a change creates
  id?: string;
  ownerId: string;
  // What the rule says; touching rules of an owner join only when their kind and key match
  kind: string;
  key: string | null;
  from: string | null;
  to: string | null;
}

// What a change does to a scope's rules: the rules after it, and the rows to write
export interface TimelineChange<T extends TimelineRule> {
  rules: T[];
  inserts: T[];
  updates: T[];
  deletes: string[];
}

// Puts an owner right before or right after another owner (its anchor) from a day (null: no start), until a day
// (null: no end)
export interface TimelineMove {
  ownerId: string;
  anchorOwnerId: string;
  type: MoveType;
  from: string | null;
  until: string | null;
}

const MS_PER_DAY = 86_400_000;
const toDay = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / MS_PER_DAY);
const toIso = (day: number) => new Date(day * MS_PER_DAY).toISOString().slice(0, 10);
const startOf = (rule: Pick<TimelineRule, 'from'>) => (rule.from == null ? -Infinity : toDay(rule.from));
const endOf = (rule: Pick<TimelineRule, 'to'>) => (rule.to == null ? Infinity : toDay(rule.to));
const isoOrNull = (day: number) => (day === -Infinity || day === Infinity ? null : toIso(day));
const holdsThroughout = (rule: TimelineRule, start: number, end: number) =>
  startOf(rule) <= start && endOf(rule) >= end;
const overlaps = (rule: TimelineRule, start: number, end: number) => startOf(rule) <= end && endOf(rule) >= start;
const isOrdered = <T extends TimelineRule>(rule: T): rule is T & { key: string } => rule.key != null;
const byKey = (a: { key: string }, b: { key: string }) => compareKeys(a.key, b.key);

// The ordered rules holding on a day, first to last
function orderedOn<T extends TimelineRule>(rules: readonly T[], day: number): T[] {
  return rules
    .filter(isOrdered)
    .filter((rule) => overlaps(rule, day, day))
    .sort(byKey);
}

// The owners in order on a day
export function orderOn(rules: readonly TimelineRule[], date: string): string[] {
  return orderedOn(rules, toDay(date)).map((rule) => rule.ownerId);
}

// An owner's position on a day (1 = first), null when it has no place then
export function positionOn(rules: readonly TimelineRule[], ownerId: string, date: string): number | null {
  const index = orderedOn(rules, toDay(date)).findIndex((rule) => rule.ownerId === ownerId);
  return index < 0 ? null : index + 1;
}

// The days inside [start, end] where an ordered rule starts or ends, with start and end + 1: between two of them the
// order does not change
function cutPoints(rules: readonly TimelineRule[], start: number, end: number): number[] {
  const points = new Set([start, end + 1]);
  for (const rule of rules) {
    if (rule.key == null || !overlaps(rule, start, end)) continue;
    if (startOf(rule) > start) points.add(startOf(rule));
    if (endOf(rule) + 1 <= end) points.add(endOf(rule) + 1);
  }
  return [...points].sort((a, b) => (a === b ? 0 : a < b ? -1 : 1));
}

// One piece of an owner's rule over which its position does not change
export interface PositionedSegment<T extends TimelineRule> {
  rule: T;
  from: string | null;
  to: string | null;
  // 1 = first in the order then; null for a rule without a place (blocked)
  position: number | null;
}

// An owner's rules, each cut wherever the owner's position in the order changes (others starting or ending), with its
// position over each piece; touching pieces of one rule at one position read as one
export function positionedSegments<T extends TimelineRule>(
  rules: readonly T[],
  ownerId: string,
): PositionedSegment<T>[] {
  const own = rules.filter((rule) => rule.ownerId === ownerId).sort((a, b) => startOf(a) - startOf(b));
  const segments: PositionedSegment<T>[] = [];
  for (const rule of own) {
    if (rule.key == null) {
      segments.push({ rule, from: rule.from, to: rule.to, position: null });
      continue;
    }
    const points = cutPoints(rules, startOf(rule), endOf(rule));
    for (const [index, pieceStart] of points.entries()) {
      const nextPoint = points[index + 1];
      if (nextPoint == null) break;
      const pieceEnd = nextPoint - 1;
      const probe = pieceStart === -Infinity ? (pieceEnd === Infinity ? 0 : pieceEnd) : pieceStart;
      const position = orderedOn(rules, probe).findIndex((other) => other.ownerId === ownerId) + 1 || null;
      const last = segments.at(-1);
      if (last && last.rule === rule && last.position === position) last.to = isoOrNull(pieceEnd);
      else segments.push({ rule, from: isoOrNull(pieceStart), to: isoOrNull(pieceEnd), position });
    }
  }
  return segments;
}

// The last day of the order that holds on `from`: the day before it next changes, null when it never does
export function nextOrderChange(rules: readonly TimelineRule[], from: string): string | null {
  const start = toDay(from);
  const base = orderOn(rules, from).join('\n');
  const change = cutPoints(rules, start, Infinity).find(
    (day) => day > start && day !== Infinity && orderOn(rules, toIso(day)).join('\n') !== base,
  );
  return change == null ? null : toIso(change - 1);
}

// The first day of the order that holds on `on`: the day it last changed, null when it has held from the start
export function previousOrderChange(rules: readonly TimelineRule[], on: string): string | null {
  const day = toDay(on);
  const base = orderOn(rules, on).join('\n');
  const change = cutPoints(rules, -Infinity, day)
    .filter((point) => point !== -Infinity && point <= day)
    .reverse()
    .find((point) => orderOn(rules, toIso(point - 1)).join('\n') !== base);
  return change == null ? null : toIso(change);
}

// The key an owner's ordered rule takes for a period: the owner's own key there if it has one, else after every key
// held in the period (a newcomer goes last)
export function keyForPeriod(
  rules: readonly TimelineRule[],
  ownerId: string,
  from: string | null,
  to: string | null,
): string {
  const start = from == null ? -Infinity : toDay(from);
  const end = to == null ? Infinity : toDay(to);
  const inPeriod = rules.filter((rule) => rule.key != null && overlaps(rule, start, end));
  return inPeriod.find((rule) => rule.ownerId === ownerId)?.key ?? appendKey(inPeriod.map((rule) => rule.key));
}

// Cuts an owner's rules around [start, end]: the parts outside stay (the earlier part keeps the rule's id)
function cutOwnerAround<T extends TimelineRule>(rules: readonly T[], ownerId: string, start: number, end: number): T[] {
  const out: T[] = [];
  for (const rule of rules) {
    if (rule.ownerId !== ownerId || !overlaps(rule, start, end)) {
      out.push(rule);
      continue;
    }
    if (startOf(rule) < start) out.push({ ...rule, to: isoOrNull(start - 1) });
    if (endOf(rule) > end)
      out.push({ ...rule, id: startOf(rule) < start ? undefined : rule.id, from: isoOrNull(end + 1) });
  }
  return out;
}

// Joins each owner's touching rules that say the same thing, keeping the earlier one's id (or the later one's)
function joinTouching<T extends TimelineRule>(rules: readonly T[]): T[] {
  const sorted = [...rules].sort((a, b) => compareKeys(a.ownerId, b.ownerId) || startOf(a) - startOf(b));
  const out: T[] = [];
  for (const rule of sorted) {
    const last = out.at(-1);
    if (
      last &&
      last.ownerId === rule.ownerId &&
      last.kind === rule.kind &&
      last.key === rule.key &&
      last.to != null &&
      rule.from != null &&
      toDay(last.to) + 1 === toDay(rule.from)
    ) {
      out[out.length - 1] = { ...last, id: last.id ?? rule.id, to: rule.to };
    } else {
      out.push(rule);
    }
  }
  return out;
}

// The rows to write to turn `before` into `after`
function changeBetween<T extends TimelineRule>(before: readonly T[], after: T[]): TimelineChange<T> {
  const previous = new Map<string, T>();
  for (const rule of before) if (rule.id) previous.set(rule.id, rule);
  const kept = new Set<string>();
  const inserts: T[] = [];
  const updates: T[] = [];
  for (const rule of after) {
    const old = rule.id ? previous.get(rule.id) : undefined;
    if (!rule.id || !old) {
      inserts.push({ ...rule, id: undefined });
      continue;
    }
    kept.add(rule.id);
    if (old.from !== rule.from || old.to !== rule.to || old.key !== rule.key || old.kind !== rule.kind)
      updates.push(rule);
  }
  const deletes = [...previous.keys()].filter((id) => !kept.has(id));
  return { rules: after, inserts, updates, deletes };
}

// Adds a rule for an owner (or edits one: pass the rules without it): the owner's rules it overlaps are cut around it;
// no other owner's rule changes. The caller gives the key (`keyForPeriod` for an ordered rule, null otherwise)
export function placeRule<T extends TimelineRule>(rules: readonly T[], rule: T): TimelineChange<T> {
  const start = startOf(rule);
  const end = endOf(rule);
  return changeBetween(rules, joinTouching([...cutOwnerAround(rules, rule.ownerId, start, end), rule]));
}

// Edits a rule (its kind, key or period) as one change: the rule keeps its id, and the owner's other rules it now
// overlaps are cut around it; no other owner's rule changes
export function editRule<T extends TimelineRule>(rules: readonly T[], id: string, next: T): TimelineChange<T> {
  const others = rules.filter((rule) => rule.id !== id);
  const edited = { ...next, id };
  return changeBetween(
    rules,
    joinTouching([...cutOwnerAround(others, edited.ownerId, startOf(edited), endOf(edited)), edited]),
  );
}

// Removes a rule: its period is left without a rule for its owner; the others close up in the order by themselves
export function removeRule<T extends TimelineRule>(rules: readonly T[], id: string): TimelineChange<T> {
  return changeBetween(rules, joinTouching(rules.filter((rule) => rule.id !== id)));
}

// Moves an owner right after / before another for [from, until]. Only the moved owner's ordered rules change: the
// period is cut where the order changes, each piece needs a key between the anchor and its neighbour (no anchor in a
// piece: no constraint), neighbouring pieces share one key wherever one fits (fewest splits), and the owner's current
// key is kept wherever it already fits
export function reorderOverTime<T extends TimelineRule>(rules: readonly T[], move: TimelineMove): TimelineChange<T> {
  const start = move.from == null ? -Infinity : toDay(move.from);
  const end = move.until == null ? Infinity : toDay(move.until);
  const points = cutPoints(rules, start, end);

  type Piece = { start: number; end: number; current: string; lower: string | null; upper: string | null };
  const ordered = rules.filter(isOrdered);
  const pieces: Piece[] = [];
  for (const [index, pieceStart] of points.entries()) {
    const nextPoint = points[index + 1];
    if (nextPoint == null) break;
    const pieceEnd = nextPoint - 1;
    const holding = ordered.filter((rule) => holdsThroughout(rule, pieceStart, pieceEnd));
    const own = holding.find((rule) => rule.ownerId === move.ownerId);
    if (!own) continue;
    const others = holding.filter((rule) => rule.ownerId !== move.ownerId).sort(byKey);
    const anchorIndex = others.findIndex((rule) => rule.ownerId === move.anchorOwnerId);
    const anchor = others[anchorIndex];
    const [lower, upper] = !anchor
      ? [null, null]
      : move.type === MoveTypeValues.AFTER
        ? [anchor.key, others[anchorIndex + 1]?.key ?? null]
        : [others[anchorIndex - 1]?.key ?? null, anchor.key];
    pieces.push({ start: pieceStart, end: pieceEnd, current: own.key, lower, upper });
  }

  const higher = (a: string | null, b: string | null) =>
    a == null ? b : b == null ? a : compareKeys(a, b) >= 0 ? a : b;
  const lowerOf = (a: string | null, b: string | null) =>
    a == null ? b : b == null ? a : compareKeys(a, b) <= 0 ? a : b;
  const fitsBetween = (key: string, lower: string | null, upper: string | null) =>
    (lower == null || compareKeys(key, lower) > 0) && (upper == null || compareKeys(key, upper) < 0);

  type Run = {
    start: number;
    end: number;
    lower: string | null;
    upper: string | null;
    first: string;
    currents: string[];
  };
  const runs: Run[] = [];
  for (const piece of pieces) {
    const last = runs.at(-1);
    const lower = last ? higher(last.lower, piece.lower) : piece.lower;
    const upper = last ? lowerOf(last.upper, piece.upper) : piece.upper;
    const joins =
      last && last.end + 1 === piece.start && (lower == null || upper == null || compareKeys(lower, upper) < 0);
    if (last && joins)
      Object.assign(last, { end: piece.end, lower, upper, currents: [...last.currents, piece.current] });
    else
      runs.push({
        start: piece.start,
        end: piece.end,
        lower: piece.lower,
        upper: piece.upper,
        first: piece.current,
        currents: [piece.current],
      });
  }
  const keyedRuns = runs.map((run) => {
    const keepsCurrent = run.currents.every((key) => key === run.first) && fitsBetween(run.first, run.lower, run.upper);
    return { start: run.start, end: run.end, key: keepsCurrent ? run.first : keyBetween(run.lower, run.upper) };
  });

  const touched = rules.filter(
    (rule) => rule.ownerId === move.ownerId && rule.key != null && overlaps(rule, start, end),
  );
  const next: T[] = rules.filter((rule) => !touched.includes(rule));
  for (const rule of touched) {
    let idUsed = false;
    const take = () => {
      if (idUsed) return undefined;
      idUsed = true;
      return rule.id;
    };
    if (startOf(rule) < start) next.push({ ...rule, id: take(), to: isoOrNull(start - 1) });
    for (const run of keyedRuns) {
      const pieceStart = Math.max(startOf(rule), run.start);
      const pieceEnd = Math.min(endOf(rule), run.end);
      if (pieceStart <= pieceEnd)
        next.push({
          ...rule,
          id: take(),
          key: run.key,
          from: isoOrNull(pieceStart),
          to: isoOrNull(pieceEnd),
        });
    }
    if (endOf(rule) > end) next.push({ ...rule, id: take(), from: isoOrNull(end + 1) });
  }
  return changeBetween(rules, joinTouching(next));
}
