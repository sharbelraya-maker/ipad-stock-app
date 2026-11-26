import type { NextConfig } from 'next';

// Static export: the whole app is plain HTML/JS files served from Netlify's CDN.
// No server functions are used, so it stays well inside Netlify's free plan.
const nextConfig: NextConfig = {
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
};

export default nextConfig;
