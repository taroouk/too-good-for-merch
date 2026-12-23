// Fix List 7.8: a print file opens on a light page with a big Download button, not as a raw file on black.
import { requireStaff } from "src/lib/admin/auth";
import Link from "next/link";
import { notFound } from "next/navigation";
import Card from "src/components/admin/ui/Card";
import { buttonClass } from "src/components/admin/ui/Button";
import { fileDownloadUrl, safeDownloadName, safeFileSrc } from "src/lib/admin/file-links";
import { safeAdminPath } from "src/lib/admin/action-url";

export default async function AdminFileViewerPage({ searchParams }: { searchParams: Promise<{ src?: string; name?: string; back?: string }> }) {
  // The layout is not re-run on client-side navigation, so the page authorises the request itself.
  await requireStaff();
  const query = await searchParams;
  const src = safeFileSrc(query.src);
  if (!src) notFound();
  const name = safeDownloadName(query.name ?? "file");
  const back = query.back ? safeAdminPath(query.back, "/admin/orders") : null;

  return (
    <main className="p-4 sm:p-7 xl:p-9">
      <div className="mx-auto max-w-5xl">
        <Card
          title={name}
          actions={
            <div className="flex flex-wrap gap-2">
              {back ? <Link href={back} className={buttonClass({ variant: "outline" })}>← Back to order</Link> : null}
              <a href={fileDownloadUrl(src)} download={name} className={buttonClass({ className: "h-12 px-6 text-base" })}>
                Download
              </a>
            </div>
          }
        >
          <div className="flex min-h-[60vh] items-center justify-center rounded-2xl border border-admin-border bg-[#f7f6f3] p-6">
            {/* eslint-disable-next-line @next/next/no-img-element -- auth-gated API image */}
            <img src={src} alt={name} className="max-h-[75vh] max-w-full object-contain" />
          </div>
        </Card>
      </div>
    </main>
  );
}
