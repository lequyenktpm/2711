import {
  DocumentaryAspectRatio,
  DocumentaryAsset,
  DocumentaryAssetResolveItem,
  DocumentaryCustomPrimitive,
  DocumentaryLanguage,
  DocumentaryScene,
  DocumentaryStoryboard,
  ensureTemplatePayloadDefaults,
  isPowerPointClipFile,
  recalculateDocumentaryTiming,
} from './documentarySchema';
import { parseAndValidateDocumentaryJson } from './documentaryPromptBuilder';
import {
  isPptxZipArchive,
  parsePptxArchiveEntries,
  PptxParsedArchive,
} from './pptxOoxmlParser';
import { extractFilesFromZipArchive } from '../utils/zipBuilder';

export interface ZipMediaEntry {
  path: string;
  relativeToStoryboard: string;
  lowerPath: string;
  lowerRelative: string;
  basename: string;
  stem: string;
  mimeType: string;
  kind: 'image' | 'video';
  bytes: Uint8Array;
}

export interface ZipPptxEntry {
  entryName: string;
  fileName: string;
  bytes: Uint8Array;
}

export interface ZipAudioEntry {
  entryName: string;
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
}

export interface DocumentaryZipImportResult {
  storyboard: DocumentaryStoryboard;
  uploadedAssets: DocumentaryAsset[];
  resolvedUrlsBySceneId: Record<string, string>;
  missingMediaItems: DocumentaryAssetResolveItem[];
  matchedCount: number;
  storyboardEntryName: string;
  pptxEntry?: ZipPptxEntry;
  audioEntry?: ZipAudioEntry;
}

const MEDIA_MIME_BY_EXT: Record<string, { mimeType: string; kind: 'image' | 'video' }> = {
  '.png': { mimeType: 'image/png', kind: 'image' },
  '.jpg': { mimeType: 'image/jpeg', kind: 'image' },
  '.jpeg': { mimeType: 'image/jpeg', kind: 'image' },
  '.webp': { mimeType: 'image/webp', kind: 'image' },
  '.gif': { mimeType: 'image/gif', kind: 'image' },
  '.svg': { mimeType: 'image/svg+xml', kind: 'image' },
  '.mp4': { mimeType: 'video/mp4', kind: 'video' },
  '.m4v': { mimeType: 'video/x-m4v', kind: 'video' },
  '.webm': { mimeType: 'video/webm', kind: 'video' },
  '.mov': { mimeType: 'video/quicktime', kind: 'video' },
};

