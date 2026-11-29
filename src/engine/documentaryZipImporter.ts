import {
  DocumentaryAspectRatio,
  DocumentaryAsset,
  DocumentaryAssetResolveItem,
  DocumentaryScene,
  DocumentaryStoryboard,
} from './documentarySchema';
import { parseAndValidateDocumentaryJson } from './documentaryPromptBuilder';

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

export interface DocumentaryZipImportResult {
  storyboard: DocumentaryStoryboard;
  uploadedAssets: DocumentaryAsset[];
  resolvedUrlsBySceneId: Record<string, string>;
  missingMediaItems: DocumentaryAssetResolveItem[];
  matchedCount: number;
  storyboardEntryName: string;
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

  // Prefer exact storyboard.json (root first, then shallowest path), else any non-manifest JSON
  const scored = jsonEntries
    .map((item) => {
      const lower = item.norm.toLowerCase();
      const base = getBaseName(lower);
      const depth = item.norm.split('/').length;
      let score = 100 - depth * 5;
      if (base === 'storyboard.json') score += 500;
      else if (base.includes('storyboard')) score += 200;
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

    // Also allow matching padded scene numbers if exact token matches (e.g., "scene-02" or "scene_02")
    const numMatch = cleanSceneId.match(/^(?:scene|sc|doc-scene)[-_]?(\d+)/i);
    if (numMatch) {
      const numStr = String(Number(numMatch[1]));
      const padded = numStr.padStart(2, '0');
      const tokenRe = new RegExp(`^(?:scene|sc)[-_]?0*${numStr}(?:[-_.]|$)`, 'i');
      const numHit = mediaEntries.find(
        (m) =>
          m.stem === `scene-${padded}` ||
          m.stem === `scene-${numStr}` ||
          m.stem === `scene_${padded}` ||
          m.stem === `scene_${numStr}` ||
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
    };
  }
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

  const nextScenes = board.scenes.map((scene) => {
    const existingUrl =
      scene.archivalPhotoData?.imageUrl ||
      scene.documentZoomData?.imageUrl ||
      scene.customCompositionData?.imageUrl ||
      scene.imageUrl;

    if (isUsableResolvedUrl(existingUrl)) {
      resolvedUrlsBySceneId[scene.id] = existingUrl;
      matchedCount += 1;
      return scene;
    }
    if (isUsableResolvedUrl(scene.videoUrl)) {
      matchedCount += 1;
      return scene;
    }

    const matched = findAssetForScene(scene);
    if (!matched) return scene;

    matchedCount += 1;
    if (matched.kind !== 'video') {
      resolvedUrlsBySceneId[scene.id] = matched.url;
    }
    return bindAssetToScene(scene, matched, matched.assetPath || scene.assetPath);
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

export async function importDocumentaryZipEntries(
  entries: Record<string, Uint8Array>,
  options: {
    fallbackAspectRatio?: DocumentaryAspectRatio;
    uploadMediaFile: (file: File) => Promise<DocumentaryAsset>;
  },
): Promise<DocumentaryZipImportResult> {
  const { entryName, jsonText } = findStoryboardJsonInZipEntries(entries);
  const parsed = parseAndValidateDocumentaryJson(jsonText, {
    fallbackAspectRatio: options.fallbackAspectRatio ?? '16:9',
    strictPayloads: true,
  });
  if (!parsed.valid || !parsed.storyboard) {
    throw new Error(
      `File ${entryName} không hợp lệ:\n${parsed.errors.slice(0, 5).join('\n')}`,
    );
  }

  const mediaEntries = collectZipMediaEntries(entries, entryName);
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

  const resolvedUrlsBySceneId: Record<string, string> = {};
  const boardAssets = [...(parsed.storyboard.assets || [])];
  const matchedAssetIds = new Set<string>();
  let matchedCount = 0;

  const updatedScenes = parsed.storyboard.scenes.map((scene) => {
    const matchedEntry = matchZipMediaEntryForScene(
      scene,
      parsed.storyboard!.assets,
      mediaEntries,
    );
    if (!matchedEntry) return scene;

    const uploaded = uploadedByPath.get(matchedEntry.lowerPath);
    if (!uploaded) return scene;

    matchedCount += 1;
    const origAssetId =
      scene.assetId ||
      scene.archivalPhotoData?.assetId ||
      scene.documentZoomData?.assetId ||
      scene.customCompositionData?.assetId;

    // Update or insert matching record in board.assets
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
      query: scene.imageQuery || (existingIdx >= 0 ? boardAssets[existingIdx].query : undefined),
      imagePrompt:
        scene.imagePrompt || (existingIdx >= 0 ? boardAssets[existingIdx].imagePrompt : undefined),
    };
    if (existingIdx >= 0) {
      boardAssets[existingIdx] = finalAsset;
    } else {
      boardAssets.push(finalAsset);
    }
    matchedAssetIds.add(finalAsset.id);

    if (finalAsset.kind !== 'video') {
      resolvedUrlsBySceneId[scene.id] = finalAsset.url;
    }
    return bindAssetToScene(scene, finalAsset, matchedEntry.relativeToStoryboard);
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
    ...(boardAssets.length > 0 ? { assets: boardAssets } : {}),
    scenes: updatedScenes,
  };

  // Run one more pass of assetId/assetPath matching in case external URLs or boardAssets resolve more scenes
  const resolvedPass = resolveExistingAssetsForStoryboard(nextBoard, uploadedAssets);
  const mergedUrls = { ...resolvedUrlsBySceneId, ...resolvedPass.resolvedUrlsBySceneId };
  const missingMediaItems = findMissingMediaScenes(resolvedPass.storyboard, mergedUrls);

  return {
    storyboard: resolvedPass.storyboard,
    uploadedAssets: boardAssets,
    resolvedUrlsBySceneId: mergedUrls,
    missingMediaItems,
    matchedCount: Math.max(matchedCount, Object.keys(mergedUrls).length),
    storyboardEntryName: entryName,
  };
}
