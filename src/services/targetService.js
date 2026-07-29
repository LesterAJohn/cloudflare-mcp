const DEFAULT_TIMEOUT_MS = 20000;
const DEFAULT_DOCS_INDEX_URL = "https://developers.cloudflare.com/api/index.md";

function normalizeAppName(value) {
  return String(value ?? "cloudflare").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "-") || "cloudflare";
}

function normalizeUserId(userId, fallback = "default") {
  return String(userId ?? fallback).trim() || fallback;
}

function normalizeUserPathSegment(userId) {
  return normalizeUserId(userId).toLowerCase().replace(/[^a-z0-9_-]/g, "-") || "default";
}

function parseResponseBody(contentType, text) {
  if (!text) {
    return null;
  }

  if (contentType.includes("application/json")) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }

  return text;
}

function buildUrl(baseUrl, path, query) {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = new URL(normalizedPath, baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);

  if (query && typeof query === "object") {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null) {
        continue;
      }
      url.searchParams.set(key, String(value));
    }
  }

  return url;
}

function normalizeCloudflarePath(path) {
  const rawPath = String(path ?? "").trim();
  if (!rawPath || rawPath === "/") {
    return "/user";
  }

  const withSlash = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
  return withSlash.startsWith("/client/v4") ? withSlash : `/client/v4${withSlash}`;
}

function scrubTokenRecord(tokenRecord = {}) {
  return {
    tokenId: tokenRecord.tokenId ?? null,
    tokenType: tokenRecord.tokenType ?? "api_token",
    active: tokenRecord.active !== false,
    accountId: tokenRecord.accountId ?? null,
    zoneId: tokenRecord.zoneId ?? null,
    notes: tokenRecord.notes ?? null,
    createdAt: tokenRecord.createdAt ?? null,
    updatedAt: tokenRecord.updatedAt ?? null
  };
}

export class CloudflareServiceClient {
  constructor({
    baseUrl,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    docsIndexUrl = DEFAULT_DOCS_INDEX_URL,
    defaultPerPage = 50,
    appName = "cloudflare",
    defaultUserId = "default",
    vaultService,
    configStore
  }) {
    if (!vaultService) {
      throw new Error("vaultService is required");
    }
    if (!configStore) {
      throw new Error("configStore is required");
    }

    this.baseUrl = String(baseUrl ?? "https://api.cloudflare.com/client/v4").trim();
    this.timeoutMs = Number(timeoutMs) > 0 ? Number(timeoutMs) : DEFAULT_TIMEOUT_MS;
    this.docsIndexUrl = String(docsIndexUrl ?? DEFAULT_DOCS_INDEX_URL).trim() || DEFAULT_DOCS_INDEX_URL;
    this.defaultPerPage = Number(defaultPerPage) > 0 ? Number(defaultPerPage) : 50;
    this.appName = normalizeAppName(appName);
    this.defaultUserId = normalizeUserId(defaultUserId);
    this.vaultService = vaultService;
    this.configStore = configStore;
    this.docsCatalogCache = {
      value: null,
      loadedAtMs: 0
    };
  }

  getConnectionInfo() {
    return {
      baseUrl: this.baseUrl,
      timeoutMs: this.timeoutMs,
      docsIndexUrl: this.docsIndexUrl,
      authModel: "vault_per_user_multi_token",
      tokenSecretPathPattern: `${this.appName}/users/{userId}/cloudflare/tokens`
    };
  }

  listKnownEndpoints() {
    return [
      { method: "GET", path: "/user/tokens/verify", description: "Verify the current token" },
      { method: "GET", path: "/accounts", description: "List accessible accounts" },
      { method: "GET", path: "/zones", description: "List accessible zones" },
      {
        method: "GET",
        path: "/zones/:zone_id/dns_records",
        description: "List DNS records in a zone"
      },
      {
        method: "POST",
        path: "/zones/:zone_id/dns_records",
        description: "Create DNS record"
      },
      {
        method: "PUT",
        path: "/zones/:zone_id/dns_records/:dns_record_id",
        description: "Replace DNS record"
      },
      {
        method: "PATCH",
        path: "/zones/:zone_id/dns_records/:dns_record_id",
        description: "Update DNS record"
      },
      {
        method: "DELETE",
        path: "/zones/:zone_id/dns_records/:dns_record_id",
        description: "Delete DNS record"
      },
      {
        method: "ANY",
        path: "/*",
        description: "Generic Cloudflare API coverage via cloudflare_api_request"
      }
    ];
  }

  getUserTokenVaultPath(userId) {
    return `${this.appName}/users/${normalizeUserPathSegment(userId)}/cloudflare/tokens`;
  }

