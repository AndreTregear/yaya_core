import { generateDEK, generateSalt, encryptDEK, decryptDEK, deriveKEK } from './envelope.js';
import { cacheDEK } from './key-cache.js';

/**
 * DB adapter interface for tenant key operations.
 * Consumers must provide this to interact with their specific database.
 */
export interface TenantKeysDB {
  upsertKeyRecord(
    tenantId: string,
    encryptedDek: Buffer,
    salt: Buffer,
    nonce: Buffer,
  ): Promise<void>;
  getKeyRecord(tenantId: string): Promise<{
    encrypted_dek: Buffer;
    dek_salt: Buffer;
    dek_nonce: Buffer;
    key_version: number;
  } | null>;
}

let dbAdapter: TenantKeysDB | null = null;

/**
 * Set the database adapter for tenant key operations.
 * Must be called before using provisionTenantKeys() or unlockTenantKeys().
 */
export function setTenantKeysDB(adapter: TenantKeysDB): void {
  dbAdapter = adapter;
}

/**
 * Provision encryption keys for a new tenant.
 * Called during registration. The DEK is encrypted with a KEK derived from the password.
 */
export async function provisionTenantKeys(tenantId: string, password: string): Promise<void> {
  if (!dbAdapter) {
    throw new Error('Tenant keys DB adapter not configured. Call setTenantKeysDB() first.');
  }

  const salt = generateSalt();
  const kek = await deriveKEK(password, salt);
  const dek = generateDEK();
  const { encryptedDek, nonce } = encryptDEK(dek, kek);

  await dbAdapter.upsertKeyRecord(tenantId, encryptedDek, salt, nonce);

  // Cache the DEK for immediate use
  await cacheDEK(tenantId, dek);

  // Zero out sensitive material
  kek.fill(0);
  dek.fill(0);
}

/**
 * Unlock a tenant's DEK using their password.
 * Called on login. Derives KEK, decrypts DEK, caches for the session.
 */
export async function unlockTenantKeys(tenantId: string, password: string): Promise<boolean> {
  if (!dbAdapter) {
    throw new Error('Tenant keys DB adapter not configured. Call setTenantKeysDB() first.');
  }

  const record = await dbAdapter.getKeyRecord(tenantId);

  if (!record) {
    return false;
  }

  try {
    const kek = await deriveKEK(password, record.dek_salt);
    const dek = decryptDEK(record.encrypted_dek, record.dek_nonce, kek);

    // Cache the DEK for the session
    await cacheDEK(tenantId, dek);

    // Zero out sensitive material
    kek.fill(0);
    dek.fill(0);

    return true;
  } catch {
    return false;
  }
}
