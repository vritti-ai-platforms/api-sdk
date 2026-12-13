import type { PipeTransform, Type } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { type ValidationError, validate } from 'class-validator';
import { BadRequestException } from '../../exceptions/bad-request.exception';

export type DiscriminatedSubTypes = Readonly<Record<string, Type<object>>>;

export type DiscriminatedOf<TSubTypes extends DiscriminatedSubTypes> = InstanceType<TSubTypes[keyof TSubTypes]>;

export interface DiscriminatorPipeOptions<TSubTypes extends DiscriminatedSubTypes> {
  // The field whose value names the request's shape
  property: string;
  // The DTO of each value the field may take
  subTypes: TSubTypes;
  // Converts values to the DTO's declared types: on where they arrive as text (HTTP), off where they keep their JSON types (NATS)
  convertTypes: boolean;
  // The value taken when the request leaves the field out; without one the field is required
  whenMissing?: keyof TSubTypes & string;
  // The problem's label when the request is refused
  label: string;
}

// Validates a request whose fields depend on one of them: the value of `property` picks the DTO the request is checked
// against, so each shape takes exactly its own fields and anything else is refused
export class DiscriminatorPipe<TSubTypes extends DiscriminatedSubTypes> implements PipeTransform {
  constructor(private readonly options: DiscriminatorPipeOptions<TSubTypes>) {}

  // Returns the request as the DTO its discriminator names, or throws a bad request naming each invalid field
  async transform(value: unknown): Promise<DiscriminatedOf<TSubTypes>> {
    const { property, subTypes, convertTypes, whenMissing, label } = this.options;
    const names = Object.keys(subTypes);
    if (!isRecord(value)) {
      throw new BadRequestException({ label, detail: 'The request must be an object.' });
    }
    const given = value[property];
    const name = typeof given === 'string' && given !== '' ? given : whenMissing;
    const subType = name === undefined ? undefined : new Map(Object.entries(subTypes)).get(name);
    if (!subType) {
      throw new BadRequestException({
        label,
        detail: `Unknown ${property} '${String(given)}'; expected one of ${names.join(', ')}.`,
        errors: [{ field: property, message: `Must be one of ${names.join(', ')}` }],
      });
    }

    const dto = plainToInstance(subType, { ...value, [property]: name }, { enableImplicitConversion: convertTypes });
    const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
    if (errors.length > 0) {
      throw new BadRequestException({
        label,
        detail: 'Please check your input and try again.',
        errors: fieldErrors(errors),
      });
    }
    return dto as DiscriminatedOf<TSubTypes>;
  }
}

// Whether a value is a plain object a DTO can be built from
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// One field error per invalid property, nested ones by their dotted path, each with its first failed constraint
function fieldErrors(errors: ValidationError[], parent?: string): { field: string; message: string }[] {
  return errors.flatMap((error) => {
    const field = parent === undefined ? error.property : `${parent}.${error.property}`;
    const [message] = error.constraints ? Object.values(error.constraints) : [];
    const own = message === undefined ? [] : [{ field, message }];
    return error.children && error.children.length > 0 ? [...own, ...fieldErrors(error.children, field)] : own;
  });
}
