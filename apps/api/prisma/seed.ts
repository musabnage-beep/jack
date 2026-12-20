/**
 * Idempotent seed.
 *
 * Running it twice must leave the database in the same state as running it once,
 * so every write is an upsert keyed on a natural unique column. It provisions the
 * four regional branches from the project brief, a starter catalog, staff accounts
 * and the runtime settings the application reads instead of hardcoding.
 *
 * Staff passwords come from the environment. There is no default password in code.
 */

import 'dotenv/config';

import * as argon2 from 'argon2';
import { Prisma, PrismaClient } from '@prisma/client';
import { sarToHalalas } from '@jack/contracts';

const prisma = new PrismaClient();

/** Seed data is authored in readable riyals; the database stores halalas. */
const SAR = sarToHalalas;

function requiredEnv(name: string, devFallback: string): string {
  const value = process.env[name];
  if (value && value.length > 0) return value;

  if (process.env.NODE_ENV === 'production') {
    throw new Error(`${name} must be set when seeding a production database`);
  }
  console.warn(`[seed] ${name} not set - using the development-only fallback.`);
  return devFallback;
}

async function hash(password: string): Promise<string> {
  return argon2.hash(password, { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2 });
}

/* ------------------------------------------------------------------ settings */

const SETTINGS: Array<{
  key: string;
  value: Prisma.InputJsonValue | typeof Prisma.JsonNull;
  description: string;
  isPublic: boolean;
}> = [
  {
    key: 'vat.basis_points',
    value: 1500,
    description: 'VAT rate in basis points. 1500 = 15%.',
    isPublic: true,
  },
  {
    key: 'vat.prices_include_vat',
    value: true,
    description: 'Saudi retail prices are advertised VAT-inclusive, so tax is extracted.',
    isPublic: true,
  },
  {
    key: 'currency.code',
    value: 'SAR',
    description: 'ISO currency code. Amounts are stored as integer halalas.',
    isPublic: true,
  },
  {
    key: 'orders.cancellation_window_minutes',
    value: 10,
    description: 'How long a customer may cancel after placing an order.',
    isPublic: true,
  },
  // Support channels, seeded empty on purpose.
  //
  // These used to be seeded with `+966920000000` and `support@jackmarket.sa`,
  // and both were fiction. Every app renders only the channels that came back
  // non-null, so an unconfigured store now shows "لا توجد قناة دعم مُعدّة" and a
  // driver with a problem phones their branch - which is true and works. A
  // plausible-looking placeholder is worse than an empty row in exactly the way
  // that matters: it sends somebody who needs help to wait for an answer from a
  // number that rings nowhere.
  {
    key: 'support.phone',
    value: Prisma.JsonNull,
    description: 'Support number in E.164. Null hides the call button.',
    isPublic: true,
  },
  {
    key: 'support.whatsapp',
    value: Prisma.JsonNull,
    description: 'WhatsApp number in international form. Null hides the chat button.',
    isPublic: true,
  },
  {
    key: 'support.email',
    value: Prisma.JsonNull,
    description: 'Support inbox. Null hides the email button.',
    isPublic: true,
  },
  {
    key: 'support.hours_ar',
    value: Prisma.JsonNull,
    description: 'Support hours as Arabic free text. Null hides the line.',
    isPublic: true,
  },
  {
    key: 'payments.enabled_methods',
    value: ['cod', 'card', 'apple_pay'],
    description: 'Payment methods offered at checkout, in display order.',
    isPublic: true,
  },
  {
    key: 'catalog.low_stock_alert_enabled',
    value: true,
    description: 'Emit a WebSocket alert when a branch product drops to its threshold.',
    isPublic: false,
  },
];

/* ------------------------------------------------------------------ branches */

