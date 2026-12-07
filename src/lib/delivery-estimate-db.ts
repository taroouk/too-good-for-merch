// The store's delivery estimate from settings (server only). Falls back to the schema defaults if the row can't be read.
import { prisma } from "src/lib/prisma";
import type { DeliveryEstimate } from "src/lib/delivery-estimate";

export async function getDeliveryEstimate(): Promise<DeliveryEstimate> {
  const row = await prisma.storeSetting
    .findUnique({ where: { id: "store" }, select: { deliveryMinDays: true, deliveryMaxDays: true } })
    .catch(() => null);
  return { minDays: row?.deliveryMinDays ?? 3, maxDays: row?.deliveryMaxDays ?? 5 };
}