export function normalizeZipEntryPath(rawPath: string): string {
  return String(rawPath || '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .replace(/\/+/g, '/')
    .trim();
}

export function inferMimeFromMediaPath(
  filePath: string,
): { mimeType: string; kind: 'image' | 'video' } | null {
  const clean = normalizeZipEntryPath(filePath).toLowerCase();
  const dot = clean.lastIndexOf('.');
  if (dot < 0) return null;
  const ext = clean.slice(dot);
  return MEDIA_MIME_BY_EXT[ext] ?? null;
}

function getBaseName(p: string): string {
  const norm = normalizeZipEntryPath(p);
  const idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.slice(idx + 1) : norm;
}

function getStem(p: string): string {
  const base = getBaseName(p).toLowerCase();
  const dot = base.lastIndexOf('.');
  return dot >= 0 ? base.slice(0, dot) : base;
}

function isUsableResolvedUrl(url?: string): url is string {
  if (!url) return false;
  const clean = url.trim();
  if (!clean) return false;
  return (
    clean.startsWith('/api/') ||
    clean.startsWith('http://') ||
    clean.startsWith('https://') ||
    clean.startsWith('data:') ||
    clean.startsWith('blob:')
  );
}

export function findStoryboardJsonInZipEntries(entries: Record<string, Uint8Array>): {
  entryName: string;
  jsonText: string;
} {
  const jsonEntries = Object.keys(entries)
    .map((rawName) => ({ rawName, norm: normalizeZipEntryPath(rawName) }))
    .filter(({ norm }) => {
      if (!norm || norm.startsWith('__MACOSX/')) return false;
      const base = getBaseName(norm).toLowerCase();
      if (base.startsWith('.')) return false;
      return norm.toLowerCase().endsWith('.json');
    });

  if (jsonEntries.length === 0) {
    throw new Error(
      'Không tìm thấy file storyboard.json (hoặc file .json nào) bên trong gói .zip.',
    );
  }

  // Prefer exact storyboard.json or presentation.json (root first, then shallowest path), else any non-manifest JSON
  const scored = jsonEntries
    .map((item) => {
      const lower = item.norm.toLowerCase();
      const base = getBaseName(lower);
      const depth = item.norm.split('/').length;
      let score = 100 - depth * 5;
      if (base === 'storyboard.json') score += 500;
      else if (base === 'presentation.json') score += 450;
      else if (base.includes('storyboard') || base.includes('presentation')) score += 200;
      else if (base === 'manifest.json' || base === 'package.json') score -= 300;
      return { ...item, score };
    })
    .sort((a, b) => b.score - a.score);

  const chosen = scored[0];
  const decoder = new TextDecoder('utf-8');
  const jsonText = decoder.decode(entries[chosen.rawName]).replace(/^\uFEFF/, '');
  return {
    entryName: chosen.norm,
    jsonText,
  };
}

export function collectZipMediaEntries(
  entries: Record<string, Uint8Array>,
  storyboardEntryName?: string,
): ZipMediaEntry[] {
  const normBoard = storyboardEntryName ? normalizeZipEntryPath(storyboardEntryName) : '';
  const slashIdx = normBoard.lastIndexOf('/');
  const boardDirPrefix = slashIdx >= 0 ? normBoard.slice(0, slashIdx + 1) : '';

  const out: ZipMediaEntry[] = [];
  for (const [rawName, bytes] of Object.entries(entries)) {
    const norm = normalizeZipEntryPath(rawName);
    if (!norm || norm.startsWith('__MACOSX/')) continue;
    const base = getBaseName(norm);
    if (!base || base.startsWith('.')) continue;
    const inferred = inferMimeFromMediaPath(norm);
    if (!inferred) continue;

    const relativeToStoryboard =
      boardDirPrefix && norm.startsWith(boardDirPrefix)
        ? norm.slice(boardDirPrefix.length)
        : norm;

    out.push({
      path: norm,
      relativeToStoryboard,
      lowerPath: norm.toLowerCase(),
      lowerRelative: relativeToStoryboard.toLowerCase(),
      basename: base,
      stem: getStem(norm),
      mimeType: inferred.mimeType,
      kind: inferred.kind,
      bytes,
    });
  }
  return out;
}

function getSceneCandidatePaths(
  scene: DocumentaryScene,
  storyboardAssets: DocumentaryAsset[] | undefined,
): { paths: string[]; assetId?: string } {
  const assetId =
    scene.assetId ||
    scene.archivalPhotoData?.assetId ||
    scene.documentZoomData?.assetId ||
    scene.customCompositionData?.assetId;

  const paths: string[] = [];
  const pushPath = (val?: string) => {
    if (!val) return;
    const clean = val.trim();
    if (!clean) return;
    if (/^(https?:|\/api\/|data:|blob:)/i.test(clean)) return;
    paths.push(normalizeZipEntryPath(clean));
  };

  pushPath(scene.assetPath);
  pushPath(scene.archivalPhotoData?.assetPath);
  pushPath(scene.documentZoomData?.assetPath);
  pushPath(scene.customCompositionData?.assetPath);
  pushPath(scene.imageUrl);
  pushPath(scene.archivalPhotoData?.imageUrl);
  pushPath(scene.documentZoomData?.imageUrl);
  pushPath(scene.customCompositionData?.imageUrl);

  if (assetId && storyboardAssets && storyboardAssets.length > 0) {
    const matchedMeta = storyboardAssets.find((a) => a.id === assetId);
    if (matchedMeta) {
      pushPath(matchedMeta.assetPath);
      pushPath(matchedMeta.url);
      pushPath(matchedMeta.name);
    }
  }

  return { paths, assetId };
}

export function matchZipMediaEntryForScene(
  scene: DocumentaryScene,
  storyboardAssets: DocumentaryAsset[] | undefined,
  mediaEntries: ZipMediaEntry[],
): ZipMediaEntry | undefined {
  if (mediaEntries.length === 0) return undefined;

  const { paths, assetId } = getSceneCandidatePaths(scene, storyboardAssets);

  // 1. Exact relative path match (handles both root-relative and storyboard-relative)
  for (const p of paths) {
    const lower = p.toLowerCase();
    const hit = mediaEntries.find(
      (m) => m.lowerRelative === lower || m.lowerPath === lower,
    );
    if (hit) return hit;
  }

  // 2. Suffix path match (e.g. JSON says "assets/foo.png" and ZIP has "project/assets/foo.png")
  for (const p of paths) {
    const lower = p.toLowerCase();
    const hit = mediaEntries.find(
      (m) =>
        m.lowerRelative.endsWith(`/${lower}`) ||
        m.lowerPath.endsWith(`/${lower}`) ||
        m.basename.toLowerCase() === getBaseName(lower),
    );
    if (hit) return hit;
  }

  // 3. Match by assetId stem (e.g. assetId="asset-scene-2" matching "assets/asset-scene-2.png")
  if (assetId) {
    const cleanId = assetId.trim().toLowerCase();
    const hit = mediaEntries.find(
      (m) => m.stem === cleanId || m.stem === cleanId.replace(/^asset-/, ''),
    );
    if (hit) return hit;
  }

  // 4. Match by scene.id stem (e.g. scene.id="scene-2-archival" matching "assets/scene-2-archival.png")
  const cleanSceneId = scene.id.trim().toLowerCase();
  if (cleanSceneId) {
    const exactStemHit = mediaEntries.find((m) => m.stem === cleanSceneId);
    if (exactStemHit) return exactStemHit;

    // Also allow matching padded scene/slide numbers if exact token matches (e.g., "scene-02", "slide-02", "s02")
    const numMatch = cleanSceneId.match(/^(?:scene|slide|sc|doc-scene|s)[-_]?(\d+)/i);
    if (numMatch) {
      const numStr = String(Number(numMatch[1]));
      const padded = numStr.padStart(2, '0');
      const tokenRe = new RegExp(`^(?:scene|slide|sc|s)[-_]?0*${numStr}(?:[-_.]|$)`, 'i');
      const numHit = mediaEntries.find(
        (m) =>
          m.stem === `scene-${padded}` ||
          m.stem === `scene-${numStr}` ||
          m.stem === `scene_${padded}` ||
          m.stem === `scene_${numStr}` ||
          m.stem === `slide-${padded}` ||
          m.stem === `slide-${numStr}` ||
          m.stem === `slide_${padded}` ||
          m.stem === `slide_${numStr}` ||
          tokenRe.test(m.stem),
      );
      if (numHit) return numHit;
    }
  }

  return undefined;
}

function bindAssetToScene(
  scene: DocumentaryScene,
  asset: DocumentaryAsset,
  assetPath?: string,
): DocumentaryScene {
  if (asset.kind === 'video') {
    return {
      ...scene,
      assetId: asset.id,
      ...(assetPath ? { assetPath } : {}),
      videoUrl: asset.url,
      ...(isPowerPointClipFile(asset.name) ? { pptxVideo: true } : {}),
      videoSyncMode: scene.videoSyncMode || 'fit-speed',
    };
  }
  const normApath = assetPath ? normalizeZipEntryPath(assetPath).toLowerCase() : '';
  const updatedPrimitives = Array.isArray(scene.customPrimitives)
    ? scene.customPrimitives.map((p) => {
        if (p.shape !== 'image') return p;
        const pPath = p.assetPath ? normalizeZipEntryPath(p.assetPath).toLowerCase() : '';
        const matchPrim =
          (p.assetId && p.assetId === asset.id) ||
          (pPath && normApath && (pPath === normApath || normApath.endsWith(`/${pPath}`) || getBaseName(pPath) === getBaseName(normApath)));
        if (!matchPrim) return p;
        return {
          ...p,
          assetId: asset.id,
          ...(assetPath ? { assetPath } : {}),
          imageUrl: asset.url,
        };
      })
    : scene.customPrimitives;

  return {
    ...scene,
    assetId: asset.id,
    ...(assetPath ? { assetPath } : {}),
    imageUrl: asset.url,
    archivalPhotoData: scene.archivalPhotoData
      ? {
          ...scene.archivalPhotoData,
          assetId: asset.id,
          ...(assetPath ? { assetPath } : {}),
          imageUrl: asset.url,
        }
      : undefined,
    documentZoomData: scene.documentZoomData
      ? {
          ...scene.documentZoomData,
          assetId: asset.id,
          ...(assetPath ? { assetPath } : {}),
          imageUrl: asset.url,
        }
      : undefined,
    customCompositionData: scene.customCompositionData
      ? {
          ...scene.customCompositionData,
          assetId: asset.id,
          ...(assetPath ? { assetPath } : {}),
          imageUrl: asset.url,
        }
      : undefined,
    ...(updatedPrimitives ? { customPrimitives: updatedPrimitives } : {}),
  };
}

/**
 * Automatically resolves `assetId` / `assetPath` references inside a parsed Storyboard
 * against both `storyboard.assets` and the Studio's existing uploaded/downloaded assets.
 */
export function resolveExistingAssetsForStoryboard(
  board: DocumentaryStoryboard,
  knownAssets: DocumentaryAsset[] = [],
): {
  storyboard: DocumentaryStoryboard;
  resolvedUrlsBySceneId: Record<string, string>;
  matchedCount: number;
} {
  const combinedMap = new Map<string, DocumentaryAsset>();
  for (const a of board.assets || []) combinedMap.set(a.id, a);
  for (const a of knownAssets) {
    const existing = combinedMap.get(a.id);
    if (!existing || !isUsableResolvedUrl(existing.url)) {
      combinedMap.set(a.id, a);
    }
  }
  const allAssets = Array.from(combinedMap.values());
  const resolvedUrlsBySceneId: Record<string, string> = {};
  let matchedCount = 0;

  const findAssetByRef = (aid?: string, apath?: string): DocumentaryAsset | undefined => {
    if (aid) {
      const byId = allAssets.find((a) => a.id === aid && isUsableResolvedUrl(a.url));
      if (byId) return byId;
    }
    if (apath) {
      const normPath = normalizeZipEntryPath(apath).toLowerCase();
      const base = getBaseName(normPath);
      const byPath = allAssets.find((a) => {
        if (!isUsableResolvedUrl(a.url)) return false;
        const aPath = a.assetPath ? normalizeZipEntryPath(a.assetPath).toLowerCase() : '';
        return (
          aPath === normPath ||
          aPath.endsWith(`/${normPath}`) ||
          a.name.toLowerCase() === base
        );
      });
      if (byPath) return byPath;
    }
    return undefined;
  };

  const findAssetForScene = (scene: DocumentaryScene): DocumentaryAsset | undefined => {
    const aid =
      scene.assetId ||
      scene.archivalPhotoData?.assetId ||
      scene.documentZoomData?.assetId ||
      scene.customCompositionData?.assetId;
    const apath =
      scene.assetPath ||
      scene.archivalPhotoData?.assetPath ||
      scene.documentZoomData?.assetPath ||
      scene.customCompositionData?.assetPath;
    return findAssetByRef(aid, apath);
  };

  const nextScenes = board.scenes.map((scene) => {
    let updatedPrims = scene.customPrimitives;
    let primMatchedAny = false;
    if (Array.isArray(scene.customPrimitives)) {
      updatedPrims = scene.customPrimitives.map((p) => {
        if (p.shape !== 'image' || isUsableResolvedUrl(p.imageUrl)) {
          if (p.shape === 'image' && isUsableResolvedUrl(p.imageUrl)) primMatchedAny = true;
          return p;
        }
        const matchedPrimAsset = findAssetByRef(p.assetId, p.assetPath);
        if (!matchedPrimAsset) return p;
        primMatchedAny = true;
        return {
          ...p,
          assetId: matchedPrimAsset.id,
          ...(matchedPrimAsset.assetPath && !p.assetPath ? { assetPath: matchedPrimAsset.assetPath } : {}),
          imageUrl: matchedPrimAsset.url,
        };
      });
    }

    const sceneWithPrims =
      updatedPrims !== scene.customPrimitives ? { ...scene, customPrimitives: updatedPrims } : scene;

    const existingUrl =
      sceneWithPrims.archivalPhotoData?.imageUrl ||
      sceneWithPrims.documentZoomData?.imageUrl ||
      sceneWithPrims.customCompositionData?.imageUrl ||
      sceneWithPrims.imageUrl;

    if (isUsableResolvedUrl(existingUrl)) {
      resolvedUrlsBySceneId[sceneWithPrims.id] = existingUrl;
      matchedCount += 1;
      return sceneWithPrims;
    }
    if (isUsableResolvedUrl(sceneWithPrims.videoUrl)) {
      matchedCount += 1;
      return sceneWithPrims;
    }

    const matched = findAssetForScene(sceneWithPrims);
    if (!matched) {
      if (primMatchedAny) matchedCount += 1;
      return sceneWithPrims;
    }

    matchedCount += 1;
    if (matched.kind !== 'video') {
      resolvedUrlsBySceneId[sceneWithPrims.id] = matched.url;
    }
    return bindAssetToScene(sceneWithPrims, matched, matched.assetPath || sceneWithPrims.assetPath);
  });

  return {
    storyboard: {
      ...board,
      ...(allAssets.length > 0 ? { assets: allAssets } : {}),
      scenes: nextScenes,
    },
    resolvedUrlsBySceneId,
    matchedCount,
  };
}

/**
 * Returns scenes that expect an illustration/photo (`archival-photo`, `document-zoom`,
 * or scenes declaring `assetPath`/`imagePrompt`/`imageQuery`) but currently have no usable media URL.
 */
export function findMissingMediaScenes(
  board: DocumentaryStoryboard,
  resolvedUrlsBySceneId: Record<string, string> = {},
): DocumentaryAssetResolveItem[] {
  const items: DocumentaryAssetResolveItem[] = [];
  for (const s of board.scenes) {
    if (isUsableResolvedUrl(s.videoUrl)) continue;
    const hasResolvedImagePrim = Boolean(
      s.customPrimitives?.some((p) => p.shape === 'image' && isUsableResolvedUrl(p.imageUrl)),
    );
    if (hasResolvedImagePrim || s.pptxNativeSlide || s.pptxStillUrl) continue;
    const candidateUrl =
      resolvedUrlsBySceneId[s.id] ||
      s.archivalPhotoData?.imageUrl ||
      s.documentZoomData?.imageUrl ||
      s.customCompositionData?.imageUrl ||
      s.imageUrl;
    if (isUsableResolvedUrl(candidateUrl)) continue;

    const apath =
      s.assetPath ||
      s.archivalPhotoData?.assetPath ||
      s.documentZoomData?.assetPath ||
      s.customCompositionData?.assetPath;
    const iprompt =
      s.imagePrompt ||
      s.archivalPhotoData?.imagePrompt ||
      s.documentZoomData?.imagePrompt ||
      s.customCompositionData?.imagePrompt;
    const iquery =
      s.imageQuery ||
      s.archivalPhotoData?.imageQuery ||
      s.documentZoomData?.imageQuery ||
      s.customCompositionData?.imageQuery;

    const expectsMedia =
      s.templateId === 'archival-photo' ||
      s.templateId === 'document-zoom' ||
      Boolean(apath || iprompt || iquery);

    if (!expectsMedia) continue;

    items.push({
      sceneId: s.id,
      assetId:
        s.assetId ||
        s.archivalPhotoData?.assetId ||
        s.documentZoomData?.assetId ||
        s.customCompositionData?.assetId,
      title: s.title,
      query: iquery || s.visualBrief || s.title,
      imagePrompt: iprompt,
      status: 'fallback-plate',
      source: 'missing',
      error: apath
        ? `Chưa tìm thấy tệp "${apath}" trong gói tài nguyên.`
        : 'Cảnh này chưa có ảnh — bấm Download Media, tạo ảnh từ ImagePrompt hoặc upload vào cảnh.',
    });
  }
  return items;
}

async function hydratePptxArchiveAssets(
  parsedPptx: PptxParsedArchive,
  uploadMediaFile: (file: File) => Promise<DocumentaryAsset>,
): Promise<{
  uploadedAssets: DocumentaryAsset[];
  assetByZipPathLower: Map<string, DocumentaryAsset>;
}> {
  const uploadedAssets: DocumentaryAsset[] = [];
  const assetByZipPathLower = new Map<string, DocumentaryAsset>();
  const mediaList = Object.values(parsedPptx.mediaByZipPath);

  const CONCURRENCY = 4;
  for (let i = 0; i < mediaList.length; i += CONCURRENCY) {
    const batch = mediaList.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      batch.map(async (m) => {
        const bytesCopy = new Uint8Array(m.bytes);
        const fileObj = new File([bytesCopy], m.fileName, { type: m.mimeType });
        const uploaded = await uploadMediaFile(fileObj);
        const enriched: DocumentaryAsset = {
          ...uploaded,
          assetPath: m.zipPath,
          source: 'upload',
        };
        return { key: normalizeZipEntryPath(m.zipPath).toLowerCase(), asset: enriched };
      }),
    );
    for (const r of results) {
      assetByZipPathLower.set(r.key, r.asset);
      uploadedAssets.push(r.asset);
    }
  }
  return { uploadedAssets, assetByZipPathLower };
}

