import { z } from "zod";

import { emailSchema, v } from "./common";

/** Minimum password length (matches Supabase auth config, plan §3.7). */
export const PASSWORD_MIN_LENGTH = 12;
/** bcrypt only uses the first 72 bytes. */
export const PASSWORD_MAX_LENGTH = 72;

export const passwordSchema = z
  .string({ error: v("passwordRequired") })
  .min(PASSWORD_MIN_LENGTH, v("passwordMin", { min: PASSWORD_MIN_LENGTH }))
  .max(PASSWORD_MAX_LENGTH, v("passwordMax", { max: PASSWORD_MAX_LENGTH }))
  .refine((value) => value.trim().length === value.length, v("passwordSpaces"))
  .refine((value) => /[A-Za-z]/.test(value) && /[^A-Za-z]/.test(value), v("passwordMix"));

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string({ error: v("passwordRequired") }).min(1, v("passwordRequired")).max(PASSWORD_MAX_LENGTH),
  next: z.string().max(2048).optional(),
});
export type LoginInput = z.input<typeof loginSchema>;

export const forgotPasswordSchema = z.object({
  email: emailSchema,
});
export type ForgotPasswordInput = z.input<typeof forgotPasswordSchema>;

export const setPasswordSchema = z
  .object({
    password: passwordSchema,
    confirmPassword: z.string().min(1, v("confirmPassword")),
  })
  .refine((value) => value.password === value.confirmPassword, {
    path: ["confirmPassword"],
    error: v("passwordMismatch"),
  });
export type SetPasswordInput = z.input<typeof setPasswordSchema>;

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, v("currentPasswordRequired")).max(PASSWORD_MAX_LENGTH),
    password: passwordSchema,
    confirmPassword: z.string().min(1, v("confirmNewPassword")),
  })
  .refine((value) => value.password === value.confirmPassword, {
    path: ["confirmPassword"],
    error: v("passwordMismatch"),
  })
  .refine((value) => value.password !== value.currentPassword, {
    path: ["password"],
    error: v("passwordSameAsCurrent"),
  });
export type ChangePasswordInput = z.input<typeof changePasswordSchema>;

/** `type` values accepted by /auth/confirm (email OTP links). */
export const emailOtpTypeSchema = z.enum(["invite", "recovery", "email", "signup", "email_change", "magiclink"]);
