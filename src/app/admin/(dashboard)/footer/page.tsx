import { requireAdminPage } from "@/lib/admin-guard";
import { db } from "@/lib/db";
import { FooterCmsView } from "@/components/admin/FooterCmsView";
import { DEFAULT_FOOTER_SOCIAL, type FooterSocialData } from "@/lib/footer-defaults";
import { DEFAULT_FAQ_PAGE, type FaqPageData } from "@/lib/footer-defaults";
import { DEFAULT_CONTACT_PAGE, type ContactPageData } from "@/lib/footer-defaults";
import { DEFAULT_PRIVACY_PAGE, DEFAULT_TERMS_PAGE, type LegalPageData } from "@/lib/footer-defaults";
import { DEFAULT_PREORDER_GUIDELINES, type PreorderGuidelinesData } from "@/lib/footer-defaults";

export default async function AdminFooterPage() {
  await requireAdminPage("footer");
  const [socialBlock, faqBlock, contactBlock, privacyBlock, termsBlock, preorderBlock] = await Promise.all([
    db.contentBlock.findUnique({ where: { key: "footer_social" } }),
    db.contentBlock.findUnique({ where: { key: "faq_page" } }),
    db.contentBlock.findUnique({ where: { key: "contact_page" } }),
    db.contentBlock.findUnique({ where: { key: "privacy_page" } }),
    db.contentBlock.findUnique({ where: { key: "terms_page" } }),
    db.contentBlock.findUnique({ where: { key: "preorder_guidelines" } }),
  ]);

  const social: FooterSocialData = { ...DEFAULT_FOOTER_SOCIAL, ...(socialBlock?.data as Partial<FooterSocialData> | undefined) };
  const faq: FaqPageData = { ...DEFAULT_FAQ_PAGE, ...(faqBlock?.data as Partial<FaqPageData> | undefined) };
  const contact: ContactPageData = { ...DEFAULT_CONTACT_PAGE, ...(contactBlock?.data as Partial<ContactPageData> | undefined) };
  const privacy: LegalPageData = { ...DEFAULT_PRIVACY_PAGE, ...(privacyBlock?.data as Partial<LegalPageData> | undefined) };
  const terms: LegalPageData = { ...DEFAULT_TERMS_PAGE, ...(termsBlock?.data as Partial<LegalPageData> | undefined) };
  const preorder: PreorderGuidelinesData = { ...DEFAULT_PREORDER_GUIDELINES, ...(preorderBlock?.data as Partial<PreorderGuidelinesData> | undefined) };

  return (
    <FooterCmsView social={social} faq={faq} contact={contact} privacy={privacy} terms={terms} preorder={preorder} />
  );
}
