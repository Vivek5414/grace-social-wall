import "server-only";

import { createHash, randomUUID } from "node:crypto";
import type {
  InstagramDiscoveredMedia,
  InstagramDiscoveryResponse,
  InstagramMetaProviderId,
  InstagramMediaAsset,
} from "./types";
import { instagramProviderLabels } from "./provider-labels";
export type {
  InstagramDateRange,
  InstagramDiscoveredMedia,
  InstagramDiscoveryProviderId,
  InstagramMetaProviderId,
  InstagramDiscoveryResponse,
  InstagramMediaAsset,
  InstagramMediaSource,
  InstagramRecentFeedResult,
} from "./types";

export type InstagramGraphEndpoint =
  | "account"
  | "media"
  | "media_detail"
  | "ig_hashtag_search"
  | "recent_media"
  | "top_media";

export interface InstagramGraphFailureDetails {
  endpoint: InstagramGraphEndpoint;
  httpStatus: number | null;
  metaMessage: string | null;
  metaCode: number | null;
  metaSubcode: number | null;
  metaType?: string | null;
  fbtraceId?: string | null;
}

export class InstagramConfigurationError extends Error {
  constructor(message = "Instagram Graph API account configuration is invalid.") {
    super(message);
    this.name = "InstagramConfigurationError";
  }
}

export class InstagramGraphApiError extends Error {
  constructor(readonly details: InstagramGraphFailureDetails) {
    super(details.metaMessage ?? "Instagram Graph API request failed.");
    this.name = "InstagramGraphApiError";
  }
}

export class InstagramRateLimitError extends InstagramGraphApiError {
  constructor(details: InstagramGraphFailureDetails) {
    super(details);
    this.name = "InstagramRateLimitError";
  }
}

interface InstagramConfig {
  providerId: InstagramMetaProviderId;
  accessToken: string;
  userId: string;
  apiVersion: string;
  baseUrl: string;
  timeoutMs: number;
  maxRetries: number;
  pageLimit: number;
  maxPages: number;
}

interface GraphRecord {
  [key: string]: unknown;
}

interface GraphPage {
  items: InstagramDiscoveredMedia[];
  next: string | null;
}

interface GraphResponse {
  payload: unknown;
  httpStatus: number;
}

const mediaFields =
  "id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,like_count,children{id,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp}";
const hashtagMediaFields =
  "id,caption,media_type,media_url,permalink,children{id,media_type,media_url}";
const requiredInstagramUserIds: Partial<
  Record<InstagramMetaProviderId, string>
> = {
  "meta-api-1": "17841463799146136",
  "meta-api-2": "17841475164391623",
  "meta-api-3": "17841439715991861",
  "meta-api-5": "17841428970425056",
};
const mediaHosts = ["cdninstagram.com", "fbcdn.net", "fbsbx.com"];
const rateLimitCodes = new Set([4, 17, 32, 613, 80002]);
const resourceLimitSubcodes = new Set([2207034]);
const resourceLimitCooldownMs = 7 * 24 * 60 * 60 * 1000;
const hashtagCursorLifetimeMs = 15 * 60 * 1000;
const maximumHashtagCursors = 10_000;

interface HashtagCursorEntry {
  nextUrl: string;
  accountId: string;
  hashtagId: string;
  hashtag: string;
  edge: "recent_media" | "top_media";
  expiresAt: number;
}

const hashtagCursors = new Map<string, HashtagCursorEntry>();
const resourceLimitCooldowns = new Map<string, number>();
const authenticationFailures = new Map<
  string,
  { tokenFingerprint: string; error: InstagramGraphApiError }
>();

export class InstagramHashtagCursorError extends Error {
  constructor(message = "Instagram pagination has expired. Search the hashtag again.") {
    super(message);
    this.name = "InstagramHashtagCursorError";
  }
}

export interface InstagramFeedMedia {
  id: string;
  caption: string | null;
  mediaType: string | null;
  mediaUrl: string | null;
  thumbnailUrl: string | null;
  permalink: string | null;
  timestamp: string | null;
  children: InstagramMediaAsset[];
}

export interface InstagramAccountInfo {
  id: string;
  username: string | null;
  accountType: string | null;
  mediaCount: number | null;
  profilePictureUrl: string | null;
}

export interface InstagramMediaSyncPage {
  posts: InstagramFeedMedia[];
  pageCount: number;
}

export interface InstagramMediaSyncResult {
  posts: InstagramFeedMedia[];
  pagesFetched: number;
  hasMore: boolean;
}

