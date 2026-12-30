import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HariKripaSqliteDatabase } from '../electron/database.ts';
import { OfflineAuthService } from '../electron/authService.ts';
import {
  APP_PROTOCOL_ORIGIN,
  createPrintJobStore,
  DESKTOP_PRINT_CONTENT_SECURITY_POLICY,
  isPrintJobUrl,
  isValidPdfBuffer,
  resolvePrintPageSize,
  sanitizePrintHtmlDocument,
} from '../electron/desktopSecurity.ts';
import {
  computePrintWindowBoundsPx,
  ElectronPrintService,
  isPrintCancellationReason,
  type PrintBrowserWindowLike,
} from '../electron/printService.ts';
import { registerDesktopIpcHandlers } from '../electron/ipcHandlers.ts';
import { createPreloadDesktopBridge } from '../electron/preload.ts';

function makeValidPdfBytes(marker: string): Buffer {
  return Buffer.from(
    `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Title (HariKripa ERP ${marker}) >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`,
    'utf8'
  );
}

const SAMPLE_BILL_HTML = `<!doctype html>
<html lang="en" class="light" data-theme="light">
<head>
  <meta charset="utf-8" />
  <base href="app://harikripa/" />
  <title>Cash Sale Bill CS-101</title>
  <style id="dynamic-print-page-style">
    @page { size: A5 portrait; margin: 2.5mm 3.5mm 2.5mm 3.5mm; }
    @media print { @page { size: A5 portrait; margin: 2.5mm 3.5mm 2.5mm 3.5mm; } }
  </style>
  <script>window.evil = true;</script>
</head>
<body class="light bg-white text-black has-print-mount">
  <div id="erp-isolated-print-mount" data-theme="light">
    <div id="mandi-print-area" data-bill-kind="sale-bill">
      <h1>HARIKRIPA FRUIT COMPANY</h1>
      <p>Bill No: CS-101 | Amount: ₹7,000.00</p>
      <img src="/assets/hfc_circle_logo.png" onerror="alert(1)" alt="logo" />
    </div>
  </div>
</body>
</html>`;

