import assert from "node:assert/strict";
import test from "node:test";

import { createMcpServer } from "../src/mcp/server.js";

function setEnv(updates) {
  const previous = {};
  for (const [key, value] of Object.entries(updates)) {
    previous[key] = process.env[key];
    if (value === undefined || value === null) {
      delete process.env[key];
    } else {
      process.env[key] = String(value);
    }
  }

  return () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  };
}

function createServiceClientMock() {
  const calls = {
    request: 0,
    upsertToken: 0,
    deleteToken: 0
  };

  const client = {
    getConnectionInfo() {
      return {
        baseUrl: "https://api.cloudflare.com/client/v4",
        authModel: "vault_per_user_multi_token"
      };
    },
    getUserTokenVaultPath(userId) {
      return `cloudflare/users/${userId}/cloudflare/tokens`;
    },
    listKnownEndpoints() {
      return [{ method: "GET", path: "/zones" }];
    },
    async getApiDocsCatalog() {
      return {
        generatedAt: new Date().toISOString(),
        docsIndexUrl: "https://developers.cloudflare.com/api/index.md",
        totalOperations: 2,
        operations: [
          {
            category: "Zones",
            action: "List",
            docsPath: "/api/resources/zones/methods/list/index.md",
            docsUrl: "https://developers.cloudflare.com/api/resources/zones/methods/list/index.md"
          },
          {
            category: "DNS",
            action: "Create",
            docsPath: "/api/resources/dns_records/methods/create/index.md",
            docsUrl: "https://developers.cloudflare.com/api/resources/dns_records/methods/create/index.md"
          }
        ]
      };
    },
    async listUserTokens(userId) {
      return { userId, activeTokenId: "primary", tokens: [{ tokenId: "primary", tokenType: "api_token" }] };
    },
    async upsertUserToken(payload) {
      calls.upsertToken += 1;
      return {
        ok: true,
        userId: payload.userId,
        activeTokenId: payload.tokenId ?? "primary",
        token: { tokenId: payload.tokenId ?? "primary", tokenType: payload.tokenType ?? "api_token", active: true }
      };
    },
    async setActiveUserToken(payload) {
      return { ok: true, userId: payload.userId, activeTokenId: payload.tokenId };
    },
    async deleteUserToken(payload) {
      calls.deleteToken += 1;
      return { ok: true, deleted: true, userId: payload.userId, tokenId: payload.tokenId };
    },
    async verifyToken() {
      return { status: 200, data: { success: true } };
    },
    async listAccounts() {
      return { status: 200, data: { result: [] } };
    },
    async listZones() {
      return { status: 200, data: { result: [] } };
    },
    async listDnsRecords() {
      return { status: 200, data: { result: [] } };
    },
    async createDnsRecord() {
      return { status: 200, data: { success: true } };
    },
    async updateDnsRecord() {
      return { status: 200, data: { success: true } };
    },
    async deleteDnsRecord() {
      return { status: 200, data: { success: true } };
    },
    async request(payload) {
      calls.request += 1;
      return {
        status: 200,
        ...payload
      };
    }
  };

  return { client, calls };
}

function createConfigStoreMock() {
  const state = new Map();
  return {
    async listConfigs(prefix, userId) {
      const rows = [];
      for (const [mapKey, value] of state.entries()) {
        const [candidateUserId, key] = mapKey.split(":");
        if (candidateUserId !== userId) {
          continue;
        }
        if (prefix && !key.startsWith(prefix)) {
          continue;
        }
        rows.push({ user_id: userId, key, value, updated_at: new Date().toISOString() });
      }
      return rows;
    },
    async getConfig(key, userId) {
      const value = state.get(`${userId}:${key}`);
      return value === undefined ? null : { user_id: userId, key, value, updated_at: new Date().toISOString() };
    },
    async setConfig(key, value, userId) {
      state.set(`${userId}:${key}`, value);
      return { user_id: userId, key, value, updated_at: new Date().toISOString() };
    },
    async deleteConfig(key, userId) {
      return state.delete(`${userId}:${key}`);
    }
  };
}

async function invokeTool(server, name, args = {}) {
  const registeredTools = server._registeredTools;
  assert.ok(registeredTools[name], `Expected tool ${name} to be registered`);
  const result = await registeredTools[name].handler(args);
  const payload = JSON.parse(result.content[0].text);
  return { result, payload };
}

