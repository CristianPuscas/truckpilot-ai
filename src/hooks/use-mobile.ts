import * as React from "react"

// TruckPilot: sidebar becomes a sheet below 900 px (tablet portrait, e.g. 768/820),
// an icon rail at 900–1279 px and expanded from 1280 px (see sidebar-shell.tsx).
const MOBILE_BREAKPOINT = 900
const QUERY = `(max-width: ${MOBILE_BREAKPOINT - 1}px)`

function subscribe(onChange: () => void) {
  const mql = window.matchMedia(QUERY)
  mql.addEventListener("change", onChange)
  return () => mql.removeEventListener("change", onChange)
}

function getSnapshot() {
  return window.matchMedia(QUERY).matches
}

function getServerSnapshot() {
  return false
}

export function useIsMobile() {
  return React.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}
