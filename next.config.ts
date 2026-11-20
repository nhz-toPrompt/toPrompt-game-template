import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The floating dev badge sits where the touch d-pad goes.
  devIndicators: false,
  experimental: {
    // Turbopack's persistent dev cache (.next/dev/cache) can be left torn when a dev server is killed or files
    // churn mid-write → "FATAL: An unexpected Turbopack error … slice index starts at … but ends at …".
    // For this template it saves nothing measurable (first response ≈1.8–2.5 s either way), so it is OFF unless
    // TP_TURBO_DEV_CACHE=1. `pnpm dev:resilient` also auto-recovers from the panic. See CHANGES_FOR_WEB_TEMPLATE.md.
    turbopackFileSystemCacheForDev: process.env.TP_TURBO_DEV_CACHE === "1",
  },
};

export default nextConfig;
