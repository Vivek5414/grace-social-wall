import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const compiledModuleCache = new Map();

async function loadTypeScriptModule(relativePath) {
  const moduleUrl = new URL(relativePath, import.meta.url);
  return import(await compileTypeScriptUrl(moduleUrl));
}

async function compileTypeScriptUrl(moduleUrl) {
  const cacheKey = moduleUrl.href;
  if (compiledModuleCache.has(cacheKey)) {
    return compiledModuleCache.get(cacheKey);
  }

  const pending = (async () => {
    const source = await readFile(moduleUrl, "utf8");
    let javascript = ts
      .transpileModule(source, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
        },
      })
      .outputText.replace(/^import "server-only";\s*/gm, "");
    const localImports = [
      ...javascript.matchAll(/from\s+["'](\.[^"']+)["']/g),
    ];

    for (const match of localImports) {
      const specifier = match[1];
      const dependencyUrl = new URL(`${specifier}.ts`, moduleUrl);
      const dependencyDataUrl = await compileTypeScriptUrl(dependencyUrl);
      javascript = javascript.replaceAll(
        `"${specifier}"`,
        JSON.stringify(dependencyDataUrl),
      );
      javascript = javascript.replaceAll(
        `'${specifier}'`,
        JSON.stringify(dependencyDataUrl),
      );
    }

    return `data:text/javascript;base64,${Buffer.from(javascript).toString("base64")}`;
  })();
  compiledModuleCache.set(cacheKey, pending);
  return pending;
}

const managerModule = await loadTypeScriptModule(
  "../src/lib/instagram/providers/provider-manager.ts",
);
const typeModule = await loadTypeScriptModule(
  "../src/lib/instagram/providers/types.ts",
);
const graphApiModule = await loadTypeScriptModule(
  "../src/lib/instagram/graph-api.ts",
);
const mediaMergeModule = await loadTypeScriptModule(
  "../src/lib/instagram/media-merge.ts",
);

const providerEnvKeys = [
  "META_API_1_VERSION",
  "META_API_1_BASE_URL",
  "META_API_1_IG_USER_ID",
  "META_API_1_ACCESS_TOKEN",
  "META_API_2_VERSION",
  "META_API_2_BASE_URL",
  "META_API_2_IG_USER_ID",
  "META_API_2_ACCESS_TOKEN",
  "META_API_3_VERSION",
  "META_API_3_BASE_URL",
  "META_API_3_IG_USER_ID",
  "META_API_3_ACCESS_TOKEN",
  "META_API_4_VERSION",
  "META_API_4_BASE_URL",
  "META_API_4_IG_USER_ID",
  "META_API_4_ACCESS_TOKEN",
  "META_API_5_VERSION",
  "META_API_5_BASE_URL",
  "META_API_5_IG_USER_ID",
  "META_API_5_ACCESS_TOKEN",
  "INSTAGRAM_API_FALLBACK_ENABLED",
  "INSTAGRAM_MAX_HASHTAGS_PER_ACCOUNT",
];

