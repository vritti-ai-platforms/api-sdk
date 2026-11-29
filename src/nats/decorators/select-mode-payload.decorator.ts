import { Payload } from '@nestjs/microservices';
import { SelectModePipe, type SelectModes } from '../../select/modes/select-mode.pipe';

// The payload of a NATS select handler with modes, validated against the DTO of the mode it names
export function SelectModePayload(modes: SelectModes): ParameterDecorator {
  return Payload(new SelectModePipe(modes, false));
}
