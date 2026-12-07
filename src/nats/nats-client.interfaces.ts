import type { InjectionToken, ModuleMetadata } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

export interface NatsContextCodec<TContext = unknown> {
  encode(context: TContext): Record<string, string>;
  decode(headers: unknown): TContext | null;
}

// Returns null when the request carries no context to send — the caller turns that into an error
export type ContextResolverFn<TContext = unknown> = (request: FastifyRequest) => Promise<TContext | null>;

export interface NatsServiceConfig {
  name: string;
}

export interface NatsModuleBaseOptions {
  natsUrl?: string;
  services: NatsServiceConfig[];
}

export interface NatsRootModuleOptions<TContext = unknown> extends NatsModuleBaseOptions {
  contextResolver: ContextResolverFn<TContext>;
  contextCodec: NatsContextCodec<TContext>;
}

export interface NatsMicroserviceModuleOptions extends NatsModuleBaseOptions {}

export interface NatsRootModuleAsyncOptions<TContext = unknown> {
  imports?: ModuleMetadata['imports'];
  inject?: InjectionToken[];
  // biome-ignore lint/suspicious/noExplicitAny: factory args are resolved by NestJS DI at runtime
  useFactory: (...args: any[]) => Promise<NatsRootModuleOptions<TContext>> | NatsRootModuleOptions<TContext>;
}

export interface NatsMicroserviceModuleAsyncOptions {
  imports?: ModuleMetadata['imports'];
  inject?: InjectionToken[];
  // biome-ignore lint/suspicious/noExplicitAny: factory args are resolved by NestJS DI at runtime
  useFactory: (...args: any[]) => Promise<NatsMicroserviceModuleOptions> | NatsMicroserviceModuleOptions;
}
