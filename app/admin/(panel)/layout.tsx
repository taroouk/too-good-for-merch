import { headers } from "next/headers";
import { redirect } from "next/navigation";
import AdminShell from "src/components/admin/AdminShell";
import { requireStaff } from "src/lib/admin/auth";
import { OPERATIONS_HOME, isOperationsPath } from "src/lib/admin/staff-areas";

export default async function AdminPanelLayout({ children }: { children: React.ReactNode }) {
  // ADMIN sees everything. The operations team (Fix List 7.10) only sees Orders, Customers and Prices; any other admin
  // page sends them to Orders. Their server actions are checked separately (requireAdmin stays ADMIN-only).
  const staff = await requireStaff();
  const isOperations = staff.role === "OPERATIONS";
  if (isOperations) {
    const path = (await headers()).get("x-tgfm-admin-path") ?? "";
    if (!isOperationsPath(path)) redirect(OPERATIONS_HOME);
  }
  return <AdminShell email={staff.email} operations={isOperations}>{children}</AdminShell>;
}
