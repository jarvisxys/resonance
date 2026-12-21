"use client";

import dynamic from "next/dynamic";

export const StudioLoader = dynamic(() => import("./Studio"), { ssr: false });
