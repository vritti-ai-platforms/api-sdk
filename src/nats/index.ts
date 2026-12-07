export { createRpcContextDecorator } from './decorators/rpc-context.decorator';
export type {
  ContextResolverFn,
  NatsContextCodec,
  NatsMicroserviceModuleAsyncOptions,
  NatsModuleBaseOptions,
  NatsRootModuleAsyncOptions,
  NatsRootModuleOptions,
  NatsServiceConfig,
} from './nats-client.interfaces';
export { NatsClientModule } from './nats-client.module';
export { NatsClientService, toMsgHeaders } from './nats-client.service';
export { NatsMicroserviceClientService } from './nats-microservice-client.service';
