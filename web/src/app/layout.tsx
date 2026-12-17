import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Providers } from '@/components/Providers';
import './globals.css';

export const metadata: Metadata = { title: { default: 'AgentSphere', template: '%s · AgentSphere' }, description: 'Multi-tenant AI agent, knowledge and workflow automation platform.' };
export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en"><body className="bg-slate-50 text-slate-900 antialiased"><Providers>{children}</Providers></body></html>;
}
