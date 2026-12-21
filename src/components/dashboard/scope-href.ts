/**
 * Dashboard drill-down links always carry the dashboard's scope: the Drivers
 * list defaults to "My drivers" for dispatchers, so a link from an "all"
 * widget must say `scope=all` to show the same set it counted.
 */
export function withScope(href: string, scope: "all" | "mine"): string {
  return `${href}${href.includes("?") ? "&" : "?"}scope=${scope}`;
}
