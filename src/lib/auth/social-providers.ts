// Which social sign-in providers are configured. Read on the server only (env vars), passed to the auth box as booleans.
export function socialProvidersEnabled() {
  return {
    google: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
    apple: Boolean(process.env.APPLE_ID && process.env.APPLE_SECRET),
  };
}
