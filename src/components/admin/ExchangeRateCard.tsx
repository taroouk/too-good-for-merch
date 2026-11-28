"use client";

import { useState } from "react";
import { confirmSubmit } from "src/components/ui/dialog";
import { buttonClass } from "src/components/admin/ui/Button";
import { egpToUsd, usdToEgp } from "src/lib/admin/price-currency";

const field = "h-11 w-full min-w-0 rounded-xl border border-admin-border-strong bg-white px-3 text-sm tabular-nums outline-none focus:border-admin-ink";

// The exchange rate with a preview of what it does to customer prices, and a two-way USD <-> EGP converter.
export default function ExchangeRateCard({
  action,
  rate,
  examples,
}: {
  action: (formData: FormData) => void | Promise<void>;
  rate: number | null;
  examples: Array<{ label: string; usd: number }>;
}) {
  const [next, setNext] = useState(rate ? String(rate) : "");
  const nextRate = Number(next);
  const validNext = next.trim() !== "" && Number.isFinite(nextRate) && nextRate > 0;
  const changed = validNext && nextRate !== rate;

  // Whichever box was typed in last is the source; the other one is calculated.
  const [amount, setAmount] = useState<{ from: "USD" | "EGP"; value: string }>({ from: "EGP", value: "" });
  const number = Number(amount.value);
  const ok = amount.value.trim() !== "" && Number.isFinite(number) && number >= 0 && rate != null;
  const usdBox = amount.from === "USD" ? amount.value : ok && rate ? (number === 0 ? "0" : egpToUsd(number, rate).toFixed(2)) : "";
  const egpBox = amount.from === "EGP" ? amount.value : ok && rate ? String(usdToEgp(number, rate)) : "";

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    if (!changed) {
      event.preventDefault();
      return;
    }
    confirmSubmit(event, {
      title: "Change the exchange rate?",
      message: `1 USD = ${rate ?? "not set"} becomes 1 USD = ${nextRate} EGP.\nEvery price customers see in EGP changes with it. Existing orders keep their own rate.`,
      confirmLabel: "Change rate",
    });
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="min-w-0">
        <form action={action} onSubmit={onSubmit}>
          <input type="hidden" name="returnTo" value="/admin/pricing" />
          <p className="text-xs font-semibold uppercase tracking-wide text-admin-faint">Exchange rate</p>
          <div className="mt-2 flex items-center gap-2">
            <span className="whitespace-nowrap text-sm text-admin-muted">1 USD =</span>
            <input name="usdToEgpRate" type="number" step="0.0001" min="0.0001" required value={next} onChange={(e) => setNext(e.target.value)} aria-label="Exchange rate" placeholder="e.g. 50" className={field} />
            <span className="text-sm text-admin-muted">EGP</span>
            <button type="submit" disabled={!changed} className={buttonClass({ className: "h-11 shrink-0 whitespace-nowrap px-4" })}>Save rate</button>
          </div>
        </form>
        {rate == null ? <p className="mt-2 text-sm font-semibold text-red-600">Not set: checkout can&apos;t take payments until it is.</p> : null}
        {changed && examples.length ? (
          <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3" data-testid="rate-preview">
            <p className="text-xs font-semibold text-amber-900">What customers will see after saving</p>
            <ul className="mt-2 space-y-1 text-xs text-amber-900">
              {examples.map((example) => (
                <li key={example.label} className="flex justify-between gap-3">
                  <span className="min-w-0 truncate">{example.label}</span>
                  <span className="shrink-0 tabular-nums">
                    {rate ? `EGP ${usdToEgp(example.usd, rate)} → ` : ""}
                    <strong>EGP {usdToEgp(example.usd, nextRate)}</strong>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="mt-2 text-xs text-admin-faint">Prices are stored in USD, so changing the rate changes every EGP price. You see the new prices here before saving.</p>
        )}
      </div>

      <div className="min-w-0 rounded-xl bg-admin-canvas p-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-admin-faint">Currency converter {rate ? `(at 1 USD = ${rate} EGP)` : ""}</p>
        <div className="mt-2 grid grid-cols-[1fr_auto_1fr] items-end gap-2">
          <label className="min-w-0 text-xs text-admin-muted">
            EGP (جنيه)
            <input type="number" min="0" step="1" disabled={!rate} value={egpBox} onChange={(e) => setAmount({ from: "EGP", value: e.target.value })} aria-label="Converter EGP" placeholder="450" className={`${field} mt-1`} />
          </label>
          <span className="pb-3 text-admin-faint" aria-hidden="true">⇄</span>
          <label className="min-w-0 text-xs text-admin-muted">
            USD ($)
            <input type="number" min="0" step="0.01" disabled={!rate} value={usdBox} onChange={(e) => setAmount({ from: "USD", value: e.target.value })} aria-label="Converter USD" placeholder="9.00" className={`${field} mt-1`} />
          </label>
        </div>
        <p className="mt-2 text-xs text-admin-faint">Same rounding as checkout. Typing here changes nothing in the store.</p>
      </div>
    </div>
  );
}
