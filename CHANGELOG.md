# Changelog

## Unreleased

- Replaced the template service adapter with a Cloudflare API v4 client.
- Added Vault-backed multi-user Cloudflare token management tools.
- Added Postgres-backed per-user config tools and defaults.
- Added admin-gated mutation enforcement across mutating tools and generic API requests.
- Added Cloudflare schema discovery and query suggestion tools.
- Added dedicated Cloudflare account/zone/DNS tools plus full API coverage through `cloudflare_api_request`.
- Rewrote README for Cloudflare-specific operations and LLM-friendly tool contracts.
