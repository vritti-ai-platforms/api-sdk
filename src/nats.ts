// NATS + microservice exports — kept out of the main barrel so non-NATS consumers never load @nestjs/microservices

// RPC exception filter (microservice side) — moved out of the main filters barrel
export { RpcProblemExceptionFilter } from './filters/rpc-problem-exception.filter';
export { DiscriminatedPayload } from './nats/decorators/discriminated-payload.decorator';
export { createRpcContextDecorator } from './nats/decorators/rpc-context.decorator';
export { SelectModePayload } from './nats/decorators/select-mode-payload.decorator';
export type {
  ContextResolverFn,
  NatsContextCodec,
  NatsMicroserviceModuleAsyncOptions,
  NatsRootModuleAsyncOptions,
  NatsRootModuleOptions,
  NatsServiceConfig,
} from './nats/index';
export { NatsClientModule } from './nats/nats-client.module';
export { NatsClientService, toMsgHeaders } from './nats/nats-client.service';
export { NatsMicroserviceClientService } from './nats/nats-microservice-client.service';
