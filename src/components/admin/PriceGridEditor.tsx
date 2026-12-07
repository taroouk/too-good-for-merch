"use client";

import { confirmSubmit } from "src/components/ui/dialog";
import { useMemo, useState } from "react";
import { buttonClass } from "src/components/admin/ui/Button";
import type { GridColumn } from "src/lib/admin/price-grid";
import { formatDisplayPrice, type StoreDisplay } from "src/pricing/display";
import { egpToUsd, usdToEgp, type PriceUnit } from "src/lib/admin/price-currency";
import CurrencyToggle from "src/components/admin/CurrencyToggle";

export type GridColumnMeta = { product: string; fabric: string; title: string; subtitle: string; hidden: boolean };

const cellKey = (column: { product: string; fabric: string }, minQty: number) => `${column.product}|${column.fabric}|${minQty}`;

// The price list as one editable grid: every standard quantity range down the
// side, every product/fabric across the top, and in each cell the price a
// customer pays per unit right now. Change as many cells as you like, then
// save once. Cells show where the price comes from: a custom price you set, or
// the built-in default.
export default function PriceGridEditor({
  action,
  returnTo,
  columns,
  meta,
  display,
  compact = false,
}: {
  action: (formData: FormData) => void | Promise<void>;
  returnTo: string;
  columns: GridColumn[];
  meta: GridColumnMeta[];
  display: StoreDisplay;
  compact?: boolean;
}) {
  const rate = display.currency === "EGP" ? display.rate : null;
  const [unit, setUnit] = useState<PriceUnit>(rate ? "EGP" : "USD");
  // Only what the admin typed, with the currency it was typed in. Everything else is read from the stored USD price, so
  // switching currency back and forth never changes a price.
  const [edits, setEdits] = useState<Map<string, { raw: string; unit: PriceUnit }>>(() => new Map());

  // The stored (USD) price a typed value stands for; null = cleared (back to default).
  const typedUsd = (edit: { raw: string; unit: PriceUnit }): number | null => {
    const raw = edit.raw.trim();
    if (raw === "") return null;
    const number = Number(raw);
    if (!Number.isFinite(number) || number <= 0) return number;
    return edit.unit === "EGP" && rate ? egpToUsd(number, rate) : number;
  };
  const inUnit = (usd: number) => (unit === "EGP" && rate ? String(usdToEgp(usd, rate)) : String(usd));

  const changed = useMemo(() => {
    const out: Array<{ product: string; fabric: string; minQty: number; maxQty: number; price: number | null }> = [];
    for (const column of columns) {
      if (!column.editable) continue;
      for (const cell of column.cells) {
        const edit = edits.get(cellKey(column, cell.minQty));
        if (!edit) continue;
        const raw = edit.raw.trim();
        // The same number the cell already shows in that currency is not a change.
        if (cell.price != null && raw !== "") {
          const same = edit.unit === "EGP" && rate ? Number(raw) === usdToEgp(cell.price, rate) : Number(raw) === cell.price;
          if (same) continue;
        }
        if (raw === "" && cell.source !== "custom") continue;
        let price = typedUsd(edit);
        // Typing the default price back means "use the default".
        if (price != null && cell.defaultPrice != null && price === cell.defaultPrice) price = null;
        if (price == null && cell.source === "default") continue;
        out.push({ product: column.product, fabric: column.fabric, minQty: cell.minQty, maxQty: cell.maxQty, price });
      }
    }
    return out;
    // typedUsd only depends on rate
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [columns, edits, rate]);

  const invalid = changed.some((edit) => edit.price != null && (!Number.isFinite(edit.price) || edit.price <= 0));
  const changedKeys = new Set(changed.map((edit) => `${edit.product}|${edit.fabric}|${edit.minQty}`));

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    if (!changed.length || invalid) {
      event.preventDefault();
      return;
    }
    confirmSubmit(event, {
      title: `Save ${changed.length} price change${changed.length === 1 ? "" : "s"}?`,
      message: "They apply to customers straight away. Existing orders keep the price they were placed at.",
      confirmLabel: "Save changes",
    });
  }

  const rows = columns[0]?.cells ?? [];

  return (
    <form action={action} onSubmit={onSubmit}>
      <input type="hidden" name="returnTo" value={returnTo} />
      <input type="hidden" name="edits" value={JSON.stringify(changed)} />

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <CurrencyToggle unit={unit} onChange={setUnit} egpAvailable={rate != null} />
        {rate ? <span className="text-xs text-admin-faint">1 USD = {rate} EGP · customers see and pay whole pounds</span> : null}
      </div>

      <div className={`overflow-auto rounded-xl border border-admin-border ${compact ? "max-h-[420px]" : "max-h-[640px]"}`}>
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              <th className="sticky left-0 top-0 z-20 min-w-[88px] border-b border-r sm:min-w-[110px] border-admin-border bg-admin-canvas px-3 py-3 text-left text-xs font-semibold uppercase tracking-wide text-admin-faint">
                Quantity
              </th>
              {meta.map((column) => (
                <th key={`${column.product}|${column.fabric}`} className="sticky top-0 z-10 min-w-[136px] border-b border-admin-border bg-admin-canvas px-3 py-3 text-left align-bottom sm:min-w-[150px]">
                  <span className="block text-xs font-semibold uppercase tracking-wide text-admin-faint">{column.product}</span>
                  <span className="block text-sm font-semibold text-admin-ink">{column.title}</span>
                  <span className="block text-xs font-normal text-admin-faint">{column.subtitle}{column.hidden ? " · hidden" : ""}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr key={row.minQty}>
                <th scope="row" className="sticky left-0 z-10 border-b border-r border-admin-border bg-white px-3 py-2 text-left text-sm font-semibold text-admin-ink">
                  {row.minQty}–{row.maxQty}
                  <span className="block text-xs font-normal text-admin-faint">pieces</span>
                </th>
                {columns.map((column) => {
                  const cell = column.cells[rowIndex];
                  const key = cellKey(column, cell.minQty);
                  const edit = edits.get(key);
                  const usd = edit ? typedUsd(edit) : cell.price;
                  // What the input shows: the typed text, or that price converted into the chosen currency.
                  const value = edit
                    ? edit.unit === unit || usd == null || !Number.isFinite(usd) || usd <= 0
                      ? edit.raw
                      : inUnit(usd)
                    : cell.price != null
                      ? inUnit(cell.price)
                      : "";
                  const isChanged = changedKeys.has(key);
                  const bad = Boolean(edit && edit.raw.trim() !== "" && !(Number(edit.raw) > 0));
                  const status = isChanged ? (usd == null ? (cell.defaultPrice != null ? "Back to default" : "Not priced") : "Edited") : cell.source === "custom" ? "Custom" : cell.source === "default" ? "Default" : "Not priced";
                  const shown = (isChanged ? usd : cell.price) ?? null;
                  // The other currency under the box.
                  const other = shown != null && shown > 0 && rate ? (unit === "EGP" ? `USD ${shown.toFixed(2)}` : formatDisplayPrice(shown, display)) : null;
                  // Above 100 EGP per USD a cent is worth more than a pound: say what customers will really see.
                  const rounded = unit === "EGP" && rate && edit?.unit === "EGP" && usd != null && usd > 0 && Number(edit.raw) !== usdToEgp(usd, rate) ? usdToEgp(usd, rate) : null;
                  return (
                    <td key={`${column.product}|${column.fabric}`} className={`border-b border-admin-border px-2 py-1.5 align-top ${isChanged ? "bg-amber-50" : status === "Not priced" && column.editable ? "bg-red-50" : ""}`}>
                      <input
                        type="number"
                        step={unit === "EGP" ? "1" : "0.01"}
                        min={unit === "EGP" ? "1" : "0.01"}
                        inputMode="decimal"
                        value={value}
                        disabled={!column.editable}
                        placeholder={cell.defaultPrice != null ? inUnit(cell.defaultPrice) : "—"}
                        aria-label={`${column.product} ${column.fabric} ${cell.minQty}-${cell.maxQty} unit price in ${unit}`}
                        onChange={(event) => setEdits((current) => new Map(current).set(key, { raw: event.target.value, unit }))}
                        className={`h-10 w-full rounded-lg border px-2.5 text-right text-sm tabular-nums outline-none focus:border-admin-ink disabled:bg-admin-canvas disabled:text-admin-faint ${
                          bad || (status === "Not priced" && column.editable) ? "border-red-400" : isChanged ? "border-amber-400 bg-white" : "border-admin-border-strong bg-white"
                        } ${cell.source === "default" && !isChanged ? "text-admin-muted" : "font-semibold text-admin-ink"}`}
                      />
                      <div className="mt-1 flex items-center justify-between gap-2 px-0.5 text-xs">
                        <span
                          className={
                            status === "Custom" ? "font-semibold text-emerald-700" : status === "Edited" || status === "Back to default" ? "font-semibold text-amber-700" : status === "Not priced" ? "text-red-600" : "text-admin-faint"
                          }
                        >
                          {column.editable ? status : "Custom tiers"}
                        </span>
                        {other ? <span className="tabular-nums text-admin-faint">{other}</span> : null}
                      </div>
                      {rounded != null ? <p className="px-0.5 text-xs font-semibold text-amber-700">Customers will see EGP {rounded}</p> : null}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-admin-faint">
          Prices are per piece, shown in {unit}. <span className="font-semibold text-emerald-700">Custom</span> = a price you set · <span className="font-semibold text-admin-muted">Default</span> = the built-in price (edit it to override; clear it to go back).
        </p>
        <div className="flex items-center gap-3">
          {invalid ? <span className="text-xs font-semibold text-red-600">Prices must be greater than zero.</span> : null}
          {changed.length ? <span className="text-sm font-semibold text-amber-700">{changed.length} unsaved change{changed.length === 1 ? "" : "s"}</span> : <span className="text-sm text-admin-faint">No changes</span>}
          <button type="button" onClick={() => setEdits(new Map())} disabled={!changed.length} className={buttonClass({ variant: "outline", className: "h-10" })}>
            Discard
          </button>
          <button type="submit" disabled={!changed.length || invalid} className={buttonClass({ className: "h-10 px-5" })}>
            Save {changed.length ? changed.length : ""} change{changed.length === 1 ? "" : "s"}
          </button>
        </div>
      </div>
    </form>
  );
}
