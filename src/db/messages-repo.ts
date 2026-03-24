/**
 * Message logging — stores all inbound/outbound messages.
 * Generic version: no encryption (consumers can wrap with their own crypto middleware).
 */
import { query, queryOne } from './pool.js';

// ── Log a message ──

export async function logMessage(msg: {
  tenantId: string;
  channel: string;
  jid: string;
  pushName: string | null;
  direction: 'incoming' | 'outgoing';
  body: string;
  timestamp: string;
}): Promise<void> {
  await query(
    `INSERT INTO message_log (tenant_id, channel, jid, push_name, direction, body, timestamp)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [msg.tenantId, msg.channel, msg.jid, msg.pushName, msg.direction, msg.body, msg.timestamp],
  );
}

// ── Counts ──

export async function getMessageCountForTenant(
  tenantId: string,
  direction: 'incoming' | 'outgoing' = 'outgoing',
  since?: string,
): Promise<number> {
  if (since) {
    const result = await queryOne<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM message_log WHERE tenant_id = $1 AND direction = $2 AND timestamp >= $3',
      [tenantId, direction, since],
    );
    return Number(result?.count ?? 0);
  }
  const result = await queryOne<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM message_log WHERE tenant_id = $1 AND direction = $2 AND timestamp >= date_trunc('month', now())`,
    [tenantId, direction],
  );
  return Number(result?.count ?? 0);
}

// ── Conversation list ──

export async function getConversationList(
  tenantId: string,
  limit: number,
  offset: number,
): Promise<{
  conversations: Array<{
    jid: string;
    lastMessage: string;
    lastMessageDirection: string;
    lastMessageAt: string;
  }>;
  total: number;
}> {
  const countResult = await queryOne<{ count: string }>(
    'SELECT COUNT(DISTINCT jid)::text AS count FROM message_log WHERE tenant_id = $1',
    [tenantId],
  );
  const total = Number(countResult?.count ?? 0);

  const rows = await query(
    `WITH latest AS (
       SELECT DISTINCT ON (jid)
         jid,
         body AS last_message,
         direction AS last_message_direction,
         timestamp AS last_message_at
       FROM message_log
       WHERE tenant_id = $1
       ORDER BY jid, timestamp DESC
     )
     SELECT * FROM latest
     ORDER BY last_message_at DESC
     LIMIT $2 OFFSET $3`,
    [tenantId, limit, offset],
  );

  const conversations = (rows.rows ?? []).map((r: any) => ({
    jid: r.jid,
    lastMessage: r.last_message,
    lastMessageDirection: r.last_message_direction,
    lastMessageAt: r.last_message_at,
  }));

  return { conversations, total };
}

// ── Conversation messages ──

export async function getConversationMessages(
  tenantId: string,
  jid: string,
  limit: number,
  offset: number,
): Promise<{
  messages: Array<{
    id: number;
    direction: string;
    body: string;
    timestamp: string;
    pushName: string | null;
  }>;
  total: number;
}> {
  const countResult = await queryOne<{ count: string }>(
    'SELECT COUNT(*)::text AS count FROM message_log WHERE tenant_id = $1 AND jid = $2',
    [tenantId, jid],
  );
  const total = Number(countResult?.count ?? 0);

  const msgRows = await query(
    `SELECT id, direction, body, timestamp, push_name
     FROM message_log
     WHERE tenant_id = $1 AND jid = $2
     ORDER BY timestamp DESC
     LIMIT $3 OFFSET $4`,
    [tenantId, jid, limit, offset],
  );

  const messages = (msgRows.rows ?? []).map((r: any) => ({
    id: r.id,
    direction: r.direction,
    body: r.body,
    timestamp: r.timestamp,
    pushName: r.push_name,
  }));

  return { messages, total };
}

// ── Conversation history (for AI context) ──

export async function getConversationHistory(
  tenantId: string,
  jid: string,
  limit: number = 10,
): Promise<Array<{ direction: 'incoming' | 'outgoing'; body: string; timestamp: string }>> {
  const result = await query(
    `SELECT direction, body, timestamp
     FROM message_log
     WHERE tenant_id = $1 AND jid = $2
     ORDER BY timestamp DESC
     LIMIT $3`,
    [tenantId, jid, limit],
  );

  return (result.rows ?? [])
    .map((r: any) => ({
      direction: r.direction as 'incoming' | 'outgoing',
      body: r.body as string,
      timestamp: r.timestamp as string,
    }))
    .reverse();
}

// ── Recent messages by tenant ──

export async function getMessagesByTenant(
  tenantId: string,
  limit: number = 50,
  offset: number = 0,
): Promise<{ messages: Array<Record<string, unknown>>; total: number }> {
  const countResult = await queryOne<{ count: string }>(
    'SELECT COUNT(*)::text AS count FROM message_log WHERE tenant_id = $1',
    [tenantId],
  );
  const total = Number(countResult?.count ?? 0);

  const result = await query(
    `SELECT * FROM message_log WHERE tenant_id = $1 ORDER BY timestamp DESC LIMIT $2 OFFSET $3`,
    [tenantId, limit, offset],
  );

  return { messages: result.rows as Record<string, unknown>[], total };
}

// ── Mark as read ──

export async function markConversationAsRead(tenantId: string, jid: string): Promise<void> {
  await query(
    `INSERT INTO conversation_reads (tenant_id, jid, last_read_at, updated_at)
     VALUES ($1, $2, now(), now())
     ON CONFLICT (tenant_id, jid)
     DO UPDATE SET last_read_at = now(), updated_at = now()`,
    [tenantId, jid],
  );
}
