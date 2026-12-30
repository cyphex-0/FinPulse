import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import {
  auditHeadersContent,
  auditWranglerAssetsRouting,
  auditWranglerObservability,
  auditWranglerPublicPlaceholder,
  isRecord,
  STATIC_ASSET_MAX_FILE_BYTES,
  STATIC_ASSET_MAX_FILES,
  stripJsoncCommentsAndTrailingCommas,
  WORKER_BUNDLE_LIMIT_BYTES,
  WORKER_FORBIDDEN_LIB_PATTERNS,
} from './lib/release-checks.ts';

function walkFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

function formatKiB(bytes: number): string {
  return `${(bytes / 1024).toFixed(2)} KiB`;
}

function formatMiB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(3)} MiB`;
}

const root = resolve(process.cwd());
const errors: string[] = [];

// 1. Tracked wrangler.jsonc checks (observability, routing, placeholder D1 UUID, zero secret vars)
const wranglerPath = join(root, 'wrangler.jsonc');
if (!existsSync(wranglerPath)) {
  errors.push('Missing wrangler.jsonc');
} else {
  const parsed: unknown = JSON.parse(
    stripJsoncCommentsAndTrailingCommas(readFileSync(wranglerPath, 'utf8')),
  );
  if (!isRecord(parsed)) {
    errors.push('wrangler.jsonc did not parse to a JSON object');
  } else {
    errors.push(...auditWranglerObservability(parsed));
    errors.push(...auditWranglerPublicPlaceholder(parsed));
    errors.push(...auditWranglerAssetsRouting(parsed));
  }
}

// 2. Headers checks (both source public/_headers and built dist/client/_headers)
for (const rel of ['public/_headers', 'dist/client/_headers']) {
  const full = join(root, rel);
  if (!existsSync(full)) {
    errors.push(`Missing ${rel}`);
  } else {
    errors.push(...auditHeadersContent(rel, readFileSync(full, 'utf8')));
  }
}

// 3. Worker bundle size & forbidden browser-lib leak check
const workerBundlePath = join(root, 'dist/finpulse/index.js');
let workerBytes = 0;
if (!existsSync(workerBundlePath)) {
  errors.push('Missing dist/finpulse/index.js (run npm run build first)');
} else {
  workerBytes = statSync(workerBundlePath).size;
  if (workerBytes >= WORKER_BUNDLE_LIMIT_BYTES) {
    errors.push(
      `Worker bundle ${formatMiB(workerBytes)} exceeds ${formatMiB(WORKER_BUNDLE_LIMIT_BYTES)} limit`,
    );
  }
  const workerSource = readFileSync(workerBundlePath, 'utf8').toLowerCase();
  for (const lib of WORKER_FORBIDDEN_LIB_PATTERNS) {
    if (workerSource.includes(lib)) {
      errors.push(`Worker bundle contains forbidden browser-only reference: "${lib}"`);
    }
  }
}

// 4. Static assets count, max file size, code split & SW precache audit
const clientDir = join(root, 'dist/client');
let assetCount = 0;
let totalAssetBytes = 0;
let largestAsset = { path: '', bytes: 0 };
let mainChunkPath = '';
let analyticsViewChunk = '';
let analyticsChartsChunk = '';
let swSkipWaitingCount = 0;
let mainHasChartJs = false;
let swHasAnalyticsView = false;
let swHasAnalyticsCharts = false;
let swHasThemeInit = false;

if (!existsSync(clientDir)) {
  errors.push('Missing dist/client/ (run npm run build first)');
} else {
  const files = walkFiles(clientDir).filter((file) => !file.endsWith('.assetsignore'));
  assetCount = files.length;
  if (assetCount >= STATIC_ASSET_MAX_FILES) {
    errors.push(
      `Static asset count ${String(assetCount)} exceeds ${String(STATIC_ASSET_MAX_FILES)} limit`,
    );
  }

  for (const file of files) {
    const size = statSync(file).size;
    totalAssetBytes += size;
    const rel = relative(clientDir, file).replace(/\\/g, '/');
    if (size > largestAsset.bytes) {
      largestAsset = { path: rel, bytes: size };
    }
    if (size >= STATIC_ASSET_MAX_FILE_BYTES) {
      errors.push(
        `Static asset ${rel} (${formatMiB(size)}) exceeds ${formatMiB(STATIC_ASSET_MAX_FILE_BYTES)} per-file limit`,
      );
    }
    if (/^assets\/index-.*\.js$/.test(rel)) {
      mainChunkPath = rel;
      const mainSrc = readFileSync(file, 'utf8');
      mainHasChartJs = /chart\.js|chartjs/i.test(mainSrc);
      if (mainHasChartJs) {
        errors.push(`Main chunk ${rel} unexpectedly bundles Chart.js`);
      }
      if (/tests\/e2e|mock-gsi|mock-api/i.test(mainSrc)) {
        errors.push(`Main chunk ${rel} contains E2E test/mock reference`);
      }
    }
    if (/^assets\/AnalyticsView-.*\.js$/.test(rel)) {
      analyticsViewChunk = rel;
    }
    if (/^assets\/AnalyticsChartsSection-.*\.js$/.test(rel)) {
      analyticsChartsChunk = rel;
    }
  }

  const swPath = join(clientDir, 'sw.js');
  if (!existsSync(swPath)) {
    errors.push('Missing dist/client/sw.js');
  } else {
    const swSrc = readFileSync(swPath, 'utf8');
    swSkipWaitingCount = (swSrc.match(/skipWaiting/g) ?? []).length;
    if (swSkipWaitingCount !== 1) {
      errors.push(
        `Expected exactly 1 skipWaiting reference in sw.js (inside SKIP_WAITING listener), found ${String(swSkipWaitingCount)}`,
      );
    }
    swHasAnalyticsView = analyticsViewChunk.length > 0 && swSrc.includes(analyticsViewChunk);
    swHasAnalyticsCharts = analyticsChartsChunk.length > 0 && swSrc.includes(analyticsChartsChunk);
    swHasThemeInit = swSrc.includes('theme-init.js');

    if (!swHasAnalyticsView) {
      errors.push(`sw.js precache manifest missing lazy chunk: ${analyticsViewChunk || '(none)'}`);
    }
    if (!swHasAnalyticsCharts) {
      errors.push(
        `sw.js precache manifest missing lazy Chart.js chunk: ${analyticsChartsChunk || '(none)'}`,
      );
    }
    if (!swHasThemeInit) {
      errors.push('sw.js precache manifest missing theme-init.js');
    }
    if (!swSrc.includes('manifest.webmanifest')) {
      errors.push('sw.js precache manifest missing manifest.webmanifest');
    }
    if (!swSrc.includes('index.html')) {
      errors.push('sw.js precache manifest missing index.html');
    }
  }
}

const report = {
  status: errors.length === 0 ? 'ok' : 'failed',
  workerBundle: {
    bytes: workerBytes,
    kib: formatKiB(workerBytes),
    mib: formatMiB(workerBytes),
    limitMiB: 64,
    headroomPercent: Number(((1 - workerBytes / WORKER_BUNDLE_LIMIT_BYTES) * 100).toFixed(2)),
  },
  staticAssets: {
    fileCount: assetCount,
    fileCountLimit: STATIC_ASSET_MAX_FILES,
    totalBytes: totalAssetBytes,
    totalKiB: formatKiB(totalAssetBytes),
    largestAsset: {
      path: largestAsset.path,
      bytes: largestAsset.bytes,
      mib: formatMiB(largestAsset.bytes),
      limitMiB: 25,
    },
  },
  codeSplitAndPwa: {
    mainChunkPath,
    mainHasChartJs,
    analyticsViewChunk,
    analyticsChartsChunk,
    swHasAnalyticsView,
    swHasAnalyticsCharts,
    swHasThemeInit,
    swSkipWaitingCount,
  },
  errors,
};

console.log(JSON.stringify(report, null, 2));

if (errors.length > 0) {
  process.exit(1);
}
