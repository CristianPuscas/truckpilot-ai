import { z } from "zod";

/**
 * Public (browser-safe) environment. NEXT_PUBLIC_* vars must be referenced
 * literally so Next can inline them into the client bundle.
 * Never add a secret here.
 */
const publicEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url({ error: "NEXT_PUBLIC_SUPABASE_URL must be a URL" }),
  NEXT_PUBLIC_SUPABASE_KEY: z
    .string({ error: "Set NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (or NEXT_PUBLIC_SUPABASE_ANON_KEY)" })
    .min(20, "Supabase publishable/anon key looks too short"),
});

export type PublicEnv = {
  supabaseUrl: string;
  supabasePublishableKey: string;
};

let cached: PublicEnv | null = null;

export function getPublicEnv(): PublicEnv {
  if (cached) return cached;
  const parsed = publicEnvSchema.safeParse({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_KEY:
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  });
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `- ${i.message}`).join("\n");
    throw new Error(`Invalid public environment configuration:\n${details}`);
  }
  cached = {
    supabaseUrl: parsed.data.NEXT_PUBLIC_SUPABASE_URL,
    supabasePublishableKey: parsed.data.NEXT_PUBLIC_SUPABASE_KEY,
  };
  return cached;
}
