/**
 * Screenshot text recognition for Upload Image. Runs Tesseract.js in Web Workers, entirely in the
 * browser: images never leave the device. The engine (about 4.4 MB over the network on first use,
 * then cached by the browser) is loaded only when the user picks a screenshot; the library itself is
 * a separate chunk, so the rest of the site never downloads it.
 */
import type { PSM, Worker } from 'tesseract.js';

const OCR_PATH = `${import.meta.env.BASE_URL}ocr/`;
/** Large screenshots are scaled down to this width: plenty for names, much faster to read. */
const MAX_WIDTH = 1600;
/** White margin added around each screenshot: Tesseract can drop text that touches the image edge. */
const MARGIN = 32;
/** Up to two workers read screenshots in parallel. */
const MAX_WORKERS = 2;

let pool: Promise<Worker>[] = [];
let busy = 0;

async function createOcrWorker(): Promise<Worker> {
  const { createWorker, OEM } = await import('tesseract.js');
  return createWorker('eng', OEM.LSTM_ONLY, { workerPath: `${OCR_PATH}worker.min.js`, corePath: OCR_PATH, langPath: OCR_PATH, gzip: true });
}

/** Start loading the engine early (e.g. when Upload Image is opened) so the first read is quicker. */
export function warmUpOcr(): Promise<unknown> {
  if (pool.length === 0) pool.push(createOcrWorker());
  return pool[0]!;
}

async function acquire(): Promise<Worker> {
  if (pool.length === 0) pool.push(createOcrWorker());
  else if (busy >= pool.length && pool.length < MAX_WORKERS) pool.push(createOcrWorker());
  const w = pool[busy % pool.length]!;
  busy++;
  return w;
}

/**
 * Greyscale, invert dark-mode screenshots (dark text on light reads best), cap the width, and add a
 * white margin so a name on the first or last row isn't lost at the edge.
 */
async function prepare(file: Blob): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_WIDTH / bitmap.width);
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w + 2 * MARGIN;
  canvas.height = h + 2 * MARGIN;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, MARGIN, MARGIN, w, h);
  bitmap.close();
  const img = ctx.getImageData(MARGIN, MARGIN, w, h);
  const px = img.data;
  let sum = 0;
  for (let i = 0; i < px.length; i += 4) {
    const y = 0.299 * px[i]! + 0.587 * px[i + 1]! + 0.114 * px[i + 2]!;
    px[i] = px[i + 1] = px[i + 2] = y;
    sum += y;
  }
  if (sum / (px.length / 4) < 110) for (let i = 0; i < px.length; i += 4) px[i] = px[i + 1] = px[i + 2] = 255 - px[i]!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.putImageData(img, MARGIN, MARGIN);
  return canvas;
}

/**
 * Page segmentation modes the text is read with, one pass each. Tesseract's automatic layout analysis can drop a whole row it takes for a gap in the table (a bench row whose
 * OPP and stat cells are only "-" vanished from the owner's ESPN screenshot, McAvoy's, 2026-12-03, although his name is perfectly readable), and a different single setting
 * loses a different row, so no one setting is complete. A second, sparse-text pass (11: find text lines wherever they are, assuming no layout) finds what the first one
 * drops; the importer de-duplicates the players found by both. 3 = fully automatic (the first pass, as before), 11 = sparse text.
 */
const PASSES = ['3', '11'] as const;

/** One recognition at a time per worker: the page segmentation mode is a worker setting, so two screenshots sharing a worker must not interleave setting and reading. */
const queues = new WeakMap<Worker, Promise<unknown>>();
function exclusive<T>(worker: Worker, job: () => Promise<T>): Promise<T> {
  const run = (queues.get(worker) ?? Promise.resolve()).then(job, job);
  queues.set(worker, run.catch(() => undefined));
  return run;
}

/** Read the text in one screenshot: every pass over the same prepared image, joined (a player found by more than one pass is the same player). */
export async function readScreenshot(file: Blob): Promise<string> {
  const [canvas, worker] = await Promise.all([prepare(file), acquire()]);
  try {
    return await exclusive(worker, async () => {
      const texts: string[] = [];
      for (const mode of PASSES) {
        await worker.setParameters({ tessedit_pageseg_mode: mode as unknown as PSM });
        const { data } = await worker.recognize(canvas);
        texts.push(data.text);
      }
      return texts.join('\n');
    });
  } finally {
    busy--;
  }
}
