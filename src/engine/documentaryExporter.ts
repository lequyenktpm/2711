import type { SubtitleDisplayConfig } from './types';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildApiKeyHeaders, loadClientApiKeys } from '../utils/apiKeysStore';
import {
  computeSyncedVideoSeekSec,
  getDocumentarySceneFrames,
  getDocumentaryVideoUrl,
  getPowerPointStill,
  hasPowerPointVideo,
  DocumentaryAspectRatio,
  DocumentaryAsset,
  DocumentaryAssetResolveItem,
  DocumentaryCaptionTiming,
  DocumentaryScene,
  DocumentaryStoryboard,
  getSceneOverlays,
  recalculateDocumentaryTiming,
} from './documentarySchema';
import {
  DocumentaryOutroSvg,
  DocumentarySceneSvg,
  DocumentaryWatermarkSvg,
  getArchivalPhotoFrameRect,
  getDocumentaryDimensions,
  isDenseDetailScene,
} from '../components/documentary/DocumentarySvgTemplates';
import type { WatermarkOutroConfig } from './types';
import {
  ExportResolutionId,
  RESOLUTION_OPTIONS,
  resolveDimensionsForAspect,
} from './mp4Config';
import { cleanOutputTitleStem } from './outputNaming';
import {
  isHttpsToHttpLoopbackBlocked,
  synthesizeDesktopVoicevoxWav,
} from './voicevoxHelper';
import { alignKnownTextToPcmFloat, parseWavBufferToMonoFloat32 } from './forcedAligner';
import { buildSynchronizedCaptionTimings } from './documentaryCaptionSync';
import { WordTiming } from './types';

export type DocumentaryPipelineStage =
  | 'idle'
  | 'scripting'
  | 'assets'
  | 'tts'
  | 'rendering'
  | 'verifying'
  | 'done'
  | 'error'
  | 'cancelled';

export interface DocumentaryPipelineProgress {
  stage: DocumentaryPipelineStage;
  progress: number; // 0..1 overall
  stageLabel: string;
}

export interface DocumentaryExportResult {
  fileName: string;
  relativePath: string;
  savedPath: string;
  bytes: number;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  verified: boolean;
}

export class DocumentaryAbortError extends Error {
  constructor(message = 'Đã hủy quá trình tạo video.') {
    super(message);
    this.name = 'DocumentaryAbortError';
  }
}

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DocumentaryAbortError();
  }
}

export function base64ToFile(base64: string, fileName: string, mimeType = 'audio/mpeg'): File {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new File([bytes], fileName, { type: mimeType });
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Không đọc được tệp ảnh.'));
    reader.readAsDataURL(file);
  });
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read blob as data URL'));
    reader.readAsDataURL(blob);
  });
}

async function preloadImageAsDataUrl(url: string, signal?: AbortSignal): Promise<string | undefined> {
  const clean = String(url || '').trim();
  if (!clean) return undefined;
  if (clean.startsWith('data:')) return clean;
  try {
    const res = await fetch(clean, { signal, credentials: 'same-origin' });
    if (!res.ok) return undefined;
    const blob = await res.blob();
    return await blobToDataUrl(blob);
  } catch (err) {
    if (signal?.aborted) throw new DocumentaryAbortError();
    return undefined;
  }
}

async function preloadVideoHandle(
  url: string,
  signal?: AbortSignal,
): Promise<{ video: HTMLVideoElement; objectUrl: string } | undefined> {
  const clean = url.trim();
  if (!clean) return undefined;
  let objectUrl: string | undefined;
  try {
    const res = await fetch(clean, { signal, credentials: 'same-origin' });
    if (!res.ok) return undefined;
    objectUrl = URL.createObjectURL(await res.blob());
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        video.removeEventListener('loadeddata', onLoad);
        video.removeEventListener('error', onError);
      };
      const onLoad = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error('Không tải được khung hình video.'));
      };
      const timer = setTimeout(onError, 10000);
      video.addEventListener('loadeddata', onLoad);
      video.addEventListener('error', onError);
      video.src = objectUrl!;
    });
    return { video, objectUrl };
  } catch {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    if (signal?.aborted) throw new DocumentaryAbortError();
    return undefined;
  }
}

async function seekVideoToTime(video: HTMLVideoElement, targetSec: number): Promise<void> {
  const clamped = Math.max(0, Math.min(video.duration - 0.001, targetSec));
  if (!video.seeking && Math.abs(video.currentTime - clamped) < 0.00005) return;
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener('seeked', finish);
      video.removeEventListener('error', fail);
    };
    const finish = () => {
      cleanup();
      resolve();
    };
    const fail = () => {
      cleanup();
      reject(new Error(`Không đọc được khung video tại ${clamped.toFixed(3)} giây.`));
    };
    const timer = setTimeout(fail, 5000);
    video.addEventListener('seeked', finish, { once: true });
    video.addEventListener('error', fail, { once: true });
    try {
      video.currentTime = clamped;
    } catch {
      fail();
    }
  });
}

