import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { redactObject } from "../services/security.js";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

const TOOL_CATALOG = [
  {
    name: "cloudflare_connection_info",
    category: "read-only",
    risk: "low",
    shouldUseWhen: "You need runtime metadata for transport, auth gating, and Cloudflare connectivity.",
    shouldNotUseWhen: "You already have recent connection metadata and need business data instead.",
    permissionsAndPrerequisites: "No Cloudflare token call is made.",
    environmentSelection: "Reports APP_NAME, default user scope model, and admin auth gate state.",
    parameters: [],
    responseShape: "{ ok, status, data: { server, service } }",
    commonFailures: ["Unexpected runtime metadata serialization error."],
    recommendedSequence: {
      prerequisiteTools: [],
      followUpTools: ["cloudflare_scope_info", "cloudflare_verify_token", "cloudflare_schema_discovery"]
    },
    safetyWarnings: ["Informational only."],
    examples: [{ name: "cloudflare_connection_info", arguments: {} }]
  },
  {
    name: "cloudflare_scope_info",
    category: "read-only",
    risk: "low",
    shouldUseWhen: "You need exact Vault and Postgres scope locations for a user.",
    shouldNotUseWhen: "You do not need scope paths and only need data operations.",
    permissionsAndPrerequisites: "No admin key required.",
    environmentSelection: "Defaults userId to MCP_CONFIG_DEFAULT_USER_ID when omitted.",
    parameters: [
      { name: "userId", type: "string", required: false }
    ],
    responseShape: "{ ok, status, data: { appName, userId, postgres, vault } }",
    commonFailures: ["Unexpected scope-normalization error."],
    recommendedSequence: {
      prerequisiteTools: ["cloudflare_connection_info"],
      followUpTools: ["cloudflare_token_upsert", "cloudflare_config_set", "cloudflare_api_request"]
    },
    safetyWarnings: ["Informational only."],
    examples: [{ name: "cloudflare_scope_info", arguments: { userId: "team-a" } }]
  },
  {
    name: "cloudflare_schema_discovery",
    category: "read-only",
    risk: "low",
    shouldUseWhen: "You need API operation discovery and docs links covering all Cloudflare API categories.",
    shouldNotUseWhen: "You already know exact method/path and are ready to execute.",
    permissionsAndPrerequisites: "Internet access to the docs index URL.",
    environmentSelection: "Uses CLOUDFLARE_API_DOCS_INDEX_URL and cached catalog.",
    parameters: [
      { name: "categoryFilter", type: "string", required: false },
      { name: "actionFilter", type: "string", required: false },
      { name: "limit", type: "integer(1..1000)", required: false },
      { name: "forceRefresh", type: "boolean", required: false }
    ],
    responseShape: "{ ok, status, data: { totalOperations, filteredOperations, operations[] } }",
    commonFailures: ["Docs index fetch failure.", "Unexpected markdown parse change."],
    recommendedSequence: {
      prerequisiteTools: ["cloudflare_connection_info"],
      followUpTools: ["cloudflare_query_suggestion", "cloudflare_api_request"]
    },
    safetyWarnings: ["Discovery only; no API mutations are executed."],
    examples: [{ name: "cloudflare_schema_discovery", arguments: { categoryFilter: "Zones", limit: 20 } }]
  },
  {
    name: "cloudflare_query_suggestion",
    category: "advisory",
    risk: "low",
    shouldUseWhen: "You want a safer tool sequence and parameter hints for a workflow.",
    shouldNotUseWhen: "You are running a known endpoint call directly.",
    permissionsAndPrerequisites: "None.",
    environmentSelection: "Infers mutating behavior from method and operationType.",
    parameters: [
      { name: "intent", type: "string", required: false },
      { name: "operationType", type: "discover|read|mutate|token|config|dns", required: false },
      { name: "method", type: "string", required: false },
      { name: "path", type: "string", required: false },
      { name: "includeExamples", type: "boolean", required: false },
      { name: "includeToolSchemas", type: "boolean", required: false }
    ],
    responseShape: "{ ok, status, data: { summary, recommendedOrder, safetyChecks, toolSchemas? } }",
    commonFailures: ["Unexpected recommendation engine error."],
    recommendedSequence: {
      prerequisiteTools: [],
      followUpTools: ["cloudflare_connection_info", "cloudflare_schema_discovery"]
    },
    safetyWarnings: ["Recommendations do not execute API calls."],
    examples: [{ name: "cloudflare_query_suggestion", arguments: { intent: "rotate user token and update DNS", operationType: "mutate" } }]
  },
  {
    name: "cloudflare_token_upsert",
    category: "mutating",
    risk: "high",
    shouldUseWhen: "You need to create or rotate a per-user Cloudflare credential in Vault.",
    shouldNotUseWhen: "You only need to read token metadata.",
    permissionsAndPrerequisites: "When MCP_ADMIN_AUTH_KEY is set, authorizationKey must match.",
    environmentSelection: "Writes to app/user scoped Vault path.",
    parameters: [
      { name: "userId", type: "string", required: false },
      { name: "tokenId", type: "string", required: false },
      { name: "tokenType", type: "api_token|global_api_key", required: false },
      { name: "apiToken", type: "string", required: false },
      { name: "apiKey", type: "string", required: false },
      { name: "email", type: "string", required: false },
      { name: "setActive", type: "boolean", required: false },
      { name: "notes", type: "string", required: false },
      { name: "authorizationKey", type: "string", required: false }
    ],
    responseShape: "{ ok, status, data: { userId, activeTokenId, token(metadata) } }",
    commonFailures: ["Missing token fields for tokenType.", "Vault write failure.", "Admin auth mismatch."],
    recommendedSequence: {
      prerequisiteTools: ["cloudflare_scope_info"],
      followUpTools: ["cloudflare_token_list", "cloudflare_verify_token"]
    },
    safetyWarnings: ["Credential updates affect live API auth for the selected user scope."],
    examples: [{ name: "cloudflare_token_upsert", arguments: { userId: "team-a", tokenId: "primary", tokenType: "api_token", apiToken: "<token>", setActive: true } }]
  },
  {
    name: "cloudflare_api_request",
    category: "read-only-or-mutating",
    risk: "variable",
    shouldUseWhen: "You need full Cloudflare API coverage beyond dedicated tools.",
    shouldNotUseWhen: "A dedicated tool exists for your operation and safety checks are preferred.",
    permissionsAndPrerequisites: "Requires an active per-user Vault token. Mutating methods require authorizationKey when MCP_ADMIN_AUTH_KEY is set.",
    environmentSelection: "User scope resolves credential and config defaults.",
    parameters: [
      { name: "method", type: "HTTP method", required: true },
      { name: "path", type: "string", required: true },
      { name: "query", type: "object", required: false },
      { name: "body", type: "json", required: false },
      { name: "headers", type: "object<string,string>", required: false },
      { name: "userId", type: "string", required: false },
      { name: "tokenId", type: "string", required: false },
      { name: "authorizationKey", type: "string", required: false }
    ],
    responseShape: "{ ok, status, data: { method, path, status, data } }",
    commonFailures: ["No active token in Vault.", "Cloudflare API 4xx/5xx.", "Admin auth mismatch for mutating methods."],
    recommendedSequence: {
      prerequisiteTools: ["cloudflare_connection_info", "cloudflare_verify_token", "cloudflare_schema_discovery"],
      followUpTools: ["cloudflare_config_set", "cloudflare_query_suggestion"]
    },
    safetyWarnings: ["Mutating calls can alter or delete production resources."],
    examples: [{ name: "cloudflare_api_request", arguments: { method: "GET", path: "/zones" } }]
  }
];

