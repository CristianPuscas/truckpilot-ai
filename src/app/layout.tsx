import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";

import { ZodCspConfig } from "@/components/shared/zod-csp-config";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import "./globals.css";

const fontSans = Inter({
  variable: "--font-sans",
  subsets: ["latin"],
  display: "swap",
});

const fontMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "TruckPilot AI",
    template: "%s · TruckPilot AI",
  },
  description:
    "Internal fleet, dispatch, Hours of Service and DOT compliance workspace.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      // Static default; <HtmlLang /> (src/i18n/client.tsx) sets the resolved locale.
      lang="en"
      suppressHydrationWarning
      className={cn(fontSans.variable, fontMono.variable, "h-full antialiased")}
    >
      <body className="min-h-full font-sans">
        <ZodCspConfig />
        <TooltipProvider delayDuration={200}>{children}</TooltipProvider>
        <Toaster theme="light" position="top-right" richColors closeButton />
      </body>
    </html>
  );
}
