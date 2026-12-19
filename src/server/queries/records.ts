import "server-only";

import { cache } from "react";

import { requireStaff } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation/common";

/**
 * Minimal record lookups for the Phase 1 detail placeholders
 * (/drivers/[id], /hos/[id], /loads/[id]) that notifications and the
 * dashboard activity feed link to. Reads use the user's JWT → RLS applies.
 * `null` = invalid id or no visible record (the page calls notFound()).
 */

export type DriverSummary = {
  id: string;
  driverCode: string;
  fullName: string;
  employmentStatus: string;
};

export type LoadSummary = {
  id: string;
  loadNumber: string;
  status: string;
  pickupCity: string;
  pickupState: string;
  deliveryCity: string;
  deliveryState: string;
};

export const getDriverSummary = cache(async (id: string): Promise<DriverSummary | null> => {
  await requireStaff();
  if (!uuidSchema.safeParse(id).success) return null;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("drivers")
    .select("id, driver_code, full_name, employment_status")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`drivers lookup: ${error.message}`);
  if (!data) return null;
  return {
    id: data.id,
    driverCode: data.driver_code,
    fullName: data.full_name,
    employmentStatus: data.employment_status,
  };
});

export const getLoadSummary = cache(async (id: string): Promise<LoadSummary | null> => {
  await requireStaff();
  if (!uuidSchema.safeParse(id).success) return null;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("loads")
    .select("id, load_number, status, pickup_city, pickup_state, delivery_city, delivery_state")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`loads lookup: ${error.message}`);
  if (!data) return null;
  return {
    id: data.id,
    loadNumber: data.load_number,
    status: data.status,
    pickupCity: data.pickup_city,
    pickupState: data.pickup_state,
    deliveryCity: data.delivery_city,
    deliveryState: data.delivery_state,
  };
});
