"use client";

import { Check, Circle } from "lucide-react";

import { useT } from "@/i18n/client";
import { PASSWORD_MIN_LENGTH } from "@/lib/validation/auth";
import { cn } from "@/lib/utils";

/** Live checklist under a new-password field. Mirrors passwordSchema. */
export function PasswordRequirements({ value, className }: { value: string; className?: string }) {
  const t = useT("auth");
  const rules = [
    { label: t("password.minLength", { min: PASSWORD_MIN_LENGTH }), met: value.length >= PASSWORD_MIN_LENGTH },
    { label: t("password.mix"), met: /[A-Za-z]/.test(value) && /[^A-Za-z]/.test(value) },
    { label: t("password.noSpaces"), met: value.length > 0 && value.trim().length === value.length },
  ];
  return (
    <ul className={cn("grid gap-1 text-xs", className)} aria-label={t("password.requirements")}>
      {rules.map((rule) => (
        <li
          key={rule.label}
          className={cn(
            "flex items-center gap-1.5 transition-colors",
            rule.met ? "text-success" : "text-muted-foreground",
          )}
        >
          {rule.met ? <Check className="size-3.5" aria-hidden /> : <Circle className="size-3" aria-hidden />}
          <span>{rule.label}</span>
          <span className="sr-only">{rule.met ? t("password.met") : t("password.notMet")}</span>
        </li>
      ))}
    </ul>
  );
}
