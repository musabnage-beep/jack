import { Injectable } from '@nestjs/common';
import type { AddressDto, CreateAddressInput, UpdateAddressInput } from '@jack/contracts';
import type { Address, Prisma } from '@prisma/client';

import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../common/prisma/prisma.service';

/** A customer may not accumulate an unbounded address book. */
const MAX_ADDRESSES = 20;

@Injectable()
export class AddressesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string): Promise<AddressDto[]> {
    const rows = await this.prisma.address.findMany({
      where: { userId, deletedAt: null },
      // The default first: it is the one the checkout screen preselects.
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
    return rows.map(toAddressDto);
  }

  async findOne(userId: string, id: string): Promise<AddressDto> {
    return toAddressDto(await this.requireOwned(userId, id));
  }

  async create(userId: string, input: CreateAddressInput): Promise<AddressDto> {
    const count = await this.prisma.address.count({ where: { userId, deletedAt: null } });
    if (count >= MAX_ADDRESSES) {
      throw AppException.validation({
        address: [
          `You can save at most ${String(MAX_ADDRESSES)} addresses. Please delete one first.`,
        ],
      });
    }

    // The first address a customer saves is their default whether they asked or
    // not, so checkout always has something to preselect.
    const isDefault = input.isDefault || count === 0;

    const created = await this.prisma.$transaction(async (tx) => {
      if (isDefault) await clearDefault(tx, userId);
      return tx.address.create({ data: { ...toColumns(input), userId, isDefault } });
    });

    return toAddressDto(created);
  }

  async update(userId: string, id: string, input: UpdateAddressInput): Promise<AddressDto> {
    const existing = await this.requireOwned(userId, id);

    const updated = await this.prisma.$transaction(async (tx) => {
      if (input.isDefault === true) await clearDefault(tx, userId);
      return tx.address.update({
        where: { id: existing.id },
        data: toColumns(input),
      });
    });

    return toAddressDto(updated);
  }

  /**
   * Soft delete, because placed orders point at this row. Hard-deleting it would
   * either break that reference or rewrite where a past order was sent.
   */
  async remove(userId: string, id: string): Promise<void> {
    const existing = await this.requireOwned(userId, id);

    await this.prisma.$transaction(async (tx) => {
      await tx.address.update({
        where: { id: existing.id },
        data: { deletedAt: new Date(), isDefault: false },
      });

      // Deleting the default would otherwise leave the customer with an address
      // book and no default, and checkout with nothing to preselect.
      if (existing.isDefault) {
        const next = await tx.address.findFirst({
          where: { userId, deletedAt: null },
          orderBy: { createdAt: 'desc' },
          select: { id: true },
        });
        if (next !== null) {
          await tx.address.update({ where: { id: next.id }, data: { isDefault: true } });
        }
      }
    });
  }

  async setDefault(userId: string, id: string): Promise<AddressDto> {
    const existing = await this.requireOwned(userId, id);

    const updated = await this.prisma.$transaction(async (tx) => {
      await clearDefault(tx, userId);
      return tx.address.update({ where: { id: existing.id }, data: { isDefault: true } });
    });

    return toAddressDto(updated);
  }

  /**
   * Somebody else's address must read as "not found". Answering "forbidden"
   * would confirm the id exists, turning this endpoint into an oracle for
   * probing which address ids are real.
   */
  private async requireOwned(userId: string, id: string): Promise<Address> {
    const address = await this.prisma.address.findFirst({
      where: { id, userId, deletedAt: null },
    });
    if (address === null) throw AppException.notFound('Address');
    return address;
  }
}

async function clearDefault(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  await tx.address.updateMany({
    where: { userId, isDefault: true },
    data: { isDefault: false },
  });
}

/** Flattens the coordinate pair the API accepts into the two columns stored. */
function toColumns(
  input: CreateAddressInput | UpdateAddressInput,
): Omit<Prisma.AddressUncheckedCreateInput, 'userId'> {
  const { coordinates, isDefault: _isDefault, ...rest } = input;
  return {
    ...rest,
    ...(coordinates === undefined
      ? {}
      : { latitude: coordinates.latitude, longitude: coordinates.longitude }),
  } as Omit<Prisma.AddressUncheckedCreateInput, 'userId'>;
}

export function toAddressDto(row: Address): AddressDto {
  return {
    id: row.id,
    label: row.label,
    recipientName: row.recipientName,
    recipientPhone: row.recipientPhone,
    city: row.city,
    district: row.district,
    street: row.street,
    buildingNo: row.buildingNo,
    apartmentNo: row.apartmentNo,
    additionalNumber: row.additionalNumber,
    postalCode: row.postalCode,
    notes: row.notes,
    latitude: row.latitude,
    longitude: row.longitude,
    isDefault: row.isDefault,
    createdAt: row.createdAt.toISOString(),
  };
}
