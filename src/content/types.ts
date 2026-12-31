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

/** A project's clip for the big screen (Foundry Bays): files under public/ (VP9 WebM first, H.264 MP4 as
 *  the fallback), a poster frame, or still images shown as a slow slideshow when there is no clip. */
export type ProjectMedia = { webm?: string; mp4?: string; poster?: string; images?: string[] };

/** The list's order is the order of importance: the first comes up first on the big screen. */
export type Project = {
  title: string;
  /** a short line under the title ("A digital twin of Phoenix for solar EVs") */
  subtitle?: string;
  year: number;
  role: string;
  stack: string[];
  summary: string;
  /** one result or number worth showing ("92% success", "won X") */
  result?: string;
  /** the result cut to a few words for the big screen's print (falls back to result, then role) */
  tagline?: string;
  links: Link[];
  media?: ProjectMedia;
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

/** One social link: one glass display in Aditya's social world (through Broadcast Spire's portal), one row on /lite. */
export type Post = {
  platform: string;
  /** the account's name on that platform, as shown on the screen (e.g. "@jarvisxys") */
  handle?: string;
  /** a line about the account */
  title: string;
  date: string; // ISO yyyy-mm-dd
  /** the account: where the screen's Open button goes when no post is showing */
  href: string;
  /** posts to feature: its glass shows the account, then each of these in turn, with its art */
  items?: PostItem[];
};

/** a post (or repo, or video) featured on a social display */
export type PostItem = {
  /** what it is, shown small ("Post", "Repo") */
  kind: string;
  title: string;
  /** a line or two about it */
  text: string;
  /** a few short facts from it */
  facts?: string[];
  tags?: string[];
  date: string; // ISO yyyy-mm-dd
  href: string;
  /** the drawing etched beside it on the glass (world/social/art.ts) */
  art?: PostArt;
};

export type PostArt = "twin" | "road" | "sun" | "map" | "code";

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
