/**
 * Training Data Export — export conversation pairs from warehouse for AI training.
 *
 * Generic version: uses injected DB queries and storage backend.
 * No hardcoded table schemas or S3 dependencies.
 */

import crypto from 'node:crypto';

// ── Types ──

export interface ConversationPair {
  input: string;
  output: string;
  metadata: Record<string, string>;
}

export interface ExportOptions {
  /** Tenant ID to export data for. */
  tenantId: string;
  /** Output format. */
  format: 'jsonl' | 'csv';
  /** Start date filter (ISO string). */
  dateFrom?: string;
  /** End date filter (ISO string). */
  dateTo?: string;
  /** Whether to anonymize PII. Default: true */
  anonymize?: boolean;
}

export interface ExportResult {
  /** Content of the export (JSONL or CSV string). */
  content: string;
  /** MIME type of the content. */
  contentType: string;
  /** Number of conversation pairs exported. */
  rowCount: number;
}

export interface TrainingExportDB {
  /** Query conversation pairs for a tenant within a date range. */
  getConversationPairs(
    tenantId: string,
    dateFrom?: string,
    dateTo?: string,
  ): Promise<Array<{ input: string; output: string; channel?: string; timestamp?: string }>>;
}

export interface StorageBackend {
  /** Upload export content and return a download URL. */
  upload(key: string, content: Buffer, contentType: string): Promise<string>;
}

// ── Utilities ──

/** Hash a value for anonymization. */
function anonymizeValue(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex').substring(0, 12);
}

/** Strip common PII patterns from text. */
function scrubPII(text: string): string {
  return text
    // Phone numbers (E.164 and common formats)
    .replace(/\+?\d{10,15}/g, '[PHONE]')
    // Email addresses
    .replace(/[\w.-]+@[\w.-]+\.\w+/g, '[EMAIL]');
}

// ── Export Functions ──

/**
 * Export conversation pairs for training.
 * Returns the formatted content directly (caller handles storage).
 */
export async function exportTrainingData(
  db: TrainingExportDB,
  opts: ExportOptions,
): Promise<ExportResult> {
  const { tenantId, format, dateFrom, dateTo, anonymize: shouldAnonymize = true } = opts;

  const rawPairs = await db.getConversationPairs(tenantId, dateFrom, dateTo);

  const pairs: ConversationPair[] = rawPairs.map((row) => ({
    input: shouldAnonymize ? scrubPII(row.input) : row.input,
    output: shouldAnonymize ? scrubPII(row.output) : row.output,
    metadata: {
      tenant: shouldAnonymize ? anonymizeValue(tenantId) : tenantId,
      channel: row.channel || 'unknown',
      timestamp: row.timestamp || new Date().toISOString(),
      interaction_type: 'conversation',
    },
  }));

  let content: string;
  let contentType: string;

  if (format === 'jsonl') {
    content = pairs.map((p) => JSON.stringify(p)).join('\n');
    contentType = 'application/jsonl';
  } else {
    const header = 'input,output,channel,timestamp';
    const rows = pairs.map((p) =>
      `"${p.input.replace(/"/g, '""')}","${p.output.replace(/"/g, '""')}","${p.metadata.channel}","${p.metadata.timestamp}"`,
    );
    content = [header, ...rows].join('\n');
    contentType = 'text/csv';
  }

  return { content, contentType, rowCount: pairs.length };
}

/**
 * Export and upload training data to a storage backend.
 * Returns the download URL and row count.
 */
export async function exportAndUpload(
  db: TrainingExportDB,
  storage: StorageBackend,
  opts: ExportOptions,
): Promise<{ url: string; rowCount: number; key: string }> {
  const result = await exportTrainingData(db, opts);

  const ext = opts.format === 'jsonl' ? 'jsonl' : 'csv';
  const key = `${opts.tenantId}/training/${Date.now()}.${ext}`;

  const url = await storage.upload(key, Buffer.from(result.content, 'utf-8'), result.contentType);

  return { url, rowCount: result.rowCount, key };
}
