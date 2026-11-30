"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock3,
  Image as ImageIcon,
  LoaderCircle,
  RefreshCw,
  Search,
  Video,
} from "lucide-react";
import type {
  InstagramDiscoveredMedia,
} from "@/lib/instagram/types";
import type {
  InstagramDiscoveryResponse,
  InstagramProviderSelection,
} from "@/lib/instagram/types";
import { instagramProviderLabels } from "@/lib/instagram/provider-labels";
import type {
  InstagramHashtagMediaResult,
  InstagramHashtagSearchResult,
  InstagramMediaKind,
  InstagramProviderId,
  InstagramTestDashboardState,
} from "@/lib/instagram/providers/types";

interface InstagramTestDashboardProps {
  initialDashboard: InstagramTestDashboardState;
}

interface SelectedHashtag {
  hashtag: string;
  provider: InstagramProviderSelection;
  activeProvider: InstagramProviderId | "apify";
  fallbackFrom: InstagramProviderId | null;
}

interface ApiErrorBody {
  error?: string | {
    message?: string;
    dashboard?: InstagramTestDashboardState;
  };
}

async function readJson<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw new Error("The server returned an invalid response.");
  }
}

function providerLabel(provider: InstagramProviderSelection): string {
  return instagramProviderLabels[provider];
}

function automaticAccountLabel(provider: InstagramProviderId): string {
  return providerLabel(provider);
}

function isProviderSelection(value: string): value is InstagramProviderSelection {
  return value === "automatic" ||
    value === "apify" ||
    value === "meta-api-1" ||
    value === "meta-api-2" ||
    value === "meta-api-3" ||
    value === "meta-api-4" ||
    value === "meta-api-5";
}

function healthLabel(
  status: InstagramTestDashboardState["providers"][number]["provider"],
): string {
  if (!status.configured) return "Not configured";
  switch (status.health) {
    case "available":
      return "Available";
    case "rate_limited":
      return "Rate limited";
    case "auth_error":
      return "Authentication error";
    case "permission_error":
      return "Permission error";
    case "quota_exhausted":
      return "Hashtag quota exhausted";
    case "error":
      return "Request error";
    default:
      return "Configured · not tested";
  }
}

function formatTimestamp(value: string | null): string {
  if (!value) return "Date unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Date unavailable"
    : date.toLocaleString();
}

function getErrorMessage(body: ApiErrorBody, fallback: string): string {
  const error = body.error;
  if (!error) return fallback;
  if (typeof error === "string") return error;
  return error.message || fallback;
}

