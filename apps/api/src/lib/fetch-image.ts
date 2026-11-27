/**
 * Downloads one image from a web address for the assistant's "add photos from a link" tool, so
 * photos can be added on a hosted store without access to its disk.
 *
 * The server fetches what someone names, so it is guarded against being pointed inward (SSRF):
 * - only http and https, standard ports only (80, 443);
 * - every address the host name resolves to must be public: no loopback, private, link-local,
 *   carrier-grade NAT, multicast or reserved ranges (IPv4 and IPv6, including IPv4-mapped);
 * - the check runs inside the connection's own DNS lookup, so the address that is checked is the
 *   one connected to (no DNS rebinding between check and use), and again on every redirect (3 at most);
 * - 15 MB at most, read as a stream and cut off beyond that; 20 seconds in all;
 * - the answer must say it is an image (the image pipeline then decodes it for real).
 */
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { AppError } from './errors.ts';

export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 3;

const refuse = (message: string) => new AppError(422, 'bad_photo_url', message);

/** true for an address on the public internet. */
export function isPublicAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number) as [number, number, number, number];
    if (a === 0 || a === 10 || a === 127) return false; // "this network", private, loopback
    if (a === 100 && b >= 64 && b <= 127) return false; // carrier-grade NAT
    if (a === 169 && b === 254) return false; // link-local (cloud metadata lives here)
    if (a === 172 && b >= 16 && b <= 31) return false; // private
    if (a === 192 && b === 168) return false; // private
    if (a === 192 && b === 0) return false; // IETF protocol assignments and TEST-NET-1 (192.0.0/24, 192.0.2/24)
    if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
    if (a === 198 && b === 51) return false; // TEST-NET-2
    if (a === 203 && b === 0) return false; // TEST-NET-3
    if (a >= 224) return false; // multicast, reserved, broadcast
    return true;
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
    if (mapped) return isPublicAddress(mapped[1]!);
    if (v === '::' || v === '::1') return false;
    if (/^f[cd]/.test(v)) return false; // unique local
    if (/^fe[89ab]/.test(v)) return false; // link-local
    if (/^ff/.test(v)) return false; // multicast
    if (/^2001:0?db8:/.test(v)) return false; // documentation
    if (/^(64:ff9b|100::|2002:)/.test(v)) return false; // translation and 6to4 can reach IPv4 private space
    return true;
  }
  return false;
}

/** DNS lookup for the connection that refuses any non-public answer. */
function guardedLookup(hostname: string, options: object, callback: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void) {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, '');
    const list = addresses as LookupAddress[];
    if (!list.length || list.some((a) => !isPublicAddress(a.address))) {
      const e = new Error('not_public') as NodeJS.ErrnoException;
      e.code = 'ENOTPUBLIC';
      return callback(e, '');
    }
    const all = (options as { all?: boolean }).all;
    if (all) callback(null, list);
    else callback(null, list[0]!.address, list[0]!.family);
  });
}

function checkUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw refuse(`Not a web address: ${raw.slice(0, 120)}`);
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw refuse('Only http and https photo addresses can be used.');
  if (u.username || u.password) throw refuse('Photo addresses with a user name or password are not used.');
  if (u.port && u.port !== '80' && u.port !== '443') throw refuse('Photo addresses on unusual ports are not used.');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && !isPublicAddress(host)) throw refuse('That address is not on the public internet.');
  if (/^localhost$|\.localhost$|\.local$|\.internal$/i.test(host)) throw refuse('That address is not on the public internet.');
  return u;
}

export interface FetchedImage {
  data: Buffer;
  contentType: string;
  fileName: string;
}

/** Downloads one image, following up to 3 redirects, each checked again. */
export async function fetchImage(raw: string): Promise<FetchedImage> {
  const deadline = Date.now() + TIMEOUT_MS;
  let url = checkUrl(raw);
  for (let hop = 0; ; hop++) {
    const r = await getOnce(url, deadline);
    if ('redirect' in r) {
      if (hop >= MAX_REDIRECTS) throw refuse('The photo address redirects too many times.');
      url = checkUrl(new URL(r.redirect, url).href);
      continue;
    }
    const base = decodeURIComponent(url.pathname.split('/').pop() || '') || 'photo';
    return { ...r, fileName: base.replace(/[^\w.-]+/g, '_').slice(0, 80) || 'photo' };
  }
}

function getOnce(url: URL, deadline: number): Promise<{ data: Buffer; contentType: string } | { redirect: string }> {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.get(url, { lookup: guardedLookup as never, headers: { 'User-Agent': 'AdlouniStore/1.0 (photo import)', Accept: 'image/*' }, timeout: Math.max(1, deadline - Date.now()) }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        return resolve({ redirect: res.headers.location });
      }
      if (status !== 200) {
        res.resume();
        return reject(refuse(`The photo address answered ${status}, not a photo.`));
      }
      const type = String(res.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
      if (!type.startsWith('image/')) {
        res.resume();
        return reject(refuse(`That address is not a photo (it is ${type || 'of no stated type'}). Use a direct link to the image file.`));
      }
      const declared = Number(res.headers['content-length'] ?? 0);
      if (declared > MAX_IMAGE_BYTES) {
        res.destroy();
        return reject(refuse('That photo is larger than 15 MB.'));
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => {
        size += c.length;
        if (size > MAX_IMAGE_BYTES) {
          res.destroy();
          reject(refuse('That photo is larger than 15 MB.'));
        } else chunks.push(c);
      });
      res.on('end', () => resolve({ data: Buffer.concat(chunks), contentType: type }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(refuse('The photo address took too long to answer.')));
    req.on('error', (e: NodeJS.ErrnoException) => {
      if (e instanceof AppError) return reject(e);
      if (e.code === 'ENOTPUBLIC') return reject(refuse('That address is not on the public internet.'));
      if (e.code === 'ENOTFOUND') return reject(refuse(`No such web address: ${url.hostname}.`));
      reject(refuse(`The photo could not be downloaded (${e.code ?? e.message}).`));
    });
  });
}