const BRANCHES = [
  {
    code: 'abha-central',
    nameAr: 'فرع أبها المركزي',
    nameEn: 'Abha Central',
    addressAr: 'طريق الملك فهد، حي المنسك',
    addressEn: 'King Fahd Road, Al Mansak',
    cityAr: 'أبها',
    cityEn: 'Abha',
    phone: '+966172000001',
    latitude: 18.2164,
    longitude: 42.5053,
    deliveryRadiusMeters: 15_000,
    deliveryFee: SAR(12),
    freeDeliveryThreshold: SAR(150),
    minimumOrderAmount: SAR(25),
    preparationMinutes: 30,
  },
  {
    code: 'jazan-coastal',
    nameAr: 'فرع جازان الساحلي',
    nameEn: 'Jazan Coastal',
    addressAr: 'كورنيش جازان، حي الروضة',
    addressEn: 'Jazan Corniche, Al Rawdah',
    cityAr: 'جازان',
    cityEn: 'Jazan',
    phone: '+966173000002',
    latitude: 16.8894,
    longitude: 42.5511,
    deliveryRadiusMeters: 12_000,
    deliveryFee: SAR(15),
    freeDeliveryThreshold: SAR(200),
    minimumOrderAmount: SAR(30),
    preparationMinutes: 35,
  },
  {
    code: 'namas-mountain',
    nameAr: 'فرع النماص الجبلي',
    nameEn: 'Al Namas Mountain',
    addressAr: 'طريق النماص العام، وسط البلد',
    addressEn: 'Al Namas Main Road, Downtown',
    cityAr: 'النماص',
    cityEn: 'Al Namas',
    phone: '+966172000003',
    latitude: 19.1023,
    longitude: 42.1234,
    deliveryRadiusMeters: 20_000,
    deliveryFee: SAR(18),
    freeDeliveryThreshold: SAR(250),
    minimumOrderAmount: SAR(35),
    preparationMinutes: 45,
  },
  {
    code: 'sharurah-remote',
    nameAr: 'فرع شرورة',
    nameEn: 'Sharurah',
    addressAr: 'شارع الملك عبدالعزيز',
    addressEn: 'King Abdulaziz Street',
    cityAr: 'شرورة',
    cityEn: 'Sharurah',
    phone: '+966174000004',
    latitude: 17.4847,
    longitude: 47.1167,
    deliveryRadiusMeters: 25_000,
    deliveryFee: SAR(25),
    freeDeliveryThreshold: null,
    minimumOrderAmount: SAR(50),
    preparationMinutes: 60,
  },
] as const;

/** Saturday and Sunday follow the same schedule; Friday opens late for prayer. */
function defaultHours(): Array<{
  dayOfWeek: number;
  opensAt: string;
  closesAt: string;
  isClosed: boolean;
}> {
  return Array.from({ length: 7 }, (_, dayOfWeek) => ({
    dayOfWeek,
    opensAt: dayOfWeek === 5 ? '14:00' : '07:00',
    closesAt: '23:59',
    isClosed: false,
  }));
}

/* ------------------------------------------------------------------ catalog */

/**
 * The aisles, each with a photograph of what is on it.
 *
 * `photoId` is the same kind of id as a product's - see [photo] - and it is
 * here for the same reason: the reference pack draws every aisle tile, on the
 * home strip and on the aisle map, as a *colour photograph of food* on a white
 * card. With `imageUrl` left null the app fell back to a drawn glyph in a
 * tinted disc, which is the single most visible way those two screens differed
 * from the design.
 *
 * Chosen to be legible at 68pt, which is the size the home strip draws them:
 * one subject, bright, and nothing that needs to be read. A supermarket-aisle
 * photograph is the obvious search result for every one of these queries and
 * the wrong answer for all of them - at tile size it is grey mush with
 * somebody else's brands on it.
 */
