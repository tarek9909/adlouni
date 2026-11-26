import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { DeleteObjectsCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { config } from '../config.ts';

/** Photo storage: local disk in development, any S3-compatible bucket in production (TRD section 15). */
export interface Storage {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  remove(keys: string[]): Promise<void>;
  url(key: string): string;
}

class LocalStorage implements Storage {
  private root = resolve(config.MEDIA_DIR);
  private safe(key: string) {
    const p = resolve(this.root, key);
    if (!p.startsWith(this.root + sep)) throw new Error('bad storage key');
    return p;
  }
  async put(key: string, body: Buffer): Promise<void> {
    const p = this.safe(key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, body);
  }
  async remove(keys: string[]): Promise<void> {
    await Promise.all(keys.map((k) => rm(this.safe(k), { force: true })));
  }
  url(key: string): string {
    return `${config.MEDIA_PUBLIC_URL.replace(/\/$/, '')}/${key}`;
  }
}

class S3Storage implements Storage {
  private client = new S3Client({
    region: config.S3_REGION,
    ...(config.S3_ENDPOINT ? { endpoint: config.S3_ENDPOINT } : {}),
    forcePathStyle: config.S3_FORCE_PATH_STYLE,
    credentials: { accessKeyId: config.S3_ACCESS_KEY_ID!, secretAccessKey: config.S3_SECRET_ACCESS_KEY! },
  });
  private bucket = config.S3_BUCKET!;
  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType, CacheControl: 'public, max-age=31536000, immutable' }),
    );
  }
  async remove(keys: string[]): Promise<void> {
    if (!keys.length) return;
    await this.client.send(new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects: keys.map((Key) => ({ Key })) } }));
  }
  url(key: string): string {
    return `${config.MEDIA_PUBLIC_URL.replace(/\/$/, '')}/${key}`;
  }
}

export const storage: Storage = config.MEDIA_DRIVER === 's3' ? new S3Storage() : new LocalStorage();
export { S3Storage, LocalStorage };
