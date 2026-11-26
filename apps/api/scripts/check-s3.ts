/**
 * Checks the S3 photo driver against an S3-compatible server (S3Mock in docker-compose):
 * upload a processed photo, read it back over HTTP, delete it.
 *   MEDIA_DRIVER=s3 S3_ENDPOINT=http://127.0.0.1:9090 S3_BUCKET=adlouni-media S3_ACCESS_KEY_ID=x
 *   S3_SECRET_ACCESS_KEY=x S3_FORCE_PATH_STYLE=true MEDIA_PUBLIC_URL=http://127.0.0.1:9090/adlouni-media
 */
import sharp from 'sharp';
import { imageKeys, processImage } from '../src/lib/images.ts';
import { storage } from '../src/lib/storage.ts';

const png = await sharp({ create: { width: 1200, height: 1500, channels: 3, background: { r: 200, g: 180, b: 150 } } }).png().toBuffer();
const img = await processImage(png, 'check');
for (const key of imageKeys(img.baseKey)) {
  const res = await fetch(storage.url(key));
  const body = Buffer.from(await res.arrayBuffer());
  const meta = await sharp(body).metadata();
  console.log(`${res.status} ${res.headers.get('content-type')} ${meta.format} ${meta.width}x${meta.height} ${key}`);
  if (res.status !== 200 || meta.format !== 'webp') throw new Error('upload not readable');
}
await storage.remove(imageKeys(img.baseKey));
const gone = await fetch(storage.url(imageKeys(img.baseKey)[0]!));
console.log(`after delete: ${gone.status}`);
if (gone.status !== 404) throw new Error('delete did not remove the object');
console.log('S3 driver OK');
