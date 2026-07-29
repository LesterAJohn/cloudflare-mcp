import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const rootDir = process.cwd();
const externalComposePath = path.join(rootDir, "docker-compose.external.yml");
const readmePath = path.join(rootDir, "README.md");

test("external services compose file exists and targets external Vault/Postgres", () => {
  const compose = fs.readFileSync(externalComposePath, "utf8");

  assert.match(compose, /mcp-http:/);
  assert.match(compose, /POSTGRES_HOST: \$\{POSTGRES_HOST:\?set POSTGRES_HOST for external Postgres\}/);
  assert.match(compose, /VAULT_ADDR: \$\{VAULT_ADDR:\?set VAULT_ADDR for external Vault\}/);
  assert.match(compose, /APP_NAME: \$\{APP_NAME:-cloudflare\}/);
  assert.match(compose, /MCP_SERVER_NAME: cloudflare-mcp/);
  assert.doesNotMatch(compose, /postgres:/);
  assert.doesNotMatch(compose, /vault:/);
});

test("README describes Cloudflare-specific external services mode", () => {
  const readme = fs.readFileSync(readmePath, "utf8");

  assert.match(readme, /Cloudflare MCP/i);
  assert.match(readme, /docker-compose\.external\.yml/);
  assert.match(readme, /External Services Mode/);
  assert.match(readme, /Vault-backed multi-user Cloudflare credentials/i);
  assert.match(readme, /Postgres-backed per-user configuration/i);
});
