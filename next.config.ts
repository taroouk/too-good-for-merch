import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  reactStrictMode: true,
  compress: true,
  images: {
    // Only the 75 quality that src/lib/optimized-image.ts asks for.
    qualities: [75],
    formats: ["image/webp"],
    minimumCacheTTL: 86400,
  },
  experimental: {
    // Builder artwork uploads go through a Server Action
    // (actionCreateAssetForBuilder), and the client +
    // src/lib/storage.ts already allow files up to MAX_ARTWORK_BYTES (10MB).
    // Next's default Server Action body limit is 1MB, so any artwork over
    // 1MB was rejected with a 413 before the action ran -- the upload
    // promise rejected and the optimistic preview silently vanished. Lift
    // the limit past the 10MB artwork cap (plus multipart overhead).
    serverActions: {
      bodySizeLimit: "12mb",
    },
  },
  async headers() {
    // Everything the app renders (images, fonts, scripts, styles) is
    // same-origin or inlined by Next itself, so a strict self-only CSP is
    // safe here. The one external browser-facing host is Paymob's hosted
    // card form, which /checkout embeds in an <iframe> (frame-src below). 'unsafe-inline' is required
    // for Next's inline bootstrap/style tags; 'unsafe-eval' is dev-only
    // (needed by the dev-mode React refresh runtime, not shipped to prod).
    const isProduction = process.env.NODE_ENV === "production";
    const cspDirectives = (frameAncestors: string) => [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline'${isProduction ? "" : " 'unsafe-eval'"}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' blob: data:",
      "font-src 'self'",
      "connect-src 'self'",
      "media-src 'self'",
      "frame-src https://accept.paymob.com",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      `frame-ancestors ${frameAncestors}`,
      ...(isProduction ? ["upgrade-insecure-requests"] : []),
    ].join("; ");
    const csp = cspDirectives("'none'");

    return [
      // Static pictures and videos: let the browser and any CDN keep them (an hour fresh, a week revalidating in the
      // background) instead of asking the server again on every page. Files keep their names, so not longer.
      ...["/images/:path*", "/videos/:path*"].map((source) => ({
        source,
        headers: [{ key: "Cache-Control", value: "public, max-age=3600, stale-while-revalidate=604800" }],
      })),
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value:
              "camera=(), microphone=(), geolocation=(), browsing-topics=()",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=31536000; includeSubDomains",
          },
          { key: "Content-Security-Policy", value: csp },
        ],
      },
      // User-uploaded files and mockups. These routes set their own sandboxing CSP, but the catch-all rule above REPLACES a
      // header a route handler sets, so they were being served with the page CSP (script-src 'unsafe-inline') instead. Later
      // entries win, so this one puts the sandbox back: a file opened directly can run no script and load nothing.
      ...["/api/assets/:id/file", "/api/artworks/:id/file", "/api/mockups/:id/file"].map((source) => ({
        source,
        headers: [{ key: "Content-Security-Policy", value: "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'none'; object-src 'none'; base-uri 'none'" }],
      })),
      // Paymob's response callback (see app/api/payments/paymob/verify)
      // loads inside the embedded card iframe on /checkout, so it alone may
      // be framed -- by our own origin only. Later entries override the
      // same header keys set above.
      {
        source: "/api/payments/paymob/verify",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Content-Security-Policy", value: cspDirectives("'self'") },
        ],
      },
    ];
  },
};

export default nextConfig;
