// Daily "keep awake" call: a small real database query so the free Supabase
// project never pauses for inactivity. Run by .github/workflows/keep-alive.yml.
import { rest } from './supabase-rest.mjs';

const items = await rest('/rest/v1/items?select=id&limit=1');
const shops = await rest('/rest/v1/shops?select=id&limit=1');
console.log(`Database is awake (${new Date().toISOString()}). Sample rows: items ${items.length}, shops ${shops.length}.`);
