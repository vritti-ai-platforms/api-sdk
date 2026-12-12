import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';

// Order keys are fractional-indexing strings: a row sorts by its key, and a new key always fits between any two. They
// compare byte by byte — `<` / `>` here, `COLLATE "C"` in Postgres — never with localeCompare, which orders them wrongly.

// Compares two order keys byte by byte
export function compareKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// A key that sorts after `before` and before `after`; null for either means the start or the end of the order
export function keyBetween(before: string | null, after: string | null): string {
  return generateKeyBetween(before, after);
}

// `count` keys in order, all between `before` and `after`, evenly spread
export function keysBetween(before: string | null, after: string | null, count: number): string[] {
  return generateNKeysBetween(before, after, count);
}

// The key for a new row at the end of a scope: after its largest key
export function appendKey(keys: readonly (string | null)[]): string {
  const present = keys.filter((key): key is string => key != null);
  const last = present.reduce<string | null>((max, key) => (max == null || key > max ? key : max), null);
  return keyBetween(last, null);
}

// Fresh, evenly spread keys for a scope in its current order: each distinct key maps to a new one, so rows that shared
// a key still share one and every comparison between two keys is unchanged
export function respaceKeys(keys: readonly string[]): Map<string, string> {
  const distinct = [...new Set(keys)].sort(compareKeys);
  const fresh = keysBetween(null, null, distinct.length);
  const respaced = new Map<string, string>();
  distinct.forEach((key, index) => {
    const next = fresh[index];
    if (next) respaced.set(key, next);
  });
  return respaced;
}
