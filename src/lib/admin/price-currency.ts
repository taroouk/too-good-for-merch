// file: src/lib/admin/price-currency.ts
//
// Typing prices in either currency. Prices are STORED in USD cents (the one
// pricing currency); customers see and pay whole Egyptian pounds, computed by
// convertForDisplay -- the same rounding checkout uses. So a price typed in
// EGP is saved as the USD cent amount that shows customers exactly that many
// pounds. Pure: shared by the editors, the bulk tool and its server action.
import { convertForDisplay, type StoreDisplay } from "../../pricing/display";
import { MIN_PRICE, adjustPrice, type BulkMode } from "./bulk-pricing";

export type PriceUnit = "USD" | "EGP";

export const egpDisplay = (rate: number): StoreDisplay => ({ currency: "EGP", rate });

// What a customer sees for one piece at this USD price.
export function usdToEgp(usd: number, rate: number): number {
  return convertForDisplay(usd, egpDisplay(rate));
}

// The USD price (whole cents) for a wanted EGP price. For rates up to 100 EGP
// per USD every whole pound can be hit exactly; above that one cent is worth
// more than a pound, so the nearest reachable price is returned (the editors
// always show what customers will really see).
export function egpToUsd(egp: number, rate: number): number {
  const exact = (egp * 100) / rate;
  const candidates = [Math.round(exact), Math.floor(exact), Math.ceil(exact), Math.floor(exact) - 1, Math.ceil(exact) + 1];
  const hit = candidates.find((cents) => cents > 0 && usdToEgp(cents / 100, rate) === Math.round(egp));
  return Math.max(MIN_PRICE, (hit ?? Math.round(exact)) / 100);
}

// A bulk change in the currency the admin is working in. In EGP the change is
// made to the pound price customers see and the result stays in whole pounds.
export function adjustPriceIn(unit: PriceUnit, usd: number, mode: BulkMode, amount: number, rate: number | null): number {
  if (unit === "USD" || !rate) return adjustPrice(usd, mode, amount);
  const now = usdToEgp(usd, rate);
  const next = Math.max(1, Math.round(mode === "percent" ? now * (1 + amount / 100) : now + amount));
  return next === now ? usd : egpToUsd(next, rate);
}
