import type { Metadata, Viewport } from "next";
import { Instrument_Sans, JetBrains_Mono, Syne } from "next/font/google";
import { profile } from "@/content";
import { colorCssVars, colors } from "@/styles/tokens";
import "./globals.css";

const syne = Syne({ subsets: ["latin"], variable: "--font-display", display: "swap" });
const instrument = Instrument_Sans({ subsets: ["latin"], variable: "--font-ui", display: "swap" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono", display: "swap" });

export const metadata: Metadata = {
  title: `RESONANCE / ${profile.name}`,
  description: `${profile.name}: ${profile.role}. A ring city in orbit that plays one song, together.`,
};

export const viewport: Viewport = {
  themeColor: colors.graphite,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={`${syne.variable} ${instrument.variable} ${mono.variable}`}
      style={colorCssVars}
    >
      <body>{children}</body>
    </html>
  );
}