function hydratePptxPrimitivesWithAssets(
  primitives: DocumentaryCustomPrimitive[],
  assetByZipPathLower: Map<string, DocumentaryAsset>,
  jsonScene?: DocumentaryScene,
): DocumentaryCustomPrimitive[] {
  const jsonPrims = jsonScene?.customPrimitives || [];
  return primitives.map((prim, pIdx) => {
    // Preserve matching animation timings from linked JSON if present
    let mergedAnim = prim.animation;
    const matchedJsonPrim =
      jsonPrims.find(
        (jp) =>
          (prim.pptxShapeName &&
            (jp.pptxShapeName === prim.pptxShapeName || jp.id === prim.pptxShapeName)) ||
          (prim.text &&
            jp.text &&
            jp.text.trim().slice(0, 20).toLowerCase() === prim.text.trim().slice(0, 20).toLowerCase()),
      ) || (prim.shape === 'image' ? jsonPrims.find((jp, ji) => jp.shape === 'image' && ji === pIdx) : undefined);

    if (matchedJsonPrim?.animation) {
      mergedAnim = {
        ...prim.animation,
        ...matchedJsonPrim.animation,
      };
    }

    if (prim.shape === 'image' && prim.assetPath) {
      const key = normalizeZipEntryPath(prim.assetPath).toLowerCase();
      const asset = assetByZipPathLower.get(key);
      if (asset) {
        return {
          ...prim,
          assetId: asset.id,
          assetPath: asset.assetPath || prim.assetPath,
          imageUrl: asset.url,
          animation: mergedAnim,
        };
      }
    }
    return mergedAnim !== prim.animation ? { ...prim, animation: mergedAnim } : prim;
  });
}

