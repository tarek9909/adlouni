/**
 * Photo processing (decode, resize to 4 sizes, encode) uses every core by default, so a few staff
 * uploading phone photos at once slowed every shopper's request on the same server (perf/GOAL.md).
 * Here at most IMAGE_JOBS photos are processed at a time, each with IMAGE_THREADS threads; the
 * rest wait their turn. Uploads take a little longer, everything else keeps its CPU.
 */
import sharp from 'sharp';
import { processImage, type StoredImage } from './images.ts';
import { perfStep } from './perf.ts';

const JOBS = Math.max(1, Number(process.env.IMAGE_JOBS ?? 2));
sharp.concurrency(Math.max(1, Number(process.env.IMAGE_THREADS ?? 2)));

let running = 0;
const waiting: Array<() => void> = [];

async function slot(): Promise<void> {
  if (running < JOBS) {
    running++;
    return;
  }
  await new Promise<void>((resolve) => waiting.push(resolve));
}
function release(): void {
  const next = waiting.shift();
  if (next) next();
  else running--;
}

/** processImage, one of IMAGE_JOBS at a time; the wait and the work are timed as separate steps. */
export async function processPhoto(input: Buffer, folder: string): Promise<StoredImage> {
  await perfStep('photo queue', slot);
  try {
    return await perfStep('photo processing', () => processImage(input, folder));
  } finally {
    release();
  }
}
