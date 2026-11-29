import "server-only";

import type {
  InstagramDiscoveredMedia,
  InstagramMediaAsset,
} from "@/lib/instagram/types";
import { instagramProviderLabels } from "../provider-labels";
import {
  InstagramProviderError,
  type InstagramMediaKind,
  type InstagramMetaProvider,
  type InstagramProviderId,
} from "./types";

interface ProviderEnvironment {
  id: InstagramProviderId;
  label: string;
  expectedAccountId: string | null;
  versionVariable: string;
  baseUrlVariable: string;
  accountIdVariable: string;
  accessTokenVariable: string;
}

interface ProviderConfiguration {
  version: string;
  baseUrl: string;
  accountId: string | null;
  accessToken: string | null;
  configured: boolean;
}

interface GraphRecord {
  [key: string]: unknown;
}

const rateLimitCodes = new Set([4, 17, 32, 613, 80002]);
const resourceLimitSubcodes = new Set([2207034]);
const mediaHosts = ["cdninstagram.com", "fbcdn.net", "fbsbx.com"];
const mediaFields =
  "id,caption,media_type,media_url,permalink,timestamp,like_count,children{id,media_type,media_url}";

function isRecord(value: unknown): value is GraphRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readConfiguration(environment: ProviderEnvironment): ProviderConfiguration {
  const version =
    process.env[environment.versionVariable]?.trim() || "v27.0";
  const baseUrl =
    process.env[environment.baseUrlVariable]?.trim() ||
    "https://graph.facebook.com";
  const accountId =
    process.env[environment.accountIdVariable]?.trim() || null;
  const accessToken =
    process.env[environment.accessTokenVariable]?.trim() || null;
  let base: URL | null = null;
  try {
    base = new URL(baseUrl);
  } catch {
    base = null;
  }

  const validBase = Boolean(
    base &&
      base.protocol === "https:" &&
      base.hostname === "graph.facebook.com" &&
      base.pathname === "/" &&
      !base.username &&
      !base.password &&
      !base.search &&
      !base.hash,
  );
  const validVersion = /^v\d+\.\d+$/.test(version);
  const validAccountId = Boolean(
    accountId &&
      /^\d+$/.test(accountId) &&
      (!environment.expectedAccountId ||
        accountId === environment.expectedAccountId),
  );

  return {
    version,
    baseUrl: validBase && base ? base.href.replace(/\/+$/, "") : baseUrl,
    accountId: validAccountId ? accountId : null,
    accessToken,
    configured: Boolean(validBase && validVersion && validAccountId && accessToken),
  };
}

function requiredConfiguration(
  environment: ProviderEnvironment,
): ProviderConfiguration & { accountId: string; accessToken: string } {
  const config = readConfiguration(environment);
  if (!config.configured || !config.accountId || !config.accessToken) {
    throw new InstagramProviderError(
      environment.id,
      "configuration",
      "PROVIDER_NOT_CONFIGURED",
      `${environment.label} is missing a valid Instagram account ID or server-side access token.`,
    );
  }
  return config as ProviderConfiguration & {
    accountId: string;
    accessToken: string;
  };
}

function safeMediaUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase();
    const allowed = mediaHosts.some(
      (host) => hostname === host || hostname.endsWith(`.${host}`),
    );
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      allowed
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function safePermalink(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      (url.hostname === "instagram.com" ||
        url.hostname === "www.instagram.com")
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function safeString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function mediaType(record: GraphRecord): string | null {
  return safeString(record.media_type);
}

function parseChildren(value: unknown, parentId: string): InstagramMediaAsset[] {
  if (!isRecord(value) || !Array.isArray(value.data)) return [];
  return value.data.flatMap((item, index) => {
    if (!isRecord(item)) return [];
    return [{
      id: safeString(item.id) ?? `${parentId}-child-${index}`,
      mediaType: mediaType(item),
      mediaUrl: safeMediaUrl(item.media_url),
      previewUrl: safeMediaUrl(item.media_url),
    }];
  });
}

function parseMedia(
  value: unknown,
  kind: InstagramMediaKind,
): InstagramDiscoveredMedia[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!isRecord(item)) return [];
    const id = safeString(item.id);
    if (!id) return [];
    return [{
      id,
      caption: safeString(item.caption),
      username: null,
      likesCount:
        typeof item.like_count === "number" &&
        Number.isInteger(item.like_count) &&
        item.like_count >= 0
          ? item.like_count
          : null,
      mediaType: mediaType(item),
      mediaUrl: safeMediaUrl(item.media_url),
      previewUrl: safeMediaUrl(item.media_url),
      permalink: safePermalink(item.permalink),
      timestamp: safeString(item.timestamp),
      children: parseChildren(item.children, id),
      sources: [kind],
    }];
  });
}

