/**
 * Regenerates the load-status fixture block in supabase/tests/13_phase4_loads.test.sql
 * from src/domain/loads/status.ts (the single source of truth). The pgTAP test then
 * checks that app.load_status_transition_allowed and the transition trigger agree
 * with it; src/domain/loads/status.test.ts fails while the file is stale.
 *
 *   npm run db:gen-load-status
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { renderStatusFixtureSql, STATUS_FIXTURE_BEGIN, STATUS_FIXTURE_END } from "../src/domain/loads/status";

const file = resolve(__dirname, "../supabase/tests/13_phase4_loads.test.sql");
const sql = readFileSync(file, "utf8");
const start = sql.indexOf(STATUS_FIXTURE_BEGIN);
const end = sql.indexOf(STATUS_FIXTURE_END);
if (start < 0 || end < start) {
  throw new Error(`Fixture markers not found in ${file}`);
}
const next = sql.slice(0, start) + renderStatusFixtureSql() + sql.slice(end + STATUS_FIXTURE_END.length);
if (next === sql) {
  console.log("Load status fixture already up to date.");
} else {
  writeFileSync(file, next);
  console.log(`Updated the load status fixture in ${file}`);
}
