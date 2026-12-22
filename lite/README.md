# TruckPilot Lite

Single-user version of TruckPilot AI that runs as a Claude artifact (no server, $0).
Data lives in the artifact's own database (`db` capability); documents in `assets`;
the AI assistant uses the `sample` capability (no API key); backups/CSV via `downloads`.
UI in Romanian (default), Russian and English.

- `engine/hos-engine.js` is an esbuild bundle of `src/domain/hos` (commit d52eb19),
  verified against the 98 HOS tests and a 3,000-log differential run (0 mismatches).
- Not a registered ELD; HOS results are not a legal compliance determination.

The full multi-user app (Next.js + Supabase) is on `main`; i18n work on `phase8-i18n`;
free self-hosting kit on `selfhost-free`.
