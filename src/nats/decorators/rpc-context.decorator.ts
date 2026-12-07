import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { NatsContext } from '@nestjs/microservices';
import type { NatsContextCodec } from '../nats-client.interfaces';

// Builds a parameter decorator that reads a NATS message's context through the given codec (null when it carries none)
export function createRpcContextDecorator<TContext>(codec: NatsContextCodec<TContext>) {
  return createParamDecorator((_data: unknown, ctx: ExecutionContext): TContext | null =>
    codec.decode(ctx.switchToRpc().getContext<NatsContext>().getHeaders()),
  );
}