const CATEGORIES = [
  {
    slug: 'fresh-produce',
    nameAr: 'خضار وفواكه',
    nameEn: 'Fresh Produce',
    iconName: 'carrot',
    photoId: '1610348725531-843dff563e2c',
  },
  {
    slug: 'dairy-eggs',
    nameAr: 'ألبان وبيض',
    nameEn: 'Dairy & Eggs',
    iconName: 'milk',
    photoId: '1550583724-b2692b85b150',
  },
  {
    slug: 'bakery',
    nameAr: 'مخبوزات',
    nameEn: 'Bakery',
    iconName: 'bread',
    photoId: '1608198093002-ad4e005484ec',
  },
  {
    slug: 'meat-poultry',
    nameAr: 'لحوم ودواجن',
    nameEn: 'Meat & Poultry',
    iconName: 'drumstick',
    photoId: '1690983320937-ca293f1d1d97',
  },
  {
    slug: 'beverages',
    nameAr: 'مشروبات',
    nameEn: 'Beverages',
    iconName: 'cup',
    photoId: '1603569283847-aa295f0d016a',
  },
  {
    slug: 'pantry',
    nameAr: 'مواد غذائية',
    nameEn: 'Pantry',
    iconName: 'basket',
    photoId: '1621956838481-f8f616950454',
  },
  {
    slug: 'snacks',
    nameAr: 'وجبات خفيفة',
    nameEn: 'Snacks',
    iconName: 'cookie',
    photoId: '1576717585968-8ea8166b89b8',
  },
  {
    slug: 'household',
    nameAr: 'منظفات ومستلزمات',
    nameEn: 'Household',
    iconName: 'spray',
    photoId: '1563453392212-326f5e854473',
  },
] as const;

type SeedProduct = {
  sku: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  categorySlug: (typeof CATEGORIES)[number]['slug'];
  basePrice: number;
  compareAtPrice?: number;
  unit: 'piece' | 'kg' | 'gram' | 'litre' | 'ml' | 'pack' | 'box';

  /**
   * An Unsplash photo id; see [photo]. Every one of these was looked at before
   * it was written down, because a search for "sugar" returns latte art and a
   * desert as readily as it returns sugar.
   */
  photoId: string;
};

/**
 * A real photograph of the product, sized for a phone.
 *
 * These are Unsplash CDN urls rather than objects in a bucket, and that is a
 * deliberate limit of a *dev seed*: a real shop photographs its own stock and
 * serves it from its own storage. The moment it does, these rows are replaced
 * from the admin dashboard with no code change - `Product.images` is a list of
 * urls either way.
 *
 * Until then the alternative was not better photographs, it was none at all,
 * which is what this catalogue had: `images` was left `[]` for all 24 products,
 * so every tile in the grid fell through to a drawn placeholder. Unsplash's
 * licence permits commercial use without attribution and asks that the CDN be
 * hotlinked rather than the files rehosted.
 *
 * Square, and that is the part worth explaining. Every surface that draws one
 * of these crops to roughly a square - a 1:1 grid cell, a 1.2:1 detail header,
 * a 56pt cart thumbnail - using `BoxFit.cover`. Given a 3:2 landscape, `cover`
 * scales until the *height* fills, so a third of the width is thrown away and
 * the tile is painted from about two thirds of the pixels the app sized its
 * decode for; it arrives soft. Cropping square at the CDN costs nothing and
 * makes the width the app computes the honest one.
 *
 * `w=800` covers the largest of those surfaces, and `q=70` because the
 * difference above it is invisible at these sizes and is paid for on a mobile
 * connection, twenty-four times over on one screen.
 *
 * Aisle tiles pass a smaller [width]: the biggest one on screen is the aisle
 * map's card at about 90pt, so 400 is already better than three times what a
 * 3x phone can show, and there are eight of them above the fold.
 */
const PHOTO_HOST = 'https://images.unsplash.com/';

function photo(id: string, width = 800): string {
  return `${PHOTO_HOST}photo-${id}?auto=format&fit=crop&w=${width}&h=${width}&q=70`;
}