  async listUserTokens(userId) {
    const effectiveUserId = normalizeUserId(userId, this.defaultUserId);
    const payload = (await this.vaultService.getSecret(this.getUserTokenVaultPath(effectiveUserId))) ?? {};
    const tokens = payload.tokens && typeof payload.tokens === "object" ? payload.tokens : {};

    return {
      userId: effectiveUserId,
      activeTokenId: payload.activeTokenId ?? null,
      tokens: Object.values(tokens).map((tokenRecord) => scrubTokenRecord(tokenRecord))
    };
  }

  async upsertUserToken({ userId, tokenId, apiToken, apiKey, email, tokenType = "api_token", setActive = true, notes }) {
    const effectiveUserId = normalizeUserId(userId, this.defaultUserId);
    const effectiveTokenId = String(tokenId ?? "primary").trim() || "primary";
    const type = String(tokenType ?? "api_token").trim().toLowerCase();

    if (type === "api_token" && !String(apiToken ?? "").trim()) {
      throw new Error("apiToken is required when tokenType=api_token");
    }
    if (type === "global_api_key" && (!String(apiKey ?? "").trim() || !String(email ?? "").trim())) {
      throw new Error("apiKey and email are required when tokenType=global_api_key");
    }

    const path = this.getUserTokenVaultPath(effectiveUserId);
    const payload = (await this.vaultService.getSecret(path)) ?? {};
    const currentTokens = payload.tokens && typeof payload.tokens === "object" ? payload.tokens : {};
    const now = new Date().toISOString();
    const existing = currentTokens[effectiveTokenId] ?? {};

    const nextRecord = {
      tokenId: effectiveTokenId,
      tokenType: type,
      active: true,
      notes: notes ? String(notes) : existing.notes ?? null,
      createdAt: existing.createdAt ?? now,
      updatedAt: now
    };

    if (type === "api_token") {
      nextRecord.apiToken = String(apiToken).trim();
      nextRecord.email = null;
      nextRecord.apiKey = null;
    } else {
      nextRecord.apiToken = null;
      nextRecord.email = String(email).trim();
      nextRecord.apiKey = String(apiKey).trim();
    }

    const nextPayload = {
      ...payload,
      userId: effectiveUserId,
      updatedAt: now,
      activeTokenId: setActive ? effectiveTokenId : payload.activeTokenId ?? effectiveTokenId,
      tokens: {
        ...currentTokens,
        [effectiveTokenId]: nextRecord
      }
    };

    await this.vaultService.setSecret(path, nextPayload);

    return {
      ok: true,
      userId: effectiveUserId,
      activeTokenId: nextPayload.activeTokenId,
      token: scrubTokenRecord(nextRecord)
    };
  }

  async deleteUserToken({ userId, tokenId }) {
    const effectiveUserId = normalizeUserId(userId, this.defaultUserId);
    const effectiveTokenId = String(tokenId ?? "").trim();
    if (!effectiveTokenId) {
      throw new Error("tokenId is required");
    }

    const path = this.getUserTokenVaultPath(effectiveUserId);
    const payload = (await this.vaultService.getSecret(path)) ?? {};
    const currentTokens = payload.tokens && typeof payload.tokens === "object" ? payload.tokens : {};
    if (!currentTokens[effectiveTokenId]) {
      return { ok: true, deleted: false, userId: effectiveUserId, tokenId: effectiveTokenId };
    }

    delete currentTokens[effectiveTokenId];
    const remainingIds = Object.keys(currentTokens);
    const nextActiveTokenId = payload.activeTokenId === effectiveTokenId ? remainingIds[0] ?? null : payload.activeTokenId;

    await this.vaultService.setSecret(path, {
      ...payload,
      activeTokenId: nextActiveTokenId,
      tokens: currentTokens,
      updatedAt: new Date().toISOString()
    });

    return {
      ok: true,
      deleted: true,
      userId: effectiveUserId,
      tokenId: effectiveTokenId,
      activeTokenId: nextActiveTokenId
    };
  }

  async setActiveUserToken({ userId, tokenId }) {
    const effectiveUserId = normalizeUserId(userId, this.defaultUserId);
    const effectiveTokenId = String(tokenId ?? "").trim();
    if (!effectiveTokenId) {
      throw new Error("tokenId is required");
    }

    const path = this.getUserTokenVaultPath(effectiveUserId);
    const payload = (await this.vaultService.getSecret(path)) ?? {};
    const currentTokens = payload.tokens && typeof payload.tokens === "object" ? payload.tokens : {};
    if (!currentTokens[effectiveTokenId]) {
      const error = new Error(`Token ${effectiveTokenId} not found for user ${effectiveUserId}`);
      error.status = 404;
      throw error;
    }

    await this.vaultService.setSecret(path, {
      ...payload,
      activeTokenId: effectiveTokenId,
      updatedAt: new Date().toISOString(),
      tokens: currentTokens
    });

    return {
      ok: true,
      userId: effectiveUserId,
      activeTokenId: effectiveTokenId
    };
  }