function drawCoverVideoFrame(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  contain = false,
): void {
  const vw = video.videoWidth || 1280;
  const vh = video.videoHeight || 720;
  const srcRatio = vw / vh;
  const dstRatio = dw / dh;
  if (contain) {
    const scale = Math.min(dw / vw, dh / vh);
    const fittedW = vw * scale;
    const fittedH = vh * scale;
    ctx.drawImage(video, dx + (dw - fittedW) / 2, dy + (dh - fittedH) / 2, fittedW, fittedH);
    return;
  }
  let sx = 0;
  let sy = 0;
  let sw = vw;
  let sh = vh;
  if (srcRatio > dstRatio) {
    sw = vh * dstRatio;
    sx = (vw - sw) / 2;
  } else {
    sh = vw / dstRatio;
    sy = (vh - sh) / 2;
  }
  ctx.drawImage(video, sx, sy, sw, sh, dx, dy, dw, dh);
}

export async function resolveDocumentaryAssetsApi(
  scenes: DocumentaryScene[],
  signal?: AbortSignal,
): Promise<{
  assetsBySceneId: Record<string, string>;
  assetIdsBySceneId: Record<string, string>;
  assets: DocumentaryAsset[];
  items: DocumentaryAssetResolveItem[];
}> {
  checkAborted(signal);
  const queries = scenes
    .filter((s) => {
      const existingUrl =
        s.archivalPhotoData?.imageUrl ||
        s.documentZoomData?.imageUrl ||
        s.customCompositionData?.imageUrl ||
        s.imageUrl;
      const alreadyLocal = Boolean(existingUrl && existingUrl.startsWith('/api/documentary/asset/'));
      if (alreadyLocal) return false;
      const hasExplicitMediaField = Boolean(
        s.imagePrompt ||
          s.imageQuery ||
          s.imageUrl ||
          s.archivalPhotoData?.imagePrompt ||
          s.archivalPhotoData?.imageQuery ||
          s.archivalPhotoData?.imageUrl ||
          s.documentZoomData?.imagePrompt ||
          s.documentZoomData?.imageQuery ||
          s.documentZoomData?.imageUrl ||
          s.customCompositionData?.imagePrompt ||
          s.customCompositionData?.imageQuery ||
          s.customCompositionData?.imageUrl,
      );
      return (
        hasExplicitMediaField ||
        s.templateId === 'archival-photo' ||
        s.templateId === 'document-zoom'
      );
    })
    .map((s) => ({
      sceneId: s.id,
      assetId:
        s.assetId ||
        s.archivalPhotoData?.assetId ||
        s.documentZoomData?.assetId ||
        s.customCompositionData?.assetId,
      imagePrompt:
        s.archivalPhotoData?.imagePrompt ||
        s.documentZoomData?.imagePrompt ||
        s.customCompositionData?.imagePrompt ||
        s.imagePrompt,
      query:
        s.archivalPhotoData?.imageQuery ||
        s.documentZoomData?.imageQuery ||
        s.customCompositionData?.imageQuery ||
        s.imageQuery ||
        '',
      title: s.title,
      yearLabel: s.archivalPhotoData?.yearLabel || s.documentZoomData?.dateLabel || '',
      imageUrl:
        s.archivalPhotoData?.imageUrl ||
        s.documentZoomData?.imageUrl ||
        s.customCompositionData?.imageUrl ||
        s.imageUrl,
    }));

  if (queries.length === 0) {
    return { assetsBySceneId: {}, assetIdsBySceneId: {}, assets: [], items: [] };
  }

  const res = await fetch('/api/documentary/resolve-assets', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ queries }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    assetsBySceneId?: Record<string, string>;
    assetIdsBySceneId?: Record<string, string>;
    assets?: DocumentaryAsset[];
    items?: DocumentaryAssetResolveItem[];
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `Lỗi tìm kiếm tài nguyên media (HTTP ${res.status}).`);
  }
  return {
    assetsBySceneId: data.assetsBySceneId || {},
    assetIdsBySceneId: data.assetIdsBySceneId || {},
    assets: Array.isArray(data.assets) ? data.assets : [],
    items: Array.isArray(data.items) ? data.items : [],
  };
}

export async function uploadDocumentaryAssetApi(
  file: File,
  signal?: AbortSignal,
): Promise<DocumentaryAsset> {
  checkAborted(signal);
  const timeoutCtrl = new AbortController();
  const onCallerAbort = () => timeoutCtrl.abort(signal?.reason);
  if (signal) {
    signal.addEventListener('abort', onCallerAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timeoutCtrl.abort(new Error(`Tải tệp "${file.name}" lên server quá thời gian (30s).`));
  }, 30000);

  try {
    const res = await fetch('/api/documentary/upload-asset', {
      method: 'POST',
      signal: timeoutCtrl.signal,
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
        'x-file-name': encodeURIComponent(file.name),
      },
      body: file,
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      asset?: DocumentaryAsset;
      error?: string;
    };
    if (!res.ok || !data.asset) {
      throw new Error(data.error || `Lỗi tải ảnh/video lên (HTTP ${res.status}).`);
    }
    return data.asset;
  } finally {
    clearTimeout(timer);
    if (signal) {
      signal.removeEventListener('abort', onCallerAbort);
    }
  }
}

