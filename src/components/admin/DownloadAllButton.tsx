"use client";

// Fix List 7.5: "Download all" saves every print file of the order, one after another, using the browser's own
// download. No zip library or extra service.
import { useState } from "react";
import { buttonClass } from "src/components/admin/ui/Button";

export type DownloadFile = { url: string; name: string };

export default function DownloadAllButton({ files }: { files: DownloadFile[] }) {
  const [busy, setBusy] = useState(false);
  if (!files.length) return null;
  async function run() {
    setBusy(true);
    try {
      for (const file of files) {
        const a = document.createElement("a");
        a.href = file.url;
        a.download = file.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        // Browsers drop rapid back-to-back downloads; a short pause keeps every file.
        await new Promise((resolve) => setTimeout(resolve, 600));
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <button type="button" onClick={run} disabled={busy} className={buttonClass({ className: "h-12 px-6 text-base" })}>
      {busy ? "Downloading…" : `Download all (${files.length})`}
    </button>
  );
}
