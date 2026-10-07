import { Injectable } from '@nestjs/common';
import {
  ERROR_CODES,
  TERMINAL_ORDER_STATUSES,
  type CreateProductInput,
  type Paginated,
  type ProductDetail,
  type ProductListItem,
  type ProductQuery,
  type SetBranchProductInput,
  type UpdateProductInput,
} from '@jack/contracts';
import type { Prisma } from '@prisma/client';

import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../common/prisma/prisma.service';
import { toProductDetail, toProductListItem } from './catalog.mapper';

const LIVE = { deletedAt: null } satisfies Prisma.ProductWhereInput;

@Injectable()
export class ProductsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Branch-scoped catalogue browse.
   *
   * Everything is filtered and sorted in SQL. Paginating in the database rather
   * than in memory is what keeps this correct once the catalogue is large.
   *
   * @param includeStock staff callers see exact stock counts; customers do not.
   */
  async list(query: ProductQuery, includeStock: boolean): Promise<Paginated<ProductListItem>> {
    await this.assertBranchExists(query.branchId);

    const where: Prisma.ProductWhereInput = {
      ...LIVE,
      // Customers only ever see live products; staff browse the same list so
      // that what they manage matches what the customer is shown.
      isActive: true,
      ...(query.categoryId === undefined ? {} : { categoryId: query.categoryId }),
      ...(query.search === undefined
        ? {}
        : {
            OR: [
              { nameAr: { contains: query.search, mode: 'insensitive' } },
              { nameEn: { contains: query.search, mode: 'insensitive' } },
              { sku: { contains: query.search, mode: 'insensitive' } },
            ],
          }),
      // A product is only in a branch's catalogue if that branch stocks it.
      branchProducts: {
        some: {
          branchId: query.branchId,
          ...(query.inStockOnly ? { isAvailable: true, stockQuantity: { gt: 0 } } : {}),
        },
      },
    };

    const priceFilter = this.priceFilter(query);
    if (priceFilter !== null) {
      where.AND = priceFilter;
    }

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.product.findMany({
        where,
        include: { branchProducts: { where: { branchId: query.branchId } } },
        orderBy: this.orderBy(query),
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.product.count({ where }),
    ]);

    return {
      items: rows.map((row) => toProductListItem(row, includeStock)),
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
      hasNext: query.page * query.limit < total,
    };
  }

  async findForBranch(
    productId: string,
    branchId: string,
    includeStock: boolean,
  ): Promise<ProductDetail> {
    await this.assertBranchExists(branchId);

    const product = await this.prisma.product.findFirst({
      where: { id: productId, ...LIVE },
      include: { branchProducts: { where: { branchId } } },
    });

    if (product === null) throw AppException.notFound('Product');

    // Distinguishing "no such product" from "this branch does not carry it"
    // lets the app offer to switch branches instead of showing a dead end.
    if (product.branchProducts.length === 0) {
      throw new AppException(
        ERROR_CODES.PRODUCT_NOT_IN_BRANCH,
        404,
        'This branch does not carry that product',
      );
    }

    return toProductDetail(product, includeStock);
  }

  async create(input: CreateProductInput): Promise<ProductDetail> {
    await this.assertCategoryExists(input.categoryId);
    await this.assertUnique({ sku: input.sku, slug: input.slug, barcode: input.barcode ?? null });
    assertCompareAtAboveBase(input.compareAtPrice ?? null, input.basePrice);

    const product = await this.prisma.product.create({
      data: {
        sku: input.sku,
        slug: input.slug,
        barcode: input.barcode ?? null,
        nameAr: input.name.ar,
        nameEn: input.name.en ?? null,
        descriptionAr: input.description?.ar ?? null,
        descriptionEn: input.description?.en ?? null,
        categoryId: input.categoryId,
        basePrice: input.basePrice,
        compareAtPrice: input.compareAtPrice ?? null,
        unit: input.unit,
        stepQuantity: input.stepQuantity,
        images: input.images,
        isActive: input.isActive,
        sortOrder: input.sortOrder,
      },
      include: { branchProducts: true },
    });

    return toProductDetail(product, true);
  }

  async update(id: string, input: UpdateProductInput): Promise<ProductDetail> {
    const existing = await this.prisma.product.findFirst({ where: { id, ...LIVE } });
    if (existing === null) throw AppException.notFound('Product');

    if (input.categoryId !== undefined) await this.assertCategoryExists(input.categoryId);

    await this.assertUnique(
      {
        slug: input.slug === existing.slug ? undefined : input.slug,
        barcode: input.barcode === existing.barcode ? undefined : (input.barcode ?? null),
      },
      id,
    );

    assertCompareAtAboveBase(
      input.compareAtPrice === undefined ? existing.compareAtPrice : input.compareAtPrice,
      input.basePrice ?? existing.basePrice,
    );

    const product = await this.prisma.product.update({
      where: { id },
      data: {
        ...(input.slug === undefined ? {} : { slug: input.slug }),
        ...(input.barcode === undefined ? {} : { barcode: input.barcode }),
        ...(input.name === undefined
          ? {}
          : { nameAr: input.name.ar, nameEn: input.name.en ?? null }),
        ...(input.description === undefined
          ? {}
          : {
              descriptionAr: input.description.ar,
              descriptionEn: input.description.en ?? null,
            }),
        ...(input.categoryId === undefined ? {} : { categoryId: input.categoryId }),
        ...(input.basePrice === undefined ? {} : { basePrice: input.basePrice }),
        ...(input.compareAtPrice === undefined ? {} : { compareAtPrice: input.compareAtPrice }),
        ...(input.unit === undefined ? {} : { unit: input.unit }),
        ...(input.stepQuantity === undefined ? {} : { stepQuantity: input.stepQuantity }),
        ...(input.images === undefined ? {} : { images: input.images }),
        ...(input.isActive === undefined ? {} : { isActive: input.isActive }),
        ...(input.sortOrder === undefined ? {} : { sortOrder: input.sortOrder }),
      },
      include: { branchProducts: true },
    });

    return toProductDetail(product, true);
  }

  async softDelete(id: string): Promise<void> {
    const product = await this.prisma.product.findFirst({ where: { id, ...LIVE } });
    if (product === null) throw AppException.notFound('Product');

    const inOpenOrders = await this.prisma.orderItem.count({
      where: {
        productId: id,
        order: { status: { notIn: [...TERMINAL_ORDER_STATUSES] } },
      },
    });

    if (inOpenOrders > 0) {
      throw AppException.conflict(
        ERROR_CODES.CONCURRENT_MODIFICATION,
        `This product appears in ${inOpenOrders} order(s) still in progress.`,
      );
    }

    await this.prisma.$transaction([
      this.prisma.product.update({
        where: { id },
        data: { deletedAt: new Date(), isActive: false },
      }),
      // Pull it from every branch shelf at the same time, so it cannot be added
      // to a cart between the two writes.
      this.prisma.branchProduct.updateMany({
        where: { productId: id },
        data: { isAvailable: false },
      }),
      this.prisma.cartItem.deleteMany({ where: { productId: id } }),
    ]);
  }

  /**
   * Sets a branch's price and availability. Stock is deliberately NOT settable
   * here - it only moves through the inventory ledger.
   */
  async upsertBranchProduct(input: SetBranchProductInput): Promise<ProductDetail> {
    await this.assertBranchExists(input.branchId);

    const product = await this.prisma.product.findFirst({
      where: { id: input.productId, ...LIVE },
    });
    if (product === null) throw AppException.notFound('Product');

    if (input.price !== null) assertCompareAtAboveBase(product.compareAtPrice, input.price);

    await this.prisma.branchProduct.upsert({
      where: {
        branchId_productId: { branchId: input.branchId, productId: input.productId },
      },
      create: {
        branchId: input.branchId,
        productId: input.productId,
        price: input.price,
        stockQuantity: 0,
        lowStockThreshold: input.lowStockThreshold,
        isAvailable: input.isAvailable,
      },
      update: {
        price: input.price,
        lowStockThreshold: input.lowStockThreshold,
        isAvailable: input.isAvailable,
      },
    });

    return this.findForBranch(input.productId, input.branchId, true);
  }

  /* -------------------------------- helpers ------------------------------- */

  /**
   * Filters on the *effective* price, so a branch override is respected. Prisma
   * cannot express COALESCE in a where clause, so this is written as the two
   * cases it actually is.
   */
  private priceFilter(query: ProductQuery): Prisma.ProductWhereInput[] | null {
    const bounds: Prisma.IntFilter = {};
    if (query.minPrice !== undefined) bounds.gte = query.minPrice;
    if (query.maxPrice !== undefined) bounds.lte = query.maxPrice;
    if (Object.keys(bounds).length === 0) return null;

    return [
      {
        OR: [
          { branchProducts: { some: { branchId: query.branchId, price: bounds } } },
          {
            basePrice: bounds,
            branchProducts: { some: { branchId: query.branchId, price: null } },
          },
        ],
      },
    ];
  }

  private orderBy(query: ProductQuery): Prisma.ProductOrderByWithRelationInput[] {
    switch (query.sortBy) {
      case 'price_asc':
        return [{ basePrice: 'asc' }, { id: 'asc' }];
      case 'price_desc':
        return [{ basePrice: 'desc' }, { id: 'asc' }];
      case 'newest':
        return [{ createdAt: 'desc' }, { id: 'asc' }];
      case 'popular':
        return [{ orderItems: { _count: 'desc' } }, { id: 'asc' }];
      case 'relevance':
        return [{ sortOrder: 'asc' }, { nameAr: 'asc' }, { id: 'asc' }];
    }
  }

  private async assertBranchExists(branchId: string): Promise<void> {
    const count = await this.prisma.branch.count({ where: { id: branchId, deletedAt: null } });
    if (count === 0) throw AppException.notFound('Branch');
  }

  private async assertCategoryExists(categoryId: string): Promise<void> {
    const count = await this.prisma.category.count({
      where: { id: categoryId, deletedAt: null },
    });
    if (count === 0) throw AppException.notFound('Category');
  }

  /**
   * Checks the unique columns up front so the client gets a named field back
   * instead of a bare 409 from the database constraint.
   */
  private async assertUnique(
    candidate: { sku?: string | undefined; slug?: string | undefined; barcode?: string | null },
    excludeId?: string,
  ): Promise<void> {
    const clauses: Prisma.ProductWhereInput[] = [];
    if (candidate.sku !== undefined) clauses.push({ sku: candidate.sku });
    if (candidate.slug !== undefined) clauses.push({ slug: candidate.slug });
    if (candidate.barcode != null) clauses.push({ barcode: candidate.barcode });
    if (clauses.length === 0) return;

    const clash = await this.prisma.product.findFirst({
      where: {
        OR: clauses,
        ...(excludeId === undefined ? {} : { NOT: { id: excludeId } }),
      },
    });

    if (clash === null) return;

    const field =
      clash.sku === candidate.sku ? 'sku' : clash.slug === candidate.slug ? 'slug' : 'barcode';

    throw AppException.validation({
      [field]: [`That ${field} is already used by another product.`],
    });
  }
}

/** A strike-through price that is not above the real price is a false discount. */
function assertCompareAtAboveBase(compareAtPrice: number | null, basePrice: number): void {
  if (compareAtPrice !== null && compareAtPrice <= basePrice) {
    throw AppException.validation({
      compareAtPrice: ['The "was" price must be higher than the selling price.'],
    });
  }
}
