import {
  A4_CARRIER_SAFE_MARGIN_MM,
  buildA4CarrierHtml,
  buildNativePrintOptions,
  buildSafeLaserNativeHtml,
  detectBillKindFromPrintHtml,
  isA6SmallBill105Spec,
  isAllowedInternalNavigationUrl,
  isDriverSafeStandardPaperSize,
  isKnownA4LaserPrinter,
  isThermalOrLabelPrinter,
  isUnsupportedPaperOrPrintError,
  isValidPdfBuffer,
  requiresA4CarrierForLaserPrinter,
  resolvePrintPageSize,
  sanitizePrintHtmlDocument,
  type DesktopPrintBillKind,
  type ElectronPrintSizeOption,
  type PrintJobStore,
} from './desktopSecurity.ts';

/**
 * Dedicated Electron Print & PDF Service for HariKripa ERP.
 *
 * Why a dedicated print BrowserWindow?
 * Printing the live SPA window with `#root { display: none }` and an on-screen
 * hidden `#erp-isolated-print-mount` causes Chromium/Electron on Windows to race
 * `afterprint` / `cleanup()` against the print spooler and drop frames, resulting
 * in blank physical pages and blank "Save as PDF" outputs.
 *
 * Rendering a clean, sanitized, same-origin (`app://harikripa/__print_job__/<token>.html`)
 * document inside a dedicated hidden BrowserWindow with `paintWhenInitiallyHidden: true`,
 * awaiting `did-finish-load` + `ready-to-show` + `document.fonts.ready` + `img.decode()`
 * + animation frames, and verifying non-empty rendered bounds guarantees reliable
 * output for both physical printers and PDF export without altering any bill layout.
 */

export interface PrinterInfoLike {
  name: string;
  displayName?: string;
  isDefault?: boolean;
}

export interface PrintableWebContentsLike {
  print: (
    options: Record<string, unknown>,
    callback?: (success: boolean, failureReason?: string) => void
  ) => void;
  printToPDF: (options: Record<string, unknown>) => Promise<Uint8Array | Buffer>;
  executeJavaScript?: (code: string, userGesture?: boolean) => Promise<unknown>;
  getPrintersAsync?: () => Promise<PrinterInfoLike[]>;
  setZoomFactor?: (factor: number) => void;
  setZoomLevel?: (level: number) => void;
  setVisualZoomLevelLimits?: (minimumLevel: number, maximumLevel: number) => Promise<void> | void;
  once?: (event: string, listener: (...args: unknown[]) => void) => void;
  on?: (event: string, listener: (e: { preventDefault: () => void }, url: string) => void) => void;
  setWindowOpenHandler?: (handler: (details: { url: string }) => { action: 'deny' }) => void;
}

export interface PrintBrowserWindowLike {
  loadURL: (url: string) => Promise<void>;
  once?: (event: string, listener: () => void) => void;
  show?: () => void;
  center?: () => void;
  isDestroyed?: () => boolean;
  destroy?: () => void;
  close?: () => void;
  webContents: PrintableWebContentsLike;
}

export interface PrintJobMetrics {
  textLength: number;
  imgCount: number;
  svgCount: number;
  scrollWidth: number;
  scrollHeight: number;
}

export interface PrintHtmlRequest {
  html: string;
  pageSize?: string;
  widthMm?: number;
  heightMm?: number;
  title?: string;
  silent?: boolean;
}

export interface ExportHtmlPdfRequest {
  html: string;
  pageSize?: string;
  widthMm?: number;
  heightMm?: number;
  title?: string;
}

export interface ElectronPrintServiceOptions {
  jobStore: PrintJobStore;
  preloadPath?: string;
  createWindow: (options: Record<string, unknown>) => PrintBrowserWindowLike;
  getParentWindow?: () => unknown | null;
  readyToShowTimeoutMs?: number;
  settleDelayMs?: number;
  logger?: {
    info?: (msg: string) => void;
    error: (msg: string) => void;
  };
}

/**
 * Isolated-world readiness script executed inside the dedicated print window.
 * Waits for local webfonts and all images to decode, flushes two animation frames,
 * and returns rendered metrics so blank documents fail loudly instead of printing blank sheets.
 */
