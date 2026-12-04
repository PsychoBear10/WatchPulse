const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

function findRceditBinary() {
  const repoLocal = [
    path.join(__dirname, '..', 'node_modules', 'rcedit', 'bin', 'rcedit-x64.exe'),
    path.join(__dirname, '..', 'node_modules', 'electron-winstaller', 'vendor', 'rcedit.exe'),
  ];
  for (const p of repoLocal) {
    if (fs.existsSync(p)) return p;
  }

  const localAppData = process.env.LOCALAPPDATA || '';
  const winCodeSignDir = path.join(localAppData, 'electron-builder', 'Cache', 'winCodeSign');
  if (fs.existsSync(winCodeSignDir)) {
    for (const sub of fs.readdirSync(winCodeSignDir)) {
      const candidate = path.join(winCodeSignDir, sub, 'rcedit-x64.exe');
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

/**
 * Stamps WatchPulse icon & Windows PE version metadata into WatchPulse.exe cleanly
 * without triggering electron-builder's winCodeSign macOS symlink extraction bug on Windows.
 */
exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;

  const pkg = JSON.parse(
    fs.readFileSync(path.join(context.packager.projectDir, 'package.json'), 'utf8')
  );
  const exeName = `${context.packager.appInfo.productFilename || 'WatchPulse'}.exe`;
  const exePath = path.join(context.appOutDir, exeName);
  const icoPath = path.join(context.packager.projectDir, 'build', 'icon.ico');

  if (!fs.existsSync(exePath) || !fs.existsSync(icoPath)) {
    console.warn('[afterPack] Skipped icon stamp: missing exe or icon.ico');
    return;
  }

  const rcedit = findRceditBinary();
  if (!rcedit) {
    throw new Error('[afterPack] Could not locate rcedit-x64.exe to stamp WatchPulse icon.');
  }

  const version = String(pkg.version || '4.0.3').replace(/[^0-9.]/g, '') || '4.0.3';
  console.log(`[afterPack] Stamping WatchPulse icon & metadata into ${exePath}...`);
  execFileSync(
    rcedit,
    [
      exePath,
      '--set-icon',
      icoPath,
      '--set-file-version',
      version,
      '--set-product-version',
      version,
      '--set-version-string',
      'ProductName',
      'WatchPulse',
      '--set-version-string',
      'FileDescription',
      'WatchPulse',
      '--set-version-string',
      'CompanyName',
      'WatchPulse',
      '--set-version-string',
      'InternalName',
      'WatchPulse',
      '--set-version-string',
      'OriginalFilename',
      exeName,
    ],
    { stdio: 'inherit', windowsHide: true }
  );
  console.log('[afterPack] Successfully embedded WatchPulse icon and metadata.');
};
