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
  const db = drizzle({ client: client as never });
  const database = { drizzleClient: db } as unknown as PrimaryDatabaseService;
  return { repository: new ItemsRepository(database, items), statements, db };
}

const joinProducts = [{ table: products, on: eq(products.id, items.productId), type: 'inner' as const }];

const id = { default: 'id', allowed: { id: items.id } };
const code = { default: 'code', allowed: { code: items.code } };
const byCode = { default: 'code', allowed: { code: items.code } };

describe('PrimaryBaseRepository.findForSelect — search', () => {
  it('searches the label when no searchKeys are given', async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({ orderBy: byCode, value: id, label: code, search: 'abc' });
    assert.match(statements[0] ?? '', /"items"\."code" ilike \$\d/);
    assert.doesNotMatch(statements[0] ?? '', /\bor\b/i);
  });

  it('searches every searchKeys column, including one on a joined table', async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({
      orderBy: byCode,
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
      orderBy: byCode,
      value: id,
      label: { default: 'full', allowed: { full: sql<string>`upper(${items.code})`.as('full_code') } },
      search: 'abc',
    });
    assert.match(statements[0] ?? '', /where upper\("items"\."code"\) ilike \$\d/);
    assert.doesNotMatch(statements[0] ?? '', /"full_code"/);
  });

  it('adds no search condition without a search term', async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({ orderBy: byCode, value: id, label: code, searchKeys: ['code'] });
    assert.doesNotMatch(statements[0] ?? '', /ilike/);
  });

  it('rejects a searchKeys column that is on neither the table nor its joins', async () => {
    const { repository } = recordingRepository();
    await assert.rejects(
      repository.findForSelect({ orderBy: byCode, value: id, label: code, search: 'abc', searchKeys: ['missing'] }),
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
    await repository.findForSelect({ orderBy: byCode, value, label: code });
    assert.match(statements[0] ?? '', /^select "id", "code" from "items" order by/);
  });

  it('fills a field from the allowed source the caller names', async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({ orderBy: byCode, value, label: code, requested: { valueKey: 'code' } });
    assert.match(statements[0] ?? '', /^select "code", "code" from "items" order by/);
  });

  it('treats an empty key as none', async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({ orderBy: byCode, value, label: code, requested: { valueKey: '' } });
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
          orderBy: byCode,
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
    await plain.repository.findForSelect({ orderBy: byCode, value: id, label: code, description });
    assert.match(plain.statements[0] ?? '', /^select "id", "code" from "items"/);

    const described = recordingRepository();
    await described.repository.findForSelect({
      orderBy: byCode,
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
      repository.findForSelect({ orderBy: byCode, value: id, label: code, requested: { descriptionKey: 'code' } }),
      (error: unknown) => /no description to choose/.test(detailOf(error)),
    );
  });

  it('does not treat an inherited object key as allowed', async () => {
    const { repository } = recordingRepository();
    await assert.rejects(
      repository.findForSelect({ orderBy: byCode, value: id, label: code, requested: { labelKey: 'toString' } }),
      BadRequestException,
    );
  });

  it('refuses a default that is not among the allowed sources', async () => {
    const { repository } = recordingRepository();
    await assert.rejects(
      repository.findForSelect({ orderBy: byCode, value: { default: 'code', allowed: { id: items.id } }, label: code }),
      /value default 'code' is not among/,
    );
  });

  it('labels from an expression', async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({
      orderBy: byCode,
      value: id,
      label: { default: 'label', allowed: { label: sql<string>`upper(${items.code})` } },
    });
    assert.match(statements[0] ?? '', /^select "id", upper\("code"\) from "items" order by "items"\."code" asc/);
  });
});

