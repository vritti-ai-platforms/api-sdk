import { createParamDecorator, type ExecutionContext, InternalServerErrorException } from '@nestjs/common';
import { NatsContext } from '@nestjs/microservices';
import { type NatsSiteContext, parseNatsHeaders, parseSiteContexts } from '../nats-context';

// Extracts parsed NatsContext from NATS message headers
export const RpcNatsHeaders = createParamDecorator((_data: unknown, ctx: ExecutionContext) => {
  const rpcCtx = ctx.switchToRpc().getContext<NatsContext>();
  return parseNatsHeaders(rpcCtx.getHeaders());
});

// Extracts siteId from NATS headers — throws if missing or empty
export const RpcSiteId = createParamDecorator((_data: unknown, ctx: ExecutionContext): string => {
  const rpcCtx = ctx.switchToRpc().getContext<NatsContext>();
  const headers = parseNatsHeaders(rpcCtx.getHeaders());
  if (!headers?.siteId) throw new InternalServerErrorException('Missing siteId in NATS headers.');
  return headers.siteId;
});

// Extracts the request's legal entity currency from NATS headers (a site request carries its legal entity's) — throws if
// missing or empty
export const RpcLeCurrencyCode = createParamDecorator((_data: unknown, ctx: ExecutionContext): string => {
  const rpcCtx = ctx.switchToRpc().getContext<NatsContext>();
  const headers = parseNatsHeaders(rpcCtx.getHeaders());
  if (!headers?.leCurrencyCode) throw new InternalServerErrorException('Missing leCurrencyCode in NATS headers.');
  return headers.leCurrencyCode;
});

// Extracts the purchasing organization from NATS headers — throws if missing or empty
export const RpcPurchasingOrgId = createParamDecorator((_data: unknown, ctx: ExecutionContext): string => {
  const rpcCtx = ctx.switchToRpc().getContext<NatsContext>();
  const headers = parseNatsHeaders(rpcCtx.getHeaders());
  if (!headers?.purchasingOrgId) throw new InternalServerErrorException('Missing purchasingOrgId in NATS headers.');
  return headers.purchasingOrgId;
});

// Extracts the sites of the request's workspace with their legal entities from NATS headers
export const RpcSiteContexts = createParamDecorator((_data: unknown, ctx: ExecutionContext): NatsSiteContext[] => {
  const rpcCtx = ctx.switchToRpc().getContext<NatsContext>();
  try {
    return parseSiteContexts(parseNatsHeaders(rpcCtx.getHeaders())?.siteContexts);
  } catch (error) {
    throw new InternalServerErrorException(error instanceof Error ? error.message : 'Malformed siteContexts header.');
  }
});
