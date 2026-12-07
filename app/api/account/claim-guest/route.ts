// After logging in or creating an account, a guest's orders, bag and designs move onto that account (guest checkout,
// Fix List 5.5a). Needs a real session; the guest is read from its signed cookie, never from the request body.
import { NextResponse } from "next/server";
import { auth } from "src/auth";
import { claimGuestShopper } from "src/lib/auth/guest-shopper";

export const dynamic = "force-dynamic";

export async function POST() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ ok: false }, { status: 401 });
  const result = await claimGuestShopper(session.user.id);
  return NextResponse.json({ ok: true, ...result });
}
