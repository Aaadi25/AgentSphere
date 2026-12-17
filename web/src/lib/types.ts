import type { Role, Status } from './roles';
export interface Membership { org_id: string; name: string; slug: string; role: Role }
export interface Me { user: { id: string; email: string; name: string }; isPlatformAdmin: boolean; memberships: Membership[] }
export interface Project { id: string; key: string; name: string; description: string; status: string; due_date: string | null; created_at: string }
export interface Task { id: string; project_id: string; title: string; description: string; status: Status; priority: 'low' | 'medium' | 'high' | 'urgent'; assignee_id: string | null; created_by: string; due_date: string | null; version: number; updated_at: string }
export interface Member { id: string; name: string; email: string; role: Role }
export interface Page<T> { data: T[]; meta: { page: number; limit: number; total: number } }
export const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
