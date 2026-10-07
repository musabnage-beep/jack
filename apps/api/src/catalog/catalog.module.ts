import { Module } from '@nestjs/common';

import { BranchesController } from './branches.controller';
import { BranchesService } from './branches.service';
import { CategoriesController } from './categories.controller';
import { CategoriesService } from './categories.service';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';

/** Branches, categories and products: everything a customer browses. */
@Module({
  controllers: [BranchesController, CategoriesController, ProductsController],
  providers: [BranchesService, CategoriesService, ProductsService],
  exports: [BranchesService, CategoriesService, ProductsService],
})
export class CatalogModule {}