async function runTests(): Promise<void> {
  let passed = 0;
  async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
    await fn();
    passed++;
    console.log(`PASS  ${name}`);
  }

  await test('1. Page size resolution preserves A4, A5, B6, B7 (88×125 & 105×148.5 compat) & Compact with numeric PDF margins', () => {
    const a4 = resolvePrintPageSize('a4');
    assert.equal(a4.pageSize, 'A4');
    assert.equal(a4.widthMm, 210);
    assert.equal(a4.heightMm, 297);
    assert.deepEqual(a4.pdfMargins, { top: 0, bottom: 0, left: 0, right: 0 });

    const a5 = resolvePrintPageSize('a5');
    assert.equal(a5.pageSize, 'A5');
    assert.equal(a5.widthMm, 148);
    assert.equal(a5.heightMm, 210);
    assert.deepEqual(a5.pdfMargins, { top: 0, bottom: 0, left: 0, right: 0 });

    const b6 = resolvePrintPageSize('b6');
    assert.deepEqual(b6.pageSize, { width: 125000, height: 176000 });
    assert.deepEqual(b6.pdfMargins, { top: 0, bottom: 0, left: 0, right: 0 });

    const b7Std = resolvePrintPageSize('b7');
    assert.deepEqual(b7Std.pageSize, { width: 88000, height: 125000 });

    const b7Compat = resolvePrintPageSize('b7', { widthMm: 105, heightMm: 148.5 });
    assert.deepEqual(b7Compat.pageSize, { width: 105000, height: 148500 });
    assert.equal(b7Compat.widthMm, 105);
    assert.equal(b7Compat.heightMm, 148.5);
    assert.deepEqual(b7Compat.pdfMargins, { top: 0, bottom: 0, left: 0, right: 0 });

    const compact = resolvePrintPageSize('compact');
    assert.deepEqual(compact.pageSize, { width: 140000, height: 210000 });

    // Out-of-bounds override ignored safely
    const b7BadOverride = resolvePrintPageSize('b7', { widthMm: 5, heightMm: 99999 });
    assert.deepEqual(b7BadOverride.pageSize, { width: 88000, height: 125000 });

    // Window bounds always clamped safely
    const bounds = computePrintWindowBoundsPx(b7Std);
    assert.ok(bounds.width >= 420 && bounds.height >= 560);
    const a4Bounds = computePrintWindowBoundsPx(a4);
    assert.ok(a4Bounds.width >= 790 && a4Bounds.height >= 1120);
  });

  await test('2. sanitizePrintHtmlDocument strips scripts/handlers and rejects empty/blank HTML', () => {
    const ok = sanitizePrintHtmlDocument(SAMPLE_BILL_HTML);
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.doesNotMatch(ok.html, /<script/i);
      assert.doesNotMatch(ok.html, /onerror=/i);
      assert.match(ok.html, /HARIKRIPA FRUIT COMPANY/);
      assert.match(ok.html, /CS-101/);
    }

    assert.equal(sanitizePrintHtmlDocument('').ok, false);
    assert.equal(sanitizePrintHtmlDocument('   ').ok, false);
    assert.equal(sanitizePrintHtmlDocument('<html><body><div>   </div></body></html>').ok, false);
    assert.equal(
      sanitizePrintHtmlDocument('<html><body><style>.x{color:red}</style></body></html>').ok,
      false
    );
    assert.equal(sanitizePrintHtmlDocument('<html><body>ok\0bad</body></html>').ok, false);
  });

  await test('3. Ephemeral print job store serves strictly same-origin tokens and cleans up cleanly', () => {
    const store = createPrintJobStore(1000);
    const job = store.register('<html><body>Hello Bill</body></html>');
    assert.equal(isPrintJobUrl(job.url), true);
    assert.ok(job.url.startsWith(`${APP_PROTOCOL_ORIGIN}/__print_job__/`));
    assert.equal(store.resolveByUrl(job.url), '<html><body>Hello Bill</body></html>');
    assert.equal(store.resolveByUrl(`${APP_PROTOCOL_ORIGIN}/__print_job__/../../secret.html`), null);
    assert.equal(store.resolveByUrl('https://evil.example/__print_job__/abc.html'), null);
    assert.equal(isPrintJobUrl(`${APP_PROTOCOL_ORIGIN}/assets/index.js`), false);
    assert.match(DESKTOP_PRINT_CONTENT_SECURITY_POLICY, /script-src 'none'/);
    assert.match(DESKTOP_PRINT_CONTENT_SECURITY_POLICY, /connect-src 'none'/);

    store.remove(job.token);
    assert.equal(store.resolveByUrl(job.url), null);
    assert.equal(store.size(), 0);
  });

  await test('4. isValidPdfBuffer accepts valid PDF bytes and rejects empty/corrupt buffers', () => {
    assert.equal(isValidPdfBuffer(makeValidPdfBytes('Valid')), true);
    assert.equal(isValidPdfBuffer(Buffer.alloc(0)), false);
    assert.equal(isValidPdfBuffer(Buffer.from('%PDF-1.4')), false);
    assert.equal(isValidPdfBuffer(Buffer.from('NOT_A_PDF_DOCUMENT_AT_ALL_0123456789012345678901234567890123456789')), false);
  });

  await test('5. Dedicated ElectronPrintService waits for readiness, prints with paintWhenInitiallyHidden, cleans up, and serializes consecutive jobs', async () => {
    const jobStore = createPrintJobStore();
    const events: string[] = [];
    const windowOptions: Array<Record<string, unknown>> = [];
    const printOptions: Array<Record<string, unknown>> = [];
    const pdfOptions: Array<Record<string, unknown>> = [];
    let destroyedCount = 0;

    const service = new ElectronPrintService({
      jobStore,
      settleDelayMs: 0,
      readyToShowTimeoutMs: 50,
      logger: { error: () => {} },
      createWindow: (options): PrintBrowserWindowLike => {
        windowOptions.push(options);
        const jobId = windowOptions.length;
        events.push(`create:${jobId}`);
        let destroyed = false;
        return {
          loadURL: async (url: string) => {
            assert.equal(isPrintJobUrl(url), true);
            const served = jobStore.resolveByUrl(url);
            assert.ok(served && served.includes('HARIKRIPA FRUIT COMPANY'));
            assert.doesNotMatch(served, /<script/i);
            events.push(`load:${jobId}`);
          },
          once: (event, listener) => {
            if (event === 'ready-to-show') {
              setTimeout(() => {
                events.push(`ready:${jobId}`);
                listener();
              }, 5);
            }
          },
          isDestroyed: () => destroyed,
          destroy: () => {
            destroyed = true;
            destroyedCount++;
            events.push(`destroy:${jobId}`);
          },
          webContents: {
            executeJavaScript: async () => {
              events.push(`checkReady:${jobId}`);
              return {
                textLength: 52,
                imgCount: 1,
                svgCount: 0,
                scrollWidth: 560,
                scrollHeight: 780,
              };
            },
            print: (opts, cb) => {
              printOptions.push(opts);
              events.push(`print:${jobId}`);
              setTimeout(() => cb?.(true), 10);
            },
            printToPDF: async (opts) => {
              pdfOptions.push(opts);
              events.push(`pdf:${jobId}`);
              return makeValidPdfBytes(`Job${jobId}`);
            },
          },
        };
      },
    });

    // Fire 3 consecutive operations concurrently to prove strict serialization & clean teardown.
    const [p1, pdf2, p3] = await Promise.all([
      service.printHtml({ html: SAMPLE_BILL_HTML, pageSize: 'b7', widthMm: 105, heightMm: 148.5, title: 'Bill 1' }),
      service.exportHtmlPdf({ html: SAMPLE_BILL_HTML, pageSize: 'a5', title: 'Bill 2' }),
      service.printHtml({ html: SAMPLE_BILL_HTML, pageSize: 'a4', title: 'Bill 3' }),
    ]);

    assert.equal(p1, true);
    assert.equal(isValidPdfBuffer(pdf2), true);
    assert.equal(p3, true);
    assert.equal(destroyedCount, 3);
    assert.equal(jobStore.size(), 0, 'All ephemeral print job tokens must be cleaned up');

    // Every print window MUST use paintWhenInitiallyHidden: true and strict sandbox flags.
    for (const opt of windowOptions) {
      assert.equal(opt.show, false);
      assert.equal(opt.paintWhenInitiallyHidden, true);
      assert.equal(opt.backgroundColor, '#ffffff');
      const prefs = opt.webPreferences as Record<string, unknown>;
      assert.equal(prefs.contextIsolation, true);
      assert.equal(prefs.nodeIntegration, false);
      assert.equal(prefs.sandbox, true);
      assert.equal(prefs.backgroundThrottling, false);
    }

    // Strict serialization: job 1 finishes (destroy:1) before job 2 creates (create:2).
    assert.ok(events.indexOf('destroy:1') < events.indexOf('create:2'));
    assert.ok(events.indexOf('destroy:2') < events.indexOf('create:3'));
    assert.ok(events.indexOf('checkReady:1') < events.indexOf('print:1'));

    // Page dimensions & valid Electron 45 PDF margins verified.
    assert.deepEqual(printOptions[0].pageSize, { width: 105000, height: 148500 });
    assert.equal(printOptions[1].pageSize, 'A4');
    assert.equal(pdfOptions[0].printBackground, true);
    assert.equal(pdfOptions[0].preferCSSPageSize, true);
    assert.deepEqual(pdfOptions[0].margins, { top: 0, bottom: 0, left: 0, right: 0 });
    assert.equal('pageSize' in pdfOptions[0], false, 'Avoid conflicting pageSize with preferCSSPageSize: true');
  });

  await test('6. ElectronPrintService rejects blank renders, rejects corrupt PDFs, treats cancel cleanly, and surfaces real driver errors', async () => {
    const jobStore = createPrintJobStore();
    const loggedErrors: string[] = [];

    const makeService = (opts: {
      metrics?: { textLength: number; imgCount: number; svgCount: number; scrollWidth: number; scrollHeight: number };
      printResult?: [boolean, string?];
      pdfResult?: Buffer;
    }) =>
      new ElectronPrintService({
        jobStore,
        settleDelayMs: 0,
        readyToShowTimeoutMs: 20,
        logger: { error: (msg) => loggedErrors.push(msg) },
        createWindow: () => ({
          loadURL: async () => {},
          isDestroyed: () => false,
          destroy: () => {},
          webContents: {
            executeJavaScript: async () =>
              opts.metrics ?? { textLength: 20, imgCount: 0, svgCount: 0, scrollWidth: 500, scrollHeight: 700 },
            print: (_o, cb) => cb?.(opts.printResult?.[0] ?? true, opts.printResult?.[1]),
            printToPDF: async () => opts.pdfResult ?? makeValidPdfBytes('OK'),
          },
        }),
      });

    // Blank rendered DOM rejected loudly
    await assert.rejects(
      () =>
        makeService({
          metrics: { textLength: 0, imgCount: 0, svgCount: 0, scrollWidth: 500, scrollHeight: 0 },
        }).printHtml({ html: SAMPLE_BILL_HTML, pageSize: 'a5' }),
      /rendered empty/i
    );

    // User cancel returns false without throwing
    assert.equal(isPrintCancellationReason('Print job canceled'), true);
    const cancelled = await makeService({
      printResult: [false, 'Print job canceled'],
    }).printHtml({ html: SAMPLE_BILL_HTML, pageSize: 'a5' });
    assert.equal(cancelled, false);

    // Real printer driver failure is logged and thrown
    await assert.rejects(
      () =>
        makeService({
          printResult: [false, 'Printer spooler offline'],
        }).printHtml({ html: SAMPLE_BILL_HTML, pageSize: 'a5' }),
      /Printer spooler offline/i
    );

    // Empty/corrupt PDF rejected loudly
    await assert.rejects(
      () =>
        makeService({
          pdfResult: Buffer.alloc(0),
        }).exportHtmlPdf({ html: SAMPLE_BILL_HTML, pageSize: 'a5' }),
      /empty or invalid/i
    );

    assert.equal(jobStore.size(), 0, 'No leaked tokens after errors');
    assert.ok(loggedErrors.length >= 3);
  });

  await test('7. IPC handlers route standalone HTML print/PDF through ElectronPrintService via preload bridge', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'harikripa-print-ipc-'));
    const db = new HariKripaSqliteDatabase({ dataDir: tmpDir });
    const auth = new OfflineAuthService(db, { bcryptRounds: 4 });
    const jobStore = createPrintJobStore();
    let dedicatedCalls = 0;

    const printService = new ElectronPrintService({
      jobStore,
      settleDelayMs: 0,
      readyToShowTimeoutMs: 20,
      createWindow: () => {
        dedicatedCalls++;
        return {
          loadURL: async () => {},
          isDestroyed: () => false,
          destroy: () => {},
          webContents: {
            executeJavaScript: async () => ({
              textLength: 40,
              imgCount: 0,
              svgCount: 0,
              scrollWidth: 500,
              scrollHeight: 700,
            }),
            print: (_opts, cb) => cb?.(true),
            printToPDF: async () => makeValidPdfBytes('IPC'),
          },
        };
      },
    });

    const handlers = new Map<string, (e: unknown, ...args: unknown[]) => unknown>();
    registerDesktopIpcHandlers({
      ipcMain: { handle: (ch, listener) => handlers.set(ch, listener) },
      db,
      auth,
      dialog: {
        showSaveDialog: async () => ({ canceled: true }),
        showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
      },
      shell: { openExternal: async () => {} },
      getWebContents: () => {
        throw new Error('Main SPA webContents must NOT be used when standalone HTML is provided');
      },
      printService,
      appVersion: '1.0.0',
      userDataDir: tmpDir,
      platform: 'win32',
    });

    const bridge = createPreloadDesktopBridge(
      async (ch, ...args) => handlers.get(ch)!({}, ...args),
      'win32',
      '1.0.0'
    );

    try {
      const printed = await bridge.print!.printCurrentView!({
        silent: false,
        pageSize: 'b7',
        widthMm: 105,
        heightMm: 148.5,
        title: 'Cash Sale CS-101',
        html: SAMPLE_BILL_HTML,
      });
      assert.equal(printed, true);

      const pdfBytes = await bridge.print!.exportCurrentPdf!({
        filename: 'CS-101.pdf',
        pageSize: 'a5',
        title: 'Cash Sale CS-101',
        html: SAMPLE_BILL_HTML,
      });
      assert.equal(isValidPdfBuffer(pdfBytes), true);
      assert.equal(dedicatedCalls, 2);
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('8. Source code guard: no invalid @page !important rules remain in pdfAndShareEngine.ts and print-mode CSS stays intact', () => {
    const engineSrc = fs.readFileSync(path.resolve('src/utils/pdfAndShareEngine.ts'), 'utf8');
    const styleBlockMatches = engineSrc.match(/styleEl\.textContent\s*=\s*`[\s\S]*?`;/g) || [];
    assert.ok(styleBlockMatches.length >= 2, 'Expected dynamic @page stylesheet generators');
    for (const block of styleBlockMatches) {
      assert.doesNotMatch(block, /!important/, `Invalid !important found inside @page block: ${block}`);
      assert.doesNotMatch(block, /mm\s+portrait/, `Invalid '<length> portrait' syntax found inside @page block: ${block}`);
    }
    assert.match(engineSrc, /waitForPrintableAssetsReady/);
    assert.match(engineSrc, /buildStandalonePrintHtml/);
    assert.match(engineSrc, /html:\s*standaloneHtml/);

    const mainSrc = fs.readFileSync(path.resolve('electron/main.ts'), 'utf8');
    assert.match(mainSrc, /isPrintJobUrl/);
    assert.match(mainSrc, /DESKTOP_PRINT_CONTENT_SECURITY_POLICY/);
    assert.match(mainSrc, /ElectronPrintService/);
  });

  await test('9. Double-margin fix: ALL paper sizes use marginType none so CSS @page margins are the single source of truth', () => {
    const cases: Array<[string, { widthMm?: number; heightMm?: number } | undefined, string]> = [
      ['b7', undefined, 'B7 88×125'],
      ['b7', { widthMm: 105, heightMm: 148.5 }, 'B7 105×148.5 compat'],
      ['b6', undefined, 'B6 125×176'],
      ['compact', undefined, 'Compact 140×210'],
      ['a5', undefined, 'A5 148×210'],
      ['a4', undefined, 'A4 210×297'],
    ];
    for (const [size, dims, label] of cases) {
      const spec = resolvePrintPageSize(size, dims);
      assert.deepEqual(
        spec.margins,
        { marginType: 'none' },
        `${label} must use marginType 'none' to prevent double-margin compression`
      );
      assert.deepEqual(
        spec.pdfMargins,
        { top: 0, bottom: 0, left: 0, right: 0 },
        `${label} must use zero pdfMargins`
      );
    }

    const ipcSrc = fs.readFileSync(path.resolve('electron/ipcHandlers.ts'), 'utf8');
    assert.doesNotMatch(
      ipcSrc,
      /preferCSSPageSize:\s*true,\s*pageSize:/,
      'Fallback printToPDF must not conflict preferCSSPageSize with explicit pageSize'
    );
  });

  await test('10. Font weight & Devanagari guards: zero unbundled font-weight 900 in print/PDF CSS, font-synthesis-weight disabled, Devanagari preserved on TD/TH', () => {
    const cssSrc = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
    assert.doesNotMatch(
      cssSrc,
      /font-weight:\s*900/,
      'Neither Plus Jakarta Sans nor Noto Sans Devanagari ships weight 900; print/PDF CSS must use bundled 800'
    );
    assert.match(cssSrc, /font-synthesis-weight:\s*none\s*!important/);

    // B7 single-line table must preserve vertical breathing room for Devanagari matras
    const b7TightMatches = cssSrc.match(/padding-top:\s*1px\s*!important;\s*padding-bottom:\s*1px\s*!important;\s*line-height:\s*1\.1\s*!important;/g);
    assert.equal(b7TightMatches, null, 'Non-compat B7 single-line rows must have vertical clearance for matras/descenders');

    const engineSrc = fs.readFileSync(path.resolve('src/utils/pdfAndShareEngine.ts'), 'utf8');
    assert.doesNotMatch(engineSrc, /node\.style\.fontWeight\s*=\s*'900'/);
    assert.match(engineSrc, /font-synthesis-weight:\s*none\s*!important/);
    assert.doesNotMatch(
      engineSrc,
      /\[class\*="print:table-row"\],\s*\.hidden'\)/,
      'generatePdfDoc must not unhide bare .hidden screen elements'
    );
    // Compact paper size must not emit A5 portrait in sale bill @page rule
    assert.doesNotMatch(
      engineSrc,
      /effectiveSize === 'a5' \|\| effectiveSize === 'compact'\s*\?\s*'A5 portrait'/,
      'Compact (140×210mm) sale bills must emit 140mm 210mm, not A5 portrait'
    );
    // Every font-devanagari assignment must be followed by `else if`, never unconditionally overwritten
    const devMatches = engineSrc.match(/if \([\w.]+\.classList\.contains\('font-devanagari'\)/g) || [];
    assert.ok(devMatches.length >= 3, 'Expected Devanagari checks in print, preview PDF, and generatePdfDoc');
    const overwrittenMatches = engineSrc.match(
      /font-devanagari[\s\S]{0,160}\}\s*\n\s*if\s*\(\s*[\w.]+\.classList\.contains\('font-mono'\)/g
    );
    assert.equal(overwrittenMatches, null, 'Devanagari fontFamily on TD/TH must not be overwritten by font-mono/TD/TH block');

    // Electron readiness script must actively load unloaded bundled font faces
    const printSvcSrc = fs.readFileSync(path.resolve('electron/printService.ts'), 'utf8');
    assert.match(printSvcSrc, /plus jakarta sans/);
    assert.match(printSvcSrc, /noto sans devanagari/);
    assert.match(printSvcSrc, /f\.load\(\)/);
  });

  await test('11. Desktop PDF export routes through Chromium vector printToPDF while preserving web html2canvas path', () => {
    const engineSrc = fs.readFileSync(path.resolve('src/utils/pdfAndShareEngine.ts'), 'utf8');
    assert.match(engineSrc, /async function exportDesktopVectorPdfBytes/);
    assert.match(engineSrc, /getDesktopBridge\(\)\?\.print\?\.exportCurrentPdf/);
    assert.match(engineSrc, /const desktopPdf = await exportDesktopVectorPdfBytes\(elementId, cleanFilename, paperSize\);/);
    assert.match(engineSrc, /const webPdf = await generatePdfDoc\(elementId, paperSize\);/);
  });

  await test('12. Both company profiles (HARIKRIPA FRUIT COMPANY & JAIRAM DHIRUMAL) sanitize and print cleanly across all 6 sizes', async () => {
    const profiles = ['HARIKRIPA FRUIT COMPANY', 'JAIRAM DHIRUMAL'];
    const sizes: Array<{ key: string; widthMm?: number; heightMm?: number; expectedWidth: number }> = [
      { key: 'b7', expectedWidth: 88000 },
      { key: 'b7', widthMm: 105, heightMm: 148.5, expectedWidth: 105000 },
      { key: 'b6', expectedWidth: 125000 },
      { key: 'compact', expectedWidth: 140000 },
      { key: 'a5', expectedWidth: 148 },
      { key: 'a4', expectedWidth: 210 },
    ];
    const jobStore = createPrintJobStore();
    const seenPrintOptions: Array<Record<string, unknown>> = [];
    const seenPdfOptions: Array<Record<string, unknown>> = [];

    const svc = new ElectronPrintService({
      jobStore,
      settleDelayMs: 0,
      readyToShowTimeoutMs: 20,
      createWindow: () => ({
        loadURL: async () => {},
        isDestroyed: () => false,
        destroy: () => {},
        webContents: {
          executeJavaScript: async () => ({
            textLength: 80,
            imgCount: 1,
            svgCount: 0,
            scrollWidth: 500,
            scrollHeight: 700,
          }),
          print: (opts, cb) => {
            seenPrintOptions.push(opts);
            cb?.(true);
          },
          printToPDF: async (opts) => {
            seenPdfOptions.push(opts);
            return makeValidPdfBytes('PROFILE');
          },
        },
      }),
    });

    for (const company of profiles) {
      for (const s of sizes) {
        const w = s.widthMm ?? (s.key === 'a4' ? 210 : s.key === 'a5' ? 148 : s.key === 'compact' ? 140 : s.key === 'b6' ? 125 : 88);
        const h = s.heightMm ?? (s.key === 'a4' ? 297 : s.key === 'a5' ? 210 : s.key === 'compact' ? 210 : s.key === 'b6' ? 176 : 125);
        const docHtml = `<!doctype html><html><head><style>@page{size:${w}mm ${h}mm;margin:2mm;}</style></head><body><div id="erp-isolated-print-mount"><div id="mandi-print-area"><h1>${company}</h1><p class="font-devanagari">सेब / आम / केला</p><table><tr><td class="font-devanagari">अनार</td><td>10</td><td>1000</td></tr></table></div></div></body></html>`;
        const okPrint = await svc.printHtml({ html: docHtml, pageSize: s.key, widthMm: s.widthMm, heightMm: s.heightMm });
        assert.equal(okPrint, true);
        const pdf = await svc.exportHtmlPdf({ html: docHtml, pageSize: s.key, widthMm: s.widthMm, heightMm: s.heightMm });
        assert.equal(isValidPdfBuffer(pdf), true);
      }
    }
    assert.equal(seenPrintOptions.length, profiles.length * sizes.length);
    assert.equal(seenPdfOptions.length, profiles.length * sizes.length);
    for (const opt of seenPrintOptions) {
      assert.deepEqual(opt.margins, { marginType: 'none' }, 'Every printed profile/size must use marginType none');
    }
    for (const opt of seenPdfOptions) {
      assert.equal(opt.preferCSSPageSize, true);
      assert.deepEqual(opt.margins, { top: 0, bottom: 0, left: 0, right: 0 });
    }
    assert.equal(jobStore.size(), 0);
  });

  console.log(`\nALL ${passed} DESKTOP PRINTING & PDF REGRESSION TESTS PASSED.`);
}

runTests().catch((err) => {
  console.error('DESKTOP PRINTING TEST FAILED:', err);
  process.exit(1);
});
