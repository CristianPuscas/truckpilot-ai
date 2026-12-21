"use client";

import { createContext, use, type ReactNode } from "react";

import { can, type Permission } from "./permissions";
import type { StaffSession } from "./types";

export type { StaffSession } from "./types";

/**
 * Client access to the current staff member (UI hiding only, never security).
 *
 * Server layout: create the promise WITHOUT awaiting it and pass it down:
 *   <StaffProvider staffPromise={getCurrentStaff()}>…</StaffProvider>
 * Consumers call useStaff() and must sit behind a <Suspense> boundary,
 * because use() suspends until the promise resolves.
 */
const StaffContext = createContext<Promise<StaffSession | null> | null>(null);

export function StaffProvider({
  staffPromise,
  children,
}: {
  staffPromise: Promise<StaffSession | null>;
  children: ReactNode;
}) {
  return <StaffContext value={staffPromise}>{children}</StaffContext>;
}

/** The current staff member, or null if the session could not be resolved. */
export function useStaff(): StaffSession | null {
  const promise = use(StaffContext);
  if (!promise) throw new Error("useStaff must be used within a <StaffProvider>");
  return use(promise);
}

/** Convenience: permission check for UI hiding. */
export function useCan(p: Permission): boolean {
  const staff = useStaff();
  return can(staff?.role, p);
}
