import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { toE164 } from '../channels/phone.js';
import { providerConfig } from '../connections/provider-config.js';
import { DbService } from '../db/db.service.js';
import {
  isOnboardingStep,
  markOnboardingStepCompleted,
  markOnboardingStepSkipped,
  ONBOARDING_STEPS,
  recomputeOnboardingCompletion,
  type OnboardingStep,
  type StepStatus,
} from './step-state.js';


function hasControlChars(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

export interface OnboardingProviderState {
  configured: boolean;
  connected: boolean;
  connectionId: string | null;
  displayName: string | null;
  lastSyncedAt: string | null;
}

export interface OnboardingState {
  orgId: string;
  companyName: string;
  employeeCount: number | null;
  steps: Record<OnboardingStep, StepStatus>;
  providers: {
    jobber: OnboardingProviderState;
    quickbooks: OnboardingProviderState;
    whatsapp: { configured: boolean; phoneNumber: string | null };
  };
  workerCount: number;
  completed: boolean;
  completedAt: string | null;
}

interface StateRow {
  id: string;
  name: string;
  employee_count: number | null;
  company_status: StepStatus | null;
  jobber_status: StepStatus | null;
  quickbooks_status: StepStatus | null;
  whatsapp_status: StepStatus | null;
  whatsapp_number: string | null;
  team_status: StepStatus | null;
  completed_at: Date | null;
}

interface ConnectionRow {
  id: string;
  provider: 'jobber' | 'quickbooks';
  display_name: string | null;
  last_synced_at: Date | null;
}

function providerState(
  configured: boolean,
  connection: ConnectionRow | undefined,
): OnboardingProviderState {
  return {
    configured,
    connected: Boolean(connection),
    connectionId: connection?.id ?? null,
    displayName: connection?.display_name ?? null,
    lastSyncedAt: connection?.last_synced_at?.toISOString() ?? null,
  };
}

function isResolved(status: StepStatus): boolean {
  return status === 'completed' || status === 'skipped';
}

@Injectable()
export class OnboardingService {
  constructor(private readonly db: DbService) {}

  async get(orgId: string): Promise<OnboardingState> {
    return this.db.withOrg(orgId, (client) => this.loadState(client, orgId));
  }

  async saveCompany(orgId: string, body: unknown): Promise<OnboardingState> {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('body must be an object');
    }
    const input = body as { companyName?: unknown; employeeCount?: unknown };
    if (input.companyName === undefined && input.employeeCount === undefined) {
      throw new BadRequestException('companyName or employeeCount is required');
    }

    let companyName: string | undefined;
    if (input.companyName !== undefined) {
      if (typeof input.companyName !== 'string') {
        throw new BadRequestException('companyName must be a string');
      }
      companyName = input.companyName.trim();
      if (!companyName) throw new BadRequestException('companyName is required');
      if (companyName.length > 120) {
        throw new BadRequestException('companyName must be 120 characters or fewer');
      }
      if (hasControlChars(companyName)) {
        throw new BadRequestException('companyName contains invalid characters');
      }
    }

    let employeeCount: number | null | undefined;
    if (input.employeeCount !== undefined) {
      if (input.employeeCount === null || input.employeeCount === '') {
        employeeCount = null;
      } else {
        const parsed =
          typeof input.employeeCount === 'string' && input.employeeCount.trim() !== ''
            ? Number(input.employeeCount)
            : input.employeeCount;
        if (
          typeof parsed !== 'number' ||
          !Number.isFinite(parsed) ||
          !Number.isInteger(parsed) ||
          parsed < 1 ||
          parsed > 100000
        ) {
          throw new BadRequestException('employeeCount must be between 1 and 100000');
        }
        employeeCount = parsed;
      }
    }

    return this.db.withOrg(orgId, async (client) => {
      await this.ensureRow(client, orgId);
      if (companyName !== undefined) {
        await client.query(
          `update org set name = $2, updated_at = now() where id = $1`,
          [orgId, companyName],
        );
      }
      if (employeeCount !== undefined) {
        await client.query(
          `update org_onboarding set employee_count = $2 where org_id = $1`,
          [orgId, employeeCount],
        );
      }
      await markOnboardingStepCompleted(client, orgId, 'company');
      return this.loadState(client, orgId);
    });
  }

  async skipStep(orgId: string, rawStep: unknown): Promise<OnboardingState> {
    if (!isOnboardingStep(rawStep)) {
      throw new BadRequestException(
        `step must be one of ${ONBOARDING_STEPS.join(', ')}`,
      );
    }
    return this.db.withOrg(orgId, async (client) => {
      await this.ensureRow(client, orgId);
      await markOnboardingStepSkipped(client, orgId, rawStep);
      return this.loadState(client, orgId);
    });
  }

  async connectWhatsApp(orgId: string, body: unknown = {}): Promise<OnboardingState> {
    if (!providerConfig().whatsapp) {
      throw new ServiceUnavailableException(
        'WhatsApp Business is not configured on this server',
      );
    }
    const input =
      body && typeof body === 'object' && !Array.isArray(body)
        ? (body as { phoneNumber?: unknown })
        : {};
    let phoneNumber: string | null | undefined;
    if (input.phoneNumber !== undefined && input.phoneNumber !== null) {
      if (typeof input.phoneNumber !== 'string') {
        throw new BadRequestException('phoneNumber must be a string');
      }
      if (input.phoneNumber.trim()) {
        const normalised = toE164(input.phoneNumber);
        if (!normalised) {
          throw new BadRequestException('phoneNumber must be a valid phone number');
        }
        phoneNumber = normalised;
      }
    }

    return this.db.withOrg(orgId, async (client) => {
      await this.ensureRow(client, orgId);
      await client.query(
        `update org_onboarding
            set whatsapp_status = 'completed',
                whatsapp_number = coalesce($2, whatsapp_number)
          where org_id = $1`,
        [orgId, phoneNumber ?? null],
      );
      await recomputeOnboardingCompletion(client, orgId);
      return this.loadState(client, orgId);
    });
  }

  /** Skip whatever is left and enter the workbench. */
  async complete(orgId: string): Promise<OnboardingState> {
    return this.db.withOrg(orgId, async (client) => {
      await this.ensureRow(client, orgId);
      for (const step of ONBOARDING_STEPS) {
        await markOnboardingStepSkipped(client, orgId, step);
      }
      await recomputeOnboardingCompletion(client, orgId);
      return this.loadState(client, orgId);
    });
  }

  private async ensureRow(client: PoolClient, orgId: string): Promise<void> {
    await client.query(
      `insert into org_onboarding (org_id) values ($1) on conflict (org_id) do nothing`,
      [orgId],
    );
  }

  private async loadState(client: PoolClient, orgId: string): Promise<OnboardingState> {
    const onboarding = await client.query<StateRow>(
      `select o.id, o.name, ob.employee_count, ob.company_status, ob.jobber_status,
              ob.quickbooks_status, ob.whatsapp_status, ob.whatsapp_number,
              ob.team_status, ob.completed_at
         from org o
         left join org_onboarding ob on ob.org_id = o.id
        where o.id = $1`,
      [orgId],
    );
    const row = onboarding.rows[0];
    if (!row) throw new NotFoundException('organization not found');

    const config = providerConfig();
    const [connections, workers] = await Promise.all([
      client.query<ConnectionRow>(
        `select distinct on (provider) id, provider::text as provider, display_name, last_synced_at
           from connection
          where provider in ('jobber', 'quickbooks') and status = 'active'
          order by provider, created_at`,
      ),
      client.query<{ count: number }>(
        `select count(*)::int as count from worker where is_active`,
      ),
    ]);

    const byProvider = new Map(connections.rows.map((item) => [item.provider, item]));
    const jobber = byProvider.get('jobber');
    const quickbooks = byProvider.get('quickbooks');
    const workerCount = Number(workers.rows[0]?.count ?? 0);

    // An org without an onboarding row predates the checklist and is complete.
    const hasChecklist = row.company_status !== null;
    const stored = (status: StepStatus | null): StepStatus => status ?? 'pending';
    const steps: Record<OnboardingStep, StepStatus> = hasChecklist
      ? {
          company: stored(row.company_status),
          jobber: jobber ? 'completed' : stored(row.jobber_status),
          quickbooks: quickbooks ? 'completed' : stored(row.quickbooks_status),
          whatsapp: stored(row.whatsapp_status),
          team: workerCount > 0 ? 'completed' : stored(row.team_status),
        }
      : {
          company: 'completed',
          jobber: 'completed',
          quickbooks: 'completed',
          whatsapp: 'completed',
          team: 'completed',
        };

    const allResolved = ONBOARDING_STEPS.every((step) => isResolved(steps[step]));
    const completedAt = row.completed_at?.toISOString() ?? null;

    return {
      orgId: row.id,
      companyName: row.name,
      employeeCount: row.employee_count,
      steps,
      providers: {
        jobber: providerState(config.jobber, jobber),
        quickbooks: providerState(config.quickbooks, quickbooks),
        whatsapp: {
          configured: config.whatsapp,
          phoneNumber: row.whatsapp_number,
        },
      },
      workerCount,
      completed: completedAt !== null || allResolved,
      completedAt,
    };
  }
}
