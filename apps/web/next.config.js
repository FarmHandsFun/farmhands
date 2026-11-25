/** @type {import('next').NextConfig} */
const nextConfig = {
  // the CLI package ships TypeScript source (the same catalog the contracts and agents use)
  transpilePackages: ["@farmhands/cli"],
};

export default nextConfig;
