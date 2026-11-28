import { instagramProviderManager } from "@/lib/instagram/providers/instance";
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

  const limited = instagramRateLimit(authorization.user!.id, "test-status", 20);
  if (limited) return limited;

  return instagramJson(instagramProviderManager.getDashboardState());
}
