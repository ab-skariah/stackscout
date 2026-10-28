import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Allow the cloud/browser preview to load Next.js dev assets via 127.0.0.1
  allowedDevOrigins: ["127.0.0.1", "localhost"],
};

export default nextConfig;
