import type { Post } from "./types";

// One entry = one glass display in Aditya's social world (reached through Broadcast Spire's portal;
// coming next) and one row on /lite. href is what the display's Open button opens.
// PLACEHOLDER: only GitHub is real so far; the rest wait for Aditya's links.
export const posts: Post[] = [
  {
    platform: "LinkedIn",
    handle: "Aditya Singh",
    title: "Post title",
    date: "2026-01-01",
    href: "https://www.linkedin.com/",
  },
  {
    platform: "GitHub",
    handle: "@jarvisxys",
    title: "Code for the robots, the twins and this city",
    date: "2026-12-30",
    href: "https://github.com/jarvisxys",
  },
  {
    platform: "YouTube",
    handle: "@handle",
    title: "Video title",
    date: "2026-01-01",
    href: "https://www.youtube.com/",
  },
  {
    platform: "X",
    handle: "@handle",
    title: "Post title",
    date: "2026-01-01",
    href: "https://x.com/",
  },
  {
    platform: "Instagram",
    handle: "@handle",
    title: "Post title",
    date: "2026-01-01",
    href: "https://www.instagram.com/",
  },
  {
    platform: "Blog",
    handle: "Notes",
    title: "Article title",
    date: "2026-01-01",
    href: "https://example.com/",
  },
];
