import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(
  new URL("../src/lib/instagram/graph-api.ts", import.meta.url),
  "utf8",
);
const providerLabelsSource = await readFile(
  new URL("../src/lib/instagram/provider-labels.ts", import.meta.url),
  "utf8",
);
const providerLabelsJavascript = ts
  .transpileModule(providerLabelsSource, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  })
  .outputText;
const providerLabelsUrl = `data:text/javascript;base64,${Buffer.from(providerLabelsJavascript).toString("base64")}`;
const javascript = ts
  .transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  })
  .outputText
  .replace(/^import "server-only";\s*/m, "")
  .replace(
    'from "./provider-labels";',
    `from ${JSON.stringify(providerLabelsUrl)};`,
  );
const graphApi = await import(
  `data:text/javascript;base64,${Buffer.from(javascript).toString("base64")}`
);
let isolatedModuleId = 0;

async function loadFreshGraphApi() {
  const isolatedJavascript = `${javascript}\n// isolated module ${++isolatedModuleId}`;
  return import(
    `data:text/javascript;base64,${Buffer.from(isolatedJavascript).toString("base64")}`
  );
}

const primaryUserId = "17841463799146136";
const secondaryUserId = "17841475164391623";
const tertiaryUserId = "17841439715991861";
const fourthUserId = "17841439715991862";

const environmentKeys = [
  "META_API_1_ACCESS_TOKEN",
  "META_API_1_IG_USER_ID",
  "META_API_1_VERSION",
  "META_API_1_BASE_URL",
  "META_API_2_ACCESS_TOKEN",
  "META_API_2_IG_USER_ID",
  "META_API_2_VERSION",
  "META_API_2_BASE_URL",
  "META_API_3_ACCESS_TOKEN",
  "META_API_3_IG_USER_ID",
  "META_API_3_VERSION",
  "META_API_3_BASE_URL",
  "META_API_4_ACCESS_TOKEN",
  "META_API_4_IG_USER_ID",
  "META_API_4_VERSION",
  "META_API_4_BASE_URL",
  "INSTAGRAM_API_FALLBACK_ENABLED",
  "META_API_MAX_RETRIES",
  "INSTAGRAM_ACCESS_TOKEN",
  "INSTAGRAM_USER_ID",
  "META_GRAPH_API_VERSION",
];

