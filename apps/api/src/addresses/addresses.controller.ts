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
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  createAddressSchema,
  updateAddressSchema,
  type AddressDto,
  type CreateAddressInput,
  type UpdateAddressInput,
} from '@jack/contracts';

import { CurrentUser, Roles } from '../auth/decorators';
import { zodBody } from '../common/validation/zod.pipe';
import { AddressesService } from './addresses.service';
import type { RequestUser } from '../auth/auth.types';

/**
 * A customer's own address book. Every route is scoped to the caller's own id,
 * which is taken from the token and never from the request, so there is no
 * parameter a customer could change to reach somebody else's addresses.
 */
@ApiBearerAuth()
@ApiTags('addresses')
@Roles('customer')
@Controller('addresses')
export class AddressesController {
  constructor(private readonly addresses: AddressesService) {}

  @Get()
  list(@CurrentUser() user: RequestUser): Promise<AddressDto[]> {
    return this.addresses.list(user.id);
  }

  @Get(':id')
  findOne(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AddressDto> {
    return this.addresses.findOne(user.id, id);
  }

  @Post()
  create(
    @CurrentUser() user: RequestUser,
    @Body(zodBody(createAddressSchema)) body: CreateAddressInput,
  ): Promise<AddressDto> {
    return this.addresses.create(user.id, body);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zodBody(updateAddressSchema)) body: UpdateAddressInput,
  ): Promise<AddressDto> {
    return this.addresses.update(user.id, id, body);
  }

  /** Separate from a general update so "make this my default" is one tap. */
  @Put(':id/default')
  setDefault(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AddressDto> {
    return this.addresses.setDefault(user.id, id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.addresses.remove(user.id, id);
  }
}
