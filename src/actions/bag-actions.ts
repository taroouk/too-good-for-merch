"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "src/lib/prisma";
import { getOrCreateShopperId, getUserId, requireUserId } from "src/studio/authz";
import { canAccessBuild } from "src/studio/permissions";
import { MAX_BAG_ITEMS, normalizeBagSize } from "src/lib/bag";
import { copyBuildForUser } from "src/lib/builds/copy-build";

export type BagActionResult = { ok: true; count: number; continueBuildId?: string | null } | { ok: false; error: string };

// Fix List 5.1: the bagged design is frozen; the Studio continues on a copy. Called after Add to Bag has answered,
// because copying the artwork files is slow and the customer should not wait for it to see the bag update.
export async function actionContinueAfterBag(buildId: string): Promise<string | null> {
  const userId = await getUserId();
  const cleanBuildId = typeof buildId === "string" ? buildId.trim().slice(0, 128) : "";
  if (!userId || !cleanBuildId) return null;
  const build = await prisma.build.findUnique({ where: { id: cleanBuildId }, select: { userId: true } });
  if (build?.userId !== userId) return null;
  return copyBuildForUser(cleanBuildId, userId).catch((error) => {
    console.error("BAG_CONTINUE_COPY_FAILED", error);
    return null;
  });
}

// "Add to Bag" in the Builder. One row per (user, build): adding the same
// build again just refreshes the size instead of duplicating it.
export async function actionAddToBag(buildId: string, size: string, options: { keepEditing?: boolean } = {}): Promise<BagActionResult> {
  const cleanBuildId = typeof buildId === "string" ? buildId.trim().slice(0, 128) : "";
  if (!cleanBuildId) return { ok: false, error: "A build is required." };
  // No account needed (guest checkout, Fix List 5.5a).
  const userId = await getOrCreateShopperId();

  const build = await prisma.build.findUnique({
    where: { id: cleanBuildId },
    select: { id: true, userId: true, draft: { select: { product: true, color: true, fabric: true } } },
  });
  if (!build?.draft) return { ok: false, error: "Build not found." };
  if (!(await canAccessBuild(userId, build))) return { ok: false, error: "You cannot add this build to your bag." };
  const { product, color, fabric } = build.draft;
  if (!product || !color || !fabric) return { ok: false, error: "Complete your product selection first." };
  if (product === "CUSTOM") return { ok: false, error: "Bespoke builds are submitted as a request, not added to the bag." };

  const existing = await prisma.bagItem.findUnique({ where: { userId_buildId: { userId, buildId: cleanBuildId } }, select: { id: true } });
  if (!existing && (await prisma.bagItem.count({ where: { userId } })) >= MAX_BAG_ITEMS) {
    return { ok: false, error: `Your bag is full (${MAX_BAG_ITEMS} items). Remove something first.` };
  }

  // A guest build becomes the signed-in customer's, same as the wishlist.
  if (!build.userId) await prisma.build.update({ where: { id: cleanBuildId }, data: { userId } });

  await prisma.bagItem.upsert({
    where: { userId_buildId: { userId, buildId: cleanBuildId } },
    update: { size: normalizeBagSize(size) },
    create: { userId, buildId: cleanBuildId, size: normalizeBagSize(size) },
  });
  revalidatePath("/bag");
  // Fix List 5.1: the bagged design is frozen; the Studio continues on a copy so a new design is a NEW bag item.
  let continueBuildId: string | null = null;
  if (!options.keepEditing) {
    try {
      continueBuildId = await copyBuildForUser(cleanBuildId, userId);
    } catch (error) {
      console.error("BAG_CONTINUE_COPY_FAILED", error);
    }
  }
  return { ok: true, count: await prisma.bagItem.count({ where: { userId } }), continueBuildId };
}

export async function actionRemoveFromBagForm(formData: FormData): Promise<void> {
  const userId = await requireUserId("/bag");
  const itemId = String(formData.get("itemId") ?? "").slice(0, 128);
  if (!itemId) return;
  // Scoped to the owner so one customer can't delete another's item.
  await prisma.bagItem.deleteMany({ where: { id: itemId, userId } });
  revalidatePath("/bag");
}

// Quantity [ - ] 1 [ + ] in the bag and at checkout (Fix List 5.5e). Standard products only: a Bespoke build's quantity
// is part of its quote. Bounded by the largest price range the store quotes.
export async function actionSetDesignQuantity(buildId: string, quantity: number): Promise<BagActionResult> {
  const cleanBuildId = typeof buildId === "string" ? buildId.trim().slice(0, 128) : "";
  const qty = Math.floor(Number(quantity));
  if (!cleanBuildId || !Number.isFinite(qty) || qty < 1 || qty > 500) return { ok: false, error: "Choose a quantity between 1 and 500." };
  const userId = await getUserId();
  const build = await prisma.build.findUnique({ where: { id: cleanBuildId }, select: { id: true, userId: true, draft: { select: { product: true } } } });
  if (!build?.draft || !(await canAccessBuild(userId, build))) return { ok: false, error: "Design not found." };
  if (build.draft.product === "CUSTOM") return { ok: false, error: "A Bespoke order's quantity is set in its quote." };
  await prisma.buildDraft.update({ where: { buildId: cleanBuildId }, data: { quantity: qty } });
  revalidatePath("/bag");
  return { ok: true, count: userId ? await prisma.bagItem.count({ where: { userId } }) : 0 };
}

export async function actionSetDesignQuantityForm(formData: FormData): Promise<void> {
  await actionSetDesignQuantity(String(formData.get("buildId") ?? ""), Number(formData.get("quantity")));
}