function configureEnvironment(overrides = {}) {
  const previous = new Map(
    providerEnvKeys.map((key) => [key, process.env[key]]),
  );
  for (const key of providerEnvKeys) delete process.env[key];
  Object.assign(process.env, {
    META_API_1_VERSION: "v27.0",
    META_API_1_BASE_URL: "https://graph.facebook.com",
    META_API_1_IG_USER_ID: "17841463799146136",
    META_API_1_ACCESS_TOKEN: "test-primary-token",
    META_API_2_VERSION: "v27.0",
    META_API_2_BASE_URL: "https://graph.facebook.com",
    META_API_2_IG_USER_ID: "17841475164391623",
    META_API_2_ACCESS_TOKEN: "test-secondary-token",
    META_API_3_VERSION: "v27.0",
    META_API_3_BASE_URL: "https://graph.facebook.com",
    META_API_3_IG_USER_ID: "17841439715991861",
    META_API_3_ACCESS_TOKEN: "test-third-token",
    META_API_4_VERSION: "v27.0",
    META_API_4_BASE_URL: "https://graph.facebook.com",
    META_API_4_IG_USER_ID: "17841439715991862",
    META_API_4_ACCESS_TOKEN: "test-fourth-token",
    INSTAGRAM_API_FALLBACK_ENABLED: "true",
    INSTAGRAM_MAX_HASHTAGS_PER_ACCOUNT: "30",
    ...overrides,
  });
  return () => {
    for (const key of providerEnvKeys) {
      const value = previous.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

function makeProvider(id, accountId, handlers = {}) {
  const calls = { searches: [], media: [] };
  const labels = {
    "meta-api-1": "Account 1",
    "meta-api-2": "Account 2",
    "meta-api-3": "Account 3",
    "meta-api-4": "Account 4",
    "meta-api-5": "Account 5",
  };
  const provider = {
    id,
    label: labels[id],
    getStatus() {
      return {
        id,
        label: this.label,
        accountId,
        version: "v27.0",
        baseUrl: "https://graph.facebook.com",
        configured: true,
      };
    },
    async searchHashtag(hashtag) {
      calls.searches.push(hashtag);
      if (handlers.search) return handlers.search(hashtag);
      return `${id}-${hashtag}`;
    },
    async fetchMedia(hashtagId, kind) {
      calls.media.push({ hashtagId, kind });
      if (handlers.media) return handlers.media(hashtagId, kind);
      return [{ id: `${hashtagId}-post`, caption: hashtagId }];
    },
  };
  return { provider, calls };
}

test("status rendering makes no provider request until a manual action", async () => {
  const primary = makeProvider("meta-api-1", "1001");
  const secondary = makeProvider("meta-api-2", "2002");
  const manager = managerModule.createInstagramProviderManager(
    [primary.provider, secondary.provider],
  );

  const status = manager.getDashboardState();
  assert.equal(status.autoFetchEnabled, false);
  assert.equal(status.activeProvider, null);
  assert.deepEqual(primary.calls.searches, []);
  assert.deepEqual(secondary.calls.searches, []);
  assert.deepEqual(primary.calls.media, []);

  const component = await readFile(
    new URL("../src/components/instagram/InstagramTestDashboard.tsx", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(component, /\buseEffect\b|\bsetInterval\b/);
  assert.match(component, /function searchHashtag/);
  assert.match(component, /function fetchPosts/);
});

test("the public selector exposes all providers and reuses the active provider for pagination", async () => {
  const component = await readFile(
    new URL("../src/components/dashboard/InstagramHashtagDiscovery.tsx", import.meta.url),
    "utf8",
  );
  const labels = await readFile(
    new URL("../src/lib/instagram/provider-labels.ts", import.meta.url),
    "utf8",
  );
  assert.match(labels, /"meta-api-1": "Account 1"/);
  assert.match(labels, /"meta-api-2": "Account 2"/);
  assert.match(labels, /"meta-api-3": "Account 3"/);
  assert.match(labels, /"meta-api-4": "Account 4"/);
  assert.match(labels, /"meta-api-5": "Account 5"/);
  assert.match(labels, /automatic: "Automatic \(Recommended\)"/);
  assert.match(labels, /apify: "Apify"/);
  for (const provider of ["automatic", "meta-api-1", "meta-api-2", "meta-api-3", "meta-api-4", "meta-api-5", "apify"]) {
    assert.match(component, new RegExp(`value="${provider}"`));
  }
  assert.match(component, /useState<InstagramProviderSelection>\("automatic"\)/);
  assert.match(component, /parameters\.set\("provider", search\.provider\)/);
  assert.match(component, /void discover\(activeSearch, nextCursors\)/);
  assert.match(component, /setPagination\(\{ recentAfter: null, topAfter: null \}\)/);
  const discoveryRoute = await readFile(
    new URL("../src/lib/instagram/discovery-route.ts", import.meta.url),
    "utf8",
  );
  assert.match(discoveryRoute, /parameters\.get\("provider"\) \?\? "automatic"/);
  assert.doesNotMatch(discoveryRoute, /parameters\.get\("provider"\) \?\? "apify"/);
  assert.match(discoveryRoute, /page: page === "next" && !isFallback \? "next" : "initial"/);
  assert.match(discoveryRoute, /retryCursorErrors: page === "next"/);

  const testDashboard = await readFile(
    new URL("../src/components/instagram/InstagramTestDashboard.tsx", import.meta.url),
    "utf8",
  );
  assert.match(testDashboard, /value="meta-api-5"/);
  assert.match(testDashboard, /value="automatic"/);
  assert.match(testDashboard, /useState<InstagramProviderSelection>\("automatic"\)/);
  assert.match(testDashboard, /value="apify"/);
  assert.match(testDashboard, /value === "meta-api-5"/);
  assert.match(testDashboard, /activeProvider", selected\.activeProvider/);
});

test("searches only the explicitly selected Meta provider", async () => {
  const primary = makeProvider("meta-api-1", "1001");
  const secondary = makeProvider("meta-api-2", "2002");
  const manager = managerModule.createInstagramProviderManager(
    [primary.provider, secondary.provider],
  );

  const primaryResult = await manager.searchHashtag(
    "#GraceCommunity",
    "meta-api-1",
  );
  const secondaryResult = await manager.searchHashtag(
    "#GraceCommunity",
    "meta-api-2",
  );
  assert.equal(primaryResult.hashtag, "gracecommunity");
  assert.equal(primaryResult.provider, "meta-api-1");
  assert.equal(secondaryResult.provider, "meta-api-2");
  assert.deepEqual(primary.calls.searches, ["gracecommunity"]);
  assert.deepEqual(secondary.calls.searches, ["gracecommunity"]);
});

test("manual Account 3 never switches when another account could succeed", async () => {
  const account1 = makeProvider("meta-api-1", "1001");
  const account2 = makeProvider("meta-api-2", "2002");
  const account3 = makeProvider("meta-api-3", "3003", {
    search() {
      throw new typeModule.InstagramProviderError(
        "meta-api-3",
        "authentication",
        "INVALID_TOKEN",
        "Account 3 rejected its access token.",
      );
    },
  });
  const account4 = makeProvider("meta-api-4", "4004");
  const manager = managerModule.createInstagramProviderManager([
    account1.provider,
    account2.provider,
    account3.provider,
    account4.provider,
  ]);

  await assert.rejects(
    manager.searchHashtag("manual_account_three", "meta-api-3"),
    { code: "INVALID_TOKEN" },
  );
  assert.deepEqual(account1.calls.searches, []);
  assert.deepEqual(account2.calls.searches, []);
  assert.deepEqual(account3.calls.searches, ["manual_account_three"]);
  assert.deepEqual(account4.calls.searches, []);
});

test("Automatic uses Account 1 when it succeeds", async () => {
  const accounts = ["meta-api-1", "meta-api-2", "meta-api-3"].map(
    (id, index) => makeProvider(id, `account-${index + 1}`),
  );
  const manager = managerModule.createInstagramProviderManager(
    accounts.map(({ provider }) => provider),
  );

  const result = await manager.searchHashtag("automatic_success", "automatic");

  assert.equal(result.provider, "meta-api-1");
  assert.equal(result.automatic, true);
  assert.equal(result.fallbackFrom, null);
  assert.deepEqual(accounts.map(({ calls }) => calls.searches), [
    ["automatic_success"],
    [],
    [],
  ]);
});

test("Automatic falls back sequentially from Account 1 to Account 2", async () => {
  const primary = makeProvider("meta-api-1", "1001", {
    search() {
      throw new typeModule.InstagramProviderError(
        "meta-api-1",
        "rate_limit",
        "META_RATE_LIMITED",
        "Meta rate limit reached.",
      );
    },
  });
  const secondary = makeProvider("meta-api-2", "2002");
  const tertiary = makeProvider("meta-api-3", "3003");
  const manager = managerModule.createInstagramProviderManager([
    primary.provider,
    secondary.provider,
    tertiary.provider,
  ]);

  const result = await manager.searchHashtag("automatic_fallback", "automatic");

  assert.equal(result.provider, "meta-api-2");
  assert.equal(result.fallbackFrom, "meta-api-1");
  assert.deepEqual(primary.calls.searches, ["automatic_fallback"]);
  assert.deepEqual(secondary.calls.searches, ["automatic_fallback"]);
  assert.deepEqual(tertiary.calls.searches, []);
});

test("Automatic tries Accounts 1 and 2 before succeeding with Account 3", async () => {
  const accounts = ["meta-api-1", "meta-api-2", "meta-api-3"].map(
    (id, index) => makeProvider(id, `account-${index + 1}`, {
      search() {
        if (id !== "meta-api-3") {
          throw new typeModule.InstagramProviderError(
            id,
            "network",
            "NETWORK_FAILURE",
            "Network request failed.",
          );
        }
        return "hashtag-account-3";
      },
    }),
  );
  const manager = managerModule.createInstagramProviderManager(
    accounts.map(({ provider }) => provider),
  );

  const result = await manager.searchHashtag("third_account", "automatic");

  assert.equal(result.provider, "meta-api-3");
  assert.equal(result.fallbackFrom, "meta-api-1");
  assert.deepEqual(accounts.map(({ calls }) => calls.searches), [
    ["third_account"],
    ["third_account"],
    ["third_account"],
  ]);
});

test("Automatic reports failure after trying all five Meta accounts", async () => {
  const accounts = ["meta-api-1", "meta-api-2", "meta-api-3", "meta-api-4", "meta-api-5"]
    .map((id, index) => makeProvider(id, `account-${index + 1}`, {
      search() {
        throw new typeModule.InstagramProviderError(
          id,
          "timeout",
          "REQUEST_TIMEOUT",
          "Request timed out.",
        );
      },
    }));
  const manager = managerModule.createInstagramProviderManager(
    accounts.map(({ provider }) => provider),
  );

  await assert.rejects(
    manager.searchHashtag("all_unavailable", "automatic"),
    { name: "InstagramAutomaticFallbackError" },
  );
  assert.deepEqual(accounts.map(({ calls }) => calls.searches), [
    ["all_unavailable"],
    ["all_unavailable"],
    ["all_unavailable"],
    ["all_unavailable"],
    ["all_unavailable"],
  ]);
});

test("invalid hashtag input does not trigger automatic fallback", async () => {
  const primary = makeProvider("meta-api-1", "1001");
  const secondary = makeProvider("meta-api-2", "2002");
  const manager = managerModule.createInstagramProviderManager([
    primary.provider,
    secondary.provider,
  ]);

  await assert.rejects(
    manager.searchHashtag("#not valid", "automatic"),
    { code: "INVALID_HASHTAG" },
  );
  assert.deepEqual(primary.calls.searches, []);
  assert.deepEqual(secondary.calls.searches, []);
});

test("successful empty results do not trigger automatic fallback", async () => {
  const primary = makeProvider("meta-api-1", "1001");
  const secondary = makeProvider("meta-api-2", "2002");
  const manager = managerModule.createInstagramProviderManager([
    primary.provider,
    secondary.provider,
  ]);
  let calls = 0;

  const result = await manager.runWithAutomaticFallback(async () => {
    calls += 1;
    return [];
  });

  assert.deepEqual(result.value, []);
  assert.equal(calls, 1);
  assert.equal(result.provider, "meta-api-1");
});

test("rate limits and expired Meta tokens trigger automatic fallback", async () => {
  const limited = makeProvider("meta-api-1", "1001", {
    search() {
      throw new graphApiModule.InstagramRateLimitError({
        endpoint: "ig_hashtag_search",
        httpStatus: 429,
        metaMessage: "Rate limit reached.",
        metaCode: 4,
        metaSubcode: null,
      });
    },
  });
  const fallback = makeProvider("meta-api-2", "2002");
  const rateManager = managerModule.createInstagramProviderManager([
    limited.provider,
    fallback.provider,
  ]);
  const rateResult = await rateManager.searchHashtag(
    "rate_limit",
    "automatic",
  );
  assert.equal(rateResult.provider, "meta-api-2");

  const expiredToken = makeProvider("meta-api-1", "1001", {
    search() {
      throw new graphApiModule.InstagramGraphApiError({
        endpoint: "ig_hashtag_search",
        httpStatus: 400,
        metaMessage: "Access token expired.",
        metaCode: 190,
        metaSubcode: 463,
      });
    },
  });
  const tokenFallback = makeProvider("meta-api-2", "2002");
  const tokenManager = managerModule.createInstagramProviderManager([
    expiredToken.provider,
    tokenFallback.provider,
  ]);
  const tokenResult = await tokenManager.searchHashtag(
    "expired_token",
    "automatic",
  );
  assert.equal(tokenResult.provider, "meta-api-2");
});

test("media fallback repeats hashtag lookup and fetches media with the fallback account", async () => {
  const primary = makeProvider("meta-api-1", "1001", {
    media() {
      throw new typeModule.InstagramProviderError(
        "meta-api-1",
        "api",
        "META_SERVER_ERROR",
        "Meta returned HTTP 503.",
        null,
        503,
      );
    },
  });
  const secondary = makeProvider("meta-api-2", "2002");
  const manager = managerModule.createInstagramProviderManager([
    primary.provider,
    secondary.provider,
  ]);

  const result = await manager.fetchHashtagMedia(
    "media_fallback",
    "automatic",
    "recent",
  );

  assert.equal(result.provider, "meta-api-2");
  assert.equal(result.hashtagId, "meta-api-2-media_fallback");
  assert.equal(result.posts[0].id, "meta-api-2-media_fallback-post");
  assert.deepEqual(primary.calls.searches, ["media_fallback"]);
  assert.deepEqual(primary.calls.media, [
    { hashtagId: "meta-api-1-media_fallback", kind: "recent" },
  ]);
  assert.deepEqual(secondary.calls.searches, ["media_fallback"]);
  assert.deepEqual(secondary.calls.media, [
    { hashtagId: "meta-api-2-media_fallback", kind: "recent" },
  ]);
});

test("Automatic pagination continues with the active provider when it is healthy", async () => {
  const accounts = ["meta-api-1", "meta-api-2", "meta-api-3"].map(
    (id, index) => makeProvider(id, `account-${index + 1}`),
  );
  const manager = managerModule.createInstagramProviderManager(
    accounts.map(({ provider }) => provider),
  );
  const requestModes = [];

  const result = await manager.runWithAutomaticFallback(
    async (provider, isFallback) => {
      requestModes.push({ provider, isFallback });
      return { nextCursor: `${provider}-next` };
    },
    { startProvider: "meta-api-3", retryCursorErrors: true },
  );

  assert.equal(result.provider, "meta-api-3");
  assert.equal(result.fallbackFrom, null);
  assert.deepEqual(result.value, { nextCursor: "meta-api-3-next" });
  assert.deepEqual(requestModes, [
    { provider: "meta-api-3", isFallback: false },
  ]);
});

test("Automatic pagination fallback restarts with a fresh provider cursor", async () => {
  const accounts = ["meta-api-1", "meta-api-2", "meta-api-3", "meta-api-4"]
    .map((id, index) => makeProvider(id, `account-${index + 1}`));
  const manager = managerModule.createInstagramProviderManager(
    accounts.map(({ provider }) => provider),
  );
  const requests = [];

  const result = await manager.runWithAutomaticFallback(
    async (provider, isFallback) => {
      requests.push({ provider, isFallback });
      if (provider === "meta-api-3") {
        throw new graphApiModule.InstagramHashtagCursorError();
      }
      return {
        page: isFallback ? "initial" : "next",
        cursor: `${provider}-fresh-cursor`,
      };
    },
    { startProvider: "meta-api-3", retryCursorErrors: true },
  );

  assert.equal(result.provider, "meta-api-4");
  assert.equal(result.fallbackFrom, "meta-api-3");
  assert.deepEqual(result.value, {
    page: "initial",
    cursor: "meta-api-4-fresh-cursor",
  });
  assert.deepEqual(requests, [
    { provider: "meta-api-3", isFallback: false },
    { provider: "meta-api-4", isFallback: true },
  ]);
});

test("Automatic mode honors cooldowns and resumes accounts after expiry", async () => {
  let now = 0;
  const primary = makeProvider("meta-api-1", "1001", {
    search() {
      throw new typeModule.InstagramProviderError(
        "meta-api-1",
        "network",
        "NETWORK_FAILURE",
        "Network request failed.",
      );
    },
  });
  const secondary = makeProvider("meta-api-2", "2002");
  const manager = managerModule.createInstagramProviderManager(
    [primary.provider, secondary.provider],
    { now: () => now, fallbackCooldownMs: 100 },
  );

  await manager.searchHashtag("cooldown_one", "automatic");
  const whileCooling = await manager.searchHashtag(
    "cooldown_two",
    "automatic",
  );
  assert.equal(whileCooling.provider, "meta-api-2");
  assert.deepEqual(primary.calls.searches, ["cooldown_one"]);
  assert.deepEqual(secondary.calls.searches, [
    "cooldown_one",
    "cooldown_two",
  ]);

  now = 100;
  await manager.searchHashtag("after_cooldown", "automatic");
  assert.deepEqual(primary.calls.searches, [
    "cooldown_one",
    "after_cooldown",
  ]);
});

test("concurrent Automatic operations have bounded, non-repeating attempts", async () => {
  const accounts = ["meta-api-1", "meta-api-2", "meta-api-3", "meta-api-4", "meta-api-5"]
    .map((id, index) => makeProvider(id, `account-${index + 1}`));
  const manager = managerModule.createInstagramProviderManager(
    accounts.map(({ provider }) => provider),
    { fallbackCooldownMs: 1 },
  );

  const traces = await Promise.all(
    Array.from({ length: 8 }, async () => {
      const attempts = [];
      await manager.runWithAutomaticFallback(async (provider) => {
        attempts.push(provider);
        throw new typeModule.InstagramProviderError(
          provider,
          "network",
          "NETWORK_FAILURE",
          "Network request failed.",
        );
      }).catch(() => undefined);
      return attempts;
    }),
  );

  assert.ok(traces.every((attempts) => attempts.length <= 5));
  assert.ok(
    traces.every((attempts) => new Set(attempts).size === attempts.length),
  );
});

test("pagination media merge de-duplicates IDs and permalinks", () => {
  const original = {
    id: "post-1",
    caption: "caption",
    username: null,
    likesCount: null,
    mediaType: "IMAGE",
    mediaUrl: null,
    previewUrl: null,
    permalink: "https://www.instagram.com/p/post-1/",
    timestamp: null,
    children: [],
    sources: ["recent"],
  };
  const duplicateById = {
    ...original,
    caption: null,
    sources: ["top"],
  };
  const duplicateByPermalink = {
    ...original,
    id: "different-id",
    sources: ["recent"],
  };

  const merged = mediaMergeModule.mergeInstagramDiscoveredMedia(
    [original],
    [duplicateById, duplicateByPermalink],
  );

  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0].sources, ["recent", "top"]);
  assert.equal(merged[0].caption, "caption");
});

test("the test dashboard keeps Apify as an explicit manual choice", async () => {
  const component = await readFile(
    new URL("../src/components/instagram/InstagramTestDashboard.tsx", import.meta.url),
    "utf8",
  );
  const route = await readFile(
    new URL("../src/lib/instagram/discovery-route.ts", import.meta.url),
    "utf8",
  );
  assert.match(component, /if \(searchProvider === "apify"\)/);
  assert.match(component, /provider: "apify"/);
  assert.match(route, /apify: apifyInstagramProvider/);
  assert.match(route, /requestedProvider === "apify"/);
});

test("does not switch accounts when a selected provider exhausts local quota", async () => {
  const primary = makeProvider("meta-api-1", "1001");
  const secondary = makeProvider("meta-api-2", "2002");
  const manager = managerModule.createInstagramProviderManager(
    [primary.provider, secondary.provider],
    { hashtagLimit: 1 },
  );

  await manager.searchHashtag("first", "meta-api-1");
  await assert.rejects(
    manager.searchHashtag("second", "meta-api-1"),
    { code: "LOCAL_HASHTAG_QUOTA_EXHAUSTED" },
  );
  const selectedSecondary = await manager.searchHashtag(
    "second",
    "meta-api-2",
  );

  assert.equal(selectedSecondary.provider, "meta-api-2");
  assert.equal(
    selectedSecondary.dashboard.providers[0].quota.uniqueHashtagsUsed,
    1,
  );
  assert.equal(
    selectedSecondary.dashboard.providers[1].quota.uniqueHashtagsUsed,
    1,
  );
  assert.deepEqual(primary.calls.searches, ["first"]);
  assert.deepEqual(secondary.calls.searches, ["second"]);
});

test("does not switch accounts for API 1 rate-limit or invalid-token errors", async () => {
  const rateLimited = makeProvider("meta-api-1", "1001", {
    search() {
      throw new typeModule.InstagramProviderError(
        "meta-api-1",
        "rate_limit",
        "META_RATE_LIMITED",
        "Meta rate limit reached.",
      );
    },
  });
  const secondary = makeProvider("meta-api-2", "2002");
  const manager = managerModule.createInstagramProviderManager(
    [rateLimited.provider, secondary.provider],
  );
  await assert.rejects(
    manager.searchHashtag("quota", "meta-api-1"),
    { code: "META_RATE_LIMITED", kind: "rate_limit" },
  );
  assert.deepEqual(secondary.calls.searches, []);

  const invalidPrimary = makeProvider("meta-api-1", "1001", {
    search() {
      throw new typeModule.InstagramProviderError(
        "meta-api-1",
        "authentication",
        "META_AUTHENTICATION_FAILED",
        "Account 1 rejected its access token.",
      );
    },
  });
  const untouchedSecondary = makeProvider("meta-api-2", "2002");
  const authManager = managerModule.createInstagramProviderManager(
    [invalidPrimary.provider, untouchedSecondary.provider],
  );
  await assert.rejects(authManager.searchHashtag("no_fallback", "meta-api-1"), {
    code: "META_AUTHENTICATION_FAILED",
    kind: "authentication",
  });
  assert.deepEqual(untouchedSecondary.calls.searches, []);
});

test("does not switch accounts on primary network and server failures", async () => {
  for (const [kind, code, httpStatus] of [
    ["network", "META_NETWORK_ERROR", null],
    ["api", "META_SERVER_ERROR", 503],
  ]) {
    const unavailablePrimary = makeProvider("meta-api-1", "1001", {
      search() {
        throw new typeModule.InstagramProviderError(
          "meta-api-1",
          kind,
          code,
          "Primary Meta API is unavailable.",
          null,
          httpStatus,
        );
      },
    });
    const secondary = makeProvider("meta-api-2", "2002");
    const manager = managerModule.createInstagramProviderManager(
      [unavailablePrimary.provider, secondary.provider],
    );

    await assert.rejects(
      manager.searchHashtag("lemon", "meta-api-1"),
      { code },
    );
    assert.deepEqual(unavailablePrimary.calls.searches, ["lemon"]);
    assert.deepEqual(secondary.calls.searches, []);
  }
});

test("does not make extra requests or switch providers after quota exhaustion", async () => {
  const primary = makeProvider("meta-api-1", "1001");
  const secondary = makeProvider("meta-api-2", "2002");
  const manager = managerModule.createInstagramProviderManager(
    [primary.provider, secondary.provider],
    { hashtagLimit: 1 },
  );

  await manager.searchHashtag("primary_slot", "meta-api-1");
  await assert.rejects(
    manager.searchHashtag("third_slot", "meta-api-1"),
    (error) => {
      assert.equal(error.code, "LOCAL_HASHTAG_QUOTA_EXHAUSTED");
      return true;
    },
  );
  assert.deepEqual(primary.calls.searches, ["primary_slot"]);
  assert.deepEqual(secondary.calls.searches, []);
});

test("skips only the selected account for seven days after Meta confirms its limit", async () => {
  let now = Date.UTC(2026, 0, 1);
  const primary = makeProvider("meta-api-1", "1001", {
    search() {
      throw new typeModule.InstagramProviderError(
        "meta-api-1",
        "rate_limit",
        "META_HASHTAG_QUOTA_EXHAUSTED",
        "Meta API 1 reached Meta's hashtag-search resource limit.",
        18,
        400,
        2207034,
      );
    },
  });
  const secondary = makeProvider("meta-api-2", "2002");
  const manager = managerModule.createInstagramProviderManager(
    [primary.provider, secondary.provider],
    { now: () => now },
  );

  await assert.rejects(
    manager.searchHashtag("lemon", "meta-api-1"),
    { code: "META_HASHTAG_QUOTA_EXHAUSTED" },
  );
  await assert.rejects(
    manager.searchHashtag("grace", "meta-api-1"),
    { code: "META_HASHTAG_COOLDOWN_ACTIVE" },
  );
  const second = await manager.searchHashtag("grace", "meta-api-2");
  assert.equal(second.provider, "meta-api-2");
  assert.deepEqual(primary.calls.searches, ["lemon"]);
  assert.deepEqual(secondary.calls.searches, ["grace"]);
  assert.equal(
    second.dashboard.providers[0].provider.health,
    "quota_exhausted",
  );

  now += 7 * 24 * 60 * 60 * 1000;
  await assert.rejects(
    manager.searchHashtag("after_window", "meta-api-1"),
    { code: "META_HASHTAG_QUOTA_EXHAUSTED" },
  );
  assert.deepEqual(primary.calls.searches, ["lemon", "after_window"]);
});

test("tracks quota independently per account and expires entries exactly after seven days", () => {
  const tracker = managerModule.createHashtagQuotaTracker(1);
  const start = Date.UTC(2026, 0, 1);
  const windowEnd = start + 7 * 24 * 60 * 60 * 1000;

  assert.deepEqual(tracker.reserve("account-a", "one", start), {
    allowed: true,
    isNew: true,
  });
  assert.deepEqual(tracker.reserve("account-a", "one", start + 1), {
    allowed: true,
    isNew: false,
  });
  assert.equal(tracker.reserve("account-a", "two", start + 2).allowed, false);
  assert.equal(tracker.reserve("account-b", "two", start + 2).allowed, true);
  assert.equal(
    tracker.snapshot("account-a", windowEnd - 1).uniqueHashtagsUsed,
    1,
  );
  assert.equal(tracker.reserve("account-a", "two", windowEnd).allowed, true);
  assert.equal(
    tracker.snapshot("account-a", windowEnd).uniqueHashtagsUsed,
    1,
  );
});

test("fetches recent and top media manually through the selected account", async () => {
  const primary = makeProvider("meta-api-1", "1001");
  const secondary = makeProvider("meta-api-2", "2002");
  const manager = managerModule.createInstagramProviderManager(
    [primary.provider, secondary.provider],
  );

  const recent = await manager.fetchHashtagMedia(
    "manual",
    "meta-api-1",
    "recent",
  );
  const top = await manager.fetchHashtagMedia(
    "manual",
    "meta-api-1",
    "top",
  );
  assert.equal(recent.kind, "recent");
  assert.equal(top.kind, "top");
  assert.deepEqual(primary.calls.media.map((call) => call.kind), [
    "recent",
    "top",
  ]);
  assert.deepEqual(secondary.calls.media, []);
});

test("does not switch accounts when a selected media request is rate limited", async () => {
  const primary = makeProvider("meta-api-1", "1001", {
    media() {
      throw new typeModule.InstagramProviderError(
        "meta-api-1",
        "rate_limit",
        "META_RATE_LIMITED",
        "Meta API 1 reached a rate limit.",
      );
    },
  });
  const secondary = makeProvider("meta-api-2", "2002");
  const manager = managerModule.createInstagramProviderManager(
    [primary.provider, secondary.provider],
  );

  await assert.rejects(
    manager.fetchHashtagMedia(
      "media_failure",
      "meta-api-1",
      "top",
    ),
    { code: "META_RATE_LIMITED" },
  );

  const result = await manager.fetchHashtagMedia(
    "media_failure",
    "meta-api-2",
    "top",
  );
  assert.equal(result.provider, "meta-api-2");
  assert.equal(result.kind, "top");
  assert.equal(result.posts.length, 1);
  assert.deepEqual(primary.calls.media.map((call) => call.kind), ["top"]);
  assert.deepEqual(secondary.calls.searches, ["media_failure"]);
  assert.deepEqual(secondary.calls.media.map((call) => call.kind), ["top"]);
});

test("does not use a duplicate Instagram account when explicitly selected", async () => {
  const primary = makeProvider("meta-api-1", "same-account", {
    search() {
      throw new typeModule.InstagramProviderError(
        "meta-api-1",
        "rate_limit",
        "META_RATE_LIMITED",
        "Meta rate limit reached.",
      );
    },
  });
  const secondary = makeProvider("meta-api-2", "same-account");
  const manager = managerModule.createInstagramProviderManager(
    [primary.provider, secondary.provider],
  );

  assert.equal(manager.getDashboardState().providers[1].provider.configured, false);
  await assert.rejects(
    manager.searchHashtag("same_account", "meta-api-2"),
    (error) => {
      assert.equal(error.code, "DUPLICATE_INSTAGRAM_ACCOUNT");
      return true;
    },
  );
  assert.deepEqual(secondary.calls.searches, []);
});

test("does not send API tokens in URLs and normalizes Instagram media", async () => {
  const restoreEnvironment = configureEnvironment();
  const originalFetch = globalThis.fetch;
  const graphClient = await loadTypeScriptModule(
    "../src/lib/instagram/providers/meta-api-1.ts",
  );
  const requestedUrls = [];

  globalThis.fetch = async (input, init) => {
    const url = new URL(input);
    requestedUrls.push(url);
    assert.equal(
      init.headers.Authorization,
      "Bearer test-primary-token",
    );
    assert.equal(url.searchParams.has("access_token"), false);
    if (url.pathname.endsWith("/ig_hashtag_search")) {
      assert.equal(
        url.searchParams.get("user_id"),
        "17841463799146136",
      );
      return Response.json({ data: [{ id: "98765" }] });
    }
    return Response.json({
      data: [
        {
          id: "post-1",
          media_type: "VIDEO",
          media_product_type: "REELS",
          media_url: "https://scontent.cdninstagram.com/post-1.mp4",
          thumbnail_url: "https://scontent.cdninstagram.com/post-1.jpg",
          permalink: "https://www.instagram.com/reel/post-1/",
          timestamp: "2026-01-01T10:00:00+0000",
        },
        {
          id: "post-2",
          media_type: "CAROUSEL_ALBUM",
          children: {
            data: [
              {
                id: "child-1",
                media_type: "IMAGE",
                media_url: "https://scontent.cdninstagram.com/child-1.jpg",
              },
              {
                id: "child-2",
                media_type: "VIDEO",
                media_url: "https://scontent.cdninstagram.com/child-2.mp4",
              },
            ],
          },
        },
      ],
    });
  };

  try {
    const provider = graphClient.metaApi1;
    assert.equal(provider.getStatus().configured, true);
    assert.equal("accessToken" in provider.getStatus(), false);
    const hashtagId = await provider.searchHashtag("grace");
    const posts = await provider.fetchMedia(hashtagId, "recent");

    assert.equal(hashtagId, "98765");
    assert.equal(posts[0].mediaType, "VIDEO");
    assert.equal(
      posts[0].previewUrl,
      "https://scontent.cdninstagram.com/post-1.mp4",
    );
    assert.equal(posts[0].username, null);
    assert.equal(posts[1].mediaType, "CAROUSEL_ALBUM");
    assert.deepEqual(
      posts[1].children.map((child) => child.mediaType),
      ["IMAGE", "VIDEO"],
    );
    assert.deepEqual(posts[0].sources, ["recent"]);
    assert.equal(requestedUrls.length, 2);
    assert.equal(
      requestedUrls[1].searchParams.get("user_id"),
      "17841463799146136",
    );
    assert.equal(
      requestedUrls[1].searchParams.get("fields"),
      "id,caption,media_type,media_url,permalink,timestamp,like_count,children{id,media_type,media_url}",
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnvironment();
  }
});

test("uses Account 2 credentials for its hashtag and media requests", async () => {
  const restoreEnvironment = configureEnvironment();
  const originalFetch = globalThis.fetch;
  const api2 = await loadTypeScriptModule(
    "../src/lib/instagram/providers/meta-api-2.ts",
  );
  const requests = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(input);
    requests.push({ url, authorization: init.headers.Authorization });
    if (url.pathname.endsWith("/ig_hashtag_search")) {
      return Response.json({ data: [{ id: "888777666" }] });
    }
    return Response.json({ data: [] });
  };
  const manager = managerModule.createInstagramProviderManager([
    (await loadTypeScriptModule(
      "../src/lib/instagram/providers/meta-api-1.ts",
    )).metaApi1,
    api2.metaApi2,
  ]);

  try {
    const result = await manager.fetchHashtagMedia(
      "account_two",
      "meta-api-2",
      "recent",
    );
    assert.equal(result.provider, "meta-api-2");
    assert.equal(result.accountId, "17841475164391623");
    assert.equal(requests.length, 2);
    assert.ok(
      requests.every(
        ({ url, authorization }) =>
          url.searchParams.get("user_id") === "17841475164391623" &&
          authorization === "Bearer test-secondary-token",
      ),
    );
    assert.equal(requests[1].url.pathname, "/v27.0/888777666/recent_media");
    assert.equal(requests.some(({ url }) => url.searchParams.has("access_token")), false);

    process.env.META_API_2_ACCESS_TOKEN = "test-updated-secondary-token";
    await api2.metaApi2.searchHashtag("new_token");
    assert.equal(
      requests[2].authorization,
      "Bearer test-updated-secondary-token",
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnvironment();
  }
});

test("routes hashtag, recent, and top requests through each account's own credentials", async () => {
  const restoreEnvironment = configureEnvironment();
  const originalFetch = globalThis.fetch;
  const [api1, api2, api3] = await Promise.all([
    loadTypeScriptModule("../src/lib/instagram/providers/meta-api-1.ts"),
    loadTypeScriptModule("../src/lib/instagram/providers/meta-api-2.ts"),
    loadTypeScriptModule("../src/lib/instagram/providers/meta-api-3.ts"),
  ]);
  const api4 = await loadTypeScriptModule(
    "../src/lib/instagram/providers/meta-api-4.ts",
  );
  const accounts = [
    {
      id: "meta-api-1",
      provider: api1.metaApi1,
      accountId: "17841463799146136",
      token: "test-primary-token",
    },
    {
      id: "meta-api-2",
      provider: api2.metaApi2,
      accountId: "17841475164391623",
      token: "test-secondary-token",
    },
    {
      id: "meta-api-3",
      provider: api3.metaApi3,
      accountId: "17841439715991861",
      token: "test-third-token",
    },
    {
      id: "meta-api-4",
      provider: api4.metaApi4,
      accountId: "17841439715991862",
      token: "test-fourth-token",
    },
  ];
  const requests = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(input);
    requests.push({
      pathname: url.pathname,
      userId: url.searchParams.get("user_id"),
      hasTokenInUrl: url.searchParams.has("access_token"),
      authorization: init.headers.Authorization,
    });
    return url.pathname.endsWith("/ig_hashtag_search")
      ? Response.json({ data: [{ id: "987654321" }] })
      : Response.json({ data: [] });
  };
  const manager = managerModule.createInstagramProviderManager(
    accounts.map(({ provider }) => provider),
  );

  try {
    const dashboard = manager.getDashboardState();
    assert.deepEqual(
      dashboard.providers.map(({ provider }) => [
        provider.id,
        provider.accountId,
      ]),
      accounts.map(({ id, accountId }) => [id, accountId]),
    );
    assert.doesNotMatch(
      JSON.stringify(dashboard),
      /test-(primary|secondary|third|fourth)-token/,
    );

    for (const account of accounts) {
      assert.equal(account.provider.getStatus().configured, true);
      assert.equal("accessToken" in account.provider.getStatus(), false);
      for (const kind of ["recent", "top"]) {
        const result = await manager.fetchHashtagMedia(
          "three_accounts",
          account.id,
          kind,
        );
        assert.equal(result.provider, account.id);
        assert.equal(result.accountId, account.accountId);
        assert.equal(result.hashtagId, "987654321");
        assert.equal(result.kind, kind);
      }
    }

    assert.equal(requests.length, 16);
    for (const account of accounts) {
      const selectedRequests = requests.filter(
        (request) => request.authorization === `Bearer ${account.token}`,
      );
      assert.equal(selectedRequests.length, 4);
      assert.ok(
        selectedRequests.every(
          (request) =>
            request.userId === account.accountId &&
            !request.hasTokenInUrl,
        ),
      );
      assert.deepEqual(
        selectedRequests
          .filter((request) => !request.pathname.endsWith("/ig_hashtag_search"))
          .map((request) => request.pathname),
        [
          "/v27.0/987654321/recent_media",
          "/v27.0/987654321/top_media",
        ],
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnvironment();
  }
});

test("reports Account 3 authentication, permission, quota, version, and user ID errors distinctly", async () => {
  const restoreEnvironment = configureEnvironment();
  const originalFetch = globalThis.fetch;
  const { metaApi3 } = await loadTypeScriptModule(
    "../src/lib/instagram/providers/meta-api-3.ts",
  );
  const errors = [
    {
      response: { code: 190, message: "Invalid access token." },
      status: 401,
      kind: "authentication",
      message: /Account 3.*access token/i,
    },
    {
      response: { code: 200, message: "Requires instagram_basic permission." },
      status: 403,
      kind: "permission",
      message: /Account 3.*instagram_basic/i,
    },
    {
      response: {
        code: 18,
        error_subcode: 2207034,
        message: "Hashtag resource limit.",
      },
      status: 400,
      kind: "rate_limit",
      message: /Meta's hashtag-search quota is exhausted for Account 3 \(error 18\/2207034\)/,
    },
    {
      response: { code: 12, message: "Unsupported Graph API version." },
      status: 400,
      kind: "api",
      message: /unsupported Graph API version/i,
    },
    {
      response: { code: 100, message: "Invalid user_id for account." },
      status: 400,
      kind: "api",
      message: /rejected its Instagram User ID/i,
    },
  ];

  try {
    for (const expected of errors) {
      globalThis.fetch = async () =>
        Response.json({ error: expected.response }, { status: expected.status });
      await assert.rejects(metaApi3.searchHashtag("account_three"), (error) => {
        assert.equal(error.provider, "meta-api-3");
        assert.equal(error.kind, expected.kind);
        assert.match(error.message, expected.message);
        assert.doesNotMatch(error.message, /test-third-token/);
        return true;
      });
    }

    globalThis.fetch = async () => Response.json({ data: [] });
    await assert.rejects(metaApi3.searchHashtag("no_results"), (error) => {
      assert.equal(error.provider, "meta-api-3");
      assert.equal(error.kind, "not_found");
      assert.equal(error.code, "HASHTAG_NOT_FOUND");
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnvironment();
  }
});

test("invalid API 1 token is not retried through API 2", async () => {
  const restoreEnvironment = configureEnvironment();
  const originalFetch = globalThis.fetch;
  const [api1, api2] = await Promise.all([
    loadTypeScriptModule("../src/lib/instagram/providers/meta-api-1.ts"),
    loadTypeScriptModule("../src/lib/instagram/providers/meta-api-2.ts"),
  ]);
  let requests = 0;
  globalThis.fetch = async () => {
    requests += 1;
    return Response.json(
      { error: { code: 190, message: "Invalid token." } },
      { status: 401 },
    );
  };
  const manager = managerModule.createInstagramProviderManager(
    [api1.metaApi1, api2.metaApi2],
  );

  try {
    await assert.rejects(manager.searchHashtag("auth_failure", "meta-api-1"), {
      code: "META_AUTHENTICATION_FAILED",
      kind: "authentication",
    });
    assert.equal(requests, 1);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnvironment();
  }
});

test("reports an unrelated Meta code 100 error without switching providers", async () => {
  const restoreEnvironment = configureEnvironment();
  const originalFetch = globalThis.fetch;
  const [api1, api2] = await Promise.all([
    loadTypeScriptModule("../src/lib/instagram/providers/meta-api-1.ts"),
    loadTypeScriptModule("../src/lib/instagram/providers/meta-api-2.ts"),
  ]);
  let requests = 0;
  globalThis.fetch = async () => {
    requests += 1;
    return Response.json(
      { error: { code: 100, error_subcode: 33, message: "Unsupported field." } },
      { status: 400 },
    );
  };
  const manager = managerModule.createInstagramProviderManager(
    [api1.metaApi1, api2.metaApi2],
  );

  try {
    await assert.rejects(manager.searchHashtag("invalid_object", "meta-api-1"), {
      code: "META_API_ERROR",
      kind: "api",
    });
    assert.equal(requests, 1);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnvironment();
  }
});

test("reports Account 2 authentication errors without combining Account 1 errors", async () => {
  const restoreEnvironment = configureEnvironment();
  const originalFetch = globalThis.fetch;
  const [api1, api2] = await Promise.all([
    loadTypeScriptModule("../src/lib/instagram/providers/meta-api-1.ts"),
    loadTypeScriptModule("../src/lib/instagram/providers/meta-api-2.ts"),
  ]);
  let requests = 0;
  globalThis.fetch = async () => {
    requests += 1;
    return Response.json(
      { error: { code: 190, message: "Request failed." } },
      { status: 401 },
    );
  };
  const manager = managerModule.createInstagramProviderManager(
    [api1.metaApi1, api2.metaApi2],
  );

  try {
    await assert.rejects(manager.searchHashtag("auth_failure", "meta-api-2"), (error) => {
      assert.equal(error.code, "META_AUTHENTICATION_FAILED");
      assert.equal(error.provider, "meta-api-2");
      assert.doesNotMatch(error.message, /test-(primary|secondary)-token/);
      return true;
    });
    assert.equal(requests, 1);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnvironment();
  }
});

test("keeps Meta code 18 on Account 1 and reports Account 2 permission errors separately", async () => {
  const restoreEnvironment = configureEnvironment();
  const originalFetch = globalThis.fetch;
  const [api1, api2] = await Promise.all([
    loadTypeScriptModule("../src/lib/instagram/providers/meta-api-1.ts"),
    loadTypeScriptModule("../src/lib/instagram/providers/meta-api-2.ts"),
  ]);
  const requests = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(input);
    requests.push(url);
    if (init.headers.Authorization === "Bearer test-primary-token") {
      return Response.json(
        {
          error: {
            code: 18,
            error_subcode: 2207034,
            message:
              "This API call could not be completed due to resource limits",
          },
        },
        { status: 400 },
      );
    }
    return Response.json(
      {
        error: {
          code: 200,
          message: "Requires instagram_basic permission to manage the object type.",
        },
      },
      { status: 403 },
    );
  };
  const manager = managerModule.createInstagramProviderManager(
    [api1.metaApi1, api2.metaApi2],
  );

  try {
    await assert.rejects(
      manager.searchHashtag("resource_limited", "meta-api-1"),
      (error) => {
        assert.equal(error.code, "META_HASHTAG_QUOTA_EXHAUSTED");
        assert.equal(
          error.message,
          "Meta's hashtag-search quota is exhausted for Account 1 (error 18/2207034). Select another configured account or Apify, or wait for a slot to become available in Meta's rolling seven-day quota window.",
        );
        return true;
      },
    );
    await assert.rejects(
      manager.searchHashtag("permission_missing", "meta-api-2"),
      (error) => {
        assert.equal(error.code, "META_PERMISSION_DENIED");
        assert.equal(error.kind, "permission");
        assert.match(error.message, /instagram_basic/);
        assert.doesNotMatch(error.message, /rate limit/i);
        return true;
      },
    );
    assert.equal(requests.length, 2);
    assert.equal(
      requests[0].searchParams.get("user_id"),
      "17841463799146136",
    );
    assert.equal(
      requests[1].searchParams.get("user_id"),
      "17841475164391623",
    );
    assert.equal(
      manager.getDashboardState().providers[0].provider.health,
      "quota_exhausted",
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnvironment();
  }
});
