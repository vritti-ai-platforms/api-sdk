import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { pgTable, uuid, varchar } from 'drizzle-orm/pg-core';
import { BadRequestException } from '../../exceptions/bad-request.exception';
import { computedAdditional, requestsAdditional } from '../../select/computed-additional';
import type { PrimaryDatabaseService } from '../services/primary-database.service';
import { PrimaryBaseRepository } from './primary-base.repository';

const products = pgTable('products', {
  id: uuid('id').primaryKey(),
  name: varchar('name', { length: 100 }),
});
const items = pgTable('items', {
  id: uuid('id').primaryKey(),
  code: varchar('code', { length: 100 }),
  productId: uuid('product_id'),
});

class ItemsRepository extends PrimaryBaseRepository<typeof items> {}

// Records every statement the repository sends and answers each with the rows `answer` gives it (none by default), as
// arrays in the selected columns' order — how Drizzle reads a select
function recordingRepository(answer: (statement: string) => unknown[][] = () => []) {
  const statements: string[] = [];
  const client = {
    query: async (query: { text: string } | string) => {
      const text = typeof query === 'string' ? query : query.text;
      statements.push(text);
      const rows = answer(text);
      return { rows, fields: [], rowCount: rows.length };
    },
  };
  const database = { drizzleClient: drizzle({ client: client as never }) } as unknown as PrimaryDatabaseService;
  return { repository: new ItemsRepository(database, items), statements };
}

const joinProducts = [{ table: products, on: eq(products.id, items.productId), type: 'inner' as const }];

const id = { default: 'id', allowed: { id: items.id } };
const code = { default: 'code', allowed: { code: items.code } };

describe('PrimaryBaseRepository.findForSelect — search', () => {
  it('searches the label when no searchKeys are given', async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({ value: id, label: code, search: 'abc' });
    assert.match(statements[0] ?? '', /"items"\."code" ilike \$\d/);
    assert.doesNotMatch(statements[0] ?? '', /\bor\b/i);
  });

  it('searches every searchKeys column, including one on a joined table', async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({
      value: id,
      label: { default: 'name', allowed: { name: products.name } },
      search: 'abc',
      searchKeys: ['name', 'code'],
      joins: joinProducts,
    });
    assert.match(statements[0] ?? '', /\(\("products"\."name" ilike \$\d+\) or \("items"\."code" ilike \$\d+\)\)/);
  });

  it('searches an aliased label by its expression, not its alias', async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({
      value: id,
      label: { default: 'full', allowed: { full: sql<string>`upper(${items.code})`.as('full_code') } },
      search: 'abc',
    });
    assert.match(statements[0] ?? '', /where upper\("items"\."code"\) ilike \$\d/);
    assert.doesNotMatch(statements[0] ?? '', /"full_code"/);
  });

  it('adds no search condition without a search term', async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({ value: id, label: code, searchKeys: ['code'] });
    assert.doesNotMatch(statements[0] ?? '', /ilike/);
  });

  it('rejects a searchKeys column that is on neither the table nor its joins', async () => {
    const { repository } = recordingRepository();
    await assert.rejects(
      repository.findForSelect({ value: id, label: code, search: 'abc', searchKeys: ['missing'] }),
      /Search column 'missing' not found/,
    );
  });
});

// The detail a bad request carries
function detailOf(error: unknown): string {
  assert.ok(error instanceof BadRequestException);
  return (error.getResponse() as { detail: string }).detail;
}

