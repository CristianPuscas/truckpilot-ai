import { Fragment, type ReactNode } from "react";

import { cn } from "@/lib/utils";

import { parseMarkdown, type Block, type Inline } from "./markdown";

function renderInline(nodes: Inline[], keyPrefix = ""): ReactNode[] {
  return nodes.map((n, i) => {
    const key = `${keyPrefix}${i}`;
    switch (n.type) {
      case "text":
        return <Fragment key={key}>{n.value}</Fragment>;
      case "br":
        return <br key={key} />;
      case "code":
        return (
          <code key={key} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">
            {n.value}
          </code>
        );
      case "strong":
        return (
          <strong key={key} className="font-semibold">
            {renderInline(n.children, `${key}-`)}
          </strong>
        );
      case "em":
        return <em key={key}>{renderInline(n.children, `${key}-`)}</em>;
      case "link": {
        const external = !n.href.startsWith("/");
        return (
          <a
            key={key}
            href={n.href}
            className="text-primary underline underline-offset-2"
            {...(external ? { target: "_blank", rel: "noopener noreferrer nofollow" } : {})}
          >
            {renderInline(n.children, `${key}-`)}
          </a>
        );
      }
    }
  });
}

function renderBlock(b: Block, i: number): ReactNode {
  switch (b.type) {
    case "heading": {
      const cls = b.level <= 2 ? "text-base font-semibold" : "text-sm font-semibold";
      const content = renderInline(b.children);
      if (b.level === 1) return <h3 key={i} className={cls}>{content}</h3>;
      if (b.level === 2) return <h4 key={i} className={cls}>{content}</h4>;
      return <h5 key={i} className={cls}>{content}</h5>;
    }
    case "paragraph":
      return <p key={i}>{renderInline(b.children)}</p>;
    case "quote":
      return (
        <blockquote key={i} className="border-l-2 pl-3 text-muted-foreground">
          {renderInline(b.children)}
        </blockquote>
      );
    case "code":
      return (
        <pre key={i} className="overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs">
          <code>{b.value}</code>
        </pre>
      );
    case "hr":
      return <hr key={i} className="border-border" />;
    case "list": {
      const items = b.items.map((it, j) => <li key={j}>{renderInline(it)}</li>);
      return b.ordered ? (
        <ol key={i} start={b.start} className="list-decimal space-y-1 pl-5">
          {items}
        </ol>
      ) : (
        <ul key={i} className="list-disc space-y-1 pl-5">
          {items}
        </ul>
      );
    }
    case "table":
      return (
        <div key={i} className="overflow-x-auto rounded-md border">
          <table className="w-full text-left text-xs">
            <thead className="bg-muted/60">
              <tr>
                {b.header.map((h, c) => (
                  <th key={c} scope="col" className="px-2 py-1.5 font-medium" style={b.align[c] ? { textAlign: b.align[c]! } : undefined}>
                    {renderInline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((row, r) => (
                <tr key={r} className="border-t">
                  {row.map((cell, c) => (
                    <td key={c} className="px-2 py-1.5 tabular-nums" style={b.align[c] ? { textAlign: b.align[c]! } : undefined}>
                      {renderInline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

/** Renders assistant Markdown safely (React elements only; never raw HTML). */
export function MarkdownView({ text, className }: { text: string; className?: string }) {
  const blocks = parseMarkdown(text);
  return (
    <div className={cn("space-y-2 text-sm leading-relaxed break-words", className)} data-slot="markdown">
      {blocks.map(renderBlock)}
    </div>
  );
}