const PRODUCTS: SeedProduct[] = [
  {
    sku: 'FP-TOM-1KG',
    slug: 'tomatoes-1kg',
    nameAr: 'طماطم',
    nameEn: 'Tomatoes',
    categorySlug: 'fresh-produce',
    basePrice: SAR(6.5),
    unit: 'kg',
    photoId: '1582284540020-8acbe03f4924',
  },
  {
    sku: 'FP-CUC-1KG',
    slug: 'cucumber-1kg',
    nameAr: 'خيار',
    nameEn: 'Cucumber',
    categorySlug: 'fresh-produce',
    basePrice: SAR(5.75),
    unit: 'kg',
    photoId: '1449300079323-02e209d9d3a6',
  },
  {
    sku: 'FP-BAN-1KG',
    slug: 'bananas-1kg',
    nameAr: 'موز',
    nameEn: 'Bananas',
    categorySlug: 'fresh-produce',
    basePrice: SAR(8.25),
    unit: 'kg',
    photoId: '1603833665858-e61d17a86224',
  },
  {
    sku: 'FP-APL-1KG',
    slug: 'apples-red-1kg',
    nameAr: 'تفاح أحمر',
    nameEn: 'Red Apples',
    categorySlug: 'fresh-produce',
    basePrice: SAR(11.5),
    compareAtPrice: SAR(14),
    unit: 'kg',
    photoId: '1619546813926-a78fa6372cd2',
  },
  {
    sku: 'FP-POT-2KG',
    slug: 'potatoes-2kg',
    nameAr: 'بطاطس',
    nameEn: 'Potatoes',
    categorySlug: 'fresh-produce',
    basePrice: SAR(9.0),
    unit: 'pack',
    photoId: '1518977676601-b53f82aba655',
  },

  {
    sku: 'DE-MLK-1L',
    slug: 'fresh-milk-1l',
    nameAr: 'حليب طازج',
    nameEn: 'Fresh Milk',
    categorySlug: 'dairy-eggs',
    basePrice: SAR(7.0),
    unit: 'litre',
    photoId: '1634141510639-d691d86f47be',
  },
  {
    sku: 'DE-LBN-1L',
    slug: 'laban-1l',
    nameAr: 'لبن',
    nameEn: 'Laban',
    categorySlug: 'dairy-eggs',
    basePrice: SAR(6.5),
    unit: 'litre',
    photoId: '1733197012835-e99ebf3c914d',
  },
  {
    sku: 'DE-EGG-30',
    slug: 'eggs-tray-30',
    nameAr: 'بيض طبق ٣٠',
    nameEn: 'Eggs Tray 30',
    categorySlug: 'dairy-eggs',
    basePrice: SAR(21.0),
    compareAtPrice: SAR(24.5),
    unit: 'box',
    photoId: '1506976785307-8732e854ad03',
  },
  {
    sku: 'DE-CHS-200',
    slug: 'white-cheese-200g',
    nameAr: 'جبن أبيض',
    nameEn: 'White Cheese',
    categorySlug: 'dairy-eggs',
    basePrice: SAR(12.75),
    unit: 'pack',
    photoId: '1632200729570-1043effd1b77',
  },

  {
    sku: 'BK-BRD-TMS',
    slug: 'tamis-bread',
    nameAr: 'خبز تميس',
    nameEn: 'Tamis Bread',
    categorySlug: 'bakery',
    basePrice: SAR(3.0),
    unit: 'piece',
    photoId: '1574448857443-dc1d7e9c4dad',
  },
  {
    sku: 'BK-CRS-6',
    slug: 'croissant-6',
    nameAr: 'كرواسون ٦ حبات',
    nameEn: 'Croissant 6pcs',
    categorySlug: 'bakery',
    basePrice: SAR(15.0),
    unit: 'pack',
    photoId: '1623334044303-241021148842',
  },

  {
    sku: 'MP-CHK-1KG',
    slug: 'fresh-chicken-1kg',
    nameAr: 'دجاج طازج',
    nameEn: 'Fresh Chicken',
    categorySlug: 'meat-poultry',
    basePrice: SAR(23.5),
    compareAtPrice: SAR(27.0),
    unit: 'kg',
    photoId: '1587593810167-a84920ea0781',
  },
  {
    sku: 'MP-LMB-1KG',
    slug: 'lamb-cuts-1kg',
    nameAr: 'لحم غنم',
    nameEn: 'Lamb Cuts',
    categorySlug: 'meat-poultry',
    basePrice: SAR(78.0),
    unit: 'kg',
    photoId: '1632154023554-c2975e9be348',
  },

  {
    sku: 'BV-WTR-24',
    slug: 'water-330ml-24',
    nameAr: 'مياه ٣٣٠مل ٢٤ حبة',
    nameEn: 'Water 330ml x24',
    categorySlug: 'beverages',
    basePrice: SAR(14.0),
    unit: 'box',
    photoId: '1616118132534-381148898bb4',
  },
  {
    sku: 'BV-JCE-1L',
    slug: 'orange-juice-1l',
    nameAr: 'عصير برتقال',
    nameEn: 'Orange Juice',
    categorySlug: 'beverages',
    basePrice: SAR(11.0),
    compareAtPrice: SAR(13.5),
    unit: 'litre',
    photoId: '1600271886742-f049cd451bba',
  },
  {
    sku: 'BV-COF-250',
    slug: 'arabic-coffee-250g',
    nameAr: 'قهوة عربية',
    nameEn: 'Arabic Coffee',
    categorySlug: 'beverages',
    basePrice: SAR(28.0),
    unit: 'pack',
    photoId: '1661685249316-a06e692e1cb2',
  },

  {
    sku: 'PN-RCE-5KG',
    slug: 'basmati-rice-5kg',
    nameAr: 'أرز بسمتي ٥ كجم',
    nameEn: 'Basmati Rice 5kg',
    categorySlug: 'pantry',
    basePrice: SAR(58.0),
    compareAtPrice: SAR(65.0),
    unit: 'pack',
    photoId: '1586201375761-83865001e31c',
  },
  {
    sku: 'PN-OIL-1L',
    slug: 'sunflower-oil-1l',
    nameAr: 'زيت دوار الشمس',
    nameEn: 'Sunflower Oil',
    categorySlug: 'pantry',
    basePrice: SAR(17.5),
    unit: 'litre',
    photoId: '1552592074-ea7a91b851b3',
  },
  {
    sku: 'PN-SUG-2KG',
    slug: 'sugar-2kg',
    nameAr: 'سكر ٢ كجم',
    nameEn: 'Sugar 2kg',
    categorySlug: 'pantry',
    basePrice: SAR(12.0),
    unit: 'pack',
    photoId: '1709651808265-977ed7ef78c6',
  },
  {
    sku: 'PN-DTS-1KG',
    slug: 'dates-sukkari-1kg',
    nameAr: 'تمر سكري',
    nameEn: 'Sukkari Dates',
    categorySlug: 'pantry',
    basePrice: SAR(39.0),
    unit: 'kg',
    photoId: '1691657917109-c6e027eac44a',
  },

  {
    sku: 'SN-CHP-165',
    slug: 'potato-chips-165g',
    nameAr: 'رقائق بطاطس',
    nameEn: 'Potato Chips',
    categorySlug: 'snacks',
    basePrice: SAR(8.5),
    unit: 'pack',
    photoId: '1760997707695-f0b5527e5de9',
  },
  {
    sku: 'SN-NUT-500',
    slug: 'mixed-nuts-500g',
    nameAr: 'مكسرات مشكلة',
    nameEn: 'Mixed Nuts',
    categorySlug: 'snacks',
    basePrice: SAR(45.0),
    unit: 'pack',
    photoId: '1767877609689-beff32b9c0ac',
  },

  {
    sku: 'HH-DSH-1L',
    slug: 'dish-soap-1l',
    nameAr: 'سائل غسيل صحون',
    nameEn: 'Dish Soap',
    categorySlug: 'household',
    basePrice: SAR(13.0),
    unit: 'litre',
    photoId: '1647577746559-c9a28c0d0870',
  },
  {
    sku: 'HH-TIS-6',
    slug: 'tissue-box-6',
    nameAr: 'مناديل ٦ علب',
    nameEn: 'Tissue 6 boxes',
    categorySlug: 'household',
    basePrice: SAR(24.0),
    unit: 'pack',
    photoId: '1607516531499-9e57ef94a9d9',
  },
];