function normalizeMethod(method) {
  return String(method ?? "GET").trim().toUpperCase();
}

function normalizePath(path) {
  const raw = String(path ?? "").trim();
  if (!raw) {
    return "/";
  }
  return raw.startsWith("/") ? raw : `/${raw}`;
}

function isMutatingOperation(method) {
  return MUTATING_METHODS.has(normalizeMethod(method));
}

function inferSignals({ intent = "", operationType = "", path = "", method = "" }) {
  const text = `${intent} ${operationType} ${path} ${method}`.toLowerCase();
  return {
    wantsDiscovery: text.includes("discover") || text.includes("schema") || text.includes("endpoint"),
    wantsTokenOps: text.includes("token") || text.includes("credential") || text.includes("rotate"),
    wantsConfigOps: text.includes("config") || text.includes("default") || text.includes("scope"),
    wantsDnsOps: text.includes("dns") || text.includes("record") || text.includes("zone")
  };
}

function suggestSequence({ intent, operationType, path, method }) {
  const sequence = [
    { tool: "cloudflare_connection_info", reason: "Get runtime scope and auth gate context." },
    { tool: "cloudflare_verify_token", reason: "Validate active user token before operational calls." }
  ];

  const signals = inferSignals({ intent, operationType, path, method });

  if (signals.wantsDiscovery || !path) {
    sequence.push({
      tool: "cloudflare_schema_discovery",
      reason: "Discover Cloudflare API coverage and operation docs links."
    });
  }

  if (signals.wantsTokenOps) {
    sequence.push({
      tool: "cloudflare_token_list",
      reason: "Inspect current user token state before modifications."
    });
  }

  if (signals.wantsConfigOps) {
    sequence.push({
      tool: "cloudflare_config_list",
      reason: "Inspect default account/zone/token config for the current user."
    });
  }

  if (signals.wantsDnsOps) {
    sequence.push({
      tool: "cloudflare_list_dns_records",
      reason: "List current records before create/update/delete actions."
    });
  }

  sequence.push({
    tool: "cloudflare_api_request",
    reason: "Execute covered Cloudflare API call when dedicated tool does not exist."
  });

  return sequence;
}

