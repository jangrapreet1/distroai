import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: true,
  compress: true,
  transpilePackages: ["@distroai/types"],
  experimental: {
    optimizePackageImports: ["lucide-react", "date-fns", "recharts", "@tanstack/react-query", "@tanstack/react-table", "motion"],
  },
  async redirects() {
    return [
      {
        source: "/settings",
        destination: "/settings/preferences",
        permanent: false,
      },
    ];
  },
  async rewrites() {
    if (!process.env.API_INTERNAL_URL) {
      return [];
    }
    return [
      {
        source: "/api/:path*",
        destination: `${process.env.API_INTERNAL_URL}/api/:path*`,
      },
    ];
  },
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "**" },
    ],
  },
};

export default nextConfig;
