import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { env } from "./config/env.js";
import { createMcpServer } from "./mcp/server.js";
import { CloudflareServiceClient } from "./services/targetService.js";
import { ConfigStore } from "./services/configStore.js";
import { VaultService } from "./services/vault.js";
import { resolveVaultAgentRuntimeConfig } from "./config/vaultAgentRuntime.js";

async function main() {
  if (env.transport.mode === "http") {
    await import("./http/index.js");
    return;
  }

  if (env.transport.mode === "both") {
    await import("./start-both.js");
    return;
  }

  const configStore = new ConfigStore(env.postgres, {
    appName: env.appName,
    defaultUserId: env.config.defaultUserId
  });

  const vaultRuntime = await resolveVaultAgentRuntimeConfig({ configStore, env });
  const vaultService = new VaultService({
    endpoint: env.vault.endpoint,
    token: env.vault.token,
    agentEnabled: vaultRuntime.enabled,
    agentAuthMode: vaultRuntime.authMode,
    agentTokenFilePath: vaultRuntime.tokenFilePath,
    agentListenerEnabled: vaultRuntime.listenerEnabled,
    agentListenerAddr: vaultRuntime.listenerAddr,
    kvMount: env.vault.kvMount,
    writeRetryAttempts: env.vault.writeRetryAttempts,
    writeRetryBaseDelayMs: env.vault.writeRetryBaseDelayMs,
    writeRetryMaxDelayMs: env.vault.writeRetryMaxDelayMs
  });

  const targetServiceClient = new CloudflareServiceClient({
    baseUrl: env.cloudflare.baseUrl,
    docsIndexUrl: env.cloudflare.docsIndexUrl,
    timeoutMs: env.cloudflare.timeoutMs,
    defaultPerPage: env.cloudflare.defaultPerPage,
    appName: env.appName,
    defaultUserId: env.config.defaultUserId,
    vaultService,
    configStore
  });

  const server = createMcpServer({
    name: env.mcpServerName,
    version: env.mcpServerVersion,
    serviceClient: targetServiceClient,
    configStore,
    vaultService,
    allowSensitiveOutput: env.allowSensitiveOutput
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);

  const shutdown = async () => {
    await server.close();
    await configStore.close();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error) => {
  console.error("MCP server failed to start", error);
  process.exit(1);
});
