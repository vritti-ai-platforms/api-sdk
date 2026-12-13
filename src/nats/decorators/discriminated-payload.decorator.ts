import { Payload } from '@nestjs/microservices';
import { type DiscriminatedSubTypes, DiscriminatorPipe } from '../../decorators/discriminated/discriminator.pipe';

// The payload of a NATS handler whose fields depend on one of them, validated against the DTO that field's value names
export function DiscriminatedPayload(property: string, subTypes: DiscriminatedSubTypes): ParameterDecorator {
  return Payload(new DiscriminatorPipe({ property, subTypes, convertTypes: false, label: 'Invalid Request' }));
}