describe('PrimaryBaseRepository.findForSelect — sorts', () => {
  const sorts = {
    default: 'code',
    allowed: {
      code: items.code,
      product: [items.productId, items.code],
      newest: { by: items.id, direction: 'desc' as const },
    },
  };

  it('sorts by the default sort, then the value, when the caller asks for none', async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({ value: id, label: code, orderBy: sorts });
    assert.match(statements[0] ?? '', /order by "items"\."code" asc, "items"\."id" asc limit/);
  });

  it('sorts by the allowed sort the caller names, every column of it, in the direction asked', async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({
      value: id,
      label: code,
      orderBy: sorts,
      requested: { orderByKey: 'product', orderDirection: 'desc' },
    });
    assert.match(
      statements[0] ?? '',
      /order by "items"\."product_id" desc, "items"\."code" desc, "items"\."id" asc limit/,
    );
  });

  it('keeps the direction a sort column fixes, whatever the caller asks', async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({
      value: id,
      label: code,
      orderBy: sorts,
      requested: { orderByKey: 'newest', orderDirection: 'asc' },
    });
    assert.match(statements[0] ?? '', /order by "items"\."id" desc, "items"\."id" asc limit/);
  });

  it('rejects a sort the select does not allow, naming the ones it does', async () => {
    const { repository } = recordingRepository();
    await assert.rejects(
      repository.findForSelect({ value: id, label: code, orderBy: sorts, requested: { orderByKey: 'price' } }),
      (error: unknown) => /Unknown sort 'price'; this select sorts by code, product, newest/.test(detailOf(error)),
    );
  });

  it('refuses a default sort the select does not allow', async () => {
    const { repository } = recordingRepository();
    await assert.rejects(
      repository.findForSelect({ value: id, label: code, orderBy: { default: 'name', allowed: { code: items.code } } }),
      /The sort default 'name' is not among the select's allowed sorts/,
    );
  });

  it('refuses a distinct select that offers other sorts', async () => {
    const { repository } = recordingRepository();
    await assert.rejects(
      repository.findForSelect({ value: id, label: code, distinct: true, orderBy: sorts }),
      /A distinct select cannot offer other sorts/,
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
      orderBy: byCode,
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
      orderBy: byCode,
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
      orderBy: byCode,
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
        orderBy: byCode,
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
      repository.findForSelect({ orderBy: byCode, value: id, label: code, requested: { groupIdKey: 'productId' } }),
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
      orderBy: byCode,
      value: id,
      label: code,
      additionals: { allowed: allowed },
      requested: { additionalKeys: 'code' },
    });
    assert.match(statements[0] ?? '', /^select "id", "code", "code" from "items" order by/);
  });

  it('selects an aliased subquery field as it is, without taking it for a join', async () => {
    const { repository, statements, db } = recordingRepository();
    const counted = db
      .select({ productId: products.id, total: sql<number>`count(*)`.as('total') })
      .from(products)
      .groupBy(products.id)
      .as('counted');
    await repository.findForSelect({
      orderBy: byCode,
      value: id,
      label: code,
      additionals: { allowed: { total: counted.total } },
      requested: { additionalKeys: 'total' },
    });
    assert.match(statements[0] ?? '', /"total"/);
  });

  it('selects no additionals and adds no join when none are requested', async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({ orderBy: byCode, value: id, label: code, additionals: { allowed: allowed } });
    assert.match(statements[0] ?? '', /^select "id", "code" from "items" order by/);
  });

  it("left-joins a requested additional's table once, however many requested additionals read it", async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({
      orderBy: byCode,
      value: id,
      label: code,
      additionals: { allowed: allowed },
      requested: { additionalKeys: ['productName', 'productId'] },
    });
    assert.equal(statements[0]?.match(/left join "products"/g)?.length, 1);
    assert.doesNotMatch(statements[0] ?? '', /inner join/);
  });

  it('left-joins a table once when separate join objects of additionals name it', async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({
      orderBy: byCode,
      value: id,
      label: code,
      additionals: {
        allowed: {
          productName: { value: products.name, join: { table: products, on: eq(products.id, items.productId) } },
          productId: { value: products.id, join: { table: products, on: eq(products.id, items.productId) } },
        },
      },
      requested: { additionalKeys: ['productName', 'productId'] },
    });
    assert.equal(statements[0]?.match(/join "products"/g)?.length, 1);
  });

  it("adds no left join for an additional whose table the select's own joins already read", async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({
      orderBy: byCode,
      value: id,
      label: code,
      joins: [{ table: products, on: eq(products.id, items.productId), type: 'inner' }],
      additionals: { allowed: { productName: { value: products.name, join: productJoin } } },
      requested: { additionalKeys: 'productName' },
    });
    assert.equal(statements[0]?.match(/join "products"/g)?.length, 1);
    assert.match(statements[0] ?? '', /inner join "products"/);
  });

  it("joins a requested additional's table when resolving picked values too", async () => {
    const { repository, statements } = recordingRepository();
    await repository.findForSelect({
      orderBy: byCode,
      value: id,
      label: code,
      values: 'item-1',
      additionals: { allowed: allowed },
      requested: { additionalKeys: 'productName' },
    });
    assert.match(statements[0] ?? '', /left join "products"/);
  });

  it('returns each requested additional under its key, typed by its definition', async () => {
    const { repository } = recordingRepository(() => [['item-1', 'abc', 3]]);
    const result = await repository.findForSelect({
      orderBy: byCode,
      value: id,
      label: code,
      additionals: { allowed: allowed },
      requested: { additionalKeys: 'codeLength' },
    });
    const codeLength: number | undefined = result.options[0]?.additionals?.codeLength;
    assert.equal(codeLength, 3);
  });

  it('rejects an additional the select does not allow, naming what it allows', async () => {
    const { repository, statements } = recordingRepository();
    await assert.rejects(
      repository.findForSelect({
        orderBy: byCode,
        value: id,
        label: code,
        additionals: { allowed: allowed },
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
      repository.findForSelect({ orderBy: byCode, value: id, label: code, requested: { additionalKeys: 'code' } }),
      (error: unknown) => /returns no additionals/.test(detailOf(error)),
    );
  });
});

