// The model photos are ~1.5 MB PNGs (the server draws on them, so they stay PNG). The browser gets them through
// Next's image route instead: same picture, resized to the largest size it is ever shown at, as WebP (~10x smaller),
// and cached by the server. Only same-origin /images/ files go through it.
export function optimizedPhoto(path: string, width = 1080): string {
  if (!path.startsWith("/images/")) return path;
  return `/_next/image?url=${encodeURIComponent(path)}&w=${width}&q=75`;
}