  async resolveAuthMaterial({ userId, tokenId }) {
    const effectiveUserId = normalizeUserId(userId, this.defaultUserId);
    const path = this.getUserTokenVaultPath(effectiveUserId);
    const payload = (await this.vaultService.getSecret(path)) ?? {};
    const tokens = payload.tokens && typeof payload.tokens === "object" ? payload.tokens : {};

    let selectedTokenId = String(tokenId ?? "").trim();
    if (!selectedTokenId) {
      const configured = await this.configStore.getConfig("cloudflare.default.tokenId", effectiveUserId);
      selectedTokenId = String(configured?.value ?? "").trim() || String(payload.activeTokenId ?? "").trim();
    }

    if (!selectedTokenId) {
      selectedTokenId = Object.keys(tokens)[0] ?? "";
    }

    const tokenRecord = selectedTokenId ? tokens[selectedTokenId] : null;
    if (!tokenRecord || tokenRecord.active === false) {
      const error = new Error(`No active Cloudflare token available for user ${effectiveUserId}`);
      error.status = 401;
      throw error;
    }

    if (tokenRecord.tokenType === "global_api_key") {
      if (!tokenRecord.apiKey || !tokenRecord.email) {
        const error = new Error(`Invalid global API key credentials for tokenId ${selectedTokenId}`);
        error.status = 401;
        throw error;
      }
      return {
        tokenId: selectedTokenId,
        userId: effectiveUserId,
        headers: {
          "X-Auth-Key": tokenRecord.apiKey,
          "X-Auth-Email": tokenRecord.email
        }
      };
    }

    if (!tokenRecord.apiToken) {
      const error = new Error(`Missing API token for tokenId ${selectedTokenId}`);
      error.status = 401;
      throw error;
    }

    return {
      tokenId: selectedTokenId,
      userId: effectiveUserId,
      headers: {
        Authorization: `Bearer ${tokenRecord.apiToken}`
      }
    };
  }

  async request({ method = "GET", path = "/user", query, body, headers = {}, userId, tokenId }) {
    const upperMethod = String(method ?? "GET").trim().toUpperCase();
    const normalizedPath = normalizeCloudflarePath(path);
    const url = buildUrl(this.baseUrl, normalizedPath, query);
    const auth = await this.resolveAuthMaterial({ userId, tokenId });

    const requestHeaders = {
      Accept: "application/json",
      ...auth.headers,
      ...headers
    };

    let payload;
    if (body !== undefined && body !== null && upperMethod !== "GET") {
      if (typeof body === "string") {
        payload = body;
      } else {
        payload = JSON.stringify(body);
        if (!requestHeaders["Content-Type"] && !requestHeaders["content-type"]) {
          requestHeaders["Content-Type"] = "application/json";
        }
      }
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch(url, {
        method: upperMethod,
        headers: requestHeaders,
        body: payload,
        signal: controller.signal
      });

      const text = await response.text();
      const contentType = String(response.headers.get("content-type") ?? "");
      const parsed = parseResponseBody(contentType, text);
      if (!response.ok) {
        const error = new Error(`Cloudflare API request failed: ${upperMethod} ${url.pathname} -> ${response.status}`);
        error.status = response.status;
        error.response = parsed;
        throw error;
      }

      return {
        method: upperMethod,
        path: normalizedPath,
        url: url.toString(),
        tokenId: auth.tokenId,
        userId: auth.userId,
        status: response.status,
        contentType,
        data: parsed
      };
    } finally {
      clearTimeout(timeoutId);
    }
  }

  async healthCheck({ userId, tokenId } = {}) {
    return this.request({ method: "GET", path: "/user/tokens/verify", userId, tokenId });
  }

  async verifyToken({ userId, tokenId } = {}) {
    return this.request({ method: "GET", path: "/user/tokens/verify", userId, tokenId });
  }

  async listAccounts({ userId, tokenId, page, perPage } = {}) {
    return this.request({
      method: "GET",
      path: "/accounts",
      userId,
      tokenId,
      query: {
        page: page ?? 1,
        per_page: perPage ?? this.defaultPerPage
      }
    });
  }

