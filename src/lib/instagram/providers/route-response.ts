import "server-only";

import {
  InstagramProviderError,
  type InstagramTestDashboardState,
} from "./types";
import { InstagramAutomaticFallbackError } from "./provider-manager";
import { instagramProviderLabels } from "../provider-labels";

function providerStatus(error: InstagramProviderError): number {
  switch (error.kind) {
    case "configuration":
      return 503;
    case "invalid_request":
      return 400;
    case "not_found":
      return 404;
    case "rate_limit":
      return 429;
    case "permission":
      return 403;
    case "authentication":
    case "api":
      return 502;
    case "network":
    case "timeout":
      return 503;
  }
}

export function instagramTestErrorResponse(
  error: unknown,
  dashboard?: InstagramTestDashboardState,
): Response {
  if (error instanceof InstagramAutomaticFallbackError) {
    return Response.json(
      {
        error: {
          code: "AUTOMATIC_PROVIDER_FALLBACK_EXHAUSTED",
          message:
            "All configured Meta API accounts are temporarily unavailable. Try again later.",
          provider: "automatic",
          dashboard,
        },
      },
      { status: 503, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  if (error instanceof InstagramProviderError) {
    const label = instagramProviderLabels[error.provider];
    return Response.json(
      {
        error: {
          code: error.code,
          message: error.message.includes(label)
            ? error.message
            : `${label}: ${error.message}`,
          provider: error.provider,
          dashboard,
        },
      },
      {
        status: providerStatus(error),
        headers: { "Cache-Control": "private, no-store" },
      },
    );
  }

  return Response.json(
    {
      error: {
        code: "INSTAGRAM_REQUEST_FAILED",
        message: "The Instagram request could not be completed.",
        dashboard,
      },
    },
    { status: 500, headers: { "Cache-Control": "private, no-store" } },
  );
}
