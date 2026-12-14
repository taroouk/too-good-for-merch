"use client";

// Fix List 8.14: the number changes as soon as it is tapped, with a small spinner while the bag is re-priced.
import { useOptimistic, useTransition } from "react";
import { useFormStatus } from "react-dom";
import { actionSetDesignQuantity } from "src/actions/bag-actions";

const Spinner = () => <span aria-hidden="true" className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-black/30 border-t-black" />;

export function QuantityStepper({ buildId, quantity }: { buildId: string; quantity: number }) {
  const [shown, setShown] = useOptimistic(quantity);
  const [pending, start] = useTransition();
  const change = (next: number) =>
    start(async () => {
      setShown(next);
      await actionSetDesignQuantity(buildId, next);
    });
  return (
    <span className="inline-flex items-center gap-2">
      <span className="inline-flex items-center border border-black/20" role="group" aria-label="Quantity">
        <button type="button" aria-label="One fewer" disabled={shown <= 1} onClick={() => change(shown - 1)} className="h-10 w-10 text-lg disabled:opacity-30">−</button>
        <span className="min-w-8 text-center">{shown}</span>
        <button type="button" aria-label="One more" onClick={() => change(shown + 1)} className="h-10 w-10 text-lg">+</button>
      </span>
      {pending ? <Spinner /> : null}
    </span>
  );
}

export function RemoveButton() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="inline-flex items-center gap-1 underline underline-offset-4">
      {pending ? <><Spinner /> Removing…</> : "Remove"}
    </button>
  );
}
