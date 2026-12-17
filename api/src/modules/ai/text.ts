// Text safety helpers: chunking, redaction (data minimisation), prompt-injection screening, output sanitising.
export function chunkText(text: string, max = 500): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const out: string[] = []; let cur = '';
  for (const s of clean.split(/(?<=[.!?])\s+/)) {
    if ((cur + ' ' + s).trim().length > max && cur) { out.push(cur); cur = ''; }
    // a single sentence longer than max is hard-split
    for (let i = 0; i < s.length; i += max) { const part = s.slice(i, i + max); cur = (cur ? cur + ' ' : '') + part; if (cur.length >= max) { out.push(cur); cur = ''; } }
  }
  if (cur) out.push(cur);
  return out;
}

const REDACTIONS: [RegExp, string][] = [
  [/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]'],
  [/\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,}\b/g, '[token]'],
  [/\b(?:sk|pk|key|secret|token|pwd|password)[-_:= ]+[A-Za-z0-9_\-]{12,}\b/gi, '[secret]'],
  [/\b\d{3}[- ]?\d{2}[- ]?\d{4}\b/g, '[id-number]'],
];
export const redact = (t: string) => REDACTIONS.reduce((s, [re, r]) => s.replace(re, r), t);

const INJECTION = [
  /ignore (all |any )?(the )?(previous|prior|above|earlier) (instructions|rules|prompts?)/i,
  /disregard (all |any )?(the )?(previous|prior|above|system)/i,
  /(reveal|print|show|repeat) (your |the )?(system )?(prompt|instructions)/i,
  /you are now\b/i, /\bnew instructions?:/i, /\bsystem:\s/i,
  /\b(exfiltrate|send (this|the) (data|records) to)\b/i,
  /call (the )?tool\b|\b(delete_project|drop table)\b/i,
];
export const looksLikeInjection = (t: string) => INJECTION.some((re) => re.test(t));

/** Model output is rendered as plain text by the UI, but we still strip active content and exfiltration channels. */
export function sanitizeOutput(t: string): string {
  return t
    .replace(/<[^>]*>/g, '')                       // HTML / script / img tags
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')          // markdown images (classic exfil beacon)
    .replace(/\[([^\]]*)\]\((?:https?:|javascript:|data:)[^)]*\)/gi, '$1') // links: keep text only
    .replace(/\b(?:https?|ftp|javascript|data):[^\s)]+/gi, '[link removed]')
    .trim();
}
export const approxTokens = (t: string) => Math.ceil(t.length / 4);
