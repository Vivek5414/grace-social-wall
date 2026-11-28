import "server-only";

import { createMetaGraphProvider } from "./meta-graph-client";
import { instagramProviderLabels } from "../provider-labels";

export const metaApi2 = createMetaGraphProvider({
  id: "meta-api-2",
  label: instagramProviderLabels["meta-api-2"],
  expectedAccountId: "17841475164391623",
  versionVariable: "META_API_2_VERSION",
  baseUrlVariable: "META_API_2_BASE_URL",
  accountIdVariable: "META_API_2_IG_USER_ID",
  accessTokenVariable: "META_API_2_ACCESS_TOKEN",
});
