import { Injectable } from '@nestjs/common';
import {
  ERROR_CODES,
  type CategoryNode,
  type CreateCategoryInput,
  type UpdateCategoryInput,
} from '@jack/contracts';
import type { Prisma } from '@prisma/client';

import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../common/prisma/prisma.service';
import { toCategoryNode, toCategoryTree } from './catalog.mapper';

const LIVE = { deletedAt: null } satisfies Prisma.CategoryWhereInput;

/** Depth cap for the category tree. Two levels is what the UI renders. */
const MAX_DEPTH = 2;

@Injectable()
export class CategoriesService {
  constructor(private readonly prisma: PrismaService) {}

  async tree(includeInactive = false): Promise<CategoryNode[]> {
    const categories = await this.prisma.category.findMany({
      where: { ...LIVE, ...(includeInactive ? {} : { isActive: true }) },
      orderBy: [{ sortOrder: 'asc' }, { nameAr: 'asc' }],
    });

    return toCategoryTree(categories);
  }

  async findById(id: string): Promise<CategoryNode> {
    const category = await this.prisma.category.findFirst({ where: { id, ...LIVE } });
    if (category === null) throw AppException.notFound('Category');

    return toCategoryNode(category);
  }

  async create(input: CreateCategoryInput): Promise<CategoryNode> {
    await this.assertSlugAvailable(input.slug);

    if (input.parentId != null) {
      await this.assertParentUsable(input.parentId, null);
    }

    const category = await this.prisma.category.create({
      data: {
        slug: input.slug,
        nameAr: input.name.ar,
        nameEn: input.name.en ?? null,
        imageUrl: input.imageUrl ?? null,
        iconName: input.iconName ?? null,
        parentId: input.parentId ?? null,
        sortOrder: input.sortOrder,
        isActive: input.isActive,
      },
    });

    return toCategoryNode(category);
  }

  async update(id: string, input: UpdateCategoryInput): Promise<CategoryNode> {
    const existing = await this.prisma.category.findFirst({ where: { id, ...LIVE } });
    if (existing === null) throw AppException.notFound('Category');

    if (input.slug !== undefined && input.slug !== existing.slug) {
      await this.assertSlugAvailable(input.slug);
    }

    if (input.parentId !== undefined && input.parentId !== null) {
      await this.assertParentUsable(input.parentId, id);
    }

    const category = await this.prisma.category.update({
      where: { id },
      data: {
        ...(input.slug === undefined ? {} : { slug: input.slug }),
        ...(input.name === undefined
          ? {}
          : { nameAr: input.name.ar, nameEn: input.name.en ?? null }),
        ...(input.imageUrl === undefined ? {} : { imageUrl: input.imageUrl }),
        ...(input.iconName === undefined ? {} : { iconName: input.iconName }),
        ...(input.parentId === undefined ? {} : { parentId: input.parentId }),
        ...(input.sortOrder === undefined ? {} : { sortOrder: input.sortOrder }),
        ...(input.isActive === undefined ? {} : { isActive: input.isActive }),
      },
    });

    return toCategoryNode(category);
  }

  /**
   * Soft delete, refused while the category is still in use. Reassigning
   * products is a deliberate decision an admin has to make, not a side effect.
   */
  async softDelete(id: string): Promise<void> {
    const category = await this.prisma.category.findFirst({ where: { id, ...LIVE } });
    if (category === null) throw AppException.notFound('Category');

    const [products, children] = await Promise.all([
      this.prisma.product.count({ where: { categoryId: id, deletedAt: null } }),
      this.prisma.category.count({ where: { parentId: id, deletedAt: null } }),
    ]);

    if (products > 0 || children > 0) {
      throw AppException.conflict(
        ERROR_CODES.CONCURRENT_MODIFICATION,
        `This category still holds ${products} product(s) and ${children} sub-category(ies). Move them first.`,
      );
    }

    await this.prisma.category.update({
      where: { id },
      data: { deletedAt: new Date(), isActive: false },
    });
  }

  private async assertSlugAvailable(slug: string): Promise<void> {
    const existing = await this.prisma.category.findUnique({ where: { slug } });
    if (existing !== null) {
      throw AppException.conflict(
        ERROR_CODES.VALIDATION_FAILED,
        `Category slug "${slug}" is already in use.`,
      );
    }
  }

  /**
   * Guards the two ways a parent can be wrong: it does not exist, or accepting
   * it would create a cycle or exceed the rendered depth.
   */
  private async assertParentUsable(parentId: string, childId: string | null): Promise<void> {
    if (parentId === childId) {
      throw AppException.badRequest(
        ERROR_CODES.VALIDATION_FAILED,
        'A category cannot be its own parent.',
      );
    }

    const parent = await this.prisma.category.findFirst({ where: { id: parentId, ...LIVE } });
    if (parent === null) throw AppException.notFound('Parent category');

    // Walk to the root, counting depth and refusing to pass through the node
    // being moved (which would make it its own ancestor).
    let cursor: string | null = parent.parentId;
    let depth = 1;

    while (cursor !== null) {
      if (cursor === childId) {
        throw AppException.badRequest(
          ERROR_CODES.VALIDATION_FAILED,
          'That move would make the category a descendant of itself.',
        );
      }

      depth += 1;
      if (depth >= MAX_DEPTH) {
        throw AppException.badRequest(
          ERROR_CODES.VALIDATION_FAILED,
          `Categories may only nest ${MAX_DEPTH} levels deep.`,
        );
      }

      const next: { parentId: string | null } | null = await this.prisma.category.findUnique({
        where: { id: cursor },
        select: { parentId: true },
      });

      cursor = next?.parentId ?? null;
    }
  }
}
