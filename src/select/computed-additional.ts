declare const computedType: unique symbol;

const COMPUTED_ADDITIONAL = Symbol.for('@vritti/api-sdk/select/computed-additional');

export class SelectComputedAdditional<T> {
  declare readonly [computedType]: T;
  readonly [COMPUTED_ADDITIONAL] = true;

  constructor(readonly needs: readonly string[]) {}
}

// Whether a select definition is a computed additional — by its registered mark, which every bundled copy of this
// module shares, where a class check would fail across copies
export function isComputedAdditional(definition: unknown): definition is SelectComputedAdditional<unknown> {
  return (
    typeof definition === 'object' &&
    definition !== null &&
    (definition as Record<symbol, unknown>)[COMPUTED_ADDITIONAL] === true
  );
}

// Declares an additional the select allows but does not select: its value is computed after the query, by the service,
// from the allowed additionals it needs — selected whenever it is requested
export function computedAdditional<T>(options: { needs?: readonly string[] } = {}): SelectComputedAdditional<T> {
  return new SelectComputedAdditional<T>(options.needs ?? []);
}

// Whether a select request asked for the additional — so a service computes it only when wanted
export function requestsAdditional(query: { additionalKeys?: string | string[] }, key: string): boolean {
  const keys = Array.isArray(query.additionalKeys) ? query.additionalKeys : (query.additionalKeys ?? '').split(',');
  return keys.some((requested) => requested.trim() === key);
}
