// Guest checkout (Fix List 5.5a): someone who is not signed in can still fill a bag and pay.
//
// The first time a signed-out visitor adds to the bag or starts checkout, a "guest shopper" is created: a User row
// with no email and no password (it can never sign in), remembered by a signed, httpOnly cookie. Everything that is
// already scoped to a user id -- bag, checkout, Paymob order creation, order pages -- then works unchanged. When the
// person creates an account or logs in afterwards, claimGuestShopper() moves the guest's orders, bag and designs onto
// that account and forgets the cookie.
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { prisma } from "src/lib/prisma";

export const GUEST_SHOPPER_COOKIE = "tgfm_guest_shopper";
const MAX_AGE_SECONDS = 60 * 60 * 24 * 60;

function secret(): string {
  const value = process.env.NEXTAUTH_SECRET?.trim();
  if (!value) throw new Error("NEXTAUTH_SECRET must be set to sign guest shopper tokens.");
  return value;
}

function sign(userId: string): string {
  // Distinct prefix: a guest BUILD token can never be replayed as a shopper token.
  return createHmac("sha256", secret()).update(`shopper:${userId}`).digest("base64url");
}

export function verifyGuestShopperToken(token: string | null | undefined): string | null {
  if (!token) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const userId = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1));
  const expected = Buffer.from(sign(userId));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return userId;
}

// The guest shopper behind this request's cookie, if it is still a valid guest (no email, no password, not blocked).
export async function getGuestShopperId(): Promise<string | null> {
  let token: string | undefined;
  try {
    token = (await cookies()).get(GUEST_SHOPPER_COOKIE)?.value;
  } catch {
    return null;
  }
  const userId = verifyGuestShopperToken(token);
  if (!userId) return null;
  const user = await prisma.user
    .findUnique({ where: { id: userId }, select: { id: true, email: true, passwordHash: true, blockedAt: true } })
    .catch(() => null);
  if (!user || user.email || user.passwordHash || user.blockedAt) return null;
  return user.id;
}

// Only from a server action or route handler (it may set a cookie).
export async function getOrCreateGuestShopperId(): Promise<string> {
  const existing = await getGuestShopperId();
  if (existing) return existing;
  const user = await prisma.user.create({ data: {}, select: { id: true } });
  (await cookies()).set(GUEST_SHOPPER_COOKIE, `${user.id}.${sign(user.id)}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: MAX_AGE_SECONDS,
  });
  return user.id;
}

// Moves a guest's orders, bag and designs to the signed-in account. Route handler / server action only.
export async function claimGuestShopper(accountUserId: string): Promise<{ claimedOrders: number }> {
  const guestId = await getGuestShopperId();
  if (!guestId || guestId === accountUserId) return { claimedOrders: 0 };
  const result = await prisma.$transaction(async (tx) => {
    const orders = await tx.order.updateMany({ where: { userId: guestId }, data: { userId: accountUserId } });
    await tx.build.updateMany({ where: { userId: guestId }, data: { userId: accountUserId } });
    // A bag line the account already has for the same design is dropped rather than duplicated.
    const accountBag = await tx.bagItem.findMany({ where: { userId: accountUserId }, select: { buildId: true } });
    await tx.bagItem.deleteMany({ where: { userId: guestId, buildId: { in: accountBag.map((b) => b.buildId) } } });
    await tx.bagItem.updateMany({ where: { userId: guestId }, data: { userId: accountUserId } });
    return orders.count;
  });
  (await cookies()).delete(GUEST_SHOPPER_COOKIE);
  return { claimedOrders: result };
}
