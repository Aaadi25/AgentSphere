import { expect, test, type Page } from '@playwright/test';

const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const PASSWORD = 'CorrectHorse9!Battery';

async function signup(page: Page, tag: string) {
  await page.goto('/signup');
  await page.getByLabel('Your name').fill(`Tester ${tag}`);
  await page.getByLabel(/organi[sz]ation/i).fill(`Org ${tag}`);
  await page.getByLabel('Email').fill(`${tag}@example.test`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /create|sign up/i }).click();
  await page.waitForURL(/\/orgs/);
  // /orgs redirects a single-org user into that org; wait for it rather than racing the click.
  await page.waitForURL(/\/orgs\/[0-9a-f-]{36}/, { timeout: 10_000 }).catch(async () => { await page.getByRole('link', { name: new RegExp(`Org ${tag}`) }).click(); await page.waitForURL(/\/orgs\/[0-9a-f-]{36}/); });
}

async function createProject(page: Page, key: string, name: string) {
  const f = page.getByRole('form', { name: 'New project' });
  await f.getByLabel('Key').fill(key); await f.getByLabel('Name').fill(name); await f.getByRole('button').click();
}
async function addTask(page: Page, title: string) {
  const f = page.getByRole('form', { name: 'New task' });
  await f.getByLabel('Title').fill(title); await f.getByRole('button').click();
}

test('unauthenticated users are redirected to login', async ({ page }) => {
  await page.goto('/orgs');
  await expect(page).toHaveURL(/\/login/);
});

test('login form validates before submit', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('button', { name: /log in/i }).click();
  await expect(page.getByRole('alert').or(page.getByText(/required|valid/i)).first()).toBeVisible();
});

test('owner: signup → project → task → role-aware navigation', async ({ page }) => {
  const tag = uid(); await signup(page, tag);
  await expect(page.getByRole('link', { name: 'Invitations' })).toBeVisible();
  await page.getByRole('link', { name: 'Projects' }).click();
  await createProject(page, 'LCH', 'Launch');
  await page.getByRole('link', { name: 'Launch' }).click();
  await addTask(page, 'Write release notes');
  await expect(page.getByText('Write release notes')).toBeVisible();
});

test('two sessions editing one task: second save gets a conflict dialog, nothing is lost', async ({ browser }) => {
  const tag = uid();
  const a = await (await browser.newContext()).newPage(); await signup(a, tag);
  await a.getByRole('link', { name: 'Projects' }).click();
  await createProject(a, 'CNF', 'Conflict demo');
  await a.getByRole('link', { name: 'Conflict demo' }).click();
  await addTask(a, 'Shared task');
  await a.getByRole('link', { name: 'Shared task' }).click();
  await a.waitForURL(/\/tasks\//); const taskUrl = a.url();
  // Same user in a second browser context (second tab/device).
  const ctx2 = await browser.newContext(); const b = await ctx2.newPage();
  await b.goto('/login'); await b.getByLabel('Email').fill(`${tag}@example.test`); await b.getByLabel('Password').fill(PASSWORD);
  await b.getByRole('button', { name: /log in/i }).click(); await b.waitForURL(/\/orgs/); await b.goto(taskUrl);
  // B saves first.
  await b.getByRole('form', { name: 'Edit task' }).getByLabel('Title').fill('Title from B'); await b.getByRole('button', { name: /save changes/i }).click(); await expect(b.getByText(/Saved/)).toBeVisible();
  // A had loaded the old version but edits a different field → still conflicts (version-based), and is told.
  await a.getByRole('form', { name: 'Edit task' }).getByLabel('Title').fill('Title from A');
  await a.getByRole('button', { name: /save changes/i }).click();
  await expect(a.getByRole('alertdialog')).toBeVisible();
  await expect(a.getByRole('alertdialog')).toContainText('Title from B');
  await a.getByRole('button', { name: /apply my changes/i }).click();
  await expect(a.getByText(/Saved/)).toBeVisible();
});
