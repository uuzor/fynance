export interface ExtractedLine {
  description: string;
  quantity?: number;
  amountCents: number;
}

export interface ExtractionResult {
  vendorName?: string;
  totalCents?: number;
  incurredOn?: string;
  currency?: string;
  lines: ExtractedLine[];
  confidence: number;
  model: string;
}

export interface ReceiptExtractor {
  extract(input: { bytes: Buffer; contentType: string }): Promise<ExtractionResult | null>;
}

export const RECEIPT_EXTRACTOR = Symbol('RECEIPT_EXTRACTOR');

/**
 * Default extractor until an OCR or vision model is wired in. Returning null
 * means "ask the worker for the total", which keeps the channel usable on day
 * one and keeps extraction honest: it never invents a number.
 */
export class NoopReceiptExtractor implements ReceiptExtractor {
  async extract(): Promise<ExtractionResult | null> {
    return null;
  }
}
