"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";

// The one-shot `?notice=` message a successful admin action redirects back with. Like AdminFlash (errors), the param is taken off the URL
// once it is captured, so a refresh, a bookmark or the back button doesn't show the message again.
export default function AdminToast({ message }: { message?: string }) {
  const [shown, setShown] = useState<string | null>(message ?? null);
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (!message) return;
    setShown(message);
    const next = new URLSearchParams(window.location.search);
    next.delete("notice");
    const qs = next.toString();
    router.replace(`${pathname}${qs ? `?${qs}` : ""}${window.location.hash}`, { scroll: false });
  }, [message, pathname, router]);

  useEffect(() => {
    if (!shown) return;
    const timer = window.setTimeout(() => setShown(null), 3500);
    return () => window.clearTimeout(timer);
  }, [shown]);

  if (!shown) return null;
  return <div role="status" className="fixed inset-x-4 bottom-5 z-50 mx-auto max-w-sm rounded-xl bg-admin-ink px-5 py-3 text-sm font-medium text-white shadow-2xl sm:inset-x-auto sm:right-5">{shown}</div>;
}
