import fs from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * Phase 7 security review — static guards (docs/SECURITY.md §"Authorization layers").
 *
 * 1. Every exported server action in src/server/actions/** authorizes through the DAL
 *    (authorizeAction / requireStaff / requireRole / requirePermission, directly or via a
 *    local helper that does) BEFORE it creates a Supabase client or touches data.
 * 2. Every route handler (src/app/**\/route.ts) does the same, except the documented
 *    public auth endpoints; cron endpoints must call handleCronRequest (CRON_SECRET).
 * 3. The service-role client / secret key is referenced only from the allowed places.
 *
 * Exceptions are explicit allow-lists with a reason; adding an action or route without a
 * DAL check fails this test.
 */

const ROOT = path.resolve(__dirname, "../../..");
const DAL_CALLS = new Set(["authorizeAction", "requireStaff", "requireRole", "requirePermission"]);
const DATA_ACCESS_CALLS = new Set(["createClient", "createAdminClient"]);
/** Cron routes: the scheduler is authenticated by handleCronRequest (CRON_SECRET), not the DAL. */
const CRON_GUARDS: ReadonlySet<string> = new Set(["handleCronRequest"]);

/** Exported actions that are intentionally reachable without an active staff session. */
const PUBLIC_ACTIONS: Record<string, string> = {
  "auth.ts#signIn": "the sign-in itself (throttled per email+IP, see login-throttle.ts)",
  "auth.ts#signInFormAction": "no-JS entry point of signIn",
  "auth.ts#requestPasswordReset": "public forgot-password form; always answers generically",
  "auth.ts#requestPasswordResetFormAction": "no-JS entry point of requestPasswordReset",
  "auth.ts#setPassword": "invite/recovery link session (verified with getClaims, may have no profile yet)",
  "auth.ts#setPasswordFormAction": "no-JS entry point of setPassword",
  "auth.ts#signOut": "always allowed; only acts on the caller's own session",
  "locale.ts#setLocale":
    "UI language: sets the caller's own cookie; when signed in, updates only the caller's own profiles.locale (RLS + guard_profile_update)",
  "locale.ts#setLocaleFormAction": "no-JS entry point of setLocale (sign-in pages' language picker)",
};

/** Route handlers that are intentionally public (path relative to src/app). */
const PUBLIC_ROUTES: Record<string, string> = {
  "(auth)/auth/confirm/route.ts": "email link verification (verifyOtp) — creates the session",
  "(auth)/auth/signout/route.ts": "clears the caller's own session cookies",
};

/** Files allowed to reference the service-role client or the secret key. */
const SERVICE_ROLE_ALLOWED = [
  /^src\/server\/services\//,
  /^src\/server\/actions\/users\.ts$/,
  /^src\/lib\/supabase\/admin\.ts$/,
  /^src\/server\/env\.ts$/,
];

function walk(dir: string, filter: (file: string) => boolean, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__" || entry.name === "node_modules") continue;
      walk(full, filter, out);
    } else if (filter(full)) {
      out.push(full);
    }
  }
  return out;
}

function parse(file: string): ts.SourceFile {
  return ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

type FnInfo = { name: string; exported: boolean; body: ts.Node | undefined };

/** Top-level functions (declarations and `const x = async (...) => {}`) of a module. */
function topLevelFunctions(sf: ts.SourceFile): FnInfo[] {
  const out: FnInfo[] = [];
  const isExported = (n: ts.Node) =>
    ts.canHaveModifiers(n) && (ts.getModifiers(n) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name) {
      out.push({ name: stmt.name.text, exported: isExported(stmt), body: stmt.body });
    } else if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        const init = decl.initializer;
        if (ts.isIdentifier(decl.name) && init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
          out.push({ name: decl.name.text, exported: isExported(stmt), body: init.body });
        }
      }
    }
  }
  return out;
}

function calleeName(call: ts.CallExpression): string | null {
  const e = call.expression;
  if (ts.isIdentifier(e)) return e.text;
  return null;
}

/**
 * Position of the first DAL check and the first data access in `body`, in source order.
 * A call to a local function counts as a DAL check when that function is guarded itself.
 */
function scan(body: ts.Node, guardedLocals: Set<string>, extraGuards: ReadonlySet<string> = new Set()) {
  let dal = Number.POSITIVE_INFINITY;
  let data = Number.POSITIVE_INFINITY;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const name = calleeName(node);
      const pos = node.getStart();
      if (name && (DAL_CALLS.has(name) || guardedLocals.has(name) || extraGuards.has(name))) dal = Math.min(dal, pos);
      if (name && DATA_ACCESS_CALLS.has(name)) data = Math.min(data, pos);
    }
    // `supabase.from(...)`, `.rpc(...)`, `.storage` on any client counts as data access.
    if (ts.isPropertyAccessExpression(node) && ["from", "rpc", "storage"].includes(node.name.text)) {
      const target = node.expression.getText();
      if (/supabase|admin|client|db/i.test(target)) data = Math.min(data, node.getStart());
    }
    ts.forEachChild(node, visit);
  };
  visit(body);
  return { dal, data };
}

