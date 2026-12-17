export type Role = 'owner' | 'ai_builder' | 'operator' | 'project_manager' | 'member' | 'auditor';
export const ROLE_LABEL: Record<Role, string> = { owner: 'Owner', ai_builder: 'AI builder', operator: 'Workflow operator', project_manager: 'Project manager (legacy)', member: 'Team member (legacy)', auditor: 'Auditor' };

export interface NavItem { href: string; label: string; roles: Role[] }
// Navigation differs per role. This is UX only: the Express API enforces every permission server-side.
export const ORG_NAV: NavItem[] = [
  { href: '', label: 'Overview', roles: ['owner', 'ai_builder', 'operator', 'project_manager', 'member', 'auditor'] },
  { href: '/agents', label: 'Agents & runs', roles: ['owner', 'ai_builder', 'operator', 'project_manager', 'member', 'auditor'] },
  { href: '/team', label: 'Teams', roles: ['owner', 'ai_builder', 'operator', 'project_manager', 'member', 'auditor'] },
  { href: '/assistant', label: 'AI assistant', roles: ['owner', 'ai_builder', 'operator', 'project_manager', 'member', 'auditor'] },
  { href: '/analytics', label: 'Analytics', roles: ['owner', 'project_manager', 'auditor'] },
  { href: '/notifications', label: 'Notifications', roles: ['owner', 'project_manager', 'member'] },
  { href: '/invitations', label: 'Invitations', roles: ['owner'] },
  { href: '/audit', label: 'Audit log', roles: ['owner', 'auditor'] },
];
export const navFor = (role: Role) => ORG_NAV.filter((n) => n.roles.includes(role));

type Action = 'project:write' | 'task:create' | 'task:edit_any' | 'task:edit_own' | 'comment' | 'team:write' | 'invite' | 'audit';
const PERMS: Record<Role, Action[]> = {
  owner: ['project:write', 'task:create', 'task:edit_any', 'task:edit_own', 'comment', 'team:write', 'invite', 'audit'],
  project_manager: ['project:write', 'task:create', 'task:edit_any', 'task:edit_own', 'comment', 'team:write'],
  member: ['task:create', 'task:edit_own', 'comment'],
  ai_builder: [],
  operator: [],
  auditor: ['audit'],
};
export const can = (role: Role, a: Action) => PERMS[role].includes(a);

// Mirrors the server-side state machine (api/src/domain/taskStatus.ts)
export const STATUSES = ['todo', 'in_progress', 'in_review', 'blocked', 'done', 'cancelled'] as const;
export type Status = (typeof STATUSES)[number];
export const TRANSITIONS: Record<Status, Status[]> = {
  todo: ['in_progress', 'cancelled', 'blocked'], in_progress: ['todo', 'in_review', 'blocked', 'done', 'cancelled'],
  in_review: ['in_progress', 'done', 'cancelled'], blocked: ['todo', 'in_progress', 'cancelled'], done: ['in_progress'], cancelled: ['todo'],
};
export const allowedStatuses = (from: Status): Status[] => [from, ...TRANSITIONS[from]];
export const label = (s: string) => s.replace(/_/g, ' ');
