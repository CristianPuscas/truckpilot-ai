import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ASSISTANT_ERROR_CODES, describeAiState, NOT_CONFIGURED_TEXT } from "../ai-status";
import { AiStatusNotice } from "../ai-status-notice";
import { parseInline, parseMarkdown, safeHref } from "../markdown";
import { MarkdownView } from "../markdown-view";
import { applyAssistantEvent, createSseParser, errorCodeForHttpStatus, initialTurn, type AssistantEvent } from "../sse";
import { ToolChips } from "../tool-chips";
import { suggestedPrompts } from "../types";

const sse = (ev: object) => `data: ${JSON.stringify(ev)}\n\n`;

function run(events: AssistantEvent[]) {
  return events.reduce(applyAssistantEvent, initialTurn());
}

describe("SSE parser", () => {
  it("parses events split across arbitrary chunk boundaries", () => {
    const stream =
      ": keep-alive\n\n" +
      sse({ type: "conversation", id: "c1" }) +
      sse({ type: "tool", name: "get_driver_hos", label: "Checked HOS for DEMO-005", status: "start" }) +
      sse({ type: "tool", name: "get_driver_hos", label: "Checked HOS for DEMO-005", status: "done" }) +
      sse({ type: "text", delta: "Hello " }) +
      sse({ type: "text", delta: "world" }) +
      sse({ type: "done", messageId: "m1", stopReason: "end_turn" });
    const parser = createSseParser();
    const events: AssistantEvent[] = [];
    for (let i = 0; i < stream.length; i += 7) events.push(...parser.push(stream.slice(i, i + 7)));
    events.push(...parser.flush());
    expect(events.map((e) => e.type)).toEqual(["conversation", "tool", "tool", "text", "text", "done"]);
    const state = run(events);
    expect(state).toMatchObject({ conversationId: "c1", text: "Hello world", status: "done", messageId: "m1", error: null });
    expect(state.tools).toEqual([{ name: "get_driver_hos", label: "Checked HOS for DEMO-005", status: "done" }]);
  });

  it("ignores malformed or unknown events and handles CRLF", () => {
    const parser = createSseParser();
    const events = parser.push(`data: {not json}\r\n\r\ndata: {"type":"weird"}\n\n${sse({ type: "text", delta: "ok" })}`);
    expect(events).toEqual([{ type: "text", delta: "ok" }]);
  });

  it.each(ASSISTANT_ERROR_CODES)("error event %s ends the turn with that code", (code) => {
    const state = run([
      { type: "tool", name: "search_drivers", label: "Searched drivers", status: "start" },
      { type: "error", code, message: "server says no" },
    ]);
    expect(state.status).toBe("error");
    expect(state.error).toEqual({ code, message: "server says no" });
    expect(state.tools[0]!.status).toBe("error");
  });

  it("maps refusal / max_tokens stop reasons to REFUSAL / MAX_TOKENS", () => {
    expect(run([{ type: "done", messageId: "m", stopReason: "refusal" }]).error?.code).toBe("REFUSAL");
    expect(run([{ type: "done", messageId: "m", stopReason: "max_tokens" }]).error?.code).toBe("MAX_TOKENS");
    expect(run([{ type: "done", messageId: "m", stopReason: "end_turn" }]).status).toBe("done");
  });

  it("maps plain HTTP failures to codes", () => {
    expect(errorCodeForHttpStatus(503, "NOT_CONFIGURED")).toBe("NOT_CONFIGURED");
    expect(errorCodeForHttpStatus(403)).toBe("FORBIDDEN");
    expect(errorCodeForHttpStatus(429)).toBe("RATE_LIMITED");
    expect(errorCodeForHttpStatus(500, "nonsense")).toBe("UPSTREAM");
  });
});

