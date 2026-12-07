// Pulls the fastify module augmentation into this entry's dts graph — tsup builds each entry in isolation
import '../types/fastify-augmentation';
import { headers as natsHeaders } from '@nats-io/transport-node';
import { Inject, Injectable, Scope } from '@nestjs/common';
import { REQUEST } from '@nestjs/core';
import type { ClientProxy } from '@nestjs/microservices';
import { NatsRecordBuilder } from '@nestjs/microservices';
import type { FastifyRequest } from 'fastify';
import { resolveInjectedRequest } from '../context/resolve-request';
import { NATS_CONTEXT_CODEC, NATS_CONTEXT_RESOLVER } from './constants';
import type { ContextResolverFn, NatsContextCodec } from './nats-client.interfaces';

export const NATS_CLIENTS = Symbol('NATS_CLIENTS');

@Injectable({ scope: Scope.REQUEST })
export class NatsClientService {
  private cachedContext: unknown = null;

  constructor(
    @Inject(REQUEST) private readonly injectedRequest: FastifyRequest,
    @Inject(NATS_CONTEXT_RESOLVER) private readonly contextResolver: ContextResolverFn,
    @Inject(NATS_CONTEXT_CODEC) private readonly contextCodec: NatsContextCodec,
    @Inject(NATS_CLIENTS) private readonly clients: Map<string, ClientProxy>,
  ) {}

  // Unwraps the GraphQL { req, reply } context wrapper so auth is visible across both transports
  private get request(): FastifyRequest {
    return resolveInjectedRequest(this.injectedRequest);
  }

  // Sends a message to a named microservice with the request's context as NATS headers
  async send<T>(service: string, cmd: string, data?: object): Promise<T> {
    const client = this.clients.get(service);
    if (!client) {
      throw new Error(
        `NATS service "${service}" is not registered. Available: [${[...this.clients.keys()].join(', ')}]`,
      );
    }

    if (!this.cachedContext) {
      // The resolver takes the whole request rather than one auth field: which caller kinds
      // exist, and what each contributes, is the consuming server's model — this side only
      // knows that something has to produce headers.
      const context = await this.contextResolver(this.request);
      if (!context) {
        throw new Error('No auth context on request — is the auth guard active for this route?');
      }
      this.cachedContext = context;
    }

    const headers = toMsgHeaders(this.contextCodec.encode(this.cachedContext));
    const record = new NatsRecordBuilder(data ?? {}).setHeaders(headers).build();

    return client.send<T>({ cmd }, record).toPromise() as Promise<T>;
  }
}

// Turns encoded context headers into NATS MsgHdrs, leaving out empty values the receiving side reads as unset anyway
export function toMsgHeaders(encoded: Record<string, string>): import('@nats-io/transport-node').MsgHdrs {
  const hdrs = natsHeaders();
  for (const [key, value] of Object.entries(encoded)) {
    if (value) hdrs.set(key, value);
  }
  return hdrs;
}
