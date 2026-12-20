const SILENT_BOOT_FLAGS = new Set([
  '--tray-boot',
  '--hidden',
  '--startup',
  '--minimized',
]);

/**
 * Checks whether a process argv array includes a silent background boot switch.
 */
export function hasSilentBootFlag(argv: readonly string[]): boolean {
  for (const raw of argv) {
    if (typeof raw !== 'string') continue;
    const normalized = raw.trim().toLowerCase();
    if (SILENT_BOOT_FLAGS.has(normalized)) {
      return true;
    }
  }
  return false;
}

/**
 * Determines whether a second-instance activation should restore/focus the main window.
 * Duplicate Windows startup Run launches carry silent boot switches (`--tray-boot`, etc.)
 * and must NEVER force a silently booted tray instance onto the desktop.
 */
export function shouldShowWindowOnSecondInstance(
  commandLine: readonly string[]
): boolean {
  let hasForceShow = false;
  for (const raw of commandLine) {
    if (typeof raw !== 'string') continue;
    if (raw.trim().toLowerCase() === '--show-window') {
      hasForceShow = true;
      break;
    }
  }
  if (hasForceShow) return true;
  return !hasSilentBootFlag(commandLine);
}

/**
 * Extracts only safe CLI switch flags (`--flag` / `-flag`) without filesystem paths,
 * URLs, or secrets for diagnostic logs.
 */
export function sanitizeBootFlags(argv: readonly string[]): string[] {
  const flags: string[] = [];
  for (const raw of argv.slice(1)) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed.startsWith('-')) continue;
    const eqIdx = trimmed.indexOf('=');
    const key = eqIdx >= 0 ? `${trimmed.slice(0, eqIdx)}=...` : trimmed;
    flags.push(key.slice(0, 64));
  }
  return flags;
}
