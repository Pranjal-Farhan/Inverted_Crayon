import { requireAdminPage } from "@/lib/admin-guard";
import { db } from "@/lib/db";
import { ContentCmsView } from "@/components/admin/ContentCmsView";
import { DEFAULT_HERO, normalizeHeroSlideshow, type HeroData } from "@/lib/hero-defaults";
import { parseFeaturedDrop } from "@/lib/featured-drop-defaults";
import { DEFAULT_GENDER_HERO, type GenderHeroData } from "@/lib/gender-hero-defaults";
import { DEFAULT_GENDER_CARDS, type GenderCardsData } from "@/lib/gender-cards-defaults";
import { DEFAULT_MARQUEE, type MarqueeData } from "@/lib/marquee-defaults";
import { getTemplateConfigs } from "@/lib/messages";
import { CMS_EMAIL_KEYS } from "@/lib/message-templates";
import { getReceiptSettings } from "@/lib/receipt-config";
import { getStoreInfo } from "@/lib/store-settings";

export default async function AdminContentPage() {
  await requireAdminPage("content");
  const [heroBlock, featuredBlock, menHeroBlock, womenHeroBlock, genderCardsBlock, marqueeBlock, products, templateConfigs, receipt, store] =
    await Promise.all([
      db.contentBlock.findUnique({ where: { key: "home_hero" } }),
      db.contentBlock.findUnique({ where: { key: "home_featured_drop" } }),
      db.contentBlock.findUnique({ where: { key: "men_hero" } }),
      db.contentBlock.findUnique({ where: { key: "women_hero" } }),
      db.contentBlock.findUnique({ where: { key: "home_gender_cards" } }),
      db.contentBlock.findUnique({ where: { key: "home_marquee" } }),
      db.product.findMany({ where: { status: "ACTIVE" }, select: { id: true, title: true }, orderBy: { title: "asc" } }),
      getTemplateConfigs(),
      getReceiptSettings(),
      getStoreInfo(),
    ]);
  // Only the order emails and the preorder emails are edited from here; the rest of the messages stay on the Templates page.
  const orderEmails = Object.fromEntries(CMS_EMAIL_KEYS.map((k) => [k, templateConfigs[k]]));

  const heroStored = { ...DEFAULT_HERO, ...(heroBlock?.data as Partial<HeroData> | undefined) };
  const hero: HeroData = { ...heroStored, ...normalizeHeroSlideshow(heroStored) };
  const featuredDrop = parseFeaturedDrop(featuredBlock?.data);
  const menHero: GenderHeroData = { ...DEFAULT_GENDER_HERO, ...(menHeroBlock?.data as Partial<GenderHeroData> | undefined) };
  const womenHero: GenderHeroData = { ...DEFAULT_GENDER_HERO, ...(womenHeroBlock?.data as Partial<GenderHeroData> | undefined) };
  const genderCards: GenderCardsData = {
    ...DEFAULT_GENDER_CARDS,
    ...(genderCardsBlock?.data as Partial<GenderCardsData> | undefined),
  };
  const marquee: MarqueeData = { ...DEFAULT_MARQUEE, ...(marqueeBlock?.data as Partial<MarqueeData> | undefined) };

  return (
    <ContentCmsView
      hero={hero}
      featuredProductId={featuredDrop.productId}
      featuredEnabled={featuredDrop.enabled}
      products={products}
      menHero={menHero}
      womenHero={womenHero}
      genderCards={genderCards}
      marquee={marquee}
      orderEmails={orderEmails}
      receipt={receipt}
      store={store}
    />
  );
}
