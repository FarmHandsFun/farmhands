import { createMDX } from "fumadocs-mdx/next";

const withMDX = createMDX();

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // the Farmhands CLI's env loader (contract addresses) is TypeScript source in the workspace
  transpilePackages: ["@farmhands/cli"],
};

export default withMDX(nextConfig);
