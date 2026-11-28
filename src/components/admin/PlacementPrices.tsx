"use client";

import { useState } from "react";
import { buttonClass } from "src/components/admin/ui/Button";
import Badge from "src/components/admin/ui/Badge";
import ConfirmSubmitButton from "src/components/admin/ui/ConfirmSubmitButton";
import CurrencyToggle from "src/components/admin/CurrencyToggle";
import { egpToUsd, usdToEgp, type PriceUnit } from "src/lib/admin/price-currency";

type Item = { placement: string; label: string; id: string | null; usd: number | null };

// The extra price per print position, typed in EGP or USD (stored in USD).
export default function PlacementPrices({
  items,
  rate,
  saveAction,
  removeAction,
}: {
  items: Item[];
  rate: number | null;
  saveAction: (formData: FormData) => void | Promise<void>;
  removeAction: (formData: FormData) => void | Promise<void>;
}) {
  const [unit, setUnit] = useState<PriceUnit>(rate ? "EGP" : "USD");
  return (
    <div>
      <div className="border-b border-admin-border px-5 py-3">
        <CurrencyToggle unit={unit} onChange={setUnit} egpAvailable={rate != null} />
      </div>
      <div className="divide-y divide-admin-border">
        {items.map((item) => (
          // The unit is part of the key: switching currency re-reads the stored price into the box.
          <PlacementRow key={`${item.placement}-${unit}-${item.usd ?? "free"}`} item={item} unit={unit} rate={rate} saveAction={saveAction} removeAction={removeAction} />
        ))}
      </div>
    </div>
  );
}

function PlacementRow({
  item,
  unit,
  rate,
  saveAction,
  removeAction,
}: {
  item: Item;
  unit: PriceUnit;
  rate: number | null;
  saveAction: (formData: FormData) => void | Promise<void>;
  removeAction: (formData: FormData) => void | Promise<void>;
}) {
  const stored = item.usd == null ? "" : unit === "EGP" && rate ? String(usdToEgp(item.usd, rate)) : String(item.usd);
  const [raw, setRaw] = useState(stored);
  const number = Number(raw);
  // Untouched = keep the stored USD price exactly. Zero = free.
  const usd = raw === stored && item.usd != null ? item.usd : unit === "EGP" && rate ? (number === 0 ? 0 : egpToUsd(number, rate)) : number;
  const valid = raw.trim() !== "" && Number.isFinite(number) && number >= 0;
  const other = valid && rate ? (unit === "EGP" ? `= USD ${usd.toFixed(2)}` : `= EGP ${usdToEgp(usd, rate)}`) : "";

  return (
    <div className="flex flex-col gap-3 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-center gap-3">
        <span className="w-36 text-sm font-semibold text-admin-ink">{item.label}</span>
        {item.usd == null ? <Badge tone="neutral">Free (no price set)</Badge> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <form action={saveAction} className="flex items-center gap-2">
          <input type="hidden" name="placement" value={item.placement} />
          <input type="hidden" name="unitPrice" value={valid ? String(usd) : raw} />
          <span className="w-9 text-xs text-admin-faint">{unit}</span>
          <input
            type="number"
            step={unit === "EGP" ? "1" : "0.01"}
            min="0"
            value={raw}
            onChange={(event) => setRaw(event.target.value)}
            required
            placeholder="0"
            aria-label={`${item.label} price in ${unit}`}
            className="h-9 w-28 rounded-lg border border-admin-border-strong px-3 text-sm outline-none focus:border-admin-ink"
          />
          <span className="w-24 text-xs tabular-nums text-admin-faint">{other}</span>
          <button type="submit" disabled={!valid} className={buttonClass({ variant: "outline", size: "sm" })}>Save</button>
        </form>
        {item.id ? (
          <form action={removeAction}>
            <input type="hidden" name="id" value={item.id} />
            <ConfirmSubmitButton size="sm" confirmMessage={`Remove the price for ${item.label}?`}>Remove</ConfirmSubmitButton>
          </form>
        ) : null}
      </div>
    </div>
  );
}
