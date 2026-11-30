import { instagramProviderManager } from "@/lib/instagram/providers/instance";
import { instagramTestErrorResponse } from "@/lib/instagram/providers/route-response";
import type { InstagramProviderId } from "@/lib/instagram/providers/types";

type ProviderSelection = InstagramProviderId | "automatic";

function isProviderSelection(value: string | null): value is ProviderSelection {
  return value === "automatic" ||
    value === "meta-api-1" ||
    value === "meta-api-2" ||
    value === "meta-api-3" ||
    value === "meta-api-4" ||
    value === "meta-api-5";
}

function isMetaProviderId(
  value: string | null,
): value is InstagramProviderId {
  return value === "meta-api-1" ||
    value === "meta-api-2" ||
    value === "meta-api-3" ||
    value === "meta-api-4" ||
    value === "meta-api-5";
}
import {
  authorizeInstagramAdmin,
  instagramJson,
  instagramRateLimit,
  isSameOriginRequest,
} from "@/lib/instagram/http";

export async function GET(request: Request) {
  if (!isSameOriginRequest(request)) {
    return instagramJson(
      { error: { code: "CROSS_ORIGIN_REQUEST", message: "Cross-origin requests are not allowed." } },
      403,
    );
  }

  const authorization = await authorizeInstagramAdmin();
  if (authorization.response) return authorization.response;

  const limited = instagramRateLimit(authorization.user!.id, "test-media", 10);
  if (limited) return limited;

  const search = new URL(request.url).searchParams;
  const hashtag = search.get("q");
  const provider = search.get("provider");
  const activeProvider = search.get("activeProvider");
  const kind = search.get("kind");
  if (
    !hashtag ||
    hashtag.length > 120 ||
    !isProviderSelection(provider) ||
    (activeProvider !== null && !isMetaProviderId(activeProvider)) ||
    (provider === "automatic" && !isMetaProviderId(activeProvider)) ||
    (kind !== "recent" && kind !== "top")
  ) {
    return instagramJson(
      {
        error: {
          code: "INVALID_MEDIA_REQUEST",
          message: "Provide a hashtag, a valid provider, and a recent or top media kind.",
        },
      },
      400,
    );
  }

  try {
    const result = await instagramProviderManager.fetchHashtagMedia(
      hashtag,
      provider,
      kind,
      isMetaProviderId(activeProvider) ? activeProvider : undefined,
    );
    return instagramJson(result);
  } catch (error) {
    return instagramTestErrorResponse(
      error,
      instagramProviderManager.getDashboardState(),
    );
  }
}
