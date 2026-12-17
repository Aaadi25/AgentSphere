import type { Config } from 'tailwindcss';
export default { content: ['./src/**/*.{ts,tsx}'], theme: { extend: { colors: { brand: { 50: '#eef2ff', 600: '#4f46e5', 700: '#4338ca' } } } }, plugins: [] } satisfies Config;