test("cloudflare_connection_info returns ok", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "" });

  try {
    const { client } = createServiceClientMock();
    const configStore = createConfigStoreMock();
    const vaultService = {};
    const server = createMcpServer({
      name: "cloudflare-mcp",
      version: "0.1.0",
      serviceClient: client,
      configStore,
      vaultService
    });

    const { payload } = await invokeTool(server, "cloudflare_connection_info");

    assert.equal(payload.ok, true);
    assert.equal(payload.status, 200);
    assert.equal(payload.data.server.name, "cloudflare-mcp");
  } finally {
    restoreEnv();
  }
});

test("mutating tools require authorizationKey when admin key is configured", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "super-secret" });

  try {
    const { client, calls } = createServiceClientMock();
    const configStore = createConfigStoreMock();
    const vaultService = {};
    const server = createMcpServer({
      name: "cloudflare-mcp",
      version: "0.1.0",
      serviceClient: client,
      configStore,
      vaultService
    });

    const unauthorized = await invokeTool(server, "cloudflare_token_upsert", {
      userId: "default",
      tokenType: "api_token",
      apiToken: "abc"
    });
    assert.equal(unauthorized.result.isError, true);
    assert.equal(unauthorized.payload.status, 401);

    const authorized = await invokeTool(server, "cloudflare_token_upsert", {
      userId: "default",
      tokenType: "api_token",
      apiToken: "abc",
      authorizationKey: "super-secret"
    });
    assert.equal(authorized.payload.ok, true);
    assert.equal(calls.upsertToken, 1);

    const genericUnauthorized = await invokeTool(server, "cloudflare_api_request", {
      method: "POST",
      path: "/zones"
    });
    assert.equal(genericUnauthorized.result.isError, true);
    assert.equal(genericUnauthorized.payload.status, 401);

    const genericAuthorized = await invokeTool(server, "cloudflare_api_request", {
      method: "POST",
      path: "/zones",
      authorizationKey: "super-secret"
    });
    assert.equal(genericAuthorized.payload.ok, true);
    assert.equal(calls.request, 1);
  } finally {
    restoreEnv();
  }
});

test("cloudflare_query_suggestion returns schemas and recommendations", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "" });

  try {
    const { client } = createServiceClientMock();
    const configStore = createConfigStoreMock();
    const vaultService = {};
    const server = createMcpServer({
      name: "cloudflare-mcp",
      version: "0.1.0",
      serviceClient: client,
      configStore,
      vaultService
    });

    const { payload } = await invokeTool(server, "cloudflare_query_suggestion", {
      intent: "discover zones and update dns",
      method: "patch",
      path: "/zones/123/dns_records/456"
    });

    assert.equal(payload.ok, true);
    assert.equal(payload.status, 200);
    assert.equal(Array.isArray(payload.data.recommendedOrder), true);
    assert.equal(Array.isArray(payload.data.toolSchemas), true);
    assert.equal(payload.data.summary.operationIsMutating, true);

    const schemaTools = payload.data.toolSchemas.map((item) => item.name);
    assert.ok(schemaTools.includes("cloudflare_connection_info"));
    assert.ok(schemaTools.includes("cloudflare_token_upsert"));
    assert.ok(schemaTools.includes("cloudflare_api_request"));
  } finally {
    restoreEnv();
  }
});

test("cloudflare_schema_discovery returns filtered docs catalog", async () => {
  const restoreEnv = setEnv({ MCP_ADMIN_AUTH_KEY: "" });

  try {
    const { client } = createServiceClientMock();
    const configStore = createConfigStoreMock();
    const vaultService = {};
    const server = createMcpServer({
      name: "cloudflare-mcp",
      version: "0.1.0",
      serviceClient: client,
      configStore,
      vaultService
    });

    const { payload } = await invokeTool(server, "cloudflare_schema_discovery", {
      categoryFilter: "zones",
      limit: 10
    });

    assert.equal(payload.ok, true);
    assert.equal(payload.status, 200);
    assert.equal(payload.data.filteredOperations, 1);
    assert.equal(Array.isArray(payload.data.operations), true);
  } finally {
    restoreEnv();
  }
});
