import { Suspense } from 'react';
import { LoginForm } from '@/components/AuthForms';
export const metadata = { title: 'Log in' };
export default function Page() {
  return <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center p-6"><h1 className="mb-6 text-2xl font-bold">Log in to App</h1><Suspense><LoginForm /></Suspense></main>;
}
