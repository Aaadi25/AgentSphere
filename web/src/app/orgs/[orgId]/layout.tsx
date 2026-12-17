import type { ReactNode } from 'react';
import { OrgShell } from '@/components/OrgShell';
// Server component shell: static, no data. All role-dependent UI lives in the client OrgShell (needs the session).
export default function OrgLayout({ children }: { children: ReactNode }) { return <OrgShell>{children}</OrgShell>; }