/** Local helpers whose body starts with a DAL check (fixed point, so helpers may chain). */
function guardedHelpers(fns: FnInfo[], extraGuards: ReadonlySet<string> = new Set()): Set<string> {
  const guarded = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const fn of fns) {
      if (guarded.has(fn.name) || !fn.body) continue;
      const { dal, data } = scan(fn.body, guarded, extraGuards);
      if (Number.isFinite(dal) && dal < data) {
        guarded.add(fn.name);
        changed = true;
      }
    }
  }
  return guarded;
}

function unguardedExports(file: string, extraGuards: ReadonlySet<string> = new Set()): string[] {
  const sf = parse(file);
  const fns = topLevelFunctions(sf);
  const guarded = guardedHelpers(fns, extraGuards);
  return fns.filter((f) => f.exported && f.body && !guarded.has(f.name)).map((f) => f.name);
}

const rel = (file: string) => path.relative(ROOT, file).split(path.sep).join("/");

describe("server actions authorize through the DAL first", () => {
  const dir = path.join(ROOT, "src/server/actions");
  const files = walk(dir, (f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));

  it("finds the action modules", () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it("every exported action calls authorizeAction/require* before any data access", () => {
    const offenders: string[] = [];
    for (const file of files) {
      const source = fs.readFileSync(file, "utf8");
      if (!/^\s*["']use server["']/.test(source)) {
        offenders.push(`${rel(file)}: missing "use server"`);
        continue;
      }
      const base = path.relative(dir, file).split(path.sep).join("/");
      for (const name of unguardedExports(file)) {
        if (!PUBLIC_ACTIONS[`${base}#${name}`]) offenders.push(`${rel(file)}#${name}`);
      }
    }
    expect(offenders, "exported server actions without a DAL check (add one, or allow-list with a reason)").toEqual([]);
  });

  it("the public allow-list only names actions that exist", () => {
    for (const key of Object.keys(PUBLIC_ACTIONS)) {
      const [file, name] = key.split("#");
      const fns = topLevelFunctions(parse(path.join(dir, file!)));
      expect(fns.some((f) => f.exported && f.name === name), key).toBe(true);
    }
  });
});

describe("route handlers authorize through the DAL first", () => {
  const appDir = path.join(ROOT, "src/app");
  const routes = walk(appDir, (f) => /[\\/]route\.ts$/.test(f));

  it("every exported HTTP handler is guarded (DAL, or handleCronRequest for cron, or documented public)", () => {
    const offenders: string[] = [];
    for (const file of routes) {
      const key = path.relative(appDir, file).split(path.sep).join("/");
      if (PUBLIC_ROUTES[key]) continue;
      const isCron = key.startsWith("api/cron/");
      if (isCron) {
        // Cron endpoints authenticate the scheduler (Bearer CRON_SECRET) instead of a user
        // session: every handler must go through handleCronRequest from the jobs service.
        const src = fs.readFileSync(file, "utf8");
        if (!/import\s*\{[^}]*\bhandleCronRequest\b[^}]*\}\s*from\s*["']@\/server\/services\/jobs["']/.test(src)) {
          offenders.push(`${key}: does not import handleCronRequest from @/server/services/jobs`);
        }
      }
      const handlers = unguardedExports(file, isCron ? CRON_GUARDS : new Set<string>()).filter((n) =>
        /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(n),
      );
      for (const name of handlers) offenders.push(`${key}#${name}`);
    }
    expect(offenders).toEqual([]);
  });
});

describe("service-role client usage", () => {
  it("only allowed modules reference the admin client or the secret key", () => {
    const files = walk(path.join(ROOT, "src"), (f) => /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f));
    const offenders = files
      .map(rel)
      .filter((f) => !SERVICE_ROLE_ALLOWED.some((re) => re.test(f)))
      .filter((f) => {
        const src = fs.readFileSync(path.join(ROOT, f), "utf8");
        return /lib\/supabase\/admin["']|createAdminClient|SUPABASE_SECRET_KEY|SUPABASE_SERVICE_ROLE_KEY|supabaseSecretKey/.test(src);
      });
    expect(offenders).toEqual([]);
  });

  it("no client component imports server-only Supabase modules", () => {
    const files = walk(path.join(ROOT, "src"), (f) => /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f));
    const offenders = files.filter((f) => {
      const src = fs.readFileSync(f, "utf8");
      return /^\s*["']use client["']/.test(src) && /lib\/supabase\/(server|admin)["']|@\/server\/(env|services|queries)/.test(src);
    });
    expect(offenders.map(rel)).toEqual([]);
  });
});