describe('PrimaryBaseRepository.findForSelect — field allow-lists', () => {
  const value = { default: 'id', allowed: { id: items.id, code: items.code } };

  it('fills each field from its default when the caller names none', async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({ value, label: code });
    assert.match(statements[0] ?? '', /^select "id", "code" from "items" order by/);
  });

  it('fills a field from the allowed source the caller names', async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({ value, label: code, requested: { valueKey: 'code' } });
    assert.match(statements[0] ?? '', /^select "code", "code" from "items" order by/);
  });

  it('treats an empty key as none', async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({ value, label: code, requested: { valueKey: '' } });
    assert.match(statements[0] ?? '', /^select "id", "code" from "items"/);
  });

  for (const [field, requested] of [
    ['value', { valueKey: 'productId' }],
    ['label', { labelKey: 'id' }],
    ['description', { descriptionKey: 'productId' }],
  ] as const) {
    it(`rejects a ${field} source the select does not allow, naming the ones it does`, async () => {
      const { repository, statements } = recordingRepository();
      await assert.rejects(
        repository.findForSelect({
          value,
          label: code,
          description: { default: null, allowed: { code: items.code } },
          requested,
        }),
        (error: unknown) => {
          assert.match(detailOf(error), new RegExp(`Unknown ${field} '`));
          assert.match(detailOf(error), /this select offers/);
          return true;
        },
      );
      assert.equal(statements.length, 0);
    });
  }

  it('leaves an optional field empty when its default is null, and fills it on request', async () => {
    const description = { default: null, allowed: { code: items.code } };
    const plain = recordingRepository();
    await plain.repository.findForSelect({ value: id, label: code, description });
    assert.match(plain.statements[0] ?? '', /^select "id", "code" from "items"/);

    const described = recordingRepository();
    await described.repository.findForSelect({
      value: id,
      label: code,
      description,
      requested: { descriptionKey: 'code' },
    });
    assert.match(described.statements[0] ?? '', /^select "id", "code", "code" from "items"/);
  });

  it('rejects a description key on a select without a description', async () => {
    const { repository } = recordingRepository();
    await assert.rejects(
      repository.findForSelect({ value: id, label: code, requested: { descriptionKey: 'code' } }),
      (error: unknown) => /no description to choose/.test(detailOf(error)),
    );
  });

  it('does not treat an inherited object key as allowed', async () => {
    const { repository } = recordingRepository();
    await assert.rejects(
      repository.findForSelect({ value: id, label: code, requested: { labelKey: 'toString' } }),
      BadRequestException,
    );
  });

  it('refuses a default that is not among the allowed sources', async () => {
    const { repository } = recordingRepository();
    await assert.rejects(
      repository.findForSelect({ value: { default: 'code', allowed: { id: items.id } }, label: code }),
      /value default 'code' is not among/,
    );
  });

  it('labels from an expression', async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({
      value: id,
      label: { default: 'label', allowed: { label: sql<string>`upper(${items.code})` } },
    });
    assert.match(
      statements[0] ?? '',
      /^select "id", upper\("code"\) from "items" order by upper\("items"\."code"\) asc/,
    );
  });
});

describe('PrimaryBaseRepository.findForSelect — sorts', () => {
  it('sorts by the select order alone when the caller asks for none', async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({ value: id, label: code, orderBy: { code: 'asc' } });
    assert.match(statements[0] ?? '', /order by "items"\."code" asc limit/);
  });

  it('puts the allowed sort the caller asks for before the select order, in the direction asked', async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({
      value: id,
      label: code,
      orderBy: { code: 'asc' },
      allowedOrderBy: { productId: items.productId },
      requested: { orderByKey: 'productId', orderDirection: 'desc' },
    });
    assert.match(statements[0] ?? '', /order by "items"\."product_id" desc, "items"\."code" asc limit/);
  });

  it('rejects a sort the select does not allow', async () => {
    const { repository } = recordingRepository();
    await assert.rejects(
      repository.findForSelect({
        value: id,
        label: code,
        allowedOrderBy: { productId: items.productId },
        requested: { orderByKey: 'id' },
      }),
      (error: unknown) => /Unknown sort 'id'; this select sorts by productId/.test(detailOf(error)),
    );
  });

  it('refuses a distinct select that offers sorts', async () => {
    const { repository } = recordingRepository();
    await assert.rejects(
      repository.findForSelect({
        value: id,
        label: code,
        distinct: true,
        allowedOrderBy: { productId: items.productId },
      }),
      /A distinct select cannot offer sorts/,
    );
  });

  it('rejects any sort on a select that allows none', async () => {
    const { repository } = recordingRepository();
    await assert.rejects(
      repository.findForSelect({ value: id, label: code, requested: { orderByKey: 'code' } }),
      (error: unknown) => /its own order only/.test(detailOf(error)),
    );
  });
});

