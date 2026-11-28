import "server-only";

import { createMetaGraphProvider } from "./meta-graph-client";
import { instagramProviderLabels } from "../provider-labels";

export const metaApi1 = createMetaGraphProvider({
  id: "meta-api-1",
  label: instagramProviderLabels["meta-api-1"],
  expectedAccountId: "17841463799146136",
  versionVariable: "META_API_1_VERSION",
  baseUrlVariable: "META_API_1_BASE_URL",
  accountIdVariable: "META_API_1_IG_USER_ID",
  accessTokenVariable: "META_API_1_ACCESS_TOKEN",
});
