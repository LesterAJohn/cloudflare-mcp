import assert from "node:assert/strict";
import test from "node:test";

import { createHttpMcpServer } from "../src/http/server.js";
import { createMcpServer } from "../src/mcp/server.js";

function createServiceClientMock() {
  return {
    getConnectionInfo() {
      return { baseUrl: "https://api.cloudflare.com/client/v4", authModel: "vault_per_user_multi_token" };
    },
    getUserTokenVaultPath(userId) {
      return `cloudflare/users/${userId}/cloudflare/tokens`;
    },
    listKnownEndpoints() {
      return [];
    },
    async getApiDocsCatalog() {
      return { generatedAt: new Date().toISOString(), docsIndexUrl: "x", totalOperations: 0, operations: [] };
    },
    async listUserTokens(userId) {
      return { userId, activeTokenId: "primary", tokens: [{ tokenId: "primary" }] };
    },
    async upsertUserToken() {
      return { ok: true };
    },
    async setActiveUserToken() {
      return { ok: true };
    },
    async deleteUserToken() {
      return { ok: true };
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
      return {
        status: 200,
        ...payload
      };
    }
  };
}

function createTestServer() {
  const serviceClient = createServiceClientMock();
  const configStore = {
    async listConfigs() {
      return [];
    },
    async getConfig() {
      return null;
    },
    async setConfig(key, value, userId) {
      return { key, value, user_id: userId, updated_at: new Date().toISOString() };
    },
    async deleteConfig() {
      return true;
    }
  };
  const vaultService = {};
  return createHttpMcpServer({
    host: "127.0.0.1",
    port: 0,
    mcpPath: "/mcp",
    healthPath: "/healthz",
    authTokens: ["test-token"],
    trustedProxy: false,
    allowedOrigins: [],
    allowedIps: [],
    maxBodyBytes: 1024 * 1024,
    rateLimitWindowMs: 60_000,
    rateLimitMaxRequests: 60,
    createMcpServer: () =>
      createMcpServer({
        name: "cloudflare-mcp",
        version: "0.1.0",
        serviceClient,
        configStore,
        vaultService
      })
  });
}

function initializeRequestPayload() {
  return {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: {
        name: "test-client",
        version: "1.0.0"
      }
    }
  };
}

test("unauthorized HTTP request is rejected", async () => {
  const server = createTestServer();
  await server.start();

  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");

    const response = await fetch(`http://127.0.0.1:${address.port}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify(initializeRequestPayload())
    });

    assert.equal(response.status, 401);
  } finally {
    await server.close();
  }
});

test("authorized HTTP MCP initialize call succeeds", async () => {
  const server = createTestServer();
  await server.start();

  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");

    const response = await fetch(`http://127.0.0.1:${address.port}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: "Bearer test-token"
      },
      body: JSON.stringify(initializeRequestPayload())
    });

    assert.equal(response.status, 200);
  } finally {
    await server.close();
  }
});

test("health endpoint reports HTTP MCP status", async () => {
  const server = createTestServer();
  await server.start();

  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");

    const response = await fetch(`http://127.0.0.1:${address.port}/healthz`);
    assert.equal(response.status, 200);

    const payload = await response.json();
    assert.equal(payload.ok, true);
    assert.equal(payload.status, 200);
    assert.equal(payload.transport, "http");
    assert.equal(payload.path, "/mcp");
  } finally {
    await server.close();
  }
});
