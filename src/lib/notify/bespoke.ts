// Orchestrates the notifications fired after a BespokeRequest is created.
// Called from src/actions/bespoke-actions.ts AFTER the row is committed,
// inside a try/catch -- a failure here never invalidates the request.
// Returns per-channel outcomes for the action to persist onto the row
// (emailNotifiedAt / whatsappNotifiedAt / notifyError).
import { CONTACT_EMAIL } from "src/lib/contact";
import { recordEmailFailure } from "src/lib/notify/email-failure";
import { sendEmail, type SendResult } from "src/lib/notify/email";
import { siteUrl } from "src/lib/site-url";
import { getStoreDisplay } from "src/lib/store-display";
import { formatDisplayPrice } from "src/pricing/display";
import { sendWhatsAppText } from "src/lib/notify/whatsapp";
import {
  buildBespokeCustomerEmail,
  buildBespokeOpsEmail,
  buildBespokeOpsMessage,
  buildBespokeQuoteEmail,
  type BespokeNotifyView,
} from "src/lib/notify/bespoke-content";

export type BespokeNotifyOutcome = {
  emailSent: boolean;
  whatsappSent: boolean;
  errors: string[];
};

export async function notifyBespokeRequestCreated(
  view: BespokeNotifyView,
): Promise<BespokeNotifyOutcome> {
  const errors: string[] = [];
  let emailSent = false;
  let whatsappSent = false;

  // 1. Customer confirmation email.
  const customerEmail = buildBespokeCustomerEmail(view);
  const opsInbox = process.env.BESPOKE_NOTIFY_EMAIL?.trim();
  const custResult = await sendEmail({
    to: view.customerEmail,
    subject: customerEmail.subject,
    html: customerEmail.html,
    text: customerEmail.text,
    replyTo: opsInbox,
  });
  if (custResult.sent) emailSent = true;
  else if (!custResult.skipped) errors.push(`customer email: ${custResult.error}`);

  // 2. Ops email (if an inbox is configured).
  if (opsInbox) {
    const opsEmail = buildBespokeOpsEmail(view);
    const opsResult = await sendEmail({
      to: opsInbox,
      subject: opsEmail.subject,
      html: opsEmail.html,
      text: opsEmail.text,
      replyTo: view.customerEmail,
    });
    if (!opsResult.sent && !opsResult.skipped) errors.push(`ops email: ${opsResult.error}`);
  }

  // 3. Ops WhatsApp (if configured).
  const opsPhone = process.env.WHATSAPP_NOTIFY_TO?.trim();
  if (opsPhone) {
    const waResult = await sendWhatsAppText({
      to: opsPhone,
      body: buildBespokeOpsMessage(view),
    });
    if (waResult.sent) whatsappSent = true;
    else if (!waResult.skipped) errors.push(`ops whatsapp: ${waResult.error}`);
  }

  return { emailSent, whatsappSent, errors };
}

// Sent when an admin saves a new or changed quote. Never throws: the quote is already saved, and the admin is told whether the email went out.
export async function sendBespokeQuoteEmail(input: {
  requestNumber: string;
  customerName: string;
  customerEmail: string;
  // Guests have no account, so the "see your request" link would only show them a sign-in page.
  hasAccount: boolean;
  quoteUsdCents: number;
  note: string | null;
  updated: boolean;
}): Promise<SendResult> {
  try {
    const base = siteUrl();
    const email = buildBespokeQuoteEmail({
      requestNumber: input.requestNumber,
      customerName: input.customerName,
      priceLabel: formatDisplayPrice(input.quoteUsdCents / 100, await getStoreDisplay()),
      note: input.note,
      updated: input.updated,
      requestsUrl: base && input.hasAccount ? `${base}/bespoke` : null,
    });
    const replyTo = process.env.BESPOKE_NOTIFY_EMAIL?.trim() || CONTACT_EMAIL;
    const result = await sendEmail({ to: input.customerEmail, subject: email.subject, html: email.html, text: email.text, replyTo });
    if (!result.sent) await recordEmailFailure({ kind: "bespoke-quote", to: input.customerEmail, reason: result.skipped ? result.reason : result.error });
    return result;
  } catch (error) {
    console.error("[notify/bespoke] quote email failed", error);
    return { sent: false, error: error instanceof Error ? error.message : "Unknown error" };
  }
}
