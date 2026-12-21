import { redirect } from "next/navigation";

/** Breadcrumb target for /trucks/trailers/[id]: the Trailers tab of the fleet list. */
export default function TrailersIndexPage() {
  redirect("/trucks?tab=trailers");
}
