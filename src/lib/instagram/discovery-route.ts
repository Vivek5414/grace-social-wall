import "server-only";
import {
  InstagramConfigurationError,
  InstagramHashtagCursorError,
  InstagramGraphApiError,
  InstagramRateLimitError,
  getInstagramGraphErrorMessage,
} from "@/lib/instagram/graph-api";
import { apifyInstagramProvider } from "@/lib/instagram/apify-provider";
import {
  metaApi1InstagramProvider,
  metaApi2InstagramProvider,
  metaApi3InstagramProvider,
  metaApi4InstagramProvider,
  metaApi5InstagramProvider,
} from "@/lib/instagram/meta-provider";
import { instagramProviderLabels } from "@/lib/instagram/provider-labels";
import { InstagramProviderError } from "@/lib/instagram/provider-contract";
import type { InstagramHashtagProvider } from "@/lib/instagram/provider-contract";
import type {
  InstagramDateRange,
  InstagramDiscoveryProviderId,
} from "@/lib/instagram/types";

function jsonResponse(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

function validCursor(value: string | null): value is string {
  return value !== null && value.length > 0 && value.length <= 2048;
}

function dateRange(value: string | null): value is InstagramDateRange {
  return value === "24h" || value === "7d" || value === "30d";
}

function providerId(value: string | null): value is InstagramDiscoveryProviderId {
  return value === "apify" ||
    value === "meta-api-1" ||
    value === "meta-api-2" ||
    value === "meta-api-3" ||
    value === "meta-api-4" ||
    value === "meta-api-5";
}

const providers: Record<InstagramDiscoveryProviderId, InstagramHashtagProvider> = {
  apify: apifyInstagramProvider,
  "meta-api-1": metaApi1InstagramProvider,
  "meta-api-2": metaApi2InstagramProvider,
  "meta-api-3": metaApi3InstagramProvider,
  "meta-api-4": metaApi4InstagramProvider,
  "meta-api-5": metaApi5InstagramProvider,
};

function providerErrorMessage(
  provider: InstagramDiscoveryProviderId,
  message: string,
): string {
  const label = instagramProviderLabels[provider];
  return message.includes(label) ? message : `${label}: ${message}`;
}

export async function handleInstagramProviderDiscoveryRequest(
  request: Request,
): Promise<Response> {
  const parameters = new URL(request.url).searchParams;
  const hashtag = (parameters.get("hashtag") ?? "").trim().replace(/^#/, "");
  const requestedProvider = parameters.get("provider") ?? "meta-api-1";
  const requestedDateRange = parameters.get("dateRange") ?? "24h";
  const page = parameters.get("page") === "next" ? "next" : "initial";
  const recentAfter = parameters.get("recentAfter");
  const topAfter = parameters.get("topAfter");

  if (
    !hashtag ||
    hashtag.length > 100 ||
    !/^[A-Za-z0-9._-]+$/u.test(hashtag) ||
    !providerId(requestedProvider) ||
    !dateRange(requestedDateRange) ||
    (parameters.has("page") && page !== "next") ||
    (recentAfter !== null && !validCursor(recentAfter)) ||
    (topAfter !== null && !validCursor(topAfter)) ||
    (page === "next" && !validCursor(recentAfter) && !validCursor(topAfter))
  ) {
    return jsonResponse(
      { error: "Enter a valid hashtag, provider, and date range." },
      400,
    );
  }

  if (requestedProvider !== "apify" && requestedDateRange !== "24h") {
    return jsonResponse(
      {
        provider: requestedProvider,
        error: providerErrorMessage(
          requestedProvider,
          "Instagram Graph API recent hashtag media is limited to 24 hours. Choose 24 hours or use Apify.",
        ),
      },
      400,
    );
  }

  const provider = providers[requestedProvider];

  try {
    const result = await provider.search({
      hashtag,
      dateRange: requestedDateRange,
      page,
      recentAfter: validCursor(recentAfter) ? recentAfter : undefined,
      topAfter: validCursor(topAfter) ? topAfter : undefined,
    });
    return jsonResponse(result);
  } catch (error) {
    if (error instanceof InstagramConfigurationError) {
      return jsonResponse(
        {
          provider: requestedProvider,
          error: providerErrorMessage(requestedProvider, error.message),
        },
        503,
      );
    }
    if (error instanceof InstagramHashtagCursorError) {
      return jsonResponse(
        {
          provider: requestedProvider,
          error: providerErrorMessage(requestedProvider, error.message),
        },
        400,
      );
    }
    if (error instanceof InstagramProviderError) {
      return jsonResponse(
        {
          provider: requestedProvider,
          error: providerErrorMessage(requestedProvider, error.message),
        },
        error.httpStatus,
      );
    }
    if (error instanceof InstagramRateLimitError) {
      return jsonResponse(
        {
          provider: requestedProvider,
          error: providerErrorMessage(
            requestedProvider,
            requestedProvider === "apify"
              ? "Instagram Graph API request failed."
              : getInstagramGraphErrorMessage(error, requestedProvider),
          ),
        },
        429,
      );
    }
    if (error instanceof InstagramGraphApiError) {
      return jsonResponse(
        {
          provider: requestedProvider,
          error: providerErrorMessage(
            requestedProvider,
            requestedProvider === "apify"
              ? "Instagram Graph API request failed."
              : getInstagramGraphErrorMessage(error, requestedProvider),
          ),
        },
        502,
      );
    }
    console.error("[instagram discovery] Unexpected provider error", {
      provider: instagramProviderLabels[requestedProvider],
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return jsonResponse(
      {
        provider: requestedProvider,
        error: providerErrorMessage(
          requestedProvider,
          "Instagram discovery failed. Try again later.",
        ),
      },
      500,
    );
  }
}
