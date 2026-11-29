import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  DocumentaryAsset,
} from '../engine/documentarySchema.ts';
import {
  probeMediaMeta,
  resolveSafeOutputFile,
  spawnTrackedFfmpeg,
} from './mediaHelpers.ts';

export const DOC_ASSETS_DIR = path.resolve('.studio-tmp', 'doc-assets');
const ALLOWED_IMAGE_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/svg+xml': '.svg',
};

const ALLOWED_VIDEO_MIME: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/x-m4v': '.m4v',
};

const ALLOWED_WIKIMEDIA_HOSTS = new Set([
  'commons.wikimedia.org',
  'upload.wikimedia.org',
  'en.wikipedia.org',
]);

function escapeXml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildArchivalPlateSvg(title: string, yearLabel: string, query: string): string {
  const safeTitle = escapeXml((title || 'Tư liệu lịch sử').slice(0, 64));
  const safeYear = escapeXml((yearLabel || 'ARCHIVE PLATE').slice(0, 32));
  const safeQuery = escapeXml((query || '').slice(0, 72));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800" width="1200" height="800">
  <defs>
    <radialGradient id="g" cx="50%" cy="45%" r="70%">
      <stop offset="0%" stop-color="#3A3124"/>
      <stop offset="100%" stop-color="#191510"/>
    </radialGradient>
  </defs>
  <rect width="1200" height="800" fill="url(#g)"/>
  <rect x="44" y="44" width="1112" height="712" fill="none" stroke="#C7B084" stroke-opacity="0.35" stroke-width="2"/>
  <rect x="58" y="58" width="1084" height="684" fill="none" stroke="#C7B084" stroke-opacity="0.18" stroke-width="1"/>
  <circle cx="600" cy="360" r="210" fill="none" stroke="#D4BC8E" stroke-opacity="0.32" stroke-width="2" stroke-dasharray="10 8"/>
  <circle cx="600" cy="360" r="145" fill="rgba(212,188,142,0.06)" stroke="#D4BC8E" stroke-opacity="0.45" stroke-width="1.5"/>
  <line x1="140" y1="360" x2="1060" y2="360" stroke="#D4BC8E" stroke-opacity="0.16" stroke-width="1"/>
  <line x1="600" y1="100" x2="600" y2="620" stroke="#D4BC8E" stroke-opacity="0.16" stroke-width="1"/>
  <text x="600" y="330" text-anchor="middle" fill="#E8D7B7" font-size="38" font-weight="700" font-family="Georgia, serif">${safeYear}</text>
  <text x="600" y="388" text-anchor="middle" fill="#F6EFE2" font-size="30" font-weight="600" font-family="Georgia, serif">${safeTitle}</text>
  <text x="600" y="442" text-anchor="middle" fill="#B8A37E" font-size="18" font-family="monospace">${safeQuery}</text>
</svg>`;
}

export function resolveDocumentaryAssetFile(fileName: string): string | null {
  const clean = path.basename(String(fileName || '').trim());
  if (!clean || !/^[a-zA-Z0-9._-]+$/.test(clean)) return null;
  const candidate = path.resolve(DOC_ASSETS_DIR, clean);
  if (!candidate.startsWith(DOC_ASSETS_DIR + path.sep)) return null;
  return candidate;
}

export async function saveUploadedDocumentaryBinaryAsset(
  fileName: string,
  mimeType: string,
  buf: Buffer,
): Promise<DocumentaryAsset> {
  const cleanMime = String(mimeType || '').split(';')[0].trim().toLowerCase();
  const extFromName = path.extname(fileName || '').toLowerCase();
  let ext = ALLOWED_IMAGE_MIME[cleanMime] || ALLOWED_VIDEO_MIME[cleanMime];
  let kind: 'image' | 'video' = ALLOWED_VIDEO_MIME[cleanMime] ? 'video' : 'image';

  if (!ext && (cleanMime === 'application/octet-stream' || !cleanMime)) {
    if (extFromName === '.mp4' || extFromName === '.m4v' || extFromName === '.webm' || extFromName === '.mov') {
      ext = extFromName;
      kind = 'video';
    } else if (extFromName === '.png' || extFromName === '.jpg' || extFromName === '.jpeg' || extFromName === '.webp' || extFromName === '.gif') {
      ext = extFromName;
      kind = 'image';
    }
  }

  if (!ext) {
    throw new Error(
      `Không hỗ trợ định dạng "${cleanMime || extFromName}". Hỗ trợ ảnh (PNG, JPG, WebP, GIF) và video (MP4, WebM, MOV).`,
    );
  }

  const maxBytes = kind === 'video' ? 120 * 1024 * 1024 : 15 * 1024 * 1024;
  if (buf.byteLength === 0 || buf.byteLength > maxBytes) {
    throw new Error(
      kind === 'video'
        ? 'Kích thước video upload tối đa 120MB.'
        : 'Kích thước ảnh phải từ 1 byte đến 15MB.',
    );
  }

  await fs.promises.mkdir(DOC_ASSETS_DIR, { recursive: true });
  const id = crypto.randomUUID();
  const safeBase =
    path
      .basename(fileName || 'upload', path.extname(fileName || ''))
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'asset';
  const diskName = `${safeBase}-${id.slice(0, 8)}${ext}`;
  const diskPath = resolveDocumentaryAssetFile(diskName);
  if (!diskPath) throw new Error('Tên file media không hợp lệ.');

  await fs.promises.writeFile(diskPath, buf);
  return {
    id,
    name: fileName || diskName,
    url: `/api/documentary/asset/${encodeURIComponent(diskName)}`,
    kind,
    mimeType: cleanMime || (kind === 'video' ? 'video/mp4' : 'image/png'),
    source: 'upload',
    createdAt: Date.now(),
  };
}

export async function saveUploadedDocumentaryAsset(
  fileName: string,
  dataUrl: string,
): Promise<DocumentaryAsset> {
  const m = String(dataUrl || '').match(/^data:([a-zA-Z0-9/+.-]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!m) {
    throw new Error('Định dạng file upload không hợp lệ (cần data URL base64 hoặc binary).');
  }
  const mime = m[1].toLowerCase();
  const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
  return saveUploadedDocumentaryBinaryAsset(fileName, mime, buf);
}

async function fetchWikimediaArchivalImage(
  query: string,
): Promise<{ buffer: Buffer; ext: string; credit: string } | null> {
  const q = String(query || '').trim();
  if (!q) return null;
  try {
    const searchUrl = new URL('https://commons.wikimedia.org/w/api.php');
    searchUrl.searchParams.set('action', 'query');
    searchUrl.searchParams.set('format', 'json');
    searchUrl.searchParams.set('generator', 'search');
    searchUrl.searchParams.set('gsrnamespace', '6');
    searchUrl.searchParams.set('gsrsearch', q);
    searchUrl.searchParams.set('gsrlimit', '5');
    searchUrl.searchParams.set('prop', 'imageinfo');
    searchUrl.searchParams.set('iiprop', 'url|mime|extmetadata');
    searchUrl.searchParams.set('iiurlwidth', '1440');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const res = await fetch(searchUrl.toString(), {
      signal: controller.signal,
      headers: { 'User-Agent': 'KineticSubDocumentaryStudio/1.0' },
    }).finally(() => clearTimeout(timer));

    if (!res.ok) return null;
    const json = (await res.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            title?: string;
            imageinfo?: Array<{
              thumburl?: string;
              url?: string;
              mime?: string;
              extmetadata?: { Artist?: { value?: string } };
            }>;
          }
        >;
      };
    };

    const pages = Object.values(json.query?.pages || {});
    for (const p of pages) {
      const info = p.imageinfo?.[0];
      if (!info) continue;
      const mime = String(info.mime || '').toLowerCase();
      if (mime !== 'image/jpeg' && mime !== 'image/png' && mime !== 'image/webp') continue;
      const candidateUrl = info.thumburl || info.url;
      if (!candidateUrl) continue;

      const parsed = new URL(candidateUrl);
      if (parsed.protocol !== 'https:' || !ALLOWED_WIKIMEDIA_HOSTS.has(parsed.hostname)) {
        continue;
      }

      const imgCtrl = new AbortController();
      const imgTimer = setTimeout(() => imgCtrl.abort(), 8000);
      const imgRes = await fetch(parsed.toString(), {
        signal: imgCtrl.signal,
        headers: { 'User-Agent': 'KineticSubDocumentaryStudio/1.0' },
      }).finally(() => clearTimeout(imgTimer));

      if (!imgRes.ok) continue;
      const ct = String(imgRes.headers.get('content-type') || mime).split(';')[0].trim().toLowerCase();
      const ext = ALLOWED_IMAGE_MIME[ct];
      if (!ext || ext === '.svg') continue;
      const arr = Buffer.from(await imgRes.arrayBuffer());
      if (arr.byteLength < 1024 || arr.byteLength > 8 * 1024 * 1024) continue;

      const cleanTitle = (p.title || 'Wikimedia Commons').replace(/^File:/i, '').slice(0, 60);
      return {
        buffer: arr,
        ext,
        credit: `Wikimedia Commons · ${cleanTitle}`,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function resolveDocumentaryAssetsOnServer(
  queries: Array<{ sceneId: string; query: string; title: string; yearLabel?: string }>,
): Promise<{
  assetsBySceneId: Record<string, string>;
  assets: DocumentaryAsset[];
}> {
  await fs.promises.mkdir(DOC_ASSETS_DIR, { recursive: true });
  const assetsBySceneId: Record<string, string> = {};
  const assets: DocumentaryAsset[] = [];

  for (const item of queries.slice(0, 60)) {
    const id = crypto.randomUUID();
    const wiki = await fetchWikimediaArchivalImage(item.query);
    if (wiki) {
      const diskName = `wiki-${id.slice(0, 10)}${wiki.ext}`;
      const diskPath = resolveDocumentaryAssetFile(diskName);
      if (diskPath) {
        await fs.promises.writeFile(diskPath, wiki.buffer);
        const url = `/api/documentary/asset/${encodeURIComponent(diskName)}`;
        assetsBySceneId[item.sceneId] = url;
        assets.push({
          id,
          name: item.title,
          url,
          kind: 'image',
          mimeType: wiki.ext === '.png' ? 'image/png' : wiki.ext === '.webp' ? 'image/webp' : 'image/jpeg',
          source: 'wikimedia',
          credit: wiki.credit,
          query: item.query,
          createdAt: Date.now(),
        });
        continue;
      }
    }

    // Deterministic offline/fallback archival SVG plate
    const svg = buildArchivalPlateSvg(item.title, item.yearLabel || 'ARCHIVE', item.query);
    const diskName = `plate-${id.slice(0, 10)}.svg`;
    const diskPath = resolveDocumentaryAssetFile(diskName);
    if (diskPath) {
      await fs.promises.writeFile(diskPath, svg, 'utf8');
      const url = `/api/documentary/asset/${encodeURIComponent(diskName)}`;
      assetsBySceneId[item.sceneId] = url;
      assets.push({
        id,
        name: `${item.title} (Archival Plate)`,
        url,
        kind: 'image',
        mimeType: 'image/svg+xml',
        source: 'generated-plate',
        credit: 'Archival Plate Generator',
        query: item.query,
        createdAt: Date.now(),
      });
    }
  }

  return { assetsBySceneId, assets };
}

export async function concatDocumentaryAudioSegments(
  segments: Array<{ sceneId: string; audioBase64: string; mimeType?: string }>,
): Promise<{
  audioBase64: string;
  mimeType: string;
  totalDurationSec: number;
  sceneDurations: number[];
}> {
  if (!Array.isArray(segments) || segments.length === 0) {
    throw new Error('Không có đoạn audio nào để ghép.');
  }

  const tmpDir = path.resolve('.studio-tmp', `doc-audio-${crypto.randomUUID()}`);
  await fs.promises.mkdir(tmpDir, { recursive: true });

  try {
    const segPaths: string[] = [];
    const sceneDurations: number[] = [];

    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      const ext = seg.mimeType?.includes('wav') ? '.wav' : '.mp3';
      const segPath = path.join(tmpDir, `seg-${i}${ext}`);
      const buf = Buffer.from(seg.audioBase64, 'base64');
      await fs.promises.writeFile(segPath, buf);
      const meta = await probeMediaMeta(segPath);
      sceneDurations.push(Number(meta.duration.toFixed(2)));
      segPaths.push(segPath);
    }

    const outPath = path.join(tmpDir, 'master.mp3');
    if (segPaths.length === 1) {
      await spawnTrackedFfmpeg(
        ['-y', '-i', segPaths[0], '-ar', '44100', '-ac', '2', '-c:a', 'libmp3lame', '-b:a', '192k', outPath],
        tmpDir,
      );
    } else {
      const inputs: string[] = ['-y'];
      const filterParts: string[] = [];
      for (let i = 0; i < segPaths.length; i++) {
        inputs.push('-i', segPaths[i]);
        filterParts.push(`[${i}:a]aresample=44100,aformat=channel_layouts=stereo[a${i}]`);
      }
      const concatInputs = segPaths.map((_, i) => `[a${i}]`).join('');
      const filterComplex = `${filterParts.join(';')};${concatInputs}concat=n=${segPaths.length}:v=0:a=1[outa]`;
      await spawnTrackedFfmpeg(
        [
          ...inputs,
          '-filter_complex',
          filterComplex,
          '-map',
          '[outa]',
          '-c:a',
          'libmp3lame',
          '-b:a',
          '192k',
          outPath,
        ],
        tmpDir,
      );
    }

    const outMeta = await probeMediaMeta(outPath);
    const outBuf = await fs.promises.readFile(outPath);
    return {
      audioBase64: outBuf.toString('base64'),
      mimeType: 'audio/mpeg',
      totalDurationSec: Number(outMeta.duration.toFixed(2)),
      sceneDurations,
    };
  } finally {
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function verifyDocumentaryOutputFile(relativePath: string): Promise<{
  verified: boolean;
  bytes: number;
  durationSec: number;
  width: number;
  height: number;
  hasAudio: boolean;
}> {
  const resolved = resolveSafeOutputFile(relativePath);
  if (!resolved) {
    throw new Error('Đường dẫn file MP4 đầu ra không hợp lệ.');
  }
  const stat = await fs.promises.stat(resolved.filePath).catch(() => null);
  if (!stat || stat.size < 1024) {
    throw new Error('File MP4 đầu ra không tồn tại hoặc bị rỗng.');
  }
  const meta = await probeMediaMeta(resolved.filePath);
  if (!Number.isFinite(meta.duration) || meta.duration <= 0.3 || !meta.width || !meta.height) {
    throw new Error('FFprobe xác minh thất bại: file MP4 thiếu stream video hợp lệ.');
  }
  return {
    verified: true,
    bytes: stat.size,
    durationSec: Number(meta.duration.toFixed(2)),
    width: meta.width,
    height: meta.height,
    hasAudio: meta.hasAudio,
  };
}
