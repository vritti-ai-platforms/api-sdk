import type { PipeTransform, Type } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { type ValidationError, validate } from 'class-validator';
import { BadRequestException } from '../../exceptions/bad-request.exception';
import type { SelectOptionsQueryDto } from '../dto/select-options-query.dto';

export type SelectModes = Readonly<Record<string, Type<SelectOptionsQueryDto & { mode: string }>>>;

export type SelectModeQueryOf<TModes extends SelectModes> = InstanceType<TModes[keyof TModes]>;

export class SelectModePipe<TModes extends SelectModes> implements PipeTransform {
  constructor(
    private readonly modes: TModes,
    private readonly convertTypes: boolean,
  ) {}

  // Returns the request as its mode's DTO, or throws a bad request naming what is wrong
  async transform(value: unknown): Promise<SelectModeQueryOf<TModes>> {
    const request = { ...((value ?? {}) as Record<string, unknown>) };
    const names = Object.keys(this.modes);
    const mode = typeof request.mode === 'string' && request.mode !== '' ? request.mode : names[0];
    const modeDto = new Map(Object.entries(this.modes)).get(mode ?? '');
    if (!mode || !modeDto) {
      throw new BadRequestException(`Unknown mode '${String(request.mode)}'; this select offers ${names.join(', ')}.`);
    }

    const query = plainToInstance(modeDto, { ...request, mode }, { enableImplicitConversion: this.convertTypes });
    const errors = await validate(query, { whitelist: true, forbidNonWhitelisted: true });
    if (errors.length > 0) {
      throw new BadRequestException({
        label: 'Invalid Select Query',
        detail: 'Please check your input and try again.',
        errors: fieldErrors(errors),
      });
    }
    return query as SelectModeQueryOf<TModes>;
  }
}

// One field error per invalid property, carrying its first failed constraint
function fieldErrors(errors: ValidationError[]) {
  return errors.map((error) => ({
    field: error.property,
    message: Object.values(error.constraints ?? {})[0] ?? 'Invalid value',
  }));
}
