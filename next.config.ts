import type { NextConfig } from "next";

const cspReportOnly = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://www.googletagmanager.com https://www.google-analytics.com https://connect.facebook.net https://va.vercel-scripts.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://res.cloudinary.com https://images.unsplash.com https://www.google-analytics.com https://www.facebook.com",
  "connect-src 'self' https://www.google-analytics.com https://www.googletagmanager.com https://connect.facebook.net https://www.facebook.com https://*.supabase.co wss://*.supabase.co https://va.vercel-scripts.com https://vitals.vercel-insights.com",
  // Embeds: Google My Maps (ServiceArea) and the Meta Pixel's own frames.
  "frame-src 'self' https://www.google.com https://www.facebook.com",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=()",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=31536000; includeSubDomains",
  },
  { key: "Content-Security-Policy-Report-Only", value: cspReportOnly },
];

const nextConfig: NextConfig = {
  allowedDevOrigins: ["127.0.0.1"],
  experimental: { serverActions: { bodySizeLimit: "11mb" } },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  async redirects() {
    return [
      { source: "/dashboard", destination: "/panel", permanent: false },
      {
        source: "/dashboard/new",
        destination: "/panel/cotizar",
        permanent: false,
      },
      {
        source: "/dashboard/orders/:path*",
        destination: "/panel/pedidos/:path*",
        permanent: false,
      },
      {
        source: "/dashboard/calendar",
        destination: "/panel/agenda",
        permanent: false,
      },
      {
        source: "/dashboard/customers/:path*",
        destination: "/panel/clientes/:path*",
        permanent: false,
      },
      {
        source: "/dashboard/settings/:path*",
        destination: "/panel/configuracion",
        permanent: false,
      },
      { source: "/dashboard/:path*", destination: "/panel", permanent: false },
    ];
  },
  /* config options here */
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
      {
        protocol: "https",
        hostname: "res.cloudinary.com",
      },
    ],
  },
};

export default nextConfig;