describe('PrimaryBaseRepository.findForSelect — groupings', () => {
  const byProduct = {
    value: items.productId,
    groups: { table: products, id: products.id, label: products.name },
  };

  it('leaves options ungrouped when the default grouping is null', async () => {
    const { repository, statements } = recordingRepository(() => [['item-1', 'abc']]);
    const result = await repository.findForSelect({
      value: id,
      label: code,
      groupId: { default: null, allowed: { productId: byProduct } },
    });
    assert.equal(statements.length, 1);
    assert.equal(result.groups, undefined);
  });

  it('groups by the grouping the caller names, sorting by group first and naming only the groups on the page', async () => {
    const { repository, statements } = recordingRepository((statement) =>
      statement.includes('from "products"')
        ? [['p-1', 'Tablets']]
        : [
            ['item-1', 'abc', 'p-1'],
            ['item-2', 'abd', 'p-1'],
          ],
    );
    const result = await repository.findForSelect({
      value: id,
      label: code,
      groupId: { default: null, allowed: { productId: byProduct } },
      requested: { groupIdKey: 'productId' },
    });
    assert.match(statements[0] ?? '', /order by "items"\."product_id" asc, "items"\."code" asc/);
    assert.match(statements[1] ?? '', /from "products" where "products"\."id" in \(\$1\)/);
    assert.deepEqual(result.groups, [{ id: 'p-1', name: 'Tablets' }]);
    assert.equal(result.options[0]?.groupId, 'p-1');
  });

  it('keeps only the groups on the page from a fixed list', async () => {
    const { repository } = recordingRepository(() => [['item-1', 'abc', 'B']]);
    const result = await repository.findForSelect({
      value: id,
      label: code,
      groupId: {
        default: 'kind',
        allowed: {
          kind: {
            value: items.code,
            groups: [
              { id: 'A', name: 'Alpha' },
              { id: 'B', name: 'Beta' },
            ],
          },
        },
      },
    });
    assert.deepEqual(result.groups, [{ id: 'B', name: 'Beta' }]);
  });

  it('rejects a grouping the select does not allow', async () => {
    const { repository } = recordingRepository();
    await assert.rejects(
      repository.findForSelect({
        value: id,
        label: code,
        groupId: { default: null, allowed: { productId: byProduct } },
        requested: { groupIdKey: 'code' },
      }),
      (error: unknown) => /Unknown grouping 'code'; this select offers productId/.test(detailOf(error)),
    );
  });

  it('rejects a grouping key on a select without groupings', async () => {
    const { repository } = recordingRepository();
    await assert.rejects(
      repository.findForSelect({ value: id, label: code, requested: { groupIdKey: 'productId' } }),
      BadRequestException,
    );
  });
});

