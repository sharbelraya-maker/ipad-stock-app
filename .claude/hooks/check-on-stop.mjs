// Stop hook: before Claude finishes a turn, run `npm run lint && npm run test:sql`.
// - Fails → exit 2: Claude is blocked from stopping and gets the errors to fix.
// - Still failing after one fix round → lets Claude stop, but warns you.
// - Skips when dependencies aren't installed or no code files changed.
import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

async function readStdin() {
  let data = "";
  for await (const chunk of process.stdin) data += chunk;
  return data;
}

const input = JSON.parse((await readStdin()) || "{}");
const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();

// Nothing to check until `npm ci` has run.
const bin = path.join(root, "node_modules", ".bin");
if (!existsSync(path.join(bin, "tsc")) && !existsSync(path.join(bin, "tsc.cmd"))) process.exit(0);

// Skip if no code files changed (planning-only or chat-only turns).
try {
  const changed = execSync("git status --porcelain", { cwd: root, encoding: "utf8" });
  if (!/\.(ts|tsx|js|jsx|mjs|cjs|json|sql)"?\s*$/m.test(changed)) process.exit(0);
} catch {
  // Not a git repo: run the checks anyway.
}

try {
  execSync("npm run lint && npm run test:sql", { cwd: root, encoding: "utf8", stdio: "pipe" });
  process.exit(0);
} catch (e) {
  const out = `${e.stdout ?? ""}${e.stderr ?? ""}`.slice(-6000);

  if (input.stop_hook_active) {
    // Already had one fix round: don't loop forever, warn the user instead.
    console.log(
      JSON.stringify({
        systemMessage: "⚠️ npm run lint / test:sql still failing after an auto-fix attempt. Review before continuing.",
      }),
    );
    process.exit(0);
  }

  process.stderr.write(
    "npm run lint && npm run test:sql failed. Fix the cause before finishing (don't weaken tests, add @ts-ignore, or fix app bugs — log app bugs in docs/TEST-FINDINGS.md):\n\n" +
      out,
  );
  process.exit(2);
}
