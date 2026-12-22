import { z } from "zod";

import { APP_ROLES } from "@/lib/auth/roles";

import { passwordSchema } from "./auth";
import { emailSchema, fullNameSchema, optionalPhoneSchema, uuidSchema, v } from "./common";

export const appRoleSchema = z.enum(APP_ROLES, { error: v("roleRequired") });

export const inviteUserSchema = z.object({
  email: emailSchema,
  fullName: fullNameSchema,
  role: appRoleSchema,
});
export type InviteUserInput = z.input<typeof inviteUserSchema>;

/** For environments without SMTP: admin sets a temporary password and shares it out of band. */
export const createUserWithPasswordSchema = inviteUserSchema.extend({
  temporaryPassword: passwordSchema,
});
export type CreateUserWithPasswordInput = z.input<typeof createUserWithPasswordSchema>;

export const changeRoleSchema = z.object({
  userId: uuidSchema,
  role: appRoleSchema,
});
export type ChangeRoleInput = z.input<typeof changeRoleSchema>;

export const setUserActiveSchema = z.object({
  userId: uuidSchema,
  active: z.boolean(),
});
export type SetUserActiveInput = z.input<typeof setUserActiveSchema>;

export const resendInviteSchema = z.object({
  userId: uuidSchema,
});

export const updateProfileSchema = z.object({
  fullName: fullNameSchema,
  phone: optionalPhoneSchema,
});
export type UpdateProfileInput = z.input<typeof updateProfileSchema>;
