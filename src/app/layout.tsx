import type { Metadata, Viewport } from "next";
import { Instrument_Sans, JetBrains_Mono, Michroma, Orbitron, Syne } from "next/font/google";
import { profile } from "@/content";
import { colorCssVars, colors } from "@/styles/tokens";
import "./globals.css";

const syne = Syne({ subsets: ["latin"], variable: "--font-display", display: "swap" });
const instrument = Instrument_Sans({ subsets: ["latin"], variable: "--font-ui", display: "swap" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono", display: "swap" });
// the big screen's lettering (foundry/monitor.ts draws it on canvases), after the futuristic
// faces Aditya picked (content/fonts.jpg); open-licence look-alikes: Orbitron (TRON, Xirod,
// Saber), Michroma (Varino, Neuterous). Not preloaded: the screen asks for them when it draws.
const screenDisplay = Orbitron({ subsets: ["latin"], variable: "--font-screen", display: "swap", preload: false });
const screenWide = Michroma({ subsets: ["latin"], weight: "400", variable: "--font-screen-wide", display: "swap", preload: false });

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
      className={`${syne.variable} ${instrument.variable} ${mono.variable} ${screenDisplay.variable} ${screenWide.variable}`}
      style={colorCssVars}
    >
      <body>{children}</body>
    </html>
  );
}
