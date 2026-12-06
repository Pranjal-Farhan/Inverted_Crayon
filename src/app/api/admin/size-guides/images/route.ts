import { NextResponse } from "next/server";
import { getAdminForArea } from "@/lib/admin-guard";
import { addSizeGuideImage } from "@/lib/size-guide-images";

// One picture per request, like the product-photo route: a plain endpoint rather than a Server
// Action so uploads don't queue behind each other or re-render the page.
export const maxDuration = 60;
export const dynamic = "force-dynamic";

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin) {
    let sameHost = false;
    try {
      sameHost = new URL(origin).host === new URL(request.url).host;
    } catch {}
    if (!sameHost) return json({ ok: false, error: "Cross-site upload refused." }, 403);
  }

  // Size guides can be edited from the Size guides page and from a product's own editor.
  const admin = (await getAdminForArea("size-guides")) ?? (await getAdminForArea("products"));
  if (!admin) return json({ ok: false, error: "You're signed out or not allowed to edit size guides — reload and sign in again." }, 401);

  let file: FormDataEntryValue | null = null;
  try {
    file = (await request.formData()).get("file");
  } catch {
    return json({ ok: false, error: "The upload arrived incomplete — try again." }, 400);
  }
  if (!(file instanceof File) || file.size === 0) return json({ ok: false, error: "No picture received." }, 400);

  const result = await addSizeGuideImage(file);
  if (!result.ok) return json({ ok: false, error: result.error }, result.status);
  return json({ ok: true, url: result.url });
}
