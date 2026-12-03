import { notifyUserWarning } from './user-warnings';
import { requestDeadline } from './request-deadline';

/**
 * Opens a document Bulamu printed (a medical form, results, a discharge
 * summary...) for reading and printing. Documents are fetched with the
 * person's token - they are never public links - so a tab is opened inside the
 * click (where browsers allow it), and the document shown in it once fetched.
 *
 * The tab holds its own copy of the document for as long as it is open. It used
 * to show a copy borrowed from the page that opened it, which was let go after a
 * minute: the document stayed on screen, but printing or saving it afterwards
 * found it gone ("the discharge form won't print"). The tab is named after the
 * document, and has Print and Download buttons; Download saves it under its
 * own name ("Discharge summary - Ogwal Francis - 2026-11-23.pdf").
 */

const VIEWABLE = /^(application\/pdf|image\/(png|jpe?g|gif|webp))/i;

/** The file name the server gave a document (Content-Disposition), if any. */
export function fileNameFrom(disposition: string | null): string | null {
  if (!disposition) return null;
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  if (encoded) {
    try {
      return decodeURIComponent(encoded[1].trim());
    } catch {
      // Fall through to the plain name.
    }
  }
  const plain = /filename="([^"]+)"/i.exec(disposition) ?? /filename=([^;]+)/i.exec(disposition);
  return plain ? plain[1].trim() : null;
}

/** What the tab is titled: the file name without its extension. */
export const titleFrom = (fileName: string) => fileName.replace(/\.[a-z0-9]{2,5}$/i, '');

async function failure(res: Response, fallback: string): Promise<Error> {
  const body = await res.json().catch(() => null);
  return new Error(body?.error || fallback);
}

