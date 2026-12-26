import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  KLYIA_RECOVERY_PUBLIC_KEY_SPKI_PEM,
  verifySignedSupportRecoveryToken,
} from '../electron/recoveryVerifier.ts';

function readText(relPath: string): string {
  return fs.readFileSync(path.resolve(relPath), 'utf8');
}

function parseIcoDirectory(buf: Buffer): Array<{ width: number; height: number; size: number; offset: number; isPng: boolean }> {
  assert.ok(buf.length > 22, 'ICO file too small');
  assert.equal(buf.readUInt16LE(0), 0, 'ICO reserved header must be 0');
  assert.equal(buf.readUInt16LE(2), 1, 'ICO resource type must be 1 (not PNG renamed to .ico)');
  const count = buf.readUInt16LE(4);
  assert.ok(count >= 5, `Expected multi-resolution ICO (>= 5 frames), got ${count}`);

  const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const entries: Array<{ width: number; height: number; size: number; offset: number; isPng: boolean }> = [];
  for (let i = 0; i < count; i++) {
    const base = 6 + i * 16;
    const rawW = buf.readUInt8(base);
    const rawH = buf.readUInt8(base + 1);
    const size = buf.readUInt32LE(base + 8);
    const offset = buf.readUInt32LE(base + 12);
    assert.ok(offset + size <= buf.length, `ICO frame ${i} overflows buffer`);
    const isPng = buf.subarray(offset, offset + 8).equals(PNG_MAGIC);
    entries.push({
      width: rawW === 0 ? 256 : rawW,
      height: rawH === 0 ? 256 : rawH,
      size,
      offset,
      isPng,
    });
  }
  return entries;
}

