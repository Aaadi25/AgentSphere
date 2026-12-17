import type { ReactNode } from 'react';
import { AdminShell } from '@/components/AdminShell';
export const metadata = { title: 'Platform admin' };
export default function AdminLayout({ children }: { children: ReactNode }) { return <AdminShell>{children}</AdminShell>; }
