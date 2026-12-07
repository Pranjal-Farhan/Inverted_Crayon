import { PageLoader } from "@/components/ui/PageLoader";

/** What Next.js shows for any page in this route group while its Server Component data is still
 * fetching: the crayon Criss-Cross game (see CrayonLoader.tsx). It replaces the grey page-shaped
 * skeleton this file used to draw — one picture that suits every page, the shop's own way of saying
 * "one moment", and something to watch instead of a frozen screen. */
export default function StorefrontLoading() {
  return <PageLoader />;
}