export default function InstagramTestDashboard({
  initialDashboard,
}: InstagramTestDashboardProps) {
  const [dashboard, setDashboard] = useState(initialDashboard);
  const [hashtagInput, setHashtagInput] = useState("");
  const [searchProvider, setSearchProvider] =
    useState<InstagramProviderSelection>("automatic");
  const [selected, setSelected] = useState<SelectedHashtag | null>(null);
  const [posts, setPosts] = useState<InstagramDiscoveredMedia[]>([]);
  const [apifyPosts, setApifyPosts] = useState<InstagramDiscoveredMedia[]>([]);
  const [latestKind, setLatestKind] = useState<InstagramMediaKind>("recent");
  const [busy, setBusy] = useState<string | null>(null);
  const [requestMessage, setRequestMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function searchHashtag(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const hashtag = hashtagInput.trim();
    if (!hashtag) {
      setErrorMessage("Enter a hashtag to search.");
      return;
    }

    setBusy("search");
    setRequestMessage(`Searching #${hashtag.replace(/^#+/, "")}…`);
    setErrorMessage(null);
    setSelected(null);
    setPosts([]);
    setApifyPosts([]);
    try {
      if (searchProvider === "apify") {
        const parameters = new URLSearchParams({
          hashtag: hashtag.replace(/^#+/, ""),
          provider: "apify",
          dateRange: "24h",
        });
        const response = await fetch(
          `/api/instagram/discover?${parameters.toString()}`,
          { cache: "no-store" },
        );
        const body = await readJson<InstagramDiscoveryResponse & ApiErrorBody>(
          response,
        );
        if (!response.ok) {
          throw new Error(
            getErrorMessage(body, "Apify hashtag search failed."),
          );
        }
        setSelected({
          hashtag: body.hashtag,
          provider: "apify",
          activeProvider: "apify",
          fallbackFrom: null,
        });
        setApifyPosts(body.media);
        setRequestMessage(
          `Apify returned ${body.media.length} posts. Choose Recent or Top to view them.`,
        );
        return;
      }

      const response = await fetch(
        `/api/instagram/ig_hashtag_search?q=${encodeURIComponent(hashtag)}&provider=${searchProvider}`,
        { cache: "no-store" },
      );
      const body = await readJson<InstagramHashtagSearchResult & ApiErrorBody>(
        response,
      );
      if (!response.ok) {
        if (typeof body.error === "object" && body.error.dashboard) {
          setDashboard(body.error.dashboard);
        }
        throw new Error(getErrorMessage(body, "Hashtag search failed."));
      }
      setSelected({
        hashtag: body.hashtag,
        provider: searchProvider,
        activeProvider: body.provider,
        fallbackFrom: body.fallbackFrom,
      });
      setDashboard(body.dashboard);
      setRequestMessage(body.fallbackFrom
        ? `${automaticAccountLabel(body.fallbackFrom)} unavailable. Automatically switched to ${automaticAccountLabel(body.provider)}.`
        : `Hashtag found. ${searchProvider === "automatic" ? `Automatic — ${automaticAccountLabel(body.provider)}` : providerLabel(body.provider)} handled the request.`);
    } catch (error) {
      setRequestMessage("Hashtag search failed.");
      setErrorMessage(
        error instanceof Error ? error.message : "Hashtag search failed.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function fetchPosts(kind: InstagramMediaKind) {
    if (!selected) {
      setErrorMessage("Search a hashtag before requesting its posts.");
      return;
    }

    setBusy(kind);
    setLatestKind(kind);
    setRequestMessage(`Fetching ${kind} posts for #${selected.hashtag}…`);
    setErrorMessage(null);
    try {
      if (selected.provider === "apify") {
        const result = apifyPosts.filter((post) =>
          post.sources.includes(kind),
        );
        setPosts(result);
        setRequestMessage(
          `${result.length} ${kind} post${result.length === 1 ? "" : "s"} returned by Apify.`,
        );
        return;
      }

      const parameters = new URLSearchParams({
        q: selected.hashtag,
        provider: selected.provider,
        kind,
      });
      if (selected.provider === "automatic") {
        parameters.set("activeProvider", selected.activeProvider);
      }
      const response = await fetch(
        `/api/instagram/media?${parameters.toString()}`,
        { cache: "no-store" },
      );
      const body = await readJson<InstagramHashtagMediaResult & ApiErrorBody>(
        response,
      );
      if (!response.ok) {
        if (typeof body.error === "object" && body.error.dashboard) {
          setDashboard(body.error.dashboard);
        }
        throw new Error(getErrorMessage(body, "Fetching Instagram posts failed."));
      }
      setPosts(body.posts);
      setSelected({
        ...selected,
        hashtag: body.hashtag,
        activeProvider: body.provider,
        fallbackFrom: body.fallbackFrom,
      });
      setDashboard(body.dashboard);
      setRequestMessage(body.fallbackFrom
        ? `${automaticAccountLabel(body.fallbackFrom)} unavailable. Automatically switched to ${automaticAccountLabel(body.provider)}. ${body.posts.length} ${kind} posts returned.`
        : `${body.posts.length} ${kind} post${body.posts.length === 1 ? "" : "s"} returned by ${selected.provider === "automatic" ? `Automatic — ${automaticAccountLabel(body.provider)}` : providerLabel(body.provider)}.`);
    } catch (error) {
      setRequestMessage("Post request failed.");
      setErrorMessage(
        error instanceof Error ? error.message : "Fetching Instagram posts failed.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function manualRefresh() {
    if (selected) {
      await fetchPosts(latestKind);
      return;
    }

    setBusy("refresh");
    setRequestMessage("Refreshing local provider status…");
    setErrorMessage(null);
    try {
      const response = await fetch("/api/instagram/test-status", {
        cache: "no-store",
      });
      const body = await readJson<InstagramTestDashboardState & ApiErrorBody>(
        response,
      );
      if (!response.ok) {
        throw new Error(
          getErrorMessage(body, "Provider status could not be refreshed."),
        );
      }
      setDashboard(body);
      setRequestMessage("Provider status refreshed. No Meta request was made.");
    } catch (error) {
      setRequestMessage("Status refresh failed.");
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Provider status could not be refreshed.",
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="instagram-test-content">
      <header className="instagram-test-header">
        <div>
          <p className="eyebrow">Instagram · Provider API test</p>
          <h1>Instagram provider selection</h1>
          <p>
            Search and fetch only when you choose. Loading this page never calls
            Meta, and no background requests are made.
          </p>
        </div>
        <button
          type="button"
          className="secondary-button instagram-refresh-button"
          onClick={manualRefresh}
          disabled={busy !== null}
        >
          {busy === "refresh" || busy === "recent" || busy === "top" ? (
            <LoaderCircle size={16} className="instagram-spin" aria-hidden="true" />
          ) : (
            <RefreshCw size={16} aria-hidden="true" />
          )}
          Manual Refresh
        </button>
      </header>

      {errorMessage && (
        <p className="notice-banner error" role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          {errorMessage}
        </p>
      )}

      <section className="instagram-provider-grid" aria-label="Instagram provider status">
        {dashboard.providers.map(({ provider, quota }) => (
          <article className="instagram-provider-card" key={provider.id}>
            <div className="instagram-provider-card-heading">
              <div>
                <p className="eyebrow">{provider.label}</p>
                <h2>{healthLabel(provider)}</h2>
              </div>
              <span
                className={`instagram-health-dot ${provider.configured ? provider.health : "unconfigured"}`}
                aria-hidden="true"
              />
            </div>
            <dl className="instagram-provider-details">
              <div>
                <dt>Instagram account</dt>
                <dd>{provider.accountId ?? "Not configured"}</dd>
              </div>
              <div>
                <dt>Active provider</dt>
                <dd>
                  {dashboard.activeProvider === provider.id
                    ? "Yes"
                    : dashboard.activeProvider
                      ? "No"
                      : "No request yet"}
                </dd>
              </div>
              <div>
                <dt>Hashtags used · local</dt>
                <dd>
                  {quota.uniqueHashtagsUsed} / {quota.limit}
                </dd>
              </div>
              <div>
                <dt>Available local slots</dt>
                <dd>{quota.availableSlots}</dd>
              </div>
            </dl>
            <p className="instagram-provider-note">
              {provider.lastError ??
                (provider.configured
                  ? `Graph API ${provider.version} · local quota is not authoritative.`
                  : "Set this provider's credentials in the server environment.")}
            </p>
            <div className="instagram-hashtag-list">
              <strong>Tracked hashtags</strong>
              {quota.hashtags.length ? (
                <ul>
                  {quota.hashtags.map((entry) => (
                    <li key={`${entry.accountId}:${entry.hashtag}`}>
                      <span>#{entry.hashtag}</span>
                      <span title={`Expires ${formatTimestamp(entry.expiresAt)}`}>
                        <Clock3 size={12} aria-hidden="true" />
                        {formatTimestamp(entry.expiresAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>No hashtags tracked in this server process.</p>
              )}
            </div>
          </article>
        ))}
      </section>

      <section className="content-panel instagram-search-panel" aria-label="Manual hashtag search">
        <div className="instagram-search-heading">
          <div>
            <h2>Search an Instagram hashtag</h2>
            <p>Each action makes a single user-initiated request flow.</p>
          </div>
          <span className="instagram-active-provider">
            Active: {dashboard.activeProvider ? providerLabel(dashboard.activeProvider) : "None"}
          </span>
        </div>
        <form className="instagram-search-form" onSubmit={searchHashtag}>
          <label className="sr-only" htmlFor="instagram-test-provider">
            Provider
          </label>
          <select
            id="instagram-test-provider"
            className="instagram-discovery-select"
            value={searchProvider}
            onChange={(event) => {
                if (!isProviderSelection(event.target.value)) {
                setErrorMessage("Select a valid Instagram provider.");
                return;
              }
              const provider = event.target.value;
              setSearchProvider(provider);
              setSelected(null);
              setPosts([]);
                setApifyPosts([]);
              setRequestMessage("Provider changed. Search again to load its results.");
              setErrorMessage(null);
            }}
            disabled={busy !== null}
          >
            <option value="automatic">{instagramProviderLabels.automatic}</option>
            <option value="meta-api-1">{instagramProviderLabels["meta-api-1"]}</option>
            <option value="meta-api-2">{instagramProviderLabels["meta-api-2"]}</option>
            <option value="meta-api-3">{instagramProviderLabels["meta-api-3"]}</option>
            <option value="meta-api-4">{instagramProviderLabels["meta-api-4"]}</option>
            <option value="meta-api-5">{instagramProviderLabels["meta-api-5"]}</option>
            <option value="apify">{instagramProviderLabels.apify}</option>
          </select>
          <label className="sr-only" htmlFor="instagram-test-hashtag">
            Hashtag
          </label>
          <span aria-hidden="true">#</span>
          <input
            id="instagram-test-hashtag"
            value={hashtagInput}
            onChange={(event) => setHashtagInput(event.target.value)}
            placeholder="community"
            maxLength={120}
            autoComplete="off"
          />
          <button type="submit" className="primary-button" disabled={busy !== null}>
            {busy === "search" ? (
              <LoaderCircle size={16} className="instagram-spin" aria-hidden="true" />
            ) : (
              <Search size={16} aria-hidden="true" />
            )}
            Search Hashtag
          </button>
        </form>

        <div className="instagram-action-row">
          <button
            type="button"
            className="secondary-button"
            onClick={() => fetchPosts("recent")}
            disabled={!selected || busy !== null}
          >
            <ImageIcon size={16} aria-hidden="true" />
            Fetch Recent Posts
          </button>
          <button
            type="button"
            className="secondary-button"
            onClick={() => fetchPosts("top")}
            disabled={!selected || busy !== null}
          >
            <Video size={16} aria-hidden="true" />
            Fetch Top Posts
          </button>
          {selected && (
            <span className="instagram-selected-hashtag">
              Selected: #{selected.hashtag} · {selected.provider === "automatic"
                  ? `Automatic — ${automaticAccountLabel(selected.activeProvider === "apify" ? "meta-api-1" : selected.activeProvider)}${selected.fallbackFrom ? " (Fallback)" : ""}`
                : providerLabel(selected.provider)}
            </span>
          )}
        </div>
      </section>

      <section className="content-panel instagram-results-panel" aria-label="Instagram posts">
        <div className="instagram-results-heading">
          <div>
            <h2>Posts returned</h2>
            <p>{requestMessage ?? "No request has been made yet."}</p>
          </div>
          <strong>{posts.length}</strong>
        </div>
        {posts.length ? (
          <div className="instagram-post-grid">
            {posts.map((post) => (
              <InstagramPostCard key={post.id} post={post} />
            ))}
          </div>
        ) : (
          <div className="instagram-empty-state">
            <CheckCircle2 size={22} aria-hidden="true" />
            <p>Posts will appear here after you request recent or top media.</p>
          </div>
        )}
      </section>
      <p className="instagram-quota-disclaimer">
        Manual account selection never switches providers. Automatic mode
        tries Accounts 1–5 sequentially and never falls back to Apify. Local
        quota usage is a best-effort estimate and Meta&apos;s account-level
        quota is authoritative.
      </p>
    </div>
  );
}

function InstagramPostCard({ post }: { post: InstagramDiscoveredMedia }) {
  const isVideo = post.mediaType === "VIDEO" || post.mediaType === "REELS";
  const mediaUrl = post.mediaUrl ?? post.previewUrl;

  return (
    <article className="instagram-post-card">
      <div className="instagram-post-media">
        {post.mediaType === "CAROUSEL_ALBUM" && post.children.length ? (
          <div className="instagram-carousel-preview">
            {post.children.slice(0, 4).map((child) =>
              child.mediaType === "VIDEO" && child.mediaUrl ? (
                <video
                  key={child.id}
                  preload="none"
                  poster={child.previewUrl ?? undefined}
                  src={child.mediaUrl}
                />
              ) : child.previewUrl || child.mediaUrl ? (
                // Carousel child media URLs are validated server-side.
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  key={child.id}
                  src={child.previewUrl ?? child.mediaUrl ?? ""}
                  alt={post.caption ?? "Instagram carousel item"}
                  loading="lazy"
                />
              ) : (
                <div className="instagram-post-no-media" key={child.id}>
                  Media unavailable
                </div>
              ),
            )}
          </div>
        ) : isVideo && post.mediaUrl ? (
          <video
            controls
            preload="none"
            poster={post.previewUrl ?? undefined}
            src={post.mediaUrl}
          >
            Video preview is unavailable in this browser.
          </video>
        ) : mediaUrl ? (
          // Meta media URLs are validated server-side before they reach this component.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={mediaUrl} alt={post.caption ?? "Instagram post"} loading="lazy" />
        ) : (
          <div className="instagram-post-no-media">Media preview unavailable</div>
        )}
        {post.mediaType && (
          <span className="instagram-post-type">
            {post.mediaType === "REELS" ? "Reel" : post.mediaType.toLowerCase()}
          </span>
        )}
      </div>
      <div className="instagram-post-copy">
        <div className="instagram-post-meta">
          {post.username && <strong>@{post.username}</strong>}
          <time dateTime={post.timestamp ?? undefined}>
            {formatTimestamp(post.timestamp)}
          </time>
        </div>
        <p>{post.caption || "No caption."}</p>
        {post.permalink && (
          <a href={post.permalink} target="_blank" rel="noreferrer">
            View on Instagram
          </a>
        )}
      </div>
    </article>
  );
}