/** Saves a file under its name, from a copy kept for a minute (an app window can otherwise cancel it). */
function saveFile(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The page the tab shows: the document's name, Print and Download, and the document beneath. */
function showInTab(tab: Window, blob: Blob, fileName: string, isPdf: boolean) {
  const title = titleFrom(fileName);
  const doc = tab.document;
  doc.open();
  doc.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title>
<style>
  html, body { margin: 0; height: 100%; background: #e2e8f0; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
  body { display: flex; flex-direction: column; }
  header { display: flex; flex-wrap: wrap; flex-shrink: 0; align-items: center; gap: 8px; padding: 8px 12px; background: #0f766e; color: #fff; }
  header h1 { flex: 1; min-width: 0; margin: 0; font-size: 15px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  header #print-status { flex: 1 0 100%; order: 4; margin: 0; font-size: 12px; }
  header #print-status:empty { display: none; }
  header button, header a { font: inherit; font-size: 14px; font-weight: 600; color: #0f766e; background: #fff; border: 0; border-radius: 6px; padding: 6px 14px; cursor: pointer; text-decoration: none; }
  main { flex: 1; min-height: 0; display: flex; justify-content: center; overflow: auto; }
  iframe { width: 100%; height: 100%; border: 0; background: #fff; }
  img { max-width: 100%; margin: 16px auto; box-shadow: 0 1px 6px rgba(0,0,0,.2); background: #fff; }
  @media print { html, body { height: auto; background: #fff; display: block; } header { display: none; } main { display: block; overflow: visible; height: 100%; } img { max-width: 100%; margin: 0; box-shadow: none; } }
</style></head><body><header><h1></h1><p id="print-status" role="status"></p><button type="button" id="print">Print</button><a id="download">Download</a></header><main></main></body></html>`);
  doc.close();
  // A copy of the document that belongs to this tab: it lasts as long as the tab is open.
  const own = new (tab as unknown as typeof globalThis).Blob([blob], { type: blob.type });
  const url = (tab as unknown as typeof globalThis).URL.createObjectURL(own);
  doc.querySelector('h1')!.textContent = title;
  const download = doc.getElementById('download') as HTMLAnchorElement;
  download.href = url;
  download.download = fileName;
  const main = doc.querySelector('main')!;
  if (isPdf) {
    const frame = doc.createElement('iframe');
    frame.title = title;
    const printButton = doc.getElementById('print') as HTMLButtonElement;
    const printStatus = doc.getElementById('print-status')!;
    printButton.disabled = true;
    const loadTimer = tab.setTimeout(() => {
      printButton.disabled = false;
      printButton.textContent = 'Try Print';
      printStatus.textContent = 'The preview is taking longer than usual. If it stays blank, use Download.';
    }, 12_000);
    printButton.textContent = 'Loading PDF…';
    frame.addEventListener('load', () => {
      tab.clearTimeout(loadTimer);
      printButton.disabled = false;
      printButton.textContent = 'Print';
      printStatus.textContent = '';
    }, { once: true });
    main.appendChild(frame);
    frame.src = url;
    printButton.addEventListener('click', () => {
      printStatus.textContent = 'If no print dialog opens, choose Download, then open the saved PDF in a PDF reader and print it.';
      try {
        if (!frame.contentWindow) throw new Error('PDF viewer unavailable');
        frame.contentWindow.focus();
        frame.contentWindow.print();
      } catch {
        // Printing the wrapper page can produce a blank sheet in browsers that
        // refuse to print their embedded PDF viewer. Keep the PDF download usable.
        printStatus.textContent = 'This browser could not open the print dialog. Choose Download, then open the saved PDF in a PDF reader and print it.';
      }
    });
  } else {
    const img = doc.createElement('img');
    img.alt = title;
    img.src = url;
    main.appendChild(img);
    doc.getElementById('print')!.addEventListener('click', () => tab.print());
  }
}

/**
 * Opens a document for reading and printing. `fallbackName` names it if the
 * server gave no name. A document no browser tab can show (a Word file), or a
 * PDF on a phone that cannot show PDFs, is saved under its name instead.
 */
export async function openDocument(url: string, token: string | null, fallbackName = 'document.pdf') {
  const tab = window.open('', '_blank');
  const deadline = requestDeadline(45_000);
  try {
    if (tab) {
      tab.document.title = 'Opening the document...';
      tab.document.body.style.cssText = 'font-family: system-ui, sans-serif; padding: 24px; color: #334155';
      tab.document.body.textContent = 'Opening the document...';
    }
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: deadline.signal });
    if (!res.ok) throw await failure(res, 'The document could not be opened. Please try again.');
    const blob = await res.blob();
    const fileName = fileNameFrom(res.headers.get('Content-Disposition')) ?? fallbackName;
    const isPdf = /pdf/i.test(blob.type) || /\.pdf$/i.test(fileName);
    const pdfShown = typeof navigator === 'undefined' || (navigator as Navigator & { pdfViewerEnabled?: boolean }).pdfViewerEnabled !== false;
    if (!tab || !VIEWABLE.test(blob.type || (isPdf ? 'application/pdf' : '')) || (isPdf && !pdfShown)) {
      tab?.close();
      saveFile(blob, fileName);
      notifyUserWarning(tab
        ? isPdf ? 'This browser cannot preview PDFs here, so the file was downloaded. Open Downloads and print it from there.' : 'This file cannot be previewed here, so it was downloaded. Open Downloads to view or print it.'
        : 'The print window was blocked or unavailable, so the file was downloaded. Open Downloads to print it; allow pop-ups from Bulamu to preview documents here.');
      return;
    }
    showInTab(tab, blob, fileName, isPdf);
  } catch (error) {
    tab?.close();
    const timedOut = deadline.signal.aborted || error instanceof DOMException && error.name === 'TimeoutError';
    const message = timedOut
      ? 'Opening the document timed out. Check your connection and try again; if this continues, the server may be slow.'
      : !navigator.onLine
        ? 'This device is offline, so the document could not be loaded. Reconnect and try again.'
        : error instanceof TypeError
          ? 'The document could not reach Bulamu. Check Wi-Fi/mobile data or VPN; the server may also be unavailable. Try again.'
          : error instanceof Error ? error.message : 'The document could not be opened. Try again.';
    notifyUserWarning(message);
    if (timedOut || !navigator.onLine || error instanceof TypeError) throw new Error(message);
    throw error;
  } finally { deadline.dispose(); }
}
