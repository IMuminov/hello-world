import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["pg-boss", "exceljs"],
  experimental: { serverActions: { bodySizeLimit: "25mb" } },
};

export default nextConfig;
