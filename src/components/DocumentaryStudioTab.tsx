import type { SubtitleDisplayConfig } from '../engine/types';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Player, PlayerRef } from '@remotion/player';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileJson,
  FileText,
  Film,
  Image as ImageIcon,
  Link2,
  Loader2,
  Maximize2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import {
  computeDocumentaryTotalFrames,
  DocumentaryComposition,
} from './documentary/DocumentaryComposition';
import { DocumentaryInlinePreviewEditor } from './documentary/DocumentaryInlinePreviewEditor';
import { FullscreenSceneEditorModal } from './documentary/FullscreenSceneEditorModal';
import {
  DocumentaryPreviewTarget,
  getDocumentaryDimensions,
} from './documentary/DocumentarySvgTemplates';
import { emitOutputUpdated } from './GlobalOutputPanel';
import { PasteButton } from './PasteButton';
import {
  autoIllustrateStoryboardScenes,
  buildExpandedImageQueries,
  isFallbackGeneratedPlateUrl,
} from '../engine/documentaryAutoIllustrate';
import {
  base64ToFile,
  buildSceneCaptionTimingsForDuration,
  concatDocumentaryAudiosApi,
  DocumentaryAbortError,
  DocumentaryExportResult,
  DocumentaryPipelineProgress,
  DocumentaryPipelineStage,
  renderAndVerifyDocumentaryMp4,
  resolveDocumentaryAssetsApi,
  sliceDocumentaryVideoApi,
  synthesizeAllDocumentaryScenesTts,
  synthesizeSingleSceneTtsApi,
  uploadDocumentaryAssetApi,
} from '../engine/documentaryExporter';
import {
  buildDocumentaryRepairPrompt,
  buildDocumentaryStoryboardPrompt,
  buildPowerPointJsonVideoPrompt,
  parseAndValidateDocumentaryJson,
} from '../engine/documentaryPromptBuilder';
import {
  assignFullVideoSegmentsToScenes,
  createStarterDocumentaryStoryboard,
  DOCUMENTARY_LANGUAGE_LIST,
  DOCUMENTARY_STORYBOARD_JSON_SCHEMA,
  DOCUMENTARY_TEMPLATE_META,
  DocumentaryAspectRatio,
  DocumentaryAsset,
  DocumentaryAssetResolveItem,
  DocumentaryCaptionTransform,
  DocumentaryLanguage,
  DocumentaryOverlayPlacement,
  DocumentaryScene,
  DocumentaryStoryboard,
  DocumentaryTemplateId,
  DocumentaryVideoSyncMode,
  ensureTemplatePayloadDefaults,
  getDocumentaryTemplateFallbackLabels,
  getSceneOverlays,
  getDocumentarySceneFrames,
  hasPowerPointVideo,
  isPowerPointClipFile,
  normalizeDocumentaryLanguage,
  recalculateDocumentaryTiming,
} from '../engine/documentarySchema';
import { getLocalizedOutroDefaults, isDefaultOutroPair } from '../engine/eduStudioEffects';
import {
  ExportResolutionId,
  RESOLUTION_OPTIONS,
} from '../engine/mp4Config';
import {
  checkRenderConcurrencyConflict,
  finishRenderTaskSlot,
  getRenderTasksSnapshot,
  startRenderTaskSlot,
  updateRenderTaskSlot,
} from '../engine/renderTaskManager';
import { fetchTtsVoicesCatalog, TtsProviderItem } from '../engine/ttsSyncHelper';
import { getEffectiveVectorCatalog } from '../engine/vectorComponentDb';
import {
  fetchDesktopVoicevoxSpeakers,
  getSamplePreviewText,
  groupVoicesByGender,
  isHttpsToHttpLoopbackBlocked,
  sortVoicesByGender,
  VOICEVOX_DEFAULT_VOICES,
} from '../engine/voicevoxHelper';
import {
  findMissingMediaScenes,
  importDocumentaryZipEntries,
  resolveExistingAssetsForStoryboard,
} from '../engine/documentaryZipImporter';
import { WatermarkCorner, WatermarkOutroConfig } from '../engine/types';
import { downloadTextAsPlainFile } from '../utils/safeFileDownload';
import { playExportCompleteSound } from '../utils/soundEffects';
import { loadPersistedSettings, updatePersistedSettings } from '../utils/studioSettingsStore';
import { extractFilesFromZipArchive } from '../utils/zipBuilder';

const INITIAL_JA_OUTRO = getLocalizedOutroDefaults('ja');
const DEFAULT_DOC_WATERMARK_OUTRO: WatermarkOutroConfig = {
  watermarkEnabled: false,
  watermarkText: '@DocumentaryStudio',
  watermarkCorner: 'bottom-right',
  watermarkOpacity: 0.65,
  outroSeconds: 0,
  outroLine1: INITIAL_JA_OUTRO.outroLine1,
  outroLine2: INITIAL_JA_OUTRO.outroLine2,
};

const STAGE_ORDER: Array<{ id: DocumentaryPipelineStage; label: string }> = [
  { id: 'scripting', label: '1. Kiểm tra Storyboard JSON' },
  { id: 'assets', label: '2. Ảnh/Video & Tài nguyên' },
  { id: 'tts', label: '3. Giọng đọc TTS & Đồng bộ' },
  { id: 'rendering', label: '4. Render Remotion + FFmpeg' },
  { id: 'verifying', label: '5. Xác minh tệp MP4 đầu ra' },
];

const DEFAULT_EDGE_VOICE_BY_DOC_LANG: Record<DocumentaryLanguage, string> = {
  ja: 'ja-JP-NanamiNeural',
  en: 'en-US-AndrewMultilingualNeural',
  vi: 'vi-VN-NamMinhNeural',
  zh: 'zh-CN-XiaoxiaoNeural',
  ko: 'ko-KR-SunHiNeural',
  fr: 'fr-FR-DeniseNeural',
  es: 'es-ES-ElviraNeural',
  de: 'de-DE-KatjaNeural',
};

function attachSceneVideo(scene: DocumentaryScene, asset: DocumentaryAsset): DocumentaryScene {
  return {
    ...scene,
    videoUrl: asset.url,
    assetId: asset.id,
    videoClipStartSec: undefined,
    videoClipEndSec: undefined,
    pptxUseEditableLayout: undefined,
    pptxVideo: scene.pptxVideo || isPowerPointClipFile(asset.name),
  };
}

function getNarrationTrackKey(board: DocumentaryStoryboard): string {
  return JSON.stringify([
    board.language,
    board.scenes.map(({ id, narration, durationSec }) => [id, narration, durationSec]),
  ]);
}