describe('PrimaryBaseRepository.findForSelect — allowed additionals', () => {
  const productJoin = { table: products, on: eq(products.id, items.productId) };
  const allowed = {
    code: items.code,
    codeLength: sql<number>`length(${items.code})`.mapWith(Number),
    productName: { value: products.name, join: productJoin },
    productId: { value: products.id, join: productJoin },
  };

  it('selects only the requested additionals and joins nothing they do not need', async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({
      value: id,
      label: code,
      allowedAdditionals: allowed,
      requested: { additionalKeys: 'code' },
    });
    assert.match(statements[0] ?? '', /^select "id", "code", "code" from "items" order by/);
  });

  it('selects an aliased subquery field as it is, without taking it for a join', async () => {
    const { repository, statements } = recordingRepository();
    const counted = repository['db']
      .select({ productId: products.id, total: sql<number>`count(*)`.as('total') })
      .from(products)
      .groupBy(products.id)
      .as('counted');
    await repository.findForSelect({
      value: id,
      label: code,
      allowedAdditionals: { total: counted.total },
      requested: { additionalKeys: 'total' },
    });
    assert.match(statements[0] ?? '', /"total"/);
  });

  it('selects no additionals and adds no join when none are requested', async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({ value: id, label: code, allowedAdditionals: allowed });
    assert.match(statements[0] ?? '', /^select "id", "code" from "items" order by/);
  });

  it("left-joins a requested additional's table once, however many requested additionals read it", async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({
      value: id,
      label: code,
      allowedAdditionals: allowed,
      requested: { additionalKeys: ['productName', 'productId'] },
    });
    assert.equal(statements[0]?.match(/left join "products"/g)?.length, 1);
    assert.doesNotMatch(statements[0] ?? '', /inner join/);
  });

  it('left-joins a table once when separate join objects of additionals name it', async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({
      value: id,
      label: code,
      allowedAdditionals: {
        productName: { value: products.name, join: { table: products, on: eq(products.id, items.productId) } },
        productId: { value: products.id, join: { table: products, on: eq(products.id, items.productId) } },
      },
      requested: { additionalKeys: ['productName', 'productId'] },
    });
    assert.equal(statements[0]?.match(/join "products"/g)?.length, 1);
  });

  it("adds no left join for an additional whose table the select's own joins already read", async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({
      value: id,
      label: code,
      joins: [{ table: products, on: eq(products.id, items.productId), type: 'inner' }],
      allowedAdditionals: { productName: { value: products.name, join: productJoin } },
      requested: { additionalKeys: 'productName' },
    });
    assert.equal(statements[0]?.match(/join "products"/g)?.length, 1);
    assert.match(statements[0] ?? '', /inner join "products"/);
  });

  it("joins a requested additional's table when resolving picked values too", async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({
      value: id,
      label: code,
      values: 'item-1',
      allowedAdditionals: allowed,
      requested: { additionalKeys: 'productName' },
    });
    assert.match(statements[0] ?? '', /left join "products"/);
  });

  it('returns each requested additional under its key, typed by its definition', async () => {
    const { repository } = recordingRepository(() => [['item-1', 'abc', 3]]);
    const result = await repository.findForSelect({
      value: id,
      label: code,
      allowedAdditionals: allowed,
      requested: { additionalKeys: 'codeLength' },
    });
    const codeLength: number | undefined = result.options[0]?.additionals?.codeLength;
    assert.equal(codeLength, 3);
  });

  it('rejects an additional the select does not allow, naming what it allows', async () => {
    const { repository, statements } = recordingRepository();
    await assert.rejects(
      repository.findForSelect({
        value: id,
        label: code,
        allowedAdditionals: allowed,
        requested: { additionalKeys: 'code,productId,secret' },
      }),
      (error: unknown) => {
        assert.match(detailOf(error), /'secret'/);
        assert.match(detailOf(error), /code, codeLength, productName, productId/);
        return true;
      },
    );
    assert.equal(statements.length, 0);
  });

  it('rejects any additional on a select that allows none', async () => {
    const { repository } = recordingRepository();
    await assert.rejects(
      repository.findForSelect({ value: id, label: code, requested: { additionalKeys: 'code' } }),
      (error: unknown) => /returns no additionals/.test(detailOf(error)),
    );
  });
});

describe('PrimaryBaseRepository.findForSelect — computed additionals', () => {
  const allowed = { code: items.code, price: computedAdditional<{ minor: string } | null>() };

  it('allows a computed additional without selecting anything for it', async () => {
    const { repository, statements } = recordingRepository(() => [['item-1', 'abc', 'abc']]);
    const result = await repository.findForSelect({
      value: id,
      label: code,
      allowedAdditionals: allowed,
      requested: { additionalKeys: 'code,price' },
    });
    assert.match(statements[0] ?? '', /^select "id", "code", "code" from "items" order by/);
    const price: { minor: string } | null | undefined = result.options[0]?.additionals?.price;
    assert.equal(price, undefined);
    assert.deepEqual(result.options[0]?.additionals, { code: 'abc' });
  });

  it('selects the additionals a requested computed additional needs', async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({
      value: id,
      label: code,
      allowedAdditionals: { code: items.code, codeLabel: computedAdditional<string>({ needs: ['code'] }) },
      requested: { additionalKeys: 'codeLabel' },
    });
    assert.match(statements[0] ?? '', /^select "id", "code", "code" from "items" order by/);
  });

  it('refuses a computed additional that needs an additional the select does not allow', async () => {
    const { repository } = recordingRepository();
    await assert.rejects(
      repository.findForSelect({
        value: id,
        label: code,
        allowedAdditionals: { codeLabel: computedAdditional<string>({ needs: ['code'] }) },
        requested: { additionalKeys: 'codeLabel' },
      }),
      /needs 'code', which is not an allowed selected additional/,
    );
  });

  it('recognises a computed additional made by another copy of the module', async () => {
    const { repository, statements } = recordingRepository();
    const foreign = { needs: ['code'], [Symbol.for('@vritti/api-sdk/select/computed-additional')]: true };
    await repository.findForSelect({
      value: id,
      label: code,
      allowedAdditionals: { code: items.code, codeLabel: foreign as never },
      requested: { additionalKeys: 'codeLabel' },
    });
    assert.match(statements[0] ?? '', /^select "id", "code", "code" from "items" order by/);
  });

  it('tells a service whether the request asked for a computed additional', () => {
    assert.equal(requestsAdditional({ additionalKeys: 'code, price' }, 'price'), true);
    assert.equal(requestsAdditional({ additionalKeys: ['code'] }, 'price'), false);
    assert.equal(requestsAdditional({}, 'price'), false);
  });
});

