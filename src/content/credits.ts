import type { Credit } from "./types";
import data from "./credits.json";

// Every asset file in public/ must be covered by an entry in credits.json
// (CC0, CC BY 4.0, Standard, or Own for things made for this project).
// Kept as JSON so scripts/asset-check.mjs can read it without a TS loader.
// /lite lists all third-party entries; `npm run asset-check` verifies coverage.
export const credits = data as Credit[];

export const thirdPartyCredits = credits.filter((c) => c.licence !== "Own");