export async function importStandalonePptxEntries(
  pptxEntries: Record<string, Uint8Array>,
  fileName: string,
  options: {
    fallbackAspectRatio?: DocumentaryAspectRatio;
    language?: DocumentaryLanguage;
    uploadMediaFile: (file: File) => Promise<DocumentaryAsset>;
    rawPptxBytes?: Uint8Array;
  },
): Promise<DocumentaryZipImportResult> {
  const parsedPptx = parsePptxArchiveEntries(pptxEntries);
  if (parsedPptx.slides.length === 0) {
    throw new Error(`Không tìm thấy slide nào bên trong file "${fileName}".`);
  }

  const { uploadedAssets, assetByZipPathLower } = await hydratePptxArchiveAssets(
    parsedPptx,
    options.uploadMediaFile,
  );
  const lang: DocumentaryLanguage = options.language || 'vi';
  const resolvedUrlsBySceneId: Record<string, string> = {};

  const rawScenes = parsedPptx.slides.map((slide, idx) => {
    const sceneId = `pptx-slide-${idx + 1}`;
    const bgAsset = slide.backgroundImageZipPath
      ? assetByZipPathLower.get(normalizeZipEntryPath(slide.backgroundImageZipPath).toLowerCase())
      : undefined;
    const primitives = hydratePptxPrimitivesWithAssets(slide.primitives, assetByZipPathLower);
    if (bgAsset?.url) {
      resolvedUrlsBySceneId[sceneId] = bgAsset.url;
    }

    const slideTextSummary = primitives
      .map((p) => p.text)
      .filter((t): t is string => Boolean(t && t.trim()))
      .slice(0, 4)
      .join('. ');
    const narration = slide.speakerNotes || slideTextSummary || slide.title;

    return ensureTemplatePayloadDefaults(
      {
        id: sceneId,
        index: idx,
        pptxSlideId: sceneId,
        pptxSlideIndex: idx,
        pptxNativeSlide: true,
        templateId: 'custom-composition',
        title: slide.title,
        narration,
        visualBrief: slide.title,
        ...(bgAsset?.url ? { imageUrl: bgAsset.url, assetId: bgAsset.id } : {}),
        customCompositionData: {
          heading: slide.title,
          backgroundColor: slide.backgroundColor || '#FFFFFF',
          ...(slide.backgroundGradient ? { backgroundGradient: slide.backgroundGradient } : {}),
          accentColor: '#2563EB',
          pptxNativeSlide: true,
          ...(bgAsset?.url ? { imageUrl: bgAsset.url, assetId: bgAsset.id } : {}),
        },
        customPrimitives: primitives,
      },
      idx,
      lang,
    );
  });

  const timed = recalculateDocumentaryTiming(rawScenes, lang);
  const storyboard: DocumentaryStoryboard = {
    version: '1.0',
    title: parsedPptx.title || fileName.replace(/\.pptx$/i, ''),
    subtitle: `Imported from ${fileName} (${parsedPptx.slides.length} slides)`,
    topic: parsedPptx.title || fileName,
    language: lang,
    aspectRatio: parsedPptx.aspectRatio || options.fallbackAspectRatio || '16:9',
    totalDurationSec: timed.totalDurationSec,
    pptxFileName: fileName,
    sourceFormat: 'presentation-slides',
    ...(uploadedAssets.length > 0 ? { assets: uploadedAssets } : {}),
    scenes: timed.scenes,
  };

  return {
    storyboard,
    uploadedAssets,
    resolvedUrlsBySceneId,
    missingMediaItems: [],
    matchedCount: Object.keys(resolvedUrlsBySceneId).length,
    storyboardEntryName: fileName,
    ...(options.rawPptxBytes
      ? { pptxEntry: { entryName: fileName, fileName, bytes: options.rawPptxBytes } }
      : {}),
  };
}

