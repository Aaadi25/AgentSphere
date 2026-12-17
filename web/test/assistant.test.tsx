import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({ default: ({ href, children, ...r }: any) => <a href={href} {...r}>{children}</a> }));
vi.mock('@/components/OrgContext', () => ({ useOrg: () => ({ orgId: 'o1', orgName: 'O', role: 'owner', userId: 'u1' }) }));
import Assistant from '@/app/orgs/[orgId]/assistant/page';
import * as apiMod from '@/lib/api';
import { parseSSE } from '@/lib/stream';

const wrap = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Assistant /></QueryClientProvider>);
const sse = (events: [string, unknown][]) => new Response(new ReadableStream({ start(c) { for (const [e, d] of events) c.enqueue(new TextEncoder().encode(`event: ${e}\ndata: ${JSON.stringify(d)}\n\n`)); c.close(); } }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
const result = { requestId: 'r1', answer: 'Finalize the budget. [1]', grounded: true, confidence: 0.8, sources: [{ n: 1, type: 'task', id: 't1', taskId: 't1', snippet: 'Quarterly budget review' }], flaggedSources: 0, disclaimer: 'AI-generated from the linked records. Verify.', promptVersion: '1.1.0', provider: 'mock' };

beforeEach(() => { vi.restoreAllMocks(); vi.spyOn(apiMod, 'api').mockImplementation(async (p: string) => (p.endsWith('/ai/status') ? { data: { enabled: true, mock: true, model: 'mock-1' } } : { data: [], meta: {} }) as any); });

describe('assistant', () => {
  it('streams an answer and shows sources with links, the disclaimer and a mock badge', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(sse([['meta', {}], ['token', { text: 'Finalize ' }], ['token', { text: 'the budget. [1]' }], ['done', result]]));
    wrap(); expect(await screen.findByText(/demo model/i)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Question'), 'What is the budget task?'); await userEvent.click(screen.getByRole('button', { name: 'Ask' }));
    expect(await screen.findByText(/Finalize the budget/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Quarterly budget review/ })).toHaveAttribute('href', '/orgs/o1/tasks/t1');
    expect(screen.getByText(/Verify/)).toBeInTheDocument();
  });
  it('shows a safe message when the provider is unavailable and keeps the page usable', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: { code: 'AI_UNAVAILABLE', message: 'x' } }), { status: 503 }));
    wrap(); await userEvent.type(await screen.findByLabelText('Question'), 'anything at all'); await userEvent.click(screen.getByRole('button', { name: 'Ask' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/unavailable right now/i);
    expect(screen.getByLabelText('Question')).toBeEnabled();
  });
  it('lets the user stop a running answer', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((_u, init: any) => new Promise((_res, rej) => { init.signal.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError'))); }));
    wrap(); await userEvent.type(await screen.findByLabelText('Question'), 'long running question'); await userEvent.click(screen.getByRole('button', { name: 'Ask' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(screen.getByText(/\(stopped\)/)).toBeInTheDocument());
  });
  it('hides the assistant when AI is disabled', async () => {
    (apiMod.api as any).mockImplementation(async (p: string) => (p.endsWith('/ai/status') ? { data: { enabled: false, mock: false, model: '' } } : { data: [] }));
    wrap(); expect(await screen.findByText(/turned off/i)).toBeInTheDocument(); expect(screen.queryByLabelText('Question')).toBeNull();
  });
  it('parses SSE frames, keeping partial frames for the next read', () => {
    const a = parseSSE('event: token\ndata: {"text":"hi"}\n\nevent: do'); expect(a.events).toEqual([{ event: 'token', data: { text: 'hi' } }]); expect(a.rest).toBe('event: do');
  });
});
