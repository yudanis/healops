import { Injectable } from "@nestjs/common";
import { PrismaStorageProvider } from "@healops/storage-prisma";

import { PrismaService } from "../prisma/prisma.service";

@Injectable()
export class PrismaStorageService extends PrismaStorageProvider {
  constructor(prisma: PrismaService) {
    super(prisma);
  }
}
