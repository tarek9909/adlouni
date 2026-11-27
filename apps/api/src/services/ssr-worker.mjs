// A thread that draws store pages (see store-ssr.ts), so the 20-50 ms of React rendering never
// holds up the API's main thread and the other requests it is serving.
import { parentPort } from 'node:worker_threads';

let mod = null;
let loaded = '';

parentPort.on('message', async ({ id, entry, url, seeds }) => {
  try {
    // entry is the build's file URL plus ?v=<mtime>: a new build is loaded on its first page
    if (loaded !== entry) {
      mod = await import(entry);
      loaded = entry;
    }
    parentPort.postMessage({ id, html: await mod.render(url, seeds) });
  } catch (err) {
    parentPort.postMessage({ id, error: String(err?.stack ?? err) });
  }
});
