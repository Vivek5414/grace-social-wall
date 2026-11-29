import "server-only";

import {
  InstagramHashtagQuotaError,
  InstagramProviderError,
  type HashtagQuotaEntry,
  type HashtagQuotaSnapshot,
  type InstagramHashtagMediaResult,
  type InstagramHashtagSearchResult,
  type InstagramMediaKind,
  type InstagramMetaProvider,
  type InstagramProviderDashboard,
  type InstagramProviderHealth,
  type InstagramProviderId,
  type InstagramProviderStatus,
  type InstagramTestDashboardState,
} from "./types";
import { instagramProviderLabels } from "../provider-labels";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_HASHTAG_LIMIT = 30;
const META_RESOURCE_LIMIT_CODE = 18;
const META_RESOURCE_LIMIT_SUBCODE = 2207034;
const META_RESOURCE_LIMIT_ERROR = "META_HASHTAG_QUOTA_EXHAUSTED";
const META_RESOURCE_COOLDOWN_ERROR = "META_HASHTAG_COOLDOWN_ACTIVE";

interface TrackedHashtag {
  hashtag: string;
  firstQueriedAt: number;
}

export interface HashtagQuotaTracker {
  reserve(
    accountId: string,
    hashtag: string,
    now: number,
  ): { allowed: boolean; isNew: boolean };
  snapshot(accountId: string | null, now: number): HashtagQuotaSnapshot;
}

interface ProviderHealthState {
  health: InstagramProviderHealth;
  lastError: string | null;
}

interface ResourceLimitState {
  providerId: InstagramProviderId;
  expiresAt: number;
}

export interface ProviderManagerOptions {
  hashtagLimit?: number;
  now?: () => number;
  quotaTracker?: HashtagQuotaTracker;
}

