import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { MoveTypeValues } from './move';
import {
  editRule,
  keyForPeriod,
  nextOrderChange,
  orderOn,
  placeRule,
  positionedSegments,
  positionOn,
  previousOrderChange,
  removeRule,
  reorderOverTime,
  type TimelineRule,
} from './timeline';

const rule = (
  id: string,
  ownerId: string,
  key: string | null,
  from: string | null,
  to: string | null,
  kind = key ? 'ALLOWED' : 'BLOCKED',
): TimelineRule => ({
  id,
  ownerId,
  kind,
  key,
  from,
  to,
});
// A, B and C allowed always (A first); B moved first for January only
const example = (): TimelineRule[] => [
  rule('a', 'A', 'a1', null, null),
  rule('b1', 'B', 'a2', null, '2026-12-31'),
  rule('b2', 'B', 'a0', '2027-01-01', '2027-01-31'),
  rule('b3', 'B', 'a2', '2027-02-01', null),
  rule('c', 'C', 'a3', null, null),
];
const ownRules = (rules: TimelineRule[], ownerId: string) =>
  rules
    .filter((r) => r.ownerId === ownerId)
    .sort((x, y) => ((x.from ?? '') < (y.from ?? '') ? -1 : 1))
    .map((r) => `${r.key ?? r.kind} ${r.from ?? '…'}–${r.to ?? '…'}`);

describe('the order on a day', () => {
  it('follows the rules holding then', () => {
    const rules = example();
    assert.deepEqual(orderOn(rules, '2026-12-12'), ['A', 'B', 'C']);
    assert.deepEqual(orderOn(rules, '2027-01-15'), ['B', 'A', 'C']);
    assert.equal(positionOn(rules, 'B', '2027-01-15'), 1);
    assert.equal(positionOn(rules, 'D', '2027-01-15'), null);
  });

  it('ends the day before it next changes', () => {
    assert.equal(nextOrderChange(example(), '2026-12-12'), '2026-12-31');
    assert.equal(nextOrderChange(example(), '2027-02-10'), null);
  });

  it('starts the day it last changed', () => {
    assert.equal(previousOrderChange(example(), '2026-12-12'), null);
    assert.equal(previousOrderChange(example(), '2027-01-15'), '2027-01-01');
    assert.equal(previousOrderChange(example(), '2027-01-01'), '2027-01-01');
    assert.equal(previousOrderChange(example(), '2027-02-10'), '2027-02-01');
  });
});

describe('placeRule and removeRule', () => {
  it('cut only the owner’s own rules around a dated rule', () => {
    const change = placeRule(example(), rule('', 'C', null, '2027-03-01', '2027-04-15', 'BLOCKED'));
    assert.deepEqual(ownRules(change.rules, 'C'), [
      'a3 …–2027-02-28',
      'BLOCKED 2027-03-01–2027-04-15',
      'a3 2027-04-16–…',
    ]);
    assert.deepEqual(ownRules(change.rules, 'A'), ['a1 …–…']);
    assert.equal(change.updates.length, 1);
    assert.equal(change.inserts.length, 2);
    assert.deepEqual(change.deletes, []);
  });

  it('send a newcomer last, and keep an owner’s key in a period it already holds', () => {
    const rules = example();
    assert.equal(keyForPeriod(rules, 'D', '2027-01-01', null), 'a4');
    assert.equal(keyForPeriod(rules, 'B', '2027-01-05', '2027-01-10'), 'a0');
  });

  it('leave a removed rule’s period empty and join what touches', () => {
    const removed = removeRule(example(), 'b2');
    assert.deepEqual(ownRules(removed.rules, 'B'), ['a2 …–2026-12-31', 'a2 2027-02-01–…']);
    assert.deepEqual(orderOn(removed.rules, '2027-01-15'), ['A', 'C']);
  });
});

