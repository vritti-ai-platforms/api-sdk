import { Inject, Injectable } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import { NatsRecordBuilder } from '@nestjs/microservices';
import { toMsgHeaders } from './nats-client.service';

export const NATS_MS_CLIENTS = Symbol('NATS_MS_CLIENTS');

@Injectable()
export class NatsMicroserviceClientService {
  constructor(@Inject(NATS_MS_CLIENTS) private readonly clients: Map<string, ClientProxy>) {}

  // Forwards a message to another microservice with the given context headers, encoded by the caller's codec
  async send<T>(service: string, cmd: string, headers: Record<string, string>, data?: object): Promise<T> {
    const client = this.clients.get(service);
    if (!client) {
      throw new Error(
        `NATS service "${service}" is not registered. Available: [${[...this.clients.keys()].join(', ')}]`,
      );
    }

    const record = new NatsRecordBuilder(data ?? {}).setHeaders(toMsgHeaders(headers)).build();
    return client.send<T>({ cmd }, record).toPromise() as Promise<T>;
  }
}
