// file: src/lib/mockups/preview-base.ts
//
// What the print is composited onto. By default: the ORIGINAL model photo --
// pixel-exact, instant, and exactly what the Studio showed. Gemini's redraw of
// the blank garment never lines up perfectly with the photo, which left seam
// lines and grey patches where it was spliced back in. It can still be turned
// on with NEXT_PUBLIC_MOCKUP_BASE="gemini" (public: the Studio also needs to
// know, because only the free photo mode may generate previews on its own).
// "gemini-print" is the second paid mode: the print is composited exactly as always, then Gemini makes it look printed
// on the fabric (src/studio/render/gemini-print.ts). Both paid modes share the sign-in gate, the daily caps and the
// "no automatic previews" rule, so usesGeminiBase is true for either.
export function usesGeminiBase(value: string | undefined = process.env.NEXT_PUBLIC_MOCKUP_BASE): boolean {
  const v = value?.trim().toLowerCase();
  return v === "gemini" || v === "gemini-print";
}

// Whether THIS shopper's preview spends Gemini credit (and so needs a sign-in). In "gemini-print" mode the exact print is
// composited before Gemini is involved, so a guest is simply given that free picture (Fix List 5.7).
export function paidPreviewFor(signedIn: boolean, value: string | undefined = process.env.NEXT_PUBLIC_MOCKUP_BASE): boolean {
  return usesGeminiBase(value) && (signedIn || !usesGeminiPrint(value));
}

export function usesGeminiPrint(value: string | undefined = process.env.NEXT_PUBLIC_MOCKUP_BASE): boolean {
  return value?.trim().toLowerCase() === "gemini-print";
}
