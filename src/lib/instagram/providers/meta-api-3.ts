import "server-only";

import { createMetaGraphProvider } from "./meta-graph-client";
import { instagramProviderLabels } from "../provider-labels";

export const metaApi3 = createMetaGraphProvider({
  id: "meta-api-3",
  label: instagramProviderLabels["meta-api-3"],
  expectedAccountId: "17841439715991861",
  versionVariable: "META_API_3_VERSION",
  baseUrlVariable: "META_API_3_BASE_URL",
  accountIdVariable: "META_API_3_IG_USER_ID",
  accessTokenVariable: "META_API_3_ACCESS_TOKEN",
});
