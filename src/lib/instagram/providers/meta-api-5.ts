import "server-only";
import { createMetaGraphProvider } from "./meta-graph-client";
import { instagramProviderLabels } from "../provider-labels";

export const metaApi5 = createMetaGraphProvider({
  id: "meta-api-5",
  label: instagramProviderLabels["meta-api-5"],
  expectedAccountId: "17841428970425056",
  versionVariable: "META_API_5_VERSION",
  baseUrlVariable: "META_API_5_BASE_URL",
  accountIdVariable: "META_API_5_IG_USER_ID",
  accessTokenVariable: "META_API_5_ACCESS_TOKEN",
});