function configureTestEnvironment(token) {
  const previous = new Map(
    environmentKeys.map((key) => [key, process.env[key]]),
  );
  for (const key of environmentKeys) delete process.env[key];
  process.env.INSTAGRAM_ACCESS_TOKEN = token;
  process.env.INSTAGRAM_USER_ID = primaryUserId;
  process.env.META_GRAPH_API_VERSION = "v27.0";
  process.env.META_API_1_ACCESS_TOKEN = token;
  process.env.META_API_1_IG_USER_ID = primaryUserId;
  process.env.META_API_1_VERSION = "v27.0";
  process.env.META_API_1_BASE_URL = "https://graph.facebook.com";
  process.env.META_API_4_ACCESS_TOKEN = "test-fourth-token";
  process.env.META_API_4_IG_USER_ID = fourthUserId;
  process.env.META_API_4_VERSION = "v27.0";
  process.env.META_API_4_BASE_URL = "https://graph.facebook.com";
  return () => {
    for (const key of environmentKeys) {
      const value = previous.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

test("reports sanitized hashtag-search diagnostics for an expired token", async () => {
  const token = "test-only-access-token";
  const restoreEnvironment = configureTestEnvironment(token);
  const originalFetch = globalThis.fetch;
  const originalConsoleError = console.error;
  const logs = [];

  globalThis.fetch = async (input, init) => {
    const url = new URL(input);
    assert.equal(url.pathname, "/v27.0/ig_hashtag_search");
    assert.equal(url.searchParams.get("q"), "ai");
    assert.equal(url.searchParams.get("user_id"), primaryUserId);
    assert.equal(url.searchParams.has("access_token"), false);
    assert.equal(init.headers.Authorization === `Bearer ${token}`, true);

    return Response.json(
      {
        error: {
          message: `Expired ${token}; https://graph.facebook.com/path?access_token=${token}`,
          code: 190,
          error_subcode: 463,
        },
      },
      { status: 401 },
    );
  };
  console.error = (...args) => logs.push(args);

  try {
    let caughtError;
    await assert.rejects(
      graphApi.discoverInstagramHashtag("ai", { page: "initial" }),
      (error) => {
        caughtError = error;
        return error instanceof graphApi.InstagramGraphApiError;
      },
    );

    assert.equal(caughtError.details.endpoint, "ig_hashtag_search");
    assert.equal(caughtError.details.httpStatus, 401);
    assert.equal(caughtError.details.metaCode, 190);
    assert.equal(caughtError.details.metaSubcode, 463);
    assert.equal(
      caughtError.details.metaMessage,
      "Expired [redacted]; [URL redacted]",
    );

    const publicMessage =
      graphApi.getInstagramGraphErrorMessage(caughtError);
    assert.match(publicMessage, /access token expired/i);
    assert.match(publicMessage, /ig_hashtag_search/);
    assert.doesNotMatch(publicMessage, new RegExp(token));
    assert.doesNotMatch(JSON.stringify(logs), new RegExp(token));
    assert.equal(logs[0][1].endpoint, "ig_hashtag_search");
  } finally {
    globalThis.fetch = originalFetch;
    console.error = originalConsoleError;
    restoreEnvironment();
  }
});

test("classifies Meta hashtag resource-limit responses as rate limits", async () => {
  const isolatedGraphApi = await loadFreshGraphApi();
  const restoreEnvironment = configureTestEnvironment("test-only-resource-token");
  process.env.INSTAGRAM_API_FALLBACK_ENABLED = "false";
  const originalFetch = globalThis.fetch;
  const originalConsoleError = console.error;
  console.error = () => {};
  globalThis.fetch = async () =>
    Response.json(
      {
        error: {
          message:
            "This API call could not be completed due to resource limits",
          code: 18,
          error_subcode: 2207034,
        },
      },
      { status: 400 },
    );

  try {
    await assert.rejects(
      isolatedGraphApi.discoverInstagramHashtag("ai", { page: "initial" }),
      (error) => {
        assert.ok(error instanceof isolatedGraphApi.InstagramRateLimitError);
        assert.equal(error.details.metaCode, 18);
        assert.equal(error.details.metaSubcode, 2207034);
        assert.match(
          isolatedGraphApi.getInstagramGraphErrorMessage(error, "meta-api-1"),
          /Meta's hashtag-search quota is exhausted for Account 1 — Default \(error 18\/2207034\).*rolling seven-day quota window/i,
        );
        return true;
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
    console.error = originalConsoleError;
    restoreEnvironment();
  }
});

test("keeps a hashtag quota error on Account 1 until Account 2 is selected", async () => {
  const isolatedGraphApi = await loadFreshGraphApi();
  const restoreEnvironment = configureTestEnvironment("test-primary-token");
  process.env.META_API_2_ACCESS_TOKEN = "test-secondary-token";
  process.env.META_API_2_IG_USER_ID = secondaryUserId;
  process.env.META_API_2_VERSION = "v27.0";
  process.env.META_API_2_BASE_URL = "https://graph.facebook.com";
  process.env.INSTAGRAM_API_FALLBACK_ENABLED = "true";
  const originalFetch = globalThis.fetch;
  const originalConsoleError = console.error;
  const requests = [];
  console.error = () => {};
  globalThis.fetch = async (input, init) => {
    const url = new URL(input);
    requests.push({ url, authorization: init.headers.Authorization });
    if (url.pathname.endsWith("/ig_hashtag_search") && url.searchParams.get("user_id") === primaryUserId) {
      return Response.json(
        {
          error: {
            message:
              "This API call could not be completed due to resource limits",
            code: 18,
            error_subcode: 2207034,
          },
        },
        { status: 400 },
      );
    }
    if (url.pathname.endsWith("/ig_hashtag_search")) {
      return Response.json({ data: [{ id: "888777666" }] });
    }
    return Response.json({
      data: [
        {
          id: `media-${url.pathname.endsWith("/recent_media") ? "recent" : "top"}`,
          media_type: "IMAGE",
          timestamp: "2026-11-27T12:00:00+0000",
          permalink: "https://www.instagram.com/p/test-post/",
        },
      ],
    });
  };

  try {
    await assert.rejects(
      isolatedGraphApi.discoverInstagramHashtag(
        "lemon",
        { page: "initial" },
        "meta-api-1",
      ),
      (error) =>
        error instanceof isolatedGraphApi.InstagramRateLimitError &&
        /Meta's hashtag-search quota is exhausted for Account 1 — Default \(error 18\/2207034\)/.test(
          isolatedGraphApi.getInstagramGraphErrorMessage(error, "meta-api-1"),
        ),
    );
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url.searchParams.get("user_id"), primaryUserId);
    assert.equal(requests[0].authorization, "Bearer test-primary-token");

    const result = await isolatedGraphApi.discoverInstagramHashtag(
      "lemon",
      { page: "initial" },
      "meta-api-2",
    );
    assert.equal(result.provider, "meta-api-2");
    assert.equal(result.activeAccountId, secondaryUserId);
    assert.equal(result.hashtagId, "888777666");
    assert.equal(result.media.length, 2);
    assert.equal(requests.length, 4);
    assert.ok(
      requests.slice(1).every(
        (request) =>
          request.url.searchParams.get("user_id") === secondaryUserId &&
          request.authorization === "Bearer test-secondary-token",
      ),
    );
  } finally {
    globalThis.fetch = originalFetch;
    console.error = originalConsoleError;
    restoreEnvironment();
  }
});

test("keeps Account 2 credentials and provider selection through pagination", async () => {
  const isolatedGraphApi = await loadFreshGraphApi();
  const restoreEnvironment = configureTestEnvironment("test-primary-token");
  process.env.META_API_2_ACCESS_TOKEN = "test-secondary-token";
  process.env.META_API_2_IG_USER_ID = secondaryUserId;
  process.env.META_API_2_VERSION = "v27.0";
  process.env.META_API_2_BASE_URL = "https://graph.facebook.com";
  process.env.META_API_MAX_RETRIES = "0";
  const originalFetch = globalThis.fetch;
  const originalConsoleError = console.error;
  const requests = [];
  console.error = () => {};
  globalThis.fetch = async (input, init) => {
    const url = new URL(input);
    requests.push({ url, authorization: init.headers.Authorization });
    if (url.pathname.endsWith("/ig_hashtag_search")) {
      return Response.json({ data: [{ id: "888777666" }] });
    }

    const edge = url.pathname.endsWith("/recent_media")
      ? "recent_media"
      : "top_media";
    if (!url.searchParams.has("after")) {
      const after = `${edge}-after`;
      const next = new URL(
        `https://graph.facebook.com/v27.0/888777666/${edge}`,
      );
      next.searchParams.set("user_id", secondaryUserId);
      next.searchParams.set("after", after);
      return Response.json({
        data: [{ id: `${edge}-first`, media_type: "IMAGE" }],
        paging: { next: next.href },
      });
    }
    return Response.json({
      data: [{ id: `${edge}-second`, media_type: "IMAGE" }],
    });
  };

  try {
    const firstPage = await isolatedGraphApi.discoverInstagramHashtag(
      "pagination",
      { page: "initial" },
      "meta-api-2",
    );
    assert.equal(firstPage.provider, "meta-api-2");
    assert.ok(firstPage.pagination.recentAfter);
    assert.ok(firstPage.pagination.topAfter);

    await assert.rejects(
      isolatedGraphApi.discoverInstagramHashtag(
        "pagination",
        {
          page: "next",
          recentAfter: firstPage.pagination.recentAfter,
        },
        "meta-api-1",
      ),
      isolatedGraphApi.InstagramHashtagCursorError,
    );
    assert.equal(requests.length, 3);

    const nextPage = await isolatedGraphApi.discoverInstagramHashtag(
      "pagination",
      {
        page: "next",
        recentAfter: firstPage.pagination.recentAfter,
        topAfter: firstPage.pagination.topAfter,
      },
      "meta-api-2",
    );
    assert.equal(nextPage.provider, "meta-api-2");
    assert.equal(nextPage.activeAccountId, secondaryUserId);
    assert.ok(nextPage.media.some((post) => post.id === "recent_media-second"));
    assert.ok(nextPage.media.some((post) => post.id === "top_media-second"));
    assert.ok(
      requests.every(
        ({ url, authorization }) =>
          url.searchParams.get("user_id") === secondaryUserId &&
          authorization === "Bearer test-secondary-token",
      ),
    );
  } finally {
    globalThis.fetch = originalFetch;
    console.error = originalConsoleError;
    restoreEnvironment();
  }
});

test("keeps Account 3 credentials through pagination and rejects another account's cursor", async () => {
  const isolatedGraphApi = await loadFreshGraphApi();
  const restoreEnvironment = configureTestEnvironment("test-primary-token");
  process.env.META_API_3_ACCESS_TOKEN = "test-third-token";
  process.env.META_API_3_IG_USER_ID = tertiaryUserId;
  process.env.META_API_3_VERSION = "v27.0";
  process.env.META_API_3_BASE_URL = "https://graph.facebook.com";
  process.env.META_API_MAX_RETRIES = "0";
  const originalFetch = globalThis.fetch;
  const originalConsoleError = console.error;
  const requests = [];
  console.error = () => {};
  globalThis.fetch = async (input, init) => {
    const url = new URL(input);
    requests.push({ url, authorization: init.headers.Authorization });
    if (url.pathname.endsWith("/ig_hashtag_search")) {
      return Response.json({ data: [{ id: "777888999" }] });
    }

    const edge = url.pathname.endsWith("/recent_media")
      ? "recent_media"
      : "top_media";
    if (!url.searchParams.has("after")) {
      const after = `${edge}-after`;
      const next = new URL(
        `https://graph.facebook.com/v27.0/777888999/${edge}`,
      );
      next.searchParams.set("user_id", tertiaryUserId);
      next.searchParams.set("after", after);
      return Response.json({
        data: [{ id: `${edge}-first`, media_type: "IMAGE" }],
        paging: { next: next.href },
      });
    }
    return Response.json({
      data: [{ id: `${edge}-second`, media_type: "IMAGE" }],
    });
  };

  try {
    const firstPage = await isolatedGraphApi.discoverInstagramHashtag(
      "account_three_pagination",
      { page: "initial" },
      "meta-api-3",
    );
    assert.equal(firstPage.provider, "meta-api-3");
    assert.equal(firstPage.activeAccountId, tertiaryUserId);
    assert.ok(firstPage.pagination.recentAfter);
    assert.ok(firstPage.pagination.topAfter);

    await assert.rejects(
      isolatedGraphApi.discoverInstagramHashtag(
        "account_three_pagination",
        {
          page: "next",
          recentAfter: firstPage.pagination.recentAfter,
        },
        "meta-api-1",
      ),
      isolatedGraphApi.InstagramHashtagCursorError,
    );
    assert.equal(requests.length, 3);

    const nextPage = await isolatedGraphApi.discoverInstagramHashtag(
      "account_three_pagination",
      {
        page: "next",
        recentAfter: firstPage.pagination.recentAfter,
        topAfter: firstPage.pagination.topAfter,
      },
      "meta-api-3",
    );
    assert.equal(nextPage.provider, "meta-api-3");
    assert.equal(nextPage.activeAccountId, tertiaryUserId);
    assert.ok(nextPage.media.some((post) => post.id === "recent_media-second"));
    assert.ok(nextPage.media.some((post) => post.id === "top_media-second"));
    assert.equal(requests.length, 5);
    assert.ok(
      requests.every(
        ({ url, authorization }) =>
          url.searchParams.get("user_id") === tertiaryUserId &&
          authorization === "Bearer test-third-token",
      ),
    );
  } finally {
    globalThis.fetch = originalFetch;
    console.error = originalConsoleError;
    restoreEnvironment();
  }
});

test("keeps Account 4 credentials through pagination and rejects another account's cursor", async () => {
  const isolatedGraphApi = await loadFreshGraphApi();
  const restoreEnvironment = configureTestEnvironment("test-primary-token");
  process.env.META_API_3_ACCESS_TOKEN = "test-third-token";
  process.env.META_API_3_IG_USER_ID = tertiaryUserId;
  process.env.META_API_3_VERSION = "v27.0";
  process.env.META_API_3_BASE_URL = "https://graph.facebook.com";
  process.env.META_API_MAX_RETRIES = "0";
  const originalFetch = globalThis.fetch;
  const originalConsoleError = console.error;
  const requests = [];
  console.error = () => {};
  globalThis.fetch = async (input, init) => {
    const url = new URL(input);
    requests.push({ url, authorization: init.headers.Authorization });
    if (url.pathname.endsWith("/ig_hashtag_search")) {
      return Response.json({ data: [{ id: "444555666" }] });
    }

    const edge = url.pathname.endsWith("/recent_media")
      ? "recent_media"
      : "top_media";
    if (!url.searchParams.has("after")) {
      const next = new URL(
        `https://graph.facebook.com/v27.0/444555666/${edge}`,
      );
      next.searchParams.set("user_id", fourthUserId);
      next.searchParams.set("after", `${edge}-after`);
      return Response.json({
        data: [{ id: `${edge}-first`, media_type: "IMAGE" }],
        paging: { next: next.href },
      });
    }
    return Response.json({
      data: [{ id: `${edge}-second`, media_type: "IMAGE" }],
    });
  };

  try {
    const firstPage = await isolatedGraphApi.discoverInstagramHashtag(
      "account_four_pagination",
      { page: "initial" },
      "meta-api-4",
    );
    assert.equal(firstPage.provider, "meta-api-4");
    assert.equal(firstPage.activeAccountId, fourthUserId);
    assert.ok(firstPage.pagination.recentAfter);

    await assert.rejects(
      isolatedGraphApi.discoverInstagramHashtag(
        "account_four_pagination",
        {
          page: "next",
          recentAfter: firstPage.pagination.recentAfter,
        },
        "meta-api-3",
      ),
      isolatedGraphApi.InstagramHashtagCursorError,
    );

    const nextPage = await isolatedGraphApi.discoverInstagramHashtag(
      "account_four_pagination",
      {
        page: "next",
        recentAfter: firstPage.pagination.recentAfter,
        topAfter: firstPage.pagination.topAfter,
      },
      "meta-api-4",
    );
    assert.equal(nextPage.provider, "meta-api-4");
    assert.equal(nextPage.activeAccountId, fourthUserId);
    assert.ok(nextPage.media.some((post) => post.id === "recent_media-second"));
    assert.equal(requests.length, 5);
    assert.ok(
      requests.every(
        ({ url, authorization }) =>
          url.searchParams.get("user_id") === fourthUserId &&
          authorization === "Bearer test-fourth-token",
      ),
    );
  } finally {
    globalThis.fetch = originalFetch;
    console.error = originalConsoleError;
    restoreEnvironment();
  }
});

test("Account 4 permission failures are not mislabeled as rate limits", async () => {
  const isolatedGraphApi = await loadFreshGraphApi();
  const restoreEnvironment = configureTestEnvironment("test-primary-token");
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    Response.json(
      {
        error: {
          message: "Requires instagram_basic permission.",
          code: 200,
        },
      },
      { status: 403 },
    );

  try {
    await assert.rejects(
      isolatedGraphApi.discoverInstagramHashtag(
        "account_four_permissions",
        { page: "initial" },
        "meta-api-4",
      ),
      (error) => {
        assert.ok(error instanceof isolatedGraphApi.InstagramGraphApiError);
        assert.equal(error instanceof isolatedGraphApi.InstagramRateLimitError, false);
        assert.match(
          isolatedGraphApi.getInstagramGraphErrorMessage(error, "meta-api-4"),
          /Account 4.*instagram_basic/i,
        );
        return true;
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnvironment();
  }
});

test("formats Account 3 permission errors as permission failures", async () => {
  const isolatedGraphApi = await loadFreshGraphApi();
  const restoreEnvironment = configureTestEnvironment("test-primary-token");
  process.env.META_API_3_ACCESS_TOKEN = "test-third-token";
  process.env.META_API_3_IG_USER_ID = tertiaryUserId;
  process.env.META_API_3_VERSION = "v27.0";
  process.env.META_API_3_BASE_URL = "https://graph.facebook.com";
  const originalFetch = globalThis.fetch;
  const originalConsoleError = console.error;
  console.error = () => {};
  globalThis.fetch = async () =>
    Response.json(
      {
        error: {
          code: 200,
          message: "Requires instagram_basic permission.",
        },
      },
      { status: 403 },
    );

  try {
    await assert.rejects(
      isolatedGraphApi.discoverInstagramHashtag(
        "account_three_permissions",
        { page: "initial" },
        "meta-api-3",
      ),
      (error) => {
        assert.equal(error.details.metaCode, 200);
        const message = isolatedGraphApi.getInstagramGraphErrorMessage(
          error,
          "meta-api-3",
        );
        assert.match(message, /Account 3/);
        assert.match(message, /instagram_basic/);
        assert.doesNotMatch(message, /rate limit/i);
        return true;
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
    console.error = originalConsoleError;
    restoreEnvironment();
  }
});

test("Account 2 requests use the current token after credentials change", async () => {
  const isolatedGraphApi = await loadFreshGraphApi();
  const restoreEnvironment = configureTestEnvironment("test-primary-token");
  process.env.META_API_2_ACCESS_TOKEN = "test-expired-secondary-token";
  process.env.META_API_2_IG_USER_ID = secondaryUserId;
  process.env.META_API_2_VERSION = "v27.0";
  process.env.META_API_2_BASE_URL = "https://graph.facebook.com";
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(input);
    requests.push({ url, authorization: init.headers.Authorization });
    if (url.searchParams.get("user_id") === primaryUserId) {
      return Response.json(
        {
          error: {
            message: "This API call could not be completed due to resource limits",
            code: 18,
            error_subcode: 2207034,
          },
        },
        { status: 400 },
      );
    }
    if (init.headers.Authorization === "Bearer test-expired-secondary-token") {
      return Response.json(
        {
          error: {
            message: "Error validating access token: Session has expired",
            code: 190,
            error_subcode: 463,
          },
        },
        { status: 401 },
      );
    }
    if (url.pathname.endsWith("/ig_hashtag_search")) {
      return Response.json({ data: [{ id: "888777666" }] });
    }
    return Response.json({ data: [] });
  };

  try {
    await assert.rejects(
      isolatedGraphApi.discoverInstagramHashtag(
        "lemon",
        { page: "initial" },
        "meta-api-2",
      ),
      (error) =>
        error instanceof isolatedGraphApi.InstagramGraphApiError &&
        error.details.metaCode === 190 &&
        /access token expired/i.test(
          isolatedGraphApi.getInstagramGraphErrorMessage(error),
        ),
    );
    assert.equal(requests.length, 1);

    await assert.rejects(
      isolatedGraphApi.discoverInstagramHashtag(
        "lemon",
        { page: "initial" },
        "meta-api-2",
      ),
      (error) =>
        error instanceof isolatedGraphApi.InstagramGraphApiError &&
        error.details.metaCode === 190,
    );
    assert.equal(requests.length, 1);

    process.env.META_API_2_ACCESS_TOKEN = "test-refreshed-secondary-token";
    const result = await isolatedGraphApi.discoverInstagramHashtag(
      "lemon",
      { page: "initial" },
      "meta-api-2",
    );

    assert.equal(result.activeAccountId, secondaryUserId);
    assert.equal(requests.length, 4);
    assert.ok(
      requests.slice(1).every(
        (request) =>
          request.url.searchParams.get("user_id") === secondaryUserId &&
          request.authorization === "Bearer test-refreshed-secondary-token",
      ),
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnvironment();
  }
});

test("does not retry Account 1 until its resource-limit cooldown expires", async () => {
  const isolatedGraphApi = await loadFreshGraphApi();
  const restoreEnvironment = configureTestEnvironment("test-primary-token");
  process.env.META_API_2_ACCESS_TOKEN = "test-secondary-token";
  process.env.META_API_2_IG_USER_ID = secondaryUserId;
  process.env.META_API_2_VERSION = "v27.0";
  process.env.META_API_2_BASE_URL = "https://graph.facebook.com";
  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  let now = originalNow();
  let primarySearchCount = 0;
  Date.now = () => now;
  globalThis.fetch = async (input) => {
    const url = new URL(input);
    if (
      url.pathname.endsWith("/ig_hashtag_search") &&
      url.searchParams.get("user_id") === primaryUserId
    ) {
      primarySearchCount += 1;
      return Response.json(
        {
          error: {
            message: "This API call could not be completed due to resource limits",
            code: 18,
            error_subcode: 2207034,
          },
        },
        { status: 400 },
      );
    }
    if (url.pathname.endsWith("/ig_hashtag_search")) {
      return Response.json({ data: [{ id: "888777666" }] });
    }
    return Response.json({ data: [] });
  };

  try {
    await assert.rejects(
      isolatedGraphApi.discoverInstagramHashtag(
        "lemon",
        { page: "initial" },
        "meta-api-1",
      ),
      isolatedGraphApi.InstagramRateLimitError,
    );
    assert.equal(primarySearchCount, 1);

    await assert.rejects(
      isolatedGraphApi.discoverInstagramHashtag(
        "another",
        { page: "initial" },
        "meta-api-1",
      ),
      isolatedGraphApi.InstagramRateLimitError,
    );
    assert.equal(primarySearchCount, 1);

    now += 7 * 24 * 60 * 60 * 1000 + 1;
    await assert.rejects(
      isolatedGraphApi.discoverInstagramHashtag(
        "lemon",
        { page: "initial" },
        "meta-api-1",
      ),
      isolatedGraphApi.InstagramRateLimitError,
    );
    assert.equal(primarySearchCount, 2);
  } finally {
    Date.now = originalNow;
    globalThis.fetch = originalFetch;
    restoreEnvironment();
  }
});

test("does not switch to Account 2 when Account 1 is unavailable", async () => {
  const restoreEnvironment = configureTestEnvironment("test-primary-token");
  process.env.META_API_2_ACCESS_TOKEN = "test-secondary-token";
  process.env.META_API_2_IG_USER_ID = secondaryUserId;
  process.env.META_API_2_VERSION = "v27.0";
  process.env.META_API_2_BASE_URL = "https://graph.facebook.com";
  process.env.META_API_MAX_RETRIES = "0";
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(input);
    requests.push({
      userId: url.searchParams.get("user_id"),
      path: url.pathname,
      authorization: init.headers.Authorization,
    });
    if (init.headers.Authorization === "Bearer test-primary-token") {
      throw new TypeError("fetch failed");
    }
    if (url.pathname.endsWith("/ig_hashtag_search")) {
      return Response.json({ data: [{ id: "987654321123" }] });
    }
    return Response.json({ data: [{ id: url.pathname }] });
  };

  try {
    await assert.rejects(
      graphApi.discoverInstagramHashtag("lemon", { page: "initial" }, "meta-api-1"),
      (error) =>
        error instanceof graphApi.InstagramGraphApiError &&
        /network error/i.test(error.details.metaMessage ?? ""),
    );
    assert.equal(requests.length, 1);
    assert.deepEqual(
      requests.map((request) => [request.userId, request.authorization]),
      [[primaryUserId, "Bearer test-primary-token"]],
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnvironment();
  }
});

test("rejects an incorrectly mapped Account 2 user ID before making a request", async () => {
  const isolatedGraphApi = await loadFreshGraphApi();
  const restoreEnvironment = configureTestEnvironment("test-primary-token");
  process.env.META_API_2_ACCESS_TOKEN = "test-secondary-token";
  process.env.META_API_2_IG_USER_ID = "200200200";
  process.env.META_API_2_VERSION = "v27.0";
  process.env.META_API_2_BASE_URL = "https://graph.facebook.com";
  process.env.META_API_MAX_RETRIES = "0";
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (input) => {
    requests.push(new URL(input));
    return Response.json(
      {
        error: {
          message: "This API call could not be completed due to resource limits",
          code: 18,
          error_subcode: 2207034,
        },
      },
      { status: 400 },
    );
  };

  try {
    await assert.rejects(
      isolatedGraphApi.discoverInstagramHashtag(
        "lemon",
        { page: "initial" },
        "meta-api-2",
      ),
      (error) =>
        error instanceof isolatedGraphApi.InstagramConfigurationError &&
        /configured Instagram User ID/.test(error.message),
    );
    assert.equal(requests.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnvironment();
  }
});

test("does not switch accounts for a primary invalid-token error", async () => {
  const isolatedGraphApi = await loadFreshGraphApi();
  const restoreEnvironment = configureTestEnvironment("test-primary-token");
  process.env.META_API_2_ACCESS_TOKEN = "test-secondary-token";
  process.env.META_API_2_IG_USER_ID = secondaryUserId;
  process.env.META_API_2_VERSION = "v27.0";
  process.env.META_API_2_BASE_URL = "https://graph.facebook.com";
  process.env.META_API_MAX_RETRIES = "0";
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (input) => {
    const url = new URL(input);
    requests.push(url);
    return Response.json(
      {
        error: {
          message: "Invalid OAuth access token",
          code: 190,
        },
      },
      { status: 401 },
    );
  };

  try {
    await assert.rejects(
      isolatedGraphApi.discoverInstagramHashtag("lemon", { page: "initial" }),
      (error) =>
        error instanceof isolatedGraphApi.InstagramGraphApiError &&
        error.details.metaCode === 190,
    );
    assert.equal(requests.length, 1);
    assert.equal(
      requests[0].searchParams.get("user_id"),
      primaryUserId,
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnvironment();
  }
});

test("uses the returned hashtag ID and only supported hashtag media fields", async () => {
  const restoreEnvironment = configureTestEnvironment("test-primary-token");
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(input);
    requests.push({ url, authorization: init.headers.Authorization });
    if (url.pathname === "/v27.0/ig_hashtag_search") {
      return Response.json({ data: [{ id: "987654321" }] });
    }

    assert.ok(
      url.pathname === "/v27.0/987654321/recent_media" ||
        url.pathname === "/v27.0/987654321/top_media",
    );
    assert.equal(url.searchParams.get("user_id"), primaryUserId);
    assert.equal(
      url.searchParams.get("fields"),
      "id,caption,media_type,media_url,permalink,children{id,media_type,media_url}",
    );
    assert.equal(url.searchParams.has("access_token"), false);
    assert.equal(init.headers.Authorization, "Bearer test-primary-token");
    const isRecent = url.pathname.endsWith("/recent_media");
    return Response.json({
      data: [
        isRecent
          ? {
              id: "recent-id",
              caption: "Meta-returned caption",
              media_type: "CAROUSEL_ALBUM",
              permalink: "https://www.instagram.com/p/test-post/",
              children: {
                data: [
                  {
                    id: "recent-child-id",
                    media_type: "IMAGE",
                    media_url: "https://scontent.cdninstagram.com/test-child.jpg",
                  },
                ],
              },
              timestamp: "must-not-be-used",
              username: "must-not-be-used",
            }
          : {
              id: "top-id",
              caption: "Meta-returned caption",
              media_type: "IMAGE",
              media_url: "https://scontent.cdninstagram.com/test.jpg",
              permalink: "https://www.instagram.com/p/test-post/",
              timestamp: "must-not-be-used",
              username: "must-not-be-used",
            },
      ],
    });
  };

  try {
    const result = await graphApi.discoverInstagramHashtag("lemon", {
      page: "initial",
    });
    const hashtagRequest = requests.find(
      ({ url }) => url.pathname === "/v27.0/ig_hashtag_search",
    );
    assert.ok(hashtagRequest);
    assert.equal(hashtagRequest.url.searchParams.get("q"), "lemon");
    assert.equal(hashtagRequest.url.searchParams.get("user_id"), primaryUserId);
    assert.equal(hashtagRequest.url.searchParams.get("fields"), "id");
    assert.ok(
      requests.some(
        ({ url }) => url.pathname === "/v27.0/987654321/recent_media",
      ),
    );
    assert.ok(
      requests.some(
        ({ url }) => url.pathname === "/v27.0/987654321/top_media",
      ),
    );
    assert.equal(result.hashtagId, "987654321");
    assert.equal(result.activeAccountId, primaryUserId);
    assert.deepEqual(result.pagination, {
      recentAfter: null,
      topAfter: null,
    });
    assert.equal(result.media.length, 2);
    assert.ok(result.media.every((post) => post.timestamp === null));
    assert.ok(result.media.every((post) => post.username === null));
    assert.ok(result.media.every((post) => post.likesCount === null));
    const carousel = result.media.find((post) => post.id === "recent-id");
    assert.equal(carousel.mediaUrl, null);
    assert.equal(carousel.children[0].id, "recent-child-id");
    assert.equal(
      carousel.children[0].previewUrl,
      "https://scontent.cdninstagram.com/test-child.jpg",
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnvironment();
  }
});

test("uses the exact recent_media paging.next URL and binds cursors to their hashtag", async () => {
  const restoreEnvironment = configureTestEnvironment("test-primary-token");
  const originalFetch = globalThis.fetch;
  const nextUrl =
    "https://graph.facebook.com/v27.0/987654321/recent_media?user_id=17841463799146136&fields=id%2Ccaption%2Cmedia_type%2Cmedia_url%2Cpermalink&after=cursor-two";
  const requests = [];
  globalThis.fetch = async (input) => {
    const rawUrl = String(input);
    const url = new URL(rawUrl);
    requests.push(rawUrl);
    if (url.pathname === "/v27.0/ig_hashtag_search") {
      return Response.json({ data: [{ id: "987654321" }] });
    }
    if (rawUrl === nextUrl) {
      return Response.json({ data: [{ id: "page-two", media_type: "IMAGE" }] });
    }
    if (url.pathname.endsWith("/recent_media")) {
      return Response.json({
        data: [{ id: "page-one", media_type: "IMAGE" }],
        paging: { next: nextUrl },
      });
    }
    return Response.json({ data: [] });
  };

  try {
    const firstPage = await graphApi.discoverInstagramHashtag("lemon", {
      page: "initial",
    });
    assert.ok(firstPage.pagination.recentAfter);

    await assert.rejects(
      graphApi.discoverInstagramHashtag("lime", {
        page: "next",
        recentAfter: firstPage.pagination.recentAfter,
      }),
      (error) => error instanceof graphApi.InstagramHashtagCursorError,
    );
    const requestCountBeforeAccountMismatch = requests.length;
    process.env.META_API_1_IG_USER_ID = "17841469999999999";
    await assert.rejects(
      graphApi.discoverInstagramHashtag("lemon", {
        page: "next",
        recentAfter: firstPage.pagination.recentAfter,
      }),
      (error) => error instanceof graphApi.InstagramHashtagCursorError,
    );
    process.env.META_API_1_IG_USER_ID = primaryUserId;
    assert.equal(requests.length, requestCountBeforeAccountMismatch);

    const beforeNextPage = requests.length;
    const secondPage = await graphApi.discoverInstagramHashtag("lemon", {
      page: "next",
      recentAfter: firstPage.pagination.recentAfter,
    });
    assert.ok(requests.slice(beforeNextPage).includes(nextUrl));
    assert.ok(secondPage.media.some((post) => post.id === "page-two"));
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnvironment();
  }
});

test("continues recent_media from paging.cursors.after when paging.next is absent", async () => {
  const restoreEnvironment = configureTestEnvironment("test-primary-token");
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (input) => {
    const url = new URL(input);
    requests.push(url);
    if (url.pathname === "/v27.0/ig_hashtag_search") {
      return Response.json({ data: [{ id: "987654321" }] });
    }
    if (url.pathname.endsWith("/recent_media")) {
      if (url.searchParams.get("after") === "recent-after-only") {
        return Response.json({
          data: [{ id: "recent-page-two", media_type: "IMAGE" }],
        });
      }
      return Response.json({
        data: [{ id: "recent-page-one", media_type: "IMAGE" }],
        paging: { cursors: { after: "recent-after-only" } },
      });
    }
    return Response.json({ data: [{ id: "top-page-one", media_type: "IMAGE" }] });
  };

  try {
    const firstPage = await graphApi.discoverInstagramHashtag("lemon", {
      page: "initial",
    });
    assert.ok(firstPage.pagination.recentAfter);

    const requestCountBeforeNextPage = requests.length;
    const secondPage = await graphApi.discoverInstagramHashtag(
      "lemon",
      {
        page: "next",
        recentAfter: firstPage.pagination.recentAfter,
      },
    );

    const nextRequests = requests.slice(requestCountBeforeNextPage);
    assert.equal(nextRequests.length, 1);
    assert.equal(nextRequests[0].pathname, "/v27.0/987654321/recent_media");
    assert.equal(nextRequests[0].searchParams.get("after"), "recent-after-only");
    assert.ok(
      secondPage.media.some((post) => post.id === "recent-page-two"),
    );
    assert.equal(secondPage.pagination.recentAfter, null);
    assert.equal(
      requests.filter(({ pathname }) => pathname === "/v27.0/ig_hashtag_search")
        .length,
      1,
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnvironment();
  }
});

test("stops Recent pagination when Meta returns an empty page with a cursor", async () => {
  const restoreEnvironment = configureTestEnvironment("test-primary-token");
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = new URL(input);
    if (url.pathname === "/v27.0/ig_hashtag_search") {
      return Response.json({ data: [{ id: "987654321" }] });
    }
    if (url.pathname.endsWith("/recent_media")) {
      if (url.searchParams.has("after")) {
        return Response.json({
          data: [],
          paging: {
            cursors: { after: "empty-page-after" },
            next: "https://graph.facebook.com/v27.0/987654321/recent_media?user_id=17841463799146136&after=empty-page-after",
          },
        });
      }
      return Response.json({
        data: [{ id: "recent-page-one", media_type: "IMAGE" }],
        paging: { cursors: { after: "recent-after" } },
      });
    }
    return Response.json({ data: [] });
  };

  try {
    const firstPage = await graphApi.discoverInstagramHashtag("lemon", {
      page: "initial",
    });
    const secondPage = await graphApi.discoverInstagramHashtag(
      "lemon",
      {
        page: "next",
        recentAfter: firstPage.pagination.recentAfter,
      },
    );

    assert.deepEqual(secondPage.media, []);
    assert.equal(secondPage.pagination.recentAfter, null);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnvironment();
  }
});

test("surfaces an invalid hashtag cursor without silently restarting page one", async () => {
  const restoreEnvironment = configureTestEnvironment("test-primary-token");
  const originalFetch = globalThis.fetch;
  const nextUrl =
    "https://graph.facebook.com/v27.0/987654321/recent_media?user_id=17841463799146136&fields=id%2Ccaption%2Cmedia_type%2Cmedia_url%2Cpermalink&after=expired";
  const requests = [];
  globalThis.fetch = async (input) => {
    const rawUrl = String(input);
    const url = new URL(rawUrl);
    requests.push(rawUrl);
    if (url.pathname === "/v27.0/ig_hashtag_search") {
      return Response.json({ data: [{ id: "987654321" }] });
    }
    if (rawUrl === nextUrl) {
      return Response.json(
        {
          error: {
            message: "Invalid after cursor",
            code: 100,
            error_subcode: 2207001,
          },
        },
        { status: 400 },
      );
    }
    if (url.pathname.endsWith("/recent_media")) {
      return Response.json({
        data: [{ id: "page-one", media_type: "IMAGE" }],
        paging: { next: nextUrl },
      });
    }
    return Response.json({ data: [] });
  };

  try {
    const firstPage = await graphApi.discoverInstagramHashtag("lemon", {
      page: "initial",
    });
    assert.ok(firstPage.pagination.recentAfter);
    await assert.rejects(
      graphApi.discoverInstagramHashtag("lemon", {
        page: "next",
        recentAfter: firstPage.pagination.recentAfter,
      }),
      (error) =>
        error instanceof graphApi.InstagramGraphApiError &&
        error.details.metaMessage === "Invalid after cursor",
    );

    assert.equal(requests.filter((url) => url === nextUrl).length, 1);
    assert.equal(
      requests.filter(
        (rawUrl) =>
          new URL(rawUrl).pathname ===
          "/v27.0/987654321/recent_media",
      ).length,
      2,
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnvironment();
  }
});

test("keeps generic Meta code 100 diagnostics and does not switch accounts", async () => {
  const restoreEnvironment = configureTestEnvironment("test-primary-token");
  process.env.META_API_2_ACCESS_TOKEN = "test-secondary-token";
  process.env.META_API_2_IG_USER_ID = secondaryUserId;
  process.env.META_API_2_VERSION = "v27.0";
  process.env.META_API_2_BASE_URL = "https://graph.facebook.com";
  process.env.INSTAGRAM_API_FALLBACK_ENABLED = "true";
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (input) => {
    const url = new URL(input);
    requests.push(url);
    if (url.pathname.endsWith("/ig_hashtag_search")) {
      return Response.json({ data: [{ id: "987654321" }] });
    }
    if (url.pathname.endsWith("/recent_media")) {
      return Response.json(
        {
          error: {
            message: "Unsupported field timestamp on this object",
            type: "OAuthException",
            code: 100,
            error_subcode: 33,
            fbtrace_id: "trace-100",
          },
        },
        { status: 400 },
      );
    }
    return Response.json({ data: [{ id: "top-result", media_type: "IMAGE" }] });
  };

  try {
    const result = await graphApi.discoverInstagramHashtag("lemon", {
      page: "initial",
    });
    assert.equal(result.activeAccountId, primaryUserId);
    assert.equal(
      requests.every(
        (url) => url.searchParams.get("user_id") === primaryUserId,
      ),
      true,
    );
    assert.match(result.warnings[0].message, /requested fields/i);
    assert.match(result.warnings[0].message, /Unsupported field timestamp/);
    assert.match(result.warnings[0].message, /HTTP 400/);
    assert.match(result.warnings[0].message, /Meta code 100, subcode 33/);
    assert.match(result.warnings[0].message, /trace-100/);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnvironment();
  }
});

test("logs a failed media edge and keeps posts without media URLs", async () => {
  const token = "test-only-media-token";
  const restoreEnvironment = configureTestEnvironment(token);
  const originalFetch = globalThis.fetch;
  const originalConsoleError = console.error;
  const logs = [];

  globalThis.fetch = async (input) => {
    const url = new URL(input);
    if (url.pathname.endsWith("/ig_hashtag_search")) {
      return Response.json({ data: [{ id: "12345" }] });
    }
    if (url.pathname.endsWith("/recent_media")) {
      return Response.json(
        {
          error: {
            message: `Expired ${token}`,
            code: 190,
            error_subcode: 463,
          },
        },
        { status: 401 },
      );
    }
    if (url.pathname.endsWith("/top_media")) {
      return Response.json({
        data: [{ id: "post-without-url", media_type: "IMAGE" }],
      });
    }
    throw new Error("Unexpected test endpoint");
  };
  console.error = (...args) => logs.push(args);

  try {
    const result = await graphApi.discoverInstagramHashtag("ai", {
      page: "initial",
    });

    assert.equal(result.hashtagId, "12345");
    assert.equal(result.media.length, 1);
    assert.equal(result.media[0].mediaUrl, null);
    assert.match(result.warnings[0].message, /recent_media/);
    assert.match(result.warnings[0].message, /HTTP 401/);
    assert.doesNotMatch(result.warnings[0].message, new RegExp(token));
    assert.equal(logs[0][1].endpoint, "recent_media");
    assert.equal(logs[0][1].httpStatus, 401);
    assert.equal(logs[0][1].metaCode, 190);
    assert.equal(logs[0][1].metaSubcode, 463);
    assert.doesNotMatch(JSON.stringify(logs), new RegExp(token));
  } finally {
    globalThis.fetch = originalFetch;
    console.error = originalConsoleError;
    restoreEnvironment();
  }
});
