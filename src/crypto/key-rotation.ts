import { deriveKEK, generateSalt, encryptDEK, decryptDEK } from './envelope.js';
import { cacheDEK } from './key-cache.js';

/**
 * DB adapter interface for key rotation operations.
 * Consumers must provide this to interact with their specific database.
 */
export interface KeyRotationDB {
  getKeyRecord(tenantId: string): Promise<{
    encrypted_dek: Buffer;
    dek_salt: Buffer;
    dek_nonce: Buffer;
    key_version: number;
  } | null>;
  updateKeyRecord(
    tenantId: string,
    encryptedDek: Buffer,
    salt: Buffer,
    nonce: Buffer,
  ): Promise<void>;
}

let dbAdapter: KeyRotationDB | null = null;

/**
 * Set the database adapter for key rotation.
 * Must be called before using rotateKEK().
 */
export function setKeyRotationDB(adapter: KeyRotationDB): void {
  dbAdapter = adapter;
}

/**
 * Key Rotation — allows changing the tenant's password without
 * re-encrypting every field in the database.
 *
 * How it works:
 * 1. Derive old KEK from old password
 * 2. Decrypt DEK with old KEK
 * 3. Derive new KEK from new password
 * 4. Re-encrypt DEK with new KEK
 * 5. Store new encrypted DEK + new salt + new nonce
 *
 * The DEK itself never changes — only how it's wrapped.
 * All encrypted data remains valid.
 */
export async function rotateKEK(
  tenantId: string,
  oldPassword: string,
  newPassword: string,
): Promise<boolean> {
  if (!dbAdapter) {
    throw new Error('Key rotation DB adapter not configured. Call setKeyRotationDB() first.');
  }

  const record = await dbAdapter.getKeyRecord(tenantId);

  if (!record) {
    return false;
  }

  try {
    // Step 1-2: Derive old KEK and decrypt DEK
    const oldKEK = await deriveKEK(oldPassword, record.dek_salt);
    const dek = decryptDEK(record.encrypted_dek, record.dek_nonce, oldKEK);

    // Step 3-4: Derive new KEK and re-encrypt DEK
    const newSalt = generateSalt();
    const newKEK = await deriveKEK(newPassword, newSalt);
    const { encryptedDek: newEncryptedDek, nonce: newNonce } = encryptDEK(dek, newKEK);

    // Step 5: Store new wrapped DEK
    await dbAdapter.updateKeyRecord(tenantId, newEncryptedDek, newSalt, newNonce);

    // Re-cache the DEK so the session continues working
    await cacheDEK(tenantId, dek);

    // Zero out sensitive material
    oldKEK.fill(0);
    newKEK.fill(0);
    dek.fill(0);

    return true;
  } catch {
    return false;
  }
}
