import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { toE164 } from '../channels/phone.js';
import { providerConfig } from '../connections/provider-config.js';
import { ConvexService } from '../db/convex.service.js';
import {
  isOnboardingStep,
  ONBOARDING_STEPS,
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

@Injectable()
export class OnboardingService {
  constructor(private readonly convex: ConvexService) {}

  private config() {
    const config = providerConfig();
    return {
      jobberConfigured: config.jobber,
      quickbooksConfigured: config.quickbooks,
      whatsappConfigured: config.whatsapp,
    };
  }

  async get(orgId: string): Promise<OnboardingState> {
    return await this.convex.query<OnboardingState>('onboarding:getState', {
      orgId,
      ...this.config(),
    });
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

    const args: Record<string, unknown> = {
      orgId,
      ...this.config(),
    };
    if (companyName !== undefined) args.companyName = companyName;
    if (employeeCount !== undefined) args.employeeCount = employeeCount;
    return await this.convex.mutation<OnboardingState>('onboarding:saveCompany', args);
  }

  async skipStep(orgId: string, rawStep: unknown): Promise<OnboardingState> {
    if (!isOnboardingStep(rawStep)) {
      throw new BadRequestException(
        `step must be one of ${ONBOARDING_STEPS.join(', ')}`,
      );
    }
    return await this.convex.mutation<OnboardingState>('onboarding:skipStep', {
      orgId,
      step: rawStep,
      ...this.config(),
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

    return await this.convex.mutation<OnboardingState>('onboarding:connectWhatsApp', {
      orgId,
      phoneNumber: phoneNumber ?? null,
      ...this.config(),
    });
  }

  /** Skip whatever is left and enter the workbench. */
  async complete(orgId: string): Promise<OnboardingState> {
    return await this.convex.mutation<OnboardingState>('onboarding:complete', {
      orgId,
      ...this.config(),
    });
  }
}
