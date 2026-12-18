import { redirect } from "next/navigation";

// Placeholder: the authenticated app shell lives under /dashboard.
export default function Home() {
  redirect("/dashboard");
}
