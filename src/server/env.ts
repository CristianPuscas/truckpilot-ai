import "server-only";

import { z } from "zod";

import { CRON_SECRET_MIN_LENGTH } from "./services/env-validation";

/**
 * Server-only environment (secrets). Importing this file from a client
 * component fails the build because of `server-only`.
 */
const serverEnvSchema = z.object({
  SUPABASE_SECRET_KEY: z
    .string({ error: "Set SUPABASE_SECRET_KEY (or legacy SUPABASE_SERVICE_ROLE_KEY)" })
    .min(20, "Supabase secret/service-role key looks too short"),
  APP_URL: z.url({ error: "APP_URL must be an absolute URL, e.g. http://localhost:3000" }),
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
});

export type ServerEnv = {
  supabaseSecretKey: string;
  appUrl: string;
  anthropicApiKey: string | undefined;
};

let cached: ServerEnv | null = null;

export function getServerEnv(): ServerEnv {
  if (cached) return cached;
  const parsed = serverEnvSchema.safeParse({
    SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY,
    APP_URL: process.env.APP_URL || undefined,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY || undefined,
  });
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `- ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid server environment configuration:\n${details}`);
  }
  cached = {
    supabaseSecretKey: parsed.data.SUPABASE_SECRET_KEY,
    appUrl: parsed.data.APP_URL.replace(/\/+$/, ""),
    anthropicApiKey: parsed.data.ANTHROPIC_API_KEY,
  };
  return cached;
}

/** Absolute URL on this app, e.g. appUrl('/auth/confirm?next=/set-password'). */
export function appUrl(path: string): string {
  return `${getServerEnv().appUrl}${path.startsWith("/") ? path : `/${path}`}`;
}

/**
 * CRON_SECRET for /api/cron/* (Vercel Cron sends it as `Authorization: Bearer …`).
 * Returns null when unset or shorter than CRON_SECRET_MIN_LENGTH: the cron routes
 * then refuse every request. Read on each call (never cached in module state).
 */
export function getCronSecret(): string | null {
  const s = process.env.CRON_SECRET?.trim();
  return s && s.length >= CRON_SECRET_MIN_LENGTH ? s : null;
}
