import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {
  DocumentaryAsset,
  DocumentaryAssetResolveItem,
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

function isPrivateOrBlockedHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (
    h === 'localhost' ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h === 'metadata.google.internal' ||
    h === '169.254.169.254'
  ) {
    return true;
  }
  const ipVer = net.isIP(h);
  if (ipVer === 4) {
    const parts = h.split('.').map(Number);
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  } else if (ipVer === 6) {
    if (h === '::1' || h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd')) {
      return true;
    }
  }
  return false;
}

function escapeXml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildArchivalPlateSvg(title: string, yearLabel: string, query: string): string {
  const safeTitle = escapeXml((title || 'Tư liệu minh họa').slice(0, 64));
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

interface DownloadedMediaPayload {
  buffer: Buffer;
  ext: string;
  mimeType: string;
  source: DocumentaryAsset['source'];
  credit: string;
}

async function downloadVerifiedExternalMedia(
  candidateUrl: string,
  source: DocumentaryAsset['source'],
  credit: string,
): Promise<DownloadedMediaPayload | null> {
  try {
    const parsed = new URL(candidateUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (isPrivateOrBlockedHost(parsed.hostname)) return null;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    const res = await fetch(parsed.toString(), {
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'KineticSubDocumentaryStudio/1.0 (Educational Documentary Engine)',
        Accept: 'image/*,*/*;q=0.8',
      },
    }).finally(() => clearTimeout(timer));

    if (!res.ok) return null;
    const rawCt = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    let ext = ALLOWED_IMAGE_MIME[rawCt];
    let mimeType = rawCt;
    if (!ext) {
      const pathExt = path.extname(parsed.pathname).toLowerCase();
      if (pathExt === '.jpg' || pathExt === '.jpeg') {
        ext = '.jpg';
        mimeType = 'image/jpeg';
      } else if (pathExt === '.png') {
        ext = '.png';
        mimeType = 'image/png';
      } else if (pathExt === '.webp') {
        ext = '.webp';
        mimeType = 'image/webp';
      }
    }
    if (!ext || ext === '.svg') return null;

    const arr = Buffer.from(await res.arrayBuffer());
    if (arr.byteLength < 1024 || arr.byteLength > 12 * 1024 * 1024) return null;

    return {
      buffer: arr,
      ext,
      mimeType: mimeType || 'image/jpeg',
      source,
      credit,
    };
  } catch {
    return null;
  }
}

async function fetchWikimediaCommonsImage(query: string): Promise<DownloadedMediaPayload | null> {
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
    searchUrl.searchParams.set('iiprop', 'url|mime');
    searchUrl.searchParams.set('iiurlwidth', '1440');

    const res = await fetch(searchUrl.toString(), {
      signal: AbortSignal.timeout(7000),
      headers: { 'User-Agent': 'KineticSubDocumentaryStudio/1.0' },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            title?: string;
            imageinfo?: Array<{ thumburl?: string; url?: string; mime?: string }>;
          }
        >;
      };
    };

    for (const p of Object.values(json.query?.pages || {})) {
      const info = p.imageinfo?.[0];
      if (!info) continue;
      const mime = String(info.mime || '').toLowerCase();
      if (mime !== 'image/jpeg' && mime !== 'image/png' && mime !== 'image/webp') continue;
      const url = info.thumburl || info.url;
      if (!url) continue;
      const cleanTitle = (p.title || 'Wikimedia Commons').replace(/^File:/i, '').slice(0, 60);
      const dl = await downloadVerifiedExternalMedia(url, 'wikimedia', `Wikimedia Commons · ${cleanTitle}`);
      if (dl) return dl;
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchWikipediaPageImage(query: string): Promise<DownloadedMediaPayload | null> {
  const q = String(query || '').trim();
  if (!q) return null;
  try {
    const url = new URL('https://en.wikipedia.org/w/api.php');
    url.searchParams.set('action', 'query');
    url.searchParams.set('format', 'json');
    url.searchParams.set('generator', 'search');
    url.searchParams.set('gsrsearch', q);
    url.searchParams.set('gsrlimit', '4');
    url.searchParams.set('prop', 'pageimages');
    url.searchParams.set('piprop', 'thumbnail|original');
    url.searchParams.set('pithumbsize', '1400');

    const res = await fetch(url.toString(), {
      signal: AbortSignal.timeout(6500),
      headers: { 'User-Agent': 'KineticSubDocumentaryStudio/1.0' },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            title?: string;
            thumbnail?: { source?: string };
            original?: { source?: string };
          }
        >;
      };
    };
    for (const p of Object.values(json.query?.pages || {})) {
      const src = p.thumbnail?.source || p.original?.source;
      if (!src) continue;
      const dl = await downloadVerifiedExternalMedia(src, 'wikipedia', `Wikipedia · ${p.title || q}`.slice(0, 80));
      if (dl) return dl;
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchNasaLibraryImage(query: string): Promise<DownloadedMediaPayload | null> {
  const q = String(query || '').trim();
  if (!q) return null;
  try {
    const url = new URL('https://images-api.nasa.gov/search');
    url.searchParams.set('q', q);
    url.searchParams.set('media_type', 'image');

    const res = await fetch(url.toString(), {
      signal: AbortSignal.timeout(6500),
      headers: { 'User-Agent': 'KineticSubDocumentaryStudio/1.0' },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      collection?: {
        items?: Array<{
          data?: Array<{ title?: string }>;
          links?: Array<{ href?: string; rel?: string; render?: string }>;
        }>;
      };
    };
    const items = json.collection?.items || [];
    for (const item of items.slice(0, 5)) {
      const link = item.links?.find((l) => l.href && (l.rel === 'preview' || l.render === 'image'));
      if (!link?.href) continue;
      const title = item.data?.[0]?.title || q;
      const dl = await downloadVerifiedExternalMedia(link.href, 'nasa', `NASA Image Library · ${title.slice(0, 52)}`);
      if (dl) return dl;
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchOpenverseImage(query: string): Promise<DownloadedMediaPayload | null> {
  const q = String(query || '').trim();
  if (!q) return null;
  try {
    const url = new URL('https://api.openverse.org/v1/images/');
    url.searchParams.set('q', q);
    url.searchParams.set('page_size', '5');

    const res = await fetch(url.toString(), {
      signal: AbortSignal.timeout(7000),
      headers: { 'User-Agent': 'KineticSubDocumentaryStudio/1.0' },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      results?: Array<{ url?: string; thumbnail?: string; title?: string; source?: string; creator?: string }>;
    };
    for (const r of json.results || []) {
      const targetUrl = r.url || r.thumbnail;
      if (!targetUrl) continue;
      const credit = `Openverse (${r.source || 'CC'})${r.title ? ` · ${r.title.slice(0, 44)}` : ''}`;
      const dl = await downloadVerifiedExternalMedia(targetUrl, 'openverse', credit);
      if (dl) return dl;
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchLibraryOfCongressImage(query: string): Promise<DownloadedMediaPayload | null> {
  const q = String(query || '').trim();
  if (!q) return null;
  try {
    const url = new URL('https://www.loc.gov/photos/');
    url.searchParams.set('q', q);
    url.searchParams.set('fo', 'json');
    url.searchParams.set('c', '4');

    const res = await fetch(url.toString(), {
      signal: AbortSignal.timeout(7000),
      headers: { 'User-Agent': 'KineticSubDocumentaryStudio/1.0' },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      results?: Array<{ title?: string; image_url?: string[] }>;
    };
    for (const r of json.results || []) {
      const urls = Array.isArray(r.image_url) ? r.image_url : [];
      const best = urls.find((u) => typeof u === 'string' && /^https?:\/\//i.test(u));
      if (!best) continue;
      const dl = await downloadVerifiedExternalMedia(
        best,
        'loc',
        `Library of Congress · ${(r.title || q).slice(0, 48)}`,
      );
      if (dl) return dl;
    }
    return null;
  } catch {
    return null;
  }
}

async function resolveFromMultiSources(
  query: string,
  directImageUrl?: string,
): Promise<{ media: DownloadedMediaPayload | null; failureReason?: string }> {
  const errors: string[] = [];

  if (directImageUrl && /^https?:\/\//i.test(directImageUrl.trim())) {
    const direct = await downloadVerifiedExternalMedia(
      directImageUrl.trim(),
      'external-url',
      'Direct Media URL',
    );
    if (direct) return { media: direct };
    errors.push(`URL trực tiếp không tải được (${directImageUrl.slice(0, 60)})`);
  }

  const rawQ = String(query || '').trim();
  const q = rawQ
    .replace(/\bsite:\S+/gi, ' ')
    .replace(/\bfiletype:\S+/gi, ' ')
    .replace(/\b(?:OR|AND)\b/g, ' ')
    .replace(/["“”()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!q) {
    return {
      media: null,
      failureReason: errors[0] || 'Thiếu từ khóa tìm kiếm media (imageQuery).',
    };
  }

  // Try Wikimedia -> Wikipedia -> NASA -> Openverse -> Library of Congress
  const fetchers: Array<{ name: string; fn: (queryText: string) => Promise<DownloadedMediaPayload | null> }> = [
    { name: 'Wikimedia', fn: fetchWikimediaCommonsImage },
    { name: 'Wikipedia', fn: fetchWikipediaPageImage },
    { name: 'NASA', fn: fetchNasaLibraryImage },
    { name: 'Openverse', fn: fetchOpenverseImage },
    { name: 'Library of Congress', fn: fetchLibraryOfCongressImage },
  ];

  for (const source of fetchers) {
    const hit = await source.fn(q);
    if (hit) return { media: hit };
  }

  errors.push(`Không tìm hoặc tải được media phù hợp từ Wikimedia/Wikipedia/NASA/Openverse/LOC cho "${q.slice(0, 60)}"`);
  return { media: null, failureReason: errors.join('; ') };
}

function deriveSearchQueryFromImagePrompt(imagePrompt?: string): string {
  const raw = String(imagePrompt || '').trim();
  if (!raw) return '';
  const cleaned = raw
    .replace(/\b(no text|no watermarks?|no captions?|no ui letters?|photorealistic|cinematic lighting|kodak 35mm|film grain|shallow depth of field|studio photograph|documentary archival photograph style of|macro studio photograph of|4k|8k|hd)\b/gi, ' ')
    .replace(/[,.;:()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.split(' ').slice(0, 8).join(' ');
}

export async function resolveDocumentaryAssetsOnServer(
  queries: Array<{
    sceneId: string;
    query: string;
    imagePrompt?: string;
    title: string;
    yearLabel?: string;
    imageUrl?: string;
    assetId?: string;
  }>,
): Promise<{
  assetsBySceneId: Record<string, string>;
  assetIdsBySceneId: Record<string, string>;
  assets: DocumentaryAsset[];
  items: DocumentaryAssetResolveItem[];
}> {
  await fs.promises.mkdir(DOC_ASSETS_DIR, { recursive: true });
  const assetsBySceneId: Record<string, string> = {};
  const assetIdsBySceneId: Record<string, string> = {};
  const assets: DocumentaryAsset[] = [];
  const items: DocumentaryAssetResolveItem[] = [];

  for (const item of queries.slice(0, 60)) {
    const id = (item.assetId && item.assetId.trim()) || `asset-${crypto.randomUUID().slice(0, 12)}`;
    const effectiveQuery =
      String(item.query || '').trim() || deriveSearchQueryFromImagePrompt(item.imagePrompt);
    const { media, failureReason } = await resolveFromMultiSources(effectiveQuery, item.imageUrl);

    if (media) {
      const diskName = `media-${id.replace(/^asset-/, '').slice(0, 10)}${media.ext}`;
      const diskPath = resolveDocumentaryAssetFile(diskName);
      if (diskPath) {
        await fs.promises.writeFile(diskPath, media.buffer);
        const url = `/api/documentary/asset/${encodeURIComponent(diskName)}`;
        assetsBySceneId[item.sceneId] = url;
        assetIdsBySceneId[item.sceneId] = id;
        assets.push({
          id,
          name: item.title,
          url,
          kind: 'image',
          mimeType: media.mimeType,
          source: media.source,
          credit: media.credit,
          query: effectiveQuery,
          imagePrompt: item.imagePrompt,
          createdAt: Date.now(),
        });
        items.push({
          sceneId: item.sceneId,
          assetId: id,
          title: item.title,
          query: effectiveQuery,
          imagePrompt: item.imagePrompt,
          status: 'downloaded',
          source: media.source,
          url,
          credit: media.credit,
        });
        continue;
      }
    }

    // Fallback archival SVG plate when remote download fails
    const svg = buildArchivalPlateSvg(item.title, item.yearLabel || 'ARCHIVE', effectiveQuery || item.title);
    const diskName = `plate-${id.replace(/^asset-/, '').slice(0, 10)}.svg`;
    const diskPath = resolveDocumentaryAssetFile(diskName);
    if (diskPath) {
      await fs.promises.writeFile(diskPath, svg, 'utf8');
      const url = `/api/documentary/asset/${encodeURIComponent(diskName)}`;
      assetsBySceneId[item.sceneId] = url;
      assetIdsBySceneId[item.sceneId] = id;
      assets.push({
        id,
        name: `${item.title} (Minh họa thay thế)`,
        url,
        kind: 'image',
        mimeType: 'image/svg+xml',
        source: 'generated-plate',
        credit: 'Minh họa SVG tự động',
        query: effectiveQuery,
        imagePrompt: item.imagePrompt,
        createdAt: Date.now(),
      });
      items.push({
        sceneId: item.sceneId,
        assetId: id,
        title: item.title,
        query: effectiveQuery,
        imagePrompt: item.imagePrompt,
        status: 'fallback-plate',
        source: 'generated-plate',
        url,
        credit: 'Minh họa SVG tự động',
        error: failureReason || 'Không tải được media từ internet.',
      });
    } else {
      items.push({
        sceneId: item.sceneId,
        assetId: id,
        title: item.title,
        query: effectiveQuery,
        imagePrompt: item.imagePrompt,
        status: 'error',
        source: 'error',
        error: failureReason || 'Không ghi được tệp media lên đĩa.',
      });
    }
  }

  return { assetsBySceneId, assetIdsBySceneId, assets, items };
}

export async function concatDocumentaryAudioSegments(
  segments: Array<{ sceneId: string; audioBase64: string; mimeType?: string }>,
  fps?: number,
): Promise<{
  audioBase64: string;
  mimeType: string;
  totalDurationSec: number;
  sceneDurations: number[];
  spokenDurations: number[];
}> {
  if (!Array.isArray(segments) || segments.length === 0) {
    throw new Error('Không có đoạn audio nào để ghép.');
  }

  const validFps =
    typeof fps === 'number' && Number.isFinite(fps) && fps >= 12 && fps <= 120
      ? Math.round(fps)
      : 30;

  const tmpDir = path.resolve('.studio-tmp', `doc-audio-${crypto.randomUUID()}`);
  await fs.promises.mkdir(tmpDir, { recursive: true });

  try {
    const segPaths: string[] = [];
    const sceneDurations: number[] = [];
    const spokenDurations: number[] = [];

    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      const ext = seg.mimeType?.includes('wav') ? '.wav' : '.mp3';
      const segPath = path.join(tmpDir, `seg-${i}${ext}`);
      const buf = Buffer.from(seg.audioBase64, 'base64');
      await fs.promises.writeFile(segPath, buf);
      const meta = await probeMediaMeta(segPath, true);
      if (!meta.hasAudio || meta.duration <= 0) throw new Error(`Không đọc được audio cảnh ${i + 1}.`);
      const rawDur = meta.duration;
      const frames = Math.max(15, Math.ceil(rawDur * validFps));
      const alignedDur = frames / validFps;
      spokenDurations.push(Number(rawDur.toFixed(3)));
      sceneDurations.push(alignedDur);
      segPaths.push(segPath);
    }

    const outPath = path.join(tmpDir, 'master.mp3');
    const inputs: string[] = ['-y'];
    const filterParts: string[] = [];
    for (let i = 0; i < segPaths.length; i++) {
      inputs.push('-i', segPaths[i]);
      const targetDur = sceneDurations[i];
      filterParts.push(
        `[${i}:a]aresample=44100,aformat=channel_layouts=stereo,apad=whole_dur=${targetDur},atrim=0:${targetDur},asetpts=PTS-STARTPTS[a${i}]`,
      );
    }

    if (segPaths.length === 1) {
      await spawnTrackedFfmpeg(
        [
          ...inputs,
          '-filter_complex',
          filterParts[0],
          '-map',
          '[a0]',
          '-c:a',
          'libmp3lame',
          '-b:a',
          '192k',
          outPath,
        ],
        tmpDir,
      );
    } else {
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
      spokenDurations,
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