export const DocumentaryStudioTab: React.FC = () => {
  const [aspectRatio, setAspectRatio] = useState<DocumentaryAspectRatio>('16:9');
  const [resolution, setResolution] = useState<ExportResolutionId>('720p');
  const [fps, setFps] = useState<24 | 30>(30);
  const [language, setLanguage] = useState<DocumentaryLanguage>('ja');
  const [targetDurationMinutes, setTargetDurationMinutes] = useState<number>(1.0);
  const [showNarrationCaption, setShowNarrationCaption] = useState(
    () => loadPersistedSettings().documentary?.showNarrationCaption ?? true,
  );
  const [captionConfig, setCaptionConfig] = useState<SubtitleDisplayConfig>(
    () => loadPersistedSettings().documentary?.captionConfig || {},
  );
  const handleToggleCaption = (visible: boolean) => {
    setShowNarrationCaption(visible);
    updatePersistedSettings({ documentary: { showNarrationCaption: visible } });
  };
  const updateCaptionConfig = (next: SubtitleDisplayConfig) => {
    const config = { ...captionConfig, ...next };
    setCaptionConfig(config);
    updatePersistedSettings({ documentary: { captionConfig: config } });
  };

  const [topicInput, setTopicInput] = useState<string>('');
  const [sourceUrlInput, setSourceUrlInput] = useState<string>('');
  const [isImportingUrl, setIsImportingUrl] = useState<boolean>(false);

  const [storyboard, setStoryboard] = useState<DocumentaryStoryboard>(() =>
    createStarterDocumentaryStoryboard('16:9'),
  );
  const [selectedSceneId, setSelectedSceneId] = useState<string>(
    () => createStarterDocumentaryStoryboard('16:9').scenes[0]?.id || '',
  );
  const [editorSubTab, setEditorSubTab] = useState<'scenes' | 'prompt' | 'json' | 'assets'>('scenes');

  const [assets, setAssets] = useState<DocumentaryAsset[]>([]);
  const [resolvedAssetsBySceneId, setResolvedAssetsBySceneId] = useState<Record<string, string>>({});
  const [isDownloadingMedia, setIsDownloadingMedia] = useState<boolean>(false);
  const [isImportingZip, setIsImportingZip] = useState<boolean>(false);
  const [isFindingSceneMedia, setIsFindingSceneMedia] = useState<boolean>(false);
  const [mediaReportItems, setMediaReportItems] = useState<DocumentaryAssetResolveItem[]>([]);
  const [mediaActionNotice, setMediaActionNotice] = useState<string | null>(null);
  const [assetTargetSceneById, setAssetTargetSceneById] = useState<Record<string, string>>({});
  const [previewSelectedTarget, setPreviewSelectedTarget] = useState<DocumentaryPreviewTarget | null>(null);
  const [fullscreenEditorOpen, setFullscreenEditorOpen] = useState<boolean>(false);
  const [fullscreenInitialFrame, setFullscreenInitialFrame] = useState<number>(15);
  const [isAutoIllustrating, setIsAutoIllustrating] = useState<boolean>(false);
  const autoIllustrateCycleRef = useRef<number>(0);
  const uploadTargetSceneIdRef = useRef<string | null>(null);
  const [watermarkOutro, setWatermarkOutro] = useState<WatermarkOutroConfig>(() => {
    const saved = loadPersistedSettings().documentary?.watermarkOutro;
    const merged: WatermarkOutroConfig = {
      ...DEFAULT_DOC_WATERMARK_OUTRO,
      ...(saved || {}),
    };
    if (isDefaultOutroPair(merged.outroLine1, merged.outroLine2)) {
      const loc = getLocalizedOutroDefaults('ja');
      merged.outroLine1 = loc.outroLine1;
      merged.outroLine2 = loc.outroLine2;
    }
    return merged;
  });
  const handleChangeWatermarkOutro = useCallback((next: WatermarkOutroConfig) => {
    setWatermarkOutro(next);
    updatePersistedSettings({ documentary: { watermarkOutro: next } });
  }, []);

  // TTS configuration (VOICEVOX for Japanese + Edge / Google / Polly / ElevenLabs / Gemini TTS)
  const [ttsProviders, setTtsProviders] = useState<TtsProviderItem[]>([]);
  const [ttsProvider, setTtsProvider] = useState<string>('voicevox');
  const [ttsVoice, setTtsVoice] = useState<string>('3');
  const [ttsRate, setTtsRate] = useState<number>(1.0);
  const [voicevoxUrl, setVoicevoxUrl] = useState<string>('http://127.0.0.1:50021');
  const [hasVoicevoxLocal, setHasVoicevoxLocal] = useState<boolean>(false);
  const [desktopVoicevoxVoices, setDesktopVoicevoxVoices] = useState<
    Array<{ id: string; label: string; lang: string }>
  >([]);
  const [desktopVoicevoxCorsBlocked, setDesktopVoicevoxCorsBlocked] = useState<boolean>(false);
  const [isProbingDesktopVoicevox, setIsProbingDesktopVoicevox] = useState<boolean>(false);

  // Voice preview ("Nghe thử") state
  const [isPreviewingVoice, setIsPreviewingVoice] = useState<boolean>(false);
  const [isPlayingPreview, setIsPlayingPreview] = useState<boolean>(false);
  const [voicePreviewStatus, setVoicePreviewStatus] = useState<string | null>(null);
  const [voicePreviewError, setVoicePreviewError] = useState<string | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewObjectUrlRef = useRef<string | null>(null);

  // Master audio state for Remotion Player + MP4 muxing
  const [masterAudio, setMasterAudio] = useState<{ file: File; url: string; key: string } | null>(null);
  const narrationTrackKey = useMemo(() => getNarrationTrackKey(storyboard), [storyboard.language, storyboard.scenes]);
  const currentAudio = masterAudio?.key === narrationTrackKey ? masterAudio : null;
  const masterAudioFile = currentAudio?.file ?? null;
  const masterAudioUrl = currentAudio?.url ?? null;
  useEffect(() => () => {
    if (masterAudio) URL.revokeObjectURL(masterAudio.url);
  }, [masterAudio]);

  // Web AI Strict Prompt + JSON output state
  const [promptMode, setPromptMode] = useState<'storyboard-json' | 'pptx-json-video'>('storyboard-json');
  const [linkedPptxFile, setLinkedPptxFile] = useState<{ fileName: string; bytes: Uint8Array } | null>(null);
  const [isConvertingPptx, setIsConvertingPptx] = useState<boolean>(false);
  const [pptxConvertNotice, setPptxConvertNotice] = useState<string | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState<boolean>(false);
  const [copiedPptxPrompt, setCopiedPptxPrompt] = useState<boolean>(false);
  const [copiedRepairPrompt, setCopiedRepairPrompt] = useState<boolean>(false);
  const [copiedSceneImagePrompt, setCopiedSceneImagePrompt] = useState<boolean>(false);
  const [copiedSceneQuery, setCopiedSceneQuery] = useState<boolean>(false);
  const [copiedMissingKey, setCopiedMissingKey] = useState<string | null>(null);
  const [jsonDraft, setJsonDraft] = useState<string>(() =>
    JSON.stringify(createStarterDocumentaryStoryboard('16:9'), null, 2),
  );
  const [jsonValidationErrors, setJsonValidationErrors] = useState<string[]>([]);
  const [jsonValidationOk, setJsonValidationOk] = useState<boolean>(true);
  const [jsonApplyNotice, setJsonApplyNotice] = useState<string | null>(null);
  const [showSchemaModal, setShowSchemaModal] = useState<boolean>(false);

  // Pipeline state
  const [pipeline, setPipeline] = useState<DocumentaryPipelineProgress>({
    stage: 'idle',
    progress: 0,
    stageLabel: '',
  });
  const [pipelineError, setPipelineError] = useState<string | null>(null);
  const [failedStage, setFailedStage] = useState<DocumentaryPipelineStage | null>(null);
  const [exportResult, setExportResult] = useState<DocumentaryExportResult | null>(null);

  // Per-scene local media/TTS rebuild state
  const [isRebuildingScene, setIsRebuildingScene] = useState<boolean>(false);
  const [isResyncingSceneTts, setIsResyncingSceneTts] = useState<boolean>(false);
  const [sceneStatusMsg, setSceneStatusMsg] = useState<string | null>(null);

  const playerRef = useRef<PlayerRef | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const lastActionModeRef = useRef<'auto' | 'audio' | 'mp4'>('auto');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const jsonFileInputRef = useRef<HTMLInputElement | null>(null);
  const fullVideoInputRef = useRef<HTMLInputElement | null>(null);
  const jsonTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [isSlicingFullVideo, setIsSlicingFullVideo] = useState(false);
  const [pendingPresentationVideo, setPendingPresentationVideo] = useState<{ asset: DocumentaryAsset; durationSec: number } | null>(null);
  const [slideStartsText, setSlideStartsText] = useState('');
  const [slideStartsError, setSlideStartsError] = useState<string | null>(null);
  const presentationVideoRef = useRef<HTMLVideoElement | null>(null);
  const pptxConversionRef = useRef<AbortController | null>(null);

  const strictWebAiPrompt = useMemo(
    () =>
      buildDocumentaryStoryboardPrompt({
        topicOrSource: topicInput,
        language,
        aspectRatio,
        targetDurationMinutes,
      }),
    [topicInput, language, aspectRatio, targetDurationMinutes],
  );

  const powerPointVideoPrompt = useMemo(
    () =>
      buildPowerPointJsonVideoPrompt({
        topicOrSource: topicInput,
        language,
        aspectRatio,
        targetDurationMinutes,
      }),
    [topicInput, language, aspectRatio, targetDurationMinutes],
  );

  const activePromptText =
    promptMode === 'pptx-json-video' ? powerPointVideoPrompt : strictWebAiPrompt;

  const availableOverlayComponents = useMemo(() => {
    const all = getEffectiveVectorCatalog();
    const priority = all.filter(
      (c) =>
        c.variant.startsWith('bs-') ||
        c.variant.startsWith('tw-') ||
        c.variant.startsWith('sh-') ||
        c.variant.startsWith('css-') ||
        c.variant.startsWith('p168-') ||
        c.isCustom,
    );
    const others = all.filter((c) => !priority.some((p) => p.variant === c.variant));
    return [...priority, ...others];
  }, []);

  const isRunningPipeline =
    pipeline.stage === 'scripting' ||
    pipeline.stage === 'assets' ||
    pipeline.stage === 'tts' ||
    pipeline.stage === 'rendering' ||
    pipeline.stage === 'verifying';

  const probeDesktopVoicevox = useCallback(async (targetUrl: string) => {
    setIsProbingDesktopVoicevox(true);
    try {
      const res = await fetchDesktopVoicevoxSpeakers(targetUrl, 1600);
      if (res.online && res.voices.length > 0) {
        setHasVoicevoxLocal(true);
        setDesktopVoicevoxVoices(res.voices);
        setDesktopVoicevoxCorsBlocked(false);
      } else {
        setHasVoicevoxLocal(false);
        setDesktopVoicevoxVoices([]);
        setDesktopVoicevoxCorsBlocked(Boolean(res.corsBlocked));
      }
    } finally {
      setIsProbingDesktopVoicevox(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetchTtsVoicesCatalog()
      .then((cat) => {
        if (!active) return;
        setTtsProviders(cat.providers);
        setHasVoicevoxLocal(Boolean(cat.hasVoicevoxLocal));
        if (cat.voicevoxUrl) setVoicevoxUrl(cat.voicevoxUrl);
        if (!cat.hasVoicevoxLocal) {
          void probeDesktopVoicevox(cat.voicevoxUrl || 'http://127.0.0.1:50021');
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [probeDesktopVoicevox]);

  const stopVoicePreview = useCallback(() => {
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current = null;
    }
    if (previewObjectUrlRef.current) {
      URL.revokeObjectURL(previewObjectUrlRef.current);
      previewObjectUrlRef.current = null;
    }
    setIsPlayingPreview(false);
  }, []);

  const handlePreviewSelectedVoice = useCallback(async () => {
    if (isPlayingPreview) {
      stopVoicePreview();
      return;
    }
    setIsPreviewingVoice(true);
    setVoicePreviewError(null);
    setVoicePreviewStatus(null);
    try {
      const sampleText = getSamplePreviewText(language);
      const res = await synthesizeSingleSceneTtsApi({
        text: sampleText,
        voice: ttsVoice,
        provider: ttsProvider,
        rate: ttsRate,
        lang: language,
        voicevoxUrl: ttsProvider === 'voicevox' ? voicevoxUrl : undefined,
      });
      const file = base64ToFile(
        res.audioBase64,
        `voice-preview.${res.mimeType.includes('wav') ? 'wav' : 'mp3'}`,
        res.mimeType,
      );
      stopVoicePreview();
      const objUrl = URL.createObjectURL(file);
      previewObjectUrlRef.current = objUrl;
      const audio = new Audio(objUrl);
      previewAudioRef.current = audio;
      audio.onended = () => setIsPlayingPreview(false);
      audio.onerror = () => setIsPlayingPreview(false);
      setIsPlayingPreview(true);
      await audio.play().catch(() => {
        setIsPlayingPreview(false);
      });
      setVoicePreviewStatus(
        res.source === 'desktop-voicevox'
          ? `Đang phát từ VOICEVOX Desktop (${res.durationSec.toFixed(1)}s)`
          : `Đang phát mẫu giọng (${res.durationSec.toFixed(1)}s)`,
      );
    } catch (err) {
      setVoicePreviewError(err instanceof Error ? err.message : 'Không nghe thử được giọng đọc.');
    } finally {
      setIsPreviewingVoice(false);
    }
  }, [isPlayingPreview, language, stopVoicePreview, ttsProvider, ttsRate, ttsVoice, voicevoxUrl]);

  const handleLanguageChange = useCallback(
    (nextLangRaw: string) => {
      const nextLang = normalizeDocumentaryLanguage(nextLangRaw);
      setLanguage(nextLang);
      setStoryboard((p) => ({ ...p, language: nextLang }));
      setWatermarkOutro((prev) => {
        if (!isDefaultOutroPair(prev.outroLine1, prev.outroLine2)) return prev;
        const localized = getLocalizedOutroDefaults(nextLang);
        const updated = {
          ...prev,
          outroLine1: localized.outroLine1,
          outroLine2: localized.outroLine2,
        };
        updatePersistedSettings({ documentary: { watermarkOutro: updated } });
        return updated;
      });
      if (nextLang !== 'ja' && ttsProvider === 'voicevox') {
        setTtsProvider('edge');
        setTtsVoice(DEFAULT_EDGE_VOICE_BY_DOC_LANG[nextLang]);
      } else if (ttsProvider === 'edge') {
        setTtsVoice(DEFAULT_EDGE_VOICE_BY_DOC_LANG[nextLang]);
      } else if (ttsProvider === 'google') {
        setTtsVoice(nextLang === 'zh' ? 'zh-CN' : nextLang);
      } else if (nextLang === 'ja' && ttsProvider === 'voicevox') {
        setTtsVoice((v) => (/^\d{1,5}$/.test(v) ? v : '3'));
      }
    },
    [ttsProvider],
  );

  useEffect(() => {
    setJsonDraft(JSON.stringify(storyboard, null, 2));
  }, [storyboard]);

  useEffect(() => {
    return () => {
      if (masterAudioUrl) URL.revokeObjectURL(masterAudioUrl);
      stopVoicePreview();
    };
  }, [masterAudioUrl, stopVoicePreview]);

  const activeProviderVoices = useMemo(() => {
    if (ttsProvider === 'voicevox' && desktopVoicevoxVoices.length > 0) {
      return sortVoicesByGender(desktopVoicevoxVoices);
    }
    const found = ttsProviders.find((p) => p.id === ttsProvider);
    if (found && found.voices.length > 0) return sortVoicesByGender(found.voices);
    if (ttsProvider === 'voicevox') {
      return sortVoicesByGender(VOICEVOX_DEFAULT_VOICES);
    }
    return sortVoicesByGender([
      { id: 'ja-JP-NanamiNeural', label: '[Nữ] Nanami (日本語 · Tự nhiên)', lang: 'ja-JP' },
      { id: 'ja-JP-KeitaNeural', label: '[Nam] Keita (日本語 · Trầm ổn)', lang: 'ja-JP' },
      { id: 'en-US-AndrewMultilingualNeural', label: '[Nam] Andrew Multilingual (Edge)', lang: 'multi' },
      { id: 'vi-VN-NamMinhNeural', label: '[Nam] Nam Minh (Tiếng Việt)', lang: 'vi-VN' },
    ]);
  }, [desktopVoicevoxVoices, ttsProviders, ttsProvider]);

  const groupedProviderVoices = useMemo(
    () => groupVoicesByGender(activeProviderVoices),
    [activeProviderVoices],
  );

  const selectedScene = useMemo(() => {
    return (
      storyboard.scenes.find((s) => s.id === selectedSceneId) ||
      storyboard.scenes[0] ||
      null
    );
  }, [storyboard.scenes, selectedSceneId]);

  const stageDims = useMemo(() => getDocumentaryDimensions(aspectRatio), [aspectRatio]);
  const totalFrames = useMemo(
    () => computeDocumentaryTotalFrames(storyboard, fps, watermarkOutro),
    [storyboard, fps, watermarkOutro],
  );

  const replaceMasterAudio = useCallback((base64: string, mimeType: string, board: DocumentaryStoryboard) => {
    const ext = mimeType.includes('wav') ? 'wav' : 'mp3';
    const file = base64ToFile(base64, `${board.title || 'documentary-narration'}.${ext}`, mimeType);
    setMasterAudio({ file, url: URL.createObjectURL(file), key: getNarrationTrackKey(board) });
    return file;
  }, []);

  const mergeAssetsIntoStoryboard = useCallback(
    (
      board: DocumentaryStoryboard,
      newAssets: DocumentaryAsset[],
      urlsBySceneId: Record<string, string>,
      idsBySceneId: Record<string, string>,
    ): DocumentaryStoryboard => {
      const existingAssets = Array.isArray(board.assets) ? board.assets : [];
      const assetMap = new Map<string, DocumentaryAsset>();
      for (const a of existingAssets) assetMap.set(a.id, a);
      for (const a of newAssets) assetMap.set(a.id, a);
      const mergedAssets = Array.from(assetMap.values());

      return {
        ...board,
        ...(mergedAssets.length > 0 ? { assets: mergedAssets } : {}),
        scenes: board.scenes.map((s) => {
          const url = urlsBySceneId[s.id];
          const assetId = idsBySceneId[s.id] || s.assetId;
          if (!url && !assetId) return s;
          return {
            ...s,
            ...(assetId ? { assetId } : {}),
            ...(url && !s.imageUrl ? { imageUrl: url } : {}),
            archivalPhotoData:
              s.templateId === 'archival-photo' || s.archivalPhotoData
                ? {
                    ...(s.archivalPhotoData || { title: s.title, caption: s.visualBrief }),
                    ...(url && !s.archivalPhotoData?.imageUrl ? { imageUrl: url } : {}),
                    ...(assetId ? { assetId } : {}),
                  }
                : undefined,
            documentZoomData: s.documentZoomData
              ? {
                  ...s.documentZoomData,
                  ...(url && !s.documentZoomData.imageUrl ? { imageUrl: url } : {}),
                  ...(assetId ? { assetId } : {}),
                }
              : undefined,
            customCompositionData:
              s.templateId === 'custom-composition' || s.customCompositionData
                ? {
                    ...(s.customCompositionData || {}),
                    ...(url && !s.customCompositionData?.imageUrl ? { imageUrl: url } : {}),
                    ...(assetId ? { assetId } : {}),
                  }
                : undefined,
          };
        }),
      };
    },
    [],
  );

  const updateStoryboardTimed = useCallback(
    (updater: (prev: DocumentaryStoryboard) => DocumentaryStoryboard) => {
      setStoryboard((prev) => {
        const draft = updater(prev);
        const previousById = new Map(prev.scenes.map((scene) => [scene.id, scene]));
        const timed = recalculateDocumentaryTiming(draft.scenes.map((scene) => {
          const previous = previousById.get(scene.id);
          return previous && previous.narration !== scene.narration
            ? { ...scene, actualAudioDurationSec: undefined, audioBase64: undefined, audioMimeType: undefined, captionTimings: undefined }
            : scene;
        }), draft.language);
        return {
          ...draft,
          aspectRatio,
          totalDurationSec: timed.totalDurationSec,
          scenes: timed.scenes,
        };
      });
    },
    [aspectRatio],
  );

  const handleSelectScene = useCallback(
    (scene: DocumentaryScene) => {
      setSelectedSceneId(scene.id);
      if (playerRef.current) {
        const frame = Math.max(0, Math.round(scene.startSec * fps + 1e-8));
        playerRef.current.seekTo(frame);
      }
    },
    [fps],
  );

  const handleImportFromUrl = async () => {
    const cleanUrl = sourceUrlInput.trim();
    if (!cleanUrl) return;
    setIsImportingUrl(true);
    setPipelineError(null);
    try {
      const res = await fetch('/api/scraper/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: cleanUrl }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        title?: string;
        text?: string;
        error?: string;
      };
      if (!res.ok || !data.text) {
        throw new Error(data.error || 'Không trích xuất được nội dung từ URL.');
      }
      const combined = data.title ? `${data.title}\n\n${data.text}` : data.text;
      setTopicInput(combined.slice(0, 12000));
    } catch (err) {
      setPipelineError(err instanceof Error ? err.message : 'Lỗi đọc bài viết từ URL.');
    } finally {
      setIsImportingUrl(false);
    }
  };

  const handleUploadMedia = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setPipelineError(null);
    const targetSceneId = uploadTargetSceneIdRef.current || selectedScene?.id || null;
    uploadTargetSceneIdRef.current = null;
    const targetScene =
      storyboard.scenes.find((s) => s.id === targetSceneId) || selectedScene;

    const uploaded: DocumentaryAsset[] = [];
    for (const file of Array.from(files)) {
      try {
        const asset = await uploadDocumentaryAssetApi(file);
        uploaded.push(asset);
      } catch (err) {
        setPipelineError(err instanceof Error ? err.message : `Lỗi upload ${file.name}`);
      }
    }
    if (uploaded.length > 0) {
      setAssets((prev) => [...uploaded, ...prev]);
      if (targetScene) {
        const first = uploaded[0];
        if (first.kind === 'video') {
          updateStoryboardTimed((prev) => {
            const withAssets = mergeAssetsIntoStoryboard(prev, uploaded, {}, { [targetScene.id]: first.id });
            return {
              ...withAssets,
              scenes: withAssets.scenes.map((s) =>
                s.id === targetScene.id ? attachSceneVideo(s, first) : s,
              ),
            };
          });
          setMediaReportItems((prev) =>
            prev.map((it) =>
              it.sceneId === targetScene.id
                ? { ...it, status: 'downloaded', source: 'upload', assetId: first.id, url: first.url, error: undefined }
                : it,
            ),
          );
          setSceneStatusMsg(`Đã lưu asset (${first.id}) & gắn video "${first.name}" vào Cảnh ${targetScene.index + 1}.`);
        } else {
          setResolvedAssetsBySceneId((prev) => ({ ...prev, [targetScene.id]: first.url }));
          updateStoryboardTimed((prev) => {
            const withAssets = mergeAssetsIntoStoryboard(prev, uploaded, {}, {});
            return {
              ...withAssets,
              scenes: withAssets.scenes.map((s) => {
                if (s.id !== targetScene.id) return s;
                if (s.templateId === 'archival-photo') {
                  return {
                    ...s,
                    assetId: first.id,
                    imageUrl: first.url,
                    archivalPhotoData: {
                      ...(s.archivalPhotoData || { title: s.title, caption: s.visualBrief }),
                      assetId: first.id,
                      imageUrl: first.url,
                      sourceCredit: first.name,
                    },
                  };
                }
                if (s.templateId === 'custom-composition') {
                  return {
                    ...s,
                    assetId: first.id,
                    imageUrl: first.url,
                    customCompositionData: {
                      ...(s.customCompositionData || {}),
                      assetId: first.id,
                      imageUrl: first.url,
                    },
                  };
                }
                return {
                  ...s,
                  assetId: first.id,
                  imageUrl: first.url,
                  documentZoomData: s.documentZoomData
                    ? { ...s.documentZoomData, assetId: first.id, imageUrl: first.url }
                    : undefined,
                };
              }),
            };
          });
          setMediaReportItems((prev) =>
            prev.map((it) =>
              it.sceneId === targetScene.id
                ? { ...it, status: 'downloaded', source: 'upload', assetId: first.id, url: first.url, error: undefined }
                : it,
            ),
          );
          setSceneStatusMsg(`Đã lưu asset (${first.id}) & gắn ảnh "${first.name}" vào Cảnh ${targetScene.index + 1}.`);
        }
      } else {
        updateStoryboardTimed((prev) => mergeAssetsIntoStoryboard(prev, uploaded, {}, {}));
      }
    }
  };

  const assignAssetToScene = (asset: DocumentaryAsset, explicitSceneId?: string) => {
    const targetScene =
      (explicitSceneId ? storyboard.scenes.find((s) => s.id === explicitSceneId) : undefined) ||
      selectedScene;
    if (!targetScene) return;
    if (asset.kind === 'video') {
      updateStoryboardTimed((prev) => {
        const withAssets = mergeAssetsIntoStoryboard(prev, [asset], {}, { [targetScene.id]: asset.id });
        return {
          ...withAssets,
          scenes: withAssets.scenes.map((s) =>
            s.id === targetScene.id ? attachSceneVideo(s, asset) : s,
          ),
        };
      });
      setSelectedSceneId(targetScene.id);
      setSceneStatusMsg(`Đã gắn assetId "${asset.id}" (video "${asset.name}") vào Cảnh ${targetScene.index + 1}.`);
      return;
    }
    setResolvedAssetsBySceneId((prev) => ({ ...prev, [targetScene.id]: asset.url }));
    updateStoryboardTimed((prev) => {
      const L = getDocumentaryTemplateFallbackLabels(prev.language);
      const withAssets = mergeAssetsIntoStoryboard(prev, [asset], {}, {});
      return {
        ...withAssets,
        scenes: withAssets.scenes.map((s) => {
          if (s.id !== targetScene.id) return s;
          if (s.templateId === 'archival-photo') {
            return {
              ...s,
              assetId: asset.id,
              imageUrl: asset.url,
              archivalPhotoData: {
                ...(s.archivalPhotoData || { title: s.title, caption: s.visualBrief }),
                assetId: asset.id,
                imageUrl: asset.url,
                sourceCredit: asset.credit || asset.name,
              },
            };
          }
          if (s.templateId === 'document-zoom') {
            return {
              ...s,
              assetId: asset.id,
              imageUrl: asset.url,
              documentZoomData: {
                ...(s.documentZoomData || {
                  documentTitle: s.title,
                  archiveRef: L.eraLabel,
                  dateLabel: '',
                  excerptLines: [s.narration],
                  highlightText: s.narration.slice(0, 40),
                }),
                assetId: asset.id,
                imageUrl: asset.url,
              },
            };
          }
          if (s.templateId === 'custom-composition') {
            return {
              ...s,
              assetId: asset.id,
              imageUrl: asset.url,
              customCompositionData: {
                ...(s.customCompositionData || {}),
                assetId: asset.id,
                imageUrl: asset.url,
              },
            };
          }
          return {
            ...s,
            assetId: asset.id,
            imageUrl: asset.url,
            templateId: 'archival-photo',
            archivalPhotoData: {
              title: s.title,
              caption: s.narration.slice(0, 120),
              yearLabel: L.attachedMediaLabel,
              sourceCredit: asset.credit || asset.name,
              assetId: asset.id,
              imagePrompt: s.imagePrompt,
              imageQuery: s.imageQuery,
              imageUrl: asset.url,
              kenBurnsDirection: 'zoom-in',
              sepiaTone: true,
            },
          };
        }),
      };
    });
    setSelectedSceneId(targetScene.id);
    setSceneStatusMsg(`Đã gắn assetId "${asset.id}" ("${asset.name}") vào Cảnh ${targetScene.index + 1}.`);
  };

  const handleCancelPipeline = () => {
    abortControllerRef.current?.abort();
  };

  // Full End-to-End Automated Pipeline ("Tạo video tự động" using Web-AI / JSON Storyboard)
  const runAutomatedPipeline = async (startFromStage: DocumentaryPipelineStage = 'assets') => {
    const conflict = checkRenderConcurrencyConflict(getRenderTasksSnapshot(), 'documentary');
    if (conflict) {
      setPipelineError(conflict.message);
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    lastActionModeRef.current = 'auto';
    setPipelineError(null);
    setFailedStage(null);
    setExportResult(null);

    let currentStage: DocumentaryPipelineStage = startFromStage === 'scripting' ? 'assets' : startFromStage;
    let workingStoryboard = storyboard;
    let workingAssetMap = { ...resolvedAssetsBySceneId };
    let workingAudioFile = masterAudioFile;

    startRenderTaskSlot('documentary', {
      kind: 'render',
      title: workingStoryboard.title || topicInput.trim().slice(0, 48),
      stageLabel: 'Khởi động quy trình Documentary Studio...',
      progress: 0.04,
      onAbort: () => controller.abort(),
    });

    try {
      // Stage 1: Validate currently loaded/imported JSON Storyboard
      if (!workingStoryboard || workingStoryboard.scenes.length === 0) {
        throw new Error('Storyboard hiện tại chưa có cảnh nào. Hãy dán JSON từ Web AI hoặc thêm cảnh trước.');
      }
      setPipeline({
        stage: 'scripting',
        progress: 0.1,
        stageLabel: `Đã xác nhận Storyboard JSON (${workingStoryboard.scenes.length} cảnh · ngôn ngữ ${workingStoryboard.language})`,
      });

      // Stage 2: Resolve Archival Assets
      if (startFromStage === 'scripting' || startFromStage === 'assets') {
        currentStage = 'assets';
        setPipeline({
          stage: 'assets',
          progress: 0.22,
          stageLabel: 'Đang tìm & nạp ảnh tư liệu cho các cảnh...',
        });
        updateRenderTaskSlot('documentary', {
          progress: 0.22,
          stageLabel: 'Đang nạp ảnh tư liệu...',
        });

        const assetRes = await resolveDocumentaryAssetsApi(
          workingStoryboard.scenes,
          controller.signal,
        );
        if (assetRes.assets.length > 0) {
          setAssets((prev) => [...assetRes.assets, ...prev]);
        }
        if (assetRes.items.length > 0) {
          setMediaReportItems(assetRes.items);
        }
        workingAssetMap = { ...workingAssetMap, ...assetRes.assetsBySceneId };
        setResolvedAssetsBySceneId(workingAssetMap);

        workingStoryboard = mergeAssetsIntoStoryboard(
          workingStoryboard,
          assetRes.assets,
          workingAssetMap,
          assetRes.assetIdsBySceneId,
        );
        setStoryboard(workingStoryboard);
      }

      // Stage 3: TTS Narration + Exact Duration Timing Sync
      if (
        startFromStage === 'scripting' ||
        startFromStage === 'assets' ||
        startFromStage === 'tts'
      ) {
        currentStage = 'tts';
        setPipeline({
          stage: 'tts',
          progress: 0.34,
          stageLabel: 'Đang tạo giọng đọc TTS từng cảnh...',
        });
        updateRenderTaskSlot('documentary', {
          status: 'synthesizing',
          progress: 0.34,
          stageLabel: 'Đang tạo giọng đọc TTS...',
        });

        const ttsResult = await synthesizeAllDocumentaryScenesTts(
          workingStoryboard,
          {
            voice: ttsVoice,
            provider: ttsProvider,
            rate: ttsRate,
            voicevoxUrl: ttsProvider === 'voicevox' ? voicevoxUrl : undefined,
          },
          (doneCount, totalCount, label) => {
            const frac = totalCount > 0 ? doneCount / totalCount : 0;
            const overall = 0.34 + frac * 0.24;
            setPipeline({ stage: 'tts', progress: overall, stageLabel: label });
            updateRenderTaskSlot('documentary', { progress: overall, stageLabel: label });
          },
          controller.signal,
          fps,
        );

        workingStoryboard = ttsResult.storyboard;
        setStoryboard(workingStoryboard);
        workingAudioFile = replaceMasterAudio(
          ttsResult.masterAudioBase64,
          ttsResult.masterAudioMimeType,
          workingStoryboard,
        );
      }

      // Stage 4 & 5: Render Remotion SVG + Video Frames + FFmpeg Encode + FFprobe Verify
      currentStage = 'rendering';
      updateRenderTaskSlot('documentary', {
        status: 'rendering',
        progress: 0.6,
        stageLabel: 'Đang render khung hình Remotion SVG & FFmpeg...',
      });

      const finalResult = await renderAndVerifyDocumentaryMp4({
        storyboard: workingStoryboard,
        aspectRatio,
        resolution,
        fps,
        resolvedAssetsBySceneId: workingAssetMap,
        audioFile: workingAudioFile,
        showNarrationCaption,
        captionConfig,
        watermarkOutro,
        onProgress: (info) => {
          currentStage = info.stage;
          const overall = 0.6 + info.progress * 0.4;
          setPipeline({
            stage: info.stage,
            progress: overall,
            stageLabel: info.stageLabel,
          });
          updateRenderTaskSlot('documentary', {
            progress: overall,
            stageLabel: info.stageLabel,
          });
        },
        signal: controller.signal,
      });

      setExportResult(finalResult);
      setPipeline({
        stage: 'done',
        progress: 1,
        stageLabel: `Hoàn tất & đã xác minh MP4 (${finalResult.width}×${finalResult.height}, ${finalResult.durationSec.toFixed(1)}s)`,
      });
      finishRenderTaskSlot('documentary', {
        status: 'done',
        stageLabel: 'Đã xuất & xác minh MP4 Documentary Studio!',
      });
      emitOutputUpdated({
        relativePath: finalResult.relativePath,
        sourceTab: 'Documentary Studio',
      });
      playExportCompleteSound();
    } catch (err) {
      if (err instanceof DocumentaryAbortError || controller.signal.aborted) {
        setPipeline({
          stage: 'cancelled',
          progress: 0,
          stageLabel: 'Đã hủy quy trình tạo video.',
        });
        finishRenderTaskSlot('documentary', {
          status: 'aborted',
          stageLabel: 'Đã hủy.',
        });
        return;
      }
      const message = err instanceof Error ? err.message : 'Lỗi không xác định khi tạo video.';
      setFailedStage(currentStage);
      setPipelineError(message);
      setPipeline({
        stage: 'error',
        progress: 0,
        stageLabel: `Lỗi ở bước "${currentStage}"`,
      });
      finishRenderTaskSlot('documentary', {
        status: 'error',
        error: message,
      });
    } finally {
      abortControllerRef.current = null;
    }
  };

  // Synthesize TTS Audio for all scenes & calibrate timing BEFORE rendering video
  const handleRenderAudioOnly = async () => {
    const conflict = checkRenderConcurrencyConflict(getRenderTasksSnapshot(), 'documentary');
    if (conflict) {
      setPipelineError(conflict.message);
      return;
    }
    if (!storyboard || storyboard.scenes.length === 0) {
      setPipelineError('Storyboard hiện tại chưa có cảnh nào để tạo giọng đọc.');
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    lastActionModeRef.current = 'audio';
    setPipelineError(null);
    setFailedStage(null);

    startRenderTaskSlot('documentary', {
      kind: 'render',
      title: storyboard.title,
      stageLabel: 'Đang tạo Audio TTS toàn bộ cảnh...',
      progress: 0.08,
      onAbort: () => controller.abort(),
    });
    setPipeline({
      stage: 'tts',
      progress: 0.08,
      stageLabel: 'Đang tổng hợp giọng đọc TTS cho từng cảnh...',
    });

    try {
      const ttsResult = await synthesizeAllDocumentaryScenesTts(
        storyboard,
        {
          voice: ttsVoice,
          provider: ttsProvider,
          rate: ttsRate,
          voicevoxUrl: ttsProvider === 'voicevox' ? voicevoxUrl : undefined,
        },
        (doneCount, totalCount, label) => {
          const frac = totalCount > 0 ? doneCount / totalCount : 0;
          const p = 0.1 + frac * 0.85;
          setPipeline({ stage: 'tts', progress: p, stageLabel: label });
          updateRenderTaskSlot('documentary', {
            status: 'synthesizing',
            progress: p,
            stageLabel: label,
          });
        },
        controller.signal,
        fps,
      );

      setStoryboard(ttsResult.storyboard);
      replaceMasterAudio(
        ttsResult.masterAudioBase64,
        ttsResult.masterAudioMimeType,
        ttsResult.storyboard,
      );
      setPipeline({
        stage: 'done',
        progress: 1,
        stageLabel: `Đã tạo Audio TTS xong (${ttsResult.storyboard.totalDurationSec.toFixed(1)}s · ${ttsRate}x) — Nghe thử hoặc bấm Render MP4.`,
      });
      finishRenderTaskSlot('documentary', {
        status: 'done',
        stageLabel: 'Đã tạo Audio TTS xong!',
      });
    } catch (err) {
      if (err instanceof DocumentaryAbortError || controller.signal.aborted) {
        setPipeline({ stage: 'cancelled', progress: 0, stageLabel: 'Đã hủy tạo Audio TTS.' });
        finishRenderTaskSlot('documentary', { status: 'aborted' });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Lỗi tổng hợp Audio TTS.';
      setFailedStage('tts');
      setPipelineError(msg);
      setPipeline({ stage: 'error', progress: 0, stageLabel: msg });
      finishRenderTaskSlot('documentary', { status: 'error', error: msg });
    } finally {
      abortControllerRef.current = null;
    }
  };

  // Manual Render MP4 from current edited Storyboard (without regenerating AI script)
  const handleManualRenderMp4 = async () => {
    const conflict = checkRenderConcurrencyConflict(getRenderTasksSnapshot(), 'documentary');
    if (conflict) {
      setPipelineError(conflict.message);
      return;
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;
    lastActionModeRef.current = 'mp4';
    setPipelineError(null);
    setFailedStage(null);
    setExportResult(null);

    startRenderTaskSlot('documentary', {
      kind: 'render',
      title: storyboard.title,
      stageLabel: 'Đang chuẩn bị render MP4...',
      progress: 0.05,
      onAbort: () => controller.abort(),
    });

    try {
      let workingStoryboard = storyboard;
      let workingAudioFile = masterAudioFile;

      if (!workingAudioFile) {
        setPipeline({
          stage: 'tts',
          progress: 0.1,
          stageLabel: 'Chưa có track âm thanh — đang tổng hợp TTS trước khi render...',
        });
        const ttsResult = await synthesizeAllDocumentaryScenesTts(
          workingStoryboard,
          {
            voice: ttsVoice,
            provider: ttsProvider,
            rate: ttsRate,
            voicevoxUrl: ttsProvider === 'voicevox' ? voicevoxUrl : undefined,
          },
          (doneCount, totalCount, label) => {
            const frac = totalCount > 0 ? doneCount / totalCount : 0;
            setPipeline({ stage: 'tts', progress: 0.1 + frac * 0.3, stageLabel: label });
          },
          controller.signal,
          fps,
        );
        workingStoryboard = ttsResult.storyboard;
        setStoryboard(workingStoryboard);
        workingAudioFile = replaceMasterAudio(
          ttsResult.masterAudioBase64,
          ttsResult.masterAudioMimeType,
          workingStoryboard,
        );
      }

      const finalResult = await renderAndVerifyDocumentaryMp4({
        storyboard: workingStoryboard,
        aspectRatio,
        resolution,
        fps,
        resolvedAssetsBySceneId,
        audioFile: workingAudioFile,
        showNarrationCaption,
        captionConfig,
        watermarkOutro,
        onProgress: (info) => {
          setPipeline({
            stage: info.stage,
            progress: 0.4 + info.progress * 0.6,
            stageLabel: info.stageLabel,
          });
          updateRenderTaskSlot('documentary', {
            progress: 0.4 + info.progress * 0.6,
            stageLabel: info.stageLabel,
          });
        },
        signal: controller.signal,
      });

      setExportResult(finalResult);
      setPipeline({
        stage: 'done',
        progress: 1,
        stageLabel: `Đã xuất & xác minh MP4 (${finalResult.width}×${finalResult.height}, ${finalResult.durationSec.toFixed(1)}s)`,
      });
      finishRenderTaskSlot('documentary', {
        status: 'done',
        stageLabel: 'Render MP4 thành công!',
      });
      emitOutputUpdated({
        relativePath: finalResult.relativePath,
        sourceTab: 'Documentary Studio',
      });
      playExportCompleteSound();
    } catch (err) {
      if (err instanceof DocumentaryAbortError || controller.signal.aborted) {
        setPipeline({ stage: 'cancelled', progress: 0, stageLabel: 'Đã hủy render.' });
        finishRenderTaskSlot('documentary', { status: 'aborted' });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Lỗi render MP4.';
      setFailedStage('rendering');
      setPipelineError(msg);
      setPipeline({ stage: 'error', progress: 0, stageLabel: msg });
      finishRenderTaskSlot('documentary', { status: 'error', error: msg });
    } finally {
      abortControllerRef.current = null;
    }
  };

  // Rebuild archival asset + TTS only for the selected scene (zero LLM API dependency)
  const handleRebuildSingleSceneMediaAndTts = async () => {
    if (!selectedScene) return;
    const idx = storyboard.scenes.findIndex((s) => s.id === selectedScene.id);
    if (idx < 0) return;

    setIsRebuildingScene(true);
    setSceneStatusMsg(null);
    setPipelineError(null);
    try {
      const ttsRes = await synthesizeSingleSceneTtsApi({
        text: selectedScene.narration,
        voice: ttsVoice,
        provider: ttsProvider,
        rate: ttsRate,
        lang: storyboard.language,
        voicevoxUrl: ttsProvider === 'voicevox' ? voicevoxUrl : undefined,
      });

      let nextScene: DocumentaryScene = {
        ...selectedScene,
        audioBase64: ttsRes.audioBase64,
        audioMimeType: ttsRes.mimeType,
        actualAudioDurationSec: ttsRes.durationSec,
        captionTimings: buildSceneCaptionTimingsForDuration(
          selectedScene.narration,
          ttsRes.durationSec,
          storyboard.aspectRatio,
          ttsRes.wordTimings,
          ttsRes.spokenDurationSec,
        ),
      };

      if (
        (nextScene.templateId === 'archival-photo' || nextScene.templateId === 'document-zoom') &&
        !nextScene.videoUrl
      ) {
        const assetRes = await resolveDocumentaryAssetsApi([{ ...nextScene, archivalPhotoData: { ...(nextScene.archivalPhotoData || { title: nextScene.title, caption: nextScene.visualBrief }), imageUrl: undefined } }]);
        const url = assetRes.assetsBySceneId[nextScene.id];
        const aid = assetRes.assetIdsBySceneId[nextScene.id];
        if (assetRes.assets.length > 0) {
          setAssets((prev) => [...assetRes.assets, ...prev]);
        }
        if (url) {
          setResolvedAssetsBySceneId((prev) => ({ ...prev, [nextScene.id]: url }));
          nextScene = {
            ...nextScene,
            ...(aid ? { assetId: aid } : {}),
            imageUrl: url,
            archivalPhotoData:
              nextScene.templateId === 'archival-photo'
                ? {
                    ...(nextScene.archivalPhotoData || { title: nextScene.title, caption: nextScene.visualBrief }),
                    ...(aid ? { assetId: aid } : {}),
                    imageUrl: url,
                  }
                : nextScene.archivalPhotoData,
          };
        }
      }

      const updatedScenes = storyboard.scenes.map((s, i) => (i === idx ? nextScene : s));
      const timed = recalculateDocumentaryTiming(updatedScenes, storyboard.language);

      if (timed.scenes.every((s) => Boolean(s.audioBase64))) {
        const merged = await concatDocumentaryAudiosApi(
          timed.scenes.map((s) => ({
            sceneId: s.id,
            audioBase64: s.audioBase64!,
            mimeType: s.audioMimeType,
          })),
          undefined,
          fps,
        );
        const reTimed = recalculateDocumentaryTiming(
          timed.scenes.map((s, i) => {
            const nextDur = merged.sceneDurations[i] || s.actualAudioDurationSec || s.durationSec;
            const spokenDur =
              i === idx
                ? ttsRes.spokenDurationSec ?? merged.spokenDurations?.[i]
                : merged.spokenDurations?.[i];
            return {
              ...s,
              actualAudioDurationSec: nextDur,
              captionTimings: buildSceneCaptionTimingsForDuration(
                s.narration,
                nextDur,
                storyboard.aspectRatio,
                i === idx ? ttsRes.wordTimings : undefined,
                spokenDur,
              ),
            };
          }),
          storyboard.language,
        );
        const nextBoard = { ...storyboard, totalDurationSec: reTimed.totalDurationSec, scenes: reTimed.scenes };
        setStoryboard(nextBoard);
        replaceMasterAudio(merged.audioBase64, merged.mimeType, nextBoard);
      } else {
        setStoryboard({
          ...storyboard,
          totalDurationSec: timed.totalDurationSec,
          scenes: timed.scenes,
        });
      }

      setSceneStatusMsg(
        `Đã dựng lại tư liệu & giọng đọc cho Cảnh ${idx + 1} (${ttsRes.durationSec.toFixed(1)}s).`,
      );
    } catch (err) {
      setPipelineError(err instanceof Error ? err.message : 'Lỗi dựng lại cảnh.');
    } finally {
      setIsRebuildingScene(false);
    }
  };

  // Re-synthesize TTS only for the selected scene after manual narration edits
  const handleResyncSingleSceneTts = async () => {
    if (!selectedScene) return;
    const idx = storyboard.scenes.findIndex((s) => s.id === selectedScene.id);
    if (idx < 0) return;

    setIsResyncingSceneTts(true);
    setSceneStatusMsg(null);
    setPipelineError(null);
    try {
      const ttsRes = await synthesizeSingleSceneTtsApi({
        text: selectedScene.narration,
        voice: ttsVoice,
        provider: ttsProvider,
        rate: ttsRate,
        lang: storyboard.language,
        voicevoxUrl: ttsProvider === 'voicevox' ? voicevoxUrl : undefined,
      });
      const updatedScenes = storyboard.scenes.map((s, i) =>
        i === idx
          ? {
              ...s,
              audioBase64: ttsRes.audioBase64,
              audioMimeType: ttsRes.mimeType,
              actualAudioDurationSec: ttsRes.durationSec,
              captionTimings: buildSceneCaptionTimingsForDuration(
                s.narration,
                ttsRes.durationSec,
                storyboard.aspectRatio,
                ttsRes.wordTimings,
                ttsRes.spokenDurationSec,
              ),
            }
          : s,
      );
      const timed = recalculateDocumentaryTiming(updatedScenes, storyboard.language);

      if (timed.scenes.every((s) => Boolean(s.audioBase64))) {
        const merged = await concatDocumentaryAudiosApi(
          timed.scenes.map((s) => ({
            sceneId: s.id,
            audioBase64: s.audioBase64!,
            mimeType: s.audioMimeType,
          })),
          undefined,
          fps,
        );
        const reTimed = recalculateDocumentaryTiming(
          timed.scenes.map((s, i) => {
            const nextDur = merged.sceneDurations[i] || s.actualAudioDurationSec || s.durationSec;
            const spokenDur =
              i === idx
                ? ttsRes.spokenDurationSec ?? merged.spokenDurations?.[i]
                : merged.spokenDurations?.[i];
            return {
              ...s,
              actualAudioDurationSec: nextDur,
              captionTimings: buildSceneCaptionTimingsForDuration(
                s.narration,
                nextDur,
                storyboard.aspectRatio,
                i === idx ? ttsRes.wordTimings : undefined,
                spokenDur,
              ),
            };
          }),
          storyboard.language,
        );
        const nextBoard = { ...storyboard, totalDurationSec: reTimed.totalDurationSec, scenes: reTimed.scenes };
        setStoryboard(nextBoard);
        replaceMasterAudio(merged.audioBase64, merged.mimeType, nextBoard);
      } else {
        setStoryboard({
          ...storyboard,
          totalDurationSec: timed.totalDurationSec,
          scenes: timed.scenes,
        });
      }
      setSceneStatusMsg(
        `Đã cập nhật giọng đọc cho Cảnh ${idx + 1} (thời lượng thực ${ttsRes.durationSec.toFixed(1)}s).`,
      );
    } catch (err) {
      setPipelineError(err instanceof Error ? err.message : 'Lỗi cập nhật TTS cảnh.');
    } finally {
      setIsResyncingSceneTts(false);
    }
  };

  const handleUpdateSelectedScene = (patch: Partial<DocumentaryScene>) => {
    if (!selectedScene) return;
    updateStoryboardTimed((prev) => ({
      ...prev,
      scenes: prev.scenes.map((s, idx) =>
        s.id === selectedScene.id
          ? ensureTemplatePayloadDefaults({ ...s, ...patch }, idx, prev.language)
          : s,
      ),
    }));
  };

  const handlePreviewSelectTarget = useCallback((target: DocumentaryPreviewTarget) => {
    playerRef.current?.pause();
    setPreviewSelectedTarget(target);
    setSelectedSceneId(target.sceneId);
  }, []);

  const openFullscreenEditor = useCallback(
    (explicitSceneId?: string) => {
      playerRef.current?.pause();
      const targetId = explicitSceneId || previewSelectedTarget?.sceneId || selectedScene?.id;
      const targetSc = storyboard.scenes.find((s) => s.id === targetId) || selectedScene;
      if (targetSc) {
        setSelectedSceneId(targetSc.id);
        const sceneStartFrame = storyboard.scenes.slice(0, targetSc.index)
          .reduce((frames, scene) => frames + getDocumentarySceneFrames(scene, fps), 0);
        const curGlobalFrame = playerRef.current?.getCurrentFrame?.() ?? sceneStartFrame;
        const sceneFrames = getDocumentarySceneFrames(targetSc, fps);
        const rel = curGlobalFrame - sceneStartFrame;
        setFullscreenInitialFrame(
          rel >= 0 && rel < sceneFrames ? rel : Math.min(18, Math.floor(sceneFrames / 3)),
        );
        if (!previewSelectedTarget || previewSelectedTarget.sceneId !== targetSc.id) {
          setPreviewSelectedTarget({ kind: 'main', sceneId: targetSc.id });
        }
      }
      setFullscreenEditorOpen(true);
    },
    [fps, previewSelectedTarget, selectedScene, storyboard.scenes],
  );

  const handleInlineUpdateScene = useCallback(
    (sceneId: string, patch: Partial<DocumentaryScene>) => {
      updateStoryboardTimed((prev) => ({
        ...prev,
        scenes: prev.scenes.map((s, idx) =>
          s.id === sceneId
            ? ensureTemplatePayloadDefaults({ ...s, ...patch }, idx, prev.language)
            : s,
        ),
      }));
    },
    [updateStoryboardTimed],
  );

  const handleClearSceneMedia = useCallback(
    (sceneId: string) => {
      setResolvedAssetsBySceneId((prev) => {
        const next = { ...prev };
        delete next[sceneId];
        return next;
      });
      updateStoryboardTimed((prev) => ({
        ...prev,
        scenes: prev.scenes.map((s) =>
          s.id === sceneId
            ? {
                ...s,
                videoUrl: undefined,
                imageUrl: undefined,
                assetId: undefined,
                assetPath: undefined,
                archivalPhotoData: s.archivalPhotoData
                  ? { ...s.archivalPhotoData, imageUrl: undefined, assetId: undefined }
                  : undefined,
                documentZoomData: s.documentZoomData
                  ? { ...s.documentZoomData, imageUrl: undefined, assetId: undefined }
                  : undefined,
                customCompositionData: s.customCompositionData
                  ? { ...s.customCompositionData, imageUrl: undefined, assetId: undefined }
                  : undefined,
              }
            : s,
        ),
      }));
    },
    [updateStoryboardTimed],
  );

  const handleAddScene = () => {
    const newId = `scene-${Date.now().toString(36)}`;
    const L = getDocumentaryTemplateFallbackLabels(storyboard.language);
    const defaultTitle =
      storyboard.language === 'vi'
        ? `Cảnh mới ${storyboard.scenes.length + 1}`
        : `${L.scenePrefix} ${storyboard.scenes.length + 1}`;
    const defaultNarration =
      storyboard.language === 'vi'
        ? 'Nội dung lời bình cho cảnh mới trong video tài liệu.'
        : storyboard.language === 'ja'
          ? '新しいシーンの解説ナレーションです。'
          : 'Narration script for the new documentary scene.';
    const newScene = ensureTemplatePayloadDefaults(
      {
        id: newId,
        templateId: 'chapter-card',
        title: defaultTitle,
        narration: defaultNarration,
        estimatedDurationSec: 6,
      },
      storyboard.scenes.length,
      storyboard.language,
    );
    updateStoryboardTimed((prev) => ({
      ...prev,
      scenes: [...prev.scenes, newScene],
    }));
    setSelectedSceneId(newId);
  };

  const handleMoveScene = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= storyboard.scenes.length) return;
    updateStoryboardTimed((prev) => {
      const next = [...prev.scenes];
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item);
      return { ...prev, scenes: next };
    });
  };

  const handleDeleteScene = (id: string) => {
    if (storyboard.scenes.length <= 1) return;
    updateStoryboardTimed((prev) => ({
      ...prev,
      scenes: prev.scenes.filter((s) => s.id !== id),
    }));
    if (selectedSceneId === id) {
      const remaining = storyboard.scenes.find((s) => s.id !== id);
      if (remaining) setSelectedSceneId(remaining.id);
    }
  };

  const applyLoadedStoryboardState = useCallback(
    (
      nextBoard: DocumentaryStoryboard,
      nextResolvedUrls: Record<string, string>,
      newAssets: DocumentaryAsset[] = [],
    ) => {
      setStoryboard(nextBoard);
      if (newAssets.length > 0) {
        setAssets((prev) => {
          const byId = new Map<string, DocumentaryAsset>();
          for (const a of newAssets) byId.set(a.id, a);
          for (const a of prev) if (!byId.has(a.id)) byId.set(a.id, a);
          return Array.from(byId.values());
        });
      }
      setResolvedAssetsBySceneId(nextResolvedUrls);
      setSelectedSceneId(nextBoard.scenes[0]?.id || '');
      setAspectRatio(nextBoard.aspectRatio);
      setLanguage(nextBoard.language);
      setWatermarkOutro((prev) => {
        if (!isDefaultOutroPair(prev.outroLine1, prev.outroLine2)) return prev;
        const localized = getLocalizedOutroDefaults(nextBoard.language);
        const updated = {
          ...prev,
          outroLine1: localized.outroLine1,
          outroLine2: localized.outroLine2,
        };
        updatePersistedSettings({ documentary: { watermarkOutro: updated } });
        return updated;
      });
      if (nextBoard.language !== 'ja' && ttsProvider === 'voicevox') {
        setTtsProvider('edge');
        setTtsVoice(DEFAULT_EDGE_VOICE_BY_DOC_LANG[nextBoard.language]);
      }
      setMasterAudio(null);
      setExportResult(null);
    },
    [ttsProvider],
  );

  const autoDownloadMissingMediaForBoard = async (
    targetBoard: DocumentaryStoryboard,
    initialResolvedUrls: Record<string, string>,
  ) => {
    const missing = findMissingMediaScenes(targetBoard, initialResolvedUrls);
    if (missing.length === 0) return;
    setIsDownloadingMedia(true);
    try {
      const assetRes = await resolveDocumentaryAssetsApi(targetBoard.scenes);
      if (assetRes.assets.length > 0) {
        setAssets((prev) => {
          const byId = new Map<string, DocumentaryAsset>();
          for (const a of assetRes.assets) byId.set(a.id, a);
          for (const a of prev) if (!byId.has(a.id)) byId.set(a.id, a);
          return Array.from(byId.values());
        });
      }
      const nextMap = { ...initialResolvedUrls, ...assetRes.assetsBySceneId };
      setResolvedAssetsBySceneId((prev) => ({ ...prev, ...nextMap }));
      setMediaReportItems(assetRes.items);
      setStoryboard((prev) =>
        mergeAssetsIntoStoryboard(prev, assetRes.assets, nextMap, assetRes.assetIdsBySceneId),
      );
      if (assetRes.items.length > 0) {
        const downloadedCount = assetRes.items.filter((i) => i.status === 'downloaded').length;
        const fallbackCount = assetRes.items.filter((i) => i.status !== 'downloaded').length;
        setMediaActionNotice(
          fallbackCount === 0
            ? `Đã tự động tải thành công ${downloadedCount}/${assetRes.items.length} media từ nguồn mở.`
            : `Đã tự động tải ${downloadedCount}/${assetRes.items.length} media thật. Còn ${fallbackCount} cảnh không tải được media — xem chi tiết bên dưới để upload thay thế hoặc giữ minh họa SVG tự động.`,
        );
      }
    } catch (err) {
      setMediaActionNotice(
        err instanceof Error
          ? `Đã nhập Storyboard nhưng tự tải media gặp lỗi: ${err.message}`
          : 'Đã nhập Storyboard nhưng tự tải media gặp lỗi.',
      );
    } finally {
      setIsDownloadingMedia(false);
    }
  };

  const applyJsonTextToStoryboard = (
    rawText: string,
    switchToScenes = false,
    autoDownload = true,
  ): boolean => {
    setJsonDraft(rawText);
    const res = parseAndValidateDocumentaryJson(rawText, {
      fallbackAspectRatio: aspectRatio,
      strictPayloads: true,
    });
    if (!res.valid || !res.storyboard) {
      setJsonValidationOk(false);
      setJsonValidationErrors(res.errors);
      setJsonApplyNotice(null);
      return false;
    }
    setJsonValidationOk(true);
    setJsonValidationErrors([]);
    pptxConversionRef.current?.abort();
    setLinkedPptxFile(null);
    setPptxConvertNotice(null);
    setPendingPresentationVideo(null);

    // Automatically resolve assetId / assetPath against storyboard.assets and existing Studio assets
    const resolved = resolveExistingAssetsForStoryboard(res.storyboard, assets);
    applyLoadedStoryboardState(
      resolved.storyboard,
      resolved.resolvedUrlsBySceneId,
      resolved.storyboard.assets || [],
    );

    const missingItems = findMissingMediaScenes(
      resolved.storyboard,
      resolved.resolvedUrlsBySceneId,
    );
    setMediaReportItems(missingItems);
    if (missingItems.length > 0) {
      setMediaActionNotice(
        autoDownload
          ? `Đã tự khớp ${resolved.matchedCount} media từ JSON. Đang tự động tìm & tải media cho ${missingItems.length} cảnh còn thiếu...`
          : `Đã tự khớp ${resolved.matchedCount} media từ JSON. Còn ${missingItems.length} cảnh chưa có ảnh — bấm "Download Media từ JSON" hoặc upload ảnh vào cảnh.`,
      );
      if (autoDownload) {
        void autoDownloadMissingMediaForBoard(resolved.storyboard, resolved.resolvedUrlsBySceneId);
      }
    } else if (resolved.matchedCount > 0) {
      setMediaActionNotice(`Đã tự đọc & khớp sẵn ${resolved.matchedCount} ảnh/video từ JSON.`);
    } else {
      setMediaActionNotice(null);
    }

    setJsonApplyNotice(
      `Đã xác thực & nạp ${resolved.storyboard.scenes.length} cảnh (${resolved.storyboard.totalDurationSec.toFixed(1)}s)${res.extractedFromFences ? ' · đã tự trích lọc JSON từ markdown' : ''}${resolved.matchedCount > 0 ? ` · tự khớp ${resolved.matchedCount} asset` : ''}.`,
    );
    if (switchToScenes) {
      setEditorSubTab('scenes');
    }
    return true;
  };

  const handleApplyJsonDraft = () => {
    applyJsonTextToStoryboard(jsonDraft, false, true);
  };

  const handleCopyStrictPrompt = async (modeOverride?: 'storyboard-json' | 'pptx-json-video') => {
    const targetMode = modeOverride ?? promptMode;
    const textToCopy =
      targetMode === 'pptx-json-video' ? powerPointVideoPrompt : strictWebAiPrompt;
    try {
      await navigator.clipboard.writeText(textToCopy);
      if (targetMode === 'pptx-json-video' && modeOverride === 'pptx-json-video') {
        setCopiedPptxPrompt(true);
        setTimeout(() => setCopiedPptxPrompt(false), 2000);
      } else {
        setCopiedPrompt(true);
        setTimeout(() => setCopiedPrompt(false), 2000);
      }
    } catch {
      setCopiedPrompt(false);
      setCopiedPptxPrompt(false);
    }
  };

  const handleQuickPasteJson = async () => {
    setPipelineError(null);
    setMediaActionNotice(null);
    try {
      const clipText = await navigator.clipboard.readText();
      if (clipText && clipText.trim()) {
        const ok = applyJsonTextToStoryboard(clipText, true);
        if (!ok) {
          setEditorSubTab('json');
        }
        return;
      }
    } catch {
      // Clipboard read denied inside iframe; fall back to opening JSON input editor
    }
    setEditorSubTab('json');
    setJsonApplyNotice('Trình duyệt chưa cấp quyền đọc Clipboard tự động — hãy bấm Ctrl+V vào ô JSON bên dưới.');
    setTimeout(() => jsonTextareaRef.current?.focus(), 60);
  };

  const handleDownloadMediaFromJson = async () => {
    if (!storyboard || storyboard.scenes.length === 0) return;
    setIsDownloadingMedia(true);
    setPipelineError(null);
    setMediaActionNotice(null);
    try {
      const assetRes = await resolveDocumentaryAssetsApi(storyboard.scenes);
      if (assetRes.assets.length > 0) {
        setAssets((prev) => [...assetRes.assets, ...prev]);
      }
      const nextMap = { ...resolvedAssetsBySceneId, ...assetRes.assetsBySceneId };
      setResolvedAssetsBySceneId(nextMap);
      setMediaReportItems(assetRes.items);

      setStoryboard((prev) =>
        mergeAssetsIntoStoryboard(prev, assetRes.assets, nextMap, assetRes.assetIdsBySceneId),
      );

      if (assetRes.items.length === 0) {
        setMediaActionNotice('Storyboard hiện tại không có cảnh nào cần tải media từ ngoài (hoặc đã có sẵn media local).');
      } else {
        const downloadedCount = assetRes.items.filter((i) => i.status === 'downloaded').length;
        const fallbackCount = assetRes.items.filter((i) => i.status !== 'downloaded').length;
        setMediaActionNotice(
          fallbackCount === 0
            ? `Đã tải thành công ${downloadedCount}/${assetRes.items.length} media từ các nguồn mở (Wikimedia, Wikipedia, NASA, Openverse, LOC).`
            : `Đã tải ${downloadedCount}/${assetRes.items.length} media thật. Có ${fallbackCount} cảnh không tải được media — xem chi tiết bên dưới để upload thay thế hoặc giữ minh họa SVG tự động.`,
        );
      }
    } catch (err) {
      setPipelineError(err instanceof Error ? err.message : 'Lỗi khi tải media từ JSON.');
    } finally {
      setIsDownloadingMedia(false);
    }
  };

  const handleCopyRepairPrompt = async () => {
    if (jsonValidationErrors.length === 0) return;
    const repairText = buildDocumentaryRepairPrompt(
      jsonDraft,
      jsonValidationErrors,
      aspectRatio,
      language,
    );
    try {
      await navigator.clipboard.writeText(repairText);
      setCopiedRepairPrompt(true);
      setTimeout(() => setCopiedRepairPrompt(false), 2000);
    } catch {
      setCopiedRepairPrompt(false);
    }
  };

  const handleDownloadStrictPrompt = () => {
    downloadTextAsPlainFile(
      activePromptText,
      promptMode === 'pptx-json-video'
        ? 'pptx-json-video-prompt.txt'
        : 'documentary-strict-prompt.txt',
    );
  };

  const handleDownloadStoryboardJson = () => {
    downloadTextAsPlainFile(
      JSON.stringify(storyboard, null, 2),
      `${storyboard.title || 'documentary-storyboard'}.json`,
    );
  };

  const handleSearchSingleSceneMedia = async () => {
    if (!selectedScene) return;
    setIsFindingSceneMedia(true);
    setSceneStatusMsg(null);
    setPipelineError(null);
    try {
      const strippedScene: DocumentaryScene = {
        ...selectedScene,
        imageUrl: undefined,
        archivalPhotoData: selectedScene.archivalPhotoData
          ? { ...selectedScene.archivalPhotoData, imageUrl: undefined }
          : undefined,
        documentZoomData: selectedScene.documentZoomData
          ? { ...selectedScene.documentZoomData, imageUrl: undefined }
          : undefined,
        customCompositionData: selectedScene.customCompositionData
          ? { ...selectedScene.customCompositionData, imageUrl: undefined }
          : undefined,
      };
      const assetRes = await resolveDocumentaryAssetsApi([strippedScene]);
      const url = assetRes.assetsBySceneId[selectedScene.id];
      const aid = assetRes.assetIdsBySceneId[selectedScene.id];
      const item = assetRes.items[0];
      if (assetRes.assets.length > 0) {
        setAssets((prev) => [...assetRes.assets, ...prev]);
      }
      if (url && item?.status === 'downloaded') {
        const nextMap = { ...resolvedAssetsBySceneId, [selectedScene.id]: url };
        setResolvedAssetsBySceneId(nextMap);
        setStoryboard((prev) =>
          mergeAssetsIntoStoryboard(prev, assetRes.assets, nextMap, { [selectedScene.id]: aid || '' }),
        );
        setMediaReportItems((prev) =>
          prev.filter((it) => it.sceneId !== selectedScene.id),
        );
        setSceneStatusMsg(
          `Đã tìm & lưu ảnh thật (${item.source}) cho Cảnh ${selectedScene.index + 1}.`,
        );
      } else {
        setSceneStatusMsg(
          item?.error ||
            'Không tìm thấy ảnh phù hợp từ nguồn mở — hãy bấm "Tự minh họa" hoặc copy ImagePrompt / tự upload ảnh vào cảnh.',
        );
      }
    } catch (err) {
      setPipelineError(err instanceof Error ? err.message : 'Lỗi tìm ảnh cho cảnh.');
    } finally {
      setIsFindingSceneMedia(false);
    }
  };

  // Real "Tự minh họa": retry broadened Internet photo search (Wikimedia/Wikipedia/NASA/Openverse/LOC) + synthesize/cycle SVG vector cards, charts, progress bars & overlays
  const handleAutoIllustrateMissing = async (singleSceneId?: string) => {
    if (!storyboard || storyboard.scenes.length === 0) return;
    setIsAutoIllustrating(true);
    setPipelineError(null);
    setMediaActionNotice(null);
    autoIllustrateCycleRef.current += 1;
    const cycleSeed = autoIllustrateCycleRef.current;

    try {
      const targetIds = new Set<string>();
      if (singleSceneId) {
        targetIds.add(singleSceneId);
      } else {
        for (const item of mediaReportItems) {
          if (item.status !== 'downloaded') {
            targetIds.add(item.sceneId);
          }
        }
        for (const miss of findMissingMediaScenes(storyboard, resolvedAssetsBySceneId)) {
          targetIds.add(miss.sceneId);
        }
        for (const sc of storyboard.scenes) {
          const curUrl = resolvedAssetsBySceneId[sc.id] || sc.imageUrl || sc.archivalPhotoData?.imageUrl;
          if (isFallbackGeneratedPlateUrl(curUrl)) {
            targetIds.add(sc.id);
          }
        }
        // If user clicked manually and every scene already had media/graphics, still cycle selected scene (or all scenes) instead of doing nothing
        if (targetIds.size === 0) {
          if (selectedScene?.id) {
            targetIds.add(selectedScene.id);
          } else {
            for (const sc of storyboard.scenes) targetIds.add(sc.id);
          }
        }
      }

      if (targetIds.size === 0) {
        setMediaReportItems([]);
        setMediaActionNotice('Chưa có cảnh nào để tạo minh họa.');
        return;
      }

      // Clean out static plate-*.svg placeholders first
      let workingMap: Record<string, string> = { ...resolvedAssetsBySceneId };
      for (const scId of Object.keys(workingMap)) {
        if (isFallbackGeneratedPlateUrl(workingMap[scId])) {
          delete workingMap[scId];
        }
      }

      let workingBoard: DocumentaryStoryboard = {
        ...storyboard,
        scenes: storyboard.scenes.map((sc) => ({
          ...sc,
          imageUrl: isFallbackGeneratedPlateUrl(sc.imageUrl) ? undefined : sc.imageUrl,
          archivalPhotoData: sc.archivalPhotoData
            ? {
                ...sc.archivalPhotoData,
                imageUrl: isFallbackGeneratedPlateUrl(sc.archivalPhotoData.imageUrl)
                  ? undefined
                  : sc.archivalPhotoData.imageUrl,
              }
            : undefined,
          customCompositionData: sc.customCompositionData
            ? {
                ...sc.customCompositionData,
                imageUrl: isFallbackGeneratedPlateUrl(sc.customCompositionData.imageUrl)
                  ? undefined
                  : sc.customCompositionData.imageUrl,
              }
            : undefined,
        })),
      };

      // Step 1: Attempt broadened internet search for scenes missing a real photo (capped at 6 scenes to stay responsive)
      const searchCandidates = workingBoard.scenes
        .filter((sc) => targetIds.has(sc.id) && !sc.videoUrl && !workingMap[sc.id] && !sc.imageUrl)
        .slice(0, 6)
        .map((sc) => {
          const altQueries = buildExpandedImageQueries(sc, workingBoard.title);
          const queryIdx = cycleSeed % Math.max(1, altQueries.length);
          const broadenedQuery = altQueries[queryIdx] || altQueries[1] || altQueries[0] || sc.title;
          return {
            ...sc,
            imageQuery: broadenedQuery,
            archivalPhotoData: sc.archivalPhotoData
              ? { ...sc.archivalPhotoData, imageQuery: broadenedQuery, imageUrl: undefined }
              : undefined,
          };
        });

      let downloadedFromSearch = 0;
      const downloadedIds = new Set<string>();
      if (searchCandidates.length > 0) {
        try {
          const assetRes = await resolveDocumentaryAssetsApi(searchCandidates);
          if (assetRes.assets.length > 0) {
            setAssets((prev) => [...assetRes.assets, ...prev]);
          }
          for (const it of assetRes.items) {
            const url = assetRes.assetsBySceneId[it.sceneId];
            if (it.status === 'downloaded' && url && !isFallbackGeneratedPlateUrl(url)) {
              workingMap[it.sceneId] = url;
              downloadedFromSearch += 1;
              downloadedIds.add(it.sceneId);
            }
          }
          if (downloadedFromSearch > 0) {
            const downloadedUrls: Record<string, string> = {};
            const downloadedAidMap: Record<string, string> = {};
            for (const scId of downloadedIds) {
              downloadedUrls[scId] = workingMap[scId];
              if (assetRes.assetIdsBySceneId[scId]) {
                downloadedAidMap[scId] = assetRes.assetIdsBySceneId[scId];
              }
            }
            workingBoard = mergeAssetsIntoStoryboard(
              workingBoard,
              assetRes.assets,
              downloadedUrls,
              downloadedAidMap,
            );
          }
        } catch {
          // Proceed directly to vector component synthesis
        }
      }

      // Step 2: Synthesize/regenerate interactive vector primitives & overlays (forced so clicking always shows visual update)
      const illustrated = autoIllustrateStoryboardScenes(workingBoard, {
        targetSceneIds: targetIds,
        resolvedAssetsBySceneId: workingMap,
        forceRegenerate: true,
        cycleSeed,
      });

      workingMap = illustrated.cleanedAssetsBySceneId;
      setResolvedAssetsBySceneId(workingMap);
      setStoryboard(illustrated.storyboard);
      setMediaReportItems([]);

      const synthesizedCount = illustrated.updatedSceneIds.filter((id) => !downloadedIds.has(id)).length;
      const summaryMsg =
        downloadedFromSearch > 0 && synthesizedCount > 0
          ? `Tự minh họa (lần #${cycleSeed}): tìm được ${downloadedFromSearch} ảnh Internet & tạo bộ đồ họa vector SVG (thẻ tóm tắt, số liệu, mũi tên) cho ${synthesizedCount} cảnh.`
          : downloadedFromSearch > 0
            ? `Tự minh họa (lần #${cycleSeed}): tìm được ${downloadedFromSearch} ảnh Internet (Wikimedia/Wikipedia/NASA/Openverse/LOC) & bổ sung thẻ đồ họa vector.`
            : `Tự minh họa (lần #${cycleSeed}): đã tổng hợp lại ${illustrated.updatedSceneIds.length} cảnh bằng đồ họa vector SVG & thẻ Bootstrap/CSS (dựa trên tiêu đề & lời bình; bấm lại để đổi kiểu hoặc bấm "Sửa toàn màn hình" để tinh chỉnh).`;
      setMediaActionNotice(summaryMsg);
      setSceneStatusMsg(summaryMsg);
    } finally {
      setIsAutoIllustrating(false);
    }
  };

  const handleImportJsonFile = async (file: File | null) => {
    if (!file) return;
    setPipelineError(null);
    setMediaActionNotice(null);
    setPptxConvertNotice(null);
    const lowerName = file.name.toLowerCase();
    const isZipOrPptx =
      lowerName.endsWith('.zip') ||
      lowerName.endsWith('.pptx') ||
      file.type.toLowerCase().includes('zip') ||
      file.type.toLowerCase().includes('presentation');

    if (isZipOrPptx) {
      setIsImportingZip(true);
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const entries = await extractFilesFromZipArchive(bytes);
        const imported = await importDocumentaryZipEntries(entries, {
          fallbackAspectRatio: aspectRatio,
          uploadMediaFile: uploadDocumentaryAssetApi,
          fileName: lowerName.endsWith('.pptx') ? file.name : undefined,
          rawArchiveBytes: lowerName.endsWith('.pptx') ? bytes : undefined,
        });

        pptxConversionRef.current?.abort();
        setPendingPresentationVideo(null);
        setJsonValidationOk(true);
        setJsonValidationErrors([]);
        setLinkedPptxFile(
          imported.pptxEntry
            ? { fileName: imported.pptxEntry.fileName, bytes: imported.pptxEntry.bytes }
            : null,
        );
        applyLoadedStoryboardState(
          imported.storyboard,
          imported.resolvedUrlsBySceneId,
          imported.uploadedAssets,
        );
        if (imported.audioEntry) {
          const audioBytes = new Uint8Array(imported.audioEntry.bytes);
          const audioFile = new File([audioBytes], imported.audioEntry.fileName, {
            type: imported.audioEntry.mimeType,
          });
          setMasterAudio({ file: audioFile, url: URL.createObjectURL(audioFile), key: getNarrationTrackKey(imported.storyboard) });
        }
        setMediaReportItems(imported.missingMediaItems);

        const pptxNote = imported.pptxEntry ? ` · kèm PowerPoint (${imported.pptxEntry.fileName})` : '';
        const audioNote = imported.audioEntry ? ` · kèm Audio (${imported.audioEntry.fileName})` : '';
        const summary = lowerName.endsWith('.pptx')
          ? `Đã nhập trực tiếp file PowerPoint (${file.name}): ${imported.storyboard.scenes.length} slide · trích xuất ${imported.uploadedAssets.length} ảnh/media.`
          : `Đã nhập gói ZIP (${imported.storyboardEntryName}): ${imported.storyboard.scenes.length} slide/cảnh${pptxNote}${audioNote} · giải nén ${imported.uploadedAssets.length} tệp & tự khớp ${imported.matchedCount} cảnh.`;
        setJsonApplyNotice(summary);
        setMediaActionNotice(
          imported.missingMediaItems.length > 0
            ? `${summary} Đang tự động tải media cho ${imported.missingMediaItems.length} cảnh còn thiếu...`
            : summary,
        );
        setEditorSubTab('scenes');
        if (imported.pptxEntry && imported.storyboard.scenes.some((scene) => scene.pptxSlideIndex !== undefined && !scene.videoUrl)) {
          void convertPowerPointSlides(imported.pptxEntry);
        }
        if (imported.missingMediaItems.length > 0) {
          void autoDownloadMissingMediaForBoard(imported.storyboard, imported.resolvedUrlsBySceneId);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Lỗi giải nén gói .zip / .pptx storyboard.';
        setJsonValidationOk(false);
        setJsonValidationErrors([msg]);
        setPipelineError(msg);
        setEditorSubTab('json');
      } finally {
        setIsImportingZip(false);
      }
      return;
    }

    const text = await file.text();
    const ok = applyJsonTextToStoryboard(text, true);
    if (!ok) {
      setEditorSubTab('json');
    }
  };

  const handleDownloadLinkedPptx = () => {
    if (!linkedPptxFile) return;
    const blob = new Blob([new Uint8Array(linkedPptxFile.bytes)], {
      type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = linkedPptxFile.fileName || 'presentation.pptx';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const convertPowerPointSlides = async (file: { bytes: Uint8Array }) => {
    pptxConversionRef.current?.abort();
    const controller = new AbortController();
    pptxConversionRef.current = controller;
    setIsConvertingPptx(true);
    setPptxConvertNotice(null);
    try {
      const res = await fetch('/api/documentary/convert-pptx', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/octet-stream' },
        body: new Blob([new Uint8Array(file.bytes)]),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        slides?: Array<{ slideIndex: number; asset: DocumentaryAsset }>;
      };
      if (controller.signal.aborted) return;
      if (!res.ok || !data.slides?.length) {
        throw new Error(data.error || 'Chưa dựng được ảnh slide bằng LibreOffice.');
      }
      const stillByIndex = new Map(data.slides.map(({ slideIndex, asset }) => [slideIndex, asset.url]));
      setStoryboard((prev) => ({
        ...prev,
        scenes: prev.scenes.map((scene) => {
          const url = scene.pptxSlideIndex === undefined ? undefined : stillByIndex.get(scene.pptxSlideIndex);
          return url ? { ...scene, pptxStillUrl: url } : scene;
        }),
      }));
      setPptxConvertNotice(`Đã dựng ảnh tĩnh cho ${data.slides.length} slide bằng LibreOffice.`);
    } catch (err) {
      if (!controller.signal.aborted) {
        setPptxConvertNotice(`${err instanceof Error ? err.message : 'Lỗi dựng ảnh slide.'} Đang dùng bố cục OOXML hoặc clip đã gắn.`);
      }
    } finally {
      if (pptxConversionRef.current === controller) {
        pptxConversionRef.current = null;
        setIsConvertingPptx(false);
      }
    }
  };

  const handleApplyCaptionTransformAll = useCallback(
    (tf?: DocumentaryCaptionTransform) => {
      updateStoryboardTimed((prev) => ({
        ...prev,
        captionTransform: tf ? { ...tf } : undefined,
        scenes: prev.scenes.map((sc) => ({
          ...sc,
          captionTransform: tf ? { ...tf } : undefined,
        })),
      }));
      setSceneStatusMsg('Đã đồng bộ vị trí & cỡ phụ đề cho toàn bộ các cảnh!');
    },
    [updateStoryboardTimed],
  );

  const handleUploadFullPresentationVideo = async (file: File | null) => {
    if (!file) return;
    setPipelineError(null);
    setPptxConvertNotice(null);
    setIsSlicingFullVideo(true);
    setSlideStartsError(null);
    setPendingPresentationVideo(null);
    setSlideStartsText('');
    try {
      setPendingPresentationVideo(await sliceDocumentaryVideoApi(file));
    } catch (err) {
      setPipelineError(err instanceof Error ? err.message : 'Lỗi khi xử lý MP4 PowerPoint.');
    } finally {
      setIsSlicingFullVideo(false);
    }
  };

  const applyPresentationVideo = () => {
    if (!pendingPresentationVideo) return;
    try {
      const starts = slideStartsText.trim().split(/[\s,]+/).filter(Boolean).map((value) =>
        /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : NaN,
      );
      const { asset, durationSec } = pendingPresentationVideo;
      const sourceScenes = [...storyboard.scenes].sort(
        (a, b) => (a.pptxSlideIndex ?? a.index) - (b.pptxSlideIndex ?? b.index),
      );
      const assigned = assignFullVideoSegmentsToScenes(sourceScenes, asset.url, durationSec, starts);
      const segmentsByScene = new Map(assigned.map((scene) => [scene.id, scene]));
      setStoryboard((prev) => ({
        ...prev,
        scenes: prev.scenes.map((scene) => segmentsByScene.get(scene.id) || scene),
      }));
      setAssets((prev) => [asset, ...prev]);
      setPendingPresentationVideo(null);
      const message = `Đã gắn ${assigned.length} đoạn MP4 theo mốc chuyển slide. Mỗi đoạn sẽ co giãn theo thời lượng lời bình của cảnh.`;
      setPptxConvertNotice(message);
      setMediaActionNotice(message);
    } catch (err) {
      setSlideStartsError(err instanceof Error ? err.message : 'Mốc chuyển slide không hợp lệ.');
    }
  };

  const handleResetStarter = () => {
    pptxConversionRef.current?.abort();
    setPendingPresentationVideo(null);
    setPptxConvertNotice(null);
    const starter = createStarterDocumentaryStoryboard(aspectRatio);
    setStoryboard(starter);
    setLinkedPptxFile(null);
    setLanguage(starter.language);
    setSelectedSceneId(starter.scenes[0]?.id || '');
    setMasterAudio(null);
    setExportResult(null);
    setPipelineError(null);
    setJsonApplyNotice(null);
    setJsonValidationOk(true);
    setJsonValidationErrors([]);
    setPipeline({ stage: 'idle', progress: 0, stageLabel: '' });
  };

  return (
    <div className="max-w-[1440px] mx-auto p-4 lg:p-6 space-y-5">
      {/* Top Studio Header & Primary Auto-Create CTA */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs text-slate-500 font-medium">
            <span>Documentary Studio</span>
            <span aria-hidden="true">·</span>
            <span>Remotion + SVG Motion Graphics + VOICEVOX / FFmpeg</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              {storyboard.scenes.length} cảnh · {storyboard.totalDurationSec.toFixed(1)}s
            </span>
          </div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight text-balance">
            {storyboard.title}
          </h1>
          <p className="text-xs text-slate-600">{storyboard.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isRunningPipeline}
            onClick={handleResetStarter}
            title="Nạp lại kịch bản mẫu tiếng Nhật"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Mẫu chuẩn</span>
          </button>
        </div>
      </div>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT COLUMN: Topic Input + Script/Storyboard/JSON/Assets Editor */}
        <div className="lg:col-span-7 space-y-5 min-w-0">
          {/* Source Input & Production Configuration */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                Nguồn nội dung &amp; Cấu hình sản xuất
              </h2>
              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: '16:9', label: '16:9 Ngang' },
                    { id: '9:16', label: '9:16 Dọc' },
                    { id: '1:1', label: '1:1 Vuông' },
                    { id: '4:5', label: '4:5 Feed' },
                  ] as const
                ).map((ar) => (
                  <button
                    key={ar.id}
                    type="button"
                    onClick={() => {
                      setAspectRatio(ar.id);
                      setStoryboard((p) => ({ ...p, aspectRatio: ar.id }));
                    }}
                    className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                      aspectRatio === ar.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {ar.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <input
                  type="url"
                  value={sourceUrlInput}
                  onChange={(e) => setSourceUrlInput(e.target.value)}
                  placeholder="Tùy chọn: Dán URL bài viết / Wikipedia / tiểu sử để trích xuất..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                />
              </div>
              <button
                type="button"
                disabled={isImportingUrl || !sourceUrlInput.trim()}
                onClick={() => void handleImportFromUrl()}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 border border-slate-200 rounded-lg whitespace-nowrap shrink-0"
              >
                {isImportingUrl ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Link2 className="w-3.5 h-3.5" />
                )}
                <span>Đọc từ URL</span>
              </button>
            </div>

            <div>
              <label htmlFor="doc-topic-input" className="block text-xs font-medium text-slate-700 mb-1.5">
                Chủ đề, bài viết hoặc tư liệu gốc
              </label>
              <textarea
                id="doc-topic-input"
                rows={5}
                value={topicInput}
                onChange={(e) => setTopicInput(e.target.value)}
                data-testid="doc-topic-textarea"
                placeholder="Dán cả bài viết, kịch bản hoặc đoạn tư liệu, hoặc nhập một chủ đề. Để trống để Web AI tự đề xuất."
                className="w-full px-3 py-2.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
              <div className="min-w-0">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Ngôn ngữ
                </label>
                <select
                  value={language}
                  onChange={(e) => handleLanguageChange(e.target.value)}
                  data-testid="doc-language-select"
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                >
                  {DOCUMENTARY_LANGUAGE_LIST.map((langOpt) => (
                    <option key={langOpt.code} value={langOpt.code}>
                      {langOpt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="min-w-0">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Thời lượng mục tiêu
                </label>
                <select
                  value={String(targetDurationMinutes)}
                  onChange={(e) => setTargetDurationMinutes(Number(e.target.value))}
                  data-testid="doc-duration-select"
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg tabular-nums"
                >
                  <option value="0.75">~45 giây</option>
                  <option value="1">~1 phút</option>
                  <option value="3">~3 phút</option>
                  <option value="5">~5 phút</option>
                  <option value="10">~10 phút</option>
                  <option value="15">~15 phút</option>
                  <option value="30">~30 phút</option>
                  <option value="45">~45 phút</option>
                  <option value="60">~60 phút (1 giờ)</option>
                </select>
              </div>
              <div className="min-w-0">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Độ phân giải &amp; FPS
                </label>
                <div className="flex gap-1.5 min-w-0">
                  <select
                    value={resolution}
                    onChange={(e) => setResolution(e.target.value as ExportResolutionId)}
                    data-testid="doc-resolution-select"
                    className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg tabular-nums"
                  >
                    {RESOLUTION_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={String(fps)}
                    onChange={(e) => setFps(Number(e.target.value) === 24 ? 24 : 30)}
                    className="w-[68px] shrink-0 px-1.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg tabular-nums"
                  >
                    <option value="30">30fps</option>
                    <option value="24">24fps</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Tốc độ đọc TTS
                </label>
                  <select
                    value={String(ttsRate)}
                    onChange={(e) => setTtsRate(Number(e.target.value))}
                    data-testid="doc-tts-rate-config-select"
                    className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg tabular-nums"
                  >
                    <option value="0.75">0.75x (Rất chậm)</option>
                    <option value="0.85">0.85x (Chậm)</option>
                    <option value="0.9">0.9x (Trầm tĩnh)</option>
                    <option value="0.95">0.95x</option>
                    <option value="1">1.0x (Chuẩn)</option>
                    <option value="1.05">1.05x</option>
                    <option value="1.1">1.1x (Nhanh vừa)</option>
                    <option value="1.2">1.2x (Nhanh)</option>
                    <option value="1.35">1.35x (Rất nhanh)</option>
                  </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Nguồn giọng đọc TTS
                </label>
                <select
                  value={ttsProvider}
                  data-testid="doc-tts-provider-select"
                  onChange={(e) => {
                    const nextProv = e.target.value;
                    setTtsProvider(nextProv);
                    const found = ttsProviders.find((p) => p.id === nextProv);
                    if (nextProv === 'voicevox') {
                      setTtsVoice(found?.voices?.[0]?.id || '3');
                    } else if (nextProv === 'edge') {
                      setTtsVoice(DEFAULT_EDGE_VOICE_BY_DOC_LANG[language]);
                    } else if (nextProv === 'google') {
                      setTtsVoice(language === 'zh' ? 'zh-CN' : language);
                    } else if (found?.voices?.[0]) {
                      setTtsVoice(found.voices[0].id);
                    }
                  }}
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                >
                  {ttsProviders.length > 0 ? (
                    ttsProviders.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))
                  ) : (
                    <>
                      <option value="voicevox">VOICEVOX TTS (voicevox.hiroshiba.jp · Tiếng Nhật)</option>
                      <option value="edge">Microsoft Edge Neural TTS (Miễn phí · Đa ngôn ngữ)</option>
                    </>
                  )}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Giọng đọc thuyết minh ([Nam] / [Nữ])
                </label>
                <div className="flex items-center gap-1.5">
                  <select
                    value={ttsVoice}
                    data-testid="doc-tts-voice-select"
                    onChange={(e) => setTtsVoice(e.target.value)}
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                  >
                    {groupedProviderVoices.female.length > 0 && (
                      <optgroup label="Giọng Nữ ([Nữ])">
                        {groupedProviderVoices.female.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {groupedProviderVoices.male.length > 0 && (
                      <optgroup label="Giọng Nam ([Nam])">
                        {groupedProviderVoices.male.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {groupedProviderVoices.other.length > 0 && (
                      <optgroup label="Giọng khác">
                        {groupedProviderVoices.other.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                  <button
                    type="button"
                    disabled={isPreviewingVoice}
                    onClick={() => void handlePreviewSelectedVoice()}
                    data-testid="doc-voice-preview-btn"
                    title="Nghe thử mẫu giọng đọc đang chọn"
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap shrink-0 transition-colors ${
                      isPlayingPreview
                        ? 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                        : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    {isPreviewingVoice ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : isPlayingPreview ? (
                      <Square className="w-3 h-3 fill-current" />
                    ) : (
                      <Play className="w-3 h-3 fill-current" />
                    )}
                    <span>{isPlayingPreview ? 'Dừng' : 'Nghe thử'}</span>
                  </button>
                </div>
              </div>
            </div>

            {(voicePreviewStatus || voicePreviewError) && (
              <div
                data-testid="doc-voice-preview-status"
                className={`text-[11px] rounded-lg px-3 py-1.5 border ${
                  voicePreviewError
                    ? 'bg-rose-50 border-rose-200 text-rose-800'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                }`}
              >
                {voicePreviewError || voicePreviewStatus}
              </div>
            )}

            {ttsProvider === 'voicevox' && (
              <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 space-y-1.5">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                  <div className="sm:col-span-5 flex items-center gap-1.5">
                    <span
                      className={`inline-block w-2 h-2 rounded-full shrink-0 ${
                        hasVoicevoxLocal ? 'bg-emerald-500' : 'bg-amber-500'
                      }`}
                    />
                    <label className="text-[11px] font-medium text-slate-700 truncate">
                      {hasVoicevoxLocal
                        ? 'VOICEVOX Desktop (Đã kết nối trực tiếp)'
                        : 'VOICEVOX Desktop URL (hoặc Web API)'}
                    </label>
                  </div>
                  <div className="sm:col-span-7 flex items-center gap-1.5">
                    <input
                      type="url"
                      value={voicevoxUrl}
                      onChange={(e) => setVoicevoxUrl(e.target.value)}
                      placeholder="http://127.0.0.1:50021"
                      className="flex-1 min-w-0 px-2.5 py-1 text-xs font-mono bg-white border border-slate-200 rounded"
                    />
                    <button
                      type="button"
                      disabled={isProbingDesktopVoicevox}
                      onClick={() => void probeDesktopVoicevox(voicevoxUrl)}
                      data-testid="doc-voicevox-reconnect-btn"
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded whitespace-nowrap shrink-0"
                    >
                      {isProbingDesktopVoicevox ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3 h-3" />
                      )}
                      <span>Kết nối lại</span>
                    </button>
                  </div>
                </div>
                {!hasVoicevoxLocal && (
                  <p className="text-[10px] text-slate-500">
                    {isHttpsToHttpLoopbackBlocked(voicevoxUrl) ? (
                      <>
                        Trang đang chạy qua <strong>HTTPS</strong> nên Chrome chặn kết nối trực tiếp tới{' '}
                        <span className="font-mono text-slate-700">http://127.0.0.1:50021</span> (Private Network Access) dù bạn đã đặt{' '}
                        <span className="font-mono text-slate-700">CORS = all</span>. Hệ thống sẽ tự chuyển sang{' '}
                        <strong>VOICEVOX Web API</strong> trên server (hoặc bạn có thể nhập URL HTTPS tunnel tới 50021 / chọn Edge Neural).
                      </>
                    ) : (
                      <>
                        Đang mở <strong>VOICEVOX Desktop</strong> trên máy? Hãy vào{' '}
                        <span className="font-mono text-slate-700">設定 → オプション → CORS Policy Mode = all</span>{' '}
                        rồi bấm <strong>Kết nối lại</strong> (hoặc hệ thống sẽ tự fallback sang Web API).
                        {desktopVoicevoxCorsBlocked ? ' (Trình duyệt chưa kết nối được tới 127.0.0.1:50021.)' : ''}
                      </>
                    )}
                  </p>
                )}
              </div>
            )}

            <div className="pt-3 border-t border-slate-100 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyStrictPrompt('storyboard-json')}
                  data-testid="doc-copy-prompt-quick-btn"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {copiedPrompt ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedPrompt ? 'Đã copy Prompt' : 'Copy Prompt'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setPromptMode('pptx-json-video');
                    void handleCopyStrictPrompt('pptx-json-video');
                  }}
                  data-testid="doc-copy-pptx-prompt-btn"
                  title="Copy Prompt yêu cầu Web AI xuất gói ZIP gồm PowerPoint (.pptx) có animation + JSON liên kết + Ảnh Internet để import lại vào App chỉnh sửa & render Video + Audio"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-sky-900 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {copiedPptxPrompt ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedPptxPrompt ? 'Đã copy Prompt PPTX' : 'Copy Prompt PPTX + JSON'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleQuickPasteJson()}
                  data-testid="doc-paste-json-quick-btn"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <FileJson className="w-3.5 h-3.5" />
                  <span>Dán JSON</span>
                </button>

                <button
                  type="button"
                  disabled={isImportingZip || isRunningPipeline}
                  onClick={() => jsonFileInputRef.current?.click()}
                  data-testid="doc-import-zip-json-btn"
                  title="Nhập gói .zip (storyboard.json + assets/), file PowerPoint (.pptx) hoặc file .json từ Web AI"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-indigo-900 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {isImportingZip ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" />
                  )}
                  <span>{isImportingZip ? 'Đang giải nén...' : 'Nhập .zip / .pptx / .json'}</span>
                </button>

                <button
                  type="button"
                  disabled={isSlicingFullVideo || isRunningPipeline}
                  onClick={() => fullVideoInputRef.current?.click()}
                  data-testid="doc-upload-full-pptx-video-btn"
                  title="Nạp MP4 cả bài và đánh dấu các thời điểm chuyển slide"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {isSlicingFullVideo ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Film className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isSlicingFullVideo
                      ? 'Đang nạp MP4...'
                      : 'Nạp MP4 PowerPoint'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={isRunningPipeline}
                  onClick={() => {
                    if (!applyJsonTextToStoryboard(jsonDraft, true, true)) {
                      setEditorSubTab('json');
                    }
                  }}
                  data-testid="doc-quick-apply-json-btn"
                  title="Kiểm tra JSON Schema hiện tại, nạp vào storyboard và tự tải media còn thiếu"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Kiểm tra &amp; Áp dụng JSON</span>
                </button>

                <button
                  type="button"
                  disabled={isDownloadingMedia || isRunningPipeline}
                  onClick={() => void handleDownloadMediaFromJson()}
                  data-testid="doc-download-media-json-btn"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-sky-900 bg-sky-50 hover:bg-sky-100 border border-sky-200 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {isDownloadingMedia ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>{isDownloadingMedia ? 'Đang tải media...' : 'Download Media từ JSON'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setEditorSubTab('prompt')}
                  data-testid="doc-open-prompt-tab-btn"
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Code2 className="w-3.5 h-3.5" />
                  <span>Xem Prompt &amp; Schema</span>
                </button>

                {isRunningPipeline ? (
                  <button
                    type="button"
                    onClick={handleCancelPipeline}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Hủy tiến trình</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void runAutomatedPipeline('assets')}
                    data-testid="doc-auto-create-btn"
                    title="Chạy trọn gói trên kịch bản JSON hiện tại: tìm ảnh tư liệu → tạo giọng đọc TTS → khớp thời lượng → xuất MP4"
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-lg shadow-xs transition-colors whitespace-nowrap shrink-0"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Tạo video tự động</span>
                  </button>
                )}
              </div>

              {pendingPresentationVideo && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 space-y-2">
                  <video ref={presentationVideoRef} src={pendingPresentationVideo.asset.url} muted controls className="w-full max-h-52 rounded bg-black" />
                  <label htmlFor="doc-slide-starts" className="block text-xs text-slate-700">
                    Mốc bắt đầu slide 2 trở đi (giây, từ đầu MP4). Nhập {storyboard.scenes.length - 1} mốc theo thứ tự trong video.
                  </label>
                  <input
                    id="doc-slide-starts"
                    value={slideStartsText}
                    onChange={(e) => setSlideStartsText(e.target.value)}
                    placeholder="Ví dụ 5.2, 13.75, 21"
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                  />
                  {slideStartsError && <p role="alert" className="text-xs text-rose-700">{slideStartsError}</p>}
                  <div className="flex flex-wrap gap-2 text-xs">
                    <button type="button" className="rounded border bg-white px-2 py-1.5" onClick={() => {
                      const time = presentationVideoRef.current?.currentTime;
                      if (time !== undefined) setSlideStartsText((value) => [value.trim(), time.toFixed(3)].filter(Boolean).join(' '));
                    }}>Thêm mốc đang xem</button>
                    <button type="button" className="rounded bg-emerald-700 px-2 py-1.5 text-white" onClick={applyPresentationVideo}>Gắn theo mốc</button>
                    <button type="button" className="rounded px-2 py-1.5" onClick={() => setPendingPresentationVideo(null)}>Hủy</button>
                  </div>
                </div>
              )}
              {linkedPptxFile && (
                <div className="space-y-2 text-xs text-sky-900 bg-sky-50 border border-sky-200 rounded-lg px-3 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0">
                      PowerPoint: <strong className="font-mono">{linkedPptxFile.fileName}</strong>. LibreOffice dựng ảnh tĩnh cho từng slide. Để giữ hiệu ứng gốc, nạp MP4 xuất từ PowerPoint và đánh dấu mốc chuyển slide, hoặc gắn clip riêng cho từng cảnh.
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={isSlicingFullVideo}
                        onClick={() => fullVideoInputRef.current?.click()}
                        data-testid="doc-linked-pptx-upload-mp4-btn"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-md whitespace-nowrap"
                      >
                        {isSlicingFullVideo ? <Loader2 className="w-3 h-3 animate-spin" /> : <Film className="w-3 h-3" />}
                        <span>Nạp 1 file .mp4 từ PowerPoint</span>
                      </button>
                      <button
                        type="button"
                        disabled={isConvertingPptx}
                        onClick={() => void convertPowerPointSlides(linkedPptxFile)}
                        data-testid="doc-convert-pptx-btn"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded-md whitespace-nowrap"
                      >
                        {isConvertingPptx ? <Loader2 className="w-3 h-3 animate-spin" /> : <Film className="w-3 h-3" />}
                        <span>{isConvertingPptx ? 'Đang chuyển PPTX...' : 'Dựng ảnh slide (LibreOffice)'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadLinkedPptx}
                        data-testid="doc-download-linked-pptx-btn"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-sky-900 bg-white hover:bg-sky-100 border border-sky-300 rounded-md whitespace-nowrap"
                      >
                        <Download className="w-3 h-3" />
                        <span>Tải lại .pptx</span>
                      </button>
                    </div>
                  </div>
                  {pptxConvertNotice && (
                    <div
                      data-testid="doc-pptx-convert-notice"
                      className="text-[11px] bg-white/90 border border-sky-300 text-sky-950 rounded px-2.5 py-1.5"
                    >
                      {pptxConvertNotice}
                    </div>
                  )}
                </div>
              )}

              {mediaActionNotice && (
                <div
                  className={`text-xs rounded-lg px-3 py-2 border ${
                    mediaReportItems.some((it) => it.status !== 'downloaded')
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  }`}
                >
                  {mediaActionNotice}
                </div>
              )}

              {mediaReportItems.some((it) => it.status !== 'downloaded') && (
                <div className="bg-rose-50 border border-rose-200 rounded-lg p-3 space-y-2 text-xs text-rose-900">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 font-semibold">
                      <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      <span>
                        Các cảnh bên dưới chưa có ảnh/media. Hãy copy <strong>Prompt tạo ảnh</strong> hoặc{' '}
                        <strong>Từ khóa tìm ảnh</strong> mà AI viết sẵn để tạo/tìm rồi bấm{' '}
                        <strong>“Upload ảnh vào cảnh”</strong> (hoặc tạm giữ minh họa SVG tự động):
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={isAutoIllustrating}
                      data-testid="doc-auto-illustrate-btn"
                      onClick={() => void handleAutoIllustrateMissing()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded whitespace-nowrap shrink-0"
                    >
                      {isAutoIllustrating ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Sparkles className="w-3 h-3" />
                      )}
                      <span>{isAutoIllustrating ? 'Đang tạo minh họa...' : 'Dùng minh họa tự động'}</span>
                    </button>
                  </div>
                  <div className="space-y-1.5">
                    {mediaReportItems
                      .filter((it) => it.status !== 'downloaded')
                      .map((it) => (
                        <div
                          key={it.sceneId}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-white border border-rose-200 rounded-md px-2.5 py-2"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="font-semibold text-slate-900 truncate">{it.title}</div>
                            <div className="text-[11px] text-rose-700 truncate">
                              {it.error || 'Chưa có ảnh — đang tạm dùng SVG minh họa thay thế'}
                            </div>
                            {it.imagePrompt && (
                              <div className="text-[11px] text-slate-600 line-clamp-1">
                                <span className="font-semibold text-slate-700">Prompt:</span> {it.imagePrompt}
                              </div>
                            )}
                            {it.query && (
                              <div className="text-[11px] text-slate-500 truncate">
                                <span className="font-semibold text-slate-600">Search:</span> {it.query}
                              </div>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            {it.imagePrompt && (
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await navigator.clipboard.writeText(it.imagePrompt!);
                                    setCopiedMissingKey(`${it.sceneId}:prompt`);
                                    setTimeout(() => setCopiedMissingKey(null), 1600);
                                  } catch {
                                    // ignore
                                  }
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded whitespace-nowrap"
                              >
                                {copiedMissingKey === `${it.sceneId}:prompt` ? (
                                  <Check className="w-3 h-3" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                                <span>Copy Prompt</span>
                              </button>
                            )}
                            {it.query && (
                              <>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      await navigator.clipboard.writeText(it.query);
                                      setCopiedMissingKey(`${it.sceneId}:query`);
                                      setTimeout(() => setCopiedMissingKey(null), 1600);
                                    } catch {
                                      // ignore
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded whitespace-nowrap"
                                >
                                  {copiedMissingKey === `${it.sceneId}:query` ? (
                                    <Check className="w-3 h-3" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                  <span>Copy Query</span>
                                </button>
                                <a
                                  href={`https://www.google.com/search?tbm=isch&q=${encodeURIComponent(it.query)}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-sky-800 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded whitespace-nowrap"
                                >
                                  <Search className="w-3 h-3" />
                                  <span>Mở Google Ảnh</span>
                                  <ExternalLink className="w-2.5 h-2.5" />
                                </a>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                uploadTargetSceneIdRef.current = it.sceneId;
                                setSelectedSceneId(it.sceneId);
                                fileInputRef.current?.click();
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded whitespace-nowrap"
                            >
                              <Upload className="w-3 h-3" />
                              <span>Upload ảnh vào cảnh</span>
                            </button>
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              )}

              <p className="text-[11px] text-slate-500">
                1. <strong className="text-slate-700">Copy Prompt</strong> (AI viết storyboard + tạo ảnh lưu <span className="font-mono">assets/</span> hoặc xuất prompt/từ khóa) → 2.{' '}
                <strong className="text-slate-700">Nhập .zip / .pptx / .json</strong> hoặc <strong className="text-slate-700">Dán JSON</strong> (hệ thống tự đọc <span className="font-mono">assetId</span>/<span className="font-mono">assetPath</span> &amp; tự khớp ảnh) → 3.{' '}
                <strong className="text-slate-700">Download Media / Upload bổ sung</strong> nếu còn thiếu → 4.{' '}
                <strong className="text-slate-700">Tạo video tự động</strong> (Remotion render).
              </p>
            </div>
          </section>

          {/* Script & Storyboard / Strict Prompt / JSON Output / Assets Sub-Workspace */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                <button
                  type="button"
                  onClick={() => setEditorSubTab('scenes')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    editorSubTab === 'scenes'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Kịch bản ({storyboard.scenes.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditorSubTab('prompt')}
                  data-testid="doc-subtab-prompt"
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    editorSubTab === 'prompt'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Prompt Web AI</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditorSubTab('json')}
                  data-testid="doc-subtab-json"
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    editorSubTab === 'json'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" />
                  <span>JSON &amp; Schema</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditorSubTab('assets')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    editorSubTab === 'assets'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  <span>Tài nguyên ({assets.length})</span>
                </button>
              </div>

              {editorSubTab === 'scenes' && (
                <button
                  type="button"
                  onClick={handleAddScene}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Thêm cảnh</span>
                </button>
              )}
            </div>

            {/* SUBTAB 1: Script & Storyboard Editor */}
            {editorSubTab === 'scenes' && (
              <div className="p-4 space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Tiêu đề phim tài liệu
                    </label>
                    <input
                      type="text"
                      value={storyboard.title}
                      onChange={(e) =>
                        setStoryboard((p) => ({ ...p, title: e.target.value }))
                      }
                      className="w-full px-3 py-1.5 text-xs font-semibold border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Phụ đề / Luận điểm chính
                    </label>
                    <input
                      type="text"
                      value={storyboard.subtitle}
                      onChange={(e) =>
                        setStoryboard((p) => ({ ...p, subtitle: e.target.value }))
                      }
                      className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-lg"
                    />
                  </div>
                </div>

                {/* Scene List */}
                <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
                  {storyboard.scenes.map((scene, idx) => {
                    const isSelected = selectedScene?.id === scene.id;
                    const meta = DOCUMENTARY_TEMPLATE_META[scene.templateId];
                    const imgUrl =
                      resolvedAssetsBySceneId[scene.id] ||
                      scene.archivalPhotoData?.imageUrl ||
                      scene.documentZoomData?.imageUrl;
                    return (
                      <div
                        key={scene.id}
                        onClick={() => handleSelectScene(scene)}
                        className={`cursor-pointer p-3 rounded-lg border transition-colors flex items-start justify-between gap-3 ${
                          isSelected
                            ? 'bg-amber-50/60 border-amber-400'
                            : 'bg-white border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 tabular-nums">
                            <span className="font-mono font-bold text-slate-800">
                              Cảnh {String(idx + 1).padStart(2, '0')}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-medium text-amber-800">{meta.label}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {scene.startSec.toFixed(1)}s–{scene.endSec.toFixed(1)}s ({scene.durationSec.toFixed(1)}s)
                            </span>
                            {scene.videoUrl ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-indigo-700 font-medium">Có Video</span>
                              </>
                            ) : null}
                            {scene.actualAudioDurationSec ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-emerald-700 font-medium">Đã có TTS</span>
                              </>
                            ) : null}
                          </div>
                          <div className="text-xs font-semibold text-slate-900 truncate">
                            {scene.title}
                          </div>
                          <p className="text-xs text-slate-600 line-clamp-2">{scene.narration}</p>
                        </div>

                        <div
                          className="flex items-center gap-1 shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {scene.videoUrl ? (
                            <Film className="w-5 h-5 text-indigo-600 mr-1.5 shrink-0" />
                          ) : imgUrl ? (
                            <img
                              src={imgUrl}
                              alt={scene.title}
                              referrerPolicy="no-referrer"
                              className="w-10 h-10 object-cover rounded border border-slate-200 mr-1"
                            />
                          ) : null}
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => handleMoveScene(idx, -1)}
                            title="Đẩy lên"
                            className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === storyboard.scenes.length - 1}
                            onClick={() => handleMoveScene(idx, 1)}
                            title="Đẩy xuống"
                            className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={storyboard.scenes.length <= 1}
                            onClick={() => handleDeleteScene(scene.id)}
                            title="Xóa cảnh"
                            className="p-1 text-slate-400 hover:text-rose-600 disabled:opacity-30"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Selected Scene Inspector & Individual Scene Rebuild */}
                {selectedScene && (
                  <div className="pt-4 border-t border-slate-200 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-bold text-slate-900">
                        Chỉnh sửa Cảnh {selectedScene.index + 1}: {selectedScene.title}
                      </h3>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isResyncingSceneTts}
                          onClick={() => void handleResyncSingleSceneTts()}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg whitespace-nowrap"
                        >
                          {isResyncingSceneTts ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Volume2 className="w-3 h-3" />
                          )}
                          <span>Cập nhật TTS cảnh này</span>
                        </button>
                        <button
                          type="button"
                          disabled={isRebuildingScene}
                          onClick={() => void handleRebuildSingleSceneMediaAndTts()}
                          data-testid="doc-regenerate-scene-btn"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-amber-800 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-lg whitespace-nowrap"
                        >
                          {isRebuildingScene ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <RefreshCw className="w-3 h-3" />
                          )}
                          <span>Dựng lại ảnh &amp; TTS cảnh này</span>
                        </button>
                      </div>
                    </div>

                    {sceneStatusMsg && (
                      <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                        {sceneStatusMsg}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Tiêu đề cảnh
                        </label>
                        <input
                          type="text"
                          value={selectedScene.title}
                          onChange={(e) => handleUpdateSelectedScene({ title: e.target.value })}
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Mẫu hình ảnh (Visual Template)
                        </label>
                        <select
                          value={selectedScene.templateId}
                          onChange={(e) =>
                            handleUpdateSelectedScene({
                              templateId: e.target.value as DocumentaryTemplateId,
                            })
                          }
                          className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                        >
                          {(Object.keys(DOCUMENTARY_TEMPLATE_META) as DocumentaryTemplateId[]).map(
                            (tid) => (
                              <option key={tid} value={tid}>
                                {DOCUMENTARY_TEMPLATE_META[tid].label}
                              </option>
                            ),
                          )}
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Lời bình thuyết minh (Narration Script)
                      </label>
                      <textarea
                        rows={3}
                        value={selectedScene.narration}
                        onChange={(e) =>
                          handleUpdateSelectedScene({
                            narration: e.target.value,
                            actualAudioDurationSec: undefined,
                          })
                        }
                        className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                      />
                    </div>

                    {/* Per-scene Auto-linked Asset Status + ImageGen Prompt & Archival Search Query */}
                    {(() => {
                      const sceneImg =
                        resolvedAssetsBySceneId[selectedScene.id] ||
                        selectedScene.archivalPhotoData?.imageUrl ||
                        selectedScene.documentZoomData?.imageUrl ||
                        selectedScene.customCompositionData?.imageUrl ||
                        selectedScene.imageUrl;
                      const sceneImgPrompt =
                        selectedScene.imagePrompt ||
                        selectedScene.archivalPhotoData?.imagePrompt ||
                        selectedScene.documentZoomData?.imagePrompt ||
                        selectedScene.customCompositionData?.imagePrompt ||
                        '';
                      const sceneImgQuery =
                        selectedScene.imageQuery ||
                        selectedScene.archivalPhotoData?.imageQuery ||
                        selectedScene.documentZoomData?.imageQuery ||
                        selectedScene.customCompositionData?.imageQuery ||
                        '';
                      const hasLinkedMedia = Boolean(selectedScene.videoUrl || sceneImg);

                      return (
                        <div className="bg-amber-50/50 border border-amber-200/80 rounded-lg p-3 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <div className="text-[11px] font-semibold text-slate-800">
                                Ảnh minh họa, Prompt tạo ảnh &amp; Từ khóa tìm kiếm
                              </div>
                              <span
                                className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${
                                  hasLinkedMedia
                                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                    : 'bg-amber-100/80 border-amber-300 text-amber-900'
                                }`}
                              >
                                {hasLinkedMedia
                                  ? 'Đã tự khớp ảnh/video'
                                  : 'Chưa có ảnh — copy Prompt/Query để tạo/tìm & upload'}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {sceneImgPrompt && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      await navigator.clipboard.writeText(sceneImgPrompt);
                                      setCopiedSceneImagePrompt(true);
                                      setTimeout(() => setCopiedSceneImagePrompt(false), 1800);
                                    } catch {
                                      // ignore
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 rounded whitespace-nowrap"
                                >
                                  {copiedSceneImagePrompt ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                                  <span>{copiedSceneImagePrompt ? 'Đã copy Prompt' : 'Copy ImagePrompt'}</span>
                                </button>
                              )}
                              {sceneImgQuery && (
                                <>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      try {
                                        await navigator.clipboard.writeText(sceneImgQuery);
                                        setCopiedSceneQuery(true);
                                        setTimeout(() => setCopiedSceneQuery(false), 1800);
                                      } catch {
                                        // ignore
                                      }
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded whitespace-nowrap"
                                  >
                                    {copiedSceneQuery ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                                    <span>{copiedSceneQuery ? 'Đã copy Từ khóa' : 'Copy Từ khóa'}</span>
                                  </button>
                                  <a
                                    href={`https://www.google.com/search?tbm=isch&q=${encodeURIComponent(sceneImgQuery)}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium text-sky-800 bg-white hover:bg-sky-50 border border-sky-200 rounded whitespace-nowrap"
                                  >
                                    <Search className="w-3 h-3" />
                                    <span>Tìm Google Ảnh</span>
                                    <ExternalLink className="w-2.5 h-2.5" />
                                  </a>
                                </>
                              )}
                              <button
                                type="button"
                                disabled={isFindingSceneMedia}
                                onClick={() => void handleSearchSingleSceneMedia()}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold text-sky-900 bg-sky-50 hover:bg-sky-100 border border-sky-200 disabled:opacity-50 rounded whitespace-nowrap"
                              >
                                {isFindingSceneMedia ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Download className="w-3 h-3" />
                                )}
                                <span>Tìm ảnh cảnh này</span>
                              </button>
                              <button
                                type="button"
                                disabled={isAutoIllustrating}
                                data-testid="doc-scene-auto-illustrate-btn"
                                title="Tìm ảnh mở trên Internet (Wikimedia, Wikipedia, NASA, Openverse, LOC) bằng từ khóa mở rộng + tự tạo thẻ đồ họa vector SVG (chữ, số liệu, thanh tiến trình, mũi tên) từ nội dung cảnh. Bấm nhiều lần để đổi kiểu bố cục."
                                onClick={() => void handleAutoIllustrateMissing(selectedScene.id)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold text-indigo-900 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 disabled:opacity-50 rounded whitespace-nowrap"
                              >
                                {isAutoIllustrating ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Sparkles className="w-3 h-3" />
                                )}
                                <span>Tự minh họa</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  uploadTargetSceneIdRef.current = selectedScene.id;
                                  fileInputRef.current?.click();
                                }}
                                data-testid="doc-scene-card-upload-btn"
                                className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded whitespace-nowrap"
                              >
                                <Upload className="w-3 h-3" />
                                <span>Upload ảnh vào cảnh</span>
                              </button>
                            </div>
                          </div>

                          <div className="text-[10px] text-slate-500">
                            <strong>Tự minh họa</strong> = tìm ảnh mở trên Internet theo từ khóa mở rộng + tự dựng đồ họa vector SVG (thẻ tóm tắt, số liệu, mũi tên) từ nội dung cảnh.
                          </div>

                          {sceneStatusMsg && (
                            <div
                              data-testid="doc-media-card-status-msg"
                              className="text-[11px] text-indigo-900 bg-indigo-50 border border-indigo-200 rounded px-2.5 py-1.5"
                            >
                              {sceneStatusMsg}
                            </div>
                          )}

                          {sceneImg && !selectedScene.videoUrl && (
                            <div className="flex items-center gap-2.5 bg-white border border-slate-200 rounded-md p-2">
                              <img
                                src={sceneImg}
                                alt={selectedScene.title}
                                referrerPolicy="no-referrer"
                                className="w-20 h-12 object-cover rounded border border-slate-200 shrink-0"
                              />
                              <div className="min-w-0 flex-1 text-[11px] text-slate-600 space-y-0.5">
                                <div className="font-semibold text-slate-800 truncate">
                                  Đã gắn vào cảnh{selectedScene.assetPath ? ` · ${selectedScene.assetPath}` : ''}
                                </div>
                                <div className="font-mono text-[10px] text-slate-400 truncate">
                                  {sceneImg}
                                </div>
                              </div>
                            </div>
                          )}

                          {selectedScene.visualDescription && (
                            <div className="text-[11px] text-slate-600 bg-white/80 border border-amber-200/70 rounded px-2.5 py-1.5">
                              <span className="font-semibold text-slate-700">Mô tả bố cục (visualDescription):</span>{' '}
                              {selectedScene.visualDescription}
                            </div>
                          )}

                          <div>
                            <label className="block text-[10px] text-slate-600 mb-1">
                              Prompt tạo ảnh AI cho cảnh (ImagePrompt — dùng tạo ảnh ngoài nếu AI web chưa tạo sẵn)
                            </label>
                            <textarea
                              rows={2}
                              value={sceneImgPrompt}
                              onChange={(e) => {
                                const nextPrompt = e.target.value;
                                handleUpdateSelectedScene({
                                  imagePrompt: nextPrompt,
                                  ...(selectedScene.archivalPhotoData
                                    ? { archivalPhotoData: { ...selectedScene.archivalPhotoData, imagePrompt: nextPrompt } }
                                    : {}),
                                  ...(selectedScene.documentZoomData
                                    ? { documentZoomData: { ...selectedScene.documentZoomData, imagePrompt: nextPrompt } }
                                    : {}),
                                  ...(selectedScene.customCompositionData
                                    ? { customCompositionData: { ...selectedScene.customCompositionData, imagePrompt: nextPrompt } }
                                    : {}),
                                });
                              }}
                              placeholder="Prompt tiếng Anh chi tiết để tạo ảnh riêng cho cảnh này bằng ImageGen..."
                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-600 mb-1">
                              Từ khóa tìm ảnh tư liệu (ImageQuery — Wikimedia / Wikipedia / NASA / Openverse / LOC)
                            </label>
                            <input
                              type="text"
                              value={sceneImgQuery}
                              onChange={(e) => {
                                const nextQuery = e.target.value;
                                handleUpdateSelectedScene({
                                  imageQuery: nextQuery,
                                  ...(selectedScene.archivalPhotoData
                                    ? { archivalPhotoData: { ...selectedScene.archivalPhotoData, imageQuery: nextQuery } }
                                    : {}),
                                  ...(selectedScene.documentZoomData
                                    ? { documentZoomData: { ...selectedScene.documentZoomData, imageQuery: nextQuery } }
                                    : {}),
                                  ...(selectedScene.customCompositionData
                                    ? { customCompositionData: { ...selectedScene.customCompositionData, imageQuery: nextQuery } }
                                    : {}),
                                });
                              }}
                              placeholder="Từ khóa tiếng Anh tìm ảnh tư liệu thật..."
                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                            />
                          </div>
                        </div>
                      );
                    })()}

                    {/* Template-specific field editors */}
                    {selectedScene.templateId === 'chapter-card' && selectedScene.chapterData && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 p-3 rounded-lg border border-slate-200">
                        <div>
                          <label className="block text-[11px] text-slate-600 mb-1">Số chương</label>
                          <input
                            type="text"
                            value={selectedScene.chapterData.chapterNumber}
                            onChange={(e) =>
                              handleUpdateSelectedScene({
                                chapterData: {
                                  ...selectedScene.chapterData!,
                                  chapterNumber: e.target.value,
                                },
                              })
                            }
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-600 mb-1">Mốc thời kỳ</label>
                          <input
                            type="text"
                            value={selectedScene.chapterData.eraLabel}
                            onChange={(e) =>
                              handleUpdateSelectedScene({
                                chapterData: {
                                  ...selectedScene.chapterData!,
                                  eraLabel: e.target.value,
                                },
                              })
                            }
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] text-slate-600 mb-1">Tiêu đề chương</label>
                          <input
                            type="text"
                            value={selectedScene.chapterData.title}
                            onChange={(e) =>
                              handleUpdateSelectedScene({
                                chapterData: {
                                  ...selectedScene.chapterData!,
                                  title: e.target.value,
                                },
                              })
                            }
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                          />
                        </div>
                      </div>
                    )}

                    {selectedScene.templateId === 'archival-photo' &&
                      selectedScene.archivalPhotoData && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 p-3 rounded-lg border border-slate-200">
                          <div>
                            <label className="block text-[11px] text-slate-600 mb-1">
                              Chú thích ảnh
                            </label>
                            <input
                              type="text"
                              value={selectedScene.archivalPhotoData.caption}
                              onChange={(e) =>
                                handleUpdateSelectedScene({
                                  archivalPhotoData: {
                                    ...selectedScene.archivalPhotoData!,
                                    caption: e.target.value,
                                  },
                                })
                              }
                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-600 mb-1">
                              Chuyển động Ken Burns
                            </label>
                            <select
                              value={selectedScene.archivalPhotoData.kenBurnsDirection || 'zoom-in'}
                              onChange={(e) => {
                                const dir = e.target.value as
                                  | 'zoom-in'
                                  | 'zoom-out'
                                  | 'pan-left'
                                  | 'pan-right'
                                  | 'none';
                                handleUpdateSelectedScene({
                                  imageFit: dir === 'none' ? 'contain' : 'cover',
                                  archivalPhotoData: {
                                    ...selectedScene.archivalPhotoData!,
                                    kenBurnsDirection: dir,
                                    imageFit: dir === 'none' ? 'contain' : 'cover',
                                  },
                                });
                              }}
                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                            >
                              <option value="zoom-in">Zoom In chậm</option>
                              <option value="zoom-out">Zoom Out chậm</option>
                              <option value="pan-left">Pan Trái</option>
                              <option value="pan-right">Pan Phải</option>
                              <option value="none">Không zoom / Giữ nguyên toàn ảnh (contain)</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-600 mb-1">
                              Năm / Nguồn lưu trữ
                            </label>
                            <input
                              type="text"
                              value={selectedScene.archivalPhotoData.yearLabel || ''}
                              onChange={(e) =>
                                handleUpdateSelectedScene({
                                  archivalPhotoData: {
                                    ...selectedScene.archivalPhotoData!,
                                    yearLabel: e.target.value,
                                  },
                                })
                              }
                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-600 mb-1">
                              Nguồn lưu trữ / Credit
                            </label>
                            <input
                              type="text"
                              value={selectedScene.archivalPhotoData.sourceCredit || ''}
                              onChange={(e) =>
                                handleUpdateSelectedScene({
                                  archivalPhotoData: {
                                    ...selectedScene.archivalPhotoData!,
                                    sourceCredit: e.target.value,
                                  },
                                })
                              }
                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                            />
                          </div>
                          <div className="sm:col-span-2 pt-1">
                            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(
                                  selectedScene.denseVisualContent ??
                                    selectedScene.archivalPhotoData.denseVisualContent,
                                )}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  handleUpdateSelectedScene({
                                    denseVisualContent: checked,
                                    imageFit: checked ? 'contain' : 'cover',
                                    archivalPhotoData: {
                                      ...selectedScene.archivalPhotoData!,
                                      denseVisualContent: checked,
                                      kenBurnsDirection: checked ? 'none' : 'zoom-in',
                                      imageFit: checked ? 'contain' : 'cover',
                                      sepiaTone: checked ? false : selectedScene.archivalPhotoData!.sepiaTone,
                                    },
                                  });
                                }}
                                className="rounded border-slate-300"
                              />
                              <span>
                                Ảnh chứa nhiều chữ / chi tiết (Không zoom, không cắt, chỉ khoanh/chỉ focusCallouts — không đè card)
                              </span>
                            </label>
                          </div>
                        </div>
                      )}

                    {selectedScene.templateId === 'document-zoom' &&
                      selectedScene.documentZoomData && (
                        <div className="space-y-2.5 bg-slate-50 p-3 rounded-lg border border-slate-200">
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[11px] text-slate-600 mb-1">
                                Tên văn bản gốc
                              </label>
                              <input
                                type="text"
                                value={selectedScene.documentZoomData.documentTitle}
                                onChange={(e) =>
                                  handleUpdateSelectedScene({
                                    documentZoomData: {
                                      ...selectedScene.documentZoomData!,
                                      documentTitle: e.target.value,
                                    },
                                  })
                                }
                                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] text-slate-600 mb-1">
                                Đoạn chữ tô sáng (Highlight)
                              </label>
                              <input
                                type="text"
                                value={selectedScene.documentZoomData.highlightText}
                                onChange={(e) =>
                                  handleUpdateSelectedScene({
                                    documentZoomData: {
                                      ...selectedScene.documentZoomData!,
                                      highlightText: e.target.value,
                                    },
                                  })
                                }
                                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                              />
                            </div>
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-600 mb-1">
                              Nội dung văn bản (mỗi dòng 1 câu)
                            </label>
                            <textarea
                              rows={3}
                              value={selectedScene.documentZoomData.excerptLines.join('\n')}
                              onChange={(e) =>
                                handleUpdateSelectedScene({
                                  documentZoomData: {
                                    ...selectedScene.documentZoomData!,
                                    excerptLines: e.target.value
                                      .split('\n')
                                      .map((l) => l.trim())
                                      .filter(Boolean),
                                  },
                                })
                              }
                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                            />
                          </div>
                        </div>
                      )}

                    {selectedScene.templateId === 'quote-card' && selectedScene.quoteCardData && (
                      <div className="space-y-2.5 bg-slate-50 p-3 rounded-lg border border-slate-200">
                        <div>
                          <label className="block text-[11px] text-slate-600 mb-1">
                            Nội dung trích dẫn
                          </label>
                          <textarea
                            rows={2}
                            value={selectedScene.quoteCardData.quote}
                            onChange={(e) =>
                              handleUpdateSelectedScene({
                                quoteCardData: {
                                  ...selectedScene.quoteCardData!,
                                  quote: e.target.value,
                                },
                              })
                            }
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={selectedScene.quoteCardData.author}
                            onChange={(e) =>
                              handleUpdateSelectedScene({
                                quoteCardData: {
                                  ...selectedScene.quoteCardData!,
                                  author: e.target.value,
                                },
                              })
                            }
                            placeholder="Tác giả"
                            className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                          />
                          <input
                            type="text"
                            value={selectedScene.quoteCardData.roleOrContext}
                            onChange={(e) =>
                              handleUpdateSelectedScene({
                                quoteCardData: {
                                  ...selectedScene.quoteCardData!,
                                  roleOrContext: e.target.value,
                                },
                              })
                            }
                            placeholder="Chức danh / Bối cảnh"
                            className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                          />
                        </div>
                      </div>
                    )}

                    {selectedScene.templateId === 'timeline-comparison' &&
                      selectedScene.timelineComparisonData && (
                        <div className="space-y-2.5 bg-slate-50 p-3 rounded-lg border border-slate-200">
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[11px] text-slate-600 mb-1">
                                Chế độ hiển thị
                              </label>
                              <select
                                value={selectedScene.timelineComparisonData.mode}
                                onChange={(e) =>
                                  handleUpdateSelectedScene({
                                    timelineComparisonData: {
                                      ...selectedScene.timelineComparisonData!,
                                      mode: e.target.value as
                                        | 'timeline'
                                        | 'flowchart'
                                        | 'comparison',
                                    },
                                  })
                                }
                                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                              >
                                <option value="timeline">Timeline (Niên biểu)</option>
                                <option value="flowchart">Flowchart (Lưu đồ nhân quả)</option>
                                <option value="comparison">Comparison (Bảng đối chiếu)</option>
                              </select>
                            </div>
                            <div>
                              <label className="block text-[11px] text-slate-600 mb-1">
                                Tiêu đề biểu đồ
                              </label>
                              <input
                                type="text"
                                value={selectedScene.timelineComparisonData.heading}
                                onChange={(e) =>
                                  handleUpdateSelectedScene({
                                    timelineComparisonData: {
                                      ...selectedScene.timelineComparisonData!,
                                      heading: e.target.value,
                                    },
                                  })
                                }
                                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                              />
                            </div>
                          </div>
                        </div>
                      )}

                    {selectedScene.templateId === 'schematic-diagram' &&
                      selectedScene.schematicDiagramData && (
                        <div className="space-y-2 bg-slate-50 p-3 rounded-lg border border-slate-200">
                          <label className="block text-[11px] text-slate-600">
                            Tiêu đề sơ đồ 2D ({selectedScene.schematicDiagramData.nodes.length} nút,{' '}
                            {selectedScene.schematicDiagramData.edges.length} luồng kết nối)
                          </label>
                          <input
                            type="text"
                            value={selectedScene.schematicDiagramData.heading}
                            onChange={(e) =>
                              handleUpdateSelectedScene({
                                schematicDiagramData: {
                                  ...selectedScene.schematicDiagramData!,
                                  heading: e.target.value,
                                },
                              })
                            }
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                          />
                        </div>
                      )}

                    {/* Bootstrap 5 / Modern CSS / Custom Studio Component Overlay Editor */}
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-[11px] font-semibold text-slate-800">
                          Thẻ Bootstrap / CSS Overlay (Kho Component dùng chung)
                        </div>
                        {selectedScene.componentOverlay && (
                          <button
                            type="button"
                            onClick={() => handleUpdateSelectedScene({ componentOverlay: undefined })}
                            className="text-[11px] text-rose-700 hover:underline font-medium"
                          >
                            Gỡ thẻ Overlay
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <select
                          value={selectedScene.componentOverlay?.variant || ''}
                          data-testid="doc-scene-overlay-variant-select"
                          onChange={(e) => {
                            const nextVar = e.target.value;
                            if (!nextVar) {
                              handleUpdateSelectedScene({ componentOverlay: undefined });
                              return;
                            }
                            const meta = availableOverlayComponents.find((c) => c.variant === nextVar);
                            handleUpdateSelectedScene({
                              componentOverlay: {
                                variant: nextVar,
                                title:
                                  selectedScene.componentOverlay?.title ||
                                  meta?.label ||
                                  selectedScene.title,
                                subtitle:
                                  selectedScene.componentOverlay?.subtitle ||
                                  meta?.description.slice(0, 64),
                                badge: selectedScene.componentOverlay?.badge || 'KEY INSIGHT',
                                placement: selectedScene.componentOverlay?.placement || 'bottom-right',
                                progressPercent:
                                  nextVar === 'bs-progress-meter'
                                    ? selectedScene.componentOverlay?.progressPercent ?? 82
                                    : selectedScene.componentOverlay?.progressPercent,
                                items: selectedScene.componentOverlay?.items,
                              },
                            });
                          }}
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                        >
                          <option value="">-- Không dùng thẻ Overlay --</option>
                          {availableOverlayComponents.map((c) => (
                            <option key={c.variant} value={c.variant}>
                              [{c.variant}] {c.label}
                            </option>
                          ))}
                        </select>

                        {selectedScene.componentOverlay && (
                          <select
                            value={selectedScene.componentOverlay.placement || 'bottom-right'}
                            onChange={(e) =>
                              handleUpdateSelectedScene({
                                componentOverlay: {
                                  ...selectedScene.componentOverlay!,
                                  placement: e.target.value as DocumentaryOverlayPlacement,
                                },
                              })
                            }
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                          >
                            <option value="auto">Tự động (Không chèn đè)</option>
                            <option value="bottom-right">Góc dưới phải / Bố cục chia cột</option>
                            <option value="top-right">Góc trên phải</option>
                            <option value="center-low">Phía dưới</option>
                          </select>
                        )}
                      </div>
                      {getSceneOverlays(selectedScene).length > 1 && (
                        <div className="text-[11px] text-sky-800 bg-sky-50 border border-sky-200 rounded px-2.5 py-1.5">
                          Cảnh này đang dùng {getSceneOverlays(selectedScene).length} thẻ Bootstrap/CSS trong{' '}
                          <span className="font-mono">componentOverlays</span> — bộ chia vùng tự động xếp không chèn đè nhau.
                        </div>
                      )}

                      {selectedScene.componentOverlay && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={selectedScene.componentOverlay.title}
                            onChange={(e) =>
                              handleUpdateSelectedScene({
                                componentOverlay: {
                                  ...selectedScene.componentOverlay!,
                                  title: e.target.value,
                                },
                              })
                            }
                            placeholder="Tiêu đề thẻ Bootstrap / CSS"
                            className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                          />
                          <input
                            type="text"
                            value={selectedScene.componentOverlay.subtitle || ''}
                            onChange={(e) =>
                              handleUpdateSelectedScene({
                                componentOverlay: {
                                  ...selectedScene.componentOverlay!,
                                  subtitle: e.target.value,
                                },
                              })
                            }
                            placeholder="Mô tả ngắn trên thẻ"
                            className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                          />
                        </div>
                      )}
                    </div>

                    {/* Universal Media Uploader (Image + Video) for selected scene */}
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-[11px] font-semibold text-slate-800">
                            Video / Ảnh minh họa cho Cảnh {selectedScene.index + 1}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Upload video (MP4, WebM, MOV · tối đa 120MB) làm nền / khung chiếu hoặc ảnh (PNG, JPG, WebP).
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            data-testid="doc-scene-upload-media-btn"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg whitespace-nowrap"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            <span>Upload Video / Ảnh</span>
                          </button>
                          {(selectedScene.pptxStillUrl || hasPowerPointVideo(selectedScene) || selectedScene.pptxUseEditableLayout) && (
                            <button
                              type="button"
                              onClick={() => handleUpdateSelectedScene({ pptxUseEditableLayout: !selectedScene.pptxUseEditableLayout })}
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                            >
                              {selectedScene.pptxUseEditableLayout ? 'Dùng ảnh / video PowerPoint' : 'Dùng bố cục chỉnh sửa'}
                            </button>
                          )}
                          {selectedScene.videoUrl && (
                            <button
                              type="button"
                              onClick={() => {
                                const linkedVideo = storyboard.assets?.find((asset) => asset.kind === 'video' && asset.url === selectedScene.videoUrl);
                                handleUpdateSelectedScene({
                                  videoUrl: undefined,
                                  videoClipStartSec: undefined,
                                  videoClipEndSec: undefined,
                                  pptxVideo: undefined,
                                  ...(linkedVideo && {
                                    assetId: selectedScene.assetId === linkedVideo.id ? undefined : selectedScene.assetId,
                                    assetPath: linkedVideo.assetPath && selectedScene.assetPath === linkedVideo.assetPath ? undefined : selectedScene.assetPath,
                                    archivalPhotoData: selectedScene.archivalPhotoData?.assetId === linkedVideo.id
                                      ? { ...selectedScene.archivalPhotoData, assetId: undefined }
                                      : selectedScene.archivalPhotoData,
                                    customCompositionData: selectedScene.customCompositionData?.assetId === linkedVideo.id
                                      ? { ...selectedScene.customCompositionData, assetId: undefined }
                                      : selectedScene.customCompositionData,
                                    documentZoomData: selectedScene.documentZoomData?.assetId === linkedVideo.id
                                      ? { ...selectedScene.documentZoomData, assetId: undefined }
                                      : selectedScene.documentZoomData,
                                  }),
                                });
                              }}
                              data-testid="doc-scene-remove-video-btn"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg whitespace-nowrap"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>Gỡ video</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {selectedScene.videoUrl && (
                        <div className="space-y-2">
                          <video
                            controls
                            muted
                            src={selectedScene.videoUrl}
                            className="w-full max-h-44 rounded border border-slate-300 bg-black"
                          />
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                            <label className="block text-[10.5px] text-slate-600">
                              <span className="font-semibold">Đồng bộ Video ↔ Audio</span>
                              <select
                                data-testid="doc-scene-video-sync-select"
                                value={selectedScene.videoSyncMode || 'fit-speed'}
                                onChange={(e) =>
                                  handleUpdateSelectedScene({
                                    videoSyncMode: e.target.value as DocumentaryVideoSyncMode,
                                  })
                                }
                                className="mt-0.5 w-full px-2 py-1 text-xs bg-white border border-slate-200 rounded"
                              >
                                <option value="fit-speed">Co/giãn tốc độ khớp Audio (fit-speed)</option>
                                <option value="hold-last-frame">Giữ khung cuối chờ Audio</option>
                                <option value="loop">Lặp lại video</option>
                              </select>
                            </label>
                            <label className="block text-[10.5px] text-slate-600">
                              <span>Mốc bắt đầu đoạn video (s)</span>
                              <input
                                type="number"
                                step="0.1"
                                min={0}
                                value={selectedScene.videoClipStartSec ?? ''}
                                placeholder="0"
                                onChange={(e) =>
                                  handleUpdateSelectedScene({
                                    videoClipStartSec:
                                      e.target.value === ''
                                        ? undefined
                                        : Math.max(0, Number(e.target.value) || 0),
                                  })
                                }
                                className="mt-0.5 w-full px-2 py-1 text-xs font-mono bg-white border border-slate-200 rounded"
                              />
                            </label>
                            <label className="block text-[10.5px] text-slate-600">
                              <span>Mốc kết thúc đoạn video (s)</span>
                              <input
                                type="number"
                                step="0.1"
                                min={0}
                                value={selectedScene.videoClipEndSec ?? ''}
                                placeholder="Hết clip"
                                onChange={(e) =>
                                  handleUpdateSelectedScene({
                                    videoClipEndSec:
                                      e.target.value === ''
                                        ? undefined
                                        : Math.max(0, Number(e.target.value) || 0),
                                  })
                                }
                                className="mt-0.5 w-full px-2 py-1 text-xs font-mono bg-white border border-slate-200 rounded"
                              />
                            </label>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* SUBTAB 2: Strict Web AI Prompt Generator & Quick JSON Paste */}
            {editorSubTab === 'prompt' && (
              <div className="p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                  <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setPromptMode('storyboard-json')}
                      data-testid="doc-prompt-mode-storyboard"
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        promptMode === 'storyboard-json'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Storyboard Video JSON
                    </button>
                    <button
                      type="button"
                      onClick={() => setPromptMode('pptx-json-video')}
                      data-testid="doc-prompt-mode-pptx"
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        promptMode === 'pptx-json-video'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      PowerPoint (PPTX) + JSON (ZIP)
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <h3 className="text-xs font-bold text-slate-900">
                      {promptMode === 'pptx-json-video'
                        ? 'Prompt yêu cầu Web AI xuất gói ZIP gồm PowerPoint (.pptx) + JSON liên kết'
                        : 'Prompt chuẩn hóa ép xuất đúng file JSON Storyboard'}
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      {promptMode === 'pptx-json-video'
                        ? `Tự động đồng bộ theo chủ đề, ngôn ngữ (${language}), tỉ lệ (${aspectRatio}) và thời lượng (${targetDurationMinutes} phút). Copy sang ChatGPT / Gemini Web / Claude để AI xuất gói .zip gồm file PowerPoint có animation + file JSON + ảnh Internet; sau đó bạn dùng "Nhập .zip / .json" để preview từng slide, sửa component và để App render Audio + MP4.`
                        : `Tự động đồng bộ theo chủ đề, ngôn ngữ (${language}), tỉ lệ (${aspectRatio}) và thời lượng tham khảo (${targetDurationMinutes} phút). Copy sang ChatGPT / Gemini Web / Claude rồi nhập file .json / .zip hoặc dán JSON kết quả vào bên dưới.`}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopyStrictPrompt(promptMode)}
                      data-testid="doc-copy-prompt-btn"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg whitespace-nowrap shrink-0"
                    >
                      {copiedPrompt || copiedPptxPrompt ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {copiedPrompt || copiedPptxPrompt ? 'Đã sao chép Prompt' : 'Copy Prompt'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadStrictPrompt}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg whitespace-nowrap shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Tải .prompt.txt</span>
                    </button>
                  </div>
                </div>

                <textarea
                  readOnly
                  rows={14}
                  value={activePromptText}
                  data-testid="doc-strict-prompt-textarea"
                  className="w-full px-3 py-2.5 text-[11px] leading-relaxed font-mono bg-slate-950 text-slate-100 rounded-lg border border-slate-800 focus:outline-none"
                />

                <div className="pt-3 border-t border-slate-200 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-bold text-slate-900">
                      Dán hoặc nhập file JSON Output từ Web AI
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <PasteButton
                        label="Dán JSON từ Clipboard"
                        targetRef={jsonTextareaRef}
                        onPaste={(text) => {
                          applyJsonTextToStoryboard(text, false);
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => jsonFileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-md whitespace-nowrap shrink-0"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Nhập .zip / .pptx / .json</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => applyJsonTextToStoryboard(jsonDraft, true)}
                        data-testid="doc-apply-json-from-prompt-btn"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Kiểm tra &amp; Áp dụng JSON</span>
                      </button>
                    </div>
                  </div>

                  {jsonApplyNotice && (
                    <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                      {jsonApplyNotice}
                    </div>
                  )}

                  {jsonValidationErrors.length > 0 && (
                    <div className="bg-rose-50 border border-rose-200 rounded-lg p-3 text-xs text-rose-800 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold">
                          Phát hiện {jsonValidationErrors.length} lỗi JSON Schema:
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyRepairPrompt()}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-rose-900 bg-white border border-rose-300 rounded hover:bg-rose-100 whitespace-nowrap"
                        >
                          {copiedRepairPrompt ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedRepairPrompt ? 'Đã copy Prompt sửa lỗi' : 'Copy Prompt sửa lỗi'}</span>
                        </button>
                      </div>
                      <div className="space-y-0.5 font-mono text-[11px]">
                        {jsonValidationErrors.map((err, i) => (
                          <div key={i}>{err}</div>
                        ))}
                      </div>
                    </div>
                  )}

                  <textarea
                    rows={6}
                    value={jsonDraft}
                    onChange={(e) => setJsonDraft(e.target.value)}
                    placeholder="Dán raw JSON hoặc khối ```json ... ``` mà Web AI trả về tại đây..."
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 text-slate-900 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-amber-500/30"
                  />
                </div>
              </div>
            )}

            {/* SUBTAB 3: Storyboard JSON Output & JSON Schema Validation */}
            {editorSubTab === 'json' && (
              <div className="p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs">
                    {jsonValidationOk ? (
                      <span className="text-emerald-700 font-semibold">
                        JSON Schema hợp lệ ({storyboard.scenes.length} cảnh)
                      </span>
                    ) : (
                      <span className="text-rose-700 font-semibold">
                        Phát hiện {jsonValidationErrors.length} lỗi Schema
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <PasteButton
                      targetRef={jsonTextareaRef}
                      onPaste={(text) => {
                        applyJsonTextToStoryboard(text, false);
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => jsonFileInputRef.current?.click()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded whitespace-nowrap"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Nhập .zip / .pptx / .json</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleApplyJsonDraft}
                      data-testid="doc-apply-json-btn"
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg whitespace-nowrap"
                    >
                      Kiểm tra &amp; Áp dụng JSON
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadStoryboardJson}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Xuất .json</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowSchemaModal((s) => !s)}
                      className="px-2.5 py-1 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded whitespace-nowrap"
                    >
                      {showSchemaModal ? 'Ẩn JSON Schema' : 'Xem JSON Schema'}
                    </button>
                  </div>
                </div>

                {jsonApplyNotice && (
                  <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                    {jsonApplyNotice}
                  </div>
                )}

                {jsonValidationErrors.length > 0 && (
                  <div className="bg-rose-50 border border-rose-200 rounded-lg p-3 text-xs text-rose-800 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold">Lỗi kiểm tra cấu trúc JSON:</span>
                      <button
                        type="button"
                        onClick={() => void handleCopyRepairPrompt()}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-rose-900 bg-white border border-rose-300 rounded hover:bg-rose-100 whitespace-nowrap"
                      >
                        {copiedRepairPrompt ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedRepairPrompt ? 'Đã copy Prompt sửa lỗi' : 'Copy Prompt sửa lỗi'}</span>
                      </button>
                    </div>
                    <div className="space-y-1">
                      {jsonValidationErrors.map((err, i) => (
                        <div key={i}>{err}</div>
                      ))}
                    </div>
                  </div>
                )}

                {showSchemaModal && (
                  <pre className="p-3 bg-slate-900 text-slate-100 text-[11px] font-mono rounded-lg max-h-56 overflow-auto">
                    {JSON.stringify(DOCUMENTARY_STORYBOARD_JSON_SCHEMA, null, 2)}
                  </pre>
                )}

                <textarea
                  ref={jsonTextareaRef}
                  rows={16}
                  value={jsonDraft}
                  onChange={(e) => setJsonDraft(e.target.value)}
                  data-testid="doc-json-editor-textarea"
                  className="w-full px-3 py-2.5 text-xs font-mono bg-slate-950 text-slate-100 rounded-lg border border-slate-800"
                />
              </div>
            )}

            {/* SUBTAB 3: Image & Video Upload + Reference Assets */}
            {editorSubTab === 'assets' && (
              <div className="p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-dashed border-slate-300 rounded-xl p-4">
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold text-slate-900">
                      Tải ảnh hoặc video tư liệu cho các cảnh
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Hỗ trợ ảnh (PNG, JPG, WebP) và video (MP4, WebM, MOV · tối đa 120MB).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Chọn ảnh / video tải lên</span>
                  </button>
                </div>

                {assets.length === 0 ? (
                  <div className="text-center py-8 text-xs text-slate-500">
                    Chưa có ảnh hoặc video tư liệu nào được nạp. Bạn có thể tải tệp lên hoặc bấm{' '}
                    <strong>“Tạo video tự động”</strong> để hệ thống tự tìm kiếm ảnh tư liệu.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {assets.map((asset) => {
                      const chosenSceneId =
                        assetTargetSceneById[asset.id] &&
                        storyboard.scenes.some((sc) => sc.id === assetTargetSceneById[asset.id])
                          ? assetTargetSceneById[asset.id]
                          : selectedScene?.id || storyboard.scenes[0]?.id || '';
                      return (
                        <div
                          key={asset.id}
                          data-testid={`doc-asset-card-${asset.id}`}
                          className="border border-slate-200 rounded-lg overflow-hidden bg-white flex flex-col"
                        >
                          <div className="aspect-video bg-slate-100 overflow-hidden">
                            {asset.kind === 'video' ? (
                              <video
                                controls
                                muted
                                preload="metadata"
                                src={asset.url}
                                className="w-full h-full object-cover bg-black"
                              />
                            ) : (
                              <img
                                src={asset.url}
                                alt={asset.name}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            )}
                          </div>
                          <div className="p-2.5 space-y-2">
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-slate-900 truncate">
                                {asset.name}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate">
                                {asset.credit || asset.source}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <select
                                value={chosenSceneId}
                                data-testid={`doc-asset-scene-select-${asset.id}`}
                                onChange={(e) =>
                                  setAssetTargetSceneById((prev) => ({
                                    ...prev,
                                    [asset.id]: e.target.value,
                                  }))
                                }
                                className="flex-1 min-w-0 px-2 py-1 text-[11px] bg-slate-50 border border-slate-200 rounded"
                              >
                                {storyboard.scenes.map((sc) => (
                                  <option key={sc.id} value={sc.id}>
                                    Cảnh {sc.index + 1}: {sc.title}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                disabled={!chosenSceneId}
                                data-testid={`doc-asset-assign-btn-${asset.id}`}
                                onClick={() => assignAssetToScene(asset, chosenSceneId)}
                                className="px-2.5 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded whitespace-nowrap shrink-0"
                              >
                                Gán vào cảnh
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>

        {/* RIGHT COLUMN: Live Remotion Player Preview + Render Audio/MP4 + Status (scrolls together with Left Column) */}
        <div className="lg:col-span-5 space-y-3" data-testid="doc-right-column">
          <section className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Xem trước Remotion Studio
                </h2>
                <p className="text-[11px] text-slate-500 tabular-nums">
                  {stageDims.width}×{stageDims.height} · {fps}fps · {totalFrames} frames · Click vào thành phần để sửa/xóa
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="doc-open-fullscreen-editor-btn"
                  onClick={() => openFullscreenEditor()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-md whitespace-nowrap"
                >
                  <Maximize2 className="w-3 h-3" />
                  <span>Sửa toàn màn hình</span>
                </button>
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showNarrationCaption}
                    onChange={(e) => handleToggleCaption(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>Phụ đề lời bình</span>
                </label>
              </div>
            </div>

            <div
              data-testid="doc-preview-player-wrap"
              className={`w-full bg-slate-950 rounded-lg overflow-hidden border border-slate-800 mx-auto ${
                aspectRatio === '9:16'
                  ? 'max-w-[340px]'
                  : aspectRatio === '4:5'
                    ? 'max-w-[400px]'
                    : aspectRatio === '1:1'
                      ? 'max-w-[440px]'
                      : ''
              }`}
            >
              <Player
                ref={playerRef}
                acknowledgeRemotionLicense
                clickToPlay={false}
                component={DocumentaryComposition}
                inputProps={{
                  storyboard,
                  aspectRatio,
                  resolvedAssetsBySceneId,
                  audioUrl: masterAudioUrl,
                  showNarrationCaption,
                  captionConfig,
                  watermarkOutro,
                  selectedTarget: previewSelectedTarget,
                  onSelectTarget: handlePreviewSelectTarget,
                }}
                durationInFrames={totalFrames}
                compositionWidth={stageDims.width}
                compositionHeight={stageDims.height}
                fps={fps}
                controls
                style={{
                  width: '100%',
                  aspectRatio:
                    aspectRatio === '9:16'
                      ? '9 / 16'
                      : aspectRatio === '4:5'
                        ? '4 / 5'
                        : aspectRatio === '1:1'
                          ? '1 / 1'
                          : '16 / 9',
                }}
              />
            </div>

            {previewSelectedTarget &&
              (() => {
                const targetScene = storyboard.scenes.find(
                  (s) => s.id === previewSelectedTarget.sceneId,
                );
                if (!targetScene) return null;
                return (
                  <DocumentaryInlinePreviewEditor
                    scene={targetScene}
                    target={previewSelectedTarget}
                    onUpdateScene={handleInlineUpdateScene}
                    onApplyCaptionTransformAll={handleApplyCaptionTransformAll}
                    onClearSceneMedia={handleClearSceneMedia}
                    onToggleCaption={handleToggleCaption}
                    onSelectTarget={setPreviewSelectedTarget}
                    onOpenFullscreen={() => openFullscreenEditor(targetScene.id)}
                  />
                );
              })()}

            {/* Scene Quick Jump Rail */}
            <div className="flex flex-wrap gap-1">
              {storyboard.scenes.map((sc, i) => (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => handleSelectScene(sc)}
                  className={`px-2 py-0.5 text-[11px] font-medium rounded border tabular-nums transition-colors ${
                    selectedScene?.id === sc.id
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {i + 1}. {DOCUMENTARY_TEMPLATE_META[sc.templateId].shortLabel} ({sc.durationSec.toFixed(1)}s)
                </button>
              ))}
            </div>
            {/* Audio Speed Setting + Render Audio (TTS) + Render MP4 Action Bar under Video */}
            <div className="pt-2.5 border-t border-slate-200 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-slate-800">
                    {masterAudioUrl
                      ? `Audio TTS đã sẵn sàng (${storyboard.totalDurationSec.toFixed(1)}s)`
                      : 'Chưa có Audio TTS (Render Audio trước khi xuất MP4)'}
                  </div>
                  <div className="text-[10px] text-slate-500 truncate">
                    {ttsProvider.toUpperCase()} · {ttsVoice}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <label
                    htmlFor="doc-tts-rate-player-select"
                    className="text-[11px] font-medium text-slate-600 whitespace-nowrap"
                  >
                    Tốc độ TTS:
                  </label>
                  <select
                    id="doc-tts-rate-player-select"
                    data-testid="doc-tts-rate-player-select"
                    value={String(ttsRate)}
                    onChange={(e) => setTtsRate(Number(e.target.value))}
                    className="px-2 py-1 text-xs bg-white border border-slate-200 rounded-md tabular-nums font-medium"
                  >
                    <option value="0.75">0.75x</option>
                    <option value="0.85">0.85x</option>
                    <option value="0.9">0.9x</option>
                    <option value="0.95">0.95x</option>
                    <option value="1">1.0x</option>
                    <option value="1.05">1.05x</option>
                    <option value="1.1">1.1x</option>
                    <option value="1.2">1.2x</option>
                    <option value="1.35">1.35x</option>
                  </select>
                </div>
              </div>

              {masterAudioUrl && (
                <audio
                  controls
                  src={masterAudioUrl}
                  data-testid="doc-master-audio-preview"
                  className="w-full h-8"
                />
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isRunningPipeline}
                  onClick={() => void handleRenderAudioOnly()}
                  data-testid="doc-render-audio-btn"
                  className="inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-bold text-slate-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Volume2 className="w-4 h-4 text-amber-800" />
                  <span>1. Render Audio (TTS)</span>
                </button>

                <button
                  type="button"
                  disabled={isRunningPipeline || isConvertingPptx}
                  onClick={() => void handleManualRenderMp4()}
                  data-testid="doc-render-mp4-btn"
                  className="inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  <span>2. Render Video MP4</span>
                </button>
              </div>

              {isRunningPipeline && (
                <button
                  type="button"
                  onClick={handleCancelPipeline}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Hủy tiến trình đang chạy</span>
                </button>
              )}
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-2" data-testid="doc-caption-settings">
            <h2 className="text-xs font-bold text-slate-900">Tùy chỉnh phụ đề</h2>
            <div className="grid grid-cols-3 gap-2 text-xs text-slate-700">
              <label>Vị trí
                <select value={captionConfig.position ?? 'bottom'} onChange={(e) => updateCaptionConfig({ position: e.target.value as SubtitleDisplayConfig['position'] })} className="mt-1 w-full rounded border border-slate-200 p-1">
                  <option value="top">Trên</option><option value="center">Giữa</option><option value="bottom">Dưới</option>
                </select>
              </label>
              <label>Cỡ chữ
                <select value={captionConfig.size ?? 'md'} onChange={(e) => updateCaptionConfig({ size: e.target.value as SubtitleDisplayConfig['size'] })} className="mt-1 w-full rounded border border-slate-200 p-1">
                  <option value="sm">Nhỏ</option><option value="md">Vừa</option><option value="lg">Lớn</option><option value="xl">Rất lớn</option>
                </select>
              </label>
              <label>Kiểu nền
                <select value={captionConfig.boxStyle ?? 'card'} onChange={(e) => updateCaptionConfig({ boxStyle: e.target.value as SubtitleDisplayConfig['boxStyle'] })} className="mt-1 w-full rounded border border-slate-200 p-1">
                  <option value="card">Hộp</option><option value="pill">Bo tròn</option><option value="clean">Chữ viền</option>
                </select>
              </label>
            </div>
            <p className="text-[11px] text-slate-500">Để chỉnh riêng từng cảnh, bấm vào phụ đề trên preview hoặc kéo phụ đề trong chế độ toàn màn hình.</p>
          </section>

          {/* Watermark & Outro Configuration (Synced with Preview & MP4 Export) */}
          <section
            data-testid="doc-watermark-outro-section"
            className="bg-white border border-slate-200 rounded-xl p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-900">
                Watermark &amp; Outro (Tùy chọn)
              </div>
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  data-testid="doc-watermark-enabled-checkbox"
                  checked={watermarkOutro.watermarkEnabled}
                  onChange={(e) =>
                    handleChangeWatermarkOutro({
                      ...watermarkOutro,
                      watermarkEnabled: e.target.checked,
                    })
                  }
                  className="rounded border-slate-300 text-amber-600"
                />
                <span>Bật Watermark xuyên suốt video</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">
                  Nội dung Watermark
                </label>
                <input
                  type="text"
                  disabled={!watermarkOutro.watermarkEnabled}
                  data-testid="doc-watermark-text-input"
                  value={watermarkOutro.watermarkText}
                  onChange={(e) =>
                    handleChangeWatermarkOutro({
                      ...watermarkOutro,
                      watermarkText: e.target.value,
                    })
                  }
                  placeholder="@DocumentaryStudio"
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg disabled:opacity-50"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Góc đặt</label>
                <select
                  disabled={!watermarkOutro.watermarkEnabled}
                  data-testid="doc-watermark-corner-select"
                  value={watermarkOutro.watermarkCorner}
                  onChange={(e) =>
                    handleChangeWatermarkOutro({
                      ...watermarkOutro,
                      watermarkCorner: e.target.value as WatermarkCorner,
                    })
                  }
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg disabled:opacity-50"
                >
                  <option value="bottom-right">Dưới phải</option>
                  <option value="bottom-left">Dưới trái</option>
                  <option value="top-right">Trên phải</option>
                  <option value="top-left">Trên trái</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">
                  Độ mờ / Opacity ({Math.round(watermarkOutro.watermarkOpacity * 100)}%)
                </label>
                <input
                  type="range"
                  disabled={!watermarkOutro.watermarkEnabled}
                  min={0.15}
                  max={1}
                  step={0.05}
                  value={watermarkOutro.watermarkOpacity}
                  onChange={(e) =>
                    handleChangeWatermarkOutro({
                      ...watermarkOutro,
                      watermarkOpacity: Number(e.target.value),
                    })
                  }
                  className="w-full accent-amber-600 mt-1.5 disabled:opacity-50"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-slate-100">
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Outro dòng 1</label>
                <input
                  type="text"
                  data-testid="doc-outro-line1-input"
                  value={watermarkOutro.outroLine1}
                  onChange={(e) =>
                    handleChangeWatermarkOutro({
                      ...watermarkOutro,
                      outroLine1: e.target.value,
                    })
                  }
                  placeholder="Cảm ơn bạn đã theo dõi!"
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Outro dòng 2</label>
                <input
                  type="text"
                  data-testid="doc-outro-line2-input"
                  value={watermarkOutro.outroLine2}
                  onChange={(e) =>
                    handleChangeWatermarkOutro({
                      ...watermarkOutro,
                      outroLine2: e.target.value,
                    })
                  }
                  placeholder="Đăng ký kênh để xem thêm"
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">
                  Thời lượng Outro ({watermarkOutro.outroSeconds}s)
                </label>
                <input
                  type="range"
                  data-testid="doc-outro-seconds-range"
                  min={0}
                  max={8}
                  step={0.5}
                  value={watermarkOutro.outroSeconds}
                  onChange={(e) =>
                    handleChangeWatermarkOutro({
                      ...watermarkOutro,
                      outroSeconds: Number(e.target.value),
                    })
                  }
                  className="w-full accent-amber-600 mt-1.5"
                />
              </div>
            </div>
          </section>



          {/* Status & Progress Panel directly BELOW Render Buttons */}
          {(pipeline.stage !== 'idle' || pipelineError) && (
            <section
              data-testid="doc-pipeline-status"
              className="bg-white border border-slate-200 rounded-xl p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 min-w-0">
                  {isRunningPipeline && <Loader2 className="w-4 h-4 text-amber-600 animate-spin shrink-0" />}
                  {pipeline.stage === 'done' && <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />}
                  {pipeline.stage === 'error' && <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />}
                  <span className="break-words">{pipeline.stageLabel || 'Trạng thái quy trình'}</span>
                </div>
                <span className="text-xs font-mono font-semibold text-slate-700 tabular-nums shrink-0">
                  {Math.round(pipeline.progress * 100)}%
                </span>
              </div>

              <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-200 ${
                    pipeline.stage === 'error'
                      ? 'bg-rose-500'
                      : pipeline.stage === 'done'
                        ? 'bg-emerald-600'
                        : 'bg-amber-600'
                  }`}
                  style={{ width: `${Math.max(2, Math.min(100, Math.round(pipeline.progress * 100)))}%` }}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                {STAGE_ORDER.map((st, idx) => {
                  const currentIdx = STAGE_ORDER.findIndex((x) => x.id === pipeline.stage);
                  const isDone =
                    pipeline.stage === 'done' || (currentIdx > idx && pipeline.stage !== 'error');
                  const isCurrent = pipeline.stage === st.id;
                  const isFailed = pipeline.stage === 'error' && failedStage === st.id;
                  return (
                    <div
                      key={st.id}
                      className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium ${
                        isFailed
                          ? 'bg-rose-50 border-rose-200 text-rose-800'
                          : isCurrent
                            ? 'bg-amber-50 border-amber-300 text-amber-900 font-semibold'
                            : isDone
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : 'bg-slate-50 border-slate-200 text-slate-500'
                      }`}
                    >
                      {st.label}
                    </div>
                  );
                })}
              </div>

              {pipelineError && (
                <div className="flex flex-col gap-2 bg-rose-50 border border-rose-200 rounded-lg p-3 text-xs text-rose-900">
                  <div className="flex items-start gap-2 min-w-0">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <span className="break-words">{pipelineError}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {failedStage && (
                      <button
                        type="button"
                        onClick={() => {
                          if (lastActionModeRef.current === 'audio') {
                            void handleRenderAudioOnly();
                          } else if (lastActionModeRef.current === 'mp4') {
                            void handleManualRenderMp4();
                          } else {
                            void runAutomatedPipeline(failedStage);
                          }
                        }}
                        className="px-3 py-1.5 rounded-md bg-rose-600 hover:bg-rose-700 text-white font-semibold whitespace-nowrap"
                      >
                        Thử lại bước này
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void runAutomatedPipeline('assets')}
                      className="px-3 py-1.5 rounded-md bg-white border border-rose-300 text-rose-900 hover:bg-rose-100 font-semibold whitespace-nowrap"
                    >
                      Chạy lại từ đầu
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Verified MP4 Result Card */}
          {exportResult && exportResult.verified && (
            <section
              data-testid="doc-verified-mp4-panel"
              className="bg-white border border-emerald-300 rounded-xl p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-emerald-800">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>MP4 Đã Xác Minh Hoàn Tất</span>
                </div>
                <span className="text-[11px] font-mono text-slate-600 tabular-nums">
                  {exportResult.width}×{exportResult.height} · {exportResult.durationSec.toFixed(1)}s ·{' '}
                  {(exportResult.bytes / (1024 * 1024)).toFixed(2)} MB
                </span>
              </div>

              <video
                controls
                src={`/api/output/download?path=${encodeURIComponent(exportResult.relativePath)}&inline=1`}
                className="w-full rounded-lg bg-black max-h-[340px]"
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500 truncate max-w-[260px]">
                  {exportResult.relativePath}
                </span>
                <a
                  href={`/api/output/download?path=${encodeURIComponent(exportResult.relativePath)}`}
                  download={exportResult.fileName}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Tải MP4 về máy</span>
                </a>
              </div>
            </section>
          )}
        </div>
      </div>

      {/* Hidden file input for image & video uploads */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/quicktime"
        multiple
        data-testid="doc-media-file-input"
        className="hidden"
        onChange={(e) => {
          void handleUploadMedia(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Hidden file input for .zip bundle (storyboard.json + assets/), standalone .pptx presentation, or .json storyboard imports */}
      <input
        ref={jsonFileInputRef}
        type="file"
        accept=".json,.zip,.pptx,application/json,application/zip,application/x-zip-compressed,application/vnd.openxmlformats-officedocument.presentationml.presentation,text/plain"
        data-testid="doc-zip-json-file-input"
        className="hidden"
        onChange={(e) => {
          void handleImportJsonFile(e.target.files?.[0] || null);
          e.target.value = '';
        }}
      />

      {/* Hidden file input for 1-click full PowerPoint MP4 upload & scene timestamp slicing */}
      <input
        ref={fullVideoInputRef}
        type="file"
        accept="video/mp4,video/webm,video/quicktime"
        data-testid="doc-full-pptx-video-input"
        className="hidden"
        onChange={(e) => {
          void handleUploadFullPresentationVideo(e.target.files?.[0] || null);
          e.target.value = '';
        }}
      />

      {fullscreenEditorOpen && selectedScene && (
        <FullscreenSceneEditorModal
          scene={selectedScene}
          scenes={storyboard.scenes}
          aspectRatio={aspectRatio}
          language={language}
          fps={fps}
          resolvedImageUrl={resolvedAssetsBySceneId[selectedScene.id]}
          resolvedAssetsBySceneId={resolvedAssetsBySceneId}
          showNarrationCaption={showNarrationCaption}
          captionConfig={captionConfig}
          useDrawableFallback={storyboard.visualFallbackRequired}
          initialTarget={previewSelectedTarget}
          initialLocalFrame={fullscreenInitialFrame}
          onSelectSceneId={(nextId) => {
            setSelectedSceneId(nextId);
            setPreviewSelectedTarget({ kind: 'main', sceneId: nextId });
          }}
          onSelectTarget={setPreviewSelectedTarget}
          onUpdateScene={handleInlineUpdateScene}
          onApplyCaptionTransformAll={handleApplyCaptionTransformAll}
          onToggleCaption={handleToggleCaption}
          onClose={() => setFullscreenEditorOpen(false)}
        />
      )}
    </div>
  );
};
