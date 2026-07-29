---
mode: agent
tools: ["codebase", "editFiles", "search", "testFailure"]
description: "Adapt this repository into the Cloudflare MCP solution with env config, Cloudflare API tools, tests, and docs updates."
---

Use the Cloudflare MCP Configurator agent to implement or extend this repository.

Documentation links to treat as source of truth:

- [README.md](README.md)
- [agent/playbooks/service-onboarding.md](agent/playbooks/service-onboarding.md)
- [agent/templates/service-spec.md](agent/templates/service-spec.md)
- [src/config/env.js](src/config/env.js)
- [src/mcp/server.js](src/mcp/server.js)

Collect and use this service spec:

- Cloudflare capability:
- Purpose:
- Base URL / endpoint style:
- Authentication mechanism:
- Read-only operations:
- Mutating operations:
- Sensitive fields:
- Retry/timeouts:
- Transport requirements (stdio/http/both):
- HTTP auth mode (token/oauth2/both):
- Config scope (default user only vs multi-user):
- Token lifecycle or token update requirements:
- Vault token path and read exposure requirements:
- Default account/zone/token config keys:

Implementation requirements:

1. Add or update environment validation in `src/config/env.js`.
2. Add or extend the Cloudflare service adapter in `src/services`.
3. Register tools in `src/mcp/server.js` with `authorizationKey` required for mutating tools.
4. Preserve redaction behavior for sensitive fields.
5. Wire dependencies in `src/index.js` and `src/http/index.js` when applicable.
6. Preserve transport behavior for stdio/http/both when touched.
7. Keep secrets in Vault and configuration data in Postgres unless explicitly requested otherwise.
8. For config-related changes, preserve multi-user scope with default user fallback.
9. For Cloudflare token changes, maintain default-user fallback semantics in Vault token selection.
10. If dedicated Cloudflare token/config/DNS operations are requested, expose them as MCP tools with strict authorization and safe output.
11. Add tests in `tests/*.test.js` for happy path, auth failures, redaction behavior, and transport behavior when touched.
12. Update `README.md` tool catalog and env variable docs.
13. Run `npm test` and report results.
14. If Vault or compose startup is touched, preserve Raft persistence and `vault-unseal-key-init` startup ordering.
15. Keep managed unseal key flow aligned with docs.
16. If the repo supports external Vault/Postgres services, keep the app-only compose path documented and aligned with env requirements.
17. If app naming is configurable, use `APP_NAME` as the single source for derived Vault and Postgres names.

Constraints:

- Keep changes minimal and aligned with repository style.
- Do not weaken auth or redaction safeguards.
- Do not add token update capabilities without authorization controls.
