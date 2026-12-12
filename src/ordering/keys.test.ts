import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { appendKey, compareKeys, keyBetween, keysBetween, respaceKeys } from './keys';

describe('order keys', () => {
  it('fit between any two keys and sort byte by byte', () => {
    const key = keyBetween('a2', 'a3');
    assert.ok(compareKeys('a2', key) < 0 && compareKeys(key, 'a3') < 0);
    assert.deepEqual(['a1', 'Zz', 'a0V', 'a0'].sort(compareKeys), ['Zz', 'a0', 'a0V', 'a1']);
  });

  it('append after the largest key, ignoring rows without one', () => {
    assert.equal(appendKey([]), 'a0');
    assert.equal(appendKey(['a1', null, 'a4', 'a2']), 'a5');
  });

  it('spread a scope evenly', () => {
    assert.deepEqual(keysBetween(null, null, 3), ['a0', 'a1', 'a2']);
  });

  it('respace without changing the order, keeping shared keys shared', () => {
    const keys = ['a1', 'a0V', 'a0G', 'a0V', 'Zz'];
    const fresh = respaceKeys(keys);
    const before = [...new Set(keys)].sort(compareKeys);
    const after = before.map((key) => fresh.get(key) as string);
    assert.deepEqual(after, [...after].sort(compareKeys));
    assert.equal(fresh.size, 4);
    assert.deepEqual(after, ['a0', 'a1', 'a2', 'a3']);
  });
});
