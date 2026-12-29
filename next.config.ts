import type { NextConfig } from "next";

const isGitHubPages = process.env.NEXT_PUBLIC_DEPLOY_TARGET === "github-pages";
const pagesBasePath =
  process.env.NEXT_PUBLIC_BASE_PATH !== undefined
    ? process.env.NEXT_PUBLIC_BASE_PATH
    : "/BAKERY-ERP";

const nextConfig: NextConfig = {
  reactCompiler: true,
  ...(isGitHubPages
    ? {
        output: "export",
        ...(pagesBasePath ? { basePath: pagesBasePath } : {}),
        trailingSlash: true,
        images: {
          unoptimized: true,
        },
      }
    : {
        output: "standalone",
      }),
};

export default nextConfig;
