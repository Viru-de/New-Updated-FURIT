import {
  isAllowedInternalNavigationUrl,
  isValidPdfBuffer,
  resolvePrintPageSize,
  sanitizePrintHtmlDocument,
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

export interface PrintableWebContentsLike {
  print: (
    options: Record<string, unknown>,
    callback?: (success: boolean, failureReason?: string) => void
  ) => void;
  printToPDF: (options: Record<string, unknown>) => Promise<Uint8Array | Buffer>;
  executeJavaScript?: (code: string, userGesture?: boolean) => Promise<unknown>;
  once?: (event: string, listener: (...args: unknown[]) => void) => void;
  on?: (event: string, listener: (e: { preventDefault: () => void }, url: string) => void) => void;
  setWindowOpenHandler?: (handler: (details: { url: string }) => { action: 'deny' }) => void;
}

export interface PrintBrowserWindowLike {
  loadURL: (url: string) => Promise<void>;
  once?: (event: string, listener: () => void) => void;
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
    action: (win: PrintBrowserWindowLike, metrics: PrintJobMetrics) => Promise<T>
  ): Promise<T> {
    const sanitized = sanitizePrintHtmlDocument(rawHtml);
    if (!sanitized.ok) {
      this.logError(`Rejected invalid print HTML: ${sanitized.error}`);
      throw new Error(sanitized.error);
    }

    const { token, url } = this.opts.jobStore.register(sanitized.html);
    let win: PrintBrowserWindowLike | null = null;

    try {
      const bounds = computePrintWindowBoundsPx(sizeSpec);
      const parentWin = this.opts.getParentWindow?.() ?? null;

      win = this.opts.createWindow({
        title: title ? String(title).slice(0, 120) : 'HariKripa ERP Print',
        width: bounds.width,
        height: bounds.height,
        show: false,
        paintWhenInitiallyHidden: true,
        backgroundColor: '#ffffff',
        useContentSize: true,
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
        },
      });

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

  public printHtml(req: PrintHtmlRequest): Promise<boolean> {
    const sizeSpec = resolvePrintPageSize(req.pageSize, {
      widthMm: req.widthMm,
      heightMm: req.heightMm,
    });
    return this.enqueue(() =>
      this.withPreparedPrintWindow(req.html, sizeSpec, req.title, (win) => {
        return new Promise<boolean>((resolve, reject) => {
          win.webContents.print(
            {
              silent: Boolean(req.silent),
              printBackground: true,
              pageSize: sizeSpec.pageSize,
              margins: sizeSpec.margins,
            },
            (success, failureReason) => {
              if (success) {
                resolve(true);
                return;
              }
              if (isPrintCancellationReason(failureReason)) {
                resolve(false);
                return;
              }
              const reason = failureReason || 'Unknown printer error';
              this.logError(`Print failed (${sizeSpec.label}): ${reason}`);
              reject(new Error(`Unable to print (${sizeSpec.label}): ${reason}`));
            }
          );
        });
      })
    );
  }

  public exportHtmlPdf(req: ExportHtmlPdfRequest): Promise<Uint8Array> {
    const sizeSpec = resolvePrintPageSize(req.pageSize, {
      widthMm: req.widthMm,
      heightMm: req.heightMm,
    });
    return this.enqueue(() =>
      this.withPreparedPrintWindow(req.html, sizeSpec, req.title, async (win) => {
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
      })
    );
  }
}
