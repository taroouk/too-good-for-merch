import { paymobFlow } from "../payments/paymob";

// Server-only: reads env var *presence*, never a value, and never returns
// one -- both Settings (the credentials checklist) and the Dashboard
// (operational alerts) call this instead of keeping two copies of the
// credential list in sync.
type Env = Record<string, string | undefined>;
type Credential = { label: string; envVar: string; required: boolean };

const SHARED: Credential[] = [
  { label: "Card integration", envVar: "PAYMOB_INTEGRATION_ID", required: true },
  { label: "HMAC secret", envVar: "PAYMOB_HMAC_SECRET", required: true },
  { label: "Wallet integration", envVar: "PAYMOB_WALLET_INTEGRATION_ID", required: false },
];
const INTENTION: Credential[] = [
  { label: "Secret key", envVar: "PAYMOB_SECRET_KEY", required: true },
  { label: "Public key", envVar: "PAYMOB_PUBLIC_KEY", required: true },
  ...SHARED,
  { label: "API key (older method)", envVar: "PAYMOB_API_KEY", required: false },
];
const LEGACY: Credential[] = [
  { label: "API key", envVar: "PAYMOB_API_KEY", required: true },
  { label: "Card iframe", envVar: "PAYMOB_IFRAME_ID", required: true },
  ...SHARED,
];

export function isEnvConfigured(name: string, env: Env = process.env) {
  return Boolean(env[name]?.trim());
}

// The checklist follows the flow checkout really uses (paymobFlow), so a missing secret or public key can't show as "all configured".
// A half-filled new setup (only one of the two keys, and no complete older setup) is reported as the new setup with a key missing.
export function getPaymobHealth(env: Env = process.env) {
  const has = (name: string) => isEnvConfigured(name, env);
  const halfIntention =
    env.PAYMOB_FLOW?.trim().toLowerCase() !== "legacy" &&
    (has("PAYMOB_SECRET_KEY") || has("PAYMOB_PUBLIC_KEY")) &&
    !(has("PAYMOB_API_KEY") && has("PAYMOB_IFRAME_ID"));
  const flow = halfIntention ? "intention" : paymobFlow(env);
  const items = (flow === "intention" ? INTENTION : LEGACY).map((credential) => ({ ...credential, configured: has(credential.envVar) }));
  const missingRequired = items.filter((item) => item.required && !item.configured);
  return { flow, items, missingRequired, allConfigured: missingRequired.length === 0 };
}
