import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }), useSearchParams: () => new URLSearchParams('next=//evil.com'), usePathname: () => '/orgs/o1/agents' }));
vi.mock('next/link', () => ({ default: ({ href, children, ...r }: any) => <a href={href} {...r}>{children}</a> }));

import { ConflictDialog } from '@/components/ConflictDialog';
import { LoginForm } from '@/components/AuthForms';
import { RoleNav } from '@/components/RoleNav';
import { TaskEditor } from '@/components/TaskEditor';
import * as apiMod from '@/lib/api';
import { allowedStatuses, can, navFor } from '@/lib/roles';
import type { Task } from '@/lib/types';

const task: Task = { id: 't1', project_id: 'p1', title: 'Write docs', description: '', status: 'todo', priority: 'medium', assignee_id: 'u1', created_by: 'u1', due_date: null, version: 3, updated_at: '' };

describe('LoginForm', () => {
  beforeEach(() => { push.mockClear(); vi.restoreAllMocks(); });
  it('validates on the client before sending anything', async () => {
    const f = vi.spyOn(globalThis, 'fetch');
    render(<LoginForm />);
    await userEvent.click(screen.getByRole('button', { name: /log in/i }));
    expect(await screen.findAllByText(/required|valid|at least/i)).not.toHaveLength(0);
    expect(f).not.toHaveBeenCalled();
  });
  it('logs in and ignores an open-redirect next param', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ data: {} }), { status: 200 }));
    render(<LoginForm />);
    await userEvent.type(screen.getByLabelText(/email/i), 'a@b.co');
    await userEvent.type(screen.getByLabelText(/password/i), 'CorrectHorse9!');
    await userEvent.click(screen.getByRole('button', { name: /log in/i }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/orgs'));
  });
  it('shows the server error message on bad credentials', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } }), { status: 401 }));
    render(<LoginForm />);
    await userEvent.type(screen.getByLabelText(/email/i), 'a@b.co');
    await userEvent.type(screen.getByLabelText(/password/i), 'CorrectHorse9!');
    await userEvent.click(screen.getByRole('button', { name: /log in/i }));
    expect(await screen.findByText(/invalid email or password/i)).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });
});

describe('role based navigation', () => {
  const labels = (role: any) => { const { unmount } = render(<RoleNav orgId="o1" role={role} />); const l = screen.getAllByRole('link').map((a) => a.textContent); unmount(); return l; };
  it('owner sees invitations and audit', () => { const l = labels('owner'); expect(l).toContain('Invitations'); expect(l).toContain('Audit log'); });
  it('member sees neither analytics, invitations nor audit', () => { const l = labels('member'); for (const x of ['Analytics', 'Invitations', 'Audit log']) expect(l).not.toContain(x); });
  it('auditor sees audit but not notifications or invitations', () => { const l = labels('auditor'); expect(l).toContain('Audit log'); expect(l).not.toContain('Invitations'); expect(l).not.toContain('Notifications'); });
  it('marks the current page', () => { render(<RoleNav orgId="o1" role="owner" />); expect(screen.getByRole('link', { name: 'Agents & runs' })).toHaveAttribute('aria-current', 'page'); });
  it('permission matrix', () => { expect(can('auditor', 'task:create')).toBe(false); expect(can('member', 'project:write')).toBe(false); expect(can('owner', 'invite')).toBe(true); expect(navFor('member').length).toBeLessThan(navFor('owner').length); });
});

describe('ConflictDialog', () => {
  it('offers three explicit choices and closes on Escape', async () => {
    const [a, b, c] = [vi.fn(), vi.fn(), vi.fn()];
    render(<ConflictDialog mine={{ title: 'Mine' }} theirs={{ ...task, title: 'Theirs' }} onKeepTheirs={a} onApplyMine={b} onClose={c} />);
    expect(screen.getByRole('alertdialog')).toBeInTheDocument(); expect(screen.getByText('Mine')).toBeInTheDocument(); expect(screen.getByText('Theirs')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /use the current/i })); expect(a).toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: /apply my/i })); expect(b).toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'Escape' }); expect(c).toHaveBeenCalled();
  });
});

describe('TaskEditor', () => {
  const members = [{ id: 'u1', name: 'Asha', email: 'a@x.co', role: 'member' }] as any;
  it('only offers status transitions the state machine allows', () => {
    expect(allowedStatuses('todo')).not.toContain('done');
    render(<TaskEditor orgId="o1" task={task} role="owner" userId="u9" members={members} onSaved={() => {}} />);
    const opts = Array.from((screen.getByLabelText('Status') as HTMLSelectElement).options).map((o) => o.value);
    expect(opts).not.toContain('done'); expect(opts).toContain('in_progress');
  });
  it('is read-only for an auditor', () => {
    render(<TaskEditor orgId="o1" task={task} role="auditor" userId="u9" members={members} onSaved={() => {}} />);
    expect(screen.getByLabelText('Title')).toBeDisabled(); expect(screen.queryByRole('button', { name: /save/i })).toBeNull();
  });
  it('sends the version and handles a 409 by showing the comparison, then retries on the fresh version', async () => {
    const theirs = { ...task, title: 'Edited by Bob', version: 4 };
    const spy = vi.spyOn(apiMod, 'api')
      .mockRejectedValueOnce(new apiMod.ApiError(409, 'VERSION_CONFLICT', 'conflict', { current: theirs }))
      .mockResolvedValueOnce({ data: { ...theirs, title: 'Mine', version: 5 } });
    const onSaved = vi.fn();
    render(<TaskEditor orgId="o1" task={task} role="owner" userId="u9" members={members} onSaved={onSaved} />);
    await userEvent.clear(screen.getByLabelText('Title')); await userEvent.type(screen.getByLabelText('Title'), 'Mine');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(spy.mock.calls[0]![1]).toMatchObject({ method: 'PATCH', body: { version: 3, title: 'Mine' } });
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument(); expect(screen.getByText('Edited by Bob')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /apply my/i }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(spy.mock.calls[1]![1]).toMatchObject({ body: { version: 4, title: 'Mine' } });
  });
  it('shows a live-update notice without discarding what the user typed', async () => {
    const { rerender } = render(<TaskEditor orgId="o1" task={task} role="owner" userId="u9" members={members} onSaved={() => {}} />);
    await userEvent.type(screen.getByLabelText('Title'), ' draft');
    rerender(<TaskEditor orgId="o1" task={task} role="owner" userId="u9" members={members} latestVersion={4} onSaved={() => {}} />);
    expect(screen.getByRole('status')).toHaveTextContent(/updated by someone else/i);
    expect(screen.getByLabelText('Title')).toHaveValue('Write docs draft');
  });
});

describe('api client', () => {
  it('parses structured errors', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: { code: 'FORBIDDEN', message: 'No', requestId: 'r1' } }), { status: 403 }));
    await expect(apiMod.api('x')).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN', requestId: 'r1' });
  });
  it('turns a network failure into a friendly error', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fail'));
    await expect(apiMod.api('x')).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  });
  it('redirects to login on 401', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'x' } }), { status: 401 }));
    const assign = vi.fn(); const loc = window.location; Object.defineProperty(window, 'location', { value: { ...loc, pathname: '/orgs/o1', assign }, writable: true });
    await expect(apiMod.api('x')).rejects.toBeInstanceOf(apiMod.ApiError);
    expect(assign).toHaveBeenCalledWith('/login?next=%2Forgs%2Fo1');
    Object.defineProperty(window, 'location', { value: loc, writable: true });
  });
});
