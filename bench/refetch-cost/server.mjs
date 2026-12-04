// Serves the page from one origin and the images from another, counts image requests per run,
// and appends each run's result posted by the page.
// Usage: node server.mjs [page port=8765] [image port=8766] [results file=./results.jsonl]
import { createServer } from 'node:http';
import { appendFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const imageDir = path.join(root, '../decode-repro/img');
const [pagePort = '8765', imagePort = '8766', resultsFile = path.join(root, 'results.jsonl')] =
  process.argv.slice(2);

/** Image requests that reached the server, by the page's run token. */
const requestsByRun = new Map();

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'POST' && url.pathname === '/result') {
    let body = '';
    for await (const chunk of req) body += chunk;
    await appendFile(resultsFile, body.trim() + '\n');
    res.writeHead(204).end();
    return;
  }
  if (url.pathname === '/requests') {
    const count = requestsByRun.get(url.searchParams.get('run')) ?? 0;
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ count }));
    return;
  }
  if (url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    const page = await readFile(path.join(root, 'index.html'), 'utf8');
    res.end(page.replace('data-image-port=""', `data-image-port="${images.address().port}"`));
    return;
  }
  res.writeHead(404).end();
}).listen(Number(pagePort), '127.0.0.1', () => console.log(`page http://127.0.0.1:${pagePort}/`));

// A different port makes the images cross-origin to the page.
const images = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const name = path.basename(url.pathname);
  if (!/^p-\d{2}\.jpg$/.test(name)) return res.writeHead(404).end();
  const run = url.searchParams.get('run');
  requestsByRun.set(run, (requestsByRun.get(run) ?? 0) + 1);
  const headers = {
    'Content-Type': 'image/jpeg',
    // Sent on every response, as the image CDNs checked on 2026-12-04 and Tauri's asset protocol do.
    'Access-Control-Allow-Origin': '*',
    'Timing-Allow-Origin': '*',
  };
  // `max-age` stands for an image CDN. Without it the response carries no caching headers,
  // like Tauri's asset protocol.
  if (url.searchParams.get('cache') === 'max-age') {
    headers['Cache-Control'] = 'public, max-age=31536000';
  }
  try {
    const data = await readFile(path.join(imageDir, name));
    res.writeHead(200, headers);
    res.end(data);
  } catch {
    res.writeHead(404).end();
  }
}).listen(Number(imagePort), '127.0.0.1', () =>
  console.log(`images http://127.0.0.1:${imagePort}/`),
);
