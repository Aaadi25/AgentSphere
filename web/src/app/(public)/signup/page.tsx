import { Suspense } from 'react';
import { SignupForm } from '@/components/AuthForms';
export const metadata = { title: 'Sign up' };
export default function Page() {
  return <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center p-6"><h1 className="mb-6 text-2xl font-bold">Create your organization</h1><Suspense><SignupForm /></Suspense></main>;
}
