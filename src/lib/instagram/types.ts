export type InstagramMediaSource = "recent" | "top";
export type InstagramMetaProviderId =
  | "meta-api-1"
  | "meta-api-2"
  | "meta-api-3"
  | "meta-api-4"
  | "meta-api-5";
export type InstagramDiscoveryProviderId =
  | "apify"
  | InstagramMetaProviderId;
export type InstagramProviderSelection =
  | "automatic"
  | InstagramDiscoveryProviderId;
export type InstagramDateRange = "24h" | "7d" | "30d";

export interface InstagramMediaAsset {
  id: string;
  mediaType: string | null;
  mediaUrl: string | null;
  previewUrl: string | null;
}

export interface InstagramDiscoveredMedia {
  id: string;
  caption: string | null;
  username: string | null;
  likesCount: number | null;
  mediaType: string | null;
  mediaUrl: string | null;
  previewUrl: string | null;
  permalink: string | null;
  timestamp: string | null;
  children: InstagramMediaAsset[];
  sources: InstagramMediaSource[];
}

export interface InstagramDiscoveryResponse {
  provider: InstagramDiscoveryProviderId;
  automatic?: boolean;
  fallbackFrom?: InstagramMetaProviderId | null;
  activeAccountId?: string | null;
  hashtag: string;
  dateRange: InstagramDateRange;
  hashtagId: string | null;
  media: InstagramDiscoveredMedia[];
  pagination: {
    recentAfter: string | null;
    topAfter: string | null;
  };
  warnings: Array<{
    source: InstagramMediaSource;
    message: string;
  }>;
}

export interface InstagramRecentFeedResult {
  hashtag: string;
  posts: InstagramDiscoveredMedia[];
}

export type InstagramConnectionStatus =
  | "disconnected"
  | "syncing"
  | "connected"
  | "error"
  | "auth_error";

export interface InstagramFeedPost {
  id: string;
  externalPostId: string;
  caption: string | null;
  mediaType: string | null;
  mediaUrl: string | null;
  thumbnailUrl: string | null;
  permalink: string | null;
  publishedAt: string | null;
  lastSyncedAt: string | null;
  children: InstagramMediaAsset[];
}

export interface InstagramAccountStatus {
  configured: boolean;
  username: string | null;
  connectionStatus: InstagramConnectionStatus;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  lastSyncPageCount: number;
  totalPosts: number;
}

export interface InstagramFeedResponse {
  posts: InstagramFeedPost[];
  usingCachedData: boolean;
  warning: string | null;
  status: InstagramAccountStatus;
}