describe('PrimaryBaseRepository.delete', () => {
  it('deletes by ID alone without a where', async () => {
    const { repository, statements } = recordingRepository();
    await assert.rejects(repository.delete('item-1'), /returned no record/);
    assert.match(statements[0] ?? '', /delete from "items" where "items"\."id" = \$1 returning/);
  });

  it('deletes by ID only while the row also matches the where', async () => {
    const { repository, statements } = recordingRepository();
    await assert.rejects(repository.delete('item-1', eq(items.code, 'open')), /returned no record/);
    assert.match(statements[0] ?? '', /where \(\("items"\."id" = \$1\) and \("items"\."code" = \$2\)\) returning/);
  });
});

describe('PrimaryBaseRepository.findAllAndCount', () => {
  const isCount = (statement: string) => statement.startsWith('select count(*)::int');

  it('counts beside the page by default', async () => {
    const { repository, statements } = recordingRepository((statement) =>
      isCount(statement) ? [[7]] : [['item-1', 'A', null]],
    );
    const page = await repository.findAllAndCount({ limit: 1 });
    assert.equal(statements.length, 2);
    assert.ok(statements.some(isCount));
    assert.ok(statements.every((statement) => !statement.includes('over ()')));
    assert.deepEqual(page, { result: [{ id: 'item-1', code: 'A', productId: null }], count: 7 });
  });

  it('counts with the page in one query in window mode, and drops the total from the rows', async () => {
    const { repository, statements } = recordingRepository(() => [
      ['item-1', 'A', null, '12'],
      ['item-2', 'B', null, '12'],
    ]);
    const page = await repository.findAllAndCount({ countMode: 'window', limit: 2 });
    assert.equal(statements.length, 1);
    assert.match(statements[0] ?? '', /count\(\*\) over \(\)/);
    assert.deepEqual(page, {
      result: [
        { id: 'item-1', code: 'A', productId: null },
        { id: 'item-2', code: 'B', productId: null },
      ],
      count: 12,
    });
  });

  it('keeps a custom select and its joins in window mode', async () => {
    const { repository, statements } = recordingRepository(() => [['A', 'Widget', '3']]);
    const page = await repository.findAllAndCount<{ code: string; name: string }>({
      countMode: 'window',
      select: { code: items.code, name: products.name },
      innerJoin: { table: products, on: eq(products.id, items.productId) },
      where: eq(products.name, 'Widget'),
    });
    assert.match(statements[0] ?? '', /inner join "products"/);
    assert.deepEqual(page, { result: [{ code: 'A', name: 'Widget' }], count: 3 });
  });

  it('reports no rows on an empty first page in window mode without counting again', async () => {
    const { repository, statements } = recordingRepository();
    const page = await repository.findAllAndCount({ countMode: 'window', limit: 20 });
    assert.equal(statements.length, 1);
    assert.deepEqual(page, { result: [], count: 0 });
  });

  it('counts on its own for a page past the end in window mode', async () => {
    const { repository, statements } = recordingRepository((statement) => (isCount(statement) ? [[40]] : []));
    const page = await repository.findAllAndCount({ countMode: 'window', limit: 20, offset: 60 });
    assert.equal(statements.length, 2);
    assert.ok(isCount(statements[1] ?? ''));
    assert.deepEqual(page, { result: [], count: 40 });
  });
});
