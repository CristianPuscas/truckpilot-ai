/**
 * Generates docs/HOS_ASSUMPTIONS.md from the HOS engine itself (src/domain/hos:
 * ASSUMPTIONS, NOT_APPLIED, CFR, HOS_DISCLAIMER, HOS_RULESET_VERSION), so the document
 * can never drift from what the engine reports in `HosResult.assumptions`.
 *
 *   npx tsx scripts/gen-hos-assumptions.ts           # write the file
 *   npx tsx scripts/gen-hos-assumptions.ts --check   # exit 1 if the file is stale (CI)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  ASSUMPTIONS,
  CFR,
  DEFAULT_HOS_CONFIG,
  HOS_DISCLAIMER,
  HOS_RULESET_VERSION,
  NOT_APPLIED,
  VIOLATION_CFR,
} from "../src/domain/hos";

const OUT = resolve(__dirname, "../docs/HOS_ASSUMPTIONS.md");

/** CFR references mentioned in an assumption's text, normalized to "49 CFR …". */
export function cfrRefs(text: string): string[] {
  const refs = new Set<string>();
  if (/49 CFR 395 Subpart B/.test(text)) refs.add("49 CFR 395 Subpart B");
  for (const m of text.matchAll(/\b(3\d{2}\.\d+(?:\([a-z0-9]+\))*)/g)) refs.add(`49 CFR ${m[1]}`);
  return [...refs];
}

/**
 * Engine CFR constants related to an assumption whose text cites no paragraph itself.
 * (Same constants the UI shows; paragraph-level citations still need verification.)
 */
const RELATED_CFR: Record<string, readonly string[]> = {
  CYCLE_RULE: [CFR.CYCLE_60_7, CFR.CYCLE_70_8],
  OFF_SB_COMBINE: [CFR.RESET_10, CFR.RESTART_34],
  BREAK_2020: [CFR.BREAK_30],
  WINDOW_NOT_EXTENDED: [CFR.WINDOW_14],
  SPLIT_SLEEPER_PAIRING: [CFR.SPLIT_SLEEPER],
  SPLIT_PENDING_CONSERVATIVE: [CFR.SPLIT_SLEEPER],
  RESTART_34: [CFR.RESTART_34],
};

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

/** Section a NOT_APPLIED identifier is reported for, with its CFR reference. */
const NOT_APPLIED_INFO: Record<string, { label: string; cfr: string; toggle: string }> = {
  [NOT_APPLIED.SHORT_HAUL]: {
    label: "Short-haul 150 air-mile exception",
    cfr: CFR.SHORT_HAUL,
    toggle: "`company_settings.hos_short_haul_enabled`",
  },
  [NOT_APPLIED.BIG_DAY]: {
    label: "16-hour big-day exception",
    cfr: CFR.BIG_DAY,
    toggle: "`company_settings.hos_big_day_16h_enabled`",
  },
};

export function render(): string {
  const lines: string[] = [];
  const verify = ASSUMPTIONS.filter((a) => a.requiresVerification);
  lines.push(
    "# HOS engine assumptions",
    "",
    "<!-- GENERATED FILE — do not edit by hand. Source: src/domain/hos (ASSUMPTIONS, NOT_APPLIED, CFR).",
    "     Regenerate: npx tsx scripts/gen-hos-assumptions.ts   (CI check: --check) -->",
    "",
    `Ruleset version: \`${HOS_RULESET_VERSION}\` · ${ASSUMPTIONS.length} assumptions, ${verify.length} require verification.`,
    "",
    "> **Not a compliance determination.** " + HOS_DISCLAIMER,
    "> Every number TruckPilot AI shows for Hours of Service is an operational aid for dispatch and",
    "> safety triage. It is not a legal compliance determination, and the items marked",
    "> **Verify** below must be reviewed by the carrier's Safety/Compliance owner (and, where",
    "> needed, counsel) before the results are relied on.",
    "",
    "The same list is returned in every `HosResult.assumptions`, shown in the UI \"HOS assumptions\"",
    "drawer and given verbatim to the AI assistant. See docs/HOS_ENGINE.md for the engine design.",
    "",
    "## Assumptions",
    "",
    "| # | Code | Category | Verify | CFR references | Assumption |",
    "|---|------|----------|--------|----------------|------------|",
  );
  ASSUMPTIONS.forEach((a, i) => {
    const refs = [...new Set([...cfrRefs(a.text), ...(RELATED_CFR[a.code] ?? [])])];
    lines.push(
      `| ${i + 1} | \`${a.code}\` | ${a.category} | ${a.requiresVerification ? "**Verify**" : "—"} | ${refs.length ? refs.join("<br>") : "—"} | ${cell(a.text)} |`,
    );
  });

  lines.push(
    "",
    "## Items requiring verification (checklist)",
    "",
    ...verify.map((a) => `- [ ] \`${a.code}\` — ${a.text.split(/(?<=\.)\s/)[0]}`),
    "",
    "## Not applied (reserved toggles)",
    "",
    "When one of these company settings is switched on, the engine lists the identifier in",
    "`HosResult.notApplied` and calculates exactly as if it were off.",
    "",
    "| Identifier | Exception | CFR reference | Setting column |",
    "|------------|-----------|---------------|---------|",
    ...Object.values(NOT_APPLIED).map((id) => {
      const info = NOT_APPLIED_INFO[id];
      return `| \`${id}\` | ${info?.label ?? "—"} | ${info?.cfr ?? "—"} | ${info?.toggle ?? "—"} |`;
    }),
    "",
    "## CFR references used by the engine",
    "",
    "Paragraph-level citations must be verified before release (assumption `CFR_CITATIONS`).",
    "",
    "| Key | Citation |",
    "|-----|----------|",
    ...Object.entries(CFR).map(([k, v]) => `| \`${k}\` | ${v} |`),
    "",
    "Violation rules → citation:",
    "",
    "| Engine rule | Citation |",
    "|-------------|----------|",
    ...Object.entries(VIOLATION_CFR).map(([k, v]) => `| \`${k}\` | ${v} |`),
    "",
    "## Default configuration",
    "",
    "Company settings override these (Settings → HOS). Values mirror the `company_settings` column defaults.",
    "",
    "```json",
    JSON.stringify(DEFAULT_HOS_CONFIG, null, 2),
    "```",
    "",
  );
  return lines.join("\n");
}

if (require.main === module) {
  const doc = render();
  if (process.argv.includes("--check")) {
    let current = "";
    try {
      current = readFileSync(OUT, "utf8");
    } catch {
      /* missing file = stale */
    }
    if (current !== doc) {
      console.error("✖ docs/HOS_ASSUMPTIONS.md is stale. Run: npx tsx scripts/gen-hos-assumptions.ts");
      process.exitCode = 1;
    } else {
      console.log("✓ docs/HOS_ASSUMPTIONS.md is up to date");
    }
  } else {
    writeFileSync(OUT, doc);
    console.log(`✓ wrote ${OUT} (${ASSUMPTIONS.length} assumptions)`);
  }
}
