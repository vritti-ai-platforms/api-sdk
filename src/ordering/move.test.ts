import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { keysBetween } from './keys';
import { type KeyedRow, MoveTypeValues, moveToKey } from './move';

const scope = (ids: string[]): KeyedRow[] => {
  const keys = keysBetween(null, null, ids.length);
  return ids.map((id, index) => {
    const key = keys[index];
    assert.ok(key);
    return { id, key };
  });
};
const orderAfter = (rows: KeyedRow[], id: string, key: string) =>
  rows
    .map((row) => (row.id === id ? { ...row, key } : row))
    .sort((a, b) => (a.key < b.key ? -1 : 1))
    .map((row) => row.id);

describe('moveToKey', () => {
  const rows = scope(['1', '2', '3', '4', '5']);

  it('puts a row right after its anchor in the whole scope, whatever the view showed', () => {
    // a filter showed only 1 and 3; 1 was dropped below 3
    assert.deepEqual(orderAfter(rows, '1', moveToKey(rows, { id: '1', anchorId: '3', type: MoveTypeValues.AFTER })), [
      '2',
      '3',
      '1',
      '4',
      '5',
    ]);
  });

  it('puts a row right before its anchor', () => {
    assert.deepEqual(orderAfter(rows, '5', moveToKey(rows, { id: '5', anchorId: '2', type: MoveTypeValues.BEFORE })), [
      '1',
      '5',
      '2',
      '3',
      '4',
    ]);
  });

  it('moves to the very start and the very end', () => {
    assert.deepEqual(orderAfter(rows, '4', moveToKey(rows, { id: '4', anchorId: '1', type: MoveTypeValues.BEFORE })), [
      '4',
      '1',
      '2',
      '3',
      '5',
    ]);
    assert.deepEqual(orderAfter(rows, '1', moveToKey(rows, { id: '1', anchorId: '5', type: MoveTypeValues.AFTER })), [
      '2',
      '3',
      '4',
      '5',
      '1',
    ]);
  });

  it('refuses a move next to itself or with a row outside the scope', () => {
    assert.throws(() => moveToKey(rows, { id: '1', anchorId: '1', type: MoveTypeValues.AFTER }));
    assert.throws(() => moveToKey(rows, { id: '9', anchorId: '1', type: MoveTypeValues.AFTER }));
    assert.throws(() => moveToKey(rows, { id: '1', anchorId: '9', type: MoveTypeValues.BEFORE }));
  });
});
