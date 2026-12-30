import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { LeadsService } from './leads.service.js';

@Controller('leads')
export class LeadsController {
  constructor(private readonly leads: LeadsService) {}

  @Post()
  @HttpCode(202)
  submit(@Body() body: Record<string, unknown> | undefined) {
    return this.leads.submit(body ?? {});
  }
}