export async function sliceDocumentaryVideoApi(
  file: File,
  signal?: AbortSignal,
): Promise<{ asset: DocumentaryAsset; durationSec: number }> {
  checkAborted(signal);
  const timeoutCtrl = new AbortController();
  const onCallerAbort = () => timeoutCtrl.abort(signal?.reason);
  if (signal) {
    signal.addEventListener('abort', onCallerAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timeoutCtrl.abort(new Error(`Tải video "${file.name}" lên server quá thời gian (60s).`));
  }, 60000);

  try {
    const res = await fetch('/api/documentary/slice-video', {
      method: 'POST',
      signal: timeoutCtrl.signal,
      headers: {
        'Content-Type': file.type || 'video/mp4',
        'x-file-name': encodeURIComponent(file.name),
      },
      body: file,
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      asset?: DocumentaryAsset;
      durationSec?: number;
      error?: string;
    };
    if (!res.ok || !data.asset) {
      throw new Error(data.error || `Lỗi xử lý video PowerPoint (HTTP ${res.status}).`);
    }
    return {
      asset: data.asset,
      durationSec: Number(data.durationSec) || 0,
    };
  } finally {
    clearTimeout(timer);
    if (signal) {
      signal.removeEventListener('abort', onCallerAbort);
    }
  }
}

function decodeBase64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function generateDocumentaryStoryboardApi(
  params: {
    topicOrSource: string;
    language: string;
    aspectRatio: DocumentaryAspectRatio;
    targetDurationMinutes: number;
  },
  signal?: AbortSignal,
): Promise<{
  storyboard: DocumentaryStoryboard;
  rawJson: string;
  modelUsed?: string;
}> {
  checkAborted(signal);
  const keys = loadClientApiKeys();
  const res = await fetch('/api/documentary/generate-storyboard', {
    method: 'POST',
    signal,
    headers: buildApiKeyHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      ...params,
      ...(keys.geminiApiKey ? { geminiApiKey: keys.geminiApiKey } : {}),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    storyboard?: DocumentaryStoryboard;
    rawJson?: string;
    modelUsed?: string;
    needsApiKey?: boolean;
    error?: string;
  };
  if (!res.ok || !data.storyboard) {
    const err = new Error(data.error || `Lỗi AI tạo Storyboard JSON (HTTP ${res.status}).`) as Error & {
      needsApiKey?: boolean;
    };
    err.needsApiKey = Boolean(data.needsApiKey);
    throw err;
  }
  return {
    storyboard: data.storyboard,
    rawJson: data.rawJson || JSON.stringify(data.storyboard, null, 2),
    modelUsed: data.modelUsed,
  };
}

export async function synthesizeSingleSceneTtsApi(
  params: {
    text: string;
    voice: string;
    provider?: string;
    rate?: number;
    lang?: string;
    voicevoxUrl?: string;
  },
  signal?: AbortSignal,
): Promise<{
  audioBase64: string;
  mimeType: string;
  durationSec: number;
  spokenDurationSec?: number;
  wordTimings?: WordTiming[];
  source?: 'desktop-voicevox' | 'server-tts';
}> {
  checkAborted(signal);
  let desktopErrMsg = '';
  const targetVoicevoxUrl = params.voicevoxUrl || 'http://127.0.0.1:50021';

  // Direct browser -> user's local Desktop VOICEVOX Engine (works even when app runs in cloud!)
  if (params.provider === 'voicevox' && typeof window !== 'undefined') {
    try {
      const desktopRes = await synthesizeDesktopVoicevoxWav({
        text: params.text,
        speakerVoice: params.voice,
        rate: typeof params.rate === 'number' ? params.rate : 1.0,
        baseUrl: targetVoicevoxUrl,
        signal,
      });
      let wordTimings: WordTiming[] | undefined;
      let spokenDurationSec = desktopRes.durationSec;
      try {
        const wavBytes = decodeBase64ToUint8Array(desktopRes.audioBase64);
        const { samples, sampleRate } = parseWavBufferToMonoFloat32(wavBytes);
        const aligned = alignKnownTextToPcmFloat(params.text, samples, sampleRate, {
          lang: params.lang || 'ja',
        });
        if (aligned.words.length > 0) {
          wordTimings = aligned.words;
          spokenDurationSec = aligned.words[aligned.words.length - 1].end;
        }
      } catch {
        // Fallback smoothly to phonetic-weighted caption sync
      }
      return {
        ...desktopRes,
        spokenDurationSec,
        wordTimings,
        source: 'desktop-voicevox',
      };
    } catch (err) {
      if (signal?.aborted) throw new DocumentaryAbortError();
      desktopErrMsg = err instanceof Error ? err.message : String(err);
    }
  }

  const keys = loadClientApiKeys();
  const res = await fetch('/api/tts/synthesize', {
    method: 'POST',
    signal,
    headers: buildApiKeyHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      text: params.text,
      provider: params.provider || 'edge',
      voice: params.voice,
      lang: params.lang || 'ja',
      rate: typeof params.rate === 'number' ? params.rate : 1.0,
      pauseSeconds: 0.16,
      ...(params.voicevoxUrl ? { voicevoxUrl: params.voicevoxUrl } : {}),
      ...(keys.elevenlabsApiKey ? { elevenLabsApiKey: keys.elevenlabsApiKey } : {}),
      ...(keys.geminiApiKey ? { geminiApiKey: keys.geminiApiKey } : {}),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    audioBase64?: string;
    mimeType?: string;
    durationSec?: number;
    spokenDurations?: number[];
    hasWordBoundaries?: boolean;
    cues?: Array<{ words?: WordTiming[]; start?: number; end?: number }>;
    error?: string;
  };
  if (!res.ok || !data.audioBase64) {
    const serverErr = data.error || `Lỗi tạo giọng đọc TTS (HTTP ${res.status}).`;
    if (desktopErrMsg) {
      const hint = isHttpsToHttpLoopbackBlocked(targetVoicevoxUrl)
        ? 'Lưu ý: Trang đang chạy qua HTTPS nên Chrome chặn gọi trực tiếp http://127.0.0.1:50021 (Private Network Access) dù bạn đã đặt CORS = all. Bạn có thể dùng URL HTTPS tunnel (ngrok/cloudflared) trỏ vào cổng 50021, chạy bản local HTTP, hoặc chuyển sang giọng Edge Neural Tiếng Nhật.'
        : 'Gợi ý: Mở VOICEVOX → 設定 → オプション → bật CORS Policy Mode = all.';
      throw new Error(
        `VOICEVOX Desktop (${targetVoicevoxUrl}): ${desktopErrMsg}. Fallback Server cũng lỗi: ${serverErr}. ${hint}`,
      );
    }
    throw new Error(serverErr);
  }
  const dur =
    typeof data.durationSec === 'number' && data.durationSec > 0.2
      ? data.durationSec
      : 4.5;

  let wordTimings: WordTiming[] | undefined =
    Array.isArray(data.cues?.[0]?.words) && data.cues![0].words!.length > 0
      ? data.cues![0].words
      : undefined;
  let spokenDurationSec =
    typeof data.spokenDurations?.[0] === 'number' && data.spokenDurations[0] > 0.15
      ? data.spokenDurations[0]
      : data.cues?.[0]?.end;

  // When TTS engine did not provide exact word boundaries, run fast offline PCM energy forced alignment
  if (!data.hasWordBoundaries && params.text.trim().length > 0) {
    try {
      const alignRes = await fetch('/api/subtitles/align', {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: data.audioBase64,
          ext: (data.mimeType || '').includes('wav') ? '.wav' : '.mp3',
          lang: params.lang || 'auto',
          referenceText: params.text,
          alignMode: 'fast-forced',
        }),
      });
      if (alignRes.ok) {
        const alignData = (await alignRes.json().catch(() => ({}))) as {
          words?: WordTiming[];
        };
        if (Array.isArray(alignData.words) && alignData.words.length > 0) {
          wordTimings = alignData.words;
          spokenDurationSec = alignData.words[alignData.words.length - 1].end;
        }
      }
    } catch {
      // Non-fatal fallback: keep TTS interpolation / weighted caption sync
    }
  }

  return {
    audioBase64: data.audioBase64,
    mimeType: data.mimeType || 'audio/mpeg',
    durationSec: Number(dur.toFixed(2)),
    spokenDurationSec,
    wordTimings,
    source: 'server-tts',
  };
}

export async function concatDocumentaryAudiosApi(
  segments: Array<{ sceneId: string; audioBase64: string; mimeType?: string }>,
  signal?: AbortSignal,
  fps?: number,
): Promise<{
  audioBase64: string;
  mimeType: string;
  totalDurationSec: number;
  sceneDurations: number[];
  spokenDurations?: number[];
}> {
  checkAborted(signal);
  const res = await fetch('/api/documentary/concat-audio', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ segments, ...(typeof fps === 'number' ? { fps } : {}) }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    audioBase64?: string;
    mimeType?: string;
    totalDurationSec?: number;
    sceneDurations?: number[];
    spokenDurations?: number[];
    error?: string;
  };
  if (!res.ok || !data.audioBase64) {
    throw new Error(data.error || `Lỗi ghép âm thanh các cảnh (HTTP ${res.status}).`);
  }
  return {
    audioBase64: data.audioBase64,
    mimeType: data.mimeType || 'audio/mpeg',
    totalDurationSec: Number((data.totalDurationSec || 0).toFixed(2)),
    sceneDurations: Array.isArray(data.sceneDurations) ? data.sceneDurations : [],
    spokenDurations: Array.isArray(data.spokenDurations) ? data.spokenDurations : undefined,
  };
}