describe('PrimaryBaseRepository.findForSelect — computed additionals', () => {
  const allowed = { code: items.code, price: computedAdditional<{ minor: string } | null>() };

  it('allows a computed additional without selecting anything for it', async () => {
    const { repository, statements } = recordingRepository(() => [['item-1', 'abc', 'abc']]);
    const result = await repository.findForSelect({
      orderBy: byCode,
      value: id,
      label: code,
      additionals: { allowed: allowed },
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
      orderBy: byCode,
      value: id,
      label: code,
      additionals: { allowed: { code: items.code, codeLabel: computedAdditional<string>({ needs: ['code'] }) } },
      requested: { additionalKeys: 'codeLabel' },
    });
    assert.match(statements[0] ?? '', /^select "id", "code", "code" from "items" order by/);
  });

  it('refuses a computed additional that needs an additional the select does not allow', async () => {
    const { repository } = recordingRepository();
    await assert.rejects(
      repository.findForSelect({
        orderBy: byCode,
        value: id,
        label: code,
        additionals: { allowed: { codeLabel: computedAdditional<string>({ needs: ['code'] }) } },
        requested: { additionalKeys: 'codeLabel' },
      }),
      /needs 'code', which is not an allowed selected additional/,
    );
  });

  it('recognises a computed additional made by another copy of the module', async () => {
    const { repository, statements } = recordingRepository();
    const foreign = { needs: ['code'], [Symbol.for('@vritti/api-sdk/select/computed-additional')]: true };
    await repository.findForSelect({
      orderBy: byCode,
      value: id,
      label: code,
      additionals: { allowed: { code: items.code, codeLabel: foreign as never } },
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

describe('PrimaryBaseRepository.findForSelect — lateral joins', () => {
  // A product's name read per item row: a lateral subquery may refer to the outer table's columns
  const productOf = (db: ReturnType<typeof recordingRepository>['db']) =>
    db
      .select({ productName: sql<string>`${products.name}`.as('product_name') })
      .from(products)
      .where(eq(products.id, items.productId))
      .as('item_product');

  it('joins a lateral subquery of the select on true, after the joins before it', async () => {
    const { repository, statements, db } = recordingRepository();
    const product = productOf(db);
    await repository.findForSelect({
      value: id,
      label: code,
      orderBy: byCode,
      joins: [{ table: product, on: undefined, lateral: true }],
      additionals: { allowed: { productName: product.productName } },
      requested: { additionalKeys: 'productName' },
    });
    assert.match(
      statements[0] ?? '',
      /left join lateral \(select .* from "products" where .*"items"\."product_id".*\) "item_product" on true/,
    );
  });

  it('joins a lateral subquery an additional reads only when that additional is requested', async () => {
    const asked = recordingRepository();
    const product = productOf(asked.db);
    const config = {
      value: id,
      label: code,
      orderBy: byCode,
      additionals: {
        allowed: {
          productName: { value: product.productName, join: { table: product, on: undefined, lateral: true } },
        },
      },
    };
    await asked.repository.findForSelect({ ...config, requested: { additionalKeys: 'productName' } });
    assert.match(asked.statements[0] ?? '', /left join lateral \(select .*\) "item_product" on true/);
    const notAsked = recordingRepository();
    await notAsked.repository.findForSelect(config);
    assert.doesNotMatch(notAsked.statements[0] ?? '', /lateral/);
  });

  it('inner-joins a lateral subquery when the join says inner', async () => {
    const { repository, statements, db } = recordingRepository();
    const product = productOf(db);
    await repository.findForSelect({
      value: id,
      label: code,
      orderBy: byCode,
      joins: [{ table: product, on: undefined, lateral: true, type: 'inner' }],
    });
    assert.match(statements[0] ?? '', /inner join lateral \(select .*\) "item_product" on true/);
  });
});

describe('PrimaryBaseRepository.findAllAndCount', () => {
  const isCount = (statement: string) => statement.startsWith('select count(*)::int');

  it('joins a lateral subquery on true, for the page and for the count', async () => {
    const { repository, statements, db } = recordingRepository((statement) => (isCount(statement) ? [[1]] : []));
    const product = db
      .select({ productName: sql<string>`${products.name}`.as('product_name') })
      .from(products)
      .where(eq(products.id, items.productId))
      .as('item_product');
    await repository.findAllAndCount({ joins: [{ table: product, on: undefined, lateral: true }], limit: 1 });
    assert.equal(statements.length, 2);
    for (const statement of statements) {
      assert.match(statement, /left join lateral \(select .*"items"\."product_id".*\) "item_product" on true/);
    }
  });

  it('applies joins in the order given, so an inner lateral join can read a table left-joined before it', async () => {
    const { repository, statements, db } = recordingRepository((statement) => (isCount(statement) ? [[1]] : []));
    const named = db
      .select({ upper: sql<string>`upper(${products.name})`.as('upper_name') })
      .from(products)
      .where(eq(products.id, items.productId))
      .as('named');
    await repository.findAllAndCount({
      joins: [
        { table: products, on: eq(products.id, items.productId) },
        { table: named, on: undefined, type: 'inner', lateral: true },
      ],
      limit: 1,
    });
    for (const statement of statements) {
      assert.match(statement, /left join "products" on .* inner join lateral \(select .*\) "named" on true/);
    }
  });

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
      joins: [{ table: products, on: eq(products.id, items.productId), type: 'inner' }],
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
