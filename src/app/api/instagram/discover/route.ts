import { getAdminUser } from "@/lib/auth/admin";
import { handleInstagramProviderDiscoveryRequest } from "@/lib/instagram/discovery-route";
import {
  instagramRateLimit,
  isSameOriginRequest,
} from "@/lib/instagram/http";

function jsonResponse(
  body: unknown,
  status = 200,
): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function GET(request: Request): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return jsonResponse({ error: "Cross-origin requests are not allowed." }, 403);
  }

  let admin;
  try {
    admin = await getAdminUser();
  } catch {
    return jsonResponse({ error: "Unable to verify administrator access." }, 500);
  }

  if (!admin) {
    return jsonResponse({ error: "Administrator access is required." }, 401);
  }

  const limited = instagramRateLimit(admin.id, "discover", 10);
  if (limited) return limited;

  return handleInstagramProviderDiscoveryRequest(request);
}
