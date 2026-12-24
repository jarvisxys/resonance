import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // hide the idle "N" dev badge (errors still show); it was being mistaken for the favicon
  devIndicators: false,
};

export default nextConfig;
