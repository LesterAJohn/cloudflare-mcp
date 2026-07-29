# Agent Structure

This directory stores Cloudflare MCP playbooks used by the workspace custom agent for keeping this repository aligned with the Cloudflare API integration.

## Contents

- `playbooks/service-onboarding.md`: Checklist for extending the Cloudflare MCP solution.
- `templates/service-spec.md`: Structured input template for describing a Cloudflare workflow or integration request.
- `.github/prompts/adapt-skeleton-service.prompt.md`: Agent-mode prompt for running structured Cloudflare MCP adaptation tasks from chat.

## How It Is Used

The VS Code custom agent at `.github/agents/skeleton-services-mcp.agent.md` uses this material as implementation guidance when asked to:

- Keep the Cloudflare API tool surface aligned with docs and schema discovery
- Preserve Vault-backed multi-user credential storage
- Preserve Postgres-backed per-user configuration
- Keep admin-gated mutation behavior in place for all write operations
- Maintain stdio and HTTP transports with auth and rate-limit protections
- Refresh tool docs, examples, and playbooks when behavior changes
- Add tests for new Cloudflare API coverage and user-token workflows