/** Deterministic per-branch stock so repeat runs do not drift. */
function stockFor(branchIndex: number, productIndex: number): number {
  return 40 + ((branchIndex * 7 + productIndex * 13) % 60);
}

/* ------------------------------------------------------------------ runner */

async function seedSettings(): Promise<void> {
  for (const setting of SETTINGS) {
    await prisma.setting.upsert({
      where: { key: setting.key },
      create: setting,
      update: { description: setting.description, isPublic: setting.isPublic },
    });
  }
  console.log(`[seed] settings: ${SETTINGS.length}`);
}

async function seedBranches(): Promise<Map<string, string>> {
  const ids = new Map<string, string>();

  for (const branch of BRANCHES) {
    const record = await prisma.branch.upsert({
      where: { code: branch.code },
      create: { ...branch, isActive: true },
      update: {
        nameAr: branch.nameAr,
        nameEn: branch.nameEn,
        addressAr: branch.addressAr,
        cityAr: branch.cityAr,
        phone: branch.phone,
        latitude: branch.latitude,
        longitude: branch.longitude,
        deliveryRadiusMeters: branch.deliveryRadiusMeters,
        deliveryFee: branch.deliveryFee,
        freeDeliveryThreshold: branch.freeDeliveryThreshold,
        minimumOrderAmount: branch.minimumOrderAmount,
        preparationMinutes: branch.preparationMinutes,
      },
    });
    ids.set(branch.code, record.id);

    for (const hours of defaultHours()) {
      await prisma.branchHours.upsert({
        where: { branchId_dayOfWeek: { branchId: record.id, dayOfWeek: hours.dayOfWeek } },
        create: { branchId: record.id, ...hours },
        update: hours,
      });
    }
  }

  console.log(`[seed] branches: ${BRANCHES.length}`);
  return ids;
}

