import { Controller, Get, Param, ParseUUIDPipe, Res, StreamableFile, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { OrgGuard, OrgId } from '../tenancy/org-context.js';
import { AttachmentsService } from './attachments.service.js';
@Controller('attachments')
@UseGuards(OrgGuard)
export class AttachmentsController {
  constructor(private readonly attachments: AttachmentsService) {}
  @Get(':id')
  async get(
    @OrgId() orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const file = await this.attachments.open(orgId, id);
    response.setHeader('Content-Type', file.contentType);
    response.setHeader('Content-Length', String(file.size));
    response.setHeader('Content-Disposition', 'inline');
    response.setHeader('Cache-Control', 'private, max-age=60');
    return new StreamableFile(this.attachments.stream(file));
  }
}
