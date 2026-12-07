"use client";

import "../auth.css";
import { useState } from "react";
import Link from "next/link";

export default function ForgotPasswordClient() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    // Our own red message instead of the browser's grey bubble (Fix List 0.3).
    if (!email.trim()) return setError("Please enter your email.");
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError("Please enter a valid email.");
    setLoading(true);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (res.ok) setDone(true);
      else {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(data?.error ?? "Something went wrong. Please try again.");
      }
    } catch {
      setError("Couldn't reach the server. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="authShell">
      <section className="authBox">
          <div>
            <h1 className="h1" style={{ fontSize: 22, marginBottom: 8 }}>Forgot password</h1>
            <p className="p" style={{ marginBottom: 16 }}>Enter the email you registered with and we&apos;ll send you a link to set a new password.</p>
            {done ? (
              <div className="form">
                <p className="p" role="status">
                  If an account exists for <strong>{email}</strong>, a reset link is on its way. It expires in 1 hour. Check your spam folder if you don&apos;t see it.
                </p>
                <Link className="link" href="/login">
                  Back to login
                </Link>
              </div>
            ) : (
              <form className="form" onSubmit={onSubmit} noValidate>
                <label className="label">
                  <span className="labelText">Email</span>
                  <input
                    className="input"
                    type="email"
                    placeholder="you@email.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="email"
                    aria-invalid={!!error}
                  />
                  {error ? <span className="fieldError" role="alert">{error}</span> : null}
                </label>

                <div className="btnRow">
                  <button className="btn btnBlock" type="submit" disabled={loading}>
                    {loading ? "Sending..." : "Send reset link"}
                  </button>
                </div>

                <Link className="link" href="/login">
                  Back to login
                </Link>
              </form>
            )}
          </div>
      </section>
    </main>
  );
}
