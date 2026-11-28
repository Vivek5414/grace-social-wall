import "server-only";

import { getAdminUser } from "@/lib/auth/admin";

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

interface AuthorizedInstagramUser {
  user: { id: string } | null;
  response: Response | null;
}

const requestWindowMs = 60_000;
const maximumTrackedBuckets = 5_000;
const requestsByUser = new Map<string, RateLimitBucket>();

export function instagramJson(body: unknown, status = 200, headers?: HeadersInit) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Cache-Control", "private, no-store");
  return Response.json(body, { status, headers: responseHeaders });
}

export function instagramError(
  status: number,
  code: string,
  message: string,
  headers?: HeadersInit,
) {
  return instagramJson({ error: { code, message } }, status, headers);
}

export async function authorizeInstagramAdmin(): Promise<AuthorizedInstagramUser> {
  try {
    const user = await getAdminUser();
    return user
      ? { user: { id: user.id }, response: null }
      : {
          user: null,
          response: instagramError(
            401,
            "ADMIN_REQUIRED",
            "Administrator access is required.",
          ),
        };
  } catch {
    return {
      user: null,
      response: instagramError(
        500,
        "AUTH_VERIFICATION_FAILED",
        "Unable to verify administrator access.",
      ),
    };
  }
}

export function instagramRateLimit(
  userId: string,
  operation: string,
  maximumRequests: number,
): Response | null {
  const now = Date.now();
  const key = `${userId}:${operation}`;
  let bucket = requestsByUser.get(key);

  if (!bucket || bucket.resetAt <= now) {
    if (requestsByUser.size >= maximumTrackedBuckets) {
      for (const [trackedKey, entry] of requestsByUser) {
        if (entry.resetAt <= now) requestsByUser.delete(trackedKey);
      }
      if (requestsByUser.size >= maximumTrackedBuckets) {
        const oldestKey = requestsByUser.keys().next();
        if (!oldestKey.done) requestsByUser.delete(oldestKey.value);
      }
    }

    bucket = { count: 0, resetAt: now + requestWindowMs };
    requestsByUser.set(key, bucket);
  }

  if (bucket.count >= maximumRequests) {
    const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    return instagramError(
      429,
      "RATE_LIMITED",
      "Instagram requests are temporarily limited. Try again shortly.",
      { "Retry-After": String(retryAfter) },
    );
  }

  bucket.count += 1;
  return null;
}

export function isSameOriginRequest(request: Request): boolean {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite === "cross-site") return false;

  const origin = request.headers.get("origin");
  if (!origin) return fetchSite === "same-origin";

  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}
