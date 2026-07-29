# Cloudflare Service Spec

Use this template when asking the agent to extend the Cloudflare MCP solution.

## Required Details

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

## Notes

- Keep secrets in Vault.
- Keep non-secret config in Postgres.
- Mutating tools must remain admin-gated when `MCP_ADMIN_AUTH_KEY` is configured.
- Dedicated tools should be added for common workflows, with `cloudflare_api_request` reserved for full API coverage.
