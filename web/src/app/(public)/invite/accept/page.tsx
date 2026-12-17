import { Suspense } from 'react';
import { AcceptInvite } from '@/components/AcceptInvite';
export const metadata = { title: 'Accept invitation' };
export default function Page() { return <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center p-6"><h1 className="mb-6 text-2xl font-bold">Join an organization</h1><Suspense><AcceptInvite /></Suspense></main>; }
