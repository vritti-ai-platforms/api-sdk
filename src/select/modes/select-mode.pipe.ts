import type { Type } from '@nestjs/common';
import { DiscriminatorPipe } from '../../decorators/discriminated/discriminator.pipe';
import type { SelectOptionsQueryDto } from '../dto/select-options-query.dto';

export type SelectModes = Readonly<Record<string, Type<SelectOptionsQueryDto & { mode: string }>>>;

export type SelectModeQueryOf<TModes extends SelectModes> = InstanceType<TModes[keyof TModes]>;

// A select request checked against the DTO of the mode it names, the first mode when it names none
export class SelectModePipe<TModes extends SelectModes> extends DiscriminatorPipe<TModes> {
  constructor(modes: TModes, convertTypes: boolean) {
    super({
      property: 'mode',
      subTypes: modes,
      convertTypes,
      whenMissing: Object.keys(modes)[0],
      label: 'Invalid Select Query',
    });
  }
}
