import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encodeSiteContexts, NATS_HEADER_KEYS, parseNatsHeaders, parseSiteContexts } from './nats-context';

const SITES = [
  { siteId: 's1', legalEntityId: 'le-a', currencyCode: 'INR', timezone: 'Asia/Kolkata' },
  { siteId: 's2', legalEntityId: 'le-b', currencyCode: 'INR', timezone: 'Asia/Kolkata' },
];

test('parseNatsHeaders reads the purchasing organization headers', () => {
  const headers = parseNatsHeaders({
    [NATS_HEADER_KEYS.orgId]: 'org',
    [NATS_HEADER_KEYS.purchasingOrgId]: 'po',
    [NATS_HEADER_KEYS.purchasingGroupIds]: 'g1,g2',
    [NATS_HEADER_KEYS.siteContexts]: encodeSiteContexts(SITES),
  });
  assert.equal(headers?.purchasingOrgId, 'po');
  assert.equal(headers?.purchasingGroupIds, 'g1,g2');
  assert.equal(headers?.purchasingOrgIds, '');
  assert.deepEqual(parseSiteContexts(headers?.siteContexts), SITES);
});

test('site contexts round-trip, and none encode to an absent header', () => {
  assert.deepEqual(parseSiteContexts(encodeSiteContexts(SITES)), SITES);
  assert.equal(encodeSiteContexts([]), '');
  assert.deepEqual(parseSiteContexts(''), []);
  assert.deepEqual(parseSiteContexts(undefined), []);
});

test('site contexts that are not JSON or not a list of site contexts are refused', () => {
  assert.throws(() => parseSiteContexts('[{"siteId":'), /not JSON/);
  assert.throws(() => parseSiteContexts('{"siteId":"s"}'), /not a list of site contexts/);
  assert.throws(() => parseSiteContexts('[{"siteId":"s","legalEntityId":"le"}]'), /not a list of site contexts/);
});
