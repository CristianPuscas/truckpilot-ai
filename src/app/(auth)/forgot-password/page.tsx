import type { Metadata } from "next";

import { AuthHeading } from "../_components/auth-heading";
import { ForgotPasswordForm } from "./forgot-password-form";

export const metadata: Metadata = { title: "Reset password" };

export default function ForgotPasswordPage() {
  return (
    <>
      <AuthHeading
        title="Reset your password"
        description="Enter your work email and we'll send you a link to choose a new password."
      />
      <ForgotPasswordForm />
    </>
  );
}
