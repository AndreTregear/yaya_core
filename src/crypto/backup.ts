import crypto from 'node:crypto';

/**
 * DB adapter interface for backup operations.
 * Consumers must provide this to interact with their specific database.
 */
export interface BackupDB {
  getKeyRecord(tenantId: string): Promise<{
    encrypted_dek: Buffer;
    dek_salt: Buffer;
    dek_nonce: Buffer;
    key_version: number;
  } | null>;
  upsertKeyRecord(
    tenantId: string,
    encryptedDek: Buffer,
    salt: Buffer,
    nonce: Buffer,
    keyVersion: number,
  ): Promise<void>;
}

let dbAdapter: BackupDB | null = null;

/**
 * Set the database adapter for backup operations.
 * Must be called before using createRecoveryBackup() or recoverFromBackup().
 */
export function setBackupDB(adapter: BackupDB): void {
  dbAdapter = adapter;
}

/**
 * Backup envelope format (binary):
 *   [4 bytes] version (uint32 BE) = 1
 *   [4 bytes] encrypted payload length
 *   [N bytes] encrypted payload (RSA-OAEP wrapped)
 *   [4 bytes] key_version (uint32 BE)
 *   [16 bytes] tenant_id as raw UUID bytes
 */
const BACKUP_VERSION = 1;

/**
 * Create a recovery backup for a tenant.
 *
 * The backup contains the key materials encrypted with a recovery RSA public key.
 * Recovery requires:
 * 1. Platform admin action
 * 2. User identity verification
 * 3. The recovery private key
 */
export async function createRecoveryBackup(
  tenantId: string,
  recoveryPublicKey: string,
): Promise<Buffer> {
  if (!dbAdapter) {
    throw new Error('Backup DB adapter not configured. Call setBackupDB() first.');
  }

  const record = await dbAdapter.getKeyRecord(tenantId);

  if (!record) {
    throw new Error('No encryption keys found for tenant');
  }

  // Encrypt salt + nonce + encrypted_dek so we can restore the full record
  const payload = Buffer.concat([
    record.dek_salt,      // 16 bytes
    record.dek_nonce,     // 12 bytes
    record.encrypted_dek, // variable (32 + 16 auth tag = 48 bytes)
  ]);

  const encryptedPayload = crypto.publicEncrypt(
    {
      key: recoveryPublicKey,
      padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: 'sha256',
    },
    payload,
  );

  // Build backup envelope
  const versionBuf = Buffer.alloc(4);
  versionBuf.writeUInt32BE(BACKUP_VERSION, 0);

  const encLenBuf = Buffer.alloc(4);
  encLenBuf.writeUInt32BE(encryptedPayload.length, 0);

  const keyVersionBuf = Buffer.alloc(4);
  keyVersionBuf.writeUInt32BE(record.key_version, 0);

  // Convert UUID string to 16 bytes
  const uuidBytes = Buffer.from(tenantId.replace(/-/g, ''), 'hex');

  return Buffer.concat([versionBuf, encLenBuf, encryptedPayload, keyVersionBuf, uuidBytes]);
}

/**
 * Recover a tenant's encryption keys from a backup.
 *
 * Decrypts the backup with the recovery private key and restores
 * the encryption key record to the database.
 */
export async function recoverFromBackup(
  tenantId: string,
  backup: Buffer,
  recoveryPrivateKey: string,
): Promise<boolean> {
  if (!dbAdapter) {
    throw new Error('Backup DB adapter not configured. Call setBackupDB() first.');
  }

  try {
    // Parse backup envelope
    const version = backup.readUInt32BE(0);
    if (version !== BACKUP_VERSION) {
      throw new Error(`Unsupported backup version: ${version}`);
    }

    const encLen = backup.readUInt32BE(4);
    const encryptedPayload = backup.subarray(8, 8 + encLen);
    const keyVersion = backup.readUInt32BE(8 + encLen);
    const uuidBytes = backup.subarray(8 + encLen + 4, 8 + encLen + 4 + 16);

    // Verify tenant ID matches
    const backupTenantId = [
      uuidBytes.subarray(0, 4).toString('hex'),
      uuidBytes.subarray(4, 6).toString('hex'),
      uuidBytes.subarray(6, 8).toString('hex'),
      uuidBytes.subarray(8, 10).toString('hex'),
      uuidBytes.subarray(10, 16).toString('hex'),
    ].join('-');

    if (backupTenantId !== tenantId) {
      throw new Error('Backup tenant ID does not match');
    }

    // Decrypt payload with recovery private key
    const payload = crypto.privateDecrypt(
      {
        key: recoveryPrivateKey,
        padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: 'sha256',
      },
      encryptedPayload,
    );

    // Extract components: salt(16) + nonce(12) + encrypted_dek(remainder)
    const oldSalt = payload.subarray(0, 16);
    const oldNonce = payload.subarray(16, 28);
    const oldEncryptedDek = payload.subarray(28);

    // Restore the encryption key record
    await dbAdapter.upsertKeyRecord(tenantId, oldEncryptedDek, oldSalt, oldNonce, keyVersion);

    return true;
  } catch {
    return false;
  }
}
