import { applyDecorators, Query } from '@nestjs/common';
import { ApiExtraModels, ApiQuery } from '@nestjs/swagger';
import { SelectModePipe, type SelectModes } from './select-mode.pipe';

// The query of an HTTP select endpoint with modes, validated against the DTO of the mode it names
export function SelectModeQuery(modes: SelectModes): ParameterDecorator {
  return Query(new SelectModePipe(modes, true));
}

// Documents a moded select endpoint: the mode parameter and each mode's DTO
export function ApiSelectModes(modes: SelectModes): MethodDecorator {
  const names = Object.keys(modes);
  return applyDecorators(
    ApiExtraModels(...Object.values(modes)),
    ApiQuery({
      name: 'mode',
      required: false,
      enum: names,
      description: `The picker mode; ${names[0]} when none. Each mode takes the inputs of its own DTO: ${Object.entries(
        modes,
      )
        .map(([name, dto]) => `${name} → ${dto.name}`)
        .join(', ')}.`,
    }),
  );
}