export const PRINT_READINESS_SCRIPT = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  if (document.fonts) {
    try {
      const targetFaces = Array.from(document.fonts).filter((f) => {
        const fam = (f.family || '').toLowerCase();
        return (
          f.status !== 'loaded' &&
          (fam.includes('plus jakarta sans') || fam.includes('noto sans devanagari'))
        );
      });
      if (targetFaces.length > 0) {
        await Promise.race([
          Promise.allSettled(targetFaces.map((f) => f.load())),
          wait(3000),
        ]);
      }
      if (document.fonts.ready) {
        await Promise.race([document.fonts.ready, wait(3000)]);
      }
    } catch {}
  }
  const imgs = Array.from(document.querySelectorAll('img'));
  await Promise.all(imgs.map(async (img) => {
    try {
      if (!img.complete) {
        await Promise.race([
          new Promise((resolve) => {
            img.addEventListener('load', resolve, { once: true });
            img.addEventListener('error', resolve, { once: true });
          }),
          wait(3000),
        ]);
      }
      if (typeof img.decode === 'function') {
        await Promise.race([img.decode().catch(() => {}), wait(1500)]);
      }
    } catch {}
  }));
  const mount = document.getElementById('erp-isolated-print-mount') || document.body;
  if (mount) {
    void mount.offsetHeight;
  }
  await new Promise((r) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => requestAnimationFrame(r));
    } else {
      setTimeout(r, 32);
    }
  });
  const target = document.getElementById('erp-isolated-print-mount') || document.body;
  const textLength = ((target && target.innerText) || '').trim().length;
  const imgCount = target ? target.querySelectorAll('img').length : 0;
  const svgCount = target ? target.querySelectorAll('svg').length : 0;
  const scrollWidth = target ? Math.max(target.scrollWidth || 0, document.documentElement.scrollWidth || 0) : 0;
  const scrollHeight = target ? Math.max(target.scrollHeight || 0, document.documentElement.scrollHeight || 0) : 0;
  return { textLength, imgCount, svgCount, scrollWidth, scrollHeight };
})()`;

export function isPrintCancellationReason(reason?: string): boolean {
  if (!reason) return false;
  const normalized = reason.trim().toLowerCase();
  return (
    normalized === 'cancelled' ||
    normalized === 'canceled' ||
    normalized.includes('print job canceled') ||
    normalized.includes('print job cancelled') ||
    normalized.includes('user canceled') ||
    normalized.includes('user cancelled')
  );
}

/**
 * Formats Windows/Chromium printer errors into clear, actionable guidance.
 * Explicitly covers `0x80040004` (rejected paper size / margins / destination on
 * drivers like HP Laser 108, minimum paper size 76×127 mm) and `0x800705b4`
 * (`ERROR_TIMEOUT`).
 */
export function formatNativePrintError(
  rawReason: string | undefined,
  sizeLabel: string,
  meta?: { printerName?: string | null; modeLabel?: string }
): string {
  const reason = (rawReason || '').trim() || 'Unknown printer error';
  const lower = reason.toLowerCase();
  const contextParts: string[] = [];
  if (meta?.printerName) contextParts.push(`Printer: ${meta.printerName}`);
  if (meta?.modeLabel) contextParts.push(`Mode: ${meta.modeLabel}`);
  const contextSuffix = contextParts.length > 0 ? ` [${contextParts.join(', ')}]` : '';

  if (lower.includes('0x80040004')) {
    return `Unable to print (${sizeLabel})${contextSuffix}: Windows printer driver rejected the print configuration (${reason}). Printers such as HP Laser 108 require a minimum paper length of 127 mm and cannot accept 88×125 mm directly. Keep A4 selected in Windows Printer Properties (HariKripa ERP prints smaller bills horizontally centered at the top at 100% scale on A4), verify the printer is online, try restarting the Windows Print Spooler or reinstalling the full HP driver if this persists, or use Download PDF and print at Actual Size (100%).`;
  }

  if (lower.includes('0x800705b4') || lower.includes('timeout') || lower.includes('timed out')) {
    return `Unable to print (${sizeLabel})${contextSuffix}: Printer driver timed out (${reason}). Avoid creating custom paper sizes in Windows Printer Properties; select a standard paper size supported by your printer driver, check that the printer is powered on and responding, or use Download PDF and print from your PDF viewer.`;
  }

  if (lower.includes('spooler') || lower.includes('rpc server') || lower.includes('service unavailable')) {
    return `Unable to print (${sizeLabel})${contextSuffix}: Windows Print Spooler is unavailable (${reason}). Restart the Print Spooler service or reconnect the printer, or use Download PDF as a fallback.`;
  }

  if (lower.includes('offline') || lower.includes('paper jam') || lower.includes('no paper') || lower.includes('out of paper')) {
    return `Unable to print (${sizeLabel})${contextSuffix}: Printer needs attention (${reason}). Check that the printer is online, loaded with paper, and free of jams.`;
  }

  return `Unable to print (${sizeLabel})${contextSuffix}: ${reason}`;
}

interface PrinterContext {
  defaultPrinterName: string | null;
  a4LaserPrinterName: string | null;
  defaultIsThermalOrLabel: boolean;
}

async function resolvePrinterContext(
  wc: PrintableWebContentsLike | null | undefined
): Promise<PrinterContext> {
  const empty: PrinterContext = {
    defaultPrinterName: null,
    a4LaserPrinterName: null,
    defaultIsThermalOrLabel: false,
  };
  if (!wc || typeof wc.getPrintersAsync !== 'function') return empty;
  try {
    const printers = await wc.getPrintersAsync();
    if (!Array.isArray(printers) || printers.length === 0) return empty;
    const def = printers.find((p) => p?.isDefault) ?? printers[0];
    const defNameRaw = def?.displayName || def?.name || '';
    const defaultPrinterName =
      typeof defNameRaw === 'string' && defNameRaw.trim().length > 0 ? defNameRaw.trim() : null;
    const defaultIsThermalOrLabel = isThermalOrLabelPrinter(defaultPrinterName);
    const defaultIsA4Laser = isKnownA4LaserPrinter(defaultPrinterName);
    let a4LaserPrinterName: string | null = defaultIsA4Laser ? defaultPrinterName : null;

    if (!a4LaserPrinterName && !defaultIsThermalOrLabel) {
      for (const p of printers) {
        const candidate = (p?.displayName || p?.name || '').trim();
        if (isKnownA4LaserPrinter(candidate)) {
          a4LaserPrinterName = candidate;
          break;
        }
      }
    }

    return {
      defaultPrinterName,
      a4LaserPrinterName,
      defaultIsThermalOrLabel,
    };
  } catch {
    return empty;
  }
}

function resetPrintWindowZoom(wc: PrintableWebContentsLike): void {
  try {
    wc.setZoomFactor?.(1);
    wc.setZoomLevel?.(0);
    const maybePromise = wc.setVisualZoomLevelLimits?.(1, 1);
    if (maybePromise && typeof (maybePromise as Promise<void>).catch === 'function') {
      void (maybePromise as Promise<void>).catch(() => {});
    }
  } catch {
    // Ignore on minimal mocks or environments without zoom controls
  }
}

export function computePrintWindowBoundsPx(spec: ElectronPrintSizeOption): {
  width: number;
  height: number;
} {
  // 96 CSS px per inch / 25.4 mm per inch ≈ 3.7795275591 px/mm
  const pxWidth = Math.ceil(spec.widthMm * 3.7795275591);
  const pxHeight = Math.ceil(spec.heightMm * 3.7795275591);
  return {
    width: Math.max(420, Math.min(1200, pxWidth)),
    height: Math.max(560, Math.min(1600, pxHeight)),
  };
}

export class ElectronPrintService {
  private readonly opts: ElectronPrintServiceOptions;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(opts: ElectronPrintServiceOptions) {
    this.opts = opts;
  }

  private logError(message: string): void {
    (this.opts.logger?.error ?? console.error)(`[HariKripa Print] ${message}`);
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private async withPreparedPrintWindow<T>(
    rawHtml: string,
    sizeSpec: ElectronPrintSizeOption,
    title: string | undefined,
    action: (win: PrintBrowserWindowLike, metrics: PrintJobMetrics) => Promise<T>,
    options?: { showPreview?: boolean }
  ): Promise<T> {
    const sanitized = sanitizePrintHtmlDocument(rawHtml);
    if (!sanitized.ok) {
      this.logError(`Rejected invalid print HTML: ${sanitized.error}`);
      throw new Error(sanitized.error);
    }

    const showPreview = Boolean(options?.showPreview);
    const { token, url } = this.opts.jobStore.register(sanitized.html);
    let win: PrintBrowserWindowLike | null = null;

    try {
      const bounds = computePrintWindowBoundsPx(sizeSpec);
      const previewWidth = showPreview ? Math.min(1200, bounds.width + 24) : bounds.width;
      const previewHeight = showPreview ? Math.min(920, bounds.height + 24) : bounds.height;
      const parentWin = this.opts.getParentWindow?.() ?? null;
      const baseTitle = title ? String(title).slice(0, 96) : 'HariKripa ERP Print';
      const windowTitle = showPreview
        ? `${baseTitle} — Print Preview (${sizeSpec.label})`
        : baseTitle;

      win = this.opts.createWindow({
        title: windowTitle,
        width: previewWidth,
        height: previewHeight,
        show: false,
        paintWhenInitiallyHidden: true,
        autoHideMenuBar: true,
        backgroundColor: '#ffffff',
        useContentSize: true,
        ...(showPreview ? { minimizable: false, maximizable: false } : {}),
        ...(parentWin ? { parent: parentWin } : {}),
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          webSecurity: true,
          webviewTag: false,
          allowRunningInsecureContent: false,
          spellcheck: false,
          backgroundThrottling: false,
          zoomFactor: 1,
        },
      });

      // Clear any zoom inherited from the shared app://harikripa origin before loading.
      resetPrintWindowZoom(win.webContents);

      // Prevent navigation or popups from inside the static print window.
      win.webContents.on?.('will-navigate', (event, targetUrl) => {
        if (!isAllowedInternalNavigationUrl(targetUrl)) {
          event.preventDefault();
        }
      });
      win.webContents.setWindowOpenHandler?.(() => ({ action: 'deny' }));

      const readyToShowTimeoutMs = this.opts.readyToShowTimeoutMs ?? 1500;
      const readyToShowPromise = new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(finish, readyToShowTimeoutMs);
        if (typeof win?.once === 'function') {
          win.once('ready-to-show', finish);
        } else {
          finish();
        }
      });

      await win.loadURL(url);
      await readyToShowPromise;
      // Re-enforce 100% zoom after navigation finishes so printed scale is strictly 1:1.
      resetPrintWindowZoom(win.webContents);

      let metrics: PrintJobMetrics = {
        textLength: 1,
        imgCount: 0,
        svgCount: 0,
        scrollWidth: bounds.width,
        scrollHeight: bounds.height,
      };

      if (typeof win.webContents.executeJavaScript === 'function') {
        const result = (await win.webContents.executeJavaScript(
          PRINT_READINESS_SCRIPT,
          false
        )) as Partial<PrintJobMetrics> | null;
        if (result && typeof result === 'object') {
          metrics = {
            textLength: Number(result.textLength) || 0,
            imgCount: Number(result.imgCount) || 0,
            svgCount: Number(result.svgCount) || 0,
            scrollWidth: Number(result.scrollWidth) || 0,
            scrollHeight: Number(result.scrollHeight) || 0,
          };
        }
      }

      if (
        metrics.scrollHeight <= 0 ||
        (metrics.textLength === 0 && metrics.imgCount === 0 && metrics.svgCount === 0)
      ) {
        const msg = `Print document rendered empty (height=${metrics.scrollHeight}, text=${metrics.textLength}, imgs=${metrics.imgCount}, svgs=${metrics.svgCount}).`;
        this.logError(msg);
        throw new Error(msg);
      }

      const settleDelayMs = this.opts.settleDelayMs ?? 150;
      if (settleDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, settleDelayMs));
      }

      if (showPreview && !win.isDestroyed?.()) {
        // Electron lacks Chromium's built-in Print Preview overlay UI; showing the
        // fully rendered 1:1 print document window alongside the Windows print dialog
        // gives users immediate visual confirmation before committing to paper.
        win.center?.();
        win.show?.();
      }

      return await action(win, metrics);
    } finally {
      if (win) {
        try {
          if (!win.isDestroyed?.()) {
            if (typeof win.destroy === 'function') {
              win.destroy();
            } else {
              win.close?.();
            }
          }
        } catch (err) {
          this.logError(`Failed to destroy print window: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      this.opts.jobStore.remove(token);
    }
  }

  private logInfo(message: string): void {
    this.opts.logger?.info?.(`[HariKripa Print] ${message}`);
  }

  private async getParentPrinterContext(): Promise<PrinterContext> {
    const parent = this.opts.getParentWindow?.() as { webContents?: PrintableWebContentsLike } | null | undefined;
    return resolvePrinterContext(parent?.webContents);
  }

  private runSingleNativePrint(
    win: PrintBrowserWindowLike,
    sizeSpec: ElectronPrintSizeOption,
    opts: {
      silent?: boolean;
      useA4Carrier?: boolean;
      marginType?: 'default' | 'none' | 'printableArea';
      omitScaleFactor?: boolean;
      omitPageSize?: boolean;
    }
  ): Promise<{ ok: true } | { cancelled: true } | { ok: false; failureReason?: string }> {
    return new Promise((resolve) => {
      win.webContents.print(
        buildNativePrintOptions(sizeSpec, opts),
        (success, failureReason) => {
          if (success) {
            resolve({ ok: true });
            return;
          }
          if (isPrintCancellationReason(failureReason)) {
            resolve({ cancelled: true });
            return;
          }
          resolve({ ok: false, failureReason });
        }
      );
    });
  }

  public printHtml(req: PrintHtmlRequest): Promise<boolean> {
    const sizeSpec = resolvePrintPageSize(req.pageSize, {
      widthMm: req.widthMm,
      heightMm: req.heightMm,
    });
    const a4CarrierSpec = resolvePrintPageSize('a4');
    const showPreview = !req.silent;
    const isStandardSize = isDriverSafeStandardPaperSize(sizeSpec);
    const needsCarrierOnLaser = requiresA4CarrierForLaserPrinter(sizeSpec);
    const billKind: DesktopPrintBillKind = detectBillKindFromPrintHtml(req.html);
    const isA6SmallBill105 = isA6SmallBill105Spec(sizeSpec);
    const resolveNativeLaserMarginType = (
      laserDetected: boolean
    ): 'default' | 'none' | 'printableArea' => {
      if (!laserDetected) return sizeSpec.margins.marginType;
      // A6-named Small Bill (105 × 148.5 mm): buildSafeLaserNativeHtml supplies the exact
      // target margins (5mm top, 5.5mm sides, 4mm bottom -> 94mm centered width so both
      // vertical border lines stay inside HP Laser 108 printable edges). Use 'none'
      // so driver printableArea never stacks on top across Cash Sale, Credit Sale, or Sale Proceed.
      if (isA6SmallBill105) {
        return 'none';
      }
      // Cash Sale & Credit Sale: anchor strictly inside hardware printable area so HP Laser 108
      // never clips the left outer border / No. column while remaining horizontally centered.
      if (billKind === 'cash-sale' || billKind === 'credit-sale') {
        return 'printableArea';
      }
      // Sale Proceed: buildSafeLaserNativeHtml already supplies the single 5 mm @page margin,
      // so avoid stacking the driver's hardware printableArea offset on top of it.
      if (billKind === 'sale-proceed') {
        return 'none';
      }
      return sizeSpec.margins.marginType;
    };

    return this.enqueue(async () => {
      const parentCtx = await this.getParentPrinterContext();
      let hasA4LaserPrinter =
        !parentCtx.defaultIsThermalOrLabel && Boolean(parentCtx.a4LaserPrinterName);
      let detectedPrinterName: string | null =
        parentCtx.a4LaserPrinterName || parentCtx.defaultPrinterName;
      // A6-named Small Bill (105 × 148.5 mm) prints natively at 100% scale with exact
      // 100 mm centered width and 5 mm top clearance. Only the shorter 88 × 125 mm size
      // (< 127 mm hardware minimum) proactively uses the A4 top-center carrier.
      let shouldUseA4Carrier = needsCarrierOnLaser && hasA4LaserPrinter;

      if (shouldUseA4Carrier) {
        this.logInfo(
          `Detected A4 laser printer (${parentCtx.a4LaserPrinterName}); printing ${sizeSpec.label} (${sizeSpec.widthMm}×${sizeSpec.heightMm}mm) at 100% scale top-center on A4 carrier (${A4_CARRIER_SAFE_MARGIN_MM}mm safe margin).`
        );
      }

      const buildPreviewTitle = (carrier: boolean): string | undefined => {
        if (!showPreview) return req.title;
        const base = req.title ? String(req.title).slice(0, 80) : 'HariKripa ERP Print';
        return carrier
          ? `${base} — Print Preview (${sizeSpec.label} on A4 Top-Center, 100%)`
          : `${base} — Print Preview (${sizeSpec.label})`;
      };

      const executePrintAttempt = async (opts: {
        useA4Carrier: boolean;
        marginType?: 'default' | 'none' | 'printableArea';
        omitScaleFactor?: boolean;
        omitPageSize?: boolean;
        applyLaserSafeMargins?: boolean;
        allowCarrierSwitchBeforeShow: boolean;
      }): Promise<
        | { status: 'printed' }
        | { status: 'cancelled' }
        | { status: 'switch-a4-carrier'; printerName: string }
        | { status: 'switch-laser-safe'; printerName: string }
        | { status: 'failed'; failureReason?: string }
      > => {
        const htmlForAttempt = opts.useA4Carrier
          ? buildA4CarrierHtml(req.html, sizeSpec)
          : opts.applyLaserSafeMargins
          ? buildSafeLaserNativeHtml(req.html, sizeSpec, A4_CARRIER_SAFE_MARGIN_MM)
          : req.html;
        // Size the print BrowserWindow to true A4 geometry when using the A4 Top-Left Carrier
        // so preview and Chromium print layout never clamp to sub-A5 viewport height.
        const windowSizeSpec = opts.useA4Carrier ? a4CarrierSpec : sizeSpec;

        return this.withPreparedPrintWindow(
          htmlForAttempt,
          windowSizeSpec,
          buildPreviewTitle(opts.useA4Carrier),
          async (win) => {
            if (opts.allowCarrierSwitchBeforeShow && !opts.useA4Carrier) {
              const ctx = await resolvePrinterContext(win.webContents);
              if (ctx.a4LaserPrinterName || ctx.defaultPrinterName) {
                detectedPrinterName = ctx.a4LaserPrinterName || ctx.defaultPrinterName;
              }
              if (!ctx.defaultIsThermalOrLabel && ctx.a4LaserPrinterName) {
                hasA4LaserPrinter = true;
                if (needsCarrierOnLaser) {
                  return { status: 'switch-a4-carrier' as const, printerName: ctx.a4LaserPrinterName };
                }
                if (!opts.applyLaserSafeMargins) {
                  return { status: 'switch-laser-safe' as const, printerName: ctx.a4LaserPrinterName };
                }
              }
            }

            if (showPreview && !win.isDestroyed?.()) {
              win.center?.();
              win.show?.();
            }

            const result = await this.runSingleNativePrint(win, sizeSpec, {
              silent: req.silent,
              useA4Carrier: opts.useA4Carrier,
              marginType: opts.marginType,
              omitScaleFactor: opts.omitScaleFactor,
              omitPageSize: opts.omitPageSize,
            });
            if ('cancelled' in result) return { status: 'cancelled' as const };
            if (result.ok) return { status: 'printed' as const };
            return { status: 'failed' as const, failureReason: result.failureReason };
          },
          { showPreview: false }
        );
      };

      // Attempt 1:
      // - 88×125 mm (< 127 mm hardware limit) on A4 laser -> A4 carrier with safe 5 mm margin.
      // - A6-named Small Bill (105×148.5 mm) -> native 105×148.5 mm, 100% font size, 100 mm centered width, 5 mm top margin.
      // - All other supported formats -> native printing, untouched.
      let attempt = await executePrintAttempt({
        useA4Carrier: shouldUseA4Carrier,
        marginType: shouldUseA4Carrier
          ? 'printableArea'
          : resolveNativeLaserMarginType(hasA4LaserPrinter),
        applyLaserSafeMargins: !shouldUseA4Carrier && hasA4LaserPrinter,
        allowCarrierSwitchBeforeShow: !shouldUseA4Carrier && !hasA4LaserPrinter,
      });

      // Seamless pre-preview switch when printer name is detected on the print window's webContents.
      if (attempt.status === 'switch-a4-carrier') {
        this.logInfo(
          `Detected A4 laser printer (${attempt.printerName}); switching ${billKind} ${sizeSpec.label} (${sizeSpec.widthMm}×${sizeSpec.heightMm}mm) to A4 Top-Center carrier at 100% scale (${A4_CARRIER_SAFE_MARGIN_MM}mm safe margin).`
        );
        detectedPrinterName = attempt.printerName;
        shouldUseA4Carrier = true;
        attempt = await executePrintAttempt({
          useA4Carrier: true,
          marginType: 'printableArea',
          allowCarrierSwitchBeforeShow: false,
        });
      } else if (attempt.status === 'switch-laser-safe') {
        this.logInfo(
          `Detected A4 laser printer (${attempt.printerName}); applying independent ${billKind} alignment with >=${A4_CARRIER_SAFE_MARGIN_MM}mm safe margins for native ${sizeSpec.label} printing.`
        );
        detectedPrinterName = attempt.printerName;
        hasA4LaserPrinter = true;
        attempt = await executePrintAttempt({
          useA4Carrier: false,
          marginType: resolveNativeLaserMarginType(true),
          applyLaserSafeMargins: true,
          allowCarrierSwitchBeforeShow: false,
        });
      }

      if (attempt.status === 'printed') return true;
      if (attempt.status === 'cancelled') return false;
      let failureReason = attempt.status === 'failed' ? attempt.failureReason : 'Printer switch aborted unexpectedly';
      let lastModeLabel = shouldUseA4Carrier ? 'A4 Top-Center Carrier (printableArea)' : 'Native';

      // Safe finite fallback chain on unsupported paper / DEVMODE / PrintTicket errors (incl. 0x80040004 & 0x800705b4):
      if (isUnsupportedPaperOrPrintError(failureReason)) {
        if (!isStandardSize) {
          // Step 2a: If we haven't tried A4 Top-Center Carrier yet, retry on A4 carrier with printableArea.
          if (!shouldUseA4Carrier) {
            this.logError(
              `Driver rejected ${sizeSpec.label} (${failureReason || 'unknown error'}); retrying at 100% scale top-center on A4 carrier.`
            );
            shouldUseA4Carrier = true;
            lastModeLabel = 'A4 Top-Center Carrier (printableArea)';
            const carrierRetry = await executePrintAttempt({
              useA4Carrier: true,
              marginType: 'printableArea',
              allowCarrierSwitchBeforeShow: false,
            });
            if (carrierRetry.status === 'printed') return true;
            if (carrierRetry.status === 'cancelled') return false;
            failureReason = carrierRetry.status === 'failed' ? carrierRetry.failureReason : failureReason;
          }

          // Step 2b: If A4 Top-Center Carrier still hit a Windows PrintTicket/DEVMODE error (e.g. 0x80040004),
          // retry ONCE with driver-safe minimal PrintTicket options while keeping A4 Top-Center 100% CSS intact.
          if (isUnsupportedPaperOrPrintError(failureReason)) {
            this.logError(
              `Driver rejected ${sizeSpec.label} on A4 carrier (${failureReason || 'unknown error'}); retrying with driver-default PrintTicket options.`
            );
            lastModeLabel = 'A4 Top-Center Carrier (driver-default PrintTicket)';
            const minimalRetry = await executePrintAttempt({
              useA4Carrier: true,
              marginType: 'default',
              omitScaleFactor: true,
              omitPageSize: true,
              allowCarrierSwitchBeforeShow: false,
            });
            if (minimalRetry.status === 'printed') return true;
            if (minimalRetry.status === 'cancelled') return false;
            failureReason = minimalRetry.status === 'failed' ? minimalRetry.failureReason : failureReason;
          }

          const formatted = formatNativePrintError(failureReason, `${sizeSpec.label} on A4`, {
            printerName: detectedPrinterName,
            modeLabel: lastModeLabel,
          });
          this.logError(formatted);
          throw new Error(formatted);
        }

        // Standard A4 / A5 formats: retry printableArea first, then driver-default PrintTicket if still rejected.
        this.logError(
          `Driver rejected ${sizeSpec.label} with marginType 'none' (${failureReason || 'unknown error'}); retrying with printableArea.`
        );
        lastModeLabel = 'Standard (printableArea)';
        const printableRetry = await executePrintAttempt({
          useA4Carrier: false,
          marginType: 'printableArea',
          applyLaserSafeMargins: hasA4LaserPrinter,
          allowCarrierSwitchBeforeShow: false,
        });
        if (printableRetry.status === 'printed') return true;
        if (printableRetry.status === 'cancelled') return false;
        failureReason = printableRetry.status === 'failed' ? printableRetry.failureReason : failureReason;

        if (isUnsupportedPaperOrPrintError(failureReason)) {
          this.logError(
            `Driver rejected ${sizeSpec.label} with printableArea (${failureReason || 'unknown error'}); retrying with driver-default PrintTicket options.`
          );
          lastModeLabel = 'Standard (driver-default PrintTicket)';
          const minimalRetry = await executePrintAttempt({
            useA4Carrier: false,
            marginType: 'default',
            omitScaleFactor: true,
            omitPageSize: true,
            applyLaserSafeMargins: hasA4LaserPrinter,
            allowCarrierSwitchBeforeShow: false,
          });
          if (minimalRetry.status === 'printed') return true;
          if (minimalRetry.status === 'cancelled') return false;
          failureReason = minimalRetry.status === 'failed' ? minimalRetry.failureReason : failureReason;
        }

        const formatted = formatNativePrintError(failureReason, sizeSpec.label, {
          printerName: detectedPrinterName,
          modeLabel: lastModeLabel,
        });
        this.logError(formatted);
        throw new Error(formatted);
      }

      const formatted = formatNativePrintError(failureReason, sizeSpec.label, {
        printerName: detectedPrinterName,
        modeLabel: lastModeLabel,
      });
      this.logError(formatted);
      throw new Error(formatted);
    });
  }

  public exportHtmlPdf(req: ExportHtmlPdfRequest): Promise<Uint8Array> {
    const sizeSpec = resolvePrintPageSize(req.pageSize, {
      widthMm: req.widthMm,
      heightMm: req.heightMm,
    });
    return this.enqueue(() =>
      this.withPreparedPrintWindow(
        req.html,
        sizeSpec,
        req.title,
        async (win) => {
          // Use valid Electron 22+ printToPDF options: preferCSSPageSize honors @page dimensions
          // and numeric zero margins prevent double-margin clipping or blank overflow pages.
          const pdfBuffer = await win.webContents.printToPDF({
            printBackground: true,
            preferCSSPageSize: true,
            margins: sizeSpec.pdfMargins,
          });
          const bytes = new Uint8Array(pdfBuffer);
          if (!isValidPdfBuffer(bytes)) {
            const msg = `Generated PDF for ${sizeSpec.label} is empty or invalid (${bytes.byteLength} bytes).`;
            this.logError(msg);
            throw new Error(msg);
          }
          return bytes;
        },
        { showPreview: false }
      )
    );
  }
}
