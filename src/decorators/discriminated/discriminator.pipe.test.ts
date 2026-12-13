import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { Type } from 'class-transformer';
import { Equals, IsNumber, IsString, Min, ValidateNested } from 'class-validator';
import { BadRequestException } from '../../exceptions/bad-request.exception';
import { DiscriminatorPipe } from './discriminator.pipe';

class Note {
  @IsString()
  text!: string;
}

class Manual {
  @Equals('MANUAL')
  replenishment!: 'MANUAL';
}

class ReorderPoint {
  @Equals('REORDER_POINT')
  replenishment!: 'REORDER_POINT';

  @IsNumber()
  @Min(0)
  reorderPoint!: number;

  @ValidateNested()
  @Type(() => Note)
  note!: Note;
}

const subTypes = { MANUAL: Manual, REORDER_POINT: ReorderPoint } as const;
const pipe = (convertTypes = false) =>
  new DiscriminatorPipe({ property: 'replenishment', subTypes, convertTypes, label: 'Invalid Request' });

// The problem a request is refused with
async function refusal(request: Promise<unknown>) {
  try {
    await request;
  } catch (error) {
    assert.ok(error instanceof BadRequestException);
    return error.getResponse() as { label: string; detail: string; errors?: { field: string; message: string }[] };
  }
  return assert.fail('Expected the request to be refused');
}

describe('DiscriminatorPipe', () => {
  it("validates the request against the DTO its field's value names", async () => {
    const dto = await pipe().transform({ replenishment: 'REORDER_POINT', reorderPoint: 5, note: { text: 'x' } });
    assert.ok(dto instanceof ReorderPoint);
    assert.equal(dto.reorderPoint, 5);
  });

  it("refuses a field the named shape doesn't take", async () => {
    const problem = await refusal(pipe().transform({ replenishment: 'MANUAL', reorderPoint: 5 }));
    assert.deepEqual(
      problem.errors?.map((error) => error.field),
      ['reorderPoint'],
    );
  });

  it('requires the field when no value is taken for it, naming the values it may take', async () => {
    const problem = await refusal(pipe().transform({}));
    assert.equal(problem.label, 'Invalid Request');
    assert.deepEqual(problem.errors, [{ field: 'replenishment', message: 'Must be one of MANUAL, REORDER_POINT' }]);
  });

  it('refuses an unknown value and a non-object request', async () => {
    assert.equal((await refusal(pipe().transform({ replenishment: 'toString' }))).errors?.[0]?.field, 'replenishment');
    assert.equal((await refusal(pipe().transform(null))).detail, 'The request must be an object.');
  });

  it('names nested fields by their dotted path', async () => {
    const problem = await refusal(
      pipe().transform({ replenishment: 'REORDER_POINT', reorderPoint: 5, note: { text: 7 } }),
    );
    assert.deepEqual(
      problem.errors?.map((error) => error.field),
      ['note.text'],
    );
  });

  it('takes the fallback value when the field is left out', async () => {
    const withFallback = new DiscriminatorPipe({
      property: 'replenishment',
      subTypes,
      convertTypes: false,
      whenMissing: 'MANUAL',
      label: 'Invalid Request',
    });
    assert.ok((await withFallback.transform({})) instanceof Manual);
  });
});
