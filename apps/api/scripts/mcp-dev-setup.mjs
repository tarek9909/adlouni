// Sets up the local MCP connection for testing (never for production):
//   1. makes sure apps/api/.env has MCP_DEV_TOKEN and MCP_DEV_STAFF_EMAIL
//   2. writes the "adlouni" server into .mcp.json at the project root, which Claude Code reads
//   3. with --codex, also adds the server to Codex's own list (~/.codex/config.toml), since Codex
//      does not read .mcp.json; the file is copied to config.toml.before-adlouni first
// The token is never printed. Run again at any time; it keeps an existing token.
//   npm run mcp:setup            (Claude Code)
//   npm run mcp:setup:codex      (Claude Code and Codex)
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const apiDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const rootDir = join(apiDir, '..', '..');
const envFile = join(apiDir, '.env');
const mcpFile = join(rootDir, '.mcp.json');

if (!existsSync(envFile)) {
  console.error('apps/api/.env does not exist yet: copy .env.example to .env first.');
  process.exit(1);
}

let env = readFileSync(envFile, 'utf8');
const read = (key) => env.match(new RegExp(`^${key}=(.*)$`, 'm'))?.[1]?.trim();

if ((read('NODE_ENV') ?? 'development') === 'production') {
  console.error('This .env is for production. The MCP test token must not be used there.');
  process.exit(1);
}

let token = read('MCP_DEV_TOKEN');
if (!token) {
  token = randomBytes(32).toString('base64url');
  const email = read('OWNER_EMAIL') ?? 'owner@adlouni.test';
  env = `${env.replace(/\s*$/, '')}\n\n# MCP endpoint for local testing (see .env.example)\nMCP_DEV_TOKEN=${token}\nMCP_DEV_STAFF_EMAIL=${email}\n`;
  writeFileSync(envFile, env);
  console.log(`apps/api/.env: added MCP_DEV_TOKEN and MCP_DEV_STAFF_EMAIL (${email}). Restart the API to load them.`);
} else {
  console.log('apps/api/.env: MCP_DEV_TOKEN is already set; kept.');
}

const port = read('PORT') ?? '4000';
const config = existsSync(mcpFile) ? JSON.parse(readFileSync(mcpFile, 'utf8')) : {};
config.mcpServers = {
  ...config.mcpServers,
  adlouni: { type: 'http', url: `http://localhost:${port}/mcp`, headers: { Authorization: `Bearer ${token}` } },
};
writeFileSync(mcpFile, `${JSON.stringify(config, null, 2)}\n`);
console.log(`.mcp.json: server "adlouni" points at http://localhost:${port}/mcp. Start a new Claude Code session in this folder and approve it.`);

if (process.argv.includes('--codex')) {
  // CODEX_HOME is Codex's own setting for where its files live
  const codexFile = join(process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'config.toml');
  if (!existsSync(codexFile)) {
    console.error(`Codex settings were not found at ${codexFile}. Open Codex once, then run this again.`);
    process.exit(1);
  }
  const before = readFileSync(codexFile, 'utf8');
  const eol = before.includes('\r\n') ? '\r\n' : '\n';
  // drop an earlier adlouni entry (the table and its sub-tables), keep every other line as it is
  const kept = [];
  let inOurs = false;
  for (const line of before.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) inOurs = /^\s*\[mcp_servers\.adlouni[.\]]/.test(line);
    if (!inOurs) kept.push(line);
  }
  const entry = ['[mcp_servers.adlouni]', `url = "http://localhost:${port}/mcp"`, '', '[mcp_servers.adlouni.http_headers]', `Authorization = "Bearer ${token}"`, ''];
  const backup = `${codexFile}.before-adlouni`;
  if (!existsSync(backup)) writeFileSync(backup, before);
  writeFileSync(codexFile, `${kept.join(eol).replace(/\s*$/, '')}${eol}${eol}${entry.join(eol)}`);
  console.log(`${codexFile}: server "adlouni" added (earlier copy kept at config.toml.before-adlouni). Restart Codex, or start a new Codex session, to load it.`);
}