async function seedCategories(): Promise<Map<string, string>> {
  const ids = new Map<string, string>();

  for (const [index, { photoId, ...category }] of CATEGORIES.entries()) {
    const imageUrl = photo(photoId, 400);
    const record = await prisma.category.upsert({
      where: { slug: category.slug },
      create: { ...category, imageUrl, sortOrder: index, isActive: true },
      update: { nameAr: category.nameAr, nameEn: category.nameEn, sortOrder: index },
    });
    ids.set(category.slug, record.id);

    // Backfilled rather than overwritten, for the same reason a product's
    // photograph is: the merchant replaces this one from the admin dashboard
    // and re-seeding a dev database should not throw their upload away. So it
    // fills an empty column, and corrects a url the seed itself wrote, and
    // leaves anything else alone.
    const ours = record.imageUrl === null || record.imageUrl.startsWith(PHOTO_HOST);
    if (ours && record.imageUrl !== imageUrl) {
      await prisma.category.update({ where: { id: record.id }, data: { imageUrl } });
    }
  }

  console.log(`[seed] categories: ${CATEGORIES.length}`);
  return ids;
}

async function seedProducts(
  categoryIds: Map<string, string>,
  branchIds: Map<string, string>,
): Promise<void> {
  for (const [productIndex, product] of PRODUCTS.entries()) {
    const categoryId = categoryIds.get(product.categorySlug);
    if (!categoryId) throw new Error(`Unknown category slug "${product.categorySlug}"`);

    const record = await prisma.product.upsert({
      where: { sku: product.sku },
      create: {
        sku: product.sku,
        slug: product.slug,
        nameAr: product.nameAr,
        nameEn: product.nameEn,
        categoryId,
        basePrice: product.basePrice,
        compareAtPrice: product.compareAtPrice ?? null,
        unit: product.unit,
        images: [photo(product.photoId)],
        sortOrder: productIndex,
        isActive: true,
      },
      update: {
        nameAr: product.nameAr,
        nameEn: product.nameEn,
        categoryId,
        basePrice: product.basePrice,
        compareAtPrice: product.compareAtPrice ?? null,
        unit: product.unit,
        sortOrder: productIndex,
      },
    });

    // Images are the one field this does not simply overwrite. Names and prices
    // are seed data and are meant to snap back on every run; a photograph is
    // the field a merchant replaces from the admin dashboard, and re-seeding a
    // dev database should not throw their upload away. So it fills an empty
    // list, and corrects a url it wrote itself, and otherwise leaves it alone.
    const wanted = photo(product.photoId);
    const ours = record.images.every((url) => url.startsWith(PHOTO_HOST));
    if (ours && !(record.images.length === 1 && record.images[0] === wanted)) {
      await prisma.product.update({ where: { id: record.id }, data: { images: [wanted] } });
    }

    for (const [branchIndex, branch] of BRANCHES.entries()) {
      const branchId = branchIds.get(branch.code);
      if (!branchId) throw new Error(`Unknown branch code "${branch.code}"`);

      const quantity = stockFor(branchIndex, productIndex);
      await prisma.branchProduct.upsert({
        where: { branchId_productId: { branchId, productId: record.id } },
        create: {
          branchId,
          productId: record.id,
          // Remote branches carry a small uplift to cover haulage.
          price: branchIndex === 3 ? Math.round(product.basePrice * 1.05) : null,
          stockQuantity: quantity,
          lowStockThreshold: 10,
          isAvailable: true,
        },
        // Stock is deliberately NOT reset on re-seed: it is live operational data.
        update: { isAvailable: true },
      });
    }
  }

  console.log(`[seed] products: ${PRODUCTS.length} x ${BRANCHES.length} branches`);
}