describe("AI state notices", () => {
  it.each(ASSISTANT_ERROR_CODES)("renders a distinct notice for %s", (code) => {
    const html = renderToStaticMarkup(createElement(AiStatusNotice, { code, detail: "extra detail" }));
    const copy = describeAiState(code);
    expect(html).toContain(`data-testid="ai-state-${code}"`);
    expect(html).toContain(copy.title.replace(/'/g, "&#x27;"));
    expect(html).toContain("extra detail");
    expect(html).toMatch(copy.tone === "error" ? /role="alert"/ : /role="status"/);
  });

  it("NOT_CONFIGURED names the server variable; unknown codes fall back to UPSTREAM", () => {
    expect(NOT_CONFIGURED_TEXT).toContain("ANTHROPIC_API_KEY");
    expect(describeAiState("SOMETHING_NEW").code).toBe("UPSTREAM");
  });

  it("offers a retry only for retryable states", () => {
    const retry = () => {};
    expect(renderToStaticMarkup(createElement(AiStatusNotice, { code: "RATE_LIMITED", onRetry: retry }))).toContain("Try again");
    expect(renderToStaticMarkup(createElement(AiStatusNotice, { code: "NOT_CONFIGURED", onRetry: retry }))).not.toContain("Try again");
  });

  it("tool chips show label and status", () => {
    const html = renderToStaticMarkup(
      createElement(ToolChips, { tools: [{ name: "get_driver_hos", label: "Checked HOS for DEMO-005", status: "done" }] }),
    );
    expect(html).toContain("Checked HOS for DEMO-005");
    expect(html).toContain('data-status="done"');
  });
});

describe("safe markdown", () => {
  it("never renders raw HTML from the model", () => {
    const html = renderToStaticMarkup(
      createElement(MarkdownView, { text: 'Hi <script>alert(1)</script> <img src=x onerror="alert(1)"> **bold**' }),
    );
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("<strong");
  });

  it("drops unsafe link targets", () => {
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("data:text/html,x")).toBeNull();
    expect(safeHref("//evil.example")).toBeNull();
    expect(safeHref("/\\evil.example")).toBeNull();
    expect(safeHref("\\\\evil.example")).toBeNull();
    expect(safeHref("/drivers\\x")).toBeNull();
    expect(safeHref("https://example.com\\@evil.example")).toBeNull();
    expect(safeHref("/a\u0000b")).toBeNull();
    expect(safeHref("/drivers/abc")).toBe("/drivers/abc");
    expect(safeHref("https://example.com/a")).toBe("https://example.com/a");
    const html = renderToStaticMarkup(createElement(MarkdownView, { text: "[click](javascript:alert(1)) [ok](/loads)" }));
    expect(html).not.toContain("javascript:");
    expect(html).toContain('href="/loads"');
  });

  it("parses headings, lists, tables, code and inline marks", () => {
    const blocks = parseMarkdown(
      "## HOS for DEMO-005\n\n- Drive: **4h 12m**\n- Window: *6h*\n\n| Clock | Left |\n|---|--:|\n| 11h | 4:12 |\n\n```\nraw <b>\n```",
    );
    expect(blocks.map((b) => b.type)).toEqual(["heading", "list", "table", "code"]);
    const table = blocks[2]!;
    expect(table.type === "table" && table.align).toEqual([null, "right"]);
    expect(parseInline("snake_case_name stays")).toEqual([{ type: "text", value: "snake_case_name stays" }]);
    expect(parseInline("`a*b*`")).toEqual([{ type: "code", value: "a*b*" }]);
  });

  it("tolerates a still-streaming code fence", () => {
    expect(parseMarkdown("```\npartial").at(-1)).toEqual({ type: "code", lang: null, value: "partial" });
  });
});

describe("suggested prompts (SPEC §12)", () => {
  it("covers driver questions when a driver is picked, fleet questions otherwise", () => {
    const withDriver = suggestedPrompts({ label: "Demo Driver Alpha", code: "DEMO-001" });
    expect(withDriver.some((p) => p.label.includes("DEMO-001"))).toBe(true);
    expect(withDriver.map((p) => p.id)).toEqual(
      expect.arrayContaining(["why-cant-drive", "explain-hos", "cycle-recap", "summarize-7d", "missing-info", "documents"]),
    );
    expect(suggestedPrompts(null).every((p) => !p.needsDriver)).toBe(true);
  });
});
