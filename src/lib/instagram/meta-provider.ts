import "server-only";

import { discoverInstagramHashtag } from "./graph-api";
import {
  InstagramProviderError,
  type InstagramHashtagProvider,
} from "./provider-contract";
import type { InstagramMetaProviderId } from "./types";

function createMetaInstagramProvider(
  id: InstagramMetaProviderId,
): InstagramHashtagProvider {
  return {
    id,
    async search(input) {
      if (input.dateRange !== "24h") {
        throw new InstagramProviderError(
          400,
          "Instagram Graph API recent hashtag media is limited to 24 hours. Choose 24 hours or use Apify.",
        );
      }

      const result = await discoverInstagramHashtag(
        input.hashtag,
        {
          page: input.page,
          recentAfter: input.recentAfter,
          topAfter: input.topAfter,
        },
        id,
      );
      return {
        ...result,
        provider: id,
        hashtag: input.hashtag,
        dateRange: input.dateRange,
      };
    },
  };
}

export const metaApi1InstagramProvider =
  createMetaInstagramProvider("meta-api-1");
export const metaApi2InstagramProvider =
  createMetaInstagramProvider("meta-api-2");
export const metaApi3InstagramProvider =
  createMetaInstagramProvider("meta-api-3");
export const metaApi4InstagramProvider =
  createMetaInstagramProvider("meta-api-4");
export const metaApi5InstagramProvider =
  createMetaInstagramProvider("meta-api-5");