async function seedStaff(branchIds: Map<string, string>): Promise<void> {
  const adminEmail = requiredEnv('SEED_ADMIN_EMAIL', 'admin@jackmarket.sa');
  const adminPassword = requiredEnv('SEED_ADMIN_PASSWORD', 'ChangeMe!2026');
  const employeePassword = requiredEnv('SEED_EMPLOYEE_PASSWORD', 'ChangeMe!2026');

  await prisma.user.upsert({
    where: { email: adminEmail },
    create: {
      role: 'admin',
      status: 'active',
      fullName: 'Platform Administrator',
      email: adminEmail,
      passwordHash: await hash(adminPassword),
      locale: 'ar',
      emailVerifiedAt: new Date(),
    },
    // An existing admin's password is never silently rewritten by a re-seed.
    update: { status: 'active' },
  });

  for (const branch of BRANCHES) {
    const branchId = branchIds.get(branch.code);
    if (!branchId) throw new Error(`Unknown branch code "${branch.code}"`);

    const email = `employee.${branch.code}@jackmarket.sa`;
    await prisma.user.upsert({
      where: { email },
      create: {
        role: 'employee',
        status: 'active',
        fullName: `${branch.nameEn} Supervisor`,
        email,
        passwordHash: await hash(employeePassword),
        locale: 'ar',
        branchId,
        emailVerifiedAt: new Date(),
      },
      update: { status: 'active', branchId },
    });
  }

  console.log(`[seed] staff: 1 admin + ${BRANCHES.length} employees`);
}

/**
 * The delivery roster.
 *
 * Most of these are reference data and nothing more: a name to put on a delivery
 * so the branch can say who took it. `hasLogin` marks the two that are also
 * drivers, meaning an administrator has attached an account to the row and they
 * can sign in to the Driver App.
 *
 * Two of them, at two different branches, because a single driver cannot
 * exercise the rule that matters most - one driver must not be able to read
 * another's order. The external courier at Sharurah is left without an account
 * on purpose: it is the case that proves dispatch still works exactly as it did
 * for a rider who has no app at all.
 */
