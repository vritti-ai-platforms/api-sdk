import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { Equals, IsOptional, IsUUID } from 'class-validator';
import { BadRequestException } from '../../exceptions/bad-request.exception';
import { SelectOptionsQueryDto } from '../dto/select-options-query.dto';
import { SelectModePipe } from './select-mode.pipe';

class PlainQuery extends SelectOptionsQueryDto {
  @Equals('plain')
  mode!: 'plain';

  @IsOptional()
  @IsUUID()
  siteId?: string;
}

class PricedQuery extends SelectOptionsQueryDto {
  @Equals('priced')
  mode!: 'priced';

  @IsUUID()
  pricedItemId!: string;
}

const modes = { plain: PlainQuery, priced: PricedQuery } as const;
const itemId = '0195a2b4-7c1e-7d3a-9f00-000000000001';

function problemOf(error: unknown) {
  assert.ok(error instanceof BadRequestException);
  return error.getResponse() as { label?: string; detail: string; errors?: { field: string }[] };
}

describe('SelectModePipe', () => {
  it('uses the first mode when the request names none', async () => {
    const query = await new SelectModePipe(modes, true).transform({ search: 'med' });
    assert.ok(query instanceof PlainQuery);
    assert.equal(query.mode, 'plain');
  });

  it("validates the request against the named mode's DTO", async () => {
    const query = await new SelectModePipe(modes, true).transform({ mode: 'priced', pricedItemId: itemId });
    assert.ok(query instanceof PricedQuery);
    assert.equal(query.mode === 'priced' && query.pricedItemId, itemId);
  });

  it("rejects a mode's missing required input", async () => {
    await assert.rejects(new SelectModePipe(modes, true).transform({ mode: 'priced' }), (error: unknown) => {
      const problem = problemOf(error);
      return (
        problem.label === 'Invalid Select Query' &&
        Boolean(problem.errors?.some((field) => field.field === 'pricedItemId'))
      );
    });
  });

  it('rejects an input that belongs to another mode', async () => {
    await assert.rejects(
      new SelectModePipe(modes, true).transform({ mode: 'plain', pricedItemId: itemId }),
      (error: unknown) => Boolean(problemOf(error).errors?.some((field) => field.field === 'pricedItemId')),
    );
  });

  it('rejects an unknown mode, naming the ones the select offers', async () => {
    await assert.rejects(new SelectModePipe(modes, true).transform({ mode: 'cheap' }), (error: unknown) =>
      /Unknown mode 'cheap'; this select offers plain, priced/.test(problemOf(error).detail),
    );
  });

  it('converts query-string numbers when converting types', async () => {
    const query = await new SelectModePipe(modes, true).transform({ limit: '5' });
    assert.equal(query.limit, 5);
  });
});
