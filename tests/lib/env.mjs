// Settings of the e2e environment, read from tests/e2e.env (test values only).
import { readFileSync } from 'node:fs';

const text = readFileSync(new URL('../e2e.env', import.meta.url), 'utf8');
export const ENV = Object.fromEntries(
  text
    .split(/\r?\n/)
    .filter((l) => /^\w+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);
export const API_URL = `http://127.0.0.1:${ENV.API_PORT}`;
export const ADMIN_URL = `http://localhost:${ENV.ADMIN_PORT}`;
export const STORE_URL = `http://localhost:${ENV.STORE_PORT}`;
export const OWNER = { email: ENV.OWNER_EMAIL, password: ENV.OWNER_PASSWORD };
