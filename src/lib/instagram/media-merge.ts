import type {
  InstagramDiscoveredMedia,
  InstagramDiscoveryResponse,
} from "./types";

export function mergeInstagramDiscoveredMedia(
  current: InstagramDiscoveryResponse["media"],
  incoming: InstagramDiscoveryResponse["media"],
): InstagramDiscoveredMedia[] {
  const merged = [...current];

  for (const post of incoming) {
    const existingIndex = merged.findIndex(
      (existing) =>
        existing.id === post.id ||
        (Boolean(post.permalink) && existing.permalink === post.permalink),
    );
    if (existingIndex < 0) {
      merged.push(post);
      continue;
    }

    const existing = merged[existingIndex];
    merged[existingIndex] = {
      ...existing,
      caption: existing.caption ?? post.caption,
      username: existing.username ?? post.username,
      likesCount: existing.likesCount ?? post.likesCount,
      mediaType: existing.mediaType ?? post.mediaType,
      mediaUrl: existing.mediaUrl ?? post.mediaUrl,
      previewUrl: existing.previewUrl ?? post.previewUrl,
      permalink: existing.permalink ?? post.permalink,
      timestamp: existing.timestamp ?? post.timestamp,
      children: existing.children.length > 0 ? existing.children : post.children,
      sources: [...new Set([...existing.sources, ...post.sources])],
    };
  }

  return merged;
}
