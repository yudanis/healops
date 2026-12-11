import { Controller, Get, NotFoundException, Param } from "@nestjs/common";
import { ApiOperation, ApiParam, ApiTags } from "@nestjs/swagger";
import type { InvestigationRecord } from "@healops/core";

import { PrismaStorageService } from "../storage/prisma-storage.service";

@ApiTags("investigations")
@Controller("investigations")
export class InvestigationsController {
  constructor(private readonly storage: PrismaStorageService) {}

  @Get(":id")
  @ApiOperation({ summary: "Get an investigation and its diagnosis" })
  @ApiParam({ name: "id", description: "Investigation ID" })
  async get(@Param("id") id: string): Promise<InvestigationRecord> {
    const investigation = await this.storage.getInvestigation(id);
    if (!investigation) {
      throw new NotFoundException("Investigation not found");
    }
    return investigation;
  }
}