export function buildSceneCaptionTimingsForDuration(
  narration: string,
  durationSec: number,
  aspectRatio: DocumentaryAspectRatio,
  wordTimings?: WordTiming[],
  spokenEndSec?: number,
): DocumentaryCaptionTiming[] {
  return buildSynchronizedCaptionTimings(narration, durationSec, aspectRatio, {
    wordTimings,
    spokenEndSec,
  });
}

export async function synthesizeAllDocumentaryScenesTts(
  storyboard: DocumentaryStoryboard,
  ttsOpts: { voice: string; provider: string; rate: number; voicevoxUrl?: string },
  onProgress: (doneCount: number, totalCount: number, label: string) => void,
  signal?: AbortSignal,
  fps = 30,
): Promise<{
  storyboard: DocumentaryStoryboard;
  masterAudioBase64: string;
  masterAudioMimeType: string;
}> {
  const scenes = [...storyboard.scenes];
  const segments: Array<{ sceneId: string; audioBase64: string; mimeType: string }> = [];
  const wordTimingsBySceneId: Record<string, WordTiming[] | undefined> = {};
  const spokenEndBySceneId: Record<string, number | undefined> = {};

  for (let i = 0; i < scenes.length; i++) {
    checkAborted(signal);
    const sc = scenes[i];
    onProgress(
      i,
      scenes.length,
      `Đang đọc TTS cảnh ${i + 1}/${scenes.length}: ${sc.title}...`,
    );
    const ttsRes = await synthesizeSingleSceneTtsApi(
      {
        text: sc.narration,
        voice: ttsOpts.voice,
        provider: ttsOpts.provider,
        rate: ttsOpts.rate,
        lang: storyboard.language,
        voicevoxUrl: ttsOpts.voicevoxUrl,
      },
      signal,
    );
    wordTimingsBySceneId[sc.id] = ttsRes.wordTimings;
    spokenEndBySceneId[sc.id] = ttsRes.spokenDurationSec;
    scenes[i] = {
      ...sc,
      audioBase64: ttsRes.audioBase64,
      audioMimeType: ttsRes.mimeType,
      actualAudioDurationSec: ttsRes.durationSec,
    };
    segments.push({
      sceneId: sc.id,
      audioBase64: ttsRes.audioBase64,
      mimeType: ttsRes.mimeType,
    });
  }

  checkAborted(signal);
  onProgress(scenes.length, scenes.length, 'Đang ghép audio & đồng bộ khung hình phụ đề...');
  const merged = await concatDocumentaryAudiosApi(segments, signal, fps);

  const syncedScenes = scenes.map((sc, idx) => {
    const probedDur = merged.sceneDurations[idx];
    const finalDur =
      typeof probedDur === 'number' && probedDur > 0.25
        ? probedDur
        : sc.actualAudioDurationSec || sc.durationSec;
    const rawSpoken =
      spokenEndBySceneId[sc.id] ??
      (merged.spokenDurations && typeof merged.spokenDurations[idx] === 'number'
        ? merged.spokenDurations[idx]
        : undefined);
    const captionTimings = buildSynchronizedCaptionTimings(
      sc.narration,
      finalDur,
      storyboard.aspectRatio,
      {
        wordTimings: wordTimingsBySceneId[sc.id],
        spokenEndSec: rawSpoken,
      },
    );
    return {
      ...sc,
      actualAudioDurationSec: finalDur,
      captionTimings,
    };
  });
  const timed = recalculateDocumentaryTiming(syncedScenes, storyboard.language);

  return {
    storyboard: {
      ...storyboard,
      totalDurationSec: timed.totalDurationSec,
      scenes: timed.scenes,
    },
    masterAudioBase64: merged.audioBase64,
    masterAudioMimeType: merged.mimeType,
  };
}

