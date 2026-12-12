import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { conditionDay, conditionDayRange, timelineDays } from './condition-values';

describe('conditionDay', () => {
  it('reads the day of a date or a date-time', () => {
    assert.equal(conditionDay([{ field: 'asOf', operator: 'equals', value: '2026-12-12' }], 'asOf'), '2026-12-12');
    assert.equal(
      conditionDay([{ field: 'asOf', operator: 'equals', value: '2026-12-12T10:00:00Z' }], 'asOf'),
      '2026-12-12',
    );
  });

  it('reads no day from a missing field or an impossible date', () => {
    assert.equal(conditionDay([], 'asOf'), undefined);
    assert.equal(conditionDay([{ field: 'asOf', operator: 'equals', value: '2026-02-30' }], 'asOf'), undefined);
  });
});

describe('conditionDayRange', () => {
  it('reads two days in order', () => {
    const range = conditionDayRange(
      [{ field: 'window', operator: 'between', value: ['2026-11-01', '2027-10-31'] }],
      'window',
    );
    assert.deepEqual(range, { from: '2026-11-01', to: '2027-10-31' });
  });

  it('refuses days out of order, one day, or three', () => {
    const range = (value: string[]) => conditionDayRange([{ field: 'window', operator: 'between', value }], 'window');
    assert.equal(range(['2027-10-31', '2026-11-01']), undefined);
    assert.equal(range(['2026-11-01']), undefined);
    assert.equal(range(['2026-11-01', '2026-11-02', '2026-11-03']), undefined);
  });
});

describe('timelineDays', () => {
  it('falls back to today with no as-of day and to every day with no window', () => {
    assert.deepEqual(timelineDays([], '2026-12-12'), { window: null, asOf: '2026-12-12' });
  });
});
