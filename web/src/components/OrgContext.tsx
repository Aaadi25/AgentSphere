'use client';
import { createContext, useContext } from 'react';
import type { Role } from '@/lib/roles';
export interface OrgCtx { orgId: string; orgName: string; role: Role; userId: string }
export const OrgContext = createContext<OrgCtx | null>(null);
export const useOrg = () => { const c = useContext(OrgContext); if (!c) throw new Error('useOrg outside OrgShell'); return c; };
