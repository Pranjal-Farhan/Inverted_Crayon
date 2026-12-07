import { PageLoader } from "@/components/ui/PageLoader";

/** What the admin shows (inside the persistent sidebar/topbar — the layout itself never unmounts)
 * while a dashboard page's own data is still fetching: the same crayon Criss-Cross game as the shop. */
export default function AdminLoading() {
  return <PageLoader />;
}
