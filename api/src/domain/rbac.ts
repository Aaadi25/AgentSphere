// Roles: owner, ai_builder, operator (workflow operator), auditor. Platform admin is a user flag (users.is_platform_admin).
// project_manager/member are legacy roles from the base template's sample module, kept so its tests stay valid.
export type Role = 'owner' | 'ai_builder' | 'operator' | 'project_manager' | 'member' | 'auditor';
const LEGACY = ['project:read', 'project:write', 'task:read', 'task:create', 'task:update_any', 'task:update_own', 'comment:create', 'team:write'] as const;
const DOMAIN = ['agent:read', 'agent:write', 'prompt:approve', 'tool:read', 'tool:write', 'knowledge:read', 'knowledge:write', 'execution:run', 'execution:read',
  'approval:decide', 'usage:read', 'billing:manage', 'secret:manage', 'apikey:manage'] as const;
export type Permission = (typeof LEGACY)[number] | (typeof DOMAIN)[number] | 'audit:read' | 'member:manage';
const ALL: Permission[] = [...LEGACY, ...DOMAIN, 'audit:read', 'member:manage'];
const BUILDER: Permission[] = ['agent:read', 'agent:write', 'prompt:approve', 'tool:read', 'tool:write', 'knowledge:read', 'knowledge:write', 'execution:run', 'execution:read', 'usage:read'];
const OPERATOR: Permission[] = ['agent:read', 'tool:read', 'knowledge:read', 'execution:run', 'execution:read', 'approval:decide', 'usage:read'];
export const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  owner: new Set(ALL),
  ai_builder: new Set<Permission>([...BUILDER, 'project:read', 'task:read']),
  operator: new Set<Permission>([...OPERATOR, 'project:read', 'task:read']),
  project_manager: new Set<Permission>(['project:read', 'project:write', 'task:read', 'task:create', 'task:update_any', 'task:update_own', 'comment:create', 'team:write', ...BUILDER]),
  member: new Set<Permission>(['project:read', 'task:read', 'task:create', 'task:update_own', 'comment:create', 'agent:read', 'tool:read', 'knowledge:read', 'execution:read']),
  auditor: new Set<Permission>(['project:read', 'task:read', 'audit:read', 'agent:read', 'tool:read', 'execution:read', 'usage:read']), // strictly read-only
};
export const can = (role: Role, p: Permission) => ROLE_PERMISSIONS[role].has(p);
