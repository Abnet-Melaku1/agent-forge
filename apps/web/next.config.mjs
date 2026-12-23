/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ["@agentforge/ui", "@agentforge/config", "@agentforge/schemas"],
};

export default nextConfig;
