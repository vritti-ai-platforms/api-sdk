import type { NatsHeaders } from '../nats/nats-context';

// The database role a request runs as, one per kind of workspace. A service's applyRlsContext sets it beside the
// workspace settings, so a read policy written for one role carries the plain test that workspace applies — a comparison
// an index can serve, where a test covering every workspace is a CASE no index can. The roles cannot log in; the app
// login switches into them without taking on their privileges or policies (runMigrationsAndGrants sets them up)
export const WorkspaceRoleValues = {
  SITE: 'vritti_ws_site',
  PURCHASING_ORG: 'vritti_ws_purchasing_org',
  SITE_GROUP: 'vritti_ws_site_group',
  LEGAL_ENTITY: 'vritti_ws_le',
  ORG: 'vritti_ws_org',
} as const;
export type WorkspaceRole = (typeof WorkspaceRoleValues)[keyof typeof WorkspaceRoleValues];

// The workspace roles, narrowest workspace first — the order workspaceRoleOf picks them in
export const WORKSPACE_ROLES: readonly WorkspaceRole[] = [
  WorkspaceRoleValues.SITE,
  WorkspaceRoleValues.PURCHASING_ORG,
  WorkspaceRoleValues.SITE_GROUP,
  WorkspaceRoleValues.LEGAL_ENTITY,
  WorkspaceRoleValues.ORG,
];

// The role holding every service schema's privileges, which each workspace role takes on
export const WORKSPACE_PRIVILEGES_ROLE = 'vritti_core_rw';

// The role of the request's workspace: the narrowest one its context names. A request carries one workspace and the
// others are blank, so a policy written for a role sees only requests of that workspace
export function workspaceRoleOf(
  context: Partial<Pick<NatsHeaders, 'siteId' | 'purchasingOrgId' | 'siteGroupId' | 'legalEntityId'>>,
): WorkspaceRole {
  if (context.siteId) return WorkspaceRoleValues.SITE;
  if (context.purchasingOrgId) return WorkspaceRoleValues.PURCHASING_ORG;
  if (context.siteGroupId) return WorkspaceRoleValues.SITE_GROUP;
  if (context.legalEntityId) return WorkspaceRoleValues.LEGAL_ENTITY;
  return WorkspaceRoleValues.ORG;
}
