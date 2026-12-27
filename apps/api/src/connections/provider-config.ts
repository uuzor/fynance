/**
 * Which providers have server-side credentials. Onboarding and connections
 * screens use this to explain what can be connected from this deployment
 * instead of surfacing opaque OAuth failures.
 */
export interface ProviderConfig {
  jobber: boolean;
  quickbooks: boolean;
  whatsapp: boolean;
  sms: boolean;
}

function has(env: NodeJS.ProcessEnv, ...names: string[]): boolean {
  return names.every((name) => Boolean(env[name]?.trim()));
}

export function providerConfig(env: NodeJS.ProcessEnv = process.env): ProviderConfig {
  const quickbooksClient = env.QBO_CLIENT_ID?.trim() || env.QUICKBOOKS_CLIENT_ID?.trim();
  const quickbooksSecret =
    env.QBO_CLIENT_SECRET?.trim() || env.QUICKBOOKS_CLIENT_SECRET?.trim();
  return {
    jobber: has(env, 'JOBBER_CLIENT_ID', 'JOBBER_CLIENT_SECRET'),
    quickbooks: Boolean(quickbooksClient && quickbooksSecret),
    whatsapp: has(env, 'WHATSAPP_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_APP_SECRET'),
    sms: has(env, 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER'),
  };
}
