export const PLACEMENTS = [
  "LEFT_CHEST",
  "RIGHT_CHEST",
  "RIGHT_SLEEVE",
  "LEFT_SLEEVE",
  "CENTER_FRONT",
  "FULL_FRONT",
  "CENTER_BACK",
  "FULL_BACK",
] as const;

export type PlacementKey = (typeof PLACEMENTS)[number];

// The positions the customer can actually pick in the Studio popup, in popup
// order. PLACEMENTS above is the full list the engine and renderer understand
// (older designs may still use e.g. Center Back or the sleeves); the admin
// price screens list only these so they match what customers see.
export const CUSTOMER_PLACEMENTS = ["FULL_FRONT", "CENTER_FRONT", "LEFT_CHEST", "RIGHT_CHEST", "FULL_BACK"] as const satisfies readonly PlacementKey[];

// Name shown to customers ("Back" in the popup) and in the admin.
export function customerPlacementLabel(placement: PlacementKey) {
  return placement === "FULL_BACK" ? "Back" : placementLabel(placement);
}

export const DEFAULT_PLACEMENTS: PlacementKey[] = ["CENTER_FRONT"];

const PLACEMENT_SET = new Set<string>(PLACEMENTS);

export function normalizePlacements(value: unknown): PlacementKey[] {
  const raw = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(",")
      : [];

  return [
    ...new Set(
      raw
        .map((item) => String(item).trim().toUpperCase())
        .filter((item): item is PlacementKey => PLACEMENT_SET.has(item)),
    ),
  ].slice(0, PLACEMENTS.length);
}

export function placementsFromCustomNotes(notes?: string | null): PlacementKey[] {
  if (!notes) return [];

  const trimmed = notes.trim();
  if (!trimmed) return [];

  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    return normalizePlacements(parsed.placements ?? parsed.placement);
  } catch {
    const match = trimmed.match(/PLACEMENTS=([A-Z_,]+)/);
    return normalizePlacements(match?.[1] ?? []);
  }
}

export function upsertPlacementsInNotes(
  notes: string | null | undefined,
  placements: PlacementKey[],
) {
  const clean = (notes ?? "").trim();
  const normalized = normalizePlacements(placements);

  if (!clean) {
    return JSON.stringify({ placements: normalized });
  }

  try {
    const parsed = JSON.parse(clean) as Record<string, unknown>;
    return JSON.stringify({
      ...parsed,
      placement: undefined,
      placements: normalized,
    });
  } catch {
    const tag = `PLACEMENTS=${normalized.join(",")}`;
    if (/PLACEMENTS=[A-Z_,]+/.test(clean)) {
      return clean.replace(/PLACEMENTS=[A-Z_,]+/, tag);
    }
    return `${clean}\n${tag}`;
  }
}

// The customer's own words from a notes field, without the placement data the Studio stores there
// (a JSON object such as {"placements":[...]} or a PLACEMENTS=... tag). Null when nothing is left.
export function customerNotesText(notes?: string | null): string | null {
  const clean = (notes ?? "").trim();
  if (!clean) return null;
  try {
    const parsed = JSON.parse(clean) as unknown;
    if (parsed && typeof parsed === "object") {
      const own = (parsed as Record<string, unknown>).notes;
      return typeof own === "string" && own.trim() ? own.trim() : null;
    }
  } catch {
    // Plain text: fall through.
  }
  const text = clean.replace(/PLACEMENTS=[A-Z_,]+/g, "").trim();
  return text || null;
}

export function placementsOrDefault(value: unknown): PlacementKey[] {
  const placements = normalizePlacements(value);
  return placements.length ? placements : DEFAULT_PLACEMENTS;
}

export function placementLabel(placement: PlacementKey) {
  return placement
    .split("_")
    .map((part) => part.charAt(0) + part.slice(1).toLowerCase())
    .join(" ");
}
