import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fileNameFrom, openDocument, titleFrom } from './open-document';
import { notifyUserWarning } from './user-warnings';

vi.mock('./user-warnings', () => ({ notifyUserWarning: vi.fn() }));

describe('naming a document opened for printing', () => {
  it("takes the server's name (any characters), and titles the tab without the extension", () => {
    const name = fileNameFrom(`inline; filename="Discharge summary - OGWAL FRANCIS O'Kello - 2026-11-23.pdf"; filename*=UTF-8''Discharge%20summary%20-%20OGWAL%20FRANCIS%20O%27Kello%20-%202026-11-23.pdf`);
    expect(name).toBe("Discharge summary - OGWAL FRANCIS O'Kello - 2026-11-23.pdf");
    expect(titleFrom(name!)).toBe("Discharge summary - OGWAL FRANCIS O'Kello - 2026-11-23");
    expect(fileNameFrom('attachment; filename="monthly-report-2026-11.pdf"')).toBe('monthly-report-2026-11.pdf');
    expect(fileNameFrom(`inline; filename="Achieng _.pdf"; filename*=UTF-8''Achieng%20%C3%89.pdf`)).toBe('Achieng É.pdf');
    expect(fileNameFrom(null)).toBeNull();
  });
});

describe('printing and download recovery', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, blob: async () => new Blob(['sample'], { type: 'application/pdf' }), headers: new Headers({ 'Content-Disposition': 'inline; filename="Sample CBC.pdf"' }) })));
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:download'), revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

  const printTab = () => {
    const tab = { document: document.implementation.createHTMLDocument(), Blob, URL: { createObjectURL: vi.fn(() => 'blob:owned-pdf') }, setTimeout: window.setTimeout.bind(window), clearTimeout: window.clearTimeout.bind(window), close: vi.fn(), print: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    return tab;
  };

  it('keeps the PDF owned by its tab and available after a minute, then prints the PDF frame', async () => {
    const tab = printTab();
    await openDocument('/lab/sample/results/pdf', 'sample-token', 'fallback.pdf');
    const frame = tab.document.querySelector('iframe')!;
    const printer = { focus: vi.fn(), print: vi.fn() };
    Object.defineProperty(frame, 'contentWindow', { value: printer, configurable: true });
    frame.dispatchEvent(new Event('load'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    expect(tab.document.getElementById('download')!.getAttribute('download')).toBe('Sample CBC.pdf');
    tab.document.getElementById('print')!.click();
    expect(printer.print).toHaveBeenCalledOnce();
    expect(tab.print).not.toHaveBeenCalled();
    expect(tab.document.getElementById('print-status')!.textContent).toContain('If no print dialog opens');
  });

  it('offers PDF download when the browser refuses to print, without printing a blank wrapper', async () => {
    const tab = printTab();
    await openDocument('/lab/sample/results/pdf', 'sample-token');
    const frame = tab.document.querySelector('iframe')!;
    Object.defineProperty(frame, 'contentWindow', { value: { focus: vi.fn(), print: () => { throw new Error('Blocked'); } }, configurable: true });
    frame.dispatchEvent(new Event('load'));
    tab.document.getElementById('print')!.click();
    expect(tab.document.getElementById('print-status')!.textContent).toContain('This browser could not open the print dialog');
    expect(tab.document.getElementById('print-status')!.textContent).toContain('Choose Download');
    expect(tab.print).not.toHaveBeenCalled();
    expect(tab.document.getElementById('download')!.getAttribute('href')).toBe('blob:owned-pdf');
  });

  it('shows recovery guidance if the preview does not finish loading', async () => {
    const tab = printTab();
    await openDocument('/lab/sample/results/pdf', 'sample-token');
    expect((tab.document.getElementById('print') as HTMLButtonElement).disabled).toBe(true);
    await vi.advanceTimersByTimeAsync(12_000);
    expect(tab.document.getElementById('print-status')!.textContent).toContain('use Download');
    expect((tab.document.getElementById('print') as HTMLButtonElement).disabled).toBe(false);
  });

  it('downloads a named PDF and explains a blocked popup', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    await openDocument('/lab/sample/results/pdf', 'sample-token');
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledOnce();
    expect(notifyUserWarning).toHaveBeenCalledWith(expect.stringContaining('print window was blocked'));
  });

  it('downloads and explains when the browser has no PDF viewer', async () => {
    const tab = printTab();
    vi.stubGlobal('navigator', { pdfViewerEnabled: false, onLine: true });
    await openDocument('/lab/sample/results/pdf', 'sample-token');
    expect(tab.close).toHaveBeenCalledOnce();
    expect(notifyUserWarning).toHaveBeenCalledWith(expect.stringContaining('cannot preview PDFs'));
  });
});
