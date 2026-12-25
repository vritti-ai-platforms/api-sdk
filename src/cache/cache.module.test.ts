import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CacheModule } from './cache.module';

test('CacheModule stays local to its importer unless asked to be global', () => {
  assert.equal(CacheModule.forRoot({ driver: 'lru' }).global, false);
  assert.equal(CacheModule.forRoot({ driver: 'redis' }).global, false);
  assert.equal(CacheModule.forRootAsync({ useFactory: () => ({ driver: 'lru' }) }).global, false);
});

test('CacheModule registers once for the whole app with global', () => {
  assert.equal(CacheModule.forRoot({ driver: 'lru', global: true }).global, true);
  assert.equal(CacheModule.forRoot({ global: true }).global, true);
  assert.equal(CacheModule.forRootAsync({ global: true, useFactory: () => ({ driver: 'lru' }) }).global, true);
});
