// The one place the E2E demo-server port is decided. playwright.config.ts (baseURL, webServer)
// and helpers/db.ts (direct API calls) both import it, so they always target the same server.
// Set E2E_PORT to run against a demo server on another port, e.g. `E2E_PORT=8788 npx playwright test`.
// Playwright workers inherit the environment, so the helpers see the same value as the config.
const raw = process.env.E2E_PORT?.trim();
const port = raw ? Number(raw) : 8787;
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`E2E_PORT must be a port number (1-65535), got "${process.env.E2E_PORT}"`);
}

export const E2E_PORT = port;
export const BASE_URL = `http://localhost:${E2E_PORT}`;
