"use client";

import { Check, Circle } from "lucide-react";

import { PASSWORD_MIN_LENGTH } from "@/lib/validation/auth";
import { cn } from "@/lib/utils";

/** Live checklist under a new-password field. Mirrors passwordSchema. */
export function PasswordRequirements({ value, className }: { value: string; className?: string }) {
  const rules = [
    { label: `At least ${PASSWORD_MIN_LENGTH} characters`, met: value.length >= PASSWORD_MIN_LENGTH },
    { label: "Letters plus numbers or symbols", met: /[A-Za-z]/.test(value) && /[^A-Za-z]/.test(value) },
    { label: "No leading or trailing spaces", met: value.length > 0 && value.trim().length === value.length },
  ];
  return (
    <ul className={cn("grid gap-1 text-xs", className)} aria-label="Password requirements">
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
          <span className="sr-only">{rule.met ? "(met)" : "(not met)"}</span>
        </li>
      ))}
    </ul>
  );
}
