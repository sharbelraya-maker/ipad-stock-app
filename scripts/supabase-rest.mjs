// Tiny helper for talking to Supabase's REST API from Node (no packages needed).
// Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (the secret key: it bypasses
// Row Level Security, so keep it only in GitHub Secrets / your own computer).

export function config() {
  const url = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!url || !key) {
    console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
    process.exit(1);
  }
  return { url, key };
}

export function headers(key, extra = {}) {
  const h = { apikey: key, 'Content-Type': 'application/json', ...extra };
  // Legacy keys are JWTs and also go in the Authorization header; new sb_secret_ keys don't.
  if (key.startsWith('eyJ')) h.Authorization = `Bearer ${key}`;
  return h;
}

export async function rest(path, { method = 'GET', body, extraHeaders } = {}) {
  const { url, key } = config();
  const res = await fetch(`${url}${path}`, {
    method,
    headers: headers(key, extraHeaders),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : null;
}

/** Reads a whole table, 1,000 rows at a time. */
export async function readAll(table) {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const rows = await rest(`/rest/v1/${table}?select=*&order=id.asc&limit=1000&offset=${offset}`);
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}
