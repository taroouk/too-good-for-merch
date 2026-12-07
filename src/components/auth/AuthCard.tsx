"use client";

// One auth box for /login and /register (Fix List 0.1, 0.2, 0.4): two tabs (Log in | Create account), Continue with
// Google / Apple on top (Google first), "or use email", Email + Password with a Show link, one full-width black button,
// and a single small "Forgot password?" link on the Log in tab.
import "../../../app/auth.css";
import { signIn, useSession } from "next-auth/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { SIGNUP_SIGNIN_FAILED_MESSAGE } from "src/lib/auth/register-response";
import { safeCallbackPath, safeResultPath } from "src/lib/auth/safe-redirect";

export type AuthTab = "login" | "register";
export type SocialProviders = { google: boolean; apple: boolean };

const SOCIAL_ERRORS: Record<string, string> = {
  OAuthAccountNotLinked: "This email is already used with another sign-in method. Log in with email instead.",
  AccessDenied: "Sign-in was cancelled or this account is blocked.",
  OAuthSignin: "Couldn't start sign-in. Please try again.",
  OAuthCallback: "Sign-in didn't finish. Please try again.",
  Callback: "Sign-in didn't finish. Please try again.",
};

export function GoogleMark() {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 48 48">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

export function AppleMark() {
  return (
    <svg aria-hidden="true" width="16" height="18" viewBox="0 0 384 512" fill="currentColor">
      <path d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76.4-19.7C63.3 141.2 4 184.8 4 273.5q0 39.3 14.4 81.2c12.8 36.7 59 126.7 107.2 125.2 25.2-.6 43-17.9 75.8-17.9 31.8 0 48.3 17.9 76.4 17.9 48.6-.7 90.4-82.5 102.6-119.3-65.2-30.7-61.7-90-61.7-91.9zm-56.6-164.2c27.3-32.4 24.8-61.9 24-72.5-24.1 1.4-52 16.4-67.9 34.9-17.5 19.8-27.8 44.3-25.6 71.9 26.1 2 49.9-11.4 69.5-34.3z" />
    </svg>
  );
}

export default function AuthCard({ initialTab, social }: { initialTab: AuthTab; social: SocialProviders }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { status } = useSession();
  // Only a same-site path is ever followed: callbackUrl is attacker-controllable.
  const callbackUrl = useMemo(() => safeCallbackPath(searchParams?.get("callbackUrl"), "/studio"), [searchParams]);
  const oauthError = searchParams?.get("error");

  const [tab, setTab] = useState<AuthTab>(initialTab);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(oauthError ? SOCIAL_ERRORS[oauthError] ?? "Sign-in failed. Please try again." : null);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});

  useEffect(() => {
    if (status !== "authenticated") return;
    // A guest who just checked out keeps their order: it moves onto this account (also after Google/Apple).
    void fetch("/api/account/claim-guest", { method: "POST" })
      .catch(() => undefined)
      .finally(() => router.replace(callbackUrl));
  }, [status, callbackUrl, router]);

  function switchTab(next: AuthTab) {
    setTab(next);
    setError(null);
    setFieldErrors({});
    // Keep the URL in step so a refresh or a shared link opens the same tab.
    const qs = searchParams?.get("callbackUrl") ? `?callbackUrl=${encodeURIComponent(callbackUrl)}` : "";
    window.history.replaceState(null, "", `${next === "login" ? "/login" : "/register"}${qs}`);
  }

  function startSocial(provider: "google" | "apple") {
    setError(null);
    // After Google or Apple, go straight to the Studio (or to the page that sent the person here) - via this page for a
    // moment, so a guest's orders, bag and designs move onto the account first (the effect above), as with email login.
    void signIn(provider, { callbackUrl: `/login?callbackUrl=${encodeURIComponent(callbackUrl)}` });
  }

  function validate(): boolean {
    const next: { email?: string; password?: string } = {};
    if (!email.trim()) next.email = "Please enter your email.";
    else if (!/^\S+@\S+\.\S+$/.test(email.trim())) next.email = "Please enter a valid email.";
    if (!password) next.password = "Please enter your password.";
    else if (tab === "register" && password.length < 8) next.password = "Use at least 8 characters.";
    setFieldErrors(next);
    return !next.email && !next.password;
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!validate()) return;
    setPending(true);
    try {
      if (tab === "register") {
        const r = await fetch("/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password }),
        });
        if (!r.ok) {
          const data = await r.json().catch(() => null);
          setError(data?.error ?? "Couldn't create your account. Please try again.");
          return;
        }
      }
      const res = await signIn("credentials", { redirect: false, email, password, callbackUrl });
      if (!res || res.error) {
        setError(tab === "register" ? SIGNUP_SIGNIN_FAILED_MESSAGE : "Wrong email or password.");
        return;
      }
      await fetch("/api/account/claim-guest", { method: "POST" }).catch(() => undefined);
      router.replace(safeResultPath(res.url, window.location.origin, callbackUrl));
      router.refresh();
    } catch {
      setError("Couldn't reach the server. Please try again.");
    } finally {
      setPending(false);
    }
  }

  const isLogin = tab === "login";

  if (status === "authenticated") {
    return (
      <main className="authShell">
        <section className="authBox" aria-live="polite">
          <p className="authDivider">Signing you in…</p>
        </section>
      </main>
    );
  }

  return (
    <main className="authShell">
      <section className="authBox" aria-label={isLogin ? "Log in" : "Create account"}>
        <div className="authTabs" role="tablist">
          <button type="button" role="tab" aria-selected={isLogin} className={`authTab${isLogin ? " isActive" : ""}`} onClick={() => switchTab("login")}>
            Log in
          </button>
          <button type="button" role="tab" aria-selected={!isLogin} className={`authTab${!isLogin ? " isActive" : ""}`} onClick={() => switchTab("register")}>
            Create account
          </button>
        </div>

        {/* A sign-in method that isn't set up is not shown at all (Apple is off for now), rather than as a dead button. */}
        {social.google || social.apple ? (
          <>
            <div className="authSocial">
              {social.google ? (
                <button type="button" className="authSocialBtn" onClick={() => startSocial("google")}>
                  <GoogleMark /> Continue with Google
                </button>
              ) : null}
              {social.apple ? (
                <button type="button" className="authSocialBtn" onClick={() => startSocial("apple")}>
                  <AppleMark /> Continue with Apple
                </button>
              ) : null}
            </div>
            <div className="authDivider">or use email</div>
          </>
        ) : null}

        <form className="form" onSubmit={onSubmit} noValidate>
          <div className="authField">
            <input
              className={`input${fieldErrors.email ? " hasError" : ""}`}
              type="email"
              placeholder="Email"
              aria-label="Email"
              aria-invalid={!!fieldErrors.email}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
            />
            {fieldErrors.email ? <div className="fieldError" role="alert">{fieldErrors.email}</div> : null}
          </div>

          <div className="authField">
            <div className="pwWrap">
              <input
                className={`input${fieldErrors.password ? " hasError" : ""}`}
                type={showPassword ? "text" : "password"}
                placeholder={isLogin ? "Password" : "Password (at least 8 characters)"}
                aria-label="Password"
                aria-invalid={!!fieldErrors.password}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={isLogin ? "current-password" : "new-password"}
              />
              <button type="button" className="pwToggle" onClick={() => setShowPassword((v) => !v)} aria-pressed={showPassword}>
                {showPassword ? "Hide" : "Show"}
              </button>
            </div>
            {fieldErrors.password ? <div className="fieldError" role="alert">{fieldErrors.password}</div> : null}
          </div>

          {error ? <div className="error" role="alert">{error}</div> : null}

          <button className="btn btnBlock" type="submit" disabled={pending}>
            {pending ? (isLogin ? "Logging in…" : "Creating…") : isLogin ? "Log in" : "Create account"}
          </button>

          {isLogin ? (
            <Link className="authSmallLink" href="/forgot-password">Forgot password?</Link>
          ) : (
            <p className="authLegal">
              By creating an account you agree to our <Link href="/legal/terms" target="_blank">Terms</Link> and{" "}
              <Link href="/legal/privacy" target="_blank">Privacy Policy</Link>.
            </p>
          )}
        </form>
      </section>
    </main>
  );
}
