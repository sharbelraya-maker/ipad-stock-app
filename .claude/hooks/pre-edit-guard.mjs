// PreToolUse hook (Edit|MultiEdit|Write|NotebookEdit): blocks edits that break CLAUDE.md rules.
// Exit 2 = blocked; stderr is shown to Claude so it can correct course.
//  1. supabase/migrations/0001_init.sql is shipped: schema changes go in a new 0002_*.sql
//  2. .env* files hold secrets: only .env.example may be edited
import path from "node:path";

async function readStdin() {
  let data = "";
  for await (const chunk of process.stdin) data += chunk;
  return data;
}

const block = (msg) => {
  process.stderr.write(`Blocked by .claude/hooks/pre-edit-guard.mjs: ${msg}\n`);
  process.exit(2);
};

const input = JSON.parse((await readStdin()) || "{}");
const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const file = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
if (!file) process.exit(0);

// Compare normalised paths so D:\ vs /d/ and relative vs absolute forms all match.
const norm = "/" + path.resolve(root, file).replace(/\\/g, "/").toLowerCase().replace(/^\/+/, "");
const base = path.basename(norm);

// 1. The initial migration
if (norm.endsWith("/supabase/migrations/0001_init.sql")) {
  block("0001_init.sql is shipped. Put any schema change in a new supabase/migrations/0002_*.sql (and only for an approved fix).");
}

// 2. Env files, anywhere (inside or outside the repo)
if (base.startsWith(".env") && base !== ".env.example") {
  block(`${base} may hold secrets. Only .env.example may be edited.`);
}

process.exit(0);
