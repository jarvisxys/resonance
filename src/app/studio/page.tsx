import type { Metadata } from "next";
import { StudioLoader } from "@/studio/StudioLoader";

export const metadata: Metadata = {
  title: "Probe studio / RESONANCE",
  robots: { index: false, follow: false },
};

// Character studio for reviewing the Probe. Not linked from the site.
export default function StudioPage() {
  return <StudioLoader />;
}
