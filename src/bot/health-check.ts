/**
 * HealthCheckService — monitors all tenant workers periodically.
 * Detects dead workers and attempts recovery.
 *
 * Generic: works with any TenantManager instance.
 */
import type { TenantManager, TenantManagerLogger } from './tenant-manager.js';

const CHECK_INTERVAL_MS = 30_000; // 30 seconds
// Cooldown between respawn attempts per tenant to avoid hammering on persistent failures
const RESPAWN_COOLDOWN_MS = 60_000; // 1 minute minimum between respawns

export interface HealthCheckOptions {
  tenantManager: TenantManager;
  logger?: TenantManagerLogger;
  /** Optional event emitter for health alerts */
  onHealthAlert?: (tenantId: string, message: string) => void;
  /** Check interval in ms (default: 30_000) */
  checkIntervalMs?: number;
  /** Respawn cooldown in ms (default: 60_000) */
  respawnCooldownMs?: number;
}

const noopLogger: TenantManagerLogger = {
  info() {}, warn() {}, debug() {}, error() {},
};

export class HealthCheckService {
  private interval: ReturnType<typeof setInterval> | null = null;
  private lastRespawn = new Map<string, number>();
  private options: HealthCheckOptions;
  private log: TenantManagerLogger;

  constructor(options: HealthCheckOptions) {
    this.options = options;
    this.log = options.logger || noopLogger;
  }

  start(): void {
    if (this.interval) return;

    const checkMs = this.options.checkIntervalMs ?? CHECK_INTERVAL_MS;
    const cooldownMs = this.options.respawnCooldownMs ?? RESPAWN_COOLDOWN_MS;

    this.interval = setInterval(async () => {
      const bridges = this.options.tenantManager.getAllBridges();

      for (const [tenantId, bridge] of bridges) {
        if (!bridge.isRunning()) continue;

        if (!bridge.isAlive()) {
          const now = Date.now();
          const last = this.lastRespawn.get(tenantId) ?? 0;
          if (now - last < cooldownMs) continue; // Still in cooldown

          this.log.warn({ tenantId }, 'Health check: worker appears dead, attempting respawn');
          this.options.onHealthAlert?.(tenantId, 'Worker unresponsive, respawning');
          this.lastRespawn.set(tenantId, now);

          try {
            await this.options.tenantManager.stopTenant(tenantId);
            await this.options.tenantManager.startTenant(tenantId);
            this.log.info({ tenantId }, 'Health check: tenant respawned successfully');
          } catch (err) {
            this.log.error({ tenantId, err: err as Record<string, unknown> }, 'Health check: respawn failed, will retry next cycle');
          }
        } else {
          // Worker is healthy — clear cooldown
          this.lastRespawn.delete(tenantId);
        }
      }
    }, checkMs);

    this.log.info('Health check service started');
  }

  stop(): void {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
      this.log.info('Health check service stopped');
    }
  }
}
