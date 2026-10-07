import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  createCategorySchema,
  updateCategorySchema,
  type CategoryNode,
  type CreateCategoryInput,
  type UpdateCategoryInput,
} from '@jack/contracts';

import { Public, Roles } from '../auth/decorators';
import { zodBody } from '../common/validation/zod.pipe';
import { CategoriesService } from './categories.service';

@ApiTags('categories')
@Controller('categories')
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  /** The customer-facing tree: active categories only. */
  @Public()
  @Get()
  tree(): Promise<CategoryNode[]> {
    return this.categories.tree();
  }

  /**
   * The same tree including hidden categories. A separate route rather than a
   * query flag, so a customer can never widen their own view by guessing a
   * parameter.
   */
  @ApiBearerAuth()
  @Roles('admin', 'employee', 'branch_manager')
  @Get('manage')
  manageTree(): Promise<CategoryNode[]> {
    return this.categories.tree(true);
  }

  @Public()
  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string): Promise<CategoryNode> {
    return this.categories.findById(id);
  }

  @ApiBearerAuth()
  @Roles('admin')
  @Post()
  create(@Body(zodBody(createCategorySchema)) body: CreateCategoryInput): Promise<CategoryNode> {
    return this.categories.create(body);
  }

  @ApiBearerAuth()
  @Roles('admin')
  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zodBody(updateCategorySchema)) body: UpdateCategoryInput,
  ): Promise<CategoryNode> {
    return this.categories.update(id, body);
  }

  @ApiBearerAuth()
  @Roles('admin')
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.categories.softDelete(id);
  }
}
