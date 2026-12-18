import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

/**
 * Layer rules (docs/ARCHITECTURE_PLAN.md §1.1), enforced with no-restricted-imports.
 * Note: for a given file the LAST matching block's rule options win, so each
 * block repeats the restrictions that apply to it.
 */
const ADMIN_CLIENT = {
  regex: "(^|/)lib/supabase/admin$",
  message:
    "The service-role client bypasses RLS. Only src/server/services/**, src/server/actions/users.ts and scripts/** may import it.",
};

const SERVER_ONLY_FROM_COMPONENTS = [
  {
    regex: "^@/server/(queries|services|env)(/|$)",
    message:
      "Components receive data as props. Do not import server queries/services/env (server actions in @/server/actions are allowed).",
  },
  {
    regex: "(^|/)lib/supabase/(server|admin)$",
    message: "Components must not create server Supabase clients. Fetch data in a page/query and pass props.",
  },
  {
    regex: "^@anthropic-ai/sdk",
    message: "The Anthropic SDK is server-only (src/server/services).",
  },
];

const DOMAIN_PURITY = [
  {
    regex: "^(next|react|react-dom)(/|$)",
    message: "src/domain is pure TypeScript: no Next/React imports.",
  },
  {
    regex: "^@supabase/",
    message: "src/domain is pure TypeScript: no Supabase imports.",
  },
  {
    regex: "^@/(server|lib/supabase)(/|$)",
    message: "src/domain must not import server code or Supabase clients.",
  },
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [ADMIN_CLIENT] }],
    },
  },
  {
    files: ["src/components/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [...SERVER_ONLY_FROM_COMPONENTS] }],
    },
  },
  {
    files: ["src/domain/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [...DOMAIN_PURITY, ADMIN_CLIENT] }],
    },
  },
  {
    // The only app files allowed to use the service-role client.
    files: ["src/server/services/**/*.{ts,tsx}", "src/server/actions/users.ts", "src/lib/supabase/admin.ts"],
    rules: {
      "no-restricted-imports": "off",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "supabase/**",
    "coverage/**",
  ]),
]);

export default eslintConfig;
