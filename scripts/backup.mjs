// Weekly backup: exports every table to JSON and CSV in ./backups/<date>/.
// Run by .github/workflows/backup.yml, which keeps the files for 8 weeks.
// You can also run it on a computer: see README "Backups".
import { mkdirSync, writeFileSync } from 'node:fs';
import { readAll, rest } from './supabase-rest.mjs';

const TABLES = ['shops', 'items', 'movements', 'movement_lines'];
const day = new Date().toISOString().slice(0, 10);
const dir = `backups/${day}`;
mkdirSync(dir, { recursive: true });

function toCSV(rows) {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  const cell = (v) => {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n');
}

const summary = {};
for (const t of TABLES) {
  const rows = await readAll(t);
  writeFileSync(`${dir}/${t}.json`, JSON.stringify(rows, null, 1));
  writeFileSync(`${dir}/${t}.csv`, toCSV(rows));
  summary[t] = rows.length;
  console.log(`${t}: ${rows.length} rows`);
}
writeFileSync(`${dir}/summary.json`, JSON.stringify({ exported_at: new Date().toISOString(), rows: summary }, null, 2));

// Tell the app a backup happened ("Last backup: X days ago").
await rest('/rest/v1/backup_log', {
  method: 'POST',
  body: { source: 'github', owner_id: null },
  extraHeaders: { Prefer: 'return=minimal' },
});
console.log(`Backup written to ${dir}`);
