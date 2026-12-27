export interface QuickBooksCapabilities {
  readPurchases: boolean;
  writeExpenses: boolean;
  attachReceipts: boolean;
}

/**
 * QuickBooks API access is opt-in. Without live sandbox/production credentials
 * the adapter serves seeded local reads and never calls Intuit.
 */
export function quickBooksLiveEnabled(): boolean {
  return process.env.QBO_LIVE_ENABLED === 'true';
}

/**
 * Connection capability flags are written by OAuth/probe setup. Both the
 * camelCase shape from the seed/docs and the snake_case shape from the
 * architecture note are accepted; an absent flag keeps the adapter read-only
 * only for writes that are explicitly disabled.
 */
export function resolveQuickBooksCapabilities(
  raw: unknown,
): QuickBooksCapabilities {
  const value =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const readFlag =
    value.expenses ?? value.read_purchases ?? value.readPurchases;
  const writeFlag =
    value.expenseWrite ?? value.write_expense ?? value.writeExpenses;
  const attachFlag =
    value.receiptAttach ?? value.attach_receipt ?? value.attachReceipts;
  return {
    readPurchases: readFlag !== false,
    writeExpenses: writeFlag !== false,
    attachReceipts: attachFlag !== false,
  };
}
