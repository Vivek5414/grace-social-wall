import "server-only";

import { createMetaGraphProvider } from "./meta-graph-client";
import { instagramProviderLabels } from "../provider-labels";

export const metaApi4 = createMetaGraphProvider({
  id: "meta-api-4",
  label: instagramProviderLabels["meta-api-4"],
  expectedAccountId: null,
  versionVariable: "META_API_4_VERSION",
  baseUrlVariable: "META_API_4_BASE_URL",
  accountIdVariable: "META_API_4_IG_USER_ID",
  accessTokenVariable: "META_API_4_ACCESS_TOKEN",
});
