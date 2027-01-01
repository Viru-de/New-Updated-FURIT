import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HariKripaSqliteDatabase } from '../electron/database.ts';
import { OfflineAuthService } from '../electron/authService.ts';
import {
  A4_CARRIER_SAFE_MARGIN_MM,
  APP_PROTOCOL_ORIGIN,
  buildA4CarrierHtml,
  buildCashSaleLaserCss,
  buildCreditSaleLaserCss,
  buildNativePrintOptions,
  buildSafeLaserNativeHtml,
  buildSaleProceedLaserCss,
  createPrintJobStore,
  DESKTOP_PRINT_CONTENT_SECURITY_POLICY,
  detectBillKindFromPrintHtml,
  isDriverSafeStandardPaperSize,
  isKnownA4LaserPrinter,
  isPrintJobUrl,
  isThermalOrLabelPrinter,
  isUnsupportedPaperOrPrintError,
  isValidPdfBuffer,
  requiresA4CarrierForLaserPrinter,
  resolveA4CarrierHorizontalFit,
  resolvePrintPageSize,
  sanitizePrintHtmlDocument,
} from '../electron/desktopSecurity.ts';
import {
  computePrintWindowBoundsPx,
  ElectronPrintService,
  formatNativePrintError,
  isPrintCancellationReason,
  type PrintBrowserWindowLike,
} from '../electron/printService.ts';
import { registerDesktopIpcHandlers } from '../electron/ipcHandlers.ts';
import { createPreloadDesktopBridge } from '../electron/preload.ts';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BillTableCanvas } from '../src/components/common/BillTableCanvas';
import {
  applyPrintPageSize,
  buildStandalonePrintHtml,
  downloadPdfFromElement,
  getB7PrintPageMargin,
  resolveDesktopPrintBillKind,
  resolvePrintPageConfig,
  triggerPrint,
  type BillPaperSize,
} from '../src/utils/pdfAndShareEngine.ts';
import type { CompanyProfile } from '../src/types';
import type {
  DesktopPdfExportOptions,
  DesktopPrintOptions,
} from '../src/platform/desktopBridge.ts';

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
    assert.equal(isPrintJobUrl(`${APP_PROTOCOL_ORIGIN}/__print_job__/../../secret.html`), false);
    assert.equal(isPrintJobUrl(`${APP_PROTOCOL_ORIGIN}/__print_job__/not-a-valid-token.html`), false);
    assert.equal(isPrintJobUrl('app://user:pass@harikripa/__print_job__/0123456789abcdef0123456789abcdef.html'), false);
    assert.equal(isPrintJobUrl('app://harikripa:8443/__print_job__/0123456789abcdef0123456789abcdef.html'), false);
    assert.equal(isPrintJobUrl('https://evil.example/__print_job__/0123456789abcdef0123456789abcdef.html'), false);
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

    // Windows-safe native print options & valid Electron 45 PDF margins verified.
    assert.equal('pageSize' in printOptions[0], false, 'Custom B7 micron pageSize must NOT be sent to Windows webContents.print()');
    assert.equal(printOptions[0].scaleFactor, 100);
    assert.equal(printOptions[0].landscape, false);
    assert.deepEqual(printOptions[0].margins, { marginType: 'none' });
    assert.equal(printOptions[1].pageSize, 'A4');
    assert.equal(printOptions[1].scaleFactor, 100);
    assert.equal(printOptions[1].landscape, false);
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
    assert.ok(styleBlockMatches.length >= 1, 'Expected unified dynamic @page stylesheet generator');
    for (const block of styleBlockMatches) {
      assert.doesNotMatch(block, /!important/, `Invalid !important found inside @page block: ${block}`);
      assert.doesNotMatch(block, /mm\s+portrait/, `Invalid '<length> portrait' syntax found inside @page block: ${block}`);
    }
    const atPageBlocks = engineSrc.match(/@page\s*\{[^}]*\}/g) || [];
    assert.ok(atPageBlocks.length >= 4, 'Expected @page rules in both applyPrintPageSize and buildStandalonePrintHtml');
    for (const block of atPageBlocks) {
      assert.doesNotMatch(block, /!important/, `Invalid !important inside @page rule: ${block}`);
      assert.doesNotMatch(block, /mm\s+portrait/, `Invalid '<length> portrait' inside @page rule: ${block}`);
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

  await test('13. Preload & IPC print/PDF contracts match strictly (widthMm, heightMm, title, filename, pageSize, silent, saveWithDialog) and reject non-finite dimensions', async () => {
    const captured: Array<{ channel: string; payload: Record<string, unknown> }> = [];
    const bridge = createPreloadDesktopBridge(
      async (channel, ...args) => {
        captured.push({ channel, payload: (args[0] ?? {}) as Record<string, unknown> });
        if (channel.includes('exportPdf')) return makeValidPdfBytes('SCHEMA');
        return true;
      },
      'win32',
      '1.0.0'
    );

    const printOpts: DesktopPrintOptions = {
      silent: false,
      pageSize: 'b7',
      widthMm: 105,
      heightMm: 148.5,
      title: 'Credit Sale CS-501',
      html: SAMPLE_BILL_HTML,
    };
    const printed = await bridge.print!.printCurrentView!(printOpts);
    assert.equal(printed, true);
    assert.deepEqual(captured[0].payload, printOpts);

    // Non-finite dimensions must be dropped at preload boundary
    await bridge.print!.printCurrentView!({
      silent: true,
      pageSize: 'b7',
      widthMm: Number.NaN,
      heightMm: Number.POSITIVE_INFINITY,
    });
    assert.equal('widthMm' in captured[1].payload, false);
    assert.equal('heightMm' in captured[1].payload, false);
    assert.equal(captured[1].payload.silent, true);

    const pdfOpts: DesktopPdfExportOptions = {
      filename: 'CS-501.pdf',
      pageSize: 'a5',
      widthMm: 148,
      heightMm: 210,
      title: 'Credit Sale CS-501',
      html: SAMPLE_BILL_HTML,
      saveWithDialog: false,
    };
    const pdfBytes = await bridge.print!.exportCurrentPdf!(pdfOpts);
    assert.equal(isValidPdfBuffer(pdfBytes), true);
    assert.deepEqual(captured[2].payload, pdfOpts);
  });

  await test('14. Runtime TDZ guard: spec is declared before every use in triggerPrint() and exportDesktopVectorPdfBytes()', () => {
    const engineSrc = fs.readFileSync(path.resolve('src/utils/pdfAndShareEngine.ts'), 'utf8');

    const checkDeclBeforeUse = (fnHeader: string, nextFnMarker: string, label: string) => {
      const start = engineSrc.indexOf(fnHeader);
      assert.ok(start >= 0, `Could not locate ${label}`);
      const end = engineSrc.indexOf(nextFnMarker, start + fnHeader.length);
      assert.ok(end > start, `Could not locate end of ${label}`);
      const body = engineSrc.slice(start, end);
      const declIdx = body.indexOf('const spec = resolvePaperSizeSpec(chosenSize, targetEl);');
      const firstUseIdx = body.indexOf('spec.');
      assert.ok(declIdx >= 0, `${label} must declare const spec = resolvePaperSizeSpec(chosenSize, targetEl)`);
      assert.ok(firstUseIdx > declIdx, `${label} references spec.* (offset ${firstUseIdx}) BEFORE declaration (offset ${declIdx}) — TDZ risk!`);
    };

    checkDeclBeforeUse('export async function triggerPrint(', 'export interface ShareOptions', 'triggerPrint()');
    checkDeclBeforeUse('async function exportDesktopVectorPdfBytes(', 'export async function downloadPdfFromElement(', 'exportDesktopVectorPdfBytes()');
  });

  await test('15. End-to-end triggerPrint() & downloadPdfFromElement() across ALL 9 formats × both company profiles (incl. compat B7, error recovery & browser fallback)', async () => {
    const prevWindow = (globalThis as Record<string, unknown>).window;
    const prevDocument = (globalThis as Record<string, unknown>).document;
    const prevHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;
    const origSetTimeout = globalThis.setTimeout;
    const pendingCleanupCallbacks: Array<{ cb: () => void; id: ReturnType<typeof setTimeout> }> = [];

    class MockClassList {
      private set = new Set<string>();
      constructor(initial = '') {
        initial.split(/\s+/).filter(Boolean).forEach((c) => this.set.add(c));
      }
      get length() { return this.set.size; }
      item(i: number) { return Array.from(this.set)[i] ?? null; }
      contains(c: string) { return this.set.has(c); }
      add(...cs: string[]) { cs.forEach((c) => this.set.add(c)); }
      remove(...cs: string[]) { cs.forEach((c) => this.set.delete(c)); }
    }

    class MockElement {
      tagName: string;
      id = '';
      className = '';
      classList: MockClassList;
      style: { setProperty: (k: string, v: string) => void; [k: string]: unknown };
      attrs = new Map<string, string>();
      children: MockElement[] = [];
      innerHTML = '';
      textContent = '';
      href = '';
      download = '';
      media = '';
      private b7Pages: MockElement[] = [];

      constructor(tag: string, attrs: Record<string, string> = {}) {
        this.tagName = tag.toUpperCase();
        this.classList = new MockClassList(attrs.class || '');
        this.className = attrs.class || '';
        const styleObj: { setProperty: (k: string, v: string) => void; [k: string]: unknown } = {
          setProperty: (k: string, v: string) => {
            styleObj[k] = v;
          },
        };
        this.style = styleObj;
        for (const [k, v] of Object.entries(attrs)) {
          this.setAttribute(k, v);
        }
      }
      getAttribute(k: string) { return this.attrs.get(k) ?? null; }
      setAttribute(k: string, v: string) {
        this.attrs.set(k, v);
        if (k === 'id') this.id = v;
        if (k === 'class') {
          this.className = v;
          this.classList = new MockClassList(v);
        }
      }
      removeAttribute(k: string) { this.attrs.delete(k); }
      addB7Page(page: MockElement) { this.b7Pages.push(page); }
      querySelectorAll(selector: string): MockElement[] {
        if (selector === '.b7-bill-page') return this.b7Pages;
        return [];
      }
      querySelector(): MockElement | null { return null; }
      appendChild(child: MockElement) {
        this.children.push(child);
        if (child.innerHTML || child.textContent || child.getAttribute('data-print-html')) {
          this.innerHTML = child.innerHTML || child.textContent || child.getAttribute('data-print-html') || '<div>Bill</div>';
        }
        return child;
      }
      removeChild(child: MockElement) {
        this.children = this.children.filter((c) => c !== child);
        return child;
      }
      contains(child: MockElement) { return this.children.includes(child); }
      remove() {}
      click() {}
      cloneNode(): MockElement {
        const c = new MockElement(this.tagName, Object.fromEntries(this.attrs.entries()));
        c.innerHTML = this.innerHTML;
        c.textContent = this.textContent;
        c.b7Pages = this.b7Pages.map((p) => p.cloneNode());
        return c;
      }
      getBoundingClientRect() { return { width: 400, height: 400 }; }
    }

    const elementsById = new Map<string, MockElement>();
    const headEl = new MockElement('head');
    const bodyEl = new MockElement('body');
    const htmlEl = new MockElement('html');
    const styleEl = new MockElement('style');
    styleEl.id = 'dynamic-print-page-style';
    elementsById.set('dynamic-print-page-style', styleEl);

    const mockDoc = {
      title: 'HariKripa ERP Test',
      documentElement: htmlEl,
      head: headEl,
      body: bodyEl,
      fonts: { ready: Promise.resolve() },
      getElementById: (id: string) => elementsById.get(id) ?? null,
      createElement: (tag: string) => {
        const el = new MockElement(tag);
        if (tag === 'style') {
          elementsById.set('dynamic-print-page-style', el);
        }
        return el;
      },
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    const origAppend = bodyEl.appendChild.bind(bodyEl);
    bodyEl.appendChild = (child: MockElement) => {
      if (child.id) elementsById.set(child.id, child);
      return origAppend(child);
    };
    const origRemove = bodyEl.removeChild.bind(bodyEl);
    bodyEl.removeChild = (child: MockElement) => {
      if (child.id) elementsById.delete(child.id);
      return origRemove(child);
    };

    let browserPrintCalls = 0;
    const mockWin: Record<string, unknown> = {
      location: { href: `${APP_PROTOCOL_ORIGIN}/` },
      matchMedia: undefined,
      addEventListener: () => {},
      removeEventListener: () => {},
      requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0),
      print: () => { browserPrintCalls += 1; },
      sessionStorage: {
        getItem: () => null,
        setItem: () => {},
      },
    };

    // Wire real IPC -> ElectronPrintService -> PrintJobStore
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hk-e2e-print-'));
    const db = new HariKripaSqliteDatabase({
      dataDir: path.join(tmpDir, 'data'),
      backupDir: path.join(tmpDir, 'backups'),
      dbPath: path.join(tmpDir, 'data', 'harikripa.db'),
    });
    const auth = new OfflineAuthService(db, { bcryptRounds: 4 });
    const jobStore = createPrintJobStore();
    const handlers = new Map<string, (e: unknown, ...args: unknown[]) => unknown>();
    let printDialogCalls = 0;
    let pdfExportCalls = 0;
    let failNextPrint = false;

    const printService = new ElectronPrintService({
      jobStore,
      settleDelayMs: 0,
      readyToShowTimeoutMs: 20,
      createWindow: () => ({
        loadURL: async (url: string) => {
          assert.equal(isPrintJobUrl(url), true);
          assert.ok(jobStore.resolveByUrl(url)?.includes('HARIKRIPA') || jobStore.resolveByUrl(url)?.includes('JAIRAM'));
        },
        isDestroyed: () => false,
        destroy: () => {},
        webContents: {
          executeJavaScript: async () => ({
            textLength: 120,
            imgCount: 0,
            svgCount: 0,
            scrollWidth: 400,
            scrollHeight: 600,
          }),
          print: (_opts, cb) => {
            if (failNextPrint) {
              failNextPrint = false;
              cb?.(false, 'Simulated printer offline');
              return;
            }
            printDialogCalls += 1;
            cb?.(true);
          },
          printToPDF: async () => {
            pdfExportCalls += 1;
            return makeValidPdfBytes('E2E-9-FMT');
          },
        },
      }),
    });

    registerDesktopIpcHandlers({
      ipcMain: { handle: (ch, listener) => { handlers.set(ch, listener); } },
      db,
      auth,
      dialog: {
        showSaveDialog: async () => ({ canceled: true }),
        showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
      },
      shell: { openExternal: async () => {} },
      getWebContents: () => null,
      printService,
      appVersion: '1.0.0',
      userDataDir: tmpDir,
      platform: 'win32',
    });

    const bridge = createPreloadDesktopBridge(
      async (ch, ...args) => {
        const h = handlers.get(ch);
        assert.ok(h, `Missing handler for ${ch}`);
        return await h({}, ...args);
      },
      'win32',
      '1.0.0'
    );
    mockWin.hkDesktop = bridge;

    const origCreateObjectURL = globalThis.URL.createObjectURL;
    const origRevokeObjectURL = globalThis.URL.revokeObjectURL;
    globalThis.URL.createObjectURL = () => 'blob:mock-pdf';
    globalThis.URL.revokeObjectURL = () => {};
    (globalThis as Record<string, unknown>).setTimeout = ((
      fn: (...args: unknown[]) => void,
      ms?: number,
      ...args: unknown[]
    ) => {
      const id = origSetTimeout(fn, ms, ...args);
      if (typeof ms === 'number' && ms >= 1000 && typeof fn === 'function') {
        pendingCleanupCallbacks.push({ cb: () => fn(...args), id });
      }
      return id;
    }) as typeof setTimeout;

    (globalThis as Record<string, unknown>).window = mockWin;
    (globalThis as Record<string, unknown>).document = mockDoc;
    (globalThis as Record<string, unknown>).HTMLElement = MockElement;

    try {
      const companies = ['HARIKRIPA FRUIT COMPANY', 'JAIRAM DHIRUMAL'];
      const formats: Array<{
        name: string;
        elementId: string;
        paperSize: BillPaperSize;
        compat105?: boolean;
        ledgerFormat?: string;
      }> = [
        { name: 'Small Bill (B7 compat 105×148.5)', elementId: 'mandi-print-area', paperSize: 'b7', compat105: true },
        { name: 'Small Bill (B7 standard 88×125)', elementId: 'mandi-print-area', paperSize: 'b7', compat105: false },
        { name: 'B6', elementId: 'mandi-print-area', paperSize: 'b6' },
        { name: 'A5', elementId: 'mandi-print-area', paperSize: 'a5' },
        { name: 'Medium Bill (Compact)', elementId: 'mandi-print-area', paperSize: 'compact' },
        { name: 'A4', elementId: 'mandi-print-area', paperSize: 'a4' },
        { name: 'A5 Long ST', elementId: 'customer-ledger-preview-print-area', paperSize: 'a5', ledgerFormat: 'a5' },
        { name: 'A5 Short ST', elementId: 'customer-ledger-preview-print-area', paperSize: 'a5', ledgerFormat: 'a5-short' },
        { name: 'A4 Long ST', elementId: 'customer-ledger-preview-print-area', paperSize: 'a4', ledgerFormat: 'a4' },
        { name: 'A4 Short ST', elementId: 'customer-ledger-preview-print-area', paperSize: 'a4', ledgerFormat: 'a4-short' },
      ];

      let expectedCount = 0;
      for (const company of companies) {
        for (const fmt of formats) {
          elementsById.delete('mandi-print-area');
          elementsById.delete('customer-ledger-preview-print-area');
          const el = new MockElement('div', {
            id: fmt.elementId,
            'data-paper-size': fmt.paperSize,
            ...(fmt.elementId === 'mandi-print-area' ? { 'data-bill-kind': 'sale-bill' } : {}),
            ...(fmt.compat105 ? { 'data-compat-105': 'true' } : {}),
            ...(fmt.ledgerFormat ? { 'data-ledger-format': fmt.ledgerFormat } : {}),
          });
          el.innerHTML = `<div class="bill">${company} — ${fmt.name}</div>`;
          if (fmt.compat105) {
            const p1 = new MockElement('div', { class: 'b7-bill-page' });
            p1.innerHTML = `<div>${company} Page 1</div>`;
            el.addB7Page(p1);
          }
          elementsById.set(fmt.elementId, el);

          await triggerPrint(fmt.paperSize, fmt.elementId);
          const pdfRes = await downloadPdfFromElement(fmt.elementId, `test_${fmt.paperSize}.pdf`, fmt.paperSize);
          assert.equal(pdfRes.success, true, `PDF failed for ${company} / ${fmt.name}`);
          expectedCount += 1;
        }
      }

      assert.equal(printDialogCalls, expectedCount, `Expected ${expectedCount} print dialog calls`);
      assert.equal(pdfExportCalls, expectedCount, `Expected ${expectedCount} desktop vector PDF exports`);

      // Verify error recovery: a thrown print error must NEVER permanently lock isPreparingPrint
      const b7El = new MockElement('div', {
        id: 'mandi-print-area',
        'data-paper-size': 'b7',
        'data-compat-105': 'true',
      });
      b7El.innerHTML = '<div>HARIKRIPA Recovery Bill</div>';
      b7El.addB7Page(new MockElement('div', { class: 'b7-bill-page' }));
      elementsById.set('mandi-print-area', b7El);

      failNextPrint = true;
      await assert.rejects(() => triggerPrint('b7', 'mandi-print-area'), /Simulated printer offline/);
      // Next print MUST succeed immediately (not silently swallowed by stuck isPreparingPrint)
      await triggerPrint('b7', 'mandi-print-area');
      assert.equal(printDialogCalls, expectedCount + 1);

      // Verify browser fallback (window.hkDesktop removed) still invokes window.print()
      delete mockWin.hkDesktop;
      await triggerPrint('a5', 'mandi-print-area');
      assert.equal(browserPrintCalls, 1);

      assert.equal(jobStore.size(), 0);

      // Flush PDF download anchor cleanup timers while mock DOM is still active
      for (const entry of pendingCleanupCallbacks.splice(0)) {
        clearTimeout(entry.id);
        entry.cb();
      }
    } finally {
      for (const entry of pendingCleanupCallbacks.splice(0)) {
        clearTimeout(entry.id);
      }
      globalThis.setTimeout = origSetTimeout;
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
      globalThis.URL.createObjectURL = origCreateObjectURL;
      globalThis.URL.revokeObjectURL = origRevokeObjectURL;
      if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
      else (globalThis as Record<string, unknown>).window = prevWindow;
      if (prevDocument === undefined) delete (globalThis as Record<string, unknown>).document;
      else (globalThis as Record<string, unknown>).document = prevDocument;
      if (prevHTMLElement === undefined) delete (globalThis as Record<string, unknown>).HTMLElement;
      else (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    }
  });

  await test('16. Small Bill (B7) pagination regression: 88×125mm & 105×148.5mm, short/medium/long bills, both companies, zero double margins & dynamic non-clipping overflow', async () => {
    const prevWindow = (globalThis as Record<string, unknown>).window;
    const prevDocument = (globalThis as Record<string, unknown>).document;
    const prevHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;
    const origSetTimeout = globalThis.setTimeout;
    const pendingTimers: Array<{ cb: () => void; id: ReturnType<typeof setTimeout> }> = [];

    // 1. Margin & @page contract for BOTH Small Bill paper sizes
    const mStd = getB7PrintPageMargin({ widthMm: 88, heightMm: 125 });
    assert.equal(mStd.css, '1.5mm 2mm 1.5mm 2mm');
    const mCompat = getB7PrintPageMargin({ widthMm: 105, heightMm: 148.5 });
    assert.equal(mCompat.css, '2mm 2.5mm 2mm 2.5mm');

    // 2. React SSR check for short (2), medium (5), long (10) & multi-page (14) items across both companies
    const makeItems = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        id: `it-${i + 1}`,
        fruitId: `f-${i + 1}`,
        fruitName: `APPLE BATCH ${i + 1}`,
        quantity: 2,
        unit: 'Box' as const,
        kg: 20,
        rate: 100,
        amount: 2000,
      }));
    const profiles: CompanyProfile[] = [
      {
        id: 'hfc',
        name: 'HARIKRIPA FRUIT COMPANY',
        shortName: 'HFC',
        shortCode: 'HFC',
        hindiName: 'हरिकृपा फ्रूट कंपनी',
        address: 'Shop 12, Fruit Market',
        phone: '9876543210',
        softwareDevelopedBy: 'Klyia Technology',
        isDefault: true,
        createdAt: '2026-01-01T00:00:00.000Z',
      } as unknown as CompanyProfile,
      {
        id: 'jd',
        name: 'JAIRAM DHIRUMAL',
        shortName: 'JD',
        shortCode: 'JD',
        hindiName: 'जयराम धीरूमल',
        address: 'Shop 24, Fruit Market',
        phone: '9123456789',
        softwareDevelopedBy: 'Klyia Technology',
        isDefault: false,
        createdAt: '2026-01-01T00:00:00.000Z',
      } as unknown as CompanyProfile,
    ];

    for (const profile of profiles) {
      for (const itemCount of [2, 5, 10]) {
        const html = renderToStaticMarkup(
          React.createElement(BillTableCanvas, {
            saleType: 'CREDIT SALE',
            billNumber: `B7-${itemCount}`,
            date: '2026-12-30',
            customerName: 'Sharma Fruits',
            items: makeItems(itemCount),
            expenses: [{ name: 'Freight', amount: 250 }],
            oldBalance: 5000,
            cashReceipt: 1000,
            crateOut: itemCount * 2,
            crateIn: 1,
            crateWeightKg: 10,
            profile,
            pageSize: 'b7',
          })
        );
        const pageDivCount = (html.match(/class="b7-bill-page\b/g) || []).length;
        assert.equal(pageDivCount, 1, `${profile.shortName} ${itemCount}-item B7 bill must render on 1 .b7-bill-page`);
        assert.ok(!html.includes('print:min-h-[128mm]'), 'Must not hardcode print:min-h-[128mm]');
        assert.ok(html.includes('print:min-h-0') && html.includes('print:p-0'), 'Must set print:min-h-0 and print:p-0');
        assert.ok(html.includes((itemCount * 2000).toFixed(2)), 'Totals must remain exact');
      }

      const long14Html = renderToStaticMarkup(
        React.createElement(BillTableCanvas, {
          saleType: 'CREDIT SALE',
          billNumber: 'B7-14',
          date: '2026-12-30',
          customerName: 'Sharma Fruits',
          items: makeItems(14),
          profile,
          pageSize: 'b7',
        })
      );
      const longPages = (long14Html.match(/class="b7-bill-page\b/g) || []).length;
      assert.equal(longPages, 2, `${profile.shortName} 14-item B7 bill should cleanly split across 2 pages`);
      assert.ok(long14Html.includes('APPLE BATCH 14'), 'Final item must never be clipped');
      assert.ok(long14Html.includes('28000.00'), 'Grand total must be intact on final page');
    }

    // 3. Mock DOM verification of dynamic measurement, overflow, bridge sizing, @page & Electron IPC contract
    class MockClassList {
      private set = new Set<string>();
      constructor(initial = '') { initial.split(/\s+/).filter(Boolean).forEach((c) => this.set.add(c)); }
      get length() { return this.set.size; }
      item(i: number) { return Array.from(this.set)[i] ?? null; }
      contains(c: string) { return this.set.has(c); }
      add(...cs: string[]) { cs.forEach((c) => this.set.add(c)); }
      remove(...cs: string[]) { cs.forEach((c) => this.set.delete(c)); }
    }
    class MockStyle {
      cssText = '';
      props = new Map<string, string>();
      setProperty(k: string, v: string, priority?: string) {
        this.props.set(k, priority ? `${v} !${priority}` : v);
        (this as unknown as Record<string, unknown>)[k] = v;
      }
      get(k: string) { return this.props.get(k); }
    }
    class MockNode {
      tagName: string;
      id = '';
      className = '';
      classList: MockClassList;
      style = new MockStyle();
      attrs = new Map<string, string>();
      children: MockNode[] = [];
      innerHTML = '';
      textContent = '';
      measuredHeight = 0;
      get scrollHeight() { return this.measuredHeight; }
      private map = new Map<string, MockNode | MockNode[]>();

      constructor(tag: string, attrs: Record<string, string> = {}) {
        this.tagName = tag.toUpperCase();
        this.classList = new MockClassList(attrs.class || '');
        this.className = attrs.class || '';
        for (const [k, v] of Object.entries(attrs)) this.setAttribute(k, v);
      }
      getAttribute(k: string) { return this.attrs.get(k) ?? null; }
      setAttribute(k: string, v: string) {
        this.attrs.set(k, v);
        if (k === 'id') this.id = v;
        if (k === 'class') { this.className = v; this.classList = new MockClassList(v); }
      }
      removeAttribute(k: string) { this.attrs.delete(k); }
      registerSelector(sel: string, val: MockNode | MockNode[]) { this.map.set(sel, val); }
      querySelector(sel: string): MockNode | null {
        const v = this.map.get(sel);
        return Array.isArray(v) ? v[0] ?? null : v ?? null;
      }
      querySelectorAll(sel: string): MockNode[] {
        const v = this.map.get(sel);
        if (!v) return [];
        return Array.isArray(v) ? v : [v];
      }
      appendChild(child: MockNode) {
        this.children.push(child);
        if (child.innerHTML || child.textContent) {
          this.innerHTML = child.innerHTML || child.textContent;
        }
        return child;
      }
      removeChild(child: MockNode) {
        this.children = this.children.filter((c) => c !== child);
        return child;
      }
      contains(child: MockNode) { return this.children.includes(child); }
      remove() {}
      click() {}
      getBoundingClientRect() { return { width: 378, height: this.measuredHeight }; }
      cloneNode(): MockNode {
        const c = new MockNode(this.tagName, Object.fromEntries(this.attrs.entries()));
        c.innerHTML = this.innerHTML;
        c.textContent = this.textContent;
        c.measuredHeight = this.measuredHeight;
        for (const [sel, val] of this.map.entries()) {
          c.registerSelector(sel, Array.isArray(val) ? val.map((n) => n.cloneNode()) : val.cloneNode());
        }
        return c;
      }
    }

    const byId = new Map<string, MockNode>();
    const head = new MockNode('head');
    const body = new MockNode('body');
    const htmlEl = new MockNode('html');
    const styleNode = new MockNode('style', { id: 'dynamic-print-page-style' });
    byId.set('dynamic-print-page-style', styleNode);

    const capturedPrints: Array<{ options: Record<string, unknown>; html: string }> = [];
    const capturedPdfs: Array<{ options: Record<string, unknown>; html: string }> = [];
    let lastHtml = '';

    const mockDoc = {
      title: 'HariKripa B7 Test',
      baseURI: 'app://harikripa/',
      documentElement: htmlEl,
      head: {
        appendChild: (n: MockNode) => {
          if (n.id) byId.set(n.id, n);
          return head.appendChild(n);
        },
        querySelectorAll: (sel: string) => (sel.includes('style') ? [styleNode] : []),
      },
      body,
      getElementById: (id: string) => byId.get(id) ?? null,
      createElement: (tag: string) => {
        const n = new MockNode(tag);
        if (tag === 'a') n.click = () => {};
        return n;
      },
    };

    const printService = new ElectronPrintService({
      jobStore: createPrintJobStore(5000),
      readyToShowTimeoutMs: 5,
      settleDelayMs: 0,
      logger: { error: () => {} },
      createWindow: () => ({
        loadURL: async (url: string) => {
          lastHtml = url;
        },
        once: (_e, cb) => cb(),
        isDestroyed: () => false,
        destroy: () => {},
        webContents: {
          executeJavaScript: async () => ({ textLength: 120, imgCount: 1, svgCount: 0, scrollWidth: 380, scrollHeight: 460 }),
          print: (options, cb) => {
            capturedPrints.push({ options, html: lastHtml });
            cb?.(true);
          },
          printToPDF: async (options) => {
            capturedPdfs.push({ options, html: lastHtml });
            return makeValidPdfBytes('B7-TEST');
          },
        },
      }),
    });

    const mockWin: Record<string, unknown> = {
      location: { href: 'app://harikripa/' },
      addEventListener: () => {},
      removeEventListener: () => {},
      requestAnimationFrame: (cb: () => void) => cb(),
      print: () => { throw new Error('Must use Electron desktop print'); },
      hkDesktop: {
        isDesktop: true,
        platform: 'win32',
        appVersion: '1.0.0',
        print: {
          printCurrentView: async (opts: DesktopPrintOptions) => {
            lastHtml = opts.html || '';
            await printService.printHtml({
              html: opts.html || '',
              pageSize: opts.pageSize,
              widthMm: opts.widthMm,
              heightMm: opts.heightMm,
              title: opts.title,
              silent: opts.silent,
            });
            return true;
          },
          exportCurrentPdf: async (opts: DesktopPdfExportOptions) => {
            lastHtml = opts.html || '';
            return await printService.exportHtmlPdf({
              html: opts.html || '',
              pageSize: opts.pageSize,
              widthMm: opts.widthMm,
              heightMm: opts.heightMm,
              title: opts.title,
            });
          },
        },
      },
    };

    const origCreateObjectURL = globalThis.URL.createObjectURL;
    const origRevokeObjectURL = globalThis.URL.revokeObjectURL;
    globalThis.URL.createObjectURL = () => 'blob:mock-b7-pdf';
    globalThis.URL.revokeObjectURL = () => {};
    (globalThis as Record<string, unknown>).setTimeout = ((fn: (...a: unknown[]) => void, ms?: number, ...a: unknown[]) => {
      const id = origSetTimeout(fn, ms, ...a);
      if (typeof ms === 'number' && ms >= 1000 && typeof fn === 'function') {
        pendingTimers.push({ cb: () => fn(...a), id });
      }
      return id;
    }) as typeof setTimeout;
    (globalThis as Record<string, unknown>).window = mockWin;
    (globalThis as Record<string, unknown>).document = mockDoc;
    (globalThis as Record<string, unknown>).HTMLElement = MockNode;

    try {
      const buildB7MockBill = (compat105: boolean, measuredHeightPx: number) => {
        const root = new MockNode('div', {
          id: 'mandi-print-area',
          'data-paper-size': 'b7',
          'data-bill-kind': 'sale-bill',
          ...(compat105 ? { 'data-compat-105': 'true' } : {}),
        });
        const page = new MockNode('div', { class: 'b7-bill-page' });
        page.measuredHeight = measuredHeightPx;
        const frame = new MockNode('div', { class: 'b7-bill-frame' });
        const bridge = new MockNode('div', { class: 'b7-columns-fill' });
        const bridgeTable = new MockNode('table');
        const bridgeRow = new MockNode('tr');
        bridgeTable.registerSelector('tr', bridgeRow);
        bridge.registerSelector('table', bridgeTable);
        page.registerSelector('.b7-bill-frame', frame);
        page.registerSelector('.b7-columns-fill', bridge);
        page.innerHTML = '<div>HARIKRIPA FRUIT COMPANY B7 BILL</div>';
        root.innerHTML = '<div class="b7-bill-page">HARIKRIPA FRUIT COMPANY B7 BILL</div>';
        root.registerSelector('.b7-bill-page', [page]);
        return { root, page, frame, bridge, bridgeTable };
      };

      // Case A: Compat 105×148.5mm short/medium bill fits on 1 page -> exact @page, min-height: 0, break-inside: avoid, safe bridge
      const compatFit = buildB7MockBill(true, 360);
      byId.set('mandi-print-area', compatFit.root);
      applyPrintPageSize('b7', 'mandi-print-area');
      assert.match(styleNode.textContent, /size:\s*105mm 148\.5mm/);
      assert.match(styleNode.textContent, /margin:\s*2mm 2\.5mm 2mm 2\.5mm/);

      const standaloneCompat = buildStandalonePrintHtml(compatFit.root as unknown as HTMLElement, {
        title: 'B7 Compat',
        printTargetId: 'mandi-print-area',
        pageSize: 'b7',
        widthMm: 105,
        heightMm: 148.5,
      });
      assert.match(standaloneCompat, /size:\s*105mm 148\.5mm/);
      assert.match(standaloneCompat, /margin:\s*2mm 2\.5mm 2mm 2\.5mm/);

      await triggerPrint('b7', 'mandi-print-area');
      await downloadPdfFromElement('mandi-print-area', 'b7_compat_fit.pdf', 'b7');
      assert.equal('pageSize' in capturedPrints[0].options, false, 'B7 105×148.5 must omit custom micron pageSize on Windows native print');
      assert.equal(capturedPrints[0].options.scaleFactor, 100);
      assert.equal(capturedPrints[0].options.landscape, false);
      assert.deepEqual(capturedPrints[0].options.margins, { marginType: 'none' });
      assert.equal(capturedPdfs[0].options.preferCSSPageSize, true);
      assert.deepEqual(capturedPdfs[0].options.margins, { top: 0, bottom: 0, left: 0, right: 0 });

      // Case B: Non-compat 88×125mm standard B7 -> exact 88×125mm @page, zero double margins, safe native print
      const stdShort = buildB7MockBill(false, 320);
      byId.set('mandi-print-area', stdShort.root);
      applyPrintPageSize('b7', 'mandi-print-area');
      assert.match(styleNode.textContent, /size:\s*88mm 125mm/);
      assert.match(styleNode.textContent, /margin:\s*1\.5mm 2mm 1\.5mm 2mm/);
      await triggerPrint('b7', 'mandi-print-area');
      await downloadPdfFromElement('mandi-print-area', 'b7_std_fit.pdf', 'b7');
      assert.equal('pageSize' in capturedPrints[1].options, false, 'B7 88×125 must omit custom micron pageSize on Windows native print');
      assert.equal(capturedPrints[1].options.scaleFactor, 100);
      assert.equal(capturedPrints[1].options.landscape, false);

      // Case C: Directly inspect mounted clone attributes for fit vs overflow on 105×148.5mm & 88×125mm
      const mount = new MockNode('div', { id: 'erp-isolated-print-mount' });
      byId.set('erp-isolated-print-mount', mount);
      // Verify prepareB7PagesForPrint via triggerPrint() on overflow case: height 620px > 538px printable
      let capturedOverflowPage: MockNode | null = null;
      const origMountAppend = mount.appendChild.bind(mount);
      mount.appendChild = (child: MockNode) => {
        const pages = child.querySelectorAll('.b7-bill-page');
        if (pages[0]) capturedOverflowPage = pages[0];
        return origMountAppend(child);
      };
      const overflowBill = buildB7MockBill(true, 620);
      byId.set('mandi-print-area', overflowBill.root);
      await triggerPrint('b7', 'mandi-print-area');
      assert.ok(capturedOverflowPage !== null);
      assert.equal((capturedOverflowPage as MockNode).getAttribute('data-b7-overflow'), 'true');
      assert.equal((capturedOverflowPage as MockNode).style.get('min-height'), '0 !important');
      assert.equal((capturedOverflowPage as MockNode).style.get('max-height'), 'none !important');
      assert.equal((capturedOverflowPage as MockNode).style.get('overflow'), 'visible !important');
      assert.equal((capturedOverflowPage as MockNode).style.get('break-inside'), 'auto !important');
      assert.equal((capturedOverflowPage as MockNode).style.get('padding'), '0 !important');
      const overflowBridge = (capturedOverflowPage as MockNode).querySelector('.b7-columns-fill')!;
      assert.equal(overflowBridge.style.get('display'), 'none !important');

      // Case D: Fitting short bill gets block layout, min-height: 0, break-inside: avoid, active bounded bridge
      let capturedFitPage: MockNode | null = null;
      mount.appendChild = (child: MockNode) => {
        const pages = child.querySelectorAll('.b7-bill-page');
        if (pages[0]) capturedFitPage = pages[0];
        return origMountAppend(child);
      };
      const fitBill = buildB7MockBill(true, 360);
      byId.set('mandi-print-area', fitBill.root);
      await triggerPrint('b7', 'mandi-print-area');
      assert.ok(capturedFitPage !== null);
      assert.equal((capturedFitPage as MockNode).getAttribute('data-b7-overflow'), null);
      assert.equal((capturedFitPage as MockNode).style.get('display'), 'block !important');
      assert.equal((capturedFitPage as MockNode).style.get('min-height'), '0 !important');
      assert.equal((capturedFitPage as MockNode).style.get('padding'), '0 !important');
      assert.equal((capturedFitPage as MockNode).style.get('break-inside'), 'avoid !important');
      assert.equal((capturedFitPage as MockNode).style.get('break-after'), 'auto !important');
      const fitBridge = (capturedFitPage as MockNode).querySelector('.b7-columns-fill')!;
      assert.equal(fitBridge.getAttribute('data-b7-bridge'), 'active');
      const bridgeHeightPx = parseInt(String(fitBridge.style.get('height') || '0'), 10);
      assert.ok(bridgeHeightPx > 0 && 360 + bridgeHeightPx <= Math.floor((148.5 - 4 - 2) * (96 / 25.4)) - 8);

      // Case E: Non-B7 formats remain completely untouched
      const a4Node = new MockNode('div', { id: 'mandi-print-area', 'data-paper-size': 'a4', 'data-bill-kind': 'sale-bill' });
      byId.set('mandi-print-area', a4Node);
      applyPrintPageSize('a4', 'mandi-print-area');
      assert.match(styleNode.textContent, /margin:\s*2\.5mm 4mm 3mm 4mm/);
      applyPrintPageSize('a5', 'mandi-print-area');
      assert.match(styleNode.textContent, /margin:\s*2\.5mm 3\.5mm 2\.5mm 3\.5mm/);
      applyPrintPageSize('b6', 'mandi-print-area');
      assert.match(styleNode.textContent, /margin:\s*2\.5mm 3mm 2mm 3mm/);
      applyPrintPageSize('compact', 'mandi-print-area');
      assert.match(styleNode.textContent, /margin:\s*2\.5mm 3\.5mm 2mm 3\.5mm/);

      for (const entry of pendingTimers.splice(0)) {
        clearTimeout(entry.id);
        entry.cb();
      }
    } finally {
      for (const entry of pendingTimers.splice(0)) clearTimeout(entry.id);
      globalThis.setTimeout = origSetTimeout;
      globalThis.URL.createObjectURL = origCreateObjectURL;
      globalThis.URL.revokeObjectURL = origRevokeObjectURL;
      if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
      else (globalThis as Record<string, unknown>).window = prevWindow;
      if (prevDocument === undefined) delete (globalThis as Record<string, unknown>).document;
      else (globalThis as Record<string, unknown>).document = prevDocument;
      if (prevHTMLElement === undefined) delete (globalThis as Record<string, unknown>).HTMLElement;
      else (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    }
  });

  await test('17. Windows desktop print parity: no custom micron DEVMODE, scaleFactor 100, zoom reset, visible preview window, all 10 formats @page/max-width, and 0x800705b4 error guidance', async () => {
    // 1. buildNativePrintOptions() across all 6 physical specs
    const specs: Array<{ size: string; dims?: { widthMm?: number; heightMm?: number }; expectedPageSize?: 'A4' | 'A5' }> = [
      { size: 'b7', dims: undefined },
      { size: 'b7', dims: { widthMm: 105, heightMm: 148.5 } },
      { size: 'b6' },
      { size: 'compact' },
      { size: 'a5', expectedPageSize: 'A5' },
      { size: 'a4', expectedPageSize: 'A4' },
    ];
    for (const s of specs) {
      const sizeSpec = resolvePrintPageSize(s.size, s.dims);
      const nativeOpts = buildNativePrintOptions(sizeSpec, { silent: false });
      assert.equal(nativeOpts.scaleFactor, 100, `${sizeSpec.label} must lock scaleFactor to 100`);
      assert.equal(nativeOpts.landscape, false, `${sizeSpec.label} must stay portrait`);
      assert.equal(nativeOpts.printBackground, true);
      assert.deepEqual(nativeOpts.margins, { marginType: 'none' });
      if (s.expectedPageSize) {
        assert.equal(nativeOpts.pageSize, s.expectedPageSize);
      } else {
        assert.equal('pageSize' in nativeOpts, false, `${sizeSpec.label} must NOT pass custom micron pageSize or force A4`);
      }
    }

    // 2. Zoom reset & visible preview window behavior in ElectronPrintService
    const jobStore = createPrintJobStore();
    const zoomCalls: string[] = [];
    const previewEvents: string[] = [];
    const windowOpts: Array<Record<string, unknown>> = [];
    const svc = new ElectronPrintService({
      jobStore,
      settleDelayMs: 0,
      readyToShowTimeoutMs: 20,
      logger: { error: () => {} },
      createWindow: (opts) => {
        windowOpts.push(opts);
        const tag = windowOpts.length;
        return {
          loadURL: async () => { previewEvents.push(`load:${tag}`); },
          center: () => { previewEvents.push(`center:${tag}`); },
          show: () => { previewEvents.push(`show:${tag}`); },
          isDestroyed: () => false,
          destroy: () => { previewEvents.push(`destroy:${tag}`); },
          webContents: {
            setZoomFactor: (f) => { zoomCalls.push(`zf:${tag}:${f}`); },
            setZoomLevel: (l) => { zoomCalls.push(`zl:${tag}:${l}`); },
            setVisualZoomLevelLimits: (min, max) => { zoomCalls.push(`vl:${tag}:${min}-${max}`); },
            executeJavaScript: async () => ({
              textLength: 80,
              imgCount: 1,
              svgCount: 0,
              scrollWidth: 420,
              scrollHeight: 620,
            }),
            print: (_o, cb) => {
              previewEvents.push(`print:${tag}`);
              cb?.(true);
            },
            printToPDF: async () => {
              previewEvents.push(`pdf:${tag}`);
              return makeValidPdfBytes('WIN10');
            },
          },
        };
      },
    });

    // Job 1: interactive print -> zooms reset to 1, window shown centered right before print
    await svc.printHtml({ html: SAMPLE_BILL_HTML, pageSize: 'b7', widthMm: 105, heightMm: 148.5, title: 'CS-101', silent: false });
    assert.equal(windowOpts[0].show, false, 'Window stays hidden during load to avoid blank flash');
    assert.match(String(windowOpts[0].title), /Print Preview \(B7 \(105x148\.5mm\)\)/);
    assert.equal((windowOpts[0].webPreferences as Record<string, unknown>).zoomFactor, 1);
    assert.ok(previewEvents.indexOf('center:1') < previewEvents.indexOf('show:1'));
    assert.ok(previewEvents.indexOf('show:1') < previewEvents.indexOf('print:1'));
    assert.ok(zoomCalls.filter((c) => c === 'zf:1:1').length >= 2, 'Zoom factor must reset before and after loadURL');
    assert.ok(zoomCalls.filter((c) => c === 'zl:1:0').length >= 2, 'Zoom level must reset before and after loadURL');

    // Job 2: silent print -> window stays hidden
    await svc.printHtml({ html: SAMPLE_BILL_HTML, pageSize: 'a5', silent: true });
    assert.equal(previewEvents.includes('show:2'), false, 'Silent print must not show preview window');

    // Job 3: PDF export -> window stays hidden
    await svc.exportHtmlPdf({ html: SAMPLE_BILL_HTML, pageSize: 'a4' });
    assert.equal(previewEvents.includes('show:3'), false, 'PDF export must not show preview window');

    // 3. Actionable Windows printer error messages (especially 0x800705b4)
    const timeoutMsg = formatNativePrintError('Windows print failed: 0x800705b4', 'B7 (105x148.5mm)');
    assert.match(timeoutMsg, /timed out/i);
    assert.match(timeoutMsg, /0x800705b4/);
    assert.match(timeoutMsg, /custom paper sizes/i);
    assert.match(timeoutMsg, /Download PDF/i);

    const spoolerMsg = formatNativePrintError('RPC server unavailable / Print Spooler stopped', 'A5');
    assert.match(spoolerMsg, /Print Spooler/i);

    const offlineMsg = formatNativePrintError('Printer offline', 'A4');
    assert.match(offlineMsg, /online/i);

    const ipcSrc = fs.readFileSync(path.resolve('electron/ipcHandlers.ts'), 'utf8');
    assert.match(ipcSrc, /buildNativePrintOptions\(sizeSpec,\s*\{\s*silent\s*\}\)/);
    assert.match(ipcSrc, /formatNativePrintError\(failureReason,\s*sizeSpec\.label\)/);

    // 4. All 10 formats emit exact @page, zoom: 1 !important, and max-width in mm in standalone print HTML
    const tenFormats: Array<{
      label: string;
      size: BillPaperSize;
      widthMm: number;
      heightMm: number;
      targetId: string;
      ledgerOverride?: 'a5' | 'a5-short' | 'a4' | 'a4-short';
      expectedRule: string;
    }> = [
      { label: 'Small Bill 88×125', size: 'b7', widthMm: 88, heightMm: 125, targetId: 'mandi-print-area', expectedRule: '88mm 125mm' },
      { label: 'Small Bill 105×148.5', size: 'b7', widthMm: 105, heightMm: 148.5, targetId: 'mandi-print-area', expectedRule: '105mm 148.5mm' },
      { label: 'B6', size: 'b6', widthMm: 125, heightMm: 176, targetId: 'mandi-print-area', expectedRule: '125mm 176mm' },
      { label: 'A5', size: 'a5', widthMm: 148, heightMm: 210, targetId: 'mandi-print-area', expectedRule: 'A5 portrait' },
      { label: 'Medium Bill Compact', size: 'compact', widthMm: 140, heightMm: 210, targetId: 'mandi-print-area', expectedRule: '140mm 210mm' },
      { label: 'A4', size: 'a4', widthMm: 210, heightMm: 297, targetId: 'mandi-print-area', expectedRule: 'A4 portrait' },
      { label: 'A5 Long ST', size: 'a5', widthMm: 148, heightMm: 210, targetId: 'customer-ledger-preview-print-area', ledgerOverride: 'a5', expectedRule: 'A5 portrait' },
      { label: 'A5 Short ST', size: 'a5', widthMm: 148, heightMm: 210, targetId: 'customer-ledger-preview-print-area', ledgerOverride: 'a5-short', expectedRule: 'A5 portrait' },
      { label: 'A4 Long ST', size: 'a4', widthMm: 210, heightMm: 297, targetId: 'customer-ledger-preview-print-area', ledgerOverride: 'a4', expectedRule: 'A4 portrait' },
      { label: 'A4 Short ST', size: 'a4', widthMm: 210, heightMm: 297, targetId: 'customer-ledger-preview-print-area', ledgerOverride: 'a4-short', expectedRule: 'A4 portrait' },
    ];

    const prevDoc = (globalThis as Record<string, unknown>).document;
    const companies = ['HARIKRIPA FRUIT COMPANY', 'JAIRAM DHIRUMAL'];
    try {
      for (const company of companies) {
        for (const fmt of tenFormats) {
          if (fmt.label === 'Small Bill 105×148.5') {
            (globalThis as Record<string, unknown>).document = {
              baseURI: 'app://harikripa/',
              head: { querySelectorAll: () => [] },
              getElementById: (id: string) =>
                id === 'mandi-print-area'
                  ? {
                      id,
                      getAttribute: (attr: string) =>
                        attr === 'data-compat-105' ? 'true' : attr === 'data-bill-kind' ? 'sale-bill' : null,
                      classList: { contains: () => false },
                    }
                  : null,
            };
          } else {
            (globalThis as Record<string, unknown>).document = {
              baseURI: 'app://harikripa/',
              head: { querySelectorAll: () => [] },
              getElementById: (id: string) =>
                id === fmt.targetId
                  ? {
                      id,
                      getAttribute: (attr: string) =>
                        attr === 'data-bill-kind'
                          ? 'sale-bill'
                          : attr === 'data-ledger-format'
                          ? fmt.ledgerOverride ?? null
                          : null,
                      classList: { contains: () => false },
                    }
                  : null,
            };
          }

          const cfg = resolvePrintPageConfig(fmt.size, fmt.targetId, fmt.ledgerOverride);
          assert.equal(cfg.pageSizeRule, fmt.expectedRule, `${fmt.label} pageSizeRule mismatch`);
          const html = buildStandalonePrintHtml(
            { innerHTML: `<div id="${fmt.targetId}"><h1>${company}</h1><p>${fmt.label}</p></div>` } as HTMLElement,
            {
              title: `${company} — ${fmt.label}`,
              printTargetId: fmt.targetId,
              pageSize: fmt.size,
              widthMm: fmt.widthMm,
              heightMm: fmt.heightMm,
              pageSizeRule: cfg.pageSizeRule,
              marginCss: cfg.marginCss,
              printableWidthMm: cfg.printableWidthMm,
            }
          );
          assert.ok(html.includes(`size: ${fmt.expectedRule};`), `${fmt.label} missing @page size`);
          assert.ok(html.includes(`margin: ${cfg.marginCss};`), `${fmt.label} missing @page margin`);
          assert.ok(html.includes('zoom: 1 !important;'), `${fmt.label} missing zoom: 1 lock`);
          assert.ok(html.includes('transform: none !important;'), `${fmt.label} missing transform: none lock`);
          assert.ok(html.includes(`max-width: ${cfg.printableWidthMm}mm !important;`), `${fmt.label} missing physical printable max-width`);
        }
      }
    } finally {
      if (prevDoc === undefined) delete (globalThis as Record<string, unknown>).document;
      else (globalThis as Record<string, unknown>).document = prevDoc;
    }

    // 5. Verify no-target fallback in triggerPrint passes widthMm and heightMm
    const engineSrc = fs.readFileSync(path.resolve('src/utils/pdfAndShareEngine.ts'), 'utf8');
    assert.match(engineSrc, /const fallbackSpec = resolvePaperSizeSpec\(chosenSize\);[\s\S]{0,160}widthMm:\s*fallbackSpec\.widthMm,[\s\S]{0,80}heightMm:\s*fallbackSpec\.heightMm/);
  });

  await test('18. HP Laser 108 & 0x80040004 compatibility: A4 top-left carrier at 100% scale, exact printable width across all 10 formats, safe retry/error reporting, and untouched Download PDF', async () => {
    // 1. Printer classification
    assert.equal(isKnownA4LaserPrinter('HP Laser 108a'), true);
    assert.equal(isKnownA4LaserPrinter('HP Laser 108w'), true);
    assert.equal(isKnownA4LaserPrinter('HP LaserJet M1005 MFP'), true);
    assert.equal(isKnownA4LaserPrinter('Canon LBP2900'), true);
    assert.equal(isKnownA4LaserPrinter('Brother HL-L2321D'), true);
    assert.equal(isKnownA4LaserPrinter('Epson TM-T82 Thermal'), false);
    assert.equal(isKnownA4LaserPrinter('TSC TE244 Label Printer'), false);
    assert.equal(isKnownA4LaserPrinter('Xprinter XP-80'), false);
    assert.equal(isKnownA4LaserPrinter('POS-58 Receipt'), false);
    assert.equal(isKnownA4LaserPrinter(null), false);

    // 2. Standard vs sub-A5 driver paper safety
    assert.equal(isDriverSafeStandardPaperSize(resolvePrintPageSize('a4')), true);
    assert.equal(isDriverSafeStandardPaperSize(resolvePrintPageSize('a5')), true);
    assert.equal(isDriverSafeStandardPaperSize(resolvePrintPageSize('b7')), false);
    assert.equal(isDriverSafeStandardPaperSize(resolvePrintPageSize('b7', { widthMm: 105, heightMm: 148.5 })), false);
    assert.equal(isDriverSafeStandardPaperSize(resolvePrintPageSize('b6')), false);
    assert.equal(isDriverSafeStandardPaperSize(resolvePrintPageSize('compact')), false);

    // 3. Error classification
    assert.equal(isUnsupportedPaperOrPrintError('0x80040004'), true);
    assert.equal(isUnsupportedPaperOrPrintError('Windows print error: 0x800705b4'), true);
    assert.equal(isUnsupportedPaperOrPrintError('Unsupported paper size'), true);
    assert.equal(isUnsupportedPaperOrPrintError('Invalid DEVMODE configuration'), true);
    assert.equal(isUnsupportedPaperOrPrintError('Print job canceled'), false);
    assert.equal(isUnsupportedPaperOrPrintError('Printer offline'), false);

    // 4. Download PDF vs Physical Print HTML separation
    const prevDoc = (globalThis as Record<string, unknown>).document;
    try {
      (globalThis as Record<string, unknown>).document = {
        baseURI: 'app://harikripa/',
        head: { querySelectorAll: () => [] },
        getElementById: () => null,
      };
      const pdfHtml = buildStandalonePrintHtml(
        { innerHTML: '<div id="mandi-print-area" data-paper-size="b7"><h1>HARIKRIPA FRUIT COMPANY</h1><p>Small Bill</p></div>' } as HTMLElement,
        {
          title: 'Small Bill PDF',
          printTargetId: 'mandi-print-area',
          pageSize: 'b7',
          widthMm: 88,
          heightMm: 125,
          pageSizeRule: '88mm 125mm',
          marginCss: '1.5mm 2mm 1.5mm 2mm',
          printableWidthMm: 84,
        }
      );
      assert.ok(pdfHtml.includes('size: 88mm 125mm;'), 'PDF HTML must keep exact 88×125mm @page size');
      assert.ok(pdfHtml.includes('margin: 0 auto !important;'), 'PDF HTML must stay untouched');
      assert.ok(pdfHtml.includes('data-printable-width-mm="84"'), 'PDF HTML should record exact printable width');
      assert.equal(pdfHtml.includes('electron-a4-carrier-override'), false, 'PDF HTML must NEVER use A4 carrier');

      const physicalHtml = buildStandalonePrintHtml(
        { innerHTML: '<div id="mandi-print-area" data-paper-size="b7"><h1>HARIKRIPA FRUIT COMPANY</h1><p>Small Bill</p></div>' } as HTMLElement,
        {
          title: 'Small Bill Print',
          printTargetId: 'mandi-print-area',
          pageSize: 'b7',
          widthMm: 88,
          heightMm: 125,
          pageSizeRule: '88mm 125mm',
          marginCss: '1.5mm 2mm 1.5mm 2mm',
          printableWidthMm: 84,
          alignTopCenter: true,
        }
      );
      assert.ok(physicalHtml.includes('margin: 0 auto !important;'), 'Physical print HTML must preserve horizontal centering');
      assert.ok(physicalHtml.includes('margin-top: 0 !important;'), 'Physical print HTML must start cleanly at the top');
      assert.ok(physicalHtml.includes('transform-origin: top center !important;'));
      assert.equal(physicalHtml.includes('text-align: left !important;'), false, 'Physical print HTML must never force text-align: left');
      assert.equal(/(?:^|[\s;{])left:\s*0\s*!important;/m.test(physicalHtml), false, 'Physical print HTML must never force left: 0');

      // 5. buildA4CarrierHtml preserves exact printable width & top-center alignment for ALL 10 formats
      const allTen: Array<{ label: string; size: string; w: number; h: number; printableW: number }> = [
        { label: 'Small Bill 88×125', size: 'b7', w: 88, h: 125, printableW: 84 },
        { label: 'Small Bill 105×148.5', size: 'b7', w: 105, h: 148.5, printableW: 100 },
        { label: 'B6', size: 'b6', w: 125, h: 176, printableW: 119 },
        { label: 'A5', size: 'a5', w: 148, h: 210, printableW: 141 },
        { label: 'Medium Bill Compact', size: 'compact', w: 140, h: 210, printableW: 133 },
        { label: 'A4', size: 'a4', w: 210, h: 297, printableW: 202 },
        { label: 'A5 Long ST', size: 'a5', w: 148, h: 210, printableW: 138 },
        { label: 'A5 Short ST', size: 'a5', w: 148, h: 210, printableW: 138 },
        { label: 'A4 Long ST', size: 'a4', w: 210, h: 297, printableW: 196 },
        { label: 'A4 Short ST', size: 'a4', w: 210, h: 297, printableW: 196 },
      ];
      for (const f of allTen) {
        const spec = resolvePrintPageSize(f.size, { widthMm: f.w, heightMm: f.h });
        const raw = buildStandalonePrintHtml(
          { innerHTML: `<div id="mandi-print-area"><h1>HARIKRIPA FRUIT COMPANY</h1><p>${f.label}</p></div>` } as HTMLElement,
          {
            title: f.label,
            printTargetId: 'mandi-print-area',
            pageSize: f.size as BillPaperSize,
            widthMm: f.w,
            heightMm: f.h,
            printableWidthMm: f.printableW,
            alignTopCenter: true,
          }
        );
        const carrier = buildA4CarrierHtml(raw, spec);
        assert.ok(carrier.includes('id="electron-a4-carrier-override"'), `${f.label} missing carrier style`);
        assert.ok(carrier.includes('size: A4 portrait;'), `${f.label} carrier must use driver-safe A4 portrait`);
        assert.ok(carrier.includes(`width: ${f.printableW}mm !important;`), `${f.label} carrier lost exact printable width`);
        assert.ok(carrier.includes('max-width: 100% !important;'), `${f.label} carrier must keep max-width: 100% safety`);
        assert.ok(carrier.includes('box-sizing: border-box !important;'), `${f.label} carrier must use border-box sizing`);
        assert.ok(carrier.includes(`max-width: ${f.printableW}mm !important;`), `${f.label} standalone print HTML must preserve exact bill width`);
        assert.ok(carrier.includes(`data-requested-paper-mm="${f.w}x${f.h}"`), `${f.label} must record requested dimensions`);
        assert.ok(carrier.includes(`data-carrier-printable-width-mm="${f.printableW}"`));
        assert.ok(carrier.includes('data-print-carrier="a4-top-center"'));
        assert.ok(carrier.includes('zoom: 1 !important;'));
        assert.ok(carrier.includes('transform-origin: top center !important;'));
        assert.ok(carrier.includes('margin: 0 auto !important;'), `${f.label} must remain horizontally centered`);
        assert.equal(carrier.includes('text-align: left !important;'), false, `${f.label} must never force text-align: left`);
        assert.equal(/(?:^|[\s;{])left:\s*0\s*!important;/m.test(carrier), false, `${f.label} must never force left: 0`);
        assert.equal(carrier.includes('margin-left: 0 !important;'), false, `${f.label} must never force margin-left: 0`);
        assert.equal(carrier.includes('margin-right: 0 !important;'), false, `${f.label} must never force margin-right: 0`);
        assert.ok(carrier.includes('HARIKRIPA FRUIT COMPANY'));
      }

      // 6. HP Laser 108 proactive detection via getPrintersAsync -> A4 top-left carrier on first print dialog
      const hpJobStore = createPrintJobStore();
      const hpPrintOpts: Array<Record<string, unknown>> = [];
      const hpHtmlServed: string[] = [];
      const hpTitles: string[] = [];
      let hpShowCount = 0;

      const hpSvc = new ElectronPrintService({
        jobStore: hpJobStore,
        settleDelayMs: 0,
        readyToShowTimeoutMs: 20,
        logger: { error: () => {}, info: () => {} },
        createWindow: (opts) => {
          hpTitles.push(String(opts.title));
          return {
            loadURL: async (url) => {
              hpHtmlServed.push(hpJobStore.resolveByUrl(url) || '');
            },
            center: () => {},
            show: () => { hpShowCount++; },
            isDestroyed: () => false,
            destroy: () => {},
            webContents: {
              getPrintersAsync: async () => [{ name: 'HP Laser 108a', displayName: 'HP Laser 108a', isDefault: true }],
              executeJavaScript: async () => ({ textLength: 60, imgCount: 0, svgCount: 0, scrollWidth: 320, scrollHeight: 450 }),
              print: (opts, cb) => {
                hpPrintOpts.push(opts);
                cb?.(true);
              },
              printToPDF: async () => makeValidPdfBytes('HP'),
            },
          };
        },
      });

      const hpOk = await hpSvc.printHtml({
        html: physicalHtml,
        pageSize: 'b7',
        widthMm: 88,
        heightMm: 125,
        title: 'Small Bill B7',
        silent: false,
      });
      assert.equal(hpOk, true);
      assert.equal(hpPrintOpts.length, 1, 'HP Laser 108 should print cleanly on A4 carrier without failing first');
      assert.equal(hpShowCount, 1, 'Preview window should appear once with no flicker');
      assert.equal(hpPrintOpts[0].pageSize, 'A4');
      assert.equal(hpPrintOpts[0].scaleFactor, 100);
      assert.equal(hpPrintOpts[0].landscape, false);
      assert.deepEqual(hpPrintOpts[0].margins, { marginType: 'printableArea' });
      assert.match(hpTitles[1], /on A4 Top-Center, 100%/);
      assert.ok(hpHtmlServed[1].includes('electron-a4-carrier-override'));
      assert.ok(hpHtmlServed[1].includes('width: 84mm !important;'));
      assert.equal(hpJobStore.size(), 0);

      // 7. Unknown printer failing with 0x80040004 -> retries ONCE on A4 Top-Left Carrier and succeeds
      const retryJobStore = createPrintJobStore();
      const retryOpts: Array<Record<string, unknown>> = [];
      const retryHtml: string[] = [];
      const retrySvc = new ElectronPrintService({
        jobStore: retryJobStore,
        settleDelayMs: 0,
        readyToShowTimeoutMs: 20,
        logger: { error: () => {} },
        createWindow: () => ({
          loadURL: async (url) => { retryHtml.push(retryJobStore.resolveByUrl(url) || ''); },
          isDestroyed: () => false,
          destroy: () => {},
          webContents: {
            executeJavaScript: async () => ({ textLength: 60, imgCount: 0, svgCount: 0, scrollWidth: 320, scrollHeight: 450 }),
            print: (opts, cb) => {
              retryOpts.push(opts);
              if (retryOpts.length === 1) cb?.(false, 'Print failed: 0x80040004');
              else cb?.(true);
            },
            printToPDF: async () => makeValidPdfBytes('RETRY'),
          },
        }),
      });
      const retryOk = await retrySvc.printHtml({
        html: physicalHtml,
        pageSize: 'b7',
        widthMm: 88,
        heightMm: 125,
        silent: false,
      });
      assert.equal(retryOk, true);
      assert.equal(retryOpts.length, 2);
      assert.equal('pageSize' in retryOpts[0], false, 'First attempt must omit custom micron pageSize');
      assert.equal(retryOpts[1].pageSize, 'A4', 'Fallback attempt must use A4 carrier');
      assert.equal(retryOpts[1].scaleFactor, 100);
      assert.deepEqual(retryOpts[1].margins, { marginType: 'printableArea' });
      assert.ok(retryHtml[1].includes('width: 84mm !important;'));

      // 8. If fallback ALSO fails with 0x80040004, must throw clear actionable error (never fake success!)
      const failJobStore = createPrintJobStore();
      const failSvc = new ElectronPrintService({
        jobStore: failJobStore,
        settleDelayMs: 0,
        readyToShowTimeoutMs: 20,
        logger: { error: () => {} },
        createWindow: () => ({
          loadURL: async () => {},
          isDestroyed: () => false,
          destroy: () => {},
          webContents: {
            executeJavaScript: async () => ({ textLength: 60, imgCount: 0, svgCount: 0, scrollWidth: 320, scrollHeight: 450 }),
            print: (_o, cb) => cb?.(false, 'Print failed: 0x80040004'),
            printToPDF: async () => makeValidPdfBytes('FAIL'),
          },
        }),
      });
      await assert.rejects(
        () => failSvc.printHtml({ html: physicalHtml, pageSize: 'b7', widthMm: 88, heightMm: 125 }),
        /0x80040004[\s\S]*HP Laser 108[\s\S]*127 mm[\s\S]*Download PDF/i
      );
      assert.equal(failJobStore.size(), 0);

      // 9. Standard A4/A5 failing marginType 'none' with 0x80040004 retries ONCE with printableArea
      const a4JobStore = createPrintJobStore();
      const a4Opts: Array<Record<string, unknown>> = [];
      const a4Svc = new ElectronPrintService({
        jobStore: a4JobStore,
        settleDelayMs: 0,
        readyToShowTimeoutMs: 20,
        logger: { error: () => {} },
        createWindow: () => ({
          loadURL: async () => {},
          isDestroyed: () => false,
          destroy: () => {},
          webContents: {
            executeJavaScript: async () => ({ textLength: 60, imgCount: 0, svgCount: 0, scrollWidth: 500, scrollHeight: 700 }),
            print: (opts, cb) => {
              a4Opts.push(opts);
              if (a4Opts.length === 1) cb?.(false, '0x80040004');
              else cb?.(true);
            },
            printToPDF: async () => makeValidPdfBytes('A4'),
          },
        }),
      });
      assert.equal(await a4Svc.printHtml({ html: SAMPLE_BILL_HTML, pageSize: 'a5' }), true);
      assert.equal(a4Opts.length, 2);
      assert.equal(a4Opts[0].pageSize, 'A5');
      assert.deepEqual(a4Opts[0].margins, { marginType: 'none' });
      assert.equal(a4Opts[1].pageSize, 'A5');
      assert.deepEqual(a4Opts[1].margins, { marginType: 'printableArea' });
      assert.equal(a4Opts[1].scaleFactor, 100);

      // 10. Source guard: exportDesktopVectorPdfBytes() must NOT pass alignTopCenter or alignTopLeft
      const engineSrc = fs.readFileSync(path.resolve('src/utils/pdfAndShareEngine.ts'), 'utf8');
      const pdfFnStart = engineSrc.indexOf('async function exportDesktopVectorPdfBytes(');
      const pdfFnEnd = engineSrc.indexOf('export async function downloadPdfFromElement(', pdfFnStart);
      assert.equal(engineSrc.slice(pdfFnStart, pdfFnEnd).includes('alignTopCenter: true'), false, 'Download PDF export must stay untouched');
      assert.equal(engineSrc.slice(pdfFnStart, pdfFnEnd).includes('alignTopLeft: true'), false, 'Download PDF export must stay untouched');

      // 11. Credit Sale, Cash Sale, and Sale Proceed × both companies: exact inner content parity
      // between Download PDF and HP Laser 108 A4 Top-Left Carrier + high-specificity CSS guard
      const profiles: Array<{ id: string; name: string }> = [
        { id: 'hfc', name: 'HARIKRIPA FRUIT COMPANY' },
        { id: 'jd', name: 'JAIRAM DHIRUMAL' },
      ];
      for (const profile of profiles) {
        const company: CompanyProfile = {
          id: profile.id,
          name: profile.name,
          address: 'Shop No. 1, Mandi Yard',
          phone: '9800000000',
          email: '',
          gstNumber: '',
          logoUrl: '',
          isDefault: profile.id === 'hfc',
        } as unknown as CompanyProfile;

        const billTypes: Array<{ label: string; saleType: 'CREDIT SALE' | 'CASH SALE' | 'SALE PROCEED'; w: number; h: number; printableW: number }> = [
          { label: 'Credit Sale', saleType: 'CREDIT SALE', w: 105, h: 148.5, printableW: 100 },
          { label: 'Cash Sale', saleType: 'CASH SALE', w: 105, h: 148.5, printableW: 100 },
          { label: 'Sale Proceed', saleType: 'SALE PROCEED', w: 88, h: 125, printableW: 84 },
        ];

        for (const bt of billTypes) {
          const innerMarkup =
            bt.saleType === 'SALE PROCEED'
              ? `<div id="mandi-print-area" data-paper-size="b7" data-bill-kind="sale-bill"><h1>${profile.name}</h1><p>SALE PROCEED</p><table><tr><td>Apple</td><td>10</td><td>1200</td></tr></table></div>`
              : renderToStaticMarkup(
                  React.createElement(BillTableCanvas, {
                    saleType: bt.saleType,
                    billNumber: bt.saleType === 'CREDIT SALE' ? 'CR-101' : 'CS-101',
                    date: '2026-12-31',
                    customerName: 'Ramesh Trader',
                    items: [
                      {
                        id: 'i1',
                        fruitId: 'f1',
                        fruitName: 'Apple / सेब',
                        unit: 'Crate',
                        qty: 5,
                        weight: 100,
                        rate: 1200,
                        amount: 6000,
                      } as never,
                    ],
                    productTotal: 6000,
                    finalAmount: 6000,
                    netTotal: 6000,
                    pageSize: 'b7',
                    profile: company,
                  })
                );

          const pdfDoc = buildStandalonePrintHtml(
            { innerHTML: innerMarkup } as HTMLElement,
            {
              title: `${profile.name} ${bt.label}`,
              printTargetId: 'mandi-print-area',
              pageSize: 'b7',
              widthMm: bt.w,
              heightMm: bt.h,
              pageSizeRule: `${bt.w}mm ${bt.h}mm`,
              marginCss: bt.w === 105 ? '2mm 2.5mm 2mm 2.5mm' : '1.5mm 2mm 1.5mm 2mm',
              printableWidthMm: bt.printableW,
            }
          );
          const physDoc = buildStandalonePrintHtml(
            { innerHTML: innerMarkup } as HTMLElement,
            {
              title: `${profile.name} ${bt.label}`,
              printTargetId: 'mandi-print-area',
              pageSize: 'b7',
              widthMm: bt.w,
              heightMm: bt.h,
              pageSizeRule: `${bt.w}mm ${bt.h}mm`,
              marginCss: bt.w === 105 ? '2mm 2.5mm 2mm 2.5mm' : '1.5mm 2mm 1.5mm 2mm',
              printableWidthMm: bt.printableW,
              alignTopCenter: true,
            }
          );
          const carrierDoc = buildA4CarrierHtml(
            physDoc,
            resolvePrintPageSize('b7', { widthMm: bt.w, heightMm: bt.h })
          );

          // Exact inner bill HTML content MUST be byte-for-byte identical between PDF & Physical Print
          const extractMount = (doc: string) => {
            const m = doc.match(/<div id="erp-isolated-print-mount"[^>]*>([\s\S]*?)<\/div>\s*<\/body>/i);
            assert.ok(m, 'Missing #erp-isolated-print-mount in generated HTML');
            return m[1];
          };
          assert.equal(
            extractMount(carrierDoc),
            extractMount(pdfDoc),
            `${profile.name} ${bt.label}: physical A4 carrier HTML must preserve exact bill content, fonts, table widths & spacing`
          );

          // High-specificity selectors must defeat src/index.css margin: 0 auto rules for both standard & compat B7
          assert.ok(
            carrierDoc.includes('#erp-isolated-print-mount #mandi-print-area[data-paper-size="b7"][data-compat-105="true"] .b7-bill-page'),
            `${bt.label} carrier missing high-specificity compat B7 selector`
          );
          assert.ok(
            carrierDoc.includes('#erp-isolated-print-mount #mandi-print-area[data-paper-size="b7"],'),
            `${bt.label} carrier missing high-specificity standard B7 selector`
          );
          assert.ok(carrierDoc.includes(profile.name), `${profile.name} missing in ${bt.label}`);
        }
      }

      // 12. Ensure buildA4CarrierHtml does NOT strip padding on B6/Compact (only scopes padding: 0 to B7)
      const b6Carrier = buildA4CarrierHtml(
        buildStandalonePrintHtml(
          { innerHTML: '<div id="mandi-print-area" data-paper-size="b6"><p>B6</p></div>' } as HTMLElement,
          {
            title: 'B6',
            printTargetId: 'mandi-print-area',
            pageSize: 'b6',
            widthMm: 125,
            heightMm: 176,
            printableWidthMm: 119,
            alignTopCenter: true,
          }
        ),
        resolvePrintPageSize('b6')
      );
      assert.doesNotMatch(
        b6Carrier,
        /#erp-isolated-print-mount\s+#mandi-print-area,\s*[\s\S]{0,300}padding:\s*0\s*!important;/,
        'B6/Compact internal padding must not be zeroed by bare #mandi-print-area rule'
      );
    } finally {
      if (prevDoc === undefined) delete (globalThis as Record<string, unknown>).document;
      else (globalThis as Record<string, unknown>).document = prevDoc;
    }
  });

  await test('19. HP Laser 108 vertical-offset & 0x80040004 v2: zero top gap resets across all 10 formats × both companies, non-default HP detection, A4 carrier bounds, thermal safety, and finite PrintTicket fallback chain', async () => {
    // 1. Expanded laser & thermal/label printer detection
    assert.equal(isKnownA4LaserPrinter('HP Laser 108'), true);
    assert.equal(isKnownA4LaserPrinter('HP 108w'), true);
    assert.equal(isKnownA4LaserPrinter('Laser 108a'), true);
    assert.equal(isThermalOrLabelPrinter('Epson TM-T82 Thermal'), true);
    assert.equal(isThermalOrLabelPrinter('Rollo Label Printer'), true);
    assert.equal(isThermalOrLabelPrinter('POS-58'), true);
    assert.equal(isThermalOrLabelPrinter('HP Laser 108a'), false);

    // 2. Expanded Windows PrintTicket/DEVMODE error detection
    assert.equal(isUnsupportedPaperOrPrintError('Your printer has experienced an unexpected configuration problem 0x80040004'), true);
    assert.equal(isUnsupportedPaperOrPrintError('PrintTicket conversion failed'), true);
    assert.equal(isUnsupportedPaperOrPrintError('StartDoc failed'), true);

    // 3. src/index.css @media print sanity guard: no min-height: 100vh or vertical centering on print roots
    const cssSrc = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
    const printIdx = cssSrc.indexOf('@media print {');
    assert.ok(printIdx > 0, 'src/index.css must contain @media print block');
    const printCss = cssSrc.slice(printIdx);
    assert.equal(
      /#erp-isolated-print-mount\s*\{[^}]*(?:min-height:\s*100vh|justify-content:\s*center|align-items:\s*center)/i.test(printCss),
      false,
      '#erp-isolated-print-mount must never vertically center or force 100vh in @media print'
    );
    assert.equal(
      /#mandi-print-area\[data-paper-size="b7"\][^{]*\{[^}]*(?:min-height:(?!\s*0(?:px|mm|cm|in|em|rem|vh|%)?(?:\s|;|!|\}))|justify-content:\s*center|align-items:\s*center)/i.test(printCss),
      false,
      'B7 #mandi-print-area must never force non-zero min-height or vertical centering in @media print'
    );

    // 4. Zero vertical offset CSS verification across ALL 10 formats × both companies × 3 bill types
    const prevDoc = (globalThis as Record<string, unknown>).document;
    try {
      (globalThis as Record<string, unknown>).document = {
        baseURI: 'app://harikripa/',
        head: { querySelectorAll: () => [] },
        getElementById: () => null,
      };
      const allFormats: Array<{ label: string; size: BillPaperSize; w: number; h: number; printableW: number }> = [
        { label: 'Small Bill 88×125', size: 'b7', w: 88, h: 125, printableW: 84 },
        { label: 'Small Bill 105×148.5', size: 'b7', w: 105, h: 148.5, printableW: 100 },
        { label: 'B6', size: 'b6', w: 125, h: 176, printableW: 119 },
        { label: 'A5', size: 'a5', w: 148, h: 210, printableW: 141 },
        { label: 'Medium Bill Compact', size: 'compact', w: 140, h: 210, printableW: 133 },
        { label: 'A4', size: 'a4', w: 210, h: 297, printableW: 202 },
        { label: 'A5 Long ST', size: 'a5', w: 148, h: 210, printableW: 138 },
        { label: 'A5 Short ST', size: 'a5', w: 148, h: 210, printableW: 138 },
        { label: 'A4 Long ST', size: 'a4', w: 210, h: 297, printableW: 196 },
        { label: 'A4 Short ST', size: 'a4', w: 210, h: 297, printableW: 196 },
      ];
      for (const companyName of ['HARIKRIPA FRUIT COMPANY', 'JAIRAM DHIRUMAL']) {
        for (const f of allFormats) {
          const spec = resolvePrintPageSize(f.size, { widthMm: f.w, heightMm: f.h });
          const inner = `<div id="mandi-print-area" data-paper-size="${f.size}" data-compat-105="${f.w === 105 ? 'true' : 'false'}"><div class="b7-bill-page"><h1>${companyName}</h1><p>${f.label}</p></div></div>`;
          const physHtml = buildStandalonePrintHtml(
            { innerHTML: inner } as HTMLElement,
            {
              title: `${companyName} ${f.label}`,
              printTargetId: 'mandi-print-area',
              pageSize: f.size,
              widthMm: f.w,
              heightMm: f.h,
              printableWidthMm: f.printableW,
              alignTopCenter: true,
            }
          );
          const carrier = buildA4CarrierHtml(physHtml, spec);
          const mustContain = [
            'margin-top: 0 !important;',
            'margin: 0 auto !important;',
            'margin-left: auto !important;',
            'margin-right: auto !important;',
            'padding-top: 0 !important;',
            'position: static !important;',
            'top: 0 !important;',
            'height: auto !important;',
            'min-height: 0 !important;',
            'vertical-align: top !important;',
            'transform: none !important;',
            'transform-origin: top center !important;',
            'display: block !important;',
            'break-before: avoid !important;',
            'page-break-before: avoid !important;',
            `width: ${f.printableW}mm !important;`,
            companyName,
          ];
          for (const token of mustContain) {
            assert.ok(carrier.includes(token), `${companyName} ${f.label} carrier missing: ${token}`);
          }
          assert.equal(carrier.includes('text-align: left !important;'), false, `${f.label} must never force text-align: left`);
          assert.equal(/(?:^|[\s;{])left:\s*0\s*!important;/m.test(carrier), false, `${f.label} must never force left: 0`);
          assert.equal(carrier.includes('margin-left: 0 !important;'), false, `${f.label} must never force margin-left: 0`);
          assert.equal(carrier.includes('margin-right: 0 !important;'), false, `${f.label} must never force margin-right: 0`);
          assert.equal(carrier.includes('min-height: 100vh'), false, `${f.label} must never use 100vh`);
          assert.ok(carrier.includes('#erp-isolated-print-mount #receipt-print-area'), `${f.label} carrier must cover receipts`);
          assert.ok(carrier.includes('#erp-isolated-print-mount #sale-proceeds-preview-print-area'), `${f.label} carrier must cover sale proceeds statements`);
          assert.ok(carrier.includes('#erp-isolated-print-mount #customer-ledger-preview-print-area'), `${f.label} carrier must cover customer ledger statements`);
        }
      }

      // 5. Non-default HP Laser 108 installed alongside Microsoft Print to PDF -> proactive A4 carrier + A4 window bounds
      const ndStore = createPrintJobStore();
      const ndWinOpts: Array<Record<string, unknown>> = [];
      const ndPrintOpts: Array<Record<string, unknown>> = [];
      const ndHtml: string[] = [];
      const ndSvc = new ElectronPrintService({
        jobStore: ndStore,
        settleDelayMs: 0,
        readyToShowTimeoutMs: 20,
        logger: { error: () => {}, info: () => {} },
        createWindow: (opts) => {
          ndWinOpts.push(opts);
          return {
            loadURL: async (url) => { ndHtml.push(ndStore.resolveByUrl(url) || ''); },
            center: () => {},
            show: () => {},
            isDestroyed: () => false,
            destroy: () => {},
            webContents: {
              getPrintersAsync: async () => [
                { name: 'Microsoft Print to PDF', displayName: 'Microsoft Print to PDF', isDefault: true },
                { name: 'HP Laser 108a', displayName: 'HP Laser 108a', isDefault: false },
              ],
              executeJavaScript: async () => ({ textLength: 60, imgCount: 0, svgCount: 0, scrollWidth: 320, scrollHeight: 450 }),
              print: (opts, cb) => {
                ndPrintOpts.push(opts);
                cb?.(true);
              },
              printToPDF: async () => makeValidPdfBytes('ND'),
            },
          };
        },
      });
      const b7Html = buildStandalonePrintHtml(
        { innerHTML: '<div id="mandi-print-area" data-paper-size="b7"><h1>HARIKRIPA FRUIT COMPANY</h1><p>B7</p></div>' } as HTMLElement,
        {
          title: 'B7 Non-Default HP',
          printTargetId: 'mandi-print-area',
          pageSize: 'b7',
          widthMm: 88,
          heightMm: 125,
          printableWidthMm: 84,
          alignTopCenter: true,
        }
      );
      assert.equal(await ndSvc.printHtml({ html: b7Html, pageSize: 'b7', widthMm: 88, heightMm: 125, silent: false }), true);
      assert.equal(ndPrintOpts.length, 1);
      assert.equal(ndPrintOpts[0].pageSize, 'A4', 'Must proactively use A4 carrier when HP Laser 108 is installed even if Microsoft Print to PDF is default');
      assert.deepEqual(ndPrintOpts[0].margins, { marginType: 'printableArea' });
      assert.equal(ndPrintOpts[0].scaleFactor, 100);
      assert.ok((ndWinOpts[1].width as number) >= 790, 'A4 carrier print window must use A4 viewport width, not 420px B7 width');
      assert.ok(ndHtml[1].includes('electron-a4-carrier-override'));
      assert.ok(ndHtml[1].includes('width: 84mm !important;'));
      assert.equal(ndStore.size(), 0);

      // 6. Thermal default printer MUST stay native even when HP Laser 108 is also installed
      const thStore = createPrintJobStore();
      const thOpts: Array<Record<string, unknown>> = [];
      const thSvc = new ElectronPrintService({
        jobStore: thStore,
        settleDelayMs: 0,
        readyToShowTimeoutMs: 20,
        logger: { error: () => {}, info: () => {} },
        createWindow: () => ({
          loadURL: async () => {},
          isDestroyed: () => false,
          destroy: () => {},
          webContents: {
            getPrintersAsync: async () => [
              { name: 'Epson TM-T82 Thermal', isDefault: true },
              { name: 'HP Laser 108w', isDefault: false },
            ],
            executeJavaScript: async () => ({ textLength: 50, imgCount: 0, svgCount: 0, scrollWidth: 320, scrollHeight: 420 }),
            print: (opts, cb) => {
              thOpts.push(opts);
              cb?.(true);
            },
            printToPDF: async () => makeValidPdfBytes('TH'),
          },
        }),
      });
      assert.equal(await thSvc.printHtml({ html: b7Html, pageSize: 'b7', widthMm: 88, heightMm: 125 }), true);
      assert.equal(thOpts.length, 1);
      assert.equal('pageSize' in thOpts[0], false, 'Thermal default printer must not be wrapped in A4 carrier');
      assert.deepEqual(thOpts[0].margins, { marginType: 'none' });

      // 7. Direct HP Laser 108 carrier hitting 0x80040004 retries ONCE with driver-default minimal PrintTicket
      const fbStore = createPrintJobStore();
      const fbOpts: Array<Record<string, unknown>> = [];
      const fbHtml: string[] = [];
      const fbSvc = new ElectronPrintService({
        jobStore: fbStore,
        settleDelayMs: 0,
        readyToShowTimeoutMs: 20,
        logger: { error: () => {}, info: () => {} },
        createWindow: () => ({
          loadURL: async (url) => { fbHtml.push(fbStore.resolveByUrl(url) || ''); },
          isDestroyed: () => false,
          destroy: () => {},
          webContents: {
            getPrintersAsync: async () => [{ name: 'HP Laser 108w', isDefault: true }],
            executeJavaScript: async () => ({ textLength: 60, imgCount: 0, svgCount: 0, scrollWidth: 320, scrollHeight: 450 }),
            print: (opts, cb) => {
              fbOpts.push(opts);
              if (fbOpts.length === 1) cb?.(false, '0x80040004');
              else cb?.(true);
            },
            printToPDF: async () => makeValidPdfBytes('FB'),
          },
        }),
      });
      assert.equal(await fbSvc.printHtml({ html: b7Html, pageSize: 'b7', widthMm: 88, heightMm: 125 }), true);
      assert.equal(fbOpts.length, 2, 'HP Laser 108 carrier hitting 0x80040004 must retry once with minimal PrintTicket');
      assert.equal(fbOpts[0].pageSize, 'A4');
      assert.deepEqual(fbOpts[0].margins, { marginType: 'printableArea' });
      assert.equal(fbOpts[0].scaleFactor, 100);
      assert.equal('pageSize' in fbOpts[1], false, 'Minimal PrintTicket fallback must omit pageSize');
      assert.equal('scaleFactor' in fbOpts[1], false, 'Minimal PrintTicket fallback must omit scaleFactor');
      assert.deepEqual(fbOpts[1].margins, { marginType: 'default' });
      assert.ok(fbHtml[fbHtml.length - 1].includes('electron-a4-carrier-override'), 'Fallback HTML must remain A4 top-left 100% carrier');
      assert.equal(fbStore.size(), 0);

      // 8. Persistent 0x80040004 on HP Laser 108 throws actionable error with printer name, mode, code, 127 mm & Download PDF
      const pfStore = createPrintJobStore();
      let pfCalls = 0;
      const pfSvc = new ElectronPrintService({
        jobStore: pfStore,
        settleDelayMs: 0,
        readyToShowTimeoutMs: 20,
        logger: { error: () => {}, info: () => {} },
        createWindow: () => ({
          loadURL: async () => {},
          isDestroyed: () => false,
          destroy: () => {},
          webContents: {
            getPrintersAsync: async () => [{ name: 'HP Laser 108a', isDefault: true }],
            executeJavaScript: async () => ({ textLength: 60, imgCount: 0, svgCount: 0, scrollWidth: 320, scrollHeight: 450 }),
            print: (_o, cb) => {
              pfCalls++;
              cb?.(false, 'Your printer has experienced an unexpected configuration problem (0x80040004)');
            },
            printToPDF: async () => makeValidPdfBytes('PF'),
          },
        }),
      });
      await assert.rejects(
        () => pfSvc.printHtml({ html: b7Html, pageSize: 'b7', widthMm: 88, heightMm: 125 }),
        /HP Laser 108a[\s\S]*driver-default PrintTicket[\s\S]*0x80040004[\s\S]*127 mm[\s\S]*Download PDF/i
      );
      assert.equal(pfCalls, 2, 'Direct HP carrier must stop after 2 finite attempts (never loop)');
      assert.equal(pfStore.size(), 0);

      // 9. Unknown printer hitting 0x80040004 on native + A4 printableArea succeeds on step 3 minimal PrintTicket
      const uStore = createPrintJobStore();
      const uOpts: Array<Record<string, unknown>> = [];
      const uSvc = new ElectronPrintService({
        jobStore: uStore,
        settleDelayMs: 0,
        readyToShowTimeoutMs: 20,
        logger: { error: () => {} },
        createWindow: () => ({
          loadURL: async () => {},
          isDestroyed: () => false,
          destroy: () => {},
          webContents: {
            executeJavaScript: async () => ({ textLength: 60, imgCount: 0, svgCount: 0, scrollWidth: 320, scrollHeight: 450 }),
            print: (opts, cb) => {
              uOpts.push(opts);
              if (uOpts.length < 3) cb?.(false, '0x80040004');
              else cb?.(true);
            },
            printToPDF: async () => makeValidPdfBytes('U'),
          },
        }),
      });
      assert.equal(await uSvc.printHtml({ html: b7Html, pageSize: 'b7', widthMm: 88, heightMm: 125 }), true);
      assert.equal(uOpts.length, 3);
      assert.deepEqual(uOpts[0].margins, { marginType: 'none' });
      assert.equal(uOpts[1].pageSize, 'A4');
      assert.deepEqual(uOpts[1].margins, { marginType: 'printableArea' });
      assert.deepEqual(uOpts[2].margins, { marginType: 'default' });
      assert.equal('scaleFactor' in uOpts[2], false);
      assert.equal('pageSize' in uOpts[2], false);

      // 10. Download PDF path stays strictly untouched
      const pdfOnly = buildStandalonePrintHtml(
        { innerHTML: '<div id="mandi-print-area" data-paper-size="b7"><p>PDF</p></div>' } as HTMLElement,
        {
          title: 'PDF untouched',
          printTargetId: 'mandi-print-area',
          pageSize: 'b7',
          widthMm: 88,
          heightMm: 125,
          printableWidthMm: 84,
        }
      );
      assert.equal(pdfOnly.includes('electron-a4-carrier-override'), false);
      assert.equal(pdfOnly.includes('data-print-carrier'), false);
      assert.ok(pdfOnly.includes('margin: 0 auto !important;'));
    } finally {
      if (prevDoc === undefined) delete (globalThis as Record<string, unknown>).document;
      else (globalThis as Record<string, unknown>).document = prevDoc;
    }
  });

  await test('20. Unified zero-clipping desktop architecture: 5mm safe carrier margin, no min-width overflow, selective A4 carrier (only <127mm), and laser-safe native margins across ALL 9 formats × 3 bill types × 2 companies', async () => {
    // 1. 88×125 mm (< 127 mm hardware limit) uses A4 carrier on HP Laser 108.
    //    A6-named Small Bill (105×148.5 mm) and all other formats (>= 127 mm) print natively.
    assert.equal(requiresA4CarrierForLaserPrinter(resolvePrintPageSize('b7', { widthMm: 88, heightMm: 125 })), true);
    assert.equal(requiresA4CarrierForLaserPrinter(resolvePrintPageSize('b7', { widthMm: 105, heightMm: 148.5 })), false);
    assert.equal(requiresA4CarrierForLaserPrinter(resolvePrintPageSize('b6')), false);
    assert.equal(requiresA4CarrierForLaserPrinter(resolvePrintPageSize('compact')), false);
    assert.equal(requiresA4CarrierForLaserPrinter(resolvePrintPageSize('a5')), false);
    assert.equal(requiresA4CarrierForLaserPrinter(resolvePrintPageSize('a4')), false);

    // 2. Carrier uses real 5mm safe margin (never margin: 0!), border-box, and max-width: 100% (never min-width lock!).
    const prevDoc = (globalThis as Record<string, unknown>).document;
    try {
      (globalThis as Record<string, unknown>).document = {
        baseURI: 'app://harikripa/',
        head: { querySelectorAll: () => [] },
        getElementById: () => null,
      };
      const all9Formats: Array<{ label: string; size: BillPaperSize; w: number; h: number; marginCss: string; expectMinMarginMm: number; expectCarrierOnHp: boolean }> = [
        { label: 'Small Bill 88×125', size: 'b7', w: 88, h: 125, marginCss: '1.5mm 2mm 1.5mm 2mm', expectMinMarginMm: 5, expectCarrierOnHp: true },
        { label: 'B6', size: 'b6', w: 125, h: 176, marginCss: '2.5mm 3mm 2mm 3mm', expectMinMarginMm: 5, expectCarrierOnHp: false },
        { label: 'A5', size: 'a5', w: 148, h: 210, marginCss: '2.5mm 3.5mm 2.5mm 3.5mm', expectMinMarginMm: 5, expectCarrierOnHp: false },
        { label: 'Medium Bill', size: 'compact', w: 140, h: 210, marginCss: '2.5mm 3.5mm 2mm 3.5mm', expectMinMarginMm: 5, expectCarrierOnHp: false },
        { label: 'A4', size: 'a4', w: 210, h: 297, marginCss: '2.5mm 4mm 3mm 4mm', expectMinMarginMm: 5, expectCarrierOnHp: false },
        { label: 'A5 Long ST', size: 'a5', w: 148, h: 210, marginCss: '4mm 5mm 4mm 5mm', expectMinMarginMm: 5, expectCarrierOnHp: false },
        { label: 'A5 Short ST', size: 'a5', w: 148, h: 210, marginCss: '3.5mm 5mm 4mm 5mm', expectMinMarginMm: 5, expectCarrierOnHp: false },
        { label: 'A4 Long ST', size: 'a4', w: 210, h: 297, marginCss: '7mm 6mm 9mm 6mm', expectMinMarginMm: 6, expectCarrierOnHp: false },
        { label: 'A4 Short ST', size: 'a4', w: 210, h: 297, marginCss: '7mm 6mm 7mm 6mm', expectMinMarginMm: 6, expectCarrierOnHp: false },
      ];
      const companies = ['HARIKRIPA FRUIT COMPANY', 'JAIRAM DHIRUMAL'];
      const billTypes = ['CREDIT SALE', 'CASH SALE', 'SALE PROCEED'];

      for (const companyName of companies) {
        for (const f of all9Formats) {
          for (const bt of billTypes) {
            const spec = resolvePrintPageSize(f.size, { widthMm: f.w, heightMm: f.h });
            const baseHtml = buildStandalonePrintHtml(
              { innerHTML: `<div id="mandi-print-area" data-paper-size="${f.size}"><h1>${companyName}</h1><p>${bt} - ${f.label}</p></div>` } as HTMLElement,
              {
                title: `${companyName} ${bt} ${f.label}`,
                printTargetId: 'mandi-print-area',
                pageSize: f.size,
                widthMm: f.w,
                heightMm: f.h,
                marginCss: f.marginCss,
                alignTopCenter: true,
              }
            );
            assert.ok(baseHtml.includes('box-sizing: border-box !important;'));
            assert.ok(baseHtml.includes('margin: 0 auto !important;'), `${f.label} physical print must preserve horizontal centering`);
            assert.equal(baseHtml.includes('text-align: left !important;'), false, `${f.label} must never force text-align: left`);
            assert.equal(/(?:^|[\s;{])left:\s*0\s*!important;/m.test(baseHtml), false, `${f.label} must never force left: 0`);

            if (f.expectCarrierOnHp) {
              const carrier = buildA4CarrierHtml(baseHtml, spec);
              assert.ok(carrier.includes(`margin: ${A4_CARRIER_SAFE_MARGIN_MM}mm;`), `${f.label} carrier must use 5mm safe margin`);
              assert.equal(carrier.includes('data-carrier-margin-mm="5"'), true);
              assert.equal(carrier.includes('data-carrier-align="top-center"'), true);
              assert.equal(/min-width:\s*[0-9.]+mm/i.test(carrier), false, `${f.label} carrier must never force min-width overflow`);
              assert.equal(/@page\s*\{[^}]*margin:\s*0\s*;/i.test(carrier), false, `${f.label} carrier must never emit margin: 0`);
              assert.ok(carrier.includes('box-sizing: border-box !important;'));
              assert.ok(carrier.includes('margin: 0 auto !important;'));
              assert.equal(carrier.includes('text-align: left !important;'), false);
              assert.equal(/(?:^|[\s;{])left:\s*0\s*!important;/m.test(carrier), false);
              assert.ok(carrier.includes(companyName));
            } else {
              const safeNative = buildSafeLaserNativeHtml(baseHtml, spec, A4_CARRIER_SAFE_MARGIN_MM);
              assert.ok(safeNative.includes('data-laser-safe-native="true"'));
              assert.equal(safeNative.includes('electron-a4-carrier-override'), false, `${f.label} must not be wrapped in A4 carrier`);
              const lastPageMatch = [...safeNative.matchAll(/@page\s*\{[^}]*margin\s*:\s*([^;}\n]+)/gi)].pop();
              assert.ok(lastPageMatch, `${f.label} missing @page margin`);
              const vals = lastPageMatch[1].trim().split(/\s+/).map((v) => Number.parseFloat(v.replace(/mm$/i, '')));
              for (const v of vals) {
                assert.ok(v >= f.expectMinMarginMm, `${f.label} margin ${v}mm < ${f.expectMinMarginMm}mm`);
              }
              assert.equal(vals[1], vals[3], `${f.label} horizontal margins must stay strictly symmetrical for centering`);
              assert.ok(safeNative.includes('box-sizing: border-box !important;'));
              assert.ok(safeNative.includes('margin: 0 auto !important;'));
              assert.equal(safeNative.includes('text-align: left !important;'), false);
              assert.equal(/(?:^|[\s;{])left:\s*0\s*!important;/m.test(safeNative), false);
              assert.ok(safeNative.includes(companyName));
            }
          }
        }
      }

      // 3. A4 Long ST preserves its exact 7mm 6mm 9mm 6mm statement margins intact under laser safety!
      const a4LongRaw = buildStandalonePrintHtml(
        { innerHTML: '<div id="customer-ledger-preview-print-area" data-ledger-format="a4"><p>A4 Long ST</p></div>' } as HTMLElement,
        { title: 'A4 Long ST', printTargetId: 'customer-ledger-preview-print-area', pageSize: 'a4', widthMm: 210, heightMm: 297, marginCss: '7mm 6mm 9mm 6mm', alignTopCenter: true }
      );
      const a4LongSafe = buildSafeLaserNativeHtml(a4LongRaw, resolvePrintPageSize('a4'), 5);
      assert.ok(a4LongSafe.includes('margin: 7mm 6mm 9mm 6mm;'), 'A4 Long ST larger statement margins must be preserved verbatim');

      // 4. End-to-end ElectronPrintService: B6 prints natively on HP Laser 108 with safe >=5mm margins (NO unnecessary A4 carrier!),
      //    and falls back cleanly to zero-clipping 5mm A4 carrier only if driver rejects with 0x80040004.
      const b6Store = createPrintJobStore();
      const b6Opts: Array<Record<string, unknown>> = [];
      const b6Html: string[] = [];
      const b6Svc = new ElectronPrintService({
        jobStore: b6Store,
        settleDelayMs: 0,
        readyToShowTimeoutMs: 20,
        logger: { error: () => {}, info: () => {} },
        createWindow: () => ({
          loadURL: async (url) => { b6Html.push(b6Store.resolveByUrl(url) || ''); },
          isDestroyed: () => false,
          destroy: () => {},
          webContents: {
            getPrintersAsync: async () => [{ name: 'HP Laser 108a', isDefault: true }],
            executeJavaScript: async () => ({ textLength: 80, imgCount: 0, svgCount: 0, scrollWidth: 440, scrollHeight: 620 }),
            print: (opts, cb) => {
              b6Opts.push(opts);
              cb?.(true);
            },
            printToPDF: async () => makeValidPdfBytes('B6'),
          },
        }),
      });
      const b6Raw = buildStandalonePrintHtml(
        { innerHTML: '<div id="mandi-print-area" data-paper-size="b6"><h1>JAIRAM DHIRUMAL</h1><p>B6 Bill</p></div>' } as HTMLElement,
        { title: 'B6 Bill', printTargetId: 'mandi-print-area', pageSize: 'b6', widthMm: 125, heightMm: 176, marginCss: '2.5mm 3mm 2mm 3mm', alignTopCenter: true }
      );
      assert.equal(await b6Svc.printHtml({ html: b6Raw, pageSize: 'b6', widthMm: 125, heightMm: 176 }), true);
      assert.equal(b6Opts.length, 1, 'B6 on HP Laser 108 must print natively without unnecessary A4 carrier');
      assert.equal('pageSize' in b6Opts[0], false, 'B6 must omit custom micron DEVMODE pageSize');
      assert.ok(b6Html[b6Html.length - 1].includes('data-laser-safe-native="true"'), 'B6 native print must apply >=5mm laser-safe margins');
      assert.equal(b6Html[b6Html.length - 1].includes('electron-a4-carrier-override'), false);

      // 5. Same B6 hitting 0x80040004 falls back cleanly to zero-clipping 5mm A4 carrier.
      const b6FailStore = createPrintJobStore();
      const b6FailOpts: Array<Record<string, unknown>> = [];
      const b6FailHtml: string[] = [];
      const b6FailSvc = new ElectronPrintService({
        jobStore: b6FailStore,
        settleDelayMs: 0,
        readyToShowTimeoutMs: 20,
        logger: { error: () => {}, info: () => {} },
        createWindow: () => ({
          loadURL: async (url) => { b6FailHtml.push(b6FailStore.resolveByUrl(url) || ''); },
          isDestroyed: () => false,
          destroy: () => {},
          webContents: {
            getPrintersAsync: async () => [{ name: 'HP Laser 108a', isDefault: true }],
            executeJavaScript: async () => ({ textLength: 80, imgCount: 0, svgCount: 0, scrollWidth: 440, scrollHeight: 620 }),
            print: (opts, cb) => {
              b6FailOpts.push(opts);
              if (b6FailOpts.length === 1) cb?.(false, '0x80040004');
              else cb?.(true);
            },
            printToPDF: async () => makeValidPdfBytes('B6F'),
          },
        }),
      });
      assert.equal(await b6FailSvc.printHtml({ html: b6Raw, pageSize: 'b6', widthMm: 125, heightMm: 176 }), true);
      assert.equal(b6FailOpts.length, 2);
      assert.equal(b6FailOpts[1].pageSize, 'A4');
      assert.ok(b6FailHtml[b6FailHtml.length - 1].includes('margin: 5mm;'));
      assert.equal(/min-width:\s*[0-9.]+mm/i.test(b6FailHtml[b6FailHtml.length - 1]), false);

      // 6. Download PDF path stays completely untouched (zero carrier, zero laser-safe native override).
      const pdfDoc = buildStandalonePrintHtml(
        { innerHTML: '<div id="mandi-print-area" data-paper-size="b6"><p>PDF B6</p></div>' } as HTMLElement,
        { title: 'PDF B6', printTargetId: 'mandi-print-area', pageSize: 'b6', widthMm: 125, heightMm: 176, marginCss: '2.5mm 3mm 2mm 3mm' }
      );
      assert.equal(pdfDoc.includes('electron-a4-carrier-override'), false);
      assert.equal(pdfDoc.includes('electron-laser-safe-native-override'), false);
      assert.ok(pdfDoc.includes('margin: 2.5mm 3mm 2mm 3mm;'));
      assert.ok(pdfDoc.includes('max-width: 119mm !important;'));
    } finally {
      if (prevDoc === undefined) delete (globalThis as Record<string, unknown>).document;
      else (globalThis as Record<string, unknown>).document = prevDoc;
    }
  });

  await test('21. Separate per-bill-type desktop print alignment: Cash Sale & Credit Sale fix left clipping independently; Sale Proceed fixes top blank offset independently across ALL 10 formats × 2 companies', async () => {
    // 1. SaleProceedPrintModal explicitly tags both B7 & non-B7 roots
    const spModalSrc = fs.readFileSync(path.resolve('src/components/print/SaleProceedPrintModal.tsx'), 'utf8');
    const billKindMatches = spModalSrc.match(/data-bill-kind="sale-proceed"/g) || [];
    const saleTypeMatches = spModalSrc.match(/data-sale-type="sale-proceed"/g) || [];
    assert.equal(billKindMatches.length, 2, 'SaleProceedPrintModal must tag both B7 and non-B7 canvases with data-bill-kind="sale-proceed"');
    assert.equal(saleTypeMatches.length, 2, 'SaleProceedPrintModal must tag both B7 and non-B7 canvases with data-sale-type="sale-proceed"');

    // 2. DOM & HTML bill-kind detectors identify all 3 bill types independently
    const mkEl = (attrs: Record<string, string>, classes: string[] = []) =>
      ({
        getAttribute: (k: string) => attrs[k] ?? null,
        classList: { contains: (c: string) => classes.includes(c) },
      } as unknown as HTMLElement);
    assert.equal(resolveDesktopPrintBillKind(mkEl({ 'data-bill-kind': 'sale-bill', 'data-sale-type': 'cash' })), 'cash-sale');
    assert.equal(resolveDesktopPrintBillKind(mkEl({ 'data-bill-kind': 'sale-bill', 'data-sale-type': 'credit' })), 'credit-sale');
    assert.equal(resolveDesktopPrintBillKind(mkEl({ 'data-bill-kind': 'sale-proceed', 'data-sale-type': 'sale-proceed' }, ['sale-proceed-print-canvas'])), 'sale-proceed');
    assert.equal(resolveDesktopPrintBillKind(mkEl({}, ['sale-proceed-print-canvas'])), 'sale-proceed');
    assert.equal(resolveDesktopPrintBillKind(mkEl({ id: 'receipt-print-area' })), 'other');

    assert.equal(detectBillKindFromPrintHtml('<body data-print-bill-kind="cash-sale"></body>'), 'cash-sale');
    assert.equal(detectBillKindFromPrintHtml('<div id="mandi-print-area" data-bill-kind="sale-bill" data-sale-type="credit"></div>'), 'credit-sale');
    assert.equal(detectBillKindFromPrintHtml('<div id="mandi-print-area" class="sale-proceed-print-canvas"></div>'), 'sale-proceed');
    assert.equal(detectBillKindFromPrintHtml('<div id="receipt-print-area"></div>'), 'other');

    // 3. CSS builders are strictly independent (not one common global override)
    const cashCss = buildCashSaleLaserCss();
    const creditCss = buildCreditSaleLaserCss();
    const spCss = buildSaleProceedLaserCss();
    assert.ok(cashCss.includes('data-sale-type="cash"') && !cashCss.includes('data-sale-type="credit"') && !cashCss.includes('sale-proceed'));
    assert.ok(creditCss.includes('data-sale-type="credit"') && !creditCss.includes('data-sale-type="cash"') && !creditCss.includes('sale-proceed'));
    assert.ok(spCss.includes('sale-proceed-print-canvas') && !spCss.includes('data-sale-type="cash"') && !spCss.includes('data-sale-type="credit"'));
    // Cash & Credit fix horizontal centering/clipping without altering vertical top
    for (const css of [cashCss, creditCss]) {
      assert.ok(css.includes('position: static !important;'));
      assert.ok(css.includes('left: auto !important;'));
      assert.ok(css.includes('right: auto !important;'));
      assert.ok(css.includes('margin-left: auto !important;'));
      assert.ok(css.includes('margin-right: auto !important;'));
      assert.ok(css.includes('padding-left: 1.5mm !important;'));
      assert.ok(css.includes('padding-right: 1.5mm !important;'));
      assert.ok(css.includes(':not([data-paper-size="b7"]):not([data-sale-bill-paginated="true"])'), 'Must avoid double horizontal padding on B7 and paginated bills');
      assert.equal(css.includes('padding-top:'), false, 'Cash/Credit Sale CSS must NOT touch vertical top padding');
      assert.equal(css.includes('margin-top:'), false, 'Cash/Credit Sale CSS must NOT touch vertical top margin');
    }
    // Sale Proceed removes top offset while preserving horizontal centering (no horizontal padding change)
    assert.ok(spCss.includes('margin-top: 0 !important;'));
    assert.ok(spCss.includes('padding-top: 0 !important;'));
    assert.ok(spCss.includes('min-height: 0 !important;'));
    assert.ok(spCss.includes('display: block !important;'));
    assert.ok(spCss.includes('vertical-align: top !important;'));
    assert.ok(spCss.includes('margin-left: auto !important;'));
    assert.ok(spCss.includes('margin-right: auto !important;'));
    assert.equal(spCss.includes('padding-left:'), false, 'Sale Proceed CSS must NOT shift horizontal padding');
    assert.equal(spCss.includes('padding-right:'), false, 'Sale Proceed CSS must NOT shift horizontal padding');

    // 4. Verify src/index.css @media print has separate scoped rules
    const indexCss = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
    const printBlock = indexCss.slice(indexCss.indexOf('@media print {'));
    assert.ok(printBlock.includes('#mandi-print-area[data-bill-kind="sale-bill"][data-sale-type="cash"]'));
    assert.ok(printBlock.includes('#mandi-print-area[data-bill-kind="sale-bill"][data-sale-type="credit"]'));
    assert.ok(printBlock.includes('#mandi-print-area[data-bill-kind="sale-proceed"]'));

    // 5. Matrix check: ALL 10 formats × 3 bill types × 2 companies
    const prevDoc = (globalThis as Record<string, unknown>).document;
    try {
      (globalThis as Record<string, unknown>).document = {
        baseURI: 'app://harikripa/',
        head: { querySelectorAll: () => [] },
        getElementById: () => null,
      };
      const all10Formats: Array<{ label: string; size: BillPaperSize; w: number; h: number; marginCss: string; carrier: boolean }> = [
        { label: 'Small Bill 88×125', size: 'b7', w: 88, h: 125, marginCss: '1.5mm 2mm 1.5mm 2mm', carrier: true },
        { label: 'Small Bill 105×148.5', size: 'b7', w: 105, h: 148.5, marginCss: '2mm 2.5mm 2mm 2.5mm', carrier: true },
        { label: 'B6', size: 'b6', w: 125, h: 176, marginCss: '2.5mm 3mm 2mm 3mm', carrier: false },
        { label: 'Medium Bill', size: 'compact', w: 140, h: 210, marginCss: '2.5mm 3.5mm 2mm 3.5mm', carrier: false },
        { label: 'A5', size: 'a5', w: 148, h: 210, marginCss: '2.5mm 3.5mm 2.5mm 3.5mm', carrier: false },
        { label: 'A4', size: 'a4', w: 210, h: 297, marginCss: '2.5mm 4mm 3mm 4mm', carrier: false },
        { label: 'A5 Long ST', size: 'a5', w: 148, h: 210, marginCss: '4mm 5mm 4mm 5mm', carrier: false },
        { label: 'A5 Short ST', size: 'a5', w: 148, h: 210, marginCss: '3.5mm 5mm 4mm 5mm', carrier: false },
        { label: 'A4 Long ST', size: 'a4', w: 210, h: 297, marginCss: '7mm 6mm 9mm 6mm', carrier: false },
        { label: 'A4 Short ST', size: 'a4', w: 210, h: 297, marginCss: '7mm 6mm 7mm 6mm', carrier: false },
      ];
      const companies = ['HARIKRIPA FRUIT COMPANY', 'JAIRAM DHIRUMAL'];
      const types: Array<{ kind: 'cash-sale' | 'credit-sale' | 'sale-proceed'; markup: (c: string, s: BillPaperSize) => string }> = [
        { kind: 'cash-sale', markup: (c, s) => `<div id="mandi-print-area" data-paper-size="${s}" data-bill-kind="sale-bill" data-sale-type="cash"><div class="b7-bill-page"><h1>${c}</h1><p>CASH SALE</p></div></div>` },
        { kind: 'credit-sale', markup: (c, s) => `<div id="mandi-print-area" data-paper-size="${s}" data-bill-kind="sale-bill" data-sale-type="credit"><div class="b7-bill-page"><h1>${c}</h1><p>CREDIT SALE</p></div></div>` },
        { kind: 'sale-proceed', markup: (c, s) => `<div id="mandi-print-area" data-paper-size="${s}" data-bill-kind="sale-proceed" data-sale-type="sale-proceed" class="sale-proceed-print-canvas"><div class="b7-bill-page"><div class="b7-bill-header"><h1>${c}</h1></div><p>SALE PROCEED</p></div></div>` },
      ];

      for (const companyName of companies) {
        for (const f of all10Formats) {
          const spec = resolvePrintPageSize(f.size, { widthMm: f.w, heightMm: f.h });
          for (const bt of types) {
            const html = buildStandalonePrintHtml(
              { innerHTML: bt.markup(companyName, f.size) } as HTMLElement,
              {
                title: `${companyName} ${bt.kind} ${f.label}`,
                printTargetId: 'mandi-print-area',
                pageSize: f.size,
                widthMm: f.w,
                heightMm: f.h,
                marginCss: f.marginCss,
                alignTopCenter: true,
                billKind: bt.kind,
              }
            );
            assert.ok(html.includes(`data-print-bill-kind="${bt.kind}"`), `${f.label} ${bt.kind} missing body bill-kind attr`);
            assert.equal(html.includes('text-align: left !important;'), false);
            assert.equal(/(?:^|[\s;{])left:\s*0\s*!important;/m.test(html), false);
            assert.equal(html.includes('margin-left: 0 !important;'), false);
            assert.equal(html.includes('margin-right: 0 !important;'), false);

            const out = f.carrier
              ? buildA4CarrierHtml(html, spec)
              : buildSafeLaserNativeHtml(html, spec, A4_CARRIER_SAFE_MARGIN_MM);
            assert.ok(
              out.includes(f.carrier ? `data-carrier-bill-kind="${bt.kind}"` : `data-laser-bill-kind="${bt.kind}"`),
              `${companyName} ${f.label} ${bt.kind} missing carrier/laser bill-kind attribute`
            );
            if (bt.kind === 'cash-sale') {
              assert.ok(out.includes('padding-left: 1.5mm !important;'));
              assert.equal(out.includes('sale-proceed-print-canvas .b7-bill-frame'), false);
            } else if (bt.kind === 'credit-sale') {
              assert.ok(out.includes('padding-left: 1.5mm !important;'));
              assert.equal(out.includes('sale-proceed-print-canvas .b7-bill-frame'), false);
            } else {
              assert.ok(out.includes('sale-proceed-print-canvas .b7-bill-frame'));
              assert.equal(out.includes('padding-left: 1.5mm !important;'), false);
            }
          }
        }
      }

      // 6. HP Laser 108 native margin routing: Cash/Credit Sale use printableArea, Sale Proceed uses none (no double top margin!)
      const runHpNative = async (kind: 'cash-sale' | 'credit-sale' | 'sale-proceed') => {
        const store = createPrintJobStore();
        const optsSeen: Array<Record<string, unknown>> = [];
        const htmlSeen: string[] = [];
        const svc = new ElectronPrintService({
          jobStore: store,
          settleDelayMs: 0,
          readyToShowTimeoutMs: 20,
          logger: { error: () => {}, info: () => {} },
          createWindow: () => ({
            loadURL: async (url) => { htmlSeen.push(store.resolveByUrl(url) || ''); },
            isDestroyed: () => false,
            destroy: () => {},
            webContents: {
              getPrintersAsync: async () => [{ name: 'HP Laser 108a', isDefault: true }],
              executeJavaScript: async () => ({ textLength: 80, imgCount: 0, svgCount: 0, scrollWidth: 440, scrollHeight: 620 }),
              print: (opts, cb) => { optsSeen.push(opts); cb?.(true); },
              printToPDF: async () => makeValidPdfBytes(kind),
            },
          }),
        });
        const inner =
          kind === 'sale-proceed'
            ? '<div id="mandi-print-area" data-paper-size="b6" data-bill-kind="sale-proceed" data-sale-type="sale-proceed" class="sale-proceed-print-canvas"><h1>HARIKRIPA FRUIT COMPANY</h1><p>SP</p></div>'
            : `<div id="mandi-print-area" data-paper-size="b6" data-bill-kind="sale-bill" data-sale-type="${kind === 'cash-sale' ? 'cash' : 'credit'}"><h1>HARIKRIPA FRUIT COMPANY</h1><p>${kind}</p></div>`;
        const html = buildStandalonePrintHtml(
          { innerHTML: inner } as HTMLElement,
          { title: kind, printTargetId: 'mandi-print-area', pageSize: 'b6', widthMm: 125, heightMm: 176, marginCss: '2.5mm 3mm 2mm 3mm', alignTopCenter: true, billKind: kind }
        );
        const ok = await svc.printHtml({ html, pageSize: 'b6', widthMm: 125, heightMm: 176 });
        assert.equal(ok, true);
        return { opts: optsSeen[0], html: htmlSeen[htmlSeen.length - 1] };
      };

      const cashRes = await runHpNative('cash-sale');
      assert.deepEqual(cashRes.opts.margins, { marginType: 'printableArea' }, 'Cash Sale on HP Laser 108 must use printableArea to avoid left clipping');
      assert.ok(cashRes.html.includes('data-laser-bill-kind="cash-sale"'));

      const creditRes = await runHpNative('credit-sale');
      assert.deepEqual(creditRes.opts.margins, { marginType: 'printableArea' }, 'Credit Sale on HP Laser 108 must use printableArea to avoid left clipping');
      assert.ok(creditRes.html.includes('data-laser-bill-kind="credit-sale"'));

      const spRes = await runHpNative('sale-proceed');
      assert.deepEqual(spRes.opts.margins, { marginType: 'none' }, 'Sale Proceed on HP Laser 108 must use marginType none so hardware border does not stack on 5mm @page margin');
      assert.ok(spRes.html.includes('data-laser-bill-kind="sale-proceed"'));

      // 7. Download PDF export path remains completely untouched (never passes billKind)
      const engineSrc = fs.readFileSync(path.resolve('src/utils/pdfAndShareEngine.ts'), 'utf8');
      const pdfStart = engineSrc.indexOf('async function exportDesktopVectorPdfBytes(');
      const pdfEnd = engineSrc.indexOf('export async function downloadPdfFromElement(', pdfStart);
      assert.equal(engineSrc.slice(pdfStart, pdfEnd).includes('billKind'), false, 'Download PDF export must stay completely untouched');
    } finally {
      if (prevDoc === undefined) delete (globalThis as Record<string, unknown>).document;
      else (globalThis as Record<string, unknown>).document = prevDoc;
    }
  });

  await test('22. Small Bill vertical print offset fix (V6): all 3 transaction types × both companies × both B7 sizes (88×125 & compat 105×148.5) use A4 top-center carrier on HP Laser 108 while preserving horizontal centering, thermal native bypass, other formats, and Download PDF', async () => {
    const prevDoc = (globalThis as Record<string, unknown>).document;
    try {
      (globalThis as Record<string, unknown>).document = {
        baseURI: 'app://harikripa/',
        head: { querySelectorAll: () => [] },
        getElementById: () => null,
      };

      // Other paper formats must remain untouched (native routing).
      assert.equal(requiresA4CarrierForLaserPrinter(resolvePrintPageSize('b6')), false);
      assert.equal(requiresA4CarrierForLaserPrinter(resolvePrintPageSize('compact')), false);
      assert.equal(requiresA4CarrierForLaserPrinter(resolvePrintPageSize('a5')), false);
      assert.equal(requiresA4CarrierForLaserPrinter(resolvePrintPageSize('a4')), false);

      const companies = ['HARIKRIPA FRUIT COMPANY', 'JAIRAM DHIRUMAL'];
      const b7Variants: Array<{ label: string; w: number; h: number; printableW: number; compatAttr: string; marginCss: string }> = [
        { label: 'B7 88×125 mm', w: 88, h: 125, printableW: 84, compatAttr: '', marginCss: '1.5mm 2mm 1.5mm 2mm' },
        { label: 'B7 compat 105×148.5 mm', w: 105, h: 148.5, printableW: 100, compatAttr: ' data-compat-105="true"', marginCss: '2mm 2.5mm 2mm 2.5mm' },
      ];
      const billTypes: Array<{
        kind: 'cash-sale' | 'credit-sale' | 'sale-proceed';
        markup: (company: string, compatAttr: string) => string;
      }> = [
        {
          kind: 'cash-sale',
          markup: (company, compatAttr) =>
            `<div id="mandi-print-area" data-paper-size="b7"${compatAttr} data-bill-kind="sale-bill" data-sale-type="cash"><div class="b7-bill-page"><div class="b7-bill-header"><h1>${company}</h1></div><p>CASH SALE</p></div></div>`,
        },
        {
          kind: 'credit-sale',
          markup: (company, compatAttr) =>
            `<div id="mandi-print-area" data-paper-size="b7"${compatAttr} data-bill-kind="sale-bill" data-sale-type="credit"><div class="b7-bill-page"><div class="b7-bill-header"><h1>${company}</h1></div><p>CREDIT SALE</p></div></div>`,
        },
        {
          kind: 'sale-proceed',
          markup: (company, compatAttr) =>
            `<div id="mandi-print-area" data-paper-size="b7"${compatAttr} data-bill-kind="sale-proceed" data-sale-type="sale-proceed" class="sale-proceed-print-canvas"><div class="b7-bill-page"><div class="b7-bill-header"><h1>${company}</h1></div><p>SALE PROCEED</p></div></div>`,
        },
      ];

      for (const company of companies) {
        for (const variant of b7Variants) {
          for (const bt of billTypes) {
            const ctx = `${company} | ${variant.label} | ${bt.kind}`;
            const store = createPrintJobStore();
            const optsSeen: Array<Record<string, unknown>> = [];
            const htmlSeen: string[] = [];
            const winBounds: Array<{ width: number; height: number }> = [];

            const svc = new ElectronPrintService({
              jobStore: store,
              settleDelayMs: 0,
              readyToShowTimeoutMs: 20,
              logger: { error: () => {}, info: () => {} },
              createWindow: (bwOpts) => {
                winBounds.push({ width: Number(bwOpts.width || 0), height: Number(bwOpts.height || 0) });
                return {
                  loadURL: async (url) => { htmlSeen.push(store.resolveByUrl(url) || ''); },
                  isDestroyed: () => false,
                  destroy: () => {},
                  webContents: {
                    getPrintersAsync: async () => [{ name: 'HP Laser 108a', isDefault: true }],
                    executeJavaScript: async () => ({ textLength: 90, imgCount: 0, svgCount: 0, scrollWidth: 378, scrollHeight: 560 }),
                    print: (opts, cb) => { optsSeen.push(opts); cb?.(true); },
                    printToPDF: async () => makeValidPdfBytes(ctx),
                  },
                };
              },
            });

            const html = buildStandalonePrintHtml(
              { innerHTML: bt.markup(company, variant.compatAttr) } as HTMLElement,
              {
                title: ctx,
                printTargetId: 'mandi-print-area',
                pageSize: 'b7',
                widthMm: variant.w,
                heightMm: variant.h,
                marginCss: variant.marginCss,
                alignTopCenter: true,
                billKind: bt.kind,
              }
            );

            const ok = await svc.printHtml({
              html,
              pageSize: 'b7',
              widthMm: variant.w,
              heightMm: variant.h,
              title: ctx,
            });
            assert.equal(ok, true, `${ctx} should print cleanly`);
            assert.equal(optsSeen.length, 1, `${ctx} should complete on Attempt 1 (no fallback retry needed)`);

            const opts = optsSeen[0];
            const rendered = htmlSeen[htmlSeen.length - 1];

            if (variant.w === 105) {
              // A6-named Small Bill (105×148.5 mm): native A6 sheet at 100% original font size, 100 mm centered width, 5 mm top margin.
              assert.equal('pageSize' in opts, false, `${ctx} must omit custom micron DEVMODE pageSize so Windows uses configured A6 sheet`);
              assert.deepEqual(opts.margins, { marginType: 'none' }, `${ctx} must use marginType none so @page 5mm 5.5mm 4mm 5.5mm is single source of truth`);
              assert.equal(opts.scaleFactor, 100, `${ctx} must preserve 100% scaleFactor`);

              const styleMatch = rendered.match(/<style id="electron-laser-safe-native-override">([\s\S]*?)<\/style>/);
              assert.ok(styleMatch, `${ctx} missing electron-laser-safe-native-override style block`);
              const nativeStyle = styleMatch[1];

              assert.ok(nativeStyle.includes('size: 105mm 148.5mm;'), `${ctx} @page must match physical A6 105mm 148.5mm`);
              assert.ok(nativeStyle.includes('margin: 5mm 5.5mm 4mm 5.5mm;'), `${ctx} @page must keep 5mm top, 5.5mm sides, 4mm bottom`);
              assert.ok(nativeStyle.includes('width: 94mm !important;'), `${ctx} must lock bill width to exact 94mm`);
              assert.ok(nativeStyle.includes('max-width: 94mm !important;'), `${ctx} must lock max-width to exact 94mm`);
              assert.ok(nativeStyle.includes('zoom: 1 !important;'), `${ctx} must keep 100% zoom`);
              assert.equal(/transform:\s*scale/i.test(nativeStyle), false, `${ctx} must NEVER shrink bill or font size`);
              assert.equal(/font-size\s*:/i.test(nativeStyle), false, `${ctx} must NEVER override web-app font sizes`);
              assert.ok(nativeStyle.includes('padding-left: 0 !important;'), `${ctx} must clear redundant 1.5mm left padding inside 5.5mm @page margin`);
              assert.ok(nativeStyle.includes('padding-right: 0 !important;'), `${ctx} must clear redundant 1.5mm right padding inside 5.5mm @page margin`);
              assert.ok(nativeStyle.includes('overflow: visible !important;'), `${ctx} must keep heading unclipped`);
              assert.ok(rendered.includes(`data-laser-bill-kind="${bt.kind}"`), `${ctx} missing laser bill-kind attribute`);
              assert.ok(rendered.includes('data-a6-physical-paper-mm="105x148.5"'), `${ctx} missing physical A6 diagnostic attr`);
              assert.ok(rendered.includes('data-a6-content-width-mm="94"'), `${ctx} missing 94mm content width diagnostic attr`);
            } else {
              // 88×125 mm (< 127 mm hardware limit): remains on A4 top-center carrier unchanged.
              assert.equal(opts.pageSize, 'A4', `${ctx} must pass pageSize: 'A4' so @page matches physical A4 sheet`);
              assert.deepEqual(opts.margins, { marginType: 'printableArea' }, `${ctx} must use printableArea safe margin`);
              assert.equal(opts.scaleFactor, 100, `${ctx} must preserve 100% scaleFactor`);
              const printedWinBounds = winBounds[winBounds.length - 1];
              assert.ok(printedWinBounds.width >= 790 && printedWinBounds.height >= 1120, `${ctx} must use true A4 BrowserWindow bounds`);

              const styleMatch = rendered.match(/<style id="electron-a4-carrier-override">([\s\S]*?)<\/style>/);
              assert.ok(styleMatch, `${ctx} missing electron-a4-carrier-override style block`);
              const carrierStyle = styleMatch[1];

              assert.ok(carrierStyle.includes('size: A4 portrait;'), `${ctx} carrier @page must be A4 portrait`);
              assert.ok(carrierStyle.includes('margin: 5mm;'), `${ctx} carrier @page must keep 5mm safe top margin`);
              assert.equal(carrierStyle.includes('size: 88mm 125mm'), false, `${ctx} carrier must not emit sub-A4 88×125 @page`);
              assert.ok(carrierStyle.includes('margin-top: 0 !important;'), `${ctx} missing margin-top: 0`);
              assert.ok(carrierStyle.includes('padding-top: 0 !important;'), `${ctx} missing padding-top: 0`);
              assert.ok(carrierStyle.includes('vertical-align: top !important;'), `${ctx} missing vertical-align: top`);
              assert.ok(carrierStyle.includes('break-before: avoid !important;'), `${ctx} missing break-before: avoid`);
              assert.equal(/margin-top:\s*-/.test(carrierStyle), false, `${ctx} must not use negative margin-top`);
              assert.equal(/transform:\s*translate/i.test(carrierStyle), false, `${ctx} must not use translate transform hack`);
              assert.ok(carrierStyle.includes(`width: ${variant.printableW}mm !important;`), `${ctx} must lock exact ${variant.printableW}mm printable width`);
              assert.ok(carrierStyle.includes('margin: 0 auto !important;'), `${ctx} must preserve horizontal centering`);
              assert.ok(rendered.includes(`data-carrier-bill-kind="${bt.kind}"`), `${ctx} missing carrier bill-kind attribute`);

              if (bt.kind === 'cash-sale' || bt.kind === 'credit-sale') {
                assert.ok(carrierStyle.includes('padding-left: 1.5mm !important;'), `${ctx} must preserve 1.5mm Cash/Credit left inset`);
                assert.ok(carrierStyle.includes('padding-right: 1.5mm !important;'), `${ctx} must preserve 1.5mm Cash/Credit right inset`);
              } else {
                assert.equal(carrierStyle.includes('padding-left: 1.5mm !important;'), false, `${ctx} Sale Proceed must not get Cash/Credit horizontal padding`);
              }
            }
          }
        }
      }

      // Thermal printer must bypass A4 carrier for B7 compat 105×148.5 mm and stay native.
      {
        const store = createPrintJobStore();
        const htmlSeen: string[] = [];
        const optsSeen: Array<Record<string, unknown>> = [];
        const svc = new ElectronPrintService({
          jobStore: store,
          settleDelayMs: 0,
          readyToShowTimeoutMs: 20,
          logger: { error: () => {}, info: () => {} },
          createWindow: () => ({
            loadURL: async (url) => { htmlSeen.push(store.resolveByUrl(url) || ''); },
            isDestroyed: () => false,
            destroy: () => {},
            webContents: {
              getPrintersAsync: async () => [{ name: 'XP-80C Thermal Receipt', isDefault: true }],
              executeJavaScript: async () => ({ textLength: 80, imgCount: 0, svgCount: 0, scrollWidth: 378, scrollHeight: 560 }),
              print: (opts, cb) => { optsSeen.push(opts); cb?.(true); },
              printToPDF: async () => makeValidPdfBytes('thermal'),
            },
          }),
        });
        const thermalHtml = buildStandalonePrintHtml(
          { innerHTML: '<div id="mandi-print-area" data-paper-size="b7" data-compat-105="true" data-bill-kind="sale-bill" data-sale-type="cash"><div class="b7-bill-page"><h1>HARIKRIPA FRUIT COMPANY</h1></div></div>' } as HTMLElement,
          { title: 'thermal-b7', printTargetId: 'mandi-print-area', pageSize: 'b7', widthMm: 105, heightMm: 148.5, marginCss: '2mm 2.5mm 2mm 2.5mm', alignTopCenter: true, billKind: 'cash-sale' }
        );
        const ok = await svc.printHtml({ html: thermalHtml, pageSize: 'b7', widthMm: 105, heightMm: 148.5 });
        assert.equal(ok, true);
        assert.equal(htmlSeen[htmlSeen.length - 1].includes('electron-a4-carrier-override'), false, 'Thermal printer must bypass A4 carrier');
        assert.notEqual(optsSeen[0].pageSize, 'A4', 'Thermal printer must not be forced to A4');
      }

      // Download PDF path remains completely untouched.
      const engineSrc = fs.readFileSync(path.resolve('src/utils/pdfAndShareEngine.ts'), 'utf8');
      const pdfStart = engineSrc.indexOf('async function exportDesktopVectorPdfBytes(');
      const pdfEnd = engineSrc.indexOf('export async function downloadPdfFromElement(', pdfStart);
      assert.equal(engineSrc.slice(pdfStart, pdfEnd).includes('buildA4CarrierHtml'), false, 'Download PDF must never call buildA4CarrierHtml');
      assert.equal(engineSrc.slice(pdfStart, pdfEnd).includes('billKind'), false, 'Download PDF must never pass billKind');
    } finally {
      if (prevDoc === undefined) delete (globalThis as Record<string, unknown>).document;
      else (globalThis as Record<string, unknown>).document = prevDoc;
    }
  });

  await test('23. V7 Small Bill horizontal width fix: both B7 sizes (88×125 & compat 105×148.5) × 3 bill types × 2 companies fit strictly inside HP Laser 108 safe printable width while preserving V6 vertical positioning, aspect ratio, multi-page safety, non-B7 formats, and Download PDF', async () => {
    const prevDoc = (globalThis as Record<string, unknown>).document;
    try {
      (globalThis as Record<string, unknown>).document = {
        baseURI: 'app://harikripa/',
        head: { querySelectorAll: () => [] },
        getElementById: () => null,
      };

      // 1. Exact safe printable width math (HP Laser 108 hardware border ~4.2mm, safe margin = 5mm each side)
      const fit88 = resolveA4CarrierHorizontalFit(resolvePrintPageSize('b7', { widthMm: 88, heightMm: 125 }));
      assert.equal(fit88.isB7, true);
      assert.equal(fit88.layoutWidthMm, 84);
      assert.equal(fit88.usableWidthMm, 78);
      assert.ok(fit88.usableWidthMm <= 88 - 2 * 4.2, '88×125 usable width must stay inside HP Laser 108 79.6mm hardware printable width');
      assert.equal(fit88.scale, 0.9286);

      const fit105 = resolveA4CarrierHorizontalFit(resolvePrintPageSize('b7', { widthMm: 105, heightMm: 148.5 }));
      assert.equal(fit105.isB7, true);
      assert.equal(fit105.layoutWidthMm, 100);
      assert.equal(fit105.usableWidthMm, 95);
      assert.ok(fit105.usableWidthMm <= 105 - 2 * 4.2, '105×148.5 usable width must stay inside HP Laser 108 96.6mm hardware printable width');
      assert.equal(fit105.scale, 0.95);

      // Non-B7 formats remain completely untouched.
      for (const nonB7 of ['b6', 'compact', 'a5', 'a4'] as const) {
        const spec = resolvePrintPageSize(nonB7);
        const fit = resolveA4CarrierHorizontalFit(spec);
        assert.equal(fit.isB7, false, `${nonB7} must not be treated as B7`);
        assert.equal(fit.scale, 1, `${nonB7} must keep scale 1`);
        assert.equal(fit.usableWidthMm, fit.layoutWidthMm, `${nonB7} width must remain unchanged`);
        const rawNonB7 = buildStandalonePrintHtml(
          { innerHTML: `<div id="mandi-print-area" data-paper-size="${nonB7}"><h1>HARIKRIPA FRUIT COMPANY</h1></div>` } as HTMLElement,
          { title: nonB7, printTargetId: 'mandi-print-area', pageSize: nonB7, widthMm: spec.widthMm, heightMm: spec.heightMm, alignTopCenter: true }
        );
        const carrierNonB7 = buildA4CarrierHtml(rawNonB7, spec);
        assert.equal(carrierNonB7.includes('data-carrier-fit-mode='), false, `${nonB7} carrier must remain untouched`);
        assert.ok(carrierNonB7.includes('transform: none !important;'), `${nonB7} carrier must keep transform: none`);
      }

      // 2. Single-page matrix: 2 B7 sizes × 3 bill types × 2 company profiles
      const companies = ['HARIKRIPA FRUIT COMPANY', 'JAIRAM DHIRUMAL'];
      const b7Variants = [
        { label: 'B7 88×125 mm', w: 88, h: 125, layoutW: 84, usableW: 78, scale: 0.9286, compatAttr: '', marginCss: '1.5mm 2mm 1.5mm 2mm' },
        { label: 'B7 compat 105×148.5 mm', w: 105, h: 148.5, layoutW: 100, usableW: 95, scale: 0.95, compatAttr: ' data-compat-105="true"', marginCss: '2mm 2.5mm 2mm 2.5mm' },
      ];
      const billTypes: Array<{
        kind: 'cash-sale' | 'credit-sale' | 'sale-proceed';
        markup: (company: string, compatAttr: string, pageCount?: number) => string;
      }> = [
        {
          kind: 'cash-sale',
          markup: (company, compatAttr, pageCount = 1) => {
            const pages = Array.from({ length: pageCount }, (_, i) =>
              `<div data-b7-page="${i + 1}" class="b7-bill-page"><h1>${company}</h1><p>M/s: Demo Customer</p><table><thead><tr><th>No.</th><th>ITEM NAME</th><th>QTY</th><th>KG</th><th>RATE</th><th>AMOUNT</th></tr></thead></table><p>Total: 5000</p></div>`
            ).join('');
            return `<div id="mandi-print-area" data-paper-size="b7"${compatAttr} data-bill-kind="sale-bill" data-sale-type="cash">${pages}</div>`;
          },
        },
        {
          kind: 'credit-sale',
          markup: (company, compatAttr, pageCount = 1) => {
            const pages = Array.from({ length: pageCount }, (_, i) =>
              `<div data-b7-page="${i + 1}" class="b7-bill-page"><h1>${company}</h1><p>M/s: Demo Customer</p><table><thead><tr><th>No.</th><th>ITEM NAME</th><th>QTY</th><th>KG</th><th>RATE</th><th>AMOUNT</th></tr></thead></table><p>Total: 5000</p></div>`
            ).join('');
            return `<div id="mandi-print-area" data-paper-size="b7"${compatAttr} data-bill-kind="sale-bill" data-sale-type="credit">${pages}</div>`;
          },
        },
        {
          kind: 'sale-proceed',
          markup: (company, compatAttr, pageCount = 1) => {
            const pages = Array.from({ length: pageCount }, (_, i) =>
              `<div data-b7-page="${i + 1}" class="b7-bill-page"><h1>${company}</h1><p>M/s: Demo Vendor</p><table><thead><tr><th>No.</th><th>ITEM NAME</th><th>QTY</th><th>WEIGHT</th><th>PRICE</th><th>AMOUNT</th></tr></thead></table><p>Net: 5000</p></div>`
            ).join('');
            return `<div id="mandi-print-area" data-paper-size="b7"${compatAttr} data-bill-kind="sale-proceed" data-sale-type="sale-proceed" class="sale-proceed-print-canvas">${pages}</div>`;
          },
        },
      ];

      for (const company of companies) {
        for (const variant of b7Variants) {
          for (const bt of billTypes) {
            const ctx = `${company} | ${variant.label} | ${bt.kind}`;
            const store = createPrintJobStore();
            const optsSeen: Array<Record<string, unknown>> = [];
            const htmlSeen: string[] = [];

            const svc = new ElectronPrintService({
              jobStore: store,
              settleDelayMs: 0,
              readyToShowTimeoutMs: 20,
              logger: { error: () => {}, info: () => {} },
              createWindow: () => ({
                loadURL: async (url) => { htmlSeen.push(store.resolveByUrl(url) || ''); },
                isDestroyed: () => false,
                destroy: () => {},
                webContents: {
                  getPrintersAsync: async () => [{ name: 'HP Laser 108a', isDefault: true }],
                  executeJavaScript: async () => ({ textLength: 120, imgCount: 0, svgCount: 0, scrollWidth: 378, scrollHeight: 560 }),
                  print: (opts, cb) => { optsSeen.push(opts); cb?.(true); },
                  printToPDF: async () => makeValidPdfBytes(ctx),
                },
              }),
            });

            const singleHtml = buildStandalonePrintHtml(
              { innerHTML: bt.markup(company, variant.compatAttr, 1) } as HTMLElement,
              {
                title: ctx,
                printTargetId: 'mandi-print-area',
                pageSize: 'b7',
                widthMm: variant.w,
                heightMm: variant.h,
                marginCss: variant.marginCss,
                alignTopCenter: true,
                billKind: bt.kind,
              }
            );
            const ok = await svc.printHtml({ html: singleHtml, pageSize: 'b7', widthMm: variant.w, heightMm: variant.h, title: ctx });
            assert.equal(ok, true, `${ctx} single-page must succeed`);

            const rendered = htmlSeen[htmlSeen.length - 1];
            if (variant.w === 105) {
              // A6-named Small Bill (105×148.5 mm): native A6 sheet at 100% original font size, 100mm centered width.
              assert.equal('pageSize' in optsSeen[0], false, `${ctx} must omit custom micron pageSize`);
              assert.deepEqual(optsSeen[0].margins, { marginType: 'none' }, `${ctx} must use marginType none`);
              assert.equal(optsSeen[0].scaleFactor, 100);
              const nativeMatch = rendered.match(/<style id="electron-laser-safe-native-override">([\s\S]*?)<\/style>/);
              assert.ok(nativeMatch, `${ctx} missing native style`);
              const ns = nativeMatch[1];
              assert.ok(ns.includes('size: 105mm 148.5mm;'), `${ctx} must target 105mm 148.5mm`);
              assert.ok(ns.includes('margin: 5mm 5.5mm 4mm 5.5mm;'), `${ctx} must use 5mm top / 5.5mm sides / 4mm bottom`);
              assert.ok(ns.includes('width: 94mm !important;'), `${ctx} must lock exact 94mm width`);
              assert.ok(ns.includes('zoom: 1 !important;'), `${ctx} must preserve 100% zoom`);
              assert.equal(/transform:\s*scale/i.test(ns), false, `${ctx} must not shrink fonts`);
              assert.ok(rendered.includes(company), `${ctx} preserves company header`);
              assert.ok(rendered.includes('ITEM NAME') && rendered.includes('QTY') && rendered.includes('AMOUNT'), `${ctx} preserves all table columns`);
            } else {
              // V6 vertical positioning & A4 carrier strictly preserved for 88×125 mm.
              assert.equal(optsSeen[0].pageSize, 'A4');
              assert.deepEqual(optsSeen[0].margins, { marginType: 'printableArea' });
              assert.equal(optsSeen[0].scaleFactor, 100);

              const styleMatch = rendered.match(/<style id="electron-a4-carrier-override">([\s\S]*?)<\/style>/);
              assert.ok(styleMatch, `${ctx} missing carrier style`);
              const cs = styleMatch[1];

              assert.ok(cs.includes('size: A4 portrait;'), `${ctx} must preserve V6 A4 portrait`);
              assert.ok(cs.includes('margin: 5mm;'), `${ctx} must preserve V6 5mm safe margin`);
              assert.ok(cs.includes('margin-top: 0 !important;'), `${ctx} must preserve V6 top anchor`);
              assert.ok(cs.includes('padding-top: 0 !important;'), `${ctx} must preserve V6 zero top padding`);
              assert.ok(cs.includes('vertical-align: top !important;'), `${ctx} must preserve V6 vertical-align top`);
              assert.ok(cs.includes('break-before: avoid !important;'), `${ctx} must preserve V6 break-before avoid`);

              // Horizontal centering + exact proportional fit inside HP Laser 108 usable width.
              assert.ok(cs.includes('margin: 0 auto !important;'), `${ctx} must preserve horizontal centering`);
              assert.ok(cs.includes(`width: ${variant.layoutW}mm !important;`), `${ctx} single-page keeps full layout width so all 6 columns stay intact`);
              assert.ok(cs.includes(`transform: scale(${variant.scale}) !important;`), `${ctx} single-page scales uniformly to fit usable width`);
              assert.ok(cs.includes('transform-origin: top center !important;'), `${ctx} scale must originate at top center so top edge & center never shift`);
              assert.ok(rendered.includes(`data-carrier-usable-width-mm="${variant.usableW}"`), `${ctx} records exact usable width`);
              assert.ok(rendered.includes(`data-carrier-fit-scale="${variant.scale}"`), `${ctx} records exact uniform fit scale`);
              assert.ok(rendered.includes('data-carrier-fit-mode="proportional-scale"'));
              assert.equal(/transform:\s*translate/i.test(cs), false, `${ctx} must not use translate hacks`);
              assert.ok(rendered.includes(company), `${ctx} preserves company header`);
              assert.ok(rendered.includes('ITEM NAME') && rendered.includes('QTY') && rendered.includes('AMOUNT'), `${ctx} preserves all table columns`);

              // Verify rendered physical width stays strictly inside HP Laser 108 usable hardware width.
              const renderedWidthMm = variant.layoutW * variant.scale;
              assert.ok(renderedWidthMm <= variant.w - 2 * 4.2, `${ctx} rendered width ${renderedWidthMm}mm exceeds hardware printable width`);
            }

            // 3. Multi-page B7 (2 pages) uses safe-width clamping with transform: none for reliable Chromium pagination.
            const multiHtml = buildStandalonePrintHtml(
              { innerHTML: bt.markup(company, variant.compatAttr, 2) } as HTMLElement,
              {
                title: `${ctx} (2-page)`,
                printTargetId: 'mandi-print-area',
                pageSize: 'b7',
                widthMm: variant.w,
                heightMm: variant.h,
                marginCss: variant.marginCss,
                alignTopCenter: true,
                billKind: bt.kind,
              }
            );
            const multiCarrier = buildA4CarrierHtml(multiHtml, resolvePrintPageSize('b7', { widthMm: variant.w, heightMm: variant.h }));
            assert.ok(multiCarrier.includes(`width: ${variant.usableW}mm !important;`), `${ctx} multi-page must clamp width to usable ${variant.usableW}mm`);
            assert.ok(multiCarrier.includes('transform: none !important;'), `${ctx} multi-page must avoid CSS transform for safe page breaks`);
            assert.ok(multiCarrier.includes('data-carrier-fit-mode="safe-width"'));
          }
        }
      }
    } finally {
      if (prevDoc === undefined) delete (globalThis as Record<string, unknown>).document;
      else (globalThis as Record<string, unknown>).document = prevDoc;
    }
  });

  await test('24. A4 carrier #erp-isolated-print-mount defeats src/index.css body.has-print-mount (1,1,1) specificity so Small Bill never expands to 200mm A4 width', () => {
    const cssText = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
    const ruleRe = /([^{}]+)\{([^{}]+)\}/g;

    const calcSpecificity = (selector: string): [number, number, number] => {
      const ids = (selector.match(/#[a-zA-Z0-9_-]+/g) || []).length;
      const classesAndAttrs =
        (selector.match(/\.[a-zA-Z0-9_-]+/g) || []).length +
        (selector.match(/\[[^\]]+\]/g) || []).length;
      const stripped = selector
        .replace(/#[a-zA-Z0-9_-]+/g, '')
        .replace(/\.[a-zA-Z0-9_-]+/g, '')
        .replace(/\[[^\]]+\]/g, '')
        .replace(/:[a-zA-Z-]+(\([^)]*\))?/g, '')
        .replace(/[>+~]/g, ' ');
      const types = stripped.split(/\s+/).filter(Boolean).length;
      return [ids, classesAndAttrs, types];
    };

    const cmpSpec = (a: [number, number, number], b: [number, number, number]): number => {
      if (a[0] !== b[0]) return a[0] - b[0];
      if (a[1] !== b[1]) return a[1] - b[1];
      return a[2] - b[2];
    };

    // Match selectors targeting <html lang="en"><body class="light bg-white text-black has-print-mount" data-print-carrier="a4-top-center"><div id="erp-isolated-print-mount">
    const matchesMount = (selector: string): boolean => {
      const s = selector.trim();
      if (/#erp-isolated-print-mount\s+/.test(s)) return false; // descendant rule, not mount itself
      if (!/#erp-isolated-print-mount\b/.test(s)) return false;
      const allowedTokens = /^(html|body|\.has-print-mount|\.light|\.bg-white|\.text-black|\[data-print-carrier="a4-top-center"\]|\[data-theme="light"\]|#erp-isolated-print-mount|\s)+$/i;
      return allowedTokens.test(s);
    };

    // Collect winning declarations from real src/index.css (baseline cascade before carrier injection).
    const indexMountWinners: Record<string, { spec: [number, number, number]; value: string; selector: string }> = {};
    let m: RegExpExecArray | null;
    while ((m = ruleRe.exec(cssText)) !== null) {
      const rawSel = m[1].replace(/\/\*[\s\S]*?\*\//g, '').trim();
      const body = m[2].replace(/\/\*[\s\S]*?\*\//g, '').trim();
      if (!rawSel || rawSel.startsWith('@')) continue;
      for (const part of rawSel.split(',')) {
        if (!matchesMount(part)) continue;
        const spec = calcSpecificity(part);
        for (const decl of body.split(';')) {
          const idx = decl.indexOf(':');
          if (idx === -1) continue;
          const prop = decl.slice(0, idx).trim().toLowerCase();
          const val = decl.slice(idx + 1).trim();
          if (!['width', 'max-width', 'left', 'right'].includes(prop)) continue;
          if (!/!important/i.test(val)) continue;
          const prev = indexMountWinners[prop];
          if (!prev || cmpSpec(spec, prev.spec) >= 0) {
            indexMountWinners[prop] = { spec, value: val, selector: part.trim() };
          }
        }
      }
    }

    assert.ok(
      indexMountWinners.width && /100%/.test(indexMountWinners.width.value),
      `Expected src/index.css to contain body.has-print-mount #erp-isolated-print-mount width: 100% !important (found: ${JSON.stringify(indexMountWinners.width)})`
    );

    const billTypes: Array<{
      label: string;
      kind: 'cash-sale' | 'credit-sale' | 'sale-proceed';
      compat: boolean;
    }> = [
      { label: 'Cash Sale', kind: 'cash-sale', compat: true },
      { label: 'Credit Sale', kind: 'credit-sale', compat: true },
      { label: 'Sale Proceed (105x148.5)', kind: 'sale-proceed', compat: true },
      { label: 'Sale Proceed (88x125)', kind: 'sale-proceed', compat: false },
    ];
    const companies = ['HARIKRIPA FRUIT COMPANY', 'JAIRAM DHIRUMAL'];

    for (const company of companies) {
      for (const bt of billTypes) {
        const w = bt.compat ? 105 : 88;
        const h = bt.compat ? 148.5 : 125;
        const layoutW = bt.compat ? 100 : 84;
        const usableW = bt.compat ? 95 : 78;
        const scale = bt.compat ? 0.95 : 0.9286;
        const attrs =
          bt.kind === 'sale-proceed'
            ? `id="mandi-print-area" class="sale-proceed-print-canvas" data-paper-size="b7" data-bill-kind="sale-proceed"${bt.compat ? ' data-compat-105="true"' : ''}`
            : `id="mandi-print-area" data-paper-size="b7" data-bill-kind="sale-bill" data-sale-type="${bt.kind === 'cash-sale' ? 'cash' : 'credit'}" data-compat-105="true"`;

        const standaloneHtml = `<!doctype html><html><head><title>${bt.label}</title></head><body class="light bg-white text-black has-print-mount" data-theme="light" data-print-paper-size="b7" data-print-width-mm="${w}" data-print-height-mm="${h}" data-printable-width-mm="${layoutW}"><div id="erp-isolated-print-mount"><div ${attrs}><div class="b7-bill-page" data-b7-page="1" data-b7-total-pages="1">${company}</div></div></div></body></html>`;
        const carrierHtml = buildA4CarrierHtml(
          standaloneHtml,
          resolvePrintPageSize('b7', { widthMm: w, heightMm: h })
        );
        const carrierStyle = carrierHtml.match(/<style id="electron-a4-carrier-override">([\s\S]*?)<\/style>/)?.[1] || '';
        assert.ok(carrierStyle.length > 0, `${bt.label} missing carrier style`);
        assert.ok(/data-print-carrier="a4-top-center"/.test(carrierHtml), `${bt.label} missing carrier body attr`);

        // Verify carrier stylesheet strictly beats src/index.css winners on width, max-width, and left.
        const combinedWinners: Record<string, { spec: [number, number, number]; value: string; source: string; selector: string }> = {};
        for (const [k, v] of Object.entries(indexMountWinners)) {
          combinedWinners[k] = { ...v, source: 'index.css' };
        }
        ruleRe.lastIndex = 0;
        while ((m = ruleRe.exec(carrierStyle)) !== null) {
          const rawSel = m[1].replace(/\/\*[\s\S]*?\*\//g, '').trim();
          const body = m[2].replace(/\/\*[\s\S]*?\*\//g, '').trim();
          if (!rawSel || rawSel.startsWith('@')) continue;
          for (const part of rawSel.split(',')) {
            if (!matchesMount(part)) continue;
            const spec = calcSpecificity(part);
            for (const decl of body.split(';')) {
              const idx = decl.indexOf(':');
              if (idx === -1) continue;
              const prop = decl.slice(0, idx).trim().toLowerCase();
              const val = decl.slice(idx + 1).trim();
              if (!['width', 'max-width', 'left', 'right', 'transform', 'transform-origin'].includes(prop)) continue;
              if (!/!important/i.test(val)) continue;
              const prev = combinedWinners[prop];
              if (!prev || cmpSpec(spec, prev.spec) >= 0) {
                combinedWinners[prop] = { spec, value: val, source: 'carrier', selector: part.trim() };
              }
            }
          }
        }

        const ctx = `${bt.label} / ${company}`;
        assert.equal(combinedWinners.width?.source, 'carrier', `${ctx} width overridden by ${combinedWinners.width?.selector}`);
        assert.equal(combinedWinners.width?.value, `${layoutW}mm !important`, `${ctx} wrong winning width`);
        assert.equal(combinedWinners['max-width']?.source, 'carrier', `${ctx} max-width overridden by ${combinedWinners['max-width']?.selector}`);
        assert.equal(combinedWinners['max-width']?.value, `${layoutW}mm !important`, `${ctx} wrong winning max-width`);
        assert.equal(combinedWinners.left?.source, 'carrier', `${ctx} left overridden by ${combinedWinners.left?.selector}`);
        assert.equal(combinedWinners.left?.value, 'auto !important', `${ctx} left must reset to auto`);
        assert.equal(combinedWinners.right?.value, 'auto !important', `${ctx} right must reset to auto`);
        assert.equal(combinedWinners.transform?.value, `scale(${scale}) !important`, `${ctx} wrong winning transform`);
        assert.equal(combinedWinners['transform-origin']?.value, 'top center !important', `${ctx} wrong winning transform-origin`);
        assert.ok(cmpSpec(combinedWinners.width.spec, indexMountWinners.width.spec) > 0, `${ctx} carrier selector specificity must strictly exceed index.css`);
        assert.equal(usableW, Math.round(layoutW * scale * 10) / 10, `${ctx} visual width matches usable printable width`);
      }
    }

    // Verify multi-page B7 (2 pages) also strictly defeats index.css width & max-width with transform: none.
    const multiHtml = `<!doctype html><html><head><title>Multi</title></head><body class="light has-print-mount" data-print-paper-size="b7" data-print-width-mm="105" data-print-height-mm="148.5" data-printable-width-mm="100"><div id="erp-isolated-print-mount"><div id="mandi-print-area" data-paper-size="b7" data-bill-kind="sale-bill" data-sale-type="cash" data-compat-105="true"><div class="b7-bill-page" data-b7-page="1">p1</div><div class="b7-bill-page" data-b7-page="2">p2</div></div></div></body></html>`;
    const multiCarrier = buildA4CarrierHtml(multiHtml, resolvePrintPageSize('b7', { widthMm: 105, heightMm: 148.5 }));
    assert.ok(multiCarrier.includes('html body.has-print-mount[data-print-carrier="a4-top-center"] #erp-isolated-print-mount'));
    assert.ok(multiCarrier.includes('width: 95mm !important;'));
    assert.ok(multiCarrier.includes('max-width: 95mm !important;'));
    assert.ok(multiCarrier.includes('transform: none !important;'));
  });

  await test('25. A6-named Small Bill (105×148.5 mm, 2-column footer) prints at 100% original font size, 100mm centered width, and unclipped HFC/JD heading clearance across both companies & all 3 bill types', () => {
    const cssText = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
    const ruleRe = /([^{}]+)\{([^{}]+)\}/g;
    const calcSpecificity = (selector: string): [number, number, number] => {
      const ids = (selector.match(/#[a-zA-Z0-9_-]+/g) || []).length;
      const classesAndAttrs =
        (selector.match(/\.[a-zA-Z0-9_-]+/g) || []).length +
        (selector.match(/\[[^\]]+\]/g) || []).length;
      const stripped = selector
        .replace(/#[a-zA-Z0-9_-]+/g, '')
        .replace(/\.[a-zA-Z0-9_-]+/g, '')
        .replace(/\[[^\]]+\]/g, '')
        .replace(/:[a-zA-Z-]+(\([^)]*\))?/g, '')
        .replace(/[>+~]/g, ' ');
      const types = stripped.split(/\s+/).filter(Boolean).length;
      return [ids, classesAndAttrs, types];
    };
    const cmpSpec = (a: [number, number, number], b: [number, number, number]): number => {
      if (a[0] !== b[0]) return a[0] - b[0];
      if (a[1] !== b[1]) return a[1] - b[1];
      return a[2] - b[2];
    };
    const matchesA6Mount = (selector: string): boolean => {
      const s = selector.trim();
      if (/#erp-isolated-print-mount\s+/.test(s)) return false;
      if (!/#erp-isolated-print-mount\b/.test(s)) return false;
      return /^(html|body|\.has-print-mount|\.light|\.bg-white|\.text-black|\[data-laser-safe-native="true"\]|\[data-theme="light"\]|#erp-isolated-print-mount|\s)+$/i.test(s);
    };

    const indexMountWinners: Record<string, { spec: [number, number, number]; value: string }> = {};
    let m: RegExpExecArray | null;
    while ((m = ruleRe.exec(cssText)) !== null) {
      const rawSel = m[1].replace(/\/\*[\s\S]*?\*\//g, '').trim();
      const body = m[2].replace(/\/\*[\s\S]*?\*\//g, '').trim();
      if (!rawSel || rawSel.startsWith('@')) continue;
      for (const part of rawSel.split(',')) {
        if (!matchesA6Mount(part)) continue;
        const spec = calcSpecificity(part);
        for (const decl of body.split(';')) {
          const idx = decl.indexOf(':');
          if (idx === -1) continue;
          const prop = decl.slice(0, idx).trim().toLowerCase();
          const val = decl.slice(idx + 1).trim();
          if (!['width', 'max-width', 'left', 'right'].includes(prop) || !/!important/i.test(val)) continue;
          if (!indexMountWinners[prop] || cmpSpec(spec, indexMountWinners[prop].spec) >= 0) {
            indexMountWinners[prop] = { spec, value: val };
          }
        }
      }
    }

    const a6SmallSpec = resolvePrintPageSize('b7', { widthMm: 105, heightMm: 148.5 });
    const companies = [
      { name: 'HARIKRIPA FRUIT COMPANY', short: 'HFC' },
      { name: 'JAIRAM DHIRUMAL', short: 'JD' },
    ];
    const billTypes: Array<'cash-sale' | 'credit-sale' | 'sale-proceed'> = [
      'cash-sale',
      'credit-sale',
      'sale-proceed',
    ];

    for (const company of companies) {
      for (const kind of billTypes) {
        const inner =
          kind === 'sale-proceed'
            ? `<div id="mandi-print-area" class="sale-proceed-print-canvas" data-paper-size="b7" data-compat-105="true" data-bill-kind="sale-proceed" data-sale-type="sale-proceed"><div class="b7-bill-page"><div class="print-business-header--bill"><div class="print-business-short-name">${company.short}</div><h1>${company.name}</h1></div><div class="b7-bill-frame"><table class="b7-bill-table"><tr><td>1</td><td>Green Apple</td></tr></table><table class="b7-footer-summary-table"><tr><td>Total</td><td>450.00</td></tr></table></div></div></div>`
            : `<div id="mandi-print-area" data-paper-size="b7" data-compat-105="true" data-bill-kind="sale-bill" data-sale-type="${kind === 'cash-sale' ? 'cash' : 'credit'}"><div class="b7-bill-page"><div class="print-business-header--bill"><div class="print-business-short-name">${company.short}</div><h1>${company.name}</h1></div><div class="b7-bill-frame"><table class="b7-bill-table"><tr><td>1</td><td>Green Apple</td></tr></table><table class="b7-footer-summary-table"><tr><td>Total</td><td>450.00</td></tr></table></div></div></div>`;
        const rawHtml = `<!doctype html><html><head><title>${company.name} ${kind} A6</title><style>@page { size: 105mm 148.5mm; margin: 2mm 2.5mm 2mm 2.5mm; }</style></head><body class="light bg-white text-black has-print-mount" data-print-target="mandi-print-area" data-print-paper-size="b7" data-print-width-mm="105" data-print-height-mm="148.5">${inner}</body></html>`;
        const out = buildSafeLaserNativeHtml(rawHtml, a6SmallSpec, A4_CARRIER_SAFE_MARGIN_MM);

        const ctx = `${company.name} / ${kind} / A6 Small Bill`;
        assert.ok(out.includes('size: 105mm 148.5mm;'), `${ctx} must emit exact 105mm 148.5mm page size`);
        assert.ok(out.includes('margin: 5mm 5.5mm 4mm 5.5mm;'), `${ctx} must emit 5mm top, 5.5mm sides, 4mm bottom`);
        assert.ok(out.includes('data-a6-physical-paper-mm="105x148.5"'), `${ctx} missing physical A6 diagnostic attr`);
        assert.ok(out.includes('data-a6-content-width-mm="94"'), `${ctx} missing 94mm content width attr`);
        assert.ok(out.includes('width: 94mm !important;'), `${ctx} must lock mount width to 94mm`);
        assert.ok(out.includes('max-width: 94mm !important;'), `${ctx} must lock mount max-width to 94mm`);
        assert.ok(out.includes('zoom: 1 !important;'), `${ctx} must preserve 100% zoom`);
        assert.equal(/transform:\s*scale/i.test(out), false, `${ctx} must NEVER shrink bill or font size with transform: scale`);
        const nativeStyle = out.match(/<style id="electron-laser-safe-native-override">([\s\S]*?)<\/style>/)?.[1] || '';
        assert.equal(/font-size\s*:/i.test(nativeStyle), false, `${ctx} must NEVER override original web-app font sizes`);
        assert.ok(nativeStyle.includes('padding-top: 1.5px !important;'), `${ctx} must preserve top clearance on ${company.short} heading`);
        assert.ok(nativeStyle.includes('line-height: 1.25 !important;'), `${ctx} must preserve full ${company.short} line-height`);
        assert.ok(nativeStyle.includes('overflow: visible !important;'), `${ctx} must prevent top/side clipping`);
        assert.ok(nativeStyle.includes('padding-left: 0 !important;') && nativeStyle.includes('padding-right: 0 !important;'), `${ctx} must clear redundant 1.5mm side padding inside 5.5mm @page margins`);
        assert.ok(nativeStyle.includes('table.b7-bill-table') && nativeStyle.includes('table.b7-footer-summary-table'), `${ctx} must preserve table & 2-column footer alignment`);
        assert.ok(out.includes(company.short) && out.includes(company.name), `${ctx} preserves company header`);

        // Confirm CSS specificity victory over src/index.css body.has-print-mount #erp-isolated-print-mount (1,1,1)
        const combined: Record<string, { spec: [number, number, number]; value: string; source: string }> = {};
        for (const [k, v] of Object.entries(indexMountWinners)) {
          combined[k] = { ...v, source: 'index.css' };
        }
        ruleRe.lastIndex = 0;
        while ((m = ruleRe.exec(nativeStyle)) !== null) {
          const rawSel = m[1].replace(/\/\*[\s\S]*?\*\//g, '').trim();
          const body = m[2].replace(/\/\*[\s\S]*?\*\//g, '').trim();
          if (!rawSel || rawSel.startsWith('@')) continue;
          for (const part of rawSel.split(',')) {
            if (!matchesA6Mount(part)) continue;
            const spec = calcSpecificity(part);
            for (const decl of body.split(';')) {
              const idx = decl.indexOf(':');
              if (idx === -1) continue;
              const prop = decl.slice(0, idx).trim().toLowerCase();
              const val = decl.slice(idx + 1).trim();
              if (!['width', 'max-width', 'left', 'right'].includes(prop) || !/!important/i.test(val)) continue;
              if (!combined[prop] || cmpSpec(spec, combined[prop].spec) >= 0) {
                combined[prop] = { spec, value: val, source: 'a6-native' };
              }
            }
          }
        }
        assert.equal(combined.width?.source, 'a6-native', `${ctx} width must beat index.css`);
        assert.equal(combined.width?.value, '94mm !important');
        assert.equal(combined['max-width']?.source, 'a6-native', `${ctx} max-width must beat index.css`);
        assert.equal(combined['max-width']?.value, '94mm !important');
        assert.equal(combined.left?.source, 'a6-native', `${ctx} left must beat index.css`);
        assert.equal(combined.left?.value, 'auto !important');
      }
    }

    // 2. All other formats (separate 125×176 mm, Compact, A5, A4, 88×125 mm, and non-bill receipts) must stay untouched.
    const separateFormatOut = buildSafeLaserNativeHtml(
      `<!doctype html><html><head><style>@page { size: 125mm 176mm; margin: 2.5mm 3mm 2mm 3mm; }</style></head><body class="light has-print-mount" data-print-target="mandi-print-area"><div id="erp-isolated-print-mount"><div id="mandi-print-area" data-paper-size="b6">Separate Format</div></div></body></html>`,
      resolvePrintPageSize('b6'),
      5
    );
    assert.ok(separateFormatOut.includes('size: 125mm 176mm;'), 'Separate 125×176 mm format must keep its own page size');
    assert.equal(separateFormatOut.includes('data-a6-physical-paper-mm'), false, 'Separate 125×176 mm format must not be affected');

    const a5Out = buildSafeLaserNativeHtml(
      `<!doctype html><html><head><style>@page { size: A5 portrait; margin: 2.5mm 3.5mm 2.5mm 3.5mm; }</style></head><body class="light has-print-mount" data-print-target="mandi-print-area"><div id="erp-isolated-print-mount"><div id="mandi-print-area" data-paper-size="a5">A5</div></div></body></html>`,
      resolvePrintPageSize('a5'),
      5
    );
    assert.equal(a5Out.includes('105mm 148.5mm'), false, 'A5 must not be affected by A6 Small Bill fix');
    assert.equal(a5Out.includes('data-a6-physical-paper-mm'), false);

    const compactOut = buildSafeLaserNativeHtml(
      `<!doctype html><html><head><style>@page { size: 140mm 210mm; margin: 2.5mm 3.5mm 2mm 3.5mm; }</style></head><body class="light has-print-mount" data-print-target="mandi-print-area"><div id="erp-isolated-print-mount"><div id="mandi-print-area" data-paper-size="compact">Compact</div></div></body></html>`,
      resolvePrintPageSize('compact'),
      5
    );
    assert.equal(compactOut.includes('105mm 148.5mm'), false, 'Medium/Compact must not be affected by A6 Small Bill fix');

    const receiptOut = buildSafeLaserNativeHtml(
      `<!doctype html><html><head><style>@page { size: 105mm 148.5mm; margin: 2mm 2.5mm 2mm 2.5mm; }</style></head><body class="light has-print-mount" data-print-target="receipt-print-area"><div id="erp-isolated-print-mount"><div id="receipt-print-area" data-paper-size="b7" data-compat-105="true">Receipt</div></div></body></html>`,
      a6SmallSpec,
      5
    );
    assert.equal(receiptOut.includes('data-a6-physical-paper-mm'), false, 'Non-bill receipts must not be affected by A6 Small Bill fix');
  });

  console.log(`\nALL ${passed} DESKTOP PRINTING & PDF REGRESSION TESTS PASSED.`);
}

runTests().catch((err) => {
  console.error('DESKTOP PRINTING TEST FAILED:', err);
  process.exit(1);
});
