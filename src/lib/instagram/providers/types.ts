import type {
  InstagramDiscoveredMedia,
  InstagramMetaProviderId,
} from "@/lib/instagram/types";
import { instagramProviderLabels } from "../provider-labels";

export type InstagramProviderId = InstagramMetaProviderId;
export type InstagramMediaKind = "recent" | "top";
export type InstagramProviderHealth =
  | "untested"
  | "available"
  | "rate_limited"
  | "auth_error"
  | "permission_error"
  | "quota_exhausted"
  | "error";
export type InstagramProviderErrorKind =
  | "configuration"
  | "rate_limit"
  | "authentication"
  | "permission"
  | "not_found"
  | "invalid_request"
  | "api"
  | "network"
  | "timeout";

export interface InstagramProviderStatus {
  id: InstagramProviderId;
  label: string;
  accountId: string | null;
  version: string;
  baseUrl: string;
  configured: boolean;
  health: InstagramProviderHealth;
  lastError: string | null;
}

export interface HashtagQuotaEntry {
  hashtag: string;
  accountId: string;
  firstQueriedAt: string;
  expiresAt: string;
}

export interface HashtagQuotaSnapshot {
  accountId: string | null;
  uniqueHashtagsUsed: number;
  limit: number;
  availableSlots: number;
  hashtags: HashtagQuotaEntry[];
  authoritative: false;
  note: string;
}

export interface InstagramProviderDashboard {
  provider: InstagramProviderStatus;
  quota: HashtagQuotaSnapshot;
}

export interface InstagramTestDashboardState {
  providers: InstagramProviderDashboard[];
  activeProvider: InstagramProviderId | null;
  autoFetchEnabled: false;
}

export interface InstagramHashtagSearchResult {
  hashtag: string;
  hashtagId: string;
  provider: InstagramProviderId;
  accountId: string;
  automatic: boolean;
  fallbackFrom: InstagramProviderId | null;
  dashboard: InstagramTestDashboardState;
}

export interface InstagramHashtagMediaResult {
  hashtag: string;
  hashtagId: string;
  kind: InstagramMediaKind;
  provider: InstagramProviderId;
  accountId: string;
  posts: InstagramDiscoveredMedia[];
  automatic: boolean;
  fallbackFrom: InstagramProviderId | null;
  dashboard: InstagramTestDashboardState;
}

export interface InstagramMetaProvider {
  readonly id: InstagramProviderId;
  readonly label: string;
  getStatus(): Omit<
    InstagramProviderStatus,
    "health" | "lastError"
  >;
  searchHashtag(hashtag: string): Promise<string>;
  fetchMedia(
    hashtagId: string,
    kind: InstagramMediaKind,
  ): Promise<InstagramDiscoveredMedia[]>;
}

export class InstagramProviderError extends Error {
  constructor(
    readonly provider: InstagramProviderId,
    readonly kind: InstagramProviderErrorKind,
    readonly code: string,
    message: string,
    readonly metaCode: number | null = null,
    readonly httpStatus: number | null = null,
    readonly metaSubcode: number | null = null,
  ) {
    super(message);
    this.name = "InstagramProviderError";
  }
}

export class InstagramHashtagQuotaError extends InstagramProviderError {
  constructor(provider: InstagramProviderId, limit: number) {
    super(
      provider,
      "rate_limit",
      "LOCAL_HASHTAG_QUOTA_EXHAUSTED",
      `The locally tracked seven-day hashtag quota is exhausted for ${instagramProviderLabels[provider]} (${limit} unique hashtags).`,
    );
    this.name = "InstagramHashtagQuotaError";
  }
}