export async function importDocumentaryZipEntries(
  entries: Record<string, Uint8Array>,
  options: {
    fallbackAspectRatio?: DocumentaryAspectRatio;
    language?: DocumentaryLanguage;
    uploadMediaFile: (file: File) => Promise<DocumentaryAsset>;
    fileName?: string;
    rawArchiveBytes?: Uint8Array;
  },
): Promise<DocumentaryZipImportResult> {
  // Handle standalone .pptx archive directly if passed in
  if (isPptxZipArchive(entries)) {
    return importStandalonePptxEntries(entries, options.fileName || 'presentation.pptx', {
      fallbackAspectRatio: options.fallbackAspectRatio,
      language: options.language,
      uploadMediaFile: options.uploadMediaFile,
      rawPptxBytes: options.rawArchiveBytes,
    });
  }

  let pptxEntry: ZipPptxEntry | undefined;
  let audioEntry: ZipAudioEntry | undefined;
  const AUDIO_MIME_BY_EXT: Record<string, string> = {
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.m4a': 'audio/mp4',
    '.ogg': 'audio/ogg',
  };

  for (const [rawName, bytes] of Object.entries(entries)) {
    const norm = normalizeZipEntryPath(rawName);
    if (!norm || norm.startsWith('__MACOSX/')) continue;
    const base = getBaseName(norm);
    if (!base || base.startsWith('.')) continue;
    const lower = norm.toLowerCase();
    if (!pptxEntry && lower.endsWith('.pptx')) {
      pptxEntry = {
        entryName: norm,
        fileName: base,
        bytes: new Uint8Array(bytes),
      };
    }
    if (!audioEntry) {
      const dot = lower.lastIndexOf('.');
      const ext = dot >= 0 ? lower.slice(dot) : '';
      if (AUDIO_MIME_BY_EXT[ext]) {
        audioEntry = {
          entryName: norm,
          fileName: base,
          mimeType: AUDIO_MIME_BY_EXT[ext],
          bytes: new Uint8Array(bytes),
        };
      }
    }
  }

  let hasStoryboardJson = false;
  for (const rawName of Object.keys(entries)) {
    const norm = normalizeZipEntryPath(rawName).toLowerCase();
    if (norm && !norm.startsWith('__macosx/') && norm.endsWith('.json')) {
      hasStoryboardJson = true;
      break;
    }
  }

  // If ZIP contains .pptx without any JSON file, parse standalone .pptx cleanly
  if (!hasStoryboardJson && pptxEntry) {
    const pptxInnerEntries = await extractFilesFromZipArchive(pptxEntry.bytes);
    const res = await importStandalonePptxEntries(pptxInnerEntries, pptxEntry.fileName, {
      fallbackAspectRatio: options.fallbackAspectRatio,
      language: options.language,
      uploadMediaFile: options.uploadMediaFile,
      rawPptxBytes: pptxEntry.bytes,
    });
    return {
      ...res,
      pptxEntry,
      ...(audioEntry ? { audioEntry } : {}),
    };
  }

  const { entryName, jsonText } = findStoryboardJsonInZipEntries(entries);
  let parsedPptx: PptxParsedArchive | null = null;
  if (pptxEntry) {
    try {
      const innerPptxEntries = await extractFilesFromZipArchive(pptxEntry.bytes);
      if (isPptxZipArchive(innerPptxEntries)) parsedPptx = parsePptxArchiveEntries(innerPptxEntries);
    } catch {
      // A ZIP may still contain usable standalone JSON and media.
    }
  }

  const mediaEntries = collectZipMediaEntries(entries, entryName);
  const parsed = parseAndValidateDocumentaryJson(jsonText, {
    fallbackAspectRatio: options.fallbackAspectRatio ?? '16:9',
    strictPayloads: true,
    availableAssetPaths: new Set(mediaEntries.map((media) => media.lowerRelative)),
    linkedPowerPoint: parsedPptx
      ? { slideCount: parsedPptx.slides.length, aspectRatio: parsedPptx.aspectRatio }
      : undefined,
  });
  if (!parsed.valid || !parsed.storyboard) {
    throw new Error(
      `File ${entryName} không hợp lệ:\n${parsed.errors.slice(0, 5).join('\n')}`,
    );
  }

  const uploadedByPath = new Map<string, DocumentaryAsset>();
  const uploadedAssets: DocumentaryAsset[] = [];

  const UPLOAD_CONCURRENCY = 4;
  for (let i = 0; i < mediaEntries.length; i += UPLOAD_CONCURRENCY) {
    const batch = mediaEntries.slice(i, i + UPLOAD_CONCURRENCY);
    const batchResults = await Promise.all(
      batch.map(async (media) => {
        const fileBytes = new Uint8Array(media.bytes);
        const fileObj = new File([fileBytes], media.basename, { type: media.mimeType });
        const uploaded = await options.uploadMediaFile(fileObj);
        const enriched: DocumentaryAsset = {
          ...uploaded,
          assetPath: media.relativeToStoryboard,
          source: 'imagegen',
        };
        return { lowerPath: media.lowerPath, enriched };
      }),
    );
    for (const item of batchResults) {
      uploadedByPath.set(item.lowerPath, item.enriched);
      uploadedAssets.push(item.enriched);
    }
  }

  let pptxAssetByZipPathLower = new Map<string, DocumentaryAsset>();
  if (parsedPptx) {
    const hydrated = await hydratePptxArchiveAssets(parsedPptx, options.uploadMediaFile);
    pptxAssetByZipPathLower = hydrated.assetByZipPathLower;
    uploadedAssets.push(...hydrated.uploadedAssets);
  }

  const resolvedUrlsBySceneId: Record<string, string> = {};
  const boardAssets = [...(parsed.storyboard.assets || [])];
  const matchedAssetIds = new Set<string>();
  let matchedCount = 0;

  const updatedScenes = parsed.storyboard.scenes.map((scene, sIdx) => {
    const matchedEntry = matchZipMediaEntryForScene(
      scene,
      parsed.storyboard!.assets,
      mediaEntries,
    );

    let nextScene = scene;

    // Also resolve image primitives from ZIP mediaEntries
    if (Array.isArray(scene.customPrimitives)) {
      const primUpdated = scene.customPrimitives.map((p) => {
        if (p.shape !== 'image' || isUsableResolvedUrl(p.imageUrl)) return p;
        const apath = p.assetPath ? normalizeZipEntryPath(p.assetPath).toLowerCase() : '';
        if (apath) {
          const hit = mediaEntries.find(
            (m) => m.lowerRelative === apath || m.lowerPath === apath || m.basename.toLowerCase() === getBaseName(apath),
          );
          if (hit) {
            const up = uploadedByPath.get(hit.lowerPath);
            if (up) {
              return { ...p, assetId: up.id, assetPath: hit.relativeToStoryboard, imageUrl: up.url };
            }
          }
        }
        return p;
      });
      nextScene = { ...nextScene, customPrimitives: primUpdated };
    }

    if (matchedEntry) {
      const uploaded = uploadedByPath.get(matchedEntry.lowerPath);
      if (uploaded) {
        matchedCount += 1;
        const origAssetId =
          nextScene.assetId ||
          nextScene.archivalPhotoData?.assetId ||
          nextScene.documentZoomData?.assetId ||
          nextScene.customCompositionData?.assetId;

        const existingIdx = boardAssets.findIndex(
          (a) =>
            (origAssetId && a.id === origAssetId) ||
            (a.assetPath &&
              normalizeZipEntryPath(a.assetPath).toLowerCase() === matchedEntry.lowerRelative),
        );
        const finalAssetId =
          existingIdx >= 0 ? boardAssets[existingIdx].id : origAssetId || uploaded.id;
        const finalAsset: DocumentaryAsset = {
          ...uploaded,
          id: finalAssetId,
          assetPath: matchedEntry.relativeToStoryboard,
          query: nextScene.imageQuery || (existingIdx >= 0 ? boardAssets[existingIdx].query : undefined),
          imagePrompt:
            nextScene.imagePrompt || (existingIdx >= 0 ? boardAssets[existingIdx].imagePrompt : undefined),
        };
        if (existingIdx >= 0) {
          boardAssets[existingIdx] = finalAsset;
        } else {
          boardAssets.push(finalAsset);
        }
        matchedAssetIds.add(finalAsset.id);

        if (finalAsset.kind !== 'video') {
          resolvedUrlsBySceneId[nextScene.id] = finalAsset.url;
        }
        nextScene = bindAssetToScene(nextScene, finalAsset, matchedEntry.relativeToStoryboard);
      }
    }

    // Merge real OOXML slide geometry/colors/embedded pictures from .pptx when available
    if (parsedPptx && parsedPptx.slides.length > 0) {
      const slideIndex = nextScene.pptxSlideIndex ?? sIdx;
      const ooxmlSlide = parsedPptx.slides[slideIndex];
      if (ooxmlSlide) {
        const bgAsset = ooxmlSlide.backgroundImageZipPath
          ? pptxAssetByZipPathLower.get(normalizeZipEntryPath(ooxmlSlide.backgroundImageZipPath).toLowerCase())
          : undefined;
        const mergedPrimitives = hydratePptxPrimitivesWithAssets(
          ooxmlSlide.primitives,
          pptxAssetByZipPathLower,
          nextScene,
        );
        const bgUrl = bgAsset?.url;
        if (bgUrl) {
          resolvedUrlsBySceneId[nextScene.id] = bgUrl;
        }
        nextScene = ensureTemplatePayloadDefaults(
          {
            ...nextScene,
            templateId: 'custom-composition',
            pptxNativeSlide: true,
            pptxSlideIndex: slideIndex,
            denseVisualContent: false,
            ...(bgUrl ? { imageUrl: bgUrl, assetId: bgAsset?.id } : {}),
            customCompositionData: {
              ...(nextScene.customCompositionData || {}),
              heading: ooxmlSlide.title || nextScene.title,
              backgroundColor: ooxmlSlide.backgroundColor || '#FFFFFF',
              ...(ooxmlSlide.backgroundGradient
                ? { backgroundGradient: ooxmlSlide.backgroundGradient }
                : {}),
              accentColor: nextScene.customCompositionData?.accentColor || '#2563EB',
              pptxNativeSlide: true,
              denseVisualContent: false,
              ...(bgUrl ? { imageUrl: bgUrl, assetId: bgAsset?.id } : {}),
            },
            customPrimitives: mergedPrimitives.length ? mergedPrimitives : nextScene.customPrimitives,
          },
          sIdx,
          parsed.storyboard!.language,
        );
      }
    }

    // Also attach matching per-slide MP4/WebM/MOV video clip inside ZIP if user exported slides as clips
    if (!nextScene.videoUrl) {
      const videoHit = mediaEntries.find((m) => {
        if (m.kind !== 'video') return false;
        const numMatch = nextScene.id.match(/(\d+)/);
        const slideNum = nextScene.pptxSlideIndex !== undefined
          ? nextScene.pptxSlideIndex + 1
          : numMatch ? Number(numMatch[1]) : sIdx + 1;
        const padded = String(slideNum).padStart(2, '0');
        const tokenRe = new RegExp(`^(?:slide|scene|sc|s)?[-_]?0*${slideNum}(?:[-_.]|$)`, 'i');
        return (
          m.stem === nextScene.id.toLowerCase() ||
          m.stem === `slide-${padded}` ||
          m.stem === `slide-${slideNum}` ||
          m.stem === `slide_${padded}` ||
          m.stem === `scene-${padded}` ||
          m.stem === `scene-${slideNum}` ||
          m.stem === padded ||
          m.stem === String(slideNum) ||
          tokenRe.test(m.stem)
        );
      });
      if (videoHit) {
        const uploadedVid = uploadedByPath.get(videoHit.lowerPath);
        if (uploadedVid) {
          nextScene = {
            ...nextScene,
            videoUrl: uploadedVid.url,
            ...(pptxEntry || isPowerPointClipFile(videoHit.basename) ? { pptxVideo: true } : { assetId: uploadedVid.id }),
            videoSyncMode: nextScene.videoSyncMode || 'fit-speed',
          };
        }
      }
    }

    return nextScene;
  });

  // Also include any uploaded assets from ZIP that were not explicitly bound to a scene
  for (const u of uploadedAssets) {
    const alreadyInBoard = boardAssets.some(
      (a) =>
        a.url === u.url ||
        (a.assetPath &&
          u.assetPath &&
          normalizeZipEntryPath(a.assetPath).toLowerCase() ===
            normalizeZipEntryPath(u.assetPath).toLowerCase()),
    );
    if (!alreadyInBoard && !matchedAssetIds.has(u.id)) {
      boardAssets.push(u);
    }
  }

  const nextBoard: DocumentaryStoryboard = {
    ...parsed.storyboard,
    ...(parsedPptx?.aspectRatio ? { aspectRatio: parsedPptx.aspectRatio } : {}),
    ...(boardAssets.length > 0 ? { assets: boardAssets } : {}),
    scenes: updatedScenes,
  };

  // Run one more pass of assetId/assetPath matching in case external URLs or boardAssets resolve more scenes
  const resolvedPass = resolveExistingAssetsForStoryboard(nextBoard, uploadedAssets);
  const mergedUrls = { ...resolvedUrlsBySceneId, ...resolvedPass.resolvedUrlsBySceneId };
  const missingMediaItems = findMissingMediaScenes(resolvedPass.storyboard, mergedUrls);

  const finalStoryboard: DocumentaryStoryboard = pptxEntry
    ? { ...resolvedPass.storyboard, pptxFileName: pptxEntry.fileName }
    : resolvedPass.storyboard;

  return {
    storyboard: finalStoryboard,
    uploadedAssets: boardAssets,
    resolvedUrlsBySceneId: mergedUrls,
    missingMediaItems,
    matchedCount: Math.max(matchedCount, Object.keys(mergedUrls).length),
    storyboardEntryName: entryName,
    ...(pptxEntry ? { pptxEntry } : {}),
    ...(audioEntry ? { audioEntry } : {}),
  };
}