function renderSvgMarkupToCanvas(
  svgMarkup: string,
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opacity: number,
  preserveBackdrop = false,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      try {
        ctx.save();
        if (!preserveBackdrop) {
          ctx.fillStyle = '#0B0E14';
          ctx.fillRect(0, 0, width, height);
        }
        ctx.globalAlpha = opacity;
        ctx.drawImage(img, 0, 0, width, height);
        ctx.restore();
        URL.revokeObjectURL(url);
        resolve();
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Không thể raster hóa khung hình SVG sang Canvas.'));
    };
    img.src = url;
  });
}

export function resolveDocumentaryExportSize(
  aspectRatio: DocumentaryAspectRatio,
  resolution: ExportResolutionId,
): { width: number; height: number } {
  const resOpt =
    RESOLUTION_OPTIONS.find((r) => r.id === resolution) ??
    RESOLUTION_OPTIONS.find((r) => r.id === '720p') ??
    RESOLUTION_OPTIONS[0];
  return resolveDimensionsForAspect(resOpt.width, resOpt.height, aspectRatio);
}

export async function renderAndVerifyDocumentaryMp4(params: {
  storyboard: DocumentaryStoryboard;
  aspectRatio: DocumentaryAspectRatio;
  resolution: ExportResolutionId;
  fps: number;
  resolvedAssetsBySceneId: Record<string, string>;
  audioFile: File | null;
  showNarrationCaption?: boolean;
  captionConfig?: SubtitleDisplayConfig;
  watermarkOutro?: WatermarkOutroConfig;
  onProgress: (info: { stage: 'rendering' | 'verifying'; progress: number; stageLabel: string }) => void;
  signal?: AbortSignal;
}): Promise<DocumentaryExportResult> {
  const {
    storyboard,
    aspectRatio,
    resolution,
    fps,
    resolvedAssetsBySceneId,
    audioFile,
    showNarrationCaption = true,
    captionConfig,
    watermarkOutro,
    onProgress,
    signal,
  } = params;

  const effectiveWmOutro = watermarkOutro || storyboard.watermarkOutro;

  checkAborted(signal);
  const { width, height } = resolveDocumentaryExportSize(aspectRatio, resolution);
  const stageDims = getDocumentaryDimensions(aspectRatio);

  onProgress({
    stage: 'rendering',
    progress: 0.02,
    stageLabel: 'Đang nạp ảnh & video tư liệu vào bộ nhớ render...',
  });

  // Preload all scene images (including embedded customPrimitives images) as inlined data: URLs
  const inlinedDataUrls: Record<string, string> = {};
  const inlinedPrimImages: Record<string, string> = {};
  const inlinedStills: Record<string, string> = {};
  const handlesByUrl = new Map<string, { video: HTMLVideoElement; objectUrl: string }>();
  const videoHandles: Record<string, { video: HTMLVideoElement; objectUrl: string }> = {};
  const scaleX = width / stageDims.width;
  const scaleY = height / stageDims.height;

  const canvas = document.createElement('canvas');
  let jobId: string | undefined;
  try {
    for (const sc of storyboard.scenes) {
      checkAborted(signal);
      const stillUrl = getPowerPointStill(sc);
      if (stillUrl) {
        const still = await preloadImageAsDataUrl(stillUrl, signal);
        if (!still) throw new Error(`Không tải được ảnh PowerPoint của cảnh “${sc.title}”.`);
        inlinedStills[sc.id] = still;
        continue;
      }
      const linkedAssetId =
        sc.assetId ||
        sc.archivalPhotoData?.assetId ||
        sc.documentZoomData?.assetId ||
        sc.customCompositionData?.assetId;
      const assetFromRegistry =
        linkedAssetId && Array.isArray(storyboard.assets)
          ? storyboard.assets.find((a) => a.id === linkedAssetId)
          : undefined;
      const rawUrl =
        resolvedAssetsBySceneId[sc.id] ||
        (assetFromRegistry && assetFromRegistry.kind !== 'video' ? assetFromRegistry.url : undefined) ||
        sc.archivalPhotoData?.imageUrl ||
        sc.documentZoomData?.imageUrl ||
        sc.customCompositionData?.imageUrl ||
        sc.imageUrl;
      if (rawUrl && !hasPowerPointVideo(sc)) {
        const dataUrl = await preloadImageAsDataUrl(rawUrl, signal);
        if (dataUrl) inlinedDataUrls[sc.id] = dataUrl;
      }
      if (!hasPowerPointVideo(sc) && Array.isArray(sc.customPrimitives)) {
        for (const p of sc.customPrimitives) {
          if (p.shape === 'image' && p.imageUrl && !inlinedPrimImages[p.imageUrl]) {
            const dataUrl = await preloadImageAsDataUrl(p.imageUrl, signal);
            if (dataUrl) inlinedPrimImages[p.imageUrl] = dataUrl;
          }
        }
      }
      const rawVideoUrl = getDocumentaryVideoUrl(
        !sc.videoUrl && assetFromRegistry?.kind === 'video' ? { ...sc, videoUrl: assetFromRegistry.url } : sc,
      );
      if (rawVideoUrl) {
        const handle = handlesByUrl.get(rawVideoUrl) || await preloadVideoHandle(rawVideoUrl, signal);
        if (!handle && hasPowerPointVideo(sc)) {
          throw new Error(`Không đọc được video PowerPoint của cảnh “${sc.title}”.`);
        }
        if (handle) {
          handlesByUrl.set(rawVideoUrl, handle);
          videoHandles[sc.id] = handle;
        }
      }
    }

    // Start Server FFmpeg Render Job
    const startRes = await fetch('/api/render/start', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fps, crf: 21 }),
    });
    const startJson = (await startRes.json().catch(() => ({}))) as {
      jobId?: string;
      error?: string;
    };
    if (!startRes.ok || !startJson.jobId) {
      throw new Error(startJson.error || 'Không khởi tạo được job render FFmpeg.');
    }
    jobId = startJson.jobId;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Không khởi tạo được Canvas 2D để render khung hình.');
    }

    // Upload audio if available
    if (audioFile) {
      checkAborted(signal);
      onProgress({
        stage: 'rendering',
        progress: 0.06,
        stageLabel: 'Đang nạp track giọng đọc vào FFmpeg...',
      });
      const extMatch = audioFile.name.match(/\.[a-z0-9]+$/i);
      const audioBuf = new Uint8Array(await audioFile.arrayBuffer());
      const CHUNK_SIZE = 4 * 1024 * 1024;
      for (let off = 0; off < audioBuf.byteLength; off += CHUNK_SIZE) {
        checkAborted(signal);
        const slice = audioBuf.subarray(off, Math.min(audioBuf.byteLength, off + CHUNK_SIZE));
        const upRes = await fetch(
          `/api/render/${jobId}/audio${off > 0 ? '?append=1' : ''}`,
          {
            method: 'POST',
            signal,
            headers: {
              'Content-Type': 'application/octet-stream',
              'X-Audio-Ext': extMatch ? extMatch[0] : '.mp3',
            },
            body: slice,
          },
        );
        if (!upRes.ok) {
          throw new Error(`Không tải lên được âm thanh (HTTP ${upRes.status}).`);
        }
      }
    }

    // Build exact frame schedule matching DocumentaryComposition
    const sceneSchedule = storyboard.scenes.map((scene) => {
      const rewrittenPrimitives =
        Array.isArray(scene.customPrimitives) && scene.customPrimitives.length > 0
          ? scene.customPrimitives.map((p) =>
              p.shape === 'image' && p.imageUrl && inlinedPrimImages[p.imageUrl]
                ? { ...p, imageUrl: inlinedPrimImages[p.imageUrl] }
                : p,
            )
          : scene.customPrimitives;
      return {
        scene:
          rewrittenPrimitives !== scene.customPrimitives
            ? { ...scene, customPrimitives: rewrittenPrimitives }
            : scene,
        durationFrames: getDocumentarySceneFrames(scene, fps),
      };
    });
    const outroFrames =
      effectiveWmOutro && Number(effectiveWmOutro.outroSeconds) > 0
        ? Math.max(15, Math.round(Number(effectiveWmOutro.outroSeconds) * fps))
        : 0;
    const totalFrames =
      sceneSchedule.reduce((acc, s) => acc + s.durationFrames, 0) + outroFrames;

    const watermarkSvgMarkup =
      effectiveWmOutro?.watermarkEnabled && effectiveWmOutro.watermarkText?.trim()
        ? renderToStaticMarkup(
            React.createElement(DocumentaryWatermarkSvg, {
              config: effectiveWmOutro,
              aspectRatio,
            }),
          ).replace(
            /^<svg([^>]*)width="100%"\s+height="100%"/,
            `<svg$1width="${stageDims.width}" height="${stageDims.height}"`,
          )
        : null;

    const BATCH_MAX_BYTES = 5 * 1024 * 1024;
    let batchChunks: BlobPart[] = [];
    let batchBytes = 0;

    const flushBatch = async () => {
      if (batchChunks.length === 0) return;
      const body = new Blob(batchChunks, { type: 'application/octet-stream' });
      batchChunks = [];
      batchBytes = 0;
      const res = await fetch(`/api/render/${jobId}/frames`, {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/octet-stream' },
        body,
      });
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || `Lỗi gửi khung hình FFmpeg (HTTP ${res.status}).`);
      }
    };

    let globalFrame = 0;
    for (const item of sceneSchedule) {
      const { scene, durationFrames } = item;

      for (let localFrame = 0; localFrame < durationFrames; localFrame++) {
        checkAborted(signal);

        // Keep every scene at full opacity so adjacent slides never cross-fade or bleed through
        const opacity = 1;

        const vHandle = videoHandles[scene.id];
        const hasVideoBackdrop = Boolean(vHandle);

        const svgMarkup = renderToStaticMarkup(
          React.createElement(DocumentarySceneSvg, {
            scene,
            localFrame,
            durationFrames,
            fps,
            aspectRatio,
            language: storyboard.language,
            resolvedImageUrl: inlinedDataUrls[scene.id],
            hasVideoBackdrop,
            showNarrationCaption,
            captionConfig,
            useDrawableFallback: storyboard.visualFallbackRequired,
            powerpointStillUrl: inlinedStills[scene.id],
          }),
        );

        // Ensure SVG root declares explicit pixel dimensions matching target canvas
        const sizedSvg = svgMarkup.replace(
          /^<svg([^>]*)width="100%"\s+height="100%"/,
          `<svg$1width="${stageDims.width}" height="${stageDims.height}"`,
        );

        if (vHandle) {
          const vDuration =
            Number.isFinite(vHandle.video.duration) && vHandle.video.duration > 0.1
              ? vHandle.video.duration
              : scene.durationSec;
          const syncedSeek = computeSyncedVideoSeekSec(localFrame / fps, durationFrames / fps, {
            clipDurationSec: vDuration,
            clipStartSec: scene.videoClipStartSec,
            clipEndSec: scene.videoClipEndSec,
            syncMode: scene.videoSyncMode,
          });
          await seekVideoToTime(vHandle.video, syncedSeek.seekSec);
          ctx.save();
          ctx.fillStyle = '#0B0E14';
          ctx.fillRect(0, 0, width, height);
          ctx.globalAlpha = opacity;
          if (!hasPowerPointVideo(scene) && scene.templateId === 'archival-photo') {
            const archivalCutout = getArchivalPhotoFrameRect(
              aspectRatio,
              isDenseDetailScene(scene)
                ? 0
                : getSceneOverlays(scene).filter(
                    (ov) => typeof ov.x !== 'number' || typeof ov.y !== 'number',
                  ).length,
              scene.layoutMode,
            );
            drawCoverVideoFrame(
              ctx,
              vHandle.video,
              archivalCutout.padX * scaleX,
              archivalCutout.frameY * scaleY,
              archivalCutout.frameW * scaleX,
              archivalCutout.frameH * scaleY,
              isDenseDetailScene(scene),
            );
          } else {
            drawCoverVideoFrame(ctx, vHandle.video, 0, 0, width, height, hasPowerPointVideo(scene) || isDenseDetailScene(scene));
          }
          ctx.restore();
          await renderSvgMarkupToCanvas(sizedSvg, ctx, width, height, opacity, true);
        } else {
          await renderSvgMarkupToCanvas(sizedSvg, ctx, width, height, opacity, false);
        }

        if (watermarkSvgMarkup) {
          await renderSvgMarkupToCanvas(watermarkSvgMarkup, ctx, width, height, 1, true);
        }

        const jpegBlob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('Canvas toBlob JPEG failed'))),
            'image/jpeg',
            0.9,
          );
        });

        batchChunks.push(jpegBlob);
        batchBytes += jpegBlob.size;

        if (batchChunks.length >= 16 || batchBytes >= BATCH_MAX_BYTES) {
          await flushBatch();
        }

        globalFrame += 1;
        if (globalFrame % 6 === 0 || globalFrame === totalFrames) {
          const frac = globalFrame / totalFrames;
          onProgress({
            stage: 'rendering',
            progress: 0.08 + frac * 0.78,
            stageLabel: `Đang render cảnh ${scene.index + 1}/${sceneSchedule.length} · Khung ${globalFrame}/${totalFrames} (${Math.round(frac * 100)}%)`,
          });
        }
      }
    }

    if (outroFrames > 0 && effectiveWmOutro) {
      for (let localFrame = 0; localFrame < outroFrames; localFrame++) {
        checkAborted(signal);
        const outroMarkup = renderToStaticMarkup(
          React.createElement(DocumentaryOutroSvg, {
            config: effectiveWmOutro,
            aspectRatio,
            localFrame,
            durationFrames: outroFrames,
            title: storyboard.title,
            language: storyboard.language,
          }),
        ).replace(
          /^<svg([^>]*)width="100%"\s+height="100%"/,
          `<svg$1width="${stageDims.width}" height="${stageDims.height}"`,
        );
        await renderSvgMarkupToCanvas(outroMarkup, ctx, width, height, 1, false);
        if (watermarkSvgMarkup) {
          await renderSvgMarkupToCanvas(watermarkSvgMarkup, ctx, width, height, 1, true);
        }

        const jpegBlob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('Canvas toBlob JPEG failed'))),
            'image/jpeg',
            0.9,
          );
        });
        batchChunks.push(jpegBlob);
        batchBytes += jpegBlob.size;
        if (batchChunks.length >= 16 || batchBytes >= BATCH_MAX_BYTES) {
          await flushBatch();
        }
        globalFrame += 1;
        if (globalFrame % 6 === 0 || globalFrame === totalFrames) {
          const frac = globalFrame / totalFrames;
          onProgress({
            stage: 'rendering',
            progress: 0.08 + frac * 0.78,
            stageLabel: `Đang render Outro · Khung ${globalFrame}/${totalFrames} (${Math.round(frac * 100)}%)`,
          });
        }
      }
    }

    await flushBatch();
    checkAborted(signal);

    onProgress({
      stage: 'rendering',
      progress: 0.9,
      stageLabel: 'FFmpeg đang mã hóa H.264 + AAC MP4...',
    });

    const cleanStem = cleanOutputTitleStem(storyboard.title, 'Documentary Video');
    const companionScript = storyboard.scenes
      .map(
        (s, idx) =>
          `[${idx + 1}] ${s.startSec.toFixed(1)}s - ${s.endSec.toFixed(1)}s (${s.templateId}) · ${s.title}\n${s.narration}`,
      )
      .join('\n\n');

    const finishRes = await fetch(`/api/render/${jobId}/finish`, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: cleanStem,
        saveToDisk: true,
        sourceTab: 'Documentary Studio',
        padAudioWithSilence: Boolean(audioFile && outroFrames > 0),
        companionText: `${storyboard.title}\n${storyboard.subtitle}\n\n${companionScript}`,
      }),
    });
    const finishJson = (await finishRes.json().catch(() => ({}))) as {
      ok?: boolean;
      savedPath?: string;
      relativePath?: string;
      bytes?: number;
      error?: string;
    };
    if (!finishRes.ok || !finishJson.ok || !finishJson.relativePath) {
      throw new Error(finishJson.error || `FFmpeg không xuất được MP4 (HTTP ${finishRes.status}).`);
    }

    onProgress({
      stage: 'verifying',
      progress: 0.96,
      stageLabel: 'Đang xác minh file MP4 bằng FFprobe trên server...',
    });

    const verifyRes = await fetch('/api/documentary/verify-output', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ relativePath: finishJson.relativePath }),
    });
    const verifyJson = (await verifyRes.json().catch(() => ({}))) as {
      ok?: boolean;
      verified?: boolean;
      bytes?: number;
      durationSec?: number;
      width?: number;
      height?: number;
      hasAudio?: boolean;
      error?: string;
    };
    if (!verifyRes.ok || !verifyJson.verified) {
      throw new Error(verifyJson.error || 'Xác minh MP4 thất bại: tệp đầu ra không hợp lệ.');
    }

    onProgress({
      stage: 'verifying',
      progress: 1,
      stageLabel: 'Đã xác minh MP4 hoàn chỉnh!',
    });

    const fileName = finishJson.relativePath.split('/').pop() || `${cleanStem}.mp4`;
    return {
      fileName,
      relativePath: finishJson.relativePath,
      savedPath: finishJson.savedPath || finishJson.relativePath,
      bytes: verifyJson.bytes || finishJson.bytes || 0,
      durationSec: verifyJson.durationSec || storyboard.totalDurationSec,
      width: verifyJson.width || width,
      height: verifyJson.height || height,
      fps,
      hasAudio: Boolean(verifyJson.hasAudio ?? audioFile),
      verified: true,
    };
  } catch (err) {
    if (jobId) void fetch(`/api/render/${jobId}`, { method: 'DELETE' }).catch(() => undefined);
    if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
      throw new DocumentaryAbortError();
    }
    throw err;
  } finally {
    for (const h of handlesByUrl.values()) {
      try {
        h.video.pause();
        h.video.removeAttribute('src');
        URL.revokeObjectURL(h.objectUrl);
      } catch {
        // ignore
      }
    }
    canvas.width = 0;
    canvas.height = 0;
  }
}