function errorKind(
  httpStatus: number,
  metaCode: number | null,
  metaSubcode: number | null,
): "rate_limit" | "authentication" | "permission" | "api" {
  if (
    httpStatus === 429 ||
    (metaCode !== null && rateLimitCodes.has(metaCode)) ||
    (metaCode === 18 &&
      metaSubcode !== null &&
      resourceLimitSubcodes.has(metaSubcode))
  ) {
    return "rate_limit";
  }
  if (metaCode === 190) return "authentication";
  if (metaCode === 200) return "permission";
  return "api";
}

function numericErrorCode(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  return null;
}

function graphError(
  environment: ProviderEnvironment,
  httpStatus: number,
  metaCode: number | null,
  metaSubcode: number | null,
  metaMessage: string | null,
): InstagramProviderError {
  const kind = errorKind(httpStatus, metaCode, metaSubcode);
  const providerLabel = instagramProviderLabels[environment.id];
  let message: string;
  if (metaCode === 18 && metaSubcode === 2207034) {
    message = `Meta's hashtag-search quota is exhausted for ${providerLabel} (error 18/2207034). Select another configured account or Apify, or wait for a slot to become available in Meta's rolling seven-day quota window.`;
  } else if (kind === "rate_limit") {
    message = `${providerLabel} reached a rate limit.`;
  } else if (kind === "authentication") {
    message = `${providerLabel} rejected its access token. Check its server-side credentials.`;
  } else if (kind === "permission") {
    message =
      `${providerLabel} was denied by Instagram because of a permissions error. Its token needs effective instagram_basic permission and access to the assigned Instagram account.`;
  } else if (
    typeof metaMessage === "string" &&
    /(?:unsupported.*version|version.*unsupported)/i.test(metaMessage)
  ) {
    message = `${providerLabel} uses an unsupported Graph API version. Check ${environment.versionVariable}.`;
  } else if (
    metaCode === 100 &&
    typeof metaMessage === "string" &&
    /user[_ ]?id|instagram.{0,30}(?:account|user)|invalid.*user/i.test(metaMessage)
  ) {
    message = `${providerLabel} rejected its Instagram User ID. Verify ${environment.accountIdVariable} matches the selected account.`;
  } else if (metaCode === 100) {
    message = `${providerLabel} rejected the Instagram hashtag ID or requested fields.`;
  } else {
    message = `${providerLabel} Graph API request failed (HTTP ${httpStatus}).`;
  }

  return new InstagramProviderError(
    environment.id,
    kind,
    kind === "rate_limit"
      ? metaCode === 18 &&
        metaSubcode !== null &&
        resourceLimitSubcodes.has(metaSubcode)
        ? "META_HASHTAG_QUOTA_EXHAUSTED"
        : "META_RATE_LIMITED"
      : kind === "authentication"
        ? "META_AUTHENTICATION_FAILED"
        : kind === "permission"
          ? "META_PERMISSION_DENIED"
          : "META_API_ERROR",
    message,
    metaCode,
    httpStatus,
    metaSubcode,
  );
}

