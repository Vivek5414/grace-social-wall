import { instagramProviderManager } from "@/lib/instagram/providers/instance";
import { instagramTestErrorResponse } from "@/lib/instagram/providers/route-response";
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

  const limited = instagramRateLimit(authorization.user!.id, "test-hashtag", 10);
  if (limited) return limited;

  const search = new URL(request.url).searchParams;
  const hashtag = search.get("q");
  const provider = search.get("provider");
  if (
    !hashtag ||
    hashtag.length > 120 ||
    (provider !== "meta-api-1" &&
      provider !== "meta-api-2" &&
      provider !== "meta-api-3" &&
      provider !== "meta-api-4" &&
      provider !== "meta-api-5")
  ) {
    return instagramJson(
      {
        error: {
          code: "INVALID_HASHTAG_REQUEST",
          message: "Provide a hashtag and select Account 1 — Default, Account 2, Account 3, Account 4, or Account 5.",
        },
      },
      400,
    );
  }

  try {
    const result = await instagramProviderManager.searchHashtag(
      hashtag,
      provider,
    );
    return instagramJson(result);
  } catch (error) {
    return instagramTestErrorResponse(
      error,
      instagramProviderManager.getDashboardState(),
    );
  }
}
