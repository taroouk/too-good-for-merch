// ISOLATED-COPY ONLY (installed by run-isolated.mjs --qa-routes). Returns everything a pricing test can change (price rules, print-position
// prices, exchange rate, display currency) and, when `restore` is sent, puts exactly that back. Guarded by TGFM_FAKE_QA.
import { NextResponse } from "next/server";
import { prisma } from "src/lib/prisma";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (process.env.TGFM_FAKE_QA !== "1") return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { restore } = (await req.json().catch(() => ({}))) as { restore?: Awaited<ReturnType<typeof snapshot>> };
  if (restore) {
    await prisma.$transaction(async (tx) => {
      await tx.pricingRule.deleteMany({});
      for (const row of restore.rules) await tx.pricingRule.create({ data: row });
      await tx.placementPricingRule.deleteMany({});
      for (const row of restore.placements) await tx.placementPricingRule.create({ data: row });
      if (restore.setting) await tx.storeSetting.update({ where: { id: "store" }, data: restore.setting });
    });
  }
  return NextResponse.json(await snapshot());
}

async function snapshot() {
  return {
    rules: await prisma.pricingRule.findMany(),
    placements: await prisma.placementPricingRule.findMany(),
    setting: await prisma.storeSetting.findUnique({ where: { id: "store" }, select: { displayCurrency: true, usdToEgpRate: true } }),
  };
}
