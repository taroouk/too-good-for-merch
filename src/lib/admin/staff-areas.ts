// Fix List 7.10: what the operations team may open. DB-free (unit tested). Money actions (refund, mark paid by hand),
// settings, team, payments, products, audit and system pages stay ADMIN only.
export const OPERATIONS_HOME = "/admin/orders";

const OPERATIONS_PREFIXES = ["/admin/orders", "/admin/users", "/admin/pricing", "/admin/files"];

export function isOperationsPath(pathname: string): boolean {
  const path = pathname.split("?")[0].replace(/\/+$/, "") || "/";
  return OPERATIONS_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

export const OPERATIONS_NAV_HREFS = ["/admin/orders", "/admin/users", "/admin/pricing"];
