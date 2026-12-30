import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  collectHeadersForPath,
  parseHeadersFile,
  type HeaderRule,
} from '../../../scripts/lib/release-checks.ts';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

export interface StaticServerOptions {
  distClientDir: string;
}

function applyHeaders(
  res: ServerResponse,
  rules: readonly HeaderRule[],
  pathname: string,
  contentType: string,
): void {
  const matched = collectHeadersForPath(rules, pathname);
  for (const [name, values] of matched) {
    if (name === 'cache-control' && values.length > 1) {
      res.setHeader(name, values.join(', '));
    } else if (values.length === 1) {
      res.setHeader(name, values[0] ?? '');
    } else if (values.length > 1) {
      res.setHeader(name, values);
    }
  }
  if (!matched.has('content-type')) {
    res.setHeader('Content-Type', contentType);
  }
}

function resolveSafeFilePath(distRoot: string, pathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const rel = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const resolvedRoot = resolve(distRoot);
  const full = resolve(resolvedRoot, normalize(rel));
  if (full !== resolvedRoot && !full.startsWith(`${resolvedRoot}${sep}`)) {
    return null;
  }
  return full;
}

export function createStaticServer(options: StaticServerOptions): Server {
  const distRoot = resolve(options.distClientDir);
  const headersPath = join(distRoot, '_headers');
  const rules: HeaderRule[] = existsSync(headersPath)
    ? parseHeadersFile(readFileSync(headersPath, 'utf8'))
    : [];

  return createServer((req: IncomingMessage, res: ServerResponse) => {
    const rawUrl = req.url ?? '/';
    const url = new URL(rawUrl, 'http://127.0.0.1');
    const pathname = url.pathname;

    // Never shadow API routes with SPA fallback.
    if (pathname.startsWith('/api/')) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({ error: 'Not Found (unmocked API route)' }));
      return;
    }

    const candidate = resolveSafeFilePath(distRoot, pathname);
    if (
      candidate !== null &&
      !candidate.endsWith('_headers') &&
      !candidate.endsWith('.assetsignore') &&
      existsSync(candidate) &&
      statSync(candidate).isFile()
    ) {
      const ext = extname(candidate).toLowerCase();
      const mime = MIME_TYPES[ext] ?? 'application/octet-stream';
      res.statusCode = 200;
      applyHeaders(res, rules, pathname, mime);
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      res.end(readFileSync(candidate));
      return;
    }

    // Missing hashed assets must 404 rather than serving index.html (preserves preloadError tests).
    if (pathname.startsWith('/assets/')) {
      res.statusCode = 404;
      applyHeaders(res, rules, pathname, 'text/plain; charset=utf-8');
      res.end('Asset Not Found');
      return;
    }

    const indexPath = join(distRoot, 'index.html');
    if (!existsSync(indexPath)) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('dist/client/index.html missing — run npm run build first');
      return;
    }

    res.statusCode = 200;
    applyHeaders(res, rules, '/', 'text/html; charset=utf-8');
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(readFileSync(indexPath));
  });
}

const isEntrypoint =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isEntrypoint) {
  const port = Number(process.env.E2E_PORT ?? '4173');
  const distClientDir = resolve(process.cwd(), process.env.E2E_DIST_DIR ?? 'dist/client');
  const server = createStaticServer({ distClientDir });
  server.listen(port, '127.0.0.1', () => {
    console.log(
      JSON.stringify({
        status: 'listening',
        url: `http://127.0.0.1:${String(port)}`,
        distClientDir,
      }),
    );
  });

  const shutdown = () => {
    server.close(() => {
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
