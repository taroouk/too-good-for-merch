"use client";

import type { PriceUnit } from "src/lib/admin/price-currency";

// "Type prices in: EGP | USD". Changes only what the admin types and reads;
// the stored price is the same either way.
export default function CurrencyToggle({ unit, onChange, egpAvailable }: { unit: PriceUnit; onChange: (unit: PriceUnit) => void; egpAvailable: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-semibold uppercase tracking-wide text-admin-faint">Type prices in</span>
      <div className="flex overflow-hidden rounded-xl border border-admin-border-strong text-sm font-semibold" role="group" aria-label="Price currency">
        {(["EGP", "USD"] as const).map((option) => (
          <button
            key={option}
            type="button"
            disabled={option === "EGP" && !egpAvailable}
            aria-pressed={unit === option}
            onClick={() => onChange(option)}
            className={`h-10 px-5 disabled:cursor-not-allowed disabled:opacity-40 ${unit === option ? "bg-admin-ink text-white" : "bg-white text-admin-muted"}`}
          >
            {option === "EGP" ? "EGP (جنيه)" : "USD ($)"}
          </button>
        ))}
      </div>
      {!egpAvailable ? <span className="text-xs font-semibold text-red-600">Set the exchange rate to type in EGP.</span> : null}
    </div>
  );
}
