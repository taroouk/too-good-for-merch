import { useEffect, useState, type ChangeEventHandler, type FormEventHandler } from "react";
import { getProviders, signIn } from "next-auth/react";
import { AppleMark, GoogleMark } from "src/components/auth/AuthCard";
import { useEscapeToClose } from "src/studio/ui/modals/useEscapeToClose";
import { isBackdropClick } from "src/studio/ui/modals/modal-a11y";
import { useModalDialog } from "src/studio/ui/modals/useModalDialog";

type AuthMode = "login" | "signup";

type AuthModalProps = {
  authMode: AuthMode;
  authEmail: string;
  authPassword: string;
  authError: string | null;
  authPending: boolean;
  submitDisabled: boolean;
  onClose: () => void;
  onSelectLogin: () => void;
  onSelectSignup: () => void;
  onToggleMode?: () => void;
  onSubmit: FormEventHandler<HTMLFormElement>;
  onEmailChange: ChangeEventHandler<HTMLInputElement>;
  onPasswordChange: ChangeEventHandler<HTMLInputElement>;
};

function cn(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}

export default function AuthModal({
  authMode,
  authEmail,
  authPassword,
  authError,
  authPending,
  submitDisabled,
  onClose,
  onSelectLogin,
  onSelectSignup,
  onSubmit,
  onEmailChange,
  onPasswordChange,
}: AuthModalProps) {
  useEscapeToClose(onClose);
  const panelRef = useModalDialog<HTMLDivElement>(true);
  const [showPassword, setShowPassword] = useState(false);
  // Fix List 0.4: same choices as the /login box. A sign-in method that is not set up is not shown at all.
  const [social, setSocial] = useState<{ google: boolean; apple: boolean }>({ google: false, apple: false });
  useEffect(() => {
    let alive = true;
    void getProviders()
      .then((p) => {
        if (alive) setSocial({ google: !!p?.google, apple: !!p?.apple });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  function startSocial(provider: "google" | "apple") {
    // Back to this design afterwards, via /login so a guest's bag and designs move onto the account first.
    const here = window.location.pathname + window.location.search;
    void signIn(provider, { callbackUrl: `/login?callbackUrl=${encodeURIComponent(here)}` });
  }

  return (
    <div
      className="studio-modal-overlay"
      onClick={(event) => {
        if (isBackdropClick(event.target, event.currentTarget)) onClose();
      }}
    >
      <div
        ref={panelRef}
        className="studio-auth-modal studio-modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-modal-title"
        tabIndex={-1}
      >
        <button
          type="button"
          onClick={onClose}
          className="studio-modal-close"
          aria-label="Close login or signup"
        >
          ×
        </button>

        <div className="studio-modal-scroll">
          <div className="studio-modal-kicker">TGFM Account</div>
          <h2 id="auth-modal-title" className="studio-auth-title">Log in or sign up</h2>
          <p className="studio-auth-copy">
            Continue to save your artwork and build your T-shirt.
          </p>

          <div className="studio-auth-tabs" role="tablist" aria-label="Account mode">
            <button
              type="button"
              onClick={onSelectLogin}
              className={cn(
                "studio-auth-tab",
                authMode === "login" ? "studio-auth-tab-active" : "",
              )}
              aria-pressed={authMode === "login"}
            >
              Log in
            </button>

            <button
              type="button"
              onClick={onSelectSignup}
              className={cn(
                "studio-auth-tab",
                authMode === "signup" ? "studio-auth-tab-active" : "",
              )}
              aria-pressed={authMode === "signup"}
            >
              Create account
            </button>
          </div>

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

          <form className="studio-auth-form" onSubmit={onSubmit}>
            <label className="studio-auth-field">
              <span className="studio-auth-label">Email</span>
              <input
                className="studio-auth-input"
                type="email"
                value={authEmail}
                onChange={onEmailChange}
                autoComplete="email"
                placeholder="you@email.com"
                required
              />
            </label>

            <label className="studio-auth-field">
              <span className="studio-auth-label">Password</span>
              <div className="pwWrap">
              <input
                className="studio-auth-input"
                type={showPassword ? "text" : "password"}
                value={authPassword}
                onChange={onPasswordChange}
                autoComplete={authMode === "signup" ? "new-password" : "current-password"}
                minLength={authMode === "signup" ? 8 : undefined}
                placeholder={authMode === "signup" ? "At least 8 characters" : "Password"}
                required
              />
              <button type="button" className="pwToggle" onClick={() => setShowPassword((v) => !v)} aria-pressed={showPassword}>
                {showPassword ? "Hide" : "Show"}
              </button>
              </div>
            </label>

            {authMode === "signup" ? (
              <div className="studio-auth-hint">
                Password must be at least 8 characters.
              </div>
            ) : null}

            {authError ? <div className="studio-auth-error">{authError}</div> : null}

            <button
              type="submit"
              className="studio-auth-submit"
              disabled={submitDisabled}
            >
              {authPending
                ? authMode === "signup"
                  ? "Creating..."
                  : "Logging in..."
                : authMode === "signup"
                  ? "Create account"
                  : "Log in"}
            </button>
          </form>

          {authMode === "login" ? (
            <div className="studio-auth-footer">
              <a href="/forgot-password" className="studio-auth-inline-button">Forgot password?</a>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
