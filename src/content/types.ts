// Shapes for everything the portfolio shows. "/" (3D world) and "/lite" (résumé)
// both read from src/content/*.ts, so the two never drift apart.

export type Link = { label: string; href: string };

export type Profile = {
  name: string;
  role: string;
  location: string;
  summary: string;
  email: string;
  links: Link[];
};

export type DistrictId =
  | "docking-hub"
  | "origin-quarters"
  | "signal-core"
  | "foundry-bays"
  | "assembly-district"
  | "archive-vault"
  | "academy-terraces"
  | "broadcast-spire"
  | "resonance-core"
  | "comms-array";

export type MusicLayer = "drums" | "bass" | "chords" | "lead" | "arp" | "ambient";

export type District = {
  id: DistrictId;
  name: string;
  holds: string;
  /** Signature moment, from the concept table. */
  moment: string;
  /** Music layer this district raises. Undecided ones stay "ambient" for now. */
  layer: MusicLayer;
};

export type Paper = {
  title: string;
  venue: string;
  year: number;
  summary: string;
  links: Link[];
};

export type Project = {
  title: string;
  year: number;
  role: string;
  stack: string[];
  summary: string;
  links: Link[];
};

export type Robot = {
  /** Mk-I ... Mk-X, in build order. */
  mark: string;
  name: string;
  year: number;
  task: string;
  role: string;
  parts: string[];
  /** What the Mk-X future version becomes in the Assembly District. */
  future: string;
};

export type Achievement = { title: string; year: number; detail: string };

export type EducationStage = {
  institution: string;
  qualification: string;
  start: number;
  end: number | "present";
  detail: string;
};

export type Post = {
  platform: string;
  title: string;
  date: string; // ISO yyyy-mm-dd
  href: string;
};

export type Track = {
  title: string;
  bpm: number;
  key: string;
  timeOfDay: "day" | "dusk" | "night";
};

/** "Own" = made for this project (Blender originals, own music); not listed on /lite. */
export type AssetLicence = "CC0" | "CC-BY-4.0" | "Standard" | "Own";

export type Credit = {
  asset: string;
  author: string;
  source: string;
  url: string;
  licence: AssetLicence;
  /** Path(s) under public/ that this credit covers. */
  files: string[];
};
