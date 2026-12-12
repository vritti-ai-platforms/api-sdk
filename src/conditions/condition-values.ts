import { type FilterCondition, isFilterCurrencyValue } from './condition.types';

// Returns the single value set on a field, or undefined when the field is absent or holds a list
export function conditionValue(conditions: FilterCondition[], field: string): string | undefined {
  const value = conditions.find((condition) => condition.field === field)?.value;
  return typeof value === 'string' || typeof value === 'number' ? String(value) : undefined;
}

// Returns every value set on a field — a list as it is, a single value as a list of one, an absent field as none
export function conditionValues(conditions: FilterCondition[], field: string): string[] {
  const value = conditions.find((condition) => condition.field === field)?.value;
  if (value == null || value === '' || isFilterCurrencyValue(value)) return [];
  return Array.isArray(value) ? value.map(String) : [String(value)];
}

// Keeps one condition per field — the last one sent — in the order the fields first appear
export function lastPerField(conditions: FilterCondition[]): FilterCondition[] {
  const byField = new Map<string, FilterCondition>();
  for (const condition of conditions) byField.set(condition.field, condition);
  return [...byField.values()];
}

// Applies a patch to stored conditions: each patched field's condition replaces the stored one, the other stored
// fields stay. A field the patch repeats keeps its last condition.
export function mergeByField(stored: FilterCondition[], patch: FilterCondition[]): FilterCondition[] {
  const patched = lastPerField(patch);
  const patchedFields = new Set(patched.map((condition) => condition.field));
  return [...stored.filter((condition) => !patchedFields.has(condition.field)), ...patched];
}

// An inclusive span of calendar days, each YYYY-MM-DD
export interface DayRange {
  from: string;
  to: string;
}

// The days a timeline table shows: its window (none = every day) and the day it reads its rows on
export interface TimelineDays {
  window: DayRange | null;
  asOf: string;
}

// Whether a string is a real YYYY-MM-DD calendar day
function isDay(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
}

// Returns the calendar day a field holds (the date part of a date-time too), or undefined when it holds none
export function conditionDay(conditions: FilterCondition[], field: string): string | undefined {
  const day = conditionValue(conditions, field)?.slice(0, 10);
  return day && isDay(day) ? day : undefined;
}

// Returns the days a `between` field spans, or undefined unless it holds two days in order
export function conditionDayRange(conditions: FilterCondition[], field: string): DayRange | undefined {
  const [from, to, ...rest] = conditionValues(conditions, field);
  if (!from || !to || rest.length > 0 || !isDay(from) || !isDay(to) || from > to) return undefined;
  return { from, to };
}

// The days a timeline table's context asks for — quantum-ui's timelineColumn keeps its window in `window`, the as-of
// date filter in `asOf` — the as-of day falling back to the given today
export function timelineDays(context: FilterCondition[], today: string): TimelineDays {
  return {
    window: conditionDayRange(context, 'window') ?? null,
    asOf: conditionDay(context, 'asOf') ?? today,
  };
}
