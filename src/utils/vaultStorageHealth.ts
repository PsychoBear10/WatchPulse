import { DvrSettings } from '../types/models';

export interface VaultStorageHealth {
  reminderEnabled: boolean;
  warningPct: number;
  criticalPct: number;
  snoozeHours: number;
  capBytes: number;
  capRemainingBytes: number;
  capRemainingPct: number | null;
  diskRemainingPct: number | null;
  lowestRemainingPct: number | null;
  triggerSource: 'vault_cap' | 'disk_free' | null;
  isWarning: boolean;
  isCritical: boolean;
}

const GB_BYTES = 1024 ** 3;

/**
 * Evaluates Vault capacity & physical disk free headroom against configurable
 * low-storage cloud backup warning/critical percentage thresholds.
 */
export function evaluateVaultStorageHealth(params: {
  vaultBytesUsed: number;
  freeDiskBytes: number;
  totalDiskBytes?: number;
  dvrSettings?: Partial<DvrSettings>;
}): VaultStorageHealth {
  const cfg = params.dvrSettings || {};
  const reminderEnabled = cfg.backupReminderEnabled !== false;
  const warningPct =
    typeof cfg.backupWarningPct === 'number' && Number.isFinite(cfg.backupWarningPct)
      ? Math.min(50, Math.max(1, cfg.backupWarningPct))
      : 10;
  const rawCriticalPct =
    typeof cfg.backupCriticalPct === 'number' && Number.isFinite(cfg.backupCriticalPct)
      ? Math.min(25, Math.max(0, cfg.backupCriticalPct))
      : 3;
  const criticalPct = Math.min(rawCriticalPct, warningPct);
  const snoozeHours =
    typeof cfg.backupSnoozeHours === 'number' && Number.isFinite(cfg.backupSnoozeHours)
      ? Math.min(168, Math.max(1, cfg.backupSnoozeHours))
      : 24;

  const maxVaultGb =
    typeof cfg.maxVaultSizeGb === 'number' && Number.isFinite(cfg.maxVaultSizeGb)
      ? Math.max(0, cfg.maxVaultSizeGb)
      : 150;
  const capBytes = maxVaultGb > 0 ? maxVaultGb * GB_BYTES : 0;
  const capRemainingBytes = capBytes > 0 ? Math.max(0, capBytes - params.vaultBytesUsed) : 0;
  const capRemainingPct =
    capBytes > 0
      ? Math.round(Math.max(0, Math.min(100, (capRemainingBytes / capBytes) * 100)) * 10) / 10
      : null;

  const totalDiskBytes = params.totalDiskBytes || 0;
  const diskRemainingPct =
    totalDiskBytes > 0 && params.freeDiskBytes >= 0
      ? Math.round(Math.max(0, Math.min(100, (params.freeDiskBytes / totalDiskBytes) * 100)) * 10) /
        10
      : null;

  let lowestRemainingPct: number | null = null;
  let triggerSource: 'vault_cap' | 'disk_free' | null = null;
  if (capRemainingPct !== null && diskRemainingPct !== null) {
    if (capRemainingPct <= diskRemainingPct) {
      lowestRemainingPct = capRemainingPct;
      triggerSource = 'vault_cap';
    } else {
      lowestRemainingPct = diskRemainingPct;
      triggerSource = 'disk_free';
    }
  } else if (capRemainingPct !== null) {
    lowestRemainingPct = capRemainingPct;
    triggerSource = 'vault_cap';
  } else if (diskRemainingPct !== null) {
    lowestRemainingPct = diskRemainingPct;
    triggerSource = 'disk_free';
  }

  const isCritical =
    reminderEnabled &&
    criticalPct > 0 &&
    lowestRemainingPct !== null &&
    lowestRemainingPct <= criticalPct;
  const isWarning =
    reminderEnabled &&
    lowestRemainingPct !== null &&
    (lowestRemainingPct <= warningPct || isCritical);

  return {
    reminderEnabled,
    warningPct,
    criticalPct,
    snoozeHours,
    capBytes,
    capRemainingBytes,
    capRemainingPct,
    diskRemainingPct,
    lowestRemainingPct,
    triggerSource,
    isWarning,
    isCritical,
  };
}
