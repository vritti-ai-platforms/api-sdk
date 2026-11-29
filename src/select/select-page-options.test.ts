import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { selectPageOptions } from './select-page-options';

describe('selectPageOptions', () => {
  it('carries the paging and search through', () => {
    const options = selectPageOptions({
      search: 'tab',
      limit: 20,
      offset: 40,
      values: 'a,b',
      excludeIds: 'c',
      withTotalCount: true,
    });
    assert.equal(options.search, 'tab');
    assert.equal(options.limit, 20);
    assert.equal(options.offset, 40);
    assert.equal(options.values, 'a,b');
    assert.equal(options.excludeIds, 'c');
    assert.equal(options.withTotalCount, true);
  });

  it('carries the keys the caller asked for, for the select allow-lists to judge', () => {
    const options = selectPageOptions({
      valueKey: 'code',
      labelKey: 'name',
      descriptionKey: 'email',
      groupIdKey: 'categoryId',
      additionalKeys: 'cost',
      orderByKey: 'createdAt',
      orderDirection: 'desc',
    });
    assert.deepEqual(options.requested, {
      valueKey: 'code',
      labelKey: 'name',
      descriptionKey: 'email',
      groupIdKey: 'categoryId',
      additionalKeys: 'cost',
      orderByKey: 'createdAt',
      orderDirection: 'desc',
    });
  });
});
