import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { crc32, deflateSync } from 'node:zlib';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    /** Origin of a server that is cross-origin to the test page. */
    imageOrigin: string;
  }
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, checksum]);
}

/** An opaque RGB PNG filled with one color. */
function solidPng(width: number, height: number, rgb: [number, number, number]): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x += 1) row.set(rgb, 1 + x * 3);
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Serves a 400x300 PNG from another origin than the test page: `/plain.png`
 * without CORS headers, so drawing it taints a canvas, and `/cors.png` with
 * `Access-Control-Allow-Origin: *`, which an `<img crossorigin>` may read.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const png = solidPng(400, 300, [200, 60, 40]);
  const server = createServer((request, response) => {
    const headers: Record<string, string> = {
      'Content-Type': 'image/png',
      'Cache-Control': 'no-store',
    };
    if (request.url?.startsWith('/cors.png')) headers['Access-Control-Allow-Origin'] = '*';
    response.writeHead(200, headers);
    response.end(png);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  project.provide('imageOrigin', `http://127.0.0.1:${port}`);
  return () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
      // close() waits for every request still in flight, and Vitest awaits this
      // teardown with no time limit, so one connection left open by the browser
      // would keep `vitest run` from exiting.
      server.closeAllConnections();
    });
}