export function createMcpServer({
  name,
  version,
  serviceClient,
  configStore,
  vaultService,
  allowSensitiveOutput = false
}) {
  const server = new McpServer({ name, version });
  const adminAuthKey = process.env.MCP_ADMIN_AUTH_KEY;
  const appName = String(process.env.APP_NAME ?? "cloudflare").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "-") || "cloudflare";
  const defaultUserId = String(process.env.MCP_CONFIG_DEFAULT_USER_ID ?? "default").trim() || "default";

  if (!serviceClient) {
    throw new Error("serviceClient is required");
  }
  if (!configStore) {
    throw new Error("configStore is required");
  }
  if (!vaultService) {
    throw new Error("vaultService is required");
  }

  function normalizeUser(userId) {
    return String(userId ?? defaultUserId).trim() || defaultUserId;
  }

  function userPathSegment(userId) {
    return normalizeUser(userId).toLowerCase().replace(/[^a-z0-9_-]/g, "-") || "default";
  }

  function getScopeModel(userId = defaultUserId) {
    const resolvedUserId = normalizeUser(userId);
    return {
      appName,
      userId: resolvedUserId,
      userIdPathSegment: userPathSegment(resolvedUserId),
      postgres: {
        tableName: `${appName}_config`,
        primaryKey: ["user_id", "key"],
        scope: "app_and_user"
      },
      vault: {
        cloudflareTokenPath: serviceClient.getUserTokenVaultPath(resolvedUserId),
        httpAuthTokenIndexPath: `${appName}/http/auth/token-index`,
        scope: "app_and_user"
      }
    };
  }

  function asText(value) {
    const redacted = redactObject(value, allowSensitiveOutput);
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(redacted, null, 2)
        }
      ]
    };
  }

  function classifyToolError(error) {
    const status = Number(error?.status ?? error?.statusCode ?? 500);
    const message = error instanceof Error ? error.message : String(error);

    const payload = {
      ok: false,
      status: Number.isFinite(status) ? status : 500,
      error: message
    };

    if (error?.response !== undefined) {
      payload.details = redactObject(error.response, allowSensitiveOutput);
    }

    return payload;
  }

  function withErrorHandling(handler) {
    return async (args) => {
      try {
        return asText(await handler(args));
      } catch (error) {
        return {
          ...asText(classifyToolError(error)),
          isError: true
        };
      }
    };
  }

  function assertAuthorized(authorizationKey) {
    if (!adminAuthKey) {
      return;
    }

    if (!authorizationKey || authorizationKey !== adminAuthKey) {
      const unauthorized = new Error("Unauthorized: invalid authorizationKey for mutating operation");
      unauthorized.status = 401;
      throw unauthorized;
    }
  }

  server.tool(
    "cloudflare_query_suggestion",
    "Suggest a safe Cloudflare MCP tool sequence and return LLM-facing tool schema guidance.",
    {
      intent: z.string().min(1).optional(),
      operationType: z.enum(["discover", "read", "mutate", "token", "config", "dns"]).optional(),
      method: z.string().min(1).optional(),
      path: z.string().min(1).optional(),
      includeExamples: z.boolean().optional(),
      includeToolSchemas: z.boolean().optional()
    },
    withErrorHandling(async ({ intent, operationType, method, path, includeExamples, includeToolSchemas }) => {
      const normalizedMethod = method ? normalizeMethod(method) : "";
      const normalizedPath = path ? normalizePath(path) : "";
      const operationIsMutating =
        isMutatingOperation(normalizedMethod) || String(operationType ?? "").toLowerCase() === "mutate";

      const response = {
        ok: true,
        status: 200,
        data: {
          summary: {
            intent: intent ?? null,
            operationType: operationType ?? null,
            method: normalizedMethod || null,
            path: normalizedPath || null,
            operationIsMutating,
            adminAuthorizationKeyRequired: Boolean(adminAuthKey) && operationIsMutating
          },
          recommendedOrder: suggestSequence({
            intent: intent ?? "",
            operationType: operationType ?? "",
            path: normalizedPath,
            method: normalizedMethod
          }),
          safetyChecks: [
            "Start with cloudflare_connection_info and cloudflare_verify_token.",
            "Use cloudflare_schema_discovery before generic calls if path is uncertain.",
            "For mutating operations, confirm target account/zone/resource IDs.",
            "Provide authorizationKey when MCP_ADMIN_AUTH_KEY is configured."
          ]
        }
      };

      if (includeToolSchemas !== false) {
        response.data.toolSchemas = TOOL_CATALOG;
      }

      if (includeExamples !== false) {
        response.data.examples = {
          read: {
            name: "cloudflare_api_request",
            arguments: {
              method: "GET",
              path: "/zones",
              userId: "default"
            }
          },
          mutate: {
            name: "cloudflare_create_dns_record",
            arguments: {
              userId: "default",
              zoneId: "<zone-id>",
              record: {
                type: "A",
                name: "app.example.com",
                content: "203.0.113.10",
                ttl: 300,
                proxied: false
              },
              authorizationKey: "<admin-key-if-required>"
            }
          }
        };
      }

      return response;
    })
  );

  server.tool(
    "cloudflare_schema_discovery",
    "Fetch and filter Cloudflare API docs index catalog for query suggestions and schema discovery.",
    {
      categoryFilter: z.string().min(1).optional(),
      actionFilter: z.string().min(1).optional(),
      limit: z.number().int().min(1).max(1000).optional(),
      forceRefresh: z.boolean().optional()
    },
    withErrorHandling(async ({ categoryFilter, actionFilter, limit, forceRefresh }) => {
      const catalog = await serviceClient.getApiDocsCatalog({ forceRefresh: forceRefresh === true });
      const categoryNeedle = String(categoryFilter ?? "").trim().toLowerCase();
      const actionNeedle = String(actionFilter ?? "").trim().toLowerCase();

      const filtered = catalog.operations.filter((entry) => {
        const categoryMatch = categoryNeedle ? entry.category.toLowerCase().includes(categoryNeedle) : true;
        const actionMatch = actionNeedle ? entry.action.toLowerCase().includes(actionNeedle) : true;
        return categoryMatch && actionMatch;
      });

      return {
        ok: true,
        status: 200,
        data: {
          generatedAt: catalog.generatedAt,
          docsIndexUrl: catalog.docsIndexUrl,
          totalOperations: catalog.totalOperations,
          filteredOperations: filtered.length,
          operations: typeof limit === "number" ? filtered.slice(0, limit) : filtered,
          coverageNote:
            "cloudflare_api_request supports all documented Cloudflare endpoints via method/path while dedicated tools cover common DNS and account workflows."
        }
      };
    })
  );

  server.tool(
    "cloudflare_connection_info",
    "Return MCP server metadata and Cloudflare API connectivity details.",
    {},
    withErrorHandling(async () => ({
      ok: true,
      status: 200,
      data: {
        server: {
          name,
          version,
          adminAuthConfigured: Boolean(adminAuthKey),
          scopeModel: getScopeModel()
        },
        service: serviceClient.getConnectionInfo()
      }
    }))
  );

  server.tool(
    "cloudflare_scope_info",
    "Return app/user scoping metadata for Vault token paths and Postgres config rows.",
    {
      userId: z.string().min(1).optional()
    },
    withErrorHandling(async ({ userId }) => ({
      ok: true,
      status: 200,
      data: getScopeModel(userId)
    }))
  );

  server.tool(
    "cloudflare_token_list",
    "List Cloudflare token metadata for a user from Vault (secrets remain redacted).",
    {
      userId: z.string().min(1).optional()
    },
    withErrorHandling(async ({ userId }) => ({
      ok: true,
      status: 200,
      data: await serviceClient.listUserTokens(normalizeUser(userId))
    }))
  );

  server.tool(
    "cloudflare_token_upsert",
    "Create or rotate a user-scoped Cloudflare credential in Vault.",
    {
      userId: z.string().min(1).optional(),
      tokenId: z.string().min(1).optional(),
      tokenType: z.enum(["api_token", "global_api_key"]).optional(),
      apiToken: z.string().min(1).optional(),
      apiKey: z.string().min(1).optional(),
      email: z.string().min(1).optional(),
      setActive: z.boolean().optional(),
      notes: z.string().optional(),
      authorizationKey: z.string().min(1).optional()
    },
    withErrorHandling(async (args) => {
      assertAuthorized(args.authorizationKey);
      return {
        ok: true,
        status: 200,
        data: await serviceClient.upsertUserToken({
          userId: normalizeUser(args.userId),
          tokenId: args.tokenId,
          tokenType: args.tokenType,
          apiToken: args.apiToken,
          apiKey: args.apiKey,
          email: args.email,
          setActive: args.setActive !== false,
          notes: args.notes
        })
      };
    })
  );

  server.tool(
    "cloudflare_token_set_active",
    "Set the active Cloudflare token id for a user scope.",
    {
      userId: z.string().min(1).optional(),
      tokenId: z.string().min(1),
      authorizationKey: z.string().min(1).optional()
    },
    withErrorHandling(async ({ userId, tokenId, authorizationKey }) => {
      assertAuthorized(authorizationKey);
      return {
        ok: true,
        status: 200,
        data: await serviceClient.setActiveUserToken({
          userId: normalizeUser(userId),
          tokenId
        })
      };
    })
  );

  server.tool(
    "cloudflare_token_delete",
    "Delete a user-scoped Cloudflare token from Vault.",
    {
      userId: z.string().min(1).optional(),
      tokenId: z.string().min(1),
      authorizationKey: z.string().min(1).optional()
    },
    withErrorHandling(async ({ userId, tokenId, authorizationKey }) => {
      assertAuthorized(authorizationKey);
      return {
        ok: true,
        status: 200,
        data: await serviceClient.deleteUserToken({
          userId: normalizeUser(userId),
          tokenId
        })
      };
    })
  );

  server.tool(
    "cloudflare_config_list",
    "List Postgres-persisted user config values (account/zone/token defaults and custom keys).",
    {
      userId: z.string().min(1).optional(),
      prefix: z.string().optional()
    },
    withErrorHandling(async ({ userId, prefix }) => ({
      ok: true,
      status: 200,
      data: {
        userId: normalizeUser(userId),
        configs: await configStore.listConfigs(prefix, normalizeUser(userId))
      }
    }))
  );

  server.tool(
    "cloudflare_config_get",
    "Get a specific Postgres-persisted user config key.",
    {
      userId: z.string().min(1).optional(),
      key: z.string().min(1)
    },
    withErrorHandling(async ({ userId, key }) => ({
      ok: true,
      status: 200,
      data: await configStore.getConfig(key, normalizeUser(userId))
    }))
  );

  server.tool(
    "cloudflare_config_set",
    "Set a Postgres-persisted user config key/value.",
    {
      userId: z.string().min(1).optional(),
      key: z.string().min(1),
      value: z.unknown(),
      authorizationKey: z.string().min(1).optional()
    },
    withErrorHandling(async ({ userId, key, value, authorizationKey }) => {
      assertAuthorized(authorizationKey);
      return {
        ok: true,
        status: 200,
        data: await configStore.setConfig(key, value, normalizeUser(userId))
      };
    })
  );

  server.tool(
    "cloudflare_config_delete",
    "Delete a Postgres-persisted user config key.",
    {
      userId: z.string().min(1).optional(),
      key: z.string().min(1),
      authorizationKey: z.string().min(1).optional()
    },
    withErrorHandling(async ({ userId, key, authorizationKey }) => {
      assertAuthorized(authorizationKey);
      return {
        ok: true,
        status: 200,
        data: {
          deleted: await configStore.deleteConfig(key, normalizeUser(userId))
        }
      };
    })
  );

  server.tool(
    "cloudflare_verify_token",
    "Verify the active or selected user Cloudflare token against /user/tokens/verify.",
    {
      userId: z.string().min(1).optional(),
      tokenId: z.string().min(1).optional()
    },
    withErrorHandling(async ({ userId, tokenId }) => ({
      ok: true,
      status: 200,
      data: await serviceClient.verifyToken({
        userId: normalizeUser(userId),
        tokenId
      })
    }))
  );

  server.tool(
    "cloudflare_list_accounts",
    "List Cloudflare accounts visible to the selected user token.",
    {
      userId: z.string().min(1).optional(),
      tokenId: z.string().min(1).optional(),
      page: z.number().int().positive().optional(),
      perPage: z.number().int().positive().max(500).optional()
    },
    withErrorHandling(async ({ userId, tokenId, page, perPage }) => ({
      ok: true,
      status: 200,
      data: await serviceClient.listAccounts({
        userId: normalizeUser(userId),
        tokenId,
        page,
        perPage
      })
    }))
  );

  server.tool(
    "cloudflare_list_zones",
    "List Cloudflare zones with optional account/name filters.",
    {
      userId: z.string().min(1).optional(),
      tokenId: z.string().min(1).optional(),
      accountId: z.string().min(1).optional(),
      name: z.string().min(1).optional(),
      page: z.number().int().positive().optional(),
      perPage: z.number().int().positive().max(500).optional()
    },
    withErrorHandling(async ({ userId, tokenId, accountId, name, page, perPage }) => ({
      ok: true,
      status: 200,
      data: await serviceClient.listZones({
        userId: normalizeUser(userId),
        tokenId,
        accountId,
        name,
        page,
        perPage
      })
    }))
  );

  server.tool(
    "cloudflare_list_dns_records",
    "List DNS records for a zone (zoneId or user default zone config).",
    {
      userId: z.string().min(1).optional(),
      tokenId: z.string().min(1).optional(),
      zoneId: z.string().min(1).optional(),
      type: z.string().min(1).optional(),
      name: z.string().min(1).optional(),
      page: z.number().int().positive().optional(),
      perPage: z.number().int().positive().max(500).optional()
    },
    withErrorHandling(async ({ userId, tokenId, zoneId, type, name, page, perPage }) => ({
      ok: true,
      status: 200,
      data: await serviceClient.listDnsRecords({
        userId: normalizeUser(userId),
        tokenId,
        zoneId,
        type,
        name,
        page,
        perPage
      })
    }))
  );

  server.tool(
    "cloudflare_create_dns_record",
    "Create a DNS record in Cloudflare.",
    {
      userId: z.string().min(1).optional(),
      tokenId: z.string().min(1).optional(),
      zoneId: z.string().min(1).optional(),
      record: z.record(z.unknown()),
      authorizationKey: z.string().min(1).optional()
    },
    withErrorHandling(async ({ userId, tokenId, zoneId, record, authorizationKey }) => {
      assertAuthorized(authorizationKey);
      return {
        ok: true,
        status: 200,
        data: await serviceClient.createDnsRecord({
          userId: normalizeUser(userId),
          tokenId,
          zoneId,
          record
        })
      };
    })
  );

  server.tool(
    "cloudflare_update_dns_record",
    "Update or replace a DNS record in Cloudflare.",
    {
      userId: z.string().min(1).optional(),
      tokenId: z.string().min(1).optional(),
      zoneId: z.string().min(1).optional(),
      dnsRecordId: z.string().min(1),
      record: z.record(z.unknown()),
      replace: z.boolean().optional(),
      authorizationKey: z.string().min(1).optional()
    },
    withErrorHandling(async ({ userId, tokenId, zoneId, dnsRecordId, record, replace, authorizationKey }) => {
      assertAuthorized(authorizationKey);
      return {
        ok: true,
        status: 200,
        data: await serviceClient.updateDnsRecord({
          userId: normalizeUser(userId),
          tokenId,
          zoneId,
          dnsRecordId,
          record,
          replace: replace === true
        })
      };
    })
  );

  server.tool(
    "cloudflare_delete_dns_record",
    "Delete a DNS record in Cloudflare.",
    {
      userId: z.string().min(1).optional(),
      tokenId: z.string().min(1).optional(),
      zoneId: z.string().min(1).optional(),
      dnsRecordId: z.string().min(1),
      authorizationKey: z.string().min(1).optional()
    },
    withErrorHandling(async ({ userId, tokenId, zoneId, dnsRecordId, authorizationKey }) => {
      assertAuthorized(authorizationKey);
      return {
        ok: true,
        status: 200,
        data: await serviceClient.deleteDnsRecord({
          userId: normalizeUser(userId),
          tokenId,
          zoneId,
          dnsRecordId
        })
      };
    })
  );

  server.tool(
    "cloudflare_api_request",
    "Generic Cloudflare API request with full endpoint coverage and mutation authorization guardrails.",
    {
      method: z.string().min(1),
      path: z.string().min(1),
      query: z.record(z.union([z.string(), z.number(), z.boolean()])).optional(),
      body: z.unknown().optional(),
      headers: z.record(z.string(), z.string()).optional(),
      userId: z.string().min(1).optional(),
      tokenId: z.string().min(1).optional(),
      authorizationKey: z.string().min(1).optional()
    },
    withErrorHandling(async ({ method, path, query, body, headers, userId, tokenId, authorizationKey }) => {
      const normalizedMethod = normalizeMethod(method);
      if (isMutatingOperation(normalizedMethod)) {
        assertAuthorized(authorizationKey);
      }

      return {
        ok: true,
        status: 200,
        data: await serviceClient.request({
          method: normalizedMethod,
          path: normalizePath(path),
          query,
          body,
          headers,
          userId: normalizeUser(userId),
          tokenId
        })
      };
    })
  );

  return server;
}
