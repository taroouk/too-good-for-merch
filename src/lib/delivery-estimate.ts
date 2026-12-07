// "Arrives 10 to 14 Dec" (Fix List 5.5f): the store's delivery estimate, in working days, turned into calendar dates.
// Working days skip Friday and Saturday, the weekend in Egypt where the store ships. Pure: browser and server.
export type DeliveryEstimate = { minDays: number; maxDays: number };

export function addWorkingDays(from: Date, days: number): Date {
  const date = new Date(from.getTime());
  let left = Math.max(0, Math.floor(days));
  while (left > 0) {
    date.setDate(date.getDate() + 1);
    const day = date.getDay(); // 5 = Friday, 6 = Saturday
    if (day !== 5 && day !== 6) left -= 1;
  }
  return date;
}

export function deliveryRangeText(estimate: DeliveryEstimate, from: Date = new Date()): string {
  const min = Math.max(0, Math.min(estimate.minDays, estimate.maxDays));
  const max = Math.max(estimate.minDays, estimate.maxDays);
  const start = addWorkingDays(from, min);
  const end = addWorkingDays(from, max);
  const day = (d: Date) => d.getDate();
  const month = (d: Date) => d.toLocaleString("en-GB", { month: "short" });
  if (start.getTime() === end.getTime()) return `Arrives ${day(end)} ${month(end)}`;
  if (start.getMonth() === end.getMonth()) return `Arrives ${day(start)} to ${day(end)} ${month(end)}`;
  return `Arrives ${day(start)} ${month(start)} to ${day(end)} ${month(end)}`;
}