function isRecord(value: unknown): value is GraphRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getConfig(
  providerId: InstagramMetaProviderId = "meta-api-1",
): InstagramConfig {
  const accountNumber = providerId.slice(-1);
  const isPrimary = providerId === "meta-api-1";
  const accessToken =
    process.env[`META_API_${accountNumber}_ACCESS_TOKEN`]?.trim() ||
    (isPrimary
      ? process.env.META_ACCESS_TOKEN?.trim() ||
        process.env.INSTAGRAM_ACCESS_TOKEN?.trim()
      : undefined);
  const userId =
    process.env[`META_API_${accountNumber}_IG_USER_ID`]?.trim() ||
    (isPrimary
      ? process.env.META_IG_USER_ID?.trim() ||
        process.env.INSTAGRAM_USER_ID?.trim()
      : undefined);
  const apiVersion =
    process.env[`META_API_${accountNumber}_VERSION`]?.trim() ||
    (isPrimary ? process.env.META_GRAPH_API_VERSION?.trim() : undefined) ||
    "v27.0";
  const baseUrl =
    process.env[`META_API_${accountNumber}_BASE_URL`]?.trim() ||
    (isPrimary ? process.env.META_GRAPH_API_BASE_URL?.trim() : undefined) ||
    "https://graph.facebook.com";
  const timeoutMs = boundedInteger(process.env.META_API_TIMEOUT_MS, 15_000, 1_000, 60_000);
  const maxRetries = boundedInteger(process.env.META_API_MAX_RETRIES, 2, 0, 5);
  const pageLimit = boundedInteger(process.env.META_API_PAGE_LIMIT, 25, 1, 100);
  const maxPages = boundedInteger(process.env.META_API_MAX_PAGES, 10, 1, 100);
  let base: URL | null = null;
  try {
    base = new URL(baseUrl);
  } catch {
    base = null;
  }

  const accountLabel = instagramProviderLabels[providerId];
  const requiredUserId = requiredInstagramUserIds[providerId];
  if (requiredUserId && userId && userId !== requiredUserId) {
    throw new InstagramConfigurationError(
      `${accountLabel} must use its configured Instagram User ID.`,
    );
  }

  const configuredIds = ["1", "2", "3", "4", "5"]
    .map((number) => process.env[`META_API_${number}_IG_USER_ID`]?.trim())
    .filter((configuredId): configuredId is string => Boolean(configuredId));
  if (userId && configuredIds.filter((configuredId) => configuredId === userId).length > 1) {
    throw new InstagramConfigurationError(
      `${accountLabel} shares an Instagram User ID with another provider. Each Account must have its own Instagram User ID.`,
    );
  }

  if (
    !accessToken ||
    !userId ||
    !/^\d+$/.test(userId) ||
    !/^v\d+\.\d+$/.test(apiVersion) ||
    !base ||
    base.protocol !== "https:" ||
    base.username ||
    base.password ||
    base.search ||
    base.hash
  ) {
    throw new InstagramConfigurationError(
      `${accountLabel} configuration is incomplete or invalid. Check its Instagram User ID, Graph API version, base URL, and server-side access token.`,
    );
  }

  return {
    providerId,
    accessToken,
    userId,
    apiVersion,
    baseUrl: base.href.replace(/\/+$/, ""),
    timeoutMs,
    maxRetries,
    pageLimit,
    maxPages,
  };
}

function boundedInteger(
  value: string | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  if (!value || !/^\d+$/.test(value)) return fallback;
  return Math.min(maximum, Math.max(minimum, Number(value)));
}

