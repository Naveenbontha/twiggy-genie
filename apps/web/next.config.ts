import { existsSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

// One .env at the repository root serves the app, the seed script and the evals.
const root = path.resolve(process.cwd(), "../..");
if (existsSync(path.join(root, ".env"))) process.loadEnvFile(path.join(root, ".env"));
process.env.PGLITE_DIR ??= path.join(root, ".data/pglite");

const config: NextConfig = {
  transpilePackages: ["@twiggy/core", "@twiggy/mcp"],
  serverExternalPackages: ["@electric-sql/pglite", "pg"],
  outputFileTracingRoot: root,
  poweredByHeader: false,
  headers: async () => [{
    source: "/(.*)",
    headers: [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "same-origin" },
    ],
  }],
};
export default config;
