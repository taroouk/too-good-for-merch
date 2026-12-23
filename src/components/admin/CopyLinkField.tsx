"use client";

import { useState } from "react";
import { buttonClass } from "src/components/admin/ui/Button";

// A read-only link with a Copy button. If the browser refuses clipboard access, the text is selected so it can be copied by hand.
export default function CopyLinkField({ url, label }: { url: string; label: string }) {
  const [state, setState] = useState<"idle" | "copied" | "manual">("idle");
  return (
    <div>
      <div className="flex gap-2">
        <input
          readOnly
          value={url}
          aria-label={label}
          onFocus={(event) => event.currentTarget.select()}
          className="h-9 min-w-0 flex-1 rounded-lg border border-admin-border-strong bg-admin-canvas px-3 font-mono text-xs text-admin-ink outline-none focus:border-admin-ink"
        />
        <button
          type="button"
          className={buttonClass({ variant: "outline", size: "sm" })}
          onClick={async (event) => {
            const input = event.currentTarget.parentElement?.querySelector("input");
            try {
              await navigator.clipboard.writeText(url);
              setState("copied");
            } catch {
              input?.select();
              setState("manual");
            }
          }}
        >
          {state === "copied" ? "Copied" : "Copy"}
        </button>
      </div>
      <p role="status" className="mt-1 text-xs text-admin-faint">{state === "manual" ? "Press Ctrl+C (or Cmd+C) to copy the selected link." : ""}</p>
    </div>
  );
}
