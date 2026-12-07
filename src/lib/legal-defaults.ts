// Built-in legal pages, shown until an admin saves their own copy at /admin/legal. The Terms and the Privacy Policy are
// the owner's own texts ("TGFM Terms of Service.pdf" and "TGFM Privacy Policy.pdf", 7 Dec 2026). The Refund & Returns
// page repeats the "Cancellations, returns, and refunds" section of those Terms, so the two always say the same thing.
// Anything in [SQUARE BRACKETS] would be a business decision still to fill in; the admin editor warns while any remain.
import type { LegalSlug } from "src/lib/legal-format";

export const LEGAL_DEFAULTS: Record<LegalSlug, { title: string; body: string }> = {
  terms: {
    title: "Terms of Service",
    body: `Last updated: 7 December 2026

By using the Too Good For Merch website and Studio, you agree to these terms.

## About us
Too Good For Merch ("TGFM") is a merchandise print house in Cairo, Egypt, operated by EBCC. We make custom printed t-shirts and hoodies for brands, artists, and individuals.

## Your account
You need an account to place an order. Please give us accurate details and keep your password safe. You are responsible for what happens under your account.

## Orders and pricing
Prices shown in the Studio are in EGP and update as you choose your options. An order is confirmed once payment is successful.

For quantities above 500, we send a custom quote. It is not final until we confirm it in writing.

We may update prices from time to time. Confirmed orders keep the price you paid.

## Payment
Payments are processed securely by Paymob. We do not store your card details. If a payment fails, your order will not move forward.

## Your artwork and your responsibility
By uploading artwork, you confirm that you own it or have permission to use it, and that it does not infringe anyone else's rights or contain anything unlawful or hateful. We can refuse or cancel any order that breaks this rule, and we will refund you if we do. You keep ownership of your artwork. You give us permission to use it only to preview, print, and deliver your order.

We do not print copyrighted characters, logos, or brand artwork unless you can show you have the right to use them.

## Previews and colours
The live preview in the Studio is a guide. Printed colours, placement, and fabric shade can look slightly different from the screen preview.

## Production and delivery
Lead times shown in the Studio are estimates, not guarantees. We will keep you updated if anything changes. Delivery details and fees are shown at checkout. We deliver across Egypt and internationally.

## Cancellations, returns, and refunds
Because every order is made to order, we cannot cancel an order once production has started. You can cancel within 1 working day of payment, as long as production has not started.

If your order arrives damaged, or is different from what you approved, contact us within 7 days of delivery with photos and we will reprint or refund it. We cannot accept returns for change of mind or wrong size choice, and we do not offer exchanges.

## Our liability
We do our best to deliver what you ordered. To the extent the law allows, our responsibility for any order is limited to the amount you paid for it.

## Changes to these terms
We may update these terms from time to time. The date at the top shows when they were last changed.

## Governing law
These terms follow the laws of Egypt.

## Contact
Too Good For Merch (operated by EBCC), Cairo, Egypt
Email: hello@toogoodformerch.com
WhatsApp: +20 111 839 9923`,
  },
  privacy: {
    title: "Privacy Policy",
    body: `Last updated: 7 December 2026

Too Good For Merch ("TGFM", "we", "us") is a merchandise print house based in Cairo, Egypt, operated by EBCC. This page explains what information we collect when you use our website and Studio, and what we do with it.

## What we collect
- **Account details:** your name, email address, phone number, and password (stored securely, never in plain text). If you sign in with Google or Apple, we receive your name and email from them.
- **Order details:** what you design and order, your delivery address, and your order history.
- **Artwork you upload:** the files you send us so we can print them.
- **Payment information:** payments are handled by our payment partner, Paymob. We never see or store your full card details. We only receive the payment status and a reference for your order.
- **Basic usage data:** things like device type and pages visited, through cookies and analytics tools, so we can improve the site.

## How we use it
- To create your account and let you log in
- To produce, deliver, and support your order
- To send order confirmations and updates
- To answer your messages, including on WhatsApp
- To improve the website and Studio

We do not sell your personal information.

## Who we share it with
Only the services we need to run the business: Paymob (payments), our hosting and storage providers, our email provider, delivery partners, and the tools that generate your live garment preview. Your uploaded artwork may be sent to the preview service so we can show you a mockup. We share only what is needed for each job.

## Your artwork
Your artwork stays yours. We use it only to preview and print your order, and we keep it so you can reorder. If you want a file deleted, tell us and we will remove it.

## Sign in with Google and Apple
If you choose these options, we use your name and email to create and recognise your account. We do not post anything on your behalf or access anything else in your Google or Apple account.

## How long we keep your data
We keep your account and order history for as long as your account is open. You can ask us to delete your account and data at any time.

## Your choices
You can ask us to see, correct, or delete the information we hold about you. Just email us at hello@toogoodformerch.com and we will get back to you within 14 days.

## Cookies
We use cookies to keep you logged in and to understand how the site is used. You can turn cookies off in your browser, though some parts of the site may not work properly.

## Children
Our website is not meant for anyone under 18, and we do not knowingly collect their information.

## Changes
If we change this policy, we will update the date at the top.

## Contact
Too Good For Merch (operated by EBCC), Cairo, Egypt
Email: hello@toogoodformerch.com
WhatsApp: +20 111 839 9923`,
  },
  refunds: {
    title: "Refund & Returns Policy",
    body: `Last updated: 7 December 2026

This is the "Cancellations, returns, and refunds" section of our Terms of Service.

## Cancellations
Because every order is made to order, we cannot cancel an order once production has started. You can cancel within 1 working day of payment, as long as production has not started.

## Damaged or different orders
If your order arrives damaged, or is different from what you approved, contact us within 7 days of delivery with photos and we will reprint or refund it.

## What we cannot accept
We cannot accept returns for change of mind or wrong size choice, and we do not offer exchanges.

## Artwork we cannot print
We can refuse or cancel any order whose artwork breaks our rules (see "Your artwork and your responsibility" in the Terms of Service), and we will refund you if we do.

## Contact
Too Good For Merch (operated by EBCC), Cairo, Egypt
Email: hello@toogoodformerch.com
WhatsApp: +20 111 839 9923`,
  },
};