async function runTests(): Promise<void> {
  let passed = 0;
  async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
    await fn();
    passed++;
    console.log(`PASS  ${name}`);
  }

  await test('1. build/icon.ico is a genuine multi-resolution Windows ICO generated from HFC logo', () => {
    const icoPath = path.resolve('build/icon.ico');
    const pngPath = path.resolve('build/icon.png');
    assert.ok(fs.existsSync(icoPath), 'build/icon.ico missing');
    assert.ok(fs.existsSync(pngPath), 'build/icon.png missing');

    const icoBuf = fs.readFileSync(icoPath);
    const frames = parseIcoDirectory(icoBuf);
    const sizes = frames.map((f) => f.width);
    for (const requiredSize of [16, 32, 48, 256]) {
      assert.ok(sizes.includes(requiredSize), `Missing ${requiredSize}x${requiredSize} icon frame`);
    }
    for (const f of frames) {
      assert.equal(f.width, f.height, 'Icon frame must be square');
      assert.equal(f.isPng, true, `Frame ${f.width}px must contain valid PNG payload`);
    }
  });

  await test('2. electron-builder.yml configures HariKripa ERP NSIS packaging with safe defaults', () => {
    const yml = readText('electron-builder.yml');
    assert.match(yml, /^appId:\s*com\.klyiatechnology\.harikripaerp\s*$/m);
    assert.match(yml, /^productName:\s*HariKripa ERP\s*$/m);
    assert.match(yml, /^publish:\s*null\s*$/m);
    assert.match(yml, /^npmRebuild:\s*true\s*$/m);
    assert.match(yml, /^asar:\s*true\s*$/m);
    assert.match(yml, /node_modules\/better-sqlite3\/\*\*\/\*/);
    assert.match(yml, /target:\s*nsis/);
    assert.match(yml, /icon:\s*build\/icon\.ico/);
    assert.match(yml, /oneClick:\s*false/);
    assert.match(yml, /allowToChangeInstallationDirectory:\s*true/);
    assert.match(yml, /deleteAppDataOnUninstall:\s*false/);
    assert.match(yml, /createStartMenuShortcut:\s*true/);
    assert.match(yml, /createDesktopShortcut:\s*true/);
    assert.match(yml, /include:\s*build\/installer\.nsh/);
    assert.match(yml, /"!\.env\*"/);
    assert.match(yml, /"!\*\*\/\*\.pem"/);
    assert.match(yml, /"!\*\*\/\*\.key"/);
    assert.match(yml, /"!node_modules\/sharp\/\*\*\/\*"/);
    assert.match(yml, /"!node_modules\/@google\/\*\*\/\*"/);
  });

  await test('3. NSIS custom hook never deletes customer %APPDATA%\\HariKripaERP data', () => {
    const nsh = readText('build/installer.nsh');
    const activeLines = nsh
      .split(/\r?\n/)
      .filter((line) => !line.trimStart().startsWith(';'))
      .join('\n');
    assert.match(activeLines, /!macro customInstall/);
    assert.match(activeLines, /!macro customUnInstall/);
    assert.equal(/RMDir\s+.*APPDATA/i.test(activeLines), false, 'RMDir on APPDATA is strictly forbidden');
    assert.equal(/Delete\s+.*harikripa\.db/i.test(activeLines), false, 'Deleting harikripa.db is strictly forbidden');
  });

  await test('4. package.json preserves independent web scripts & declares Electron packaging tools', () => {
    const pkg = JSON.parse(readText('package.json')) as {
      version: string;
      main: string;
      scripts: Record<string, string>;
      devDependencies: Record<string, string>;
      dependencies: Record<string, string>;
    };

    assert.equal(pkg.version, '1.0.0');
    assert.equal(pkg.main, 'dist-electron/main.mjs');
    assert.ok(pkg.scripts.dev);
    assert.ok(pkg.scripts.start);
    assert.equal(pkg.scripts.build, 'vite build');
    assert.equal(pkg.scripts.lint, 'tsc --noEmit');
    assert.ok(pkg.scripts['build:icon']);
    assert.ok(pkg.scripts['build:electron']);
    assert.ok(pkg.scripts['rebuild:electron']);
    assert.ok(pkg.scripts['desktop:dist:win']);
    assert.ok(pkg.dependencies['better-sqlite3']);
    assert.ok(pkg.dependencies.bcryptjs);
    assert.ok(pkg.devDependencies.electron);
    assert.ok(pkg.devDependencies['electron-builder']);
    assert.ok(pkg.devDependencies['@electron/rebuild']);
  });

  await test('5. Electron main.mjs and sandboxed preload.cjs bundle cleanly with security invariants', () => {
    const mainPath = path.resolve('dist-electron/main.mjs');
    const preloadPath = path.resolve('dist-electron/preload.cjs');
    assert.ok(fs.existsSync(mainPath), 'dist-electron/main.mjs missing (run npm run build:electron)');
    assert.ok(fs.existsSync(preloadPath), 'dist-electron/preload.cjs missing (run npm run build:electron)');

    const mainCode = fs.readFileSync(mainPath, 'utf8');
    const preloadCode = fs.readFileSync(preloadPath, 'utf8');

    // Main security flags preserved
    assert.match(mainCode, /contextIsolation:\s*true/);
    assert.match(mainCode, /nodeIntegration:\s*false/);
    assert.match(mainCode, /sandbox:\s*true/);
    assert.match(mainCode, /HARIKRIPA_SMOKE_TEST_DIR/);
    assert.match(mainCode, /from\s+["']better-sqlite3["']/);

    // Preload stays sandbox-safe
    for (const forbidden of ['node:fs', 'node:crypto', 'node:path', 'node:child_process', 'better-sqlite3']) {
      assert.equal(preloadCode.includes(forbidden), false, `Forbidden module in preload: ${forbidden}`);
    }

    // Syntax check main.mjs & preload.cjs via Node --check
    execFileSync(process.execPath, ['--check', mainPath], { stdio: 'pipe' });
    execFileSync(process.execPath, ['--check', preloadPath], { stdio: 'pipe' });
  });

  await test('6. Klyia recovery public key fails closed with zero embedded private keys', () => {
    assert.equal(KLYIA_RECOVERY_PUBLIC_KEY_SPKI_PEM.trim(), '');
    const verifierResult = verifySignedSupportRecoveryToken({
      signedToken: 'dummy.signature',
      expectedInstallationId: 'inst-1',
      expectedChallengeCode: 'CHK-AAAA-BBBB-CCCC-DDDD',
      usedNonces: [],
    });
    assert.equal(verifierResult.ok, false);
    assert.match(verifierResult.error || '', /not configured/i);

    const electronDir = path.resolve('electron');
    for (const file of fs.readdirSync(electronDir)) {
      const content = fs.readFileSync(path.join(electronDir, file), 'utf8');
      assert.equal(
        /BEGIN\s+(?:EC\s+|RSA\s+|OPENSSH\s+)?PRIVATE\s+KEY/.test(content),
        false,
        `Private key marker found in electron/${file}`
      );
    }
  });

  await test('7. GitHub Actions Windows CI workflow builds, tests, rebuilds SQLite, smoke-tests .exe & uploads artifact', () => {
    const wf = readText('.github/workflows/build-windows-installer.yml');
    assert.match(wf, /runs-on:\s*windows-latest/);
    assert.match(wf, /npm run build:icon/);
    assert.match(wf, /npm run lint/);
    assert.match(wf, /npm run build/);
    assert.match(wf, /npm run build:electron/);
    assert.match(wf, /test_desktop_sqlite\.ts/);
    assert.match(wf, /test_desktop_auth\.ts/);
    assert.match(wf, /test_desktop_electron_stage4\.ts/);
    assert.match(wf, /test_desktop_stage5\.ts/);
    assert.match(wf, /test_desktop_stage6\.ts/);
    assert.match(wf, /electron-rebuild\s+-f\s+-w\s+better-sqlite3/);
    assert.match(wf, /electron-builder\s+--win\s+nsis\s+--x64/);
    assert.match(wf, /--smoke-test/);
    assert.match(wf, /HARIKRIPA_SMOKE_TEST_DIR/);
    assert.match(wf, /actions\/upload-artifact@v4/);
    assert.match(wf, /HariKripaERP-Setup-\*\.exe/);
  });

  await test('8. .gitignore tracks build icons/installer.nsh while ignoring release & dist-electron', () => {
    const gi = readText('.gitignore');
    assert.match(gi, /!build\/icon\.ico/);
    assert.match(gi, /!build\/icon\.png/);
    assert.match(gi, /!build\/installer\.nsh/);
    assert.match(gi, /^dist-electron\/$/m);
    assert.match(gi, /^release\/$/m);
  });

  console.log(`\nALL ${passed} STAGE 6 WINDOWS PACKAGING & RELEASE TESTS PASSED.`);
}

runTests().catch((err) => {
  console.error('STAGE 6 TEST FAILED:', err);
  process.exit(1);
});
