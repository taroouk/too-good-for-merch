import { BESPOKE_WAITING_WHERE } from "src/lib/admin/order-filters";
import { PaymentStatus } from "@prisma/client";
import { prisma } from "src/lib/prisma";
import { getPaymobHealth, isEnvConfigured } from "src/lib/admin/paymob-health";
import { emailSetup } from "src/lib/notify/email-health";
import { EMAIL_FAILED_ACTION } from "src/lib/notify/email-failure";
import { getPricingHealth } from "src/lib/admin/pricing-health";
import { DUPLICATE_DESIGN_ACTION, duplicatePaymentHealthCheck } from "src/lib/orders/duplicate-review";
import { compareMigrations, EXPECTED_LATEST_MIGRATION } from "src/lib/admin/expected-migration";

export type HealthLevel = "ok" | "warn" | "fail";
export type HealthCheck = { id: string; label: string; level: HealthLevel; detail: string; href?: string };

const HOUR = 60 * 60 * 1000;

// One place that gathers every operational signal the System health page
// (and, via the failing subset, the dashboard) reports. Each check is
// independent and failure-tolerant: a broken query degrades to a "fail"
// row instead of taking the whole page down.
export async function getSystemHealth(): Promise<{ checks: HealthCheck[]; dbLatencyMs: number | null }> {
  const checks: HealthCheck[] = [];
  const now = Date.now();

  let dbLatencyMs: number | null = null;
  try {
    const started = Date.now();
    await prisma.$queryRaw`SELECT 1`;
    dbLatencyMs = Date.now() - started;
    checks.push({ id: "db", label: "Database", level: dbLatencyMs > 1500 ? "warn" : "ok", detail: `Reachable · ${dbLatencyMs} ms round trip` });
  } catch {
    checks.push({ id: "db", label: "Database", level: "fail", detail: "Query failed — the database is unreachable." });
    return { checks, dbLatencyMs };
  }

  // Is the database the one THIS code was written for? A database that is
  // ahead of a still-running older deployment (migrations applied before the
  // new code shipped) makes writes fail -- e.g. no order can be created.
  try {
    const rows = await prisma.$queryRaw<Array<{ migration_name: string }>>`
      SELECT migration_name FROM _prisma_migrations
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
      ORDER BY migration_name DESC LIMIT 1`;
    const skew = compareMigrations(rows[0]?.migration_name ?? null, EXPECTED_LATEST_MIGRATION);
    checks.push({
      id: "migrations",
      label: "Database migrations",
      level: skew === "ok" ? "ok" : skew === "db-behind" ? "fail" : "warn",
      detail:
        skew === "ok"
          ? "Up to date."
          : skew === "db-behind"
            ? "The database needs an update. Ask your developer to apply the latest database changes, or new orders may fail to save."
            : "The website is older than the database. Ask your developer to publish the latest website version.",
    });
  } catch {
    checks.push({ id: "migrations", label: "Database migrations", level: "warn", detail: "Could not check if the database is up to date." });
  }

  const required = [
    { name: "NEXTAUTH_SECRET", label: "NextAuth secret" },
    { name: "NEXTAUTH_URL", label: "NextAuth URL" },
    { name: "DATABASE_URL", label: "Database URL" },
  ];
  const missingEnv = required.filter((item) => !isEnvConfigured(item.name));
  checks.push({
    id: "env",
    label: "Core environment",
    level: missingEnv.length ? "fail" : "ok",
    detail: missingEnv.length ? "Some login and database settings are missing. Sign-in or saving orders may not work. Ask your developer." : "Login and database settings are in place.",
  });

  const paymob = getPaymobHealth();
  checks.push({
    id: "paymob-config",
    label: "Paymob credentials",
    level: paymob.allConfigured ? "ok" : "fail",
    detail: paymob.allConfigured ? "Online payment is set up." : "Online payment is not fully set up. Customers cannot pay until it is.",
    href: "/admin/settings",
  });

  const email = emailSetup({ apiKey: process.env.RESEND_API_KEY, from: process.env.EMAIL_FROM });
  let emailFailures = 0;
  try {
    emailFailures = await prisma.adminAuditLog.count({ where: { action: EMAIL_FAILED_ACTION, createdAt: { gte: new Date(now - 24 * HOUR) } } });
  } catch {
    // health stays usable if this one query fails
  }
  checks.push({
    id: "email",
    label: "Email delivery",
    level: email.level !== "ok" ? email.level : emailFailures > 0 ? "warn" : "ok",
    detail:
      email.level !== "ok"
        ? email.detail
        : emailFailures > 0
          ? `${emailFailures} email(s) to customers did not send in the last day.`
          : email.detail,
    href: emailFailures > 0 ? `/admin/audit?action=${EMAIL_FAILED_ACTION}` : "/admin/system",
  });

  try {
    const [pricing, invalidWebhooks, missingSecretWebhooks, failedWebhooks, unprocessedWebhooks, stuckPending, newBespoke, activeAdmins, failedCheckouts] = await Promise.all([
      getPricingHealth(),
      // Rejected requests are stored as one small marker row per reason per hour (see recordRejectedWebhook), so this counts
      // hours-with-rejections, not individual requests.
      prisma.webhookEvent.count({ where: { validSignature: false, createdAt: { gte: new Date(now - 24 * HOUR) } } }),
      prisma.webhookEvent.count({ where: { eventKey: { startsWith: "rejected:missing_secret:" }, createdAt: { gte: new Date(now - 24 * HOUR) } } }),
      prisma.webhookEvent.count({ where: { validSignature: true, processed: false, errorMessage: { not: null }, createdAt: { gte: new Date(now - 72 * HOUR) } } }),
      prisma.webhookEvent.count({ where: { validSignature: true, processed: false, errorMessage: null, createdAt: { lte: new Date(now - 15 * 60 * 1000), gte: new Date(now - 72 * HOUR) } } }),
      prisma.order.count({ where: { paymentStatus: PaymentStatus.PENDING, createdAt: { lte: new Date(now - 24 * HOUR) } } }),
      prisma.bespokeRequest.count({ where: BESPOKE_WAITING_WHERE }),
      prisma.user.count({ where: { role: "ADMIN", blockedAt: null } }),
      prisma.adminAuditLog.count({ where: { action: "CHECKOUT_FAILED", createdAt: { gte: new Date(now - 24 * HOUR) } } }),
    ]);

    checks.push({
      id: "checkout-failures",
      label: "Failed checkouts (24h)",
      level: failedCheckouts >= 3 ? "fail" : failedCheckouts > 0 ? "warn" : "ok",
      detail: failedCheckouts
        ? `${failedCheckouts} customer(s) could not finish checkout in the last day.`
        : "No failed checkouts.",
      href: "/admin/audit?action=CHECKOUT_FAILED",
    });

    // Orders paid for a design that was also paid on another order and not yet moved on by the team. Not time-limited:
    // it stays red until every one has been reviewed (moved to production, cancelled or refunded).
    try {
      const unresolvedDuplicates = await prisma.order.count({
        where: { status: "PAID", paymentStatus: PaymentStatus.PAID, auditLogs: { some: { action: DUPLICATE_DESIGN_ACTION } } },
      });
      checks.push(duplicatePaymentHealthCheck(unresolvedDuplicates));
    } catch {
      checks.push({ id: "duplicate-payments", label: "Duplicate design payments under review", level: "fail", detail: "Could not check for customers who paid twice for the same design.", href: `/admin/audit?action=${DUPLICATE_DESIGN_ACTION}` });
    }

    checks.push({
      id: "fx",
      label: "USD → EGP exchange rate",
      level: pricing.usdToEgpRate == null ? "fail" : "ok",
      detail: pricing.usdToEgpRate == null ? "The dollar to pound rate is not set. Customers cannot check out until it is." : `1 USD = ${pricing.usdToEgpRate} EGP`,
      href: "/admin/settings",
    });
    checks.push({
      id: "pricing",
      label: "Pricing coverage",
      level: pricing.missingCombos.length ? "warn" : "ok",
      detail: pricing.missingCombos.length ? `${pricing.missingCombos.length} T-shirt and fabric choice(s) have no price. Customers cannot buy them.` : "Every T-shirt and fabric choice has a price.",
      href: "/admin/pricing",
    });
    checks.push({
      id: "webhook-errors",
      label: "Webhook processing (72h)",
      level: failedWebhooks > 0 ? "fail" : unprocessedWebhooks > 0 ? "warn" : "ok",
      detail: failedWebhooks > 0
        ? `${failedWebhooks} payment message(s) from Paymob could not be handled. A paid order may still show as not paid.`
        : unprocessedWebhooks > 0
          ? `${unprocessedWebhooks} payment message(s) from Paymob are still waiting after 15 minutes.`
          : "All payment messages from Paymob were handled.",
      href: "/admin/payments",
    });
    checks.push({
      id: "webhook-signatures",
      label: "Rejected webhook signatures (24h)",
      // A missing HMAC secret means EVERY real Paymob webhook is being rejected: payments cannot be confirmed.
      level: missingSecretWebhooks > 0 ? "fail" : invalidWebhooks >= 3 ? "warn" : "ok",
      detail: missingSecretWebhooks > 0
        ? "Paymob payment messages cannot be checked because a payment setting is missing. Paid orders will not show as paid. Ask your developer."
        : invalidWebhooks
          ? `Messages that claimed to be from Paymob were refused in ${invalidWebhooks} of the last 24 hours. Ask your developer to check the payment settings.`
          : "None.",
      href: "/admin/payments",
    });
    checks.push({
      id: "stuck-payments",
      label: "Payments pending over 24h",
      level: stuckPending > 0 ? "warn" : "ok",
      detail: stuckPending ? `${stuckPending} order(s) started paying more than a day ago and did not finish. Check them in Paymob or send the customer a payment link.` : "None.",
      href: "/admin/payments",
    });
    checks.push({
      id: "bespoke",
      label: "Unanswered bespoke requests",
      level: newBespoke > 0 ? "warn" : "ok",
      detail: newBespoke ? `${newBespoke} bespoke request(s) are waiting for a reply.` : "Inbox is clear.",
      href: "/admin/bespoke",
    });
    checks.push({
      id: "admins",
      label: "Active admins",
      level: activeAdmins < 2 ? "warn" : "ok",
      detail: activeAdmins < 2 ? "Only one person can manage the store. Add a second admin so you are never locked out." : `${activeAdmins} active admins.`,
      href: "/admin/team",
    });
  } catch {
    checks.push({ id: "queries", label: "Operational checks", level: "fail", detail: "Some checks could not run. Ask your developer to look at the server logs." });
  }

  return { checks, dbLatencyMs };
}
