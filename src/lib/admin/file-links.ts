// Fix List 7.5 / 7.8: links to view (light page) or download an order's files. Only our own file routes are allowed.
const FILE_SRC = /^\/api\/(assets|mockups|artworks)\/[A-Za-z0-9_-]{1,64}\/file$/;

export function safeFileSrc(src: string | null | undefined): string | null {
  return src && FILE_SRC.test(src) ? src : null;
}

export function fileDownloadUrl(src: string): string {
  // Assets and saved artworks can be sent as an attachment; mockups rely on the link's download attribute.
  return /^\/api\/(assets|artworks)\//.test(src) ? `${src}?download=1` : src;
}

export function fileViewUrl(src: string, name: string, back?: string): string {
  const params = new URLSearchParams({ src, name });
  if (back) params.set("back", back);
  return `/admin/files?${params.toString()}`;
}

export function safeDownloadName(name: string): string {
  return name.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "file";
}
