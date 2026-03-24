/**
 * Generic tenant CRUD operations.
 * Works with a simple `tenants` table. Consumers can extend with domain-specific fields.
 */
import crypto from 'node:crypto';
import { query, queryOne } from './pool.js';
import { logger } from '../shared/logger.js';
import type { Tenant, CreateTenantInput, TenantSettings } from '../shared/types.js';

// ── Create ──

export async function createTenant(input: CreateTenantInput): Promise<Tenant> {
  const apiKey = crypto.randomBytes(32).toString('hex');
  const result = await queryOne<Record<string, unknown>>(
    `INSERT INTO tenants (name, slug, phone, api_key, status, settings, updated_at)
     VALUES ($1, $2, $3, $4, 'active', $5, now())
     RETURNING *`,
    [input.name, input.slug, input.phone ?? null, apiKey, JSON.stringify(input.settings ?? {})],
  );

  if (!result) throw new Error('Failed to create tenant');

  const tenant = mapRow(result);

  // Create default settings and session rows
  await query(
    `INSERT INTO settings (tenant_id, key, value) VALUES ($1, 'system_prompt', ''), ($1, 'ai_enabled', '1')
     ON CONFLICT DO NOTHING`,
    [tenant.id],
  );
  await query(
    `INSERT INTO tenant_sessions (tenant_id) VALUES ($1) ON CONFLICT DO NOTHING`,
    [tenant.id],
  );

  logger.info({ tenantId: tenant.id, name: tenant.name }, 'Tenant created');
  return tenant;
}

// ── Read ──

export async function getTenantById(id: string): Promise<Tenant | null> {
  const row = await queryOne<Record<string, unknown>>('SELECT * FROM tenants WHERE id = $1', [id]);
  return row ? mapRow(row) : null;
}

export async function getTenantBySlug(slug: string): Promise<Tenant | null> {
  const row = await queryOne<Record<string, unknown>>('SELECT * FROM tenants WHERE slug = $1', [slug]);
  return row ? mapRow(row) : null;
}

export async function getTenantByApiKey(apiKey: string): Promise<Tenant | null> {
  const row = await queryOne<Record<string, unknown>>('SELECT * FROM tenants WHERE api_key = $1', [apiKey]);
  return row ? mapRow(row) : null;
}

export async function getActiveTenants(): Promise<Tenant[]> {
  const result = await query<Record<string, unknown>>(
    `SELECT * FROM tenants WHERE status = 'active' ORDER BY created_at DESC`,
  );
  return result.rows.map(mapRow);
}

export async function getAllTenants(): Promise<Tenant[]> {
  const result = await query<Record<string, unknown>>('SELECT * FROM tenants ORDER BY created_at DESC');
  return result.rows.map(mapRow);
}

// ── Update ──

export async function updateTenant(
  id: string,
  updates: { name?: string; settings?: TenantSettings; phone?: string; status?: string },
): Promise<Tenant | null> {
  const sets: string[] = [];
  const params: unknown[] = [];
  let idx = 1;

  if (updates.name !== undefined) {
    sets.push(`name = $${idx++}`);
    params.push(updates.name);
  }
  if (updates.phone !== undefined) {
    sets.push(`phone = $${idx++}`);
    params.push(updates.phone);
  }
  if (updates.status !== undefined) {
    sets.push(`status = $${idx++}`);
    params.push(updates.status);
  }
  if (updates.settings !== undefined) {
    // Merge with existing settings
    const existing = await getTenantById(id);
    if (!existing) return null;
    sets.push(`settings = $${idx++}`);
    params.push(JSON.stringify({ ...existing.settings, ...updates.settings }));
  }

  if (sets.length === 0) return getTenantById(id);

  sets.push('updated_at = now()');
  params.push(id);

  const row = await queryOne<Record<string, unknown>>(
    `UPDATE tenants SET ${sets.join(', ')} WHERE id = $${idx} RETURNING *`,
    params,
  );
  return row ? mapRow(row) : null;
}

export async function updateTenantStatus(
  id: string,
  status: 'active' | 'paused' | 'inactive',
): Promise<Tenant | null> {
  return updateTenant(id, { status });
}

// ── Delete ──

export async function deleteTenant(id: string): Promise<boolean> {
  const result = await query("UPDATE tenants SET status = 'inactive', updated_at = now() WHERE id = $1", [id]);
  return (result.rowCount ?? 0) > 0;
}

// ── API Key ──

export async function rotateApiKey(id: string): Promise<Tenant | null> {
  const newKey = crypto.randomBytes(32).toString('hex');
  const row = await queryOne<Record<string, unknown>>(
    'UPDATE tenants SET api_key = $1, updated_at = now() WHERE id = $2 RETURNING *',
    [newKey, id],
  );
  return row ? mapRow(row) : null;
}

// ── Row mapper ──

function mapRow(row: Record<string, unknown>): Tenant {
  return {
    id: row.id as string,
    name: row.name as string,
    slug: row.slug as string,
    phone: (row.phone as string) ?? null,
    apiKey: row.api_key as string | undefined,
    status: row.status as string,
    settings: (typeof row.settings === 'string' ? JSON.parse(row.settings) : row.settings ?? {}) as TenantSettings,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at ?? ''),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at ?? ''),
  };
}
