// Server-only: where the Express API lives. Browser code never sees this value.
export const apiUrl = () => (process.env.API_URL ?? 'http://localhost:4000').replace(/\/$/, '');
