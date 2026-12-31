import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AdminTokenGuard } from './admin-token.guard.js';
import { AdminLeadsService } from './admin-leads.service.js';

@Controller('admin/leads')
@UseGuards(AdminTokenGuard)
export class AdminLeadsController {
  constructor(private readonly leads: AdminLeadsService) {}

  @Get()
  list(
    @Query('q') q?: string,
    @Query('status') status?: string,
    @Query('limit') limit?: string,
  ) {
    const parsed = limit === undefined ? 100 : Number(limit);
    return this.leads.list(q, status, Number.isFinite(parsed) ? parsed : 100);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.leads.get(id);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: Parameters<AdminLeadsService['update']>[1]) {
    return this.leads.update(id, body);
  }

  @Post(':id/notes')
  addNote(@Param('id') id: string, @Body() body: { note?: unknown } | undefined) {
    return this.leads.addNote(id, body?.note);
  }
}