function positiveInteger(value: string | undefined, fallback: number): number {
  if (!value || !/^\d+$/.test(value)) return fallback;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function cleanExpired(
  accountHashtags: Map<string, TrackedHashtag>,
  now: number,
): void {
  for (const [hashtag, entry] of accountHashtags) {
    if (entry.firstQueriedAt + SEVEN_DAYS_MS <= now) {
      accountHashtags.delete(hashtag);
    }
  }
}

export function createHashtagQuotaTracker(
  limit = DEFAULT_HASHTAG_LIMIT,
): HashtagQuotaTracker {
  const accounts = new Map<string, Map<string, TrackedHashtag>>();

  function getAccount(accountId: string): Map<string, TrackedHashtag> {
    let account = accounts.get(accountId);
    if (!account) {
      account = new Map();
      accounts.set(accountId, account);
    }
    return account;
  }

  return {
    reserve(accountId, hashtag, now) {
      const account = getAccount(accountId);
      cleanExpired(account, now);
      if (account.has(hashtag)) return { allowed: true, isNew: false };
      if (account.size >= limit) return { allowed: false, isNew: false };
      account.set(hashtag, { hashtag, firstQueriedAt: now });
      return { allowed: true, isNew: true };
    },

    snapshot(accountId, now) {
      const account = accountId ? getAccount(accountId) : new Map();
      cleanExpired(account, now);
      const hashtags: HashtagQuotaEntry[] = Array.from(account.values())
        .sort((left, right) => left.firstQueriedAt - right.firstQueriedAt)
        .map((entry) => ({
          hashtag: entry.hashtag,
          accountId: accountId as string,
          firstQueriedAt: new Date(entry.firstQueriedAt).toISOString(),
          expiresAt: new Date(
            entry.firstQueriedAt + SEVEN_DAYS_MS,
          ).toISOString(),
        }));
      const used = hashtags.length;

      return {
        accountId,
        uniqueHashtagsUsed: used,
        limit,
        availableSlots: Math.max(0, limit - used),
        hashtags,
        authoritative: false,
        note: "Locally tracked in this server process; Meta's account-level usage is authoritative.",
      };
    },
  };
}

export function normalizeHashtag(
  input: string,
  provider: InstagramProviderId = "meta-api-1",
): string {
  const value = input.trim().replace(/^#+/, "").normalize("NFKC");
  if (!/^[\p{L}\p{N}_]{1,100}$/u.test(value)) {
    throw new InstagramProviderError(
      provider,
      "invalid_request",
      "INVALID_HASHTAG",
      "Enter a hashtag containing only letters, numbers, or underscores (up to 100 characters).",
    );
  }
  return value.toLocaleLowerCase("en-US");
}

function healthForError(error: InstagramProviderError): InstagramProviderHealth {
  if (error.kind === "rate_limit") {
    return error.code === "LOCAL_HASHTAG_QUOTA_EXHAUSTED" ||
      error.code === META_RESOURCE_LIMIT_ERROR ||
      error.code === META_RESOURCE_COOLDOWN_ERROR
      ? "quota_exhausted"
      : "rate_limited";
  }
  if (error.kind === "authentication") return "auth_error";
  if (error.kind === "permission") return "permission_error";
  return "error";
}

function providerError(
  provider: InstagramProviderId,
  error: unknown,
): InstagramProviderError {
  if (error instanceof InstagramProviderError) return error;
  return new InstagramProviderError(
    provider,
    "api",
    "PROVIDER_REQUEST_FAILED",
    "The Instagram provider request failed.",
  );
}

function providerStatus(
  provider: InstagramMetaProvider,
  health: ProviderHealthState,
): InstagramProviderStatus {
  return { ...provider.getStatus(), ...health };
}

export class InstagramProviderManager {
  private readonly health = new Map<InstagramProviderId, ProviderHealthState>();
  private readonly resourceLimits = new Map<string, ResourceLimitState>();
  private readonly active = { provider: null as InstagramProviderId | null };
  private readonly quotaTracker: HashtagQuotaTracker;
  private readonly clock: () => number;
  private readonly hashtagLimit: number;

  constructor(
    private readonly providers: readonly InstagramMetaProvider[],
    options: ProviderManagerOptions = {},
  ) {
    this.hashtagLimit =
      options.hashtagLimit ??
      positiveInteger(
        process.env.INSTAGRAM_MAX_HASHTAGS_PER_ACCOUNT,
        DEFAULT_HASHTAG_LIMIT,
      );
    this.clock = options.now ?? Date.now;
    this.quotaTracker =
      options.quotaTracker ?? createHashtagQuotaTracker(this.hashtagLimit);
    for (const provider of providers) {
      this.health.set(provider.id, { health: "untested", lastError: null });
    }
  }

  getDashboardState(): InstagramTestDashboardState {
    this.clearExpiredResourceLimits();
    const providers: InstagramProviderDashboard[] = this.providers.map(
      (provider) => {
        const status = providerStatus(
          provider,
          this.health.get(provider.id) ?? {
            health: "untested",
            lastError: null,
          },
        );
        const conflict = this.conflictingProvider(provider);
        if (conflict && status.accountId) {
          status.configured = false;
          status.health = "error";
          status.lastError =
            `${provider.label} and ${conflict.label} must use different Instagram Professional accounts.`;
        }
        return {
          provider: status,
          quota: this.quotaTracker.snapshot(status.accountId, this.clock()),
        };
      },
    );

    return {
      providers,
      activeProvider: this.active.provider,
      autoFetchEnabled: false,
    };
  }

  async searchHashtag(
    input: string,
    providerId: InstagramProviderId,
  ): Promise<InstagramHashtagSearchResult> {
    const hashtag = normalizeHashtag(input, providerId);
    const provider = this.findProvider(providerId);
    this.active.provider = provider.id;
    try {
      const hashtagId = await this.searchWithProvider(provider, hashtag);
      return {
        hashtag,
        hashtagId,
        provider: provider.id,
        accountId: provider.getStatus().accountId as string,
        dashboard: this.getDashboardState(),
      };
    } catch (error) {
      const safeError = providerError(provider.id, error);
      this.recordError(safeError);
      throw safeError;
    }
  }

  async fetchHashtagMedia(
    input: string,
    providerId: InstagramProviderId,
    kind: InstagramMediaKind,
  ): Promise<InstagramHashtagMediaResult> {
    const hashtag = normalizeHashtag(input, providerId);
    const provider = this.findProvider(providerId);
    this.active.provider = provider.id;
    const hashtagId = await this.searchWithProvider(provider, hashtag);
    try {
      const posts = await provider.fetchMedia(hashtagId, kind);
      this.recordSuccess(provider);
      return {
        hashtag,
        hashtagId,
        kind,
        provider: provider.id,
        accountId: provider.getStatus().accountId as string,
        posts,
        dashboard: this.getDashboardState(),
      };
    } catch (error) {
      const safeError = providerError(provider.id, error);
      this.recordError(safeError);
      throw safeError;
    }
  }

  private findProvider(id: InstagramProviderId): InstagramMetaProvider {
    const provider = this.providers.find((candidate) => candidate.id === id);
    if (!provider) {
      throw new InstagramProviderError(
        id,
        "invalid_request",
        "UNKNOWN_PROVIDER",
        "Select a valid Instagram provider.",
      );
    }
    return provider;
  }

  private async searchWithProvider(
    provider: InstagramMetaProvider,
    hashtag: string,
  ): Promise<string> {
    const config = provider.getStatus();
    const conflict = this.conflictingProvider(provider);
    if (conflict && config.accountId) {
      const error = new InstagramProviderError(
        provider.id,
        "configuration",
        "DUPLICATE_INSTAGRAM_ACCOUNT",
        `${provider.label} and ${conflict.label} must use different Instagram Professional accounts.`,
      );
      this.recordError(error);
      throw error;
    }
    if (!config.configured || !config.accountId) {
      const error = new InstagramProviderError(
        provider.id,
        "configuration",
        "PROVIDER_NOT_CONFIGURED",
        `${provider.label} is not configured. Add its Instagram account ID and access token on the server.`,
      );
      this.recordError(error);
      throw error;
    }

    const now = this.clock();
    const resourceLimit = this.resourceLimits.get(config.accountId);
    if (resourceLimit && resourceLimit.expiresAt > now) {
      const error = new InstagramProviderError(
        provider.id,
        "rate_limit",
        META_RESOURCE_COOLDOWN_ERROR,
        `Meta's hashtag-search quota is exhausted for ${instagramProviderLabels[provider.id]} (error 18/2207034). Select another configured account or Apify, or wait for a slot to become available in Meta's rolling seven-day quota window.`,
        META_RESOURCE_LIMIT_CODE,
        400,
        META_RESOURCE_LIMIT_SUBCODE,
      );
      this.recordError(error);
      throw error;
    }
    if (resourceLimit) this.resourceLimits.delete(config.accountId);

    const reservation = this.quotaTracker.reserve(
      config.accountId,
      hashtag,
      now,
    );
    if (!reservation.allowed) {
      const error = new InstagramHashtagQuotaError(
        provider.id,
        this.hashtagLimit,
      );
      this.recordError(error);
      throw error;
    }

    try {
      const hashtagId = await provider.searchHashtag(hashtag);
      this.recordSuccess(provider);
      return hashtagId;
    } catch (error) {
      const safeError = providerError(provider.id, error);
      this.recordError(safeError);
      throw safeError;
    }
  }

  private conflictingProvider(
    provider: InstagramMetaProvider,
  ): InstagramMetaProvider | undefined {
    const accountId = provider.getStatus().accountId;
    if (!accountId) return undefined;
    return this.providers.find(
      (candidate) =>
        candidate.id !== provider.id &&
        candidate.getStatus().accountId === accountId,
    );
  }

  private recordSuccess(provider: InstagramMetaProvider): void {
    this.health.set(provider.id, { health: "available", lastError: null });
  }

  private recordError(error: InstagramProviderError): void {
    const provider = this.providers.find(
      (candidate) => candidate.id === error.provider,
    );
    const accountId = provider?.getStatus().accountId;
    if (
      accountId &&
      error.code === META_RESOURCE_LIMIT_ERROR &&
      error.metaCode === META_RESOURCE_LIMIT_CODE &&
      error.metaSubcode === META_RESOURCE_LIMIT_SUBCODE
    ) {
      this.resourceLimits.set(accountId, {
        providerId: error.provider,
        expiresAt: this.clock() + SEVEN_DAYS_MS,
      });
    }

    const label = provider?.label ?? "Instagram provider";
    this.health.set(error.provider, {
      health: healthForError(error),
      lastError: `${label}: ${error.message}`,
    });
  }

  private clearExpiredResourceLimits(): void {
    const now = this.clock();
    for (const [accountId, limit] of this.resourceLimits) {
      if (limit.expiresAt > now) continue;
      this.resourceLimits.delete(accountId);
      const health = this.health.get(limit.providerId);
      if (
        health?.health === "quota_exhausted" &&
        health.lastError?.includes("quota exhausted")
      ) {
        this.health.set(limit.providerId, {
          health: "untested",
          lastError: null,
        });
      }
    }
  }
}

export function createInstagramProviderManager(
  providers: readonly InstagramMetaProvider[],
  options?: ProviderManagerOptions,
): InstagramProviderManager {
  return new InstagramProviderManager(providers, options);
}