function safeMetaMessage(value: unknown, accessToken: string): string | null {
  if (typeof value !== "string") return null;

  let message = value.split(accessToken).join("[redacted]");
  message = message
    .replace(
      /\b(access_token|appsecret_proof|client_secret)\s*[=:]\s*[^&\s,;]+/gi,
      "$1=[redacted]",
    )
    .replace(/Bearer\s+[^\s,;]+/gi, "Bearer [redacted]")
    .replace(/https?:\/\/[^\s"'<>]+/gi, "[URL redacted]")
    .replace(/\s+/g, " ")
    .trim();

  return message.length > 0 ? message.slice(0, 300) : null;
}

function numericErrorField(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  return null;
}

function cursorHashtagKey(hashtag: string): string {
  return hashtag.trim().replace(/^#+/, "").toLocaleLowerCase("en-US");
}

function cleanHashtagCursors(now = Date.now()): void {
  for (const [cursor, entry] of hashtagCursors) {
    if (entry.expiresAt <= now) hashtagCursors.delete(cursor);
  }
  while (hashtagCursors.size >= maximumHashtagCursors) {
    const oldestCursor = hashtagCursors.keys().next();
    if (oldestCursor.done) break;
    hashtagCursors.delete(oldestCursor.value);
  }
}

function safeHashtagNextUrl(
  value: unknown,
  config: InstagramConfig,
  hashtagId: string,
  edge: "recent_media" | "top_media",
): string | null {
  if (typeof value !== "string" || value.length > 8_192) return null;
  try {
    const next = new URL(value);
    const expectedPath = graphUrl(
      config,
      `${hashtagId}/${edge}`,
      {},
    ).pathname;
    const nextUserId = next.searchParams.get("user_id");
    const nextAccessToken = next.searchParams.get("access_token");
    if (
      next.protocol !== "https:" ||
      next.origin !== new URL(config.baseUrl).origin ||
      next.pathname !== expectedPath ||
      next.username ||
      next.password ||
      (nextUserId !== null && nextUserId !== config.userId) ||
      (nextAccessToken !== null && nextAccessToken !== config.accessToken)
    ) {
      return null;
    }
    next.searchParams.delete("access_token");
    next.searchParams.delete("appsecret_proof");
    return next.href;
  } catch {
    return null;
  }
}

function registerHashtagCursor(
  nextUrl: string | null,
  config: InstagramConfig,
  hashtag: string,
  hashtagId: string,
  edge: "recent_media" | "top_media",
): string | null {
  if (!nextUrl) return null;
  cleanHashtagCursors();
  const cursor = randomUUID();
  hashtagCursors.set(cursor, {
    nextUrl,
    accountId: config.userId,
    hashtagId,
    hashtag: cursorHashtagKey(hashtag),
    edge,
    expiresAt: Date.now() + hashtagCursorLifetimeMs,
  });
  return cursor;
}

function getHashtagCursor(
  cursor: string,
  config: InstagramConfig,
  hashtag: string,
  hashtagId: string,
  edge: "recent_media" | "top_media",
): string {
  cleanHashtagCursors();
  const entry = hashtagCursors.get(cursor);
  if (
    !entry ||
    entry.accountId !== config.userId ||
    entry.hashtagId !== hashtagId ||
    entry.hashtag !== cursorHashtagKey(hashtag) ||
    entry.edge !== edge
  ) {
    throw new InstagramHashtagCursorError(
      "This Instagram pagination cursor is invalid for this hashtag or account. Search the hashtag again.",
    );
  }
  return entry.nextUrl;
}

function createGraphApiError(
  details: InstagramGraphFailureDetails,
  rateLimited = false,
  providerId: InstagramMetaProviderId = "meta-api-1",
): InstagramGraphApiError {
  console.error("[instagram graph api] Request failed", {
    provider: instagramProviderLabels[providerId],
    ...details,
  });
  return rateLimited
    ? new InstagramRateLimitError(details)
    : new InstagramGraphApiError(details);
}

export function getInstagramGraphErrorMessage(
  error: InstagramGraphApiError,
  providerId: InstagramMetaProviderId = "meta-api-1",
): string {
  const {
    endpoint,
    httpStatus,
    metaCode,
    metaSubcode,
    metaMessage,
    metaType,
    fbtraceId,
  } =
    error.details;
  const accountNumber = providerId.slice(-1);
  const accountLabel = instagramProviderLabels[providerId];
  const status = httpStatus === null ? "" : ` (HTTP ${httpStatus})`;
  const metaError = metaCode === null
    ? ""
    : ` (Meta code ${metaCode}${metaSubcode === null ? "" : `, subcode ${metaSubcode}`})`;
  const diagnostics = [
    metaType ? `Meta error type ${metaType}.` : "",
    fbtraceId ? `Meta trace ID ${fbtraceId}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const actualMessage = metaMessage ? ` Meta message: ${metaMessage}` : "";

  if (error instanceof InstagramRateLimitError) {
    if (metaCode === 18 && metaSubcode === 2207034) {
      return `Meta's hashtag-search quota is exhausted for ${accountLabel} (error 18/2207034). Select another configured account or Apify, or wait for a slot to become available in Meta's rolling seven-day quota window.`;
    }
    return `Instagram rate limit reached during ${endpoint}${status}${metaError}.${actualMessage}${diagnostics ? ` ${diagnostics}` : ""}`;
  }
  if (metaCode === 200) {
    return `${accountLabel} was denied by Instagram because of a permissions error. Its system-user token needs effective instagram_basic permission and access to the assigned Instagram account.`;
  }
  if (metaCode === 190 && metaSubcode === 463) {
    return `${accountLabel} Instagram access token expired during ${endpoint}${status}${metaError}. Update that account's server-side access token and try again.${actualMessage}${diagnostics ? ` ${diagnostics}` : ""}`;
  }
  if (metaCode === 190) {
    return `${accountLabel} Instagram access token was rejected during ${endpoint}${status}${metaError}. Check that account's server-side credentials.${actualMessage}${diagnostics ? ` ${diagnostics}` : ""}`;
  }
  if (
    metaMessage &&
    /(?:unsupported.*version|version.*unsupported)/i.test(metaMessage)
  ) {
    return `${accountLabel} uses an unsupported Graph API version. Check META_API_${accountNumber}_VERSION.${actualMessage}${diagnostics ? ` ${diagnostics}` : ""}`;
  }
  if (metaCode === 100) {
    const message = (metaMessage ?? "").toLowerCase();
    const diagnosis = /invalid (?:pagination )?cursor|cursor (?:is )?(?:invalid|expired|malformed)|invalid after(?:\s|$)/i.test(
      metaMessage ?? "",
    )
      ? "Meta rejected the pagination cursor."
      : /hashtag.{0,30}(?:id|object)|(?:id|object).{0,30}hashtag/i.test(message)
        ? "Meta rejected the hashtag ID or media object."
        : /user_id|instagram account|instagram user/i.test(message)
          ? "Meta rejected the Instagram user_id for this request."
          : /unsupported.*field|field.*unsupported|unknown field/i.test(message)
            ? "Meta rejected one or more requested fields."
            : /unsupported get request|unsupported operation/i.test(message)
              ? "Meta does not support this operation for the requested object."
              : "Meta rejected this request; check the hashtag ID, Instagram user_id, fields, and endpoint.";
    return `${diagnosis} for ${accountLabel}; Instagram ${endpoint} failed${status}${metaError}.${actualMessage}${diagnostics ? ` ${diagnostics}` : ""}`;
  }

  return `Instagram ${endpoint} failed${status}${metaError}.${actualMessage}${diagnostics ? ` ${diagnostics}` : ""}`;
}

function graphUrl(
  config: InstagramConfig,
  path: string,
  parameters: Record<string, string>,
): URL {
  const url = new URL(`${config.apiVersion}/${path}`, `${config.baseUrl}/`);
  for (const [key, value] of Object.entries(parameters)) {
    url.searchParams.set(key, value);
  }
  return url;
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status >= 500;
}

function isProviderUnavailable(error: unknown): error is InstagramGraphApiError {
  if (!(error instanceof InstagramGraphApiError)) return false;
  if (error instanceof InstagramRateLimitError) return true;
  if (error.details.metaCode === 100 || error.details.metaCode === 190 ||
      error.details.metaCode === 200) {
    return false;
  }
  const status = error.details.httpStatus;
  return status === null || status === 408 || status === 425 || status >= 500;
}

function isConfirmedResourceLimit(
  error: unknown,
): error is InstagramRateLimitError {
  return error instanceof InstagramRateLimitError &&
    error.details.metaCode === 18 &&
    error.details.metaSubcode !== null &&
    resourceLimitSubcodes.has(error.details.metaSubcode);
}

function isResourceLimitCoolingDown(userId: string): boolean {
  const expiresAt = resourceLimitCooldowns.get(userId);
  if (expiresAt === undefined) return false;
  if (expiresAt <= Date.now()) {
    resourceLimitCooldowns.delete(userId);
    return false;
  }
  return true;
}

function createCachedResourceLimitError(): InstagramRateLimitError {
  return new InstagramRateLimitError({
    endpoint: "ig_hashtag_search",
    httpStatus: 400,
    metaMessage:
      "This API call could not be completed due to resource limits",
    metaCode: 18,
    metaSubcode: 2207034,
  });
}

function tokenFingerprint(config: InstagramConfig): string {
  return createHash("sha256").update(config.accessToken).digest("hex");
}

function getCachedAuthenticationFailure(
  config: InstagramConfig,
): InstagramGraphApiError | null {
  const cached = authenticationFailures.get(config.userId);
  if (!cached) return null;
  if (cached.tokenFingerprint !== tokenFingerprint(config)) {
    authenticationFailures.delete(config.userId);
    return null;
  }
  return cached.error;
}

async function discoverWithAuthenticationCache(
  hashtag: string,
  options: {
    page: "initial" | "next";
    recentAfter?: string;
    topAfter?: string;
  },
  config: InstagramConfig,
  providerId: InstagramMetaProviderId,
  hashtagId?: string,
): Promise<InstagramDiscoveryResponse> {
  const cachedFailure = getCachedAuthenticationFailure(config);
  if (cachedFailure) throw cachedFailure;

  try {
    return await discoverWithConfig(
      hashtag,
      options,
      config,
      providerId,
      hashtagId,
    );
  } catch (error) {
    if (
      error instanceof InstagramGraphApiError &&
      error.details.metaCode === 190
    ) {
      authenticationFailures.set(config.userId, {
        tokenFingerprint: tokenFingerprint(config),
        error,
      });
    }
    throw error;
  }
}

async function retryDelay(attempt: number): Promise<void> {
  await new Promise((resolve) =>
    setTimeout(resolve, Math.min(1_000, 200 * 2 ** attempt)),
  );
}

async function graphGetUrl(
  config: InstagramConfig,
  requestUrl: string | URL,
  endpoint: InstagramGraphEndpoint,
): Promise<GraphResponse> {
  let lastNetworkMessage = "A network error occurred before Meta returned a response.";

  for (let attempt = 0; attempt <= config.maxRetries; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(requestUrl, {
        cache: "no-store",
        headers: { Authorization: `Bearer ${config.accessToken}` },
        signal: AbortSignal.timeout(config.timeoutMs),
      });
    } catch (error) {
      lastNetworkMessage =
        error instanceof Error && error.name === "TimeoutError"
          ? `Instagram request timed out after ${config.timeoutMs} ms.`
          : "A network error occurred before Meta returned a response.";
      if (attempt < config.maxRetries) {
        await retryDelay(attempt);
        continue;
      }
      throw createGraphApiError({
        endpoint,
        httpStatus: null,
        metaMessage: lastNetworkMessage,
        metaCode: null,
        metaSubcode: null,
      }, false, config.providerId);
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw createGraphApiError({
        endpoint,
        httpStatus: response.status,
        metaMessage: "Meta returned a non-JSON response.",
        metaCode: null,
        metaSubcode: null,
      }, false, config.providerId);
    }

    const graphError =
      isRecord(payload) && "error" in payload && isRecord(payload.error)
        ? payload.error
        : null;
    const hasGraphError = isRecord(payload) && "error" in payload;
    const errorCode = numericErrorField(graphError?.code);
    const errorSubcode = numericErrorField(graphError?.error_subcode);
    const metaType =
      safeMetaMessage(graphError?.type, config.accessToken);
    const fbtraceId =
      typeof graphError?.fbtrace_id === "string"
        ? graphError.fbtrace_id.replace(/[^\w-]/g, "").slice(0, 128)
        : isRecord(payload) && typeof payload.fbtrace_id === "string"
          ? payload.fbtrace_id.replace(/[^\w-]/g, "").slice(0, 128)
          : null;

    if (!response.ok || !isRecord(payload) || hasGraphError) {
      const details: InstagramGraphFailureDetails = {
        endpoint,
        httpStatus: response.status,
        metaMessage: safeMetaMessage(
          graphError?.message,
          config.accessToken,
        ) ?? `Meta returned HTTP ${response.status} without a usable error message.`,
        metaCode: errorCode,
        metaSubcode: errorSubcode,
        metaType,
        fbtraceId,
      };
      if (isRetryableStatus(response.status) && attempt < config.maxRetries) {
        await retryDelay(attempt);
        continue;
      }
      throw createGraphApiError(
        details,
        response.status === 429 ||
          (errorCode !== null && rateLimitCodes.has(errorCode)) ||
          (errorCode === 18 &&
            errorSubcode !== null &&
            resourceLimitSubcodes.has(errorSubcode)),
          config.providerId,
      );
    }

    return { payload, httpStatus: response.status };
  }

  throw createGraphApiError({
    endpoint,
    httpStatus: null,
    metaMessage: lastNetworkMessage,
    metaCode: null,
    metaSubcode: null,
  }, false, config.providerId);
}

async function graphGet(
  config: InstagramConfig,
  path: string,
  parameters: Record<string, string>,
  endpoint: InstagramGraphEndpoint,
): Promise<GraphResponse> {
  return graphGetUrl(config, graphUrl(config, path, parameters), endpoint);
}

export function safeInstagramMediaUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;

  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase();
    const allowedHost = mediaHosts.some(
      (host) => hostname === host || hostname.endsWith(`.${host}`),
    );

    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      allowedHost
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export function safeInstagramPermalink(value: unknown): string | null {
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

function mediaType(value: GraphRecord): string | null {
  const type = safeString(value.media_type);
  return type === "VIDEO" && value.media_product_type === "REELS"
    ? "REELS"
    : type;
}

function parseChildren(value: unknown, parentId: string): InstagramMediaAsset[] {
  if (!isRecord(value) || !Array.isArray(value.data)) return [];

  return value.data.flatMap((child, index) => {
    if (!isRecord(child)) return [];
    return [
      {
        id: safeString(child.id) ?? `${parentId}-child-${index}`,
        mediaType: mediaType(child),
        mediaUrl: safeInstagramMediaUrl(child.media_url),
        previewUrl:
          safeInstagramMediaUrl(child.thumbnail_url) ??
          safeInstagramMediaUrl(child.media_url),
      },
    ];
  });
}

function parseFeedMedia(value: unknown): InstagramFeedMedia[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((item) => {
    if (!isRecord(item)) return [];
    const id = safeString(item.id);
    if (!id) return [];
    return [{
      id,
      caption: safeString(item.caption),
      mediaType: mediaType(item),
      mediaUrl: safeInstagramMediaUrl(item.media_url),
      thumbnailUrl: safeInstagramMediaUrl(item.thumbnail_url),
      permalink: safeInstagramPermalink(item.permalink),
      timestamp: safeString(item.timestamp),
      children: parseChildren(item.children, id),
    }];
  });
}

export function getConfiguredInstagramUserId(): string | null {
  const userId =
    process.env.META_API_1_IG_USER_ID?.trim() ||
    process.env.META_IG_USER_ID?.trim() ||
    process.env.INSTAGRAM_USER_ID?.trim() ||
    "";
  return /^\d+$/.test(userId) ? userId : null;
}

export async function fetchInstagramAccount(): Promise<InstagramAccountInfo> {
  const config = getConfig();
  const response = await graphGet(
    config,
    config.userId,
    {
      fields: "id,username,account_type,media_count,profile_picture_url",
    },
    "account",
  );
  const payload = response.payload;

  if (!isRecord(payload) || typeof payload.id !== "string") {
    throw createGraphApiError({
      endpoint: "account",
      httpStatus: response.httpStatus,
      metaMessage: "Meta returned an unexpected Instagram account response.",
      metaCode: null,
      metaSubcode: null,
    }, false, config.providerId);
  }

  return {
    id: payload.id,
    username: safeString(payload.username),
    accountType: safeString(payload.account_type),
    mediaCount:
      typeof payload.media_count === "number" &&
      Number.isInteger(payload.media_count) &&
      payload.media_count >= 0
        ? payload.media_count
        : null,
    profilePictureUrl: safeInstagramMediaUrl(payload.profile_picture_url),
  };
}

function safeMediaNextUrl(
  value: unknown,
  config: InstagramConfig,
): URL | null {
  if (typeof value !== "string" || value.length > 8_192) return null;
  try {
    const next = new URL(value);
    const firstPage = graphUrl(config, `${config.userId}/media`, {}).pathname;
    if (
      next.protocol !== "https:" ||
      next.origin !== new URL(config.baseUrl).origin ||
      next.pathname !== firstPage ||
      next.username ||
      next.password
    ) {
      return null;
    }
    next.searchParams.delete("access_token");
    next.searchParams.delete("appsecret_proof");
    return next;
  } catch {
    return null;
  }
}

function mediaPageUrl(config: InstagramConfig, after?: string): URL {
  const parameters: Record<string, string> = {
    fields: mediaFields,
    limit: String(config.pageLimit),
  };
  if (after) parameters.after = after;
  return graphUrl(config, `${config.userId}/media`, parameters);
}

function parseFeedPage(
  payload: unknown,
  config: InstagramConfig,
): { posts: InstagramFeedMedia[]; next: URL | null } | null {
  if (!isRecord(payload) || !Array.isArray(payload.data)) return null;
  const paging = isRecord(payload.paging) ? payload.paging : null;
  const cursors = paging && isRecord(paging.cursors) ? paging.cursors : null;
  const after = cursors ? safeString(cursors.after) : null;
  const next = safeMediaNextUrl(paging?.next, config) ??
    (after && after.length <= 2048 ? mediaPageUrl(config, after) : null);
  return { posts: parseFeedMedia(payload.data), next };
}

function isInvalidCursorError(error: unknown): error is InstagramGraphApiError {
  return error instanceof InstagramGraphApiError &&
    error.details.metaCode === 100 &&
    /invalid (?:pagination )?cursor|cursor (?:is )?(?:invalid|expired|malformed)|invalid after(?:\s|$)/i.test(
      error.details.metaMessage ?? "",
    );
}

function getHashtagCursorContext(
  hashtag: string,
  options: {
    page: "initial" | "next";
    recentAfter?: string;
    topAfter?: string;
  },
): { accountId: string; hashtagId: string } | null {
  const recent = options.recentAfter;
  const top = options.topAfter;
  if (!recent && !top) return null;
  cleanHashtagCursors();

  const recentEntry = recent ? hashtagCursors.get(recent) : null;
  const topEntry = top ? hashtagCursors.get(top) : null;
  const expectedHashtag = cursorHashtagKey(hashtag);
  if (
    (recent &&
      (!recentEntry ||
        recentEntry.edge !== "recent_media" ||
        recentEntry.hashtag !== expectedHashtag)) ||
    (top &&
      (!topEntry ||
        topEntry.edge !== "top_media" ||
        topEntry.hashtag !== expectedHashtag)) ||
    (recentEntry &&
      topEntry &&
      (recentEntry.accountId !== topEntry.accountId ||
        recentEntry.hashtagId !== topEntry.hashtagId))
  ) {
    throw new InstagramHashtagCursorError(
      "This Instagram pagination cursor belongs to a different hashtag or account. Search the hashtag again.",
    );
  }
  const entry = recentEntry ?? topEntry;
  return entry
    ? { accountId: entry.accountId, hashtagId: entry.hashtagId }
    : null;
}

export async function fetchInstagramMedia(
  onPage?: (page: InstagramMediaSyncPage) => Promise<void>,
): Promise<InstagramMediaSyncResult> {
  const config = getConfig();
  const postsById = new Map<string, InstagramFeedMedia>();
  const seenRequests = new Set<string>();
  let nextUrl: URL | null = mediaPageUrl(config);
  let pagesFetched = 0;
  let restarted = false;

  while (nextUrl && pagesFetched < config.maxPages) {
    const requestUrl = nextUrl;
    const requestKey = requestUrl.href;
    if (seenRequests.has(requestKey)) break;
    seenRequests.add(requestKey);
    pagesFetched += 1;

    let response: GraphResponse;
    try {
      response = await graphGetUrl(config, requestUrl, "media");
    } catch (error) {
      if (
        isInvalidCursorError(error) &&
        !restarted &&
        pagesFetched < config.maxPages
      ) {
        restarted = true;
        nextUrl = mediaPageUrl(config);
        seenRequests.clear();
        continue;
      }
      throw error;
    }

    const page = parseFeedPage(response.payload, config);
    if (!page) {
      throw createGraphApiError({
        endpoint: "media",
        httpStatus: response.httpStatus,
        metaMessage: "Meta returned an unexpected Instagram media response.",
        metaCode: null,
        metaSubcode: null,
      }, false, config.providerId);
    }

    const uniquePagePosts = page.posts.filter((post) => !postsById.has(post.id));
    for (const post of uniquePagePosts) postsById.set(post.id, post);
    if (onPage) await onPage({ posts: uniquePagePosts, pageCount: pagesFetched });
    nextUrl = page.next;
  }

  return {
    posts: [...postsById.values()],
    pagesFetched,
    hasMore: nextUrl !== null,
  };
}

export async function fetchInstagramMediaDetail(
  mediaId: string,
): Promise<InstagramFeedMedia> {
  if (!/^\d+$/.test(mediaId)) {
    throw new TypeError("Instagram media ID must contain only digits.");
  }
  const config = getConfig();
  const response = await graphGet(
    config,
    mediaId,
    { fields: mediaFields },
    "media_detail",
  );
  const posts = parseFeedMedia([response.payload]);
  if (posts.length !== 1) {
    throw createGraphApiError({
      endpoint: "media_detail",
      httpStatus: response.httpStatus,
      metaMessage: "Meta returned an unexpected Instagram media response.",
      metaCode: null,
      metaSubcode: null,
    }, false, config.providerId);
  }
  return posts[0];
}

function parseMedia(value: unknown): InstagramDiscoveredMedia[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((item) => {
    if (!isRecord(item)) return [];
    const id = safeString(item.id);
    if (!id) return [];

    return [
      {
        id,
        caption: safeString(item.caption),
        username: null,
        likesCount: null,
        mediaType: mediaType(item),
        mediaUrl: safeInstagramMediaUrl(item.media_url),
        previewUrl: safeInstagramMediaUrl(item.media_url),
        permalink: safeInstagramPermalink(item.permalink),
        timestamp: null,
        children: parseChildren(item.children, id),
        sources: [],
      },
    ];
  });
}

function parseGraphPage(
  payload: unknown,
  config: InstagramConfig,
  hashtagId: string,
  edge: "recent_media" | "top_media",
): GraphPage | null {
  if (!isRecord(payload) || !Array.isArray(payload.data)) {
    return null;
  }

  const paging = isRecord(payload.paging) ? payload.paging : null;
  const cursors = paging && isRecord(paging.cursors) ? paging.cursors : null;
  const after = cursors ? safeString(cursors.after) : null;
  const items = parseMedia(payload.data);
  return {
    items,
    next: items.length === 0
      ? null
      : safeHashtagNextUrl(paging?.next, config, hashtagId, edge) ??
        (after && after.length <= 2_048
          ? hashtagMediaPageUrl(config, hashtagId, edge, after).href
          : null),
  };
}

function hashtagMediaPageUrl(
  config: InstagramConfig,
  hashtagId: string,
  edge: "recent_media" | "top_media",
  after?: string,
): URL {
  const parameters: Record<string, string> = {
    user_id: config.userId,
    fields: hashtagMediaFields,
    limit: "10",
  };
  if (after) parameters.after = after;
  return graphUrl(config, `${hashtagId}/${edge}`, parameters);
}

async function findHashtagId(
  config: InstagramConfig,
  hashtag: string,
): Promise<string | null> {
  const response = await graphGet(
    config,
    "ig_hashtag_search",
    {
      user_id: config.userId,
      q: hashtag,
      fields: "id",
    },
    "ig_hashtag_search",
  );
  const payload = response.payload;

  if (!isRecord(payload) || !Array.isArray(payload.data)) {
    throw createGraphApiError({
      endpoint: "ig_hashtag_search",
      httpStatus: response.httpStatus,
      metaMessage: "Meta returned an unexpected hashtag-search response.",
      metaCode: null,
      metaSubcode: null,
    }, false, config.providerId);
  }

  const result = payload.data.find(
    (item) => isRecord(item) && typeof item.id === "string" && /^\d+$/.test(item.id),
  );
  return isRecord(result) ? safeString(result.id) : null;
}

async function fetchMediaPage(
  config: InstagramConfig,
  hashtag: string,
  hashtagId: string,
  edge: "recent_media" | "top_media",
  cursor?: string,
): Promise<GraphPage> {
  const firstPageUrl = hashtagMediaPageUrl(config, hashtagId, edge);
  let response: GraphResponse;
  if (cursor) {
    const nextUrl = getHashtagCursor(
      cursor,
      config,
      hashtag,
      hashtagId,
      edge,
    );
    response = await graphGetUrl(config, nextUrl, edge);
  } else {
    response = await graphGetUrl(config, firstPageUrl, edge);
  }

  const parsedPage = parseGraphPage(
    response.payload,
    config,
    hashtagId,
    edge,
  );
  const page = parsedPage
    ? {
        items: parsedPage.items,
        next: registerHashtagCursor(
          parsedPage.next,
          config,
          hashtag,
          hashtagId,
          edge,
        ),
      }
    : null;
  if (!page) {
    throw createGraphApiError({
      endpoint: edge,
      httpStatus: response.httpStatus,
      metaMessage: "Meta returned an unexpected media response.",
      metaCode: null,
      metaSubcode: null,
    }, false, config.providerId);
  }
  return page;
}

function combineMedia(
  recent: InstagramDiscoveredMedia[],
  top: InstagramDiscoveredMedia[],
): InstagramDiscoveredMedia[] {
  const combined = new Map<string, InstagramDiscoveredMedia>();

  for (const [source, posts] of [
    ["recent", recent],
    ["top", top],
  ] as const) {
    for (const post of posts) {
      const current = combined.get(post.id);
      if (!current) {
        combined.set(post.id, { ...post, sources: [source] });
        continue;
      }

      combined.set(post.id, {
        ...current,
        caption: current.caption ?? post.caption,
        username: current.username ?? post.username,
        likesCount: current.likesCount ?? post.likesCount,
        mediaType: current.mediaType ?? post.mediaType,
        mediaUrl: current.mediaUrl ?? post.mediaUrl,
        previewUrl: current.previewUrl ?? post.previewUrl,
        permalink: current.permalink ?? post.permalink,
        timestamp: current.timestamp ?? post.timestamp,
        children: current.children.length > 0 ? current.children : post.children,
        sources: current.sources.includes(source)
          ? current.sources
          : [...current.sources, source],
      });
    }
  }

  return [...combined.values()];
}

async function discoverWithConfig(
  hashtag: string,
  options: {
    page: "initial" | "next";
    recentAfter?: string;
    topAfter?: string;
  },
  config: InstagramConfig,
  providerId: InstagramMetaProviderId,
  knownHashtagId?: string,
): Promise<InstagramDiscoveryResponse> {
  const hashtagId = knownHashtagId ?? await findHashtagId(config, hashtag);

  if (!hashtagId) {
    return {
      provider: providerId,
      activeAccountId: config.userId,
      hashtag,
      dateRange: "24h",
      hashtagId: null,
      media: [],
      pagination: { recentAfter: null, topAfter: null },
      warnings: [],
    };
  }

  const loadRecent = options.page === "initial" || Boolean(options.recentAfter);
  const loadTop = options.page === "initial" || Boolean(options.topAfter);
  const recentRequest = loadRecent
    ? fetchMediaPage(
        config,
        hashtag,
        hashtagId,
        "recent_media",
        options.recentAfter,
      )
    : Promise.resolve(null);
  const topRequest = loadTop
    ? fetchMediaPage(
        config,
        hashtag,
        hashtagId,
        "top_media",
        options.topAfter,
      )
    : Promise.resolve(null);
  const [recentResult, topResult] = await Promise.allSettled([
    recentRequest,
    topRequest,
  ]);
  const recent = recentResult.status === "fulfilled" ? recentResult.value : null;
  const top = topResult.status === "fulfilled" ? topResult.value : null;
  const providerFailure = [recentResult, topResult].find(
    (result): result is PromiseRejectedResult =>
      result.status === "rejected" &&
      isProviderUnavailable(result.reason),
  );
  if (providerFailure) throw providerFailure.reason;

  if (!recent && !top) {
    const failures: unknown[] = [];
    if (recentResult.status === "rejected") failures.push(recentResult.reason);
    if (topResult.status === "rejected") failures.push(topResult.reason);
    const cursorFailure = failures.find(
      (error): error is InstagramHashtagCursorError =>
        error instanceof InstagramHashtagCursorError,
    );
    if (cursorFailure) throw cursorFailure;
    const graphFailure = failures.find(
      (error): error is InstagramGraphApiError =>
        error instanceof InstagramGraphApiError,
    );
    if (graphFailure) throw graphFailure;
    throw createGraphApiError({
      endpoint: loadRecent ? "recent_media" : "top_media",
      httpStatus: null,
      metaMessage: "Instagram media requests failed unexpectedly.",
      metaCode: null,
      metaSubcode: null,
    }, false, providerId);
  }

  function getMediaWarning(
    error: unknown,
    endpoint: InstagramGraphEndpoint,
  ) {
    if (error instanceof InstagramGraphApiError) {
      return getInstagramGraphErrorMessage(error, providerId);
    }
    return `Instagram ${endpoint} could not be loaded.`;
  }

  const warnings: InstagramDiscoveryResponse["warnings"] = [];
  if (loadRecent && recentResult.status === "rejected") {
    warnings.push({
      source: "recent",
      message: getMediaWarning(recentResult.reason, "recent_media"),
    });
  }
  if (loadTop && topResult.status === "rejected") {
    warnings.push({
      source: "top",
      message: getMediaWarning(topResult.reason, "top_media"),
    });
  }

  return {
    provider: providerId,
    activeAccountId: config.userId,
    hashtag,
    dateRange: "24h",
    hashtagId,
    media: combineMedia(recent?.items ?? [], top?.items ?? []),
    pagination: {
      recentAfter: recent?.next ?? null,
      topAfter: top?.next ?? null,
    },
    warnings,
  };
}

export async function discoverInstagramHashtag(
  hashtag: string,
  options: {
    page: "initial" | "next";
    recentAfter?: string;
    topAfter?: string;
  },
  providerId: InstagramMetaProviderId = "meta-api-1",
): Promise<InstagramDiscoveryResponse> {
  const cursorContext = getHashtagCursorContext(hashtag, options);
  let selectedConfig: InstagramConfig;
  try {
    selectedConfig = getConfig(providerId);
  } catch (error) {
    if (!cursorContext) throw error;
    throw new InstagramHashtagCursorError(
      "The Instagram account that owns this pagination cursor is no longer configured. Search the hashtag again.",
    );
  }
  if (cursorContext && cursorContext.accountId !== selectedConfig.userId) {
    throw new InstagramHashtagCursorError(
      "This Instagram pagination cursor belongs to a different provider account. Search the hashtag again with the original provider.",
    );
  }
  if (isResourceLimitCoolingDown(selectedConfig.userId)) {
    throw createCachedResourceLimitError();
  }
  try {
    return await discoverWithAuthenticationCache(
      hashtag,
      options,
      selectedConfig,
      providerId,
      cursorContext?.hashtagId,
    );
  } catch (error) {
    if (isConfirmedResourceLimit(error)) {
      resourceLimitCooldowns.set(
        selectedConfig.userId,
        Date.now() + resourceLimitCooldownMs,
      );
    }
    throw error;
  }
}
