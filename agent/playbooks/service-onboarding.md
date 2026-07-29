# Cloudflare MCP Playbook

Use this checklist when extending or maintaining the Cloudflare MCP solution.

## 1. Cloudflare Contract

- Confirm multi-user support is required.
- Define Cloudflare resource scope, endpoints, and dangerous operations.
- Keep `cloudflare_api_request` as the full-coverage escape hatch.
- Define required environment variables and defaults.
- Identify sensitive fields for redaction.
- Define transport expectations (stdio, http, or both).
- Define whether user-scoped configuration is required.
- Define whether user token updates or rotations are required.
- Define whether Cloudflare account, zone, or DNS dedicated tools are needed.

## 2. Configuration

- Add env parsing and validation in `src/config/env.js`.
- Add defaults only for local development-safe values.
- Keep production-sensitive values required.
- Persist secrets in Vault and configuration in Postgres.
- For config persistence, preserve multi-user scope with default user fallback.
- Keep `APP_NAME` as the single naming source for Vault and Postgres paths.
- Document how user-scoped keys override global defaults.

## 3. Service Adapter

- Add or extend the Cloudflare API adapter in `src/services`.
- Encapsulate API/client behavior, docs discovery, and request normalization in the adapter.
- Expose a `healthcheck` or token-verify method when applicable.

## 4. MCP Tool Registration

- Register tools in `src/mcp/server.js`.
- Route read-only operations without admin key.
- Protect mutating operations with `authorizationKey` checks.
- Keep tool responses JSON-serializable and redactable.
- Keep `cloudflare_query_suggestion` and `cloudflare_schema_discovery` updated when endpoints change.

## 5. Runtime Wiring

- Wire adapter construction in `src/index.js`.
- Pass adapter into `createMcpServer` dependencies.
- If HTTP is touched, update `src/http/index.js` and keep auth/limits intact.

## 6. Tests

- Add integration tests under `tests`.
- Cover auth gates for mutating tools.
- Cover redaction behavior for sensitive fields.
- Cover unhappy paths and error responses.
- If HTTP transport is touched, add or maintain transport-level auth behavior tests.
- If the Cloudflare token model is touched, preserve per-user fallback and active-token behavior tests.
- If docs or tool catalogs change, update the discovery and suggestion tests.

## 7. Operations

- Update README tool catalog and environment variable docs.
- If infra changes are required, update compose files and migration assets.
- Preserve Vault Raft persistence in both local and production compose definitions when Vault settings are touched.
- Preserve startup init flow that resolves managed key material before Vault starts (`vault-unseal-key-init`).
- Document an app-only compose path for environments where Vault and Postgres are external services.
- Treat `docker-compose.external.yml` as the supported startup shape for external Vault/Postgres deployments.
- Keep production hardening notes explicit.
