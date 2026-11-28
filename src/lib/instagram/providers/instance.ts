import "server-only";

import { metaApi1 } from "./meta-api-1";
import { metaApi2 } from "./meta-api-2";
import { metaApi3 } from "./meta-api-3";
import { metaApi4 } from "./meta-api-4";
import { createInstagramProviderManager } from "./provider-manager";

const globalForInstagram = globalThis as typeof globalThis & {
  __graceInstagramProviderManager?: ReturnType<
    typeof createInstagramProviderManager
  >;
};

export const instagramProviderManager =
  globalForInstagram.__graceInstagramProviderManager ??
  createInstagramProviderManager([metaApi1, metaApi2, metaApi3, metaApi4]);

globalForInstagram.__graceInstagramProviderManager =
  instagramProviderManager;
