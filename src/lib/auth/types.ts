import type { AppRole } from "./roles";

/** The signed-in staff member, as exposed to server and client code. */
export type StaffSession = {
  userId: string;
  email: string;
  fullName: string;
  role: AppRole;
};