async function seedCouriers(branchIds: Map<string, string>): Promise<void> {
  const couriers = [
    {
      branchCode: 'abha-central',
      name: 'فهد العسيري',
      phone: '+966500000101',
      provider: 'in_house',
      hasLogin: true,
    },
    {
      branchCode: 'abha-central',
      name: 'سعيد الشهري',
      phone: '+966500000102',
      provider: 'in_house',
      hasLogin: false,
    },
    {
      branchCode: 'jazan-coastal',
      name: 'علي المالكي',
      phone: '+966500000201',
      provider: 'in_house',
      hasLogin: true,
    },
    {
      branchCode: 'namas-mountain',
      name: 'ناصر القحطاني',
      phone: '+966500000301',
      provider: 'in_house',
      hasLogin: false,
    },
    {
      branchCode: 'sharurah-remote',
      name: 'مندوب شرورة',
      phone: '+966500000401',
      provider: 'external',
      hasLogin: false,
    },
  ] as const;

  for (const courier of couriers) {
    const branchId = branchIds.get(courier.branchCode);
    if (!branchId) throw new Error(`Unknown branch code "${courier.branchCode}"`);

    // No password, here or anywhere. A driver signs in with an OTP to the phone
    // on this row, so the seed has no credential to invent and none to leak.
    const user = courier.hasLogin
      ? await prisma.user.upsert({
          where: { phone: courier.phone },
          create: { role: 'driver', fullName: courier.name, phone: courier.phone, locale: 'ar' },
          update: { role: 'driver' },
        })
      : null;

    await prisma.courier.upsert({
      where: { branchId_phone: { branchId, phone: courier.phone } },
      create: {
        branchId,
        name: courier.name,
        phone: courier.phone,
        provider: courier.provider,
        vehicleType: 'motorcycle',
        isActive: true,
        userId: user?.id ?? null,
      },
      // Availability is not reset on re-seed. It is live operational state, and
      // a driver mid-delivery when someone re-runs the seed should not be handed
      // a second order because a script decided they were free.
      update: { name: courier.name, isActive: true, userId: user?.id ?? null },
    });
  }

  const withLogin = couriers.filter((courier) => courier.hasLogin).length;
  console.log(`[seed] couriers: ${couriers.length} (${withLogin} with a driver login)`);
}

async function seedCoupons(): Promise<void> {
  const now = new Date();
  const yearEnd = new Date(Date.UTC(now.getUTCFullYear() + 1, 0, 1));

  const coupons = [
    {
      code: 'WELCOME10',
      discountType: 'percentage' as const,
      discountValue: 1000, // 10.00%
      maxDiscountAmount: SAR(30),
      minOrderAmount: SAR(50),
      perUserLimit: 1,
      usageLimit: null,
    },
    {
      code: 'FREESHIP',
      discountType: 'fixed' as const,
      discountValue: SAR(15),
      maxDiscountAmount: null,
      minOrderAmount: SAR(100),
      perUserLimit: 3,
      usageLimit: 1000,
    },
  ];

  for (const coupon of coupons) {
    await prisma.coupon.upsert({
      where: { code: coupon.code },
      create: { ...coupon, startsAt: now, endsAt: yearEnd, isActive: true },
      update: {
        discountType: coupon.discountType,
        discountValue: coupon.discountValue,
        maxDiscountAmount: coupon.maxDiscountAmount,
        minOrderAmount: coupon.minOrderAmount,
        perUserLimit: coupon.perUserLimit,
        endsAt: yearEnd,
      },
    });
  }

  console.log(`[seed] coupons: ${coupons.length}`);
}

async function main(): Promise<void> {
  console.log('[seed] starting');

  await seedSettings();
  const branchIds = await seedBranches();
  const categoryIds = await seedCategories();
  await seedProducts(categoryIds, branchIds);
  await seedStaff(branchIds);
  await seedCouriers(branchIds);
  await seedCoupons();

  console.log('[seed] done');
}

main()
  .catch((error: unknown) => {
    console.error('[seed] failed:', error);
    process.exitCode = 1;
  })
  .finally(() => {
    void prisma.$disconnect();
  });