async function graphGet(
  environment: ProviderEnvironment,
  path: string,
  parameters: Record<string, string>,
): Promise<unknown> {
  const config = requiredConfiguration(environment);
  let url: URL;
  try {
    url = new URL(
      `${config.version}/${path}`,
      `${config.baseUrl}/`,
    );
  } catch {
    throw new InstagramProviderError(
      environment.id,
      "configuration",
      "INVALID_GRAPH_API_URL",
      `${environment.label} has an invalid Graph API base URL.`,
    );
  }
  for (const [key, value] of Object.entries(parameters)) {
    url.searchParams.set(key, value);
  }

  let response: Response;
  try {
    response = await fetch(url, {
      cache: "no-store",
      headers: { Authorization: `Bearer ${config.accessToken}` },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    const timedOut =
      error instanceof Error && error.name === "TimeoutError";
    throw new InstagramProviderError(
      environment.id,
      timedOut ? "timeout" : "network",
      timedOut ? "META_REQUEST_TIMEOUT" : "META_NETWORK_ERROR",
      timedOut
        ?         `${environment.label} request timed out.`
        : `${environment.label} could not reach Instagram.`,
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new InstagramProviderError(
      environment.id,
      "api",
      "INVALID_META_RESPONSE",
      `${environment.label} returned an invalid response.`,
      null,
      response.status,
    );
  }

  const error = isRecord(payload) && isRecord(payload.error)
    ? payload.error
    : null;
  if (!response.ok || error) {
    throw graphError(
      environment,
      response.status,
      numericErrorCode(error?.code),
      numericErrorCode(error?.error_subcode),
      typeof error?.message === "string" ? error.message : null,
    );
  }
  return payload;
}

export function createMetaGraphProvider(
  environment: ProviderEnvironment,
): InstagramMetaProvider {
  return {
    id: environment.id,
    label: environment.label,

    getStatus() {
      const { version, baseUrl, accountId, configured } =
        readConfiguration(environment);
      return {
        id: environment.id,
        label: environment.label,
        accountId,
        version,
        baseUrl,
        configured,
      };
    },

    async searchHashtag(hashtag) {
      const status = readConfiguration(environment);
      const payload = await graphGet(environment, "ig_hashtag_search", {
        user_id: requiredConfiguration(environment).accountId,
        q: hashtag,
        fields: "id",
      });
      if (!isRecord(payload) || !Array.isArray(payload.data)) {
        throw new InstagramProviderError(
          environment.id,
          "api",
          "INVALID_HASHTAG_RESPONSE",
          `${environment.label} returned an invalid hashtag response.`,
        );
      }

      const match = payload.data.find(
        (item) => isRecord(item) && typeof item.id === "string" && /^\d+$/.test(item.id),
      );
      if (!isRecord(match) || typeof match.id !== "string") {
        throw new InstagramProviderError(
          environment.id,
          "not_found",
          "HASHTAG_NOT_FOUND",
          `${instagramProviderLabels[environment.id]}: no Instagram hashtag ID was returned for #${hashtag}.`,
        );
      }
      if (!status.configured) {
        throw new InstagramProviderError(
          environment.id,
          "configuration",
          "PROVIDER_NOT_CONFIGURED",
          `${environment.label} is not configured.`,
        );
      }
      return match.id;
    },

    async fetchMedia(hashtagId, kind) {
      if (!/^\d+$/.test(hashtagId)) {
        throw new InstagramProviderError(
          environment.id,
          "invalid_request",
          "INVALID_HASHTAG_ID",
          "The Instagram hashtag ID is invalid.",
        );
      }
      const accountId = requiredConfiguration(environment).accountId;
      const edge = kind === "recent" ? "recent_media" : "top_media";
      const payload = await graphGet(
        environment,
        `${hashtagId}/${edge}`,
        {
          user_id: accountId,
          fields: mediaFields,
          limit: "25",
        },
      );
      if (!isRecord(payload) || !Array.isArray(payload.data)) {
        throw new InstagramProviderError(
          environment.id,
          "api",
          "INVALID_MEDIA_RESPONSE",
          `${environment.label} returned an invalid media response.`,
        );
      }
      return parseMedia(payload.data, kind);
    },
  };
}
