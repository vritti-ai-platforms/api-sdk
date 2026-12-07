import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WorkspaceRoleValues, workspaceRoleOf } from './workspace-roles';

test('workspaceRoleOf picks the role of the workspace the context names', () => {
  assert.equal(workspaceRoleOf({ siteId: 's1', legalEntityId: 'le' }), WorkspaceRoleValues.SITE);
  assert.equal(workspaceRoleOf({ purchasingOrgId: 'po' }), WorkspaceRoleValues.PURCHASING_ORG);
  assert.equal(workspaceRoleOf({ siteGroupId: 'sg' }), WorkspaceRoleValues.SITE_GROUP);
  assert.equal(workspaceRoleOf({ legalEntityId: 'le' }), WorkspaceRoleValues.LEGAL_ENTITY);
  assert.equal(workspaceRoleOf({}), WorkspaceRoleValues.ORG);
});

test('workspaceRoleOf treats blank workspace headers as absent', () => {
  assert.equal(
    workspaceRoleOf({ siteId: '', purchasingOrgId: '', siteGroupId: '', legalEntityId: '' }),
    WorkspaceRoleValues.ORG,
  );
});
