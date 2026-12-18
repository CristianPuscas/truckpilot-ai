import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    // Lets requireRole() render (app)/forbidden.tsx with a real 403.
    authInterrupts: true,
  },
  logging: {
    // Next dev logs server-action arguments by default, which would print
    // plaintext passwords from signIn / setPassword / createUserWithPassword.
    serverFunctions: false,
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