describe('reorderOverTime', () => {
  it('reorders rules with no start or end without splitting them when the move has neither', () => {
    const rules = [
      rule('a', 'A', 'a0', null, null),
      rule('b', 'B', 'a1', null, null),
      rule('c', 'C', 'a2', null, null),
    ];
    const change = reorderOverTime(rules, {
      ownerId: 'A',
      anchorOwnerId: 'C',
      type: MoveTypeValues.AFTER,
      from: previousOrderChange(rules, '2026-12-12'),
      until: nextOrderChange(rules, '2026-12-12'),
    });
    assert.deepEqual(ownRules(change.rules, 'A'), ['a3 …–…']);
    assert.deepEqual(orderOn(change.rules, '2020-01-01'), ['B', 'C', 'A']);
    assert.deepEqual(
      change.updates.map((r) => r.id),
      ['a'],
    );
    assert.equal(change.inserts.length, 0);
  });

  it('moves from the start until a day, splitting only there', () => {
    const rules = [rule('a', 'A', 'a0', null, null), rule('b', 'B', 'a1', null, null)];
    const change = reorderOverTime(rules, {
      ownerId: 'A',
      anchorOwnerId: 'B',
      type: MoveTypeValues.AFTER,
      from: null,
      until: '2026-12-31',
    });
    assert.deepEqual(ownRules(change.rules, 'A'), ['a2 …–2026-12-31', 'a0 2027-01-01–…']);
  });

  it('changes only the moved owner, with one split where one key fits every period', () => {
    const change = reorderOverTime(example(), {
      ownerId: 'A',
      anchorOwnerId: 'C',
      type: MoveTypeValues.AFTER,
      from: '2026-12-12',
      until: null,
    });
    assert.deepEqual(ownRules(change.rules, 'A'), ['a1 …–2026-12-11', 'a4 2026-12-12–…']);
    assert.deepEqual(ownRules(change.rules, 'B'), ownRules(example(), 'B'));
    assert.deepEqual(orderOn(change.rules, '2026-12-12'), ['B', 'C', 'A']);
    assert.deepEqual(orderOn(change.rules, '2027-01-15'), ['B', 'C', 'A']);
    assert.deepEqual(
      change.updates.map((r) => r.id),
      ['a'],
    );
    assert.equal(change.inserts.length, 1);
  });

  it('stops at the next order change when asked, keeping a later override', () => {
    const rules = example();
    const until = nextOrderChange(rules, '2026-12-12');
    const change = reorderOverTime(rules, {
      ownerId: 'A',
      anchorOwnerId: 'C',
      type: MoveTypeValues.AFTER,
      from: '2026-12-12',
      until,
    });
    assert.deepEqual(orderOn(change.rules, '2026-12-20'), ['B', 'C', 'A']);
    assert.deepEqual(orderOn(change.rules, '2027-01-15'), ['B', 'A', 'C']);
    assert.deepEqual(orderOn(change.rules, '2027-02-10'), ['A', 'B', 'C']);
  });

  it('moves for a single period', () => {
    const change = reorderOverTime(example(), {
      ownerId: 'C',
      anchorOwnerId: 'A',
      type: MoveTypeValues.BEFORE,
      from: '2027-01-01',
      until: '2027-01-31',
    });
    assert.deepEqual(orderOn(change.rules, '2027-01-15'), ['B', 'C', 'A']);
    assert.deepEqual(orderOn(change.rules, '2027-02-10'), ['A', 'B', 'C']);
    assert.equal(ownRules(change.rules, 'C').length, 3);
  });

  it('carries the move through a period where the anchor has no place', () => {
    const blocked = placeRule(example(), rule('', 'C', null, '2027-03-01', '2027-04-15', 'BLOCKED')).rules;
    const withIds = blocked.map((r, index) => ({ ...r, id: r.id ?? `new${index}` }));
    const change = reorderOverTime(withIds, {
      ownerId: 'A',
      anchorOwnerId: 'C',
      type: MoveTypeValues.AFTER,
      from: '2026-12-12',
      until: null,
    });
    assert.deepEqual(ownRules(change.rules, 'A'), ['a1 …–2026-12-11', 'a4 2026-12-12–…']);
    assert.deepEqual(orderOn(change.rules, '2027-03-15'), ['B', 'A']);
  });

  it('keeps the current key when it already fits, writing nothing', () => {
    const change = reorderOverTime(example(), {
      ownerId: 'C',
      anchorOwnerId: 'B',
      type: MoveTypeValues.AFTER,
      from: '2027-02-01',
      until: null,
    });
    assert.deepEqual(change.updates, []);
    assert.deepEqual(change.inserts, []);
    assert.deepEqual(change.deletes, []);
  });
});

describe('positionedSegments', () => {
  it('cuts an owner’s rules where its position changes', () => {
    const pieces = positionedSegments(example(), 'A').map((p) => `${p.position} ${p.from ?? '…'}–${p.to ?? '…'}`);
    assert.deepEqual(pieces, ['1 …–2026-12-31', '2 2027-01-01–2027-01-31', '1 2027-02-01–…']);
  });

  it('keeps a blocked rule whole, without a position', () => {
    const rules = placeRule(example(), rule('', 'C', null, '2027-03-01', '2027-04-15', 'BLOCKED')).rules;
    const pieces = positionedSegments(rules, 'C').map(
      (p) => `${p.position ?? p.rule.kind} ${p.from ?? '…'}–${p.to ?? '…'}`,
    );
    assert.deepEqual(pieces, ['3 …–2027-02-28', 'BLOCKED 2027-03-01–2027-04-15', '3 2027-04-16–…']);
  });
});

describe('editRule', () => {
  it('keeps the rule’s id, so it is written as an update, and cuts the owner’s rule it now overlaps', () => {
    const change = editRule(example(), 'b2', rule('b2', 'B', 'a0', '2027-01-01', '2027-02-15'));
    assert.deepEqual(
      change.updates.map((r) => `${r.id} ${r.from}–${r.to ?? '…'}`),
      ['b2 2027-01-01–2027-02-15', 'b3 2027-02-16–…'],
    );
    assert.deepEqual(ownRules(change.rules, 'B'), ['a2 …–2026-12-31', 'a0 2027-01-01–2027-02-15', 'a2 2027-02-16–…']);
    assert.equal(change.inserts.length, 0);
  });

  it('turns an allowed rule into a blocked one in place', () => {
    const change = editRule(example(), 'c', rule('c', 'C', null, null, null, 'BLOCKED'));
    assert.deepEqual(
      change.updates.map((r) => r.id),
      ['c'],
    );
    assert.deepEqual(orderOn(change.rules, '2027-02-10'), ['A', 'B']);
  });
});
