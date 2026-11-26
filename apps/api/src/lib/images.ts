import sharp, { type Metadata } from 'sharp';
import { badRequest } from './errors.ts';
import { randomString } from './util.ts';
import { storage } from './storage.ts';

export const PHOTO_WIDTHS = [400, 800, 1600] as const;
const ALLOWED = new Set(['jpeg', 'png', 'webp', 'heif', 'avif', 'tiff']);

export interface StoredImage {
  baseKey: string;
  width: number;
  height: number;
  placeholder: string;
}

/**
 * Re-encodes an upload once into fixed WebP sizes (TRD section 15):
 * rotates by EXIF, drops all metadata (including location), refuses non-images,
 * never keeps or serves the original file.
 */
export async function processImage(input: Buffer, folder: string): Promise<StoredImage> {
  let meta: Metadata;
  try {
    meta = await sharp(input, { failOn: 'error' }).metadata();
  } catch {
    throw badRequest('This file is not an image we can read.');
  }
  if (!meta.format || !ALLOWED.has(meta.format)) throw badRequest('Use a JPEG, PNG, WebP or HEIC photo.');
  if ((meta.width ?? 0) < 200 || (meta.height ?? 0) < 200) throw badRequest('The photo is too small; use at least 200 px on each side.');

  const base = sharp(input, { failOn: 'error' }).rotate(); // apply EXIF orientation; output has no metadata
  const baseKey = `${folder}/${Date.now().toString(36)}-${randomString(10)}`;
  let width = 0;
  let height = 0;
  for (const w of PHOTO_WIDTHS) {
    const { data, info } = await base.clone().resize({ width: w, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer({ resolveWithObject: true });
    if (w === PHOTO_WIDTHS[PHOTO_WIDTHS.length - 1]) {
      width = info.width;
      height = info.height;
    }
    await storage.put(`${baseKey}-${w}.webp`, data, 'image/webp');
  }
  const tiny = await base.clone().resize({ width: 40 }).blur(2).webp({ quality: 40 }).toBuffer();
  return { baseKey, width, height, placeholder: `data:image/webp;base64,${tiny.toString('base64')}` };
}

export const imageKeys = (baseKey: string) => PHOTO_WIDTHS.map((w) => `${baseKey}-${w}.webp`);

export function imageUrls(baseKey: string) {
  return {
    small: storage.url(`${baseKey}-400.webp`),
    medium: storage.url(`${baseKey}-800.webp`),
    large: storage.url(`${baseKey}-1600.webp`),
  };
}