  async listZones({ userId, tokenId, accountId, page, perPage, name } = {}) {
    const resolvedAccountId = accountId ?? (await this.configStore.getConfig("cloudflare.default.accountId", normalizeUserId(userId, this.defaultUserId)))?.value;
    return this.request({
      method: "GET",
      path: "/zones",
      userId,
      tokenId,
      query: {
        account: resolvedAccountId,
        page: page ?? 1,
        per_page: perPage ?? this.defaultPerPage,
        name
      }
    });
  }

  async listDnsRecords({ userId, tokenId, zoneId, type, name, page, perPage } = {}) {
    const effectiveUserId = normalizeUserId(userId, this.defaultUserId);
    const resolvedZoneId = zoneId ?? (await this.configStore.getConfig("cloudflare.default.zoneId", effectiveUserId))?.value;
    if (!resolvedZoneId) {
      throw new Error("zoneId is required when no default zone config is set");
    }

    return this.request({
      method: "GET",
      path: `/zones/${resolvedZoneId}/dns_records`,
      userId: effectiveUserId,
      tokenId,
      query: {
        type,
        name,
        page: page ?? 1,
        per_page: perPage ?? this.defaultPerPage
      }
    });
  }

  async createDnsRecord({ userId, tokenId, zoneId, record }) {
    const effectiveUserId = normalizeUserId(userId, this.defaultUserId);
    const resolvedZoneId = zoneId ?? (await this.configStore.getConfig("cloudflare.default.zoneId", effectiveUserId))?.value;
    if (!resolvedZoneId) {
      throw new Error("zoneId is required when no default zone config is set");
    }

    return this.request({
      method: "POST",
      path: `/zones/${resolvedZoneId}/dns_records`,
      userId: effectiveUserId,
      tokenId,
      body: record
    });
  }

  async updateDnsRecord({ userId, tokenId, zoneId, dnsRecordId, record, replace = false }) {
    const effectiveUserId = normalizeUserId(userId, this.defaultUserId);
    const resolvedZoneId = zoneId ?? (await this.configStore.getConfig("cloudflare.default.zoneId", effectiveUserId))?.value;
    if (!resolvedZoneId) {
      throw new Error("zoneId is required when no default zone config is set");
    }

    return this.request({
      method: replace ? "PUT" : "PATCH",
      path: `/zones/${resolvedZoneId}/dns_records/${dnsRecordId}`,
      userId: effectiveUserId,
      tokenId,
      body: record
    });
  }

  async deleteDnsRecord({ userId, tokenId, zoneId, dnsRecordId }) {
    const effectiveUserId = normalizeUserId(userId, this.defaultUserId);
    const resolvedZoneId = zoneId ?? (await this.configStore.getConfig("cloudflare.default.zoneId", effectiveUserId))?.value;
    if (!resolvedZoneId) {
      throw new Error("zoneId is required when no default zone config is set");
    }

    return this.request({
      method: "DELETE",
      path: `/zones/${resolvedZoneId}/dns_records/${dnsRecordId}`,
      userId: effectiveUserId,
      tokenId
    });
  }

  async getApiDocsCatalog({ forceRefresh = false, maxAgeMs = 30 * 60 * 1000 } = {}) {
    const now = Date.now();
    if (!forceRefresh && this.docsCatalogCache.value && now - this.docsCatalogCache.loadedAtMs < maxAgeMs) {
      return this.docsCatalogCache.value;
    }

    const response = await fetch(this.docsIndexUrl, { method: "GET" });
    if (!response.ok) {
      const error = new Error(`Failed to fetch Cloudflare docs index: ${response.status}`);
      error.status = response.status;
      throw error;
    }

    const markdown = await response.text();
    const lines = markdown.split("\n");
    let currentCategory = "Shared";
    const catalog = [];

    for (const rawLine of lines) {
      const line = rawLine.trim();
      const categoryMatch = /^##\s+\[(.+?)\]\((.+)\)/.exec(line);
      if (categoryMatch) {
        currentCategory = categoryMatch[1];
        continue;
      }

      const methodMatch = /^-\s+\[(.+?)\]\((\/api\/resources\/.+\/methods\/.+\/index\.md)\)/.exec(line);
      if (methodMatch) {
        catalog.push({
          category: currentCategory,
          action: methodMatch[1],
          docsPath: methodMatch[2],
          docsUrl: `https://developers.cloudflare.com${methodMatch[2]}`
        });
      }
    }

    const payload = {
      generatedAt: new Date().toISOString(),
      docsIndexUrl: this.docsIndexUrl,
      totalOperations: catalog.length,
      operations: catalog
    };

    this.docsCatalogCache = {
      value: payload,
      loadedAtMs: now
    };

    return payload;
  }
}
