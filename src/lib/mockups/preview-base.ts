// file: src/lib/mockups/preview-base.ts
//
// What the print is composited onto. By default: the ORIGINAL model photo --
// pixel-exact, instant, and exactly what the Studio showed. Gemini's redraw of
// the blank garment never lines up perfectly with the photo, which left seam
// lines and grey patches where it was spliced back in. It can still be turned
// on with NEXT_PUBLIC_MOCKUP_BASE="gemini" (public: the Studio also needs to
// know, because only the free photo mode may generate previews on its own).
export function usesGeminiBase(value: string | undefined = process.env.NEXT_PUBLIC_MOCKUP_BASE): boolean {
  return value?.trim().toLowerCase() === "gemini";
}
