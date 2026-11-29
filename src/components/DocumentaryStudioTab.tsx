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
  FileJson,
  FileText,
  Film,
  Image as ImageIcon,
  Link2,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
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
import { getDocumentaryDimensions } from './documentary/DocumentarySvgTemplates';
import { emitOutputUpdated } from './GlobalOutputPanel';
import { PasteButton } from './PasteButton';
import {
  base64ToFile,
  concatDocumentaryAudiosApi,
  DocumentaryAbortError,
  DocumentaryExportResult,
  DocumentaryPipelineProgress,
  DocumentaryPipelineStage,
  renderAndVerifyDocumentaryMp4,
  resolveDocumentaryAssetsApi,
  synthesizeAllDocumentaryScenesTts,
  synthesizeSingleSceneTtsApi,
  uploadDocumentaryAssetApi,
} from '../engine/documentaryExporter';
import {
  buildDocumentaryRepairPrompt,
  buildDocumentaryStoryboardPrompt,
  parseAndValidateDocumentaryJson,
} from '../engine/documentaryPromptBuilder';
import {
  createStarterDocumentaryStoryboard,
  DOCUMENTARY_LANGUAGE_LIST,
  DOCUMENTARY_STORYBOARD_JSON_SCHEMA,
  DOCUMENTARY_TEMPLATE_META,
  DocumentaryAspectRatio,
  DocumentaryAsset,
  DocumentaryLanguage,
  DocumentaryScene,
  DocumentaryStoryboard,
  DocumentaryTemplateId,
  ensureTemplatePayloadDefaults,
  normalizeDocumentaryLanguage,
  recalculateDocumentaryTiming,
} from '../engine/documentarySchema';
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
  VOICEVOX_DEFAULT_VOICES,
} from '../engine/voicevoxHelper';
import { downloadTextAsPlainFile } from '../utils/safeFileDownload';
import { playExportCompleteSound } from '../utils/soundEffects';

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

export const DocumentaryStudioTab: React.FC = () => {
  const [aspectRatio, setAspectRatio] = useState<DocumentaryAspectRatio>('16:9');
  const [resolution, setResolution] = useState<'720p' | '1080p'>('720p');
  const [fps, setFps] = useState<24 | 30>(30);
  const [language, setLanguage] = useState<DocumentaryLanguage>('ja');
  const [targetDurationMinutes, setTargetDurationMinutes] = useState<number>(1.0);
  const [showNarrationCaption, setShowNarrationCaption] = useState<boolean>(true);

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
  const [masterAudioFile, setMasterAudioFile] = useState<File | null>(null);
  const [masterAudioUrl, setMasterAudioUrl] = useState<string | null>(null);

  // Web AI Strict Prompt + JSON output state
  const [copiedPrompt, setCopiedPrompt] = useState<boolean>(false);
  const [copiedRepairPrompt, setCopiedRepairPrompt] = useState<boolean>(false);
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
  const jsonTextareaRef = useRef<HTMLTextAreaElement | null>(null);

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

  const availableOverlayComponents = useMemo(() => {
    const all = getEffectiveVectorCatalog();
    const priority = all.filter(
      (c) =>
        c.variant.startsWith('bs-') ||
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
      return desktopVoicevoxVoices;
    }
    const found = ttsProviders.find((p) => p.id === ttsProvider);
    if (found && found.voices.length > 0) return found.voices;
    if (ttsProvider === 'voicevox') {
      return VOICEVOX_DEFAULT_VOICES;
    }
    return [
      { id: 'ja-JP-NanamiNeural', label: '[Nữ] Nanami (日本語 · Tự nhiên)', lang: 'ja-JP' },
      { id: 'ja-JP-KeitaNeural', label: '[Nam] Keita (日本語 · Trầm ổn)', lang: 'ja-JP' },
      { id: 'en-US-AndrewMultilingualNeural', label: '[Nam] Andrew Multilingual (Edge)', lang: 'multi' },
      { id: 'vi-VN-NamMinhNeural', label: '[Nam] Nam Minh (Tiếng Việt)', lang: 'vi-VN' },
    ];
  }, [desktopVoicevoxVoices, ttsProviders, ttsProvider]);

  const selectedScene = useMemo(() => {
    return (
      storyboard.scenes.find((s) => s.id === selectedSceneId) ||
      storyboard.scenes[0] ||
      null
    );
  }, [storyboard.scenes, selectedSceneId]);

  const stageDims = useMemo(() => getDocumentaryDimensions(aspectRatio), [aspectRatio]);
  const totalFrames = useMemo(
    () => computeDocumentaryTotalFrames(storyboard, fps),
    [storyboard, fps],
  );

  const replaceMasterAudio = useCallback((base64: string, mimeType: string, title: string) => {
    const ext = mimeType.includes('wav') ? 'wav' : 'mp3';
    const file = base64ToFile(base64, `${title || 'documentary-narration'}.${ext}`, mimeType);
    const nextUrl = URL.createObjectURL(file);
    setMasterAudioFile(file);
    setMasterAudioUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return nextUrl;
    });
    return file;
  }, []);

  const updateStoryboardTimed = useCallback(
    (updater: (prev: DocumentaryStoryboard) => DocumentaryStoryboard) => {
      setStoryboard((prev) => {
        const draft = updater(prev);
        const timed = recalculateDocumentaryTiming(draft.scenes, draft.language);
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
        const frame = Math.max(0, Math.round(scene.startSec * fps));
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
      if (selectedScene) {
        const first = uploaded[0];
        if (first.kind === 'video') {
          updateStoryboardTimed((prev) => ({
            ...prev,
            scenes: prev.scenes.map((s) =>
              s.id === selectedScene.id ? { ...s, videoUrl: first.url } : s,
            ),
          }));
          setSceneStatusMsg(`Đã gắn video "${first.name}" vào Cảnh ${selectedScene.index + 1}.`);
        } else {
          setResolvedAssetsBySceneId((prev) => ({ ...prev, [selectedScene.id]: first.url }));
          updateStoryboardTimed((prev) => ({
            ...prev,
            scenes: prev.scenes.map((s) => {
              if (s.id !== selectedScene.id) return s;
              if (s.templateId === 'archival-photo') {
                return {
                  ...s,
                  archivalPhotoData: {
                    ...(s.archivalPhotoData || { title: s.title, caption: s.visualBrief }),
                    imageUrl: first.url,
                    sourceCredit: first.name,
                  },
                };
              }
              return {
                ...s,
                documentZoomData: {
                  ...(s.documentZoomData || {
                    documentTitle: s.title,
                    archiveRef: 'UPLOAD',
                    dateLabel: '',
                    excerptLines: [s.narration],
                    highlightText: s.narration.slice(0, 40),
                  }),
                  imageUrl: first.url,
                },
              };
            }),
          }));
          setSceneStatusMsg(`Đã gắn ảnh "${first.name}" vào Cảnh ${selectedScene.index + 1}.`);
        }
      }
    }
  };

  const assignAssetToSelectedScene = (asset: DocumentaryAsset) => {
    if (!selectedScene) return;
    if (asset.kind === 'video') {
      updateStoryboardTimed((prev) => ({
        ...prev,
        scenes: prev.scenes.map((s) =>
          s.id === selectedScene.id ? { ...s, videoUrl: asset.url } : s,
        ),
      }));
      setSceneStatusMsg(`Đã gắn video "${asset.name}" vào Cảnh ${selectedScene.index + 1}.`);
      return;
    }
    setResolvedAssetsBySceneId((prev) => ({ ...prev, [selectedScene.id]: asset.url }));
    updateStoryboardTimed((prev) => ({
      ...prev,
      scenes: prev.scenes.map((s) => {
        if (s.id !== selectedScene.id) return s;
        if (s.templateId === 'archival-photo') {
          return {
            ...s,
            archivalPhotoData: {
              ...(s.archivalPhotoData || { title: s.title, caption: s.visualBrief }),
              imageUrl: asset.url,
              sourceCredit: asset.credit || asset.name,
            },
          };
        }
        if (s.templateId === 'document-zoom') {
          return {
            ...s,
            documentZoomData: {
              ...(s.documentZoomData || {
                documentTitle: s.title,
                archiveRef: 'ARCHIVE',
                dateLabel: '',
                excerptLines: [s.narration],
                highlightText: s.narration.slice(0, 40),
              }),
              imageUrl: asset.url,
            },
          };
        }
        return {
          ...s,
          templateId: 'archival-photo',
          archivalPhotoData: {
            title: s.title,
            caption: s.narration.slice(0, 120),
            yearLabel: 'Tư liệu đính kèm',
            sourceCredit: asset.credit || asset.name,
            imageUrl: asset.url,
            kenBurnsDirection: 'zoom-in',
            sepiaTone: true,
          },
        };
      }),
    }));
    setSceneStatusMsg(`Đã gắn ảnh "${asset.name}" vào cảnh ${selectedScene.index + 1}.`);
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
        workingAssetMap = { ...workingAssetMap, ...assetRes.assetsBySceneId };
        setResolvedAssetsBySceneId(workingAssetMap);

        workingStoryboard = {
          ...workingStoryboard,
          scenes: workingStoryboard.scenes.map((s) => {
            const url = workingAssetMap[s.id];
            if (!url) return s;
            if (s.templateId === 'archival-photo' && !s.archivalPhotoData?.imageUrl) {
              return {
                ...s,
                archivalPhotoData: {
                  ...(s.archivalPhotoData || { title: s.title, caption: s.visualBrief }),
                  imageUrl: url,
                },
              };
            }
            return s;
          }),
        };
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
        );

        workingStoryboard = ttsResult.storyboard;
        setStoryboard(workingStoryboard);
        workingAudioFile = replaceMasterAudio(
          ttsResult.masterAudioBase64,
          ttsResult.masterAudioMimeType,
          workingStoryboard.title,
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
      );

      setStoryboard(ttsResult.storyboard);
      replaceMasterAudio(
        ttsResult.masterAudioBase64,
        ttsResult.masterAudioMimeType,
        ttsResult.storyboard.title,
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
        );
        workingStoryboard = ttsResult.storyboard;
        setStoryboard(workingStoryboard);
        workingAudioFile = replaceMasterAudio(
          ttsResult.masterAudioBase64,
          ttsResult.masterAudioMimeType,
          workingStoryboard.title,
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
      };

      if (
        (nextScene.templateId === 'archival-photo' || nextScene.templateId === 'document-zoom') &&
        !nextScene.videoUrl
      ) {
        const assetRes = await resolveDocumentaryAssetsApi([{ ...nextScene, archivalPhotoData: { ...(nextScene.archivalPhotoData || { title: nextScene.title, caption: nextScene.visualBrief }), imageUrl: undefined } }]);
        const url = assetRes.assetsBySceneId[nextScene.id];
        if (url) {
          setResolvedAssetsBySceneId((prev) => ({ ...prev, [nextScene.id]: url }));
          if (nextScene.templateId === 'archival-photo') {
            nextScene = {
              ...nextScene,
              archivalPhotoData: {
                ...(nextScene.archivalPhotoData || { title: nextScene.title, caption: nextScene.visualBrief }),
                imageUrl: url,
              },
            };
          }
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
        );
        const reTimed = recalculateDocumentaryTiming(
          timed.scenes.map((s, i) => ({
            ...s,
            actualAudioDurationSec: merged.sceneDurations[i] || s.actualAudioDurationSec,
          })),
          storyboard.language,
        );
        setStoryboard({
          ...storyboard,
          totalDurationSec: reTimed.totalDurationSec,
          scenes: reTimed.scenes,
        });
        replaceMasterAudio(merged.audioBase64, merged.mimeType, storyboard.title);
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
        );
        const reTimed = recalculateDocumentaryTiming(
          timed.scenes.map((s, i) => ({
            ...s,
            actualAudioDurationSec: merged.sceneDurations[i] || s.actualAudioDurationSec,
          })),
          storyboard.language,
        );
        setStoryboard({
          ...storyboard,
          totalDurationSec: reTimed.totalDurationSec,
          scenes: reTimed.scenes,
        });
        replaceMasterAudio(merged.audioBase64, merged.mimeType, storyboard.title);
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
          ? ensureTemplatePayloadDefaults({ ...s, ...patch }, idx)
          : s,
      ),
    }));
  };

  const handleAddScene = () => {
    const newId = `scene-${Date.now().toString(36)}`;
    const newScene = ensureTemplatePayloadDefaults(
      {
        id: newId,
        templateId: 'chapter-card',
        title: `Cảnh mới ${storyboard.scenes.length + 1}`,
        narration: 'Nội dung lời bình cho cảnh mới trong video tài liệu.',
        estimatedDurationSec: 6,
      },
      storyboard.scenes.length,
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

  const applyJsonTextToStoryboard = (rawText: string, switchToScenes = false): boolean => {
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
    setStoryboard(res.storyboard);
    setSelectedSceneId(res.storyboard.scenes[0]?.id || '');
    setAspectRatio(res.storyboard.aspectRatio);
    setLanguage(res.storyboard.language);
    if (res.storyboard.language !== 'ja' && ttsProvider === 'voicevox') {
      setTtsProvider('edge');
      setTtsVoice(DEFAULT_EDGE_VOICE_BY_DOC_LANG[res.storyboard.language]);
    }
    setMasterAudioFile(null);
    setMasterAudioUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setExportResult(null);
    setJsonApplyNotice(
      `Đã xác thực & nạp ${res.storyboard.scenes.length} cảnh (${res.storyboard.totalDurationSec.toFixed(1)}s)${res.extractedFromFences ? ' · đã tự trích lọc JSON từ markdown' : ''}.`,
    );
    if (switchToScenes) {
      setEditorSubTab('scenes');
    }
    return true;
  };

  const handleApplyJsonDraft = () => {
    applyJsonTextToStoryboard(jsonDraft, false);
  };

  const handleCopyStrictPrompt = async () => {
    try {
      await navigator.clipboard.writeText(strictWebAiPrompt);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2000);
    } catch {
      setCopiedPrompt(false);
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
    downloadTextAsPlainFile(strictWebAiPrompt, 'documentary-strict-prompt.txt');
  };

  const handleDownloadStoryboardJson = () => {
    downloadTextAsPlainFile(
      JSON.stringify(storyboard, null, 2),
      `${storyboard.title || 'documentary-storyboard'}.json`,
    );
  };

  const handleImportJsonFile = async (file: File | null) => {
    if (!file) return;
    const text = await file.text();
    const ok = applyJsonTextToStoryboard(text, false);
    if (!ok) {
      setEditorSubTab('json');
    }
  };

  const handleResetStarter = () => {
    const starter = createStarterDocumentaryStoryboard(aspectRatio);
    setStoryboard(starter);
    setLanguage(starter.language);
    setSelectedSceneId(starter.scenes[0]?.id || '');
    setMasterAudioFile(null);
    setMasterAudioUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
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
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    setAspectRatio('16:9');
                    setStoryboard((p) => ({ ...p, aspectRatio: '16:9' }));
                  }}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    aspectRatio === '16:9'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  16:9 Ngang
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAspectRatio('9:16');
                    setStoryboard((p) => ({ ...p, aspectRatio: '9:16' }));
                  }}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    aspectRatio === '9:16'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  9:16 Dọc
                </button>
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
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Chủ đề, bài viết hoặc tư liệu gốc (để trống nếu muốn AI Web tự chọn đề tài học thuật)
              </label>
              <textarea
                rows={3}
                value={topicInput}
                onChange={(e) => setTopicInput(e.target.value)}
                data-testid="doc-topic-textarea"
                placeholder="Nhập chủ đề (vũ trụ, tiểu sử nhân vật, khoa học, lịch sử...) hoặc ĐỂ TRỐNG để AI Web tự chọn 1 kiến thức có thật, sâu sắc & giàu giá trị học hỏi."
                className="w-full px-3 py-2.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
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
              <div>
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
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Độ phân giải &amp; FPS
                </label>
                <div className="flex gap-1.5">
                  <select
                    value={resolution}
                    onChange={(e) => setResolution(e.target.value === '1080p' ? '1080p' : '720p')}
                    className="flex-1 px-2 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg tabular-nums"
                  >
                    <option value="720p">720p</option>
                    <option value="1080p">1080p</option>
                  </select>
                  <select
                    value={String(fps)}
                    onChange={(e) => setFps(Number(e.target.value) === 24 ? 24 : 30)}
                    className="w-18 px-2 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg tabular-nums"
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
                    {activeProviderVoices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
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
                    Đang mở <strong>VOICEVOX Desktop</strong> trên máy? Hãy vào{' '}
                    <span className="font-mono text-slate-700">設定 → オプション → CORS Policy Mode = all</span>{' '}
                    rồi bấm <strong>Kết nối lại</strong> (hoặc hệ thống sẽ tự fallback sang Web API).
                    {desktopVoicevoxCorsBlocked ? ' (Trình duyệt chưa kết nối được tới 127.0.0.1:50021.)' : ''}
                  </p>
                )}
              </div>
            )}

            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyStrictPrompt()}
                  data-testid="doc-copy-prompt-quick-btn"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {copiedPrompt ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedPrompt ? 'Đã copy Prompt Web AI' : 'Copy Prompt Web AI'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setEditorSubTab('prompt')}
                  data-testid="doc-open-prompt-tab-btn"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <FileJson className="w-3.5 h-3.5" />
                  <span>Xem Prompt &amp; Nhập JSON</span>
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
              <p className="text-[11px] text-slate-500">
                1. Copy Prompt gửi Web AI → 2. Dán JSON kết quả → 3. Bấm{' '}
                <strong className="text-slate-700">“Tạo video tự động”</strong> để tự tìm ảnh tư liệu, tạo TTS, khớp thời lượng &amp; xuất MP4 (hoặc dùng từng nút Render dưới khung video).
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
                              onChange={(e) =>
                                handleUpdateSelectedScene({
                                  archivalPhotoData: {
                                    ...selectedScene.archivalPhotoData!,
                                    kenBurnsDirection: e.target.value as
                                      | 'zoom-in'
                                      | 'zoom-out'
                                      | 'pan-left'
                                      | 'pan-right',
                                  },
                                })
                              }
                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                            >
                              <option value="zoom-in">Zoom In chậm</option>
                              <option value="zoom-out">Zoom Out chậm</option>
                              <option value="pan-left">Pan Trái</option>
                              <option value="pan-right">Pan Phải</option>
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
                                  placement: e.target.value as
                                    | 'bottom-right'
                                    | 'top-right'
                                    | 'center-low',
                                },
                              })
                            }
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                          >
                            <option value="bottom-right">Góc dưới phải</option>
                            <option value="top-right">Góc trên phải</option>
                            <option value="center-low">Giữa phía dưới</option>
                          </select>
                        )}
                      </div>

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
                          {selectedScene.videoUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                handleUpdateSelectedScene({ videoUrl: undefined })
                              }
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
                        <video
                          controls
                          muted
                          src={selectedScene.videoUrl}
                          className="w-full max-h-44 rounded border border-slate-300 bg-black"
                        />
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* SUBTAB 2: Strict Web AI Prompt Generator & Quick JSON Paste */}
            {editorSubTab === 'prompt' && (
              <div className="p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <h3 className="text-xs font-bold text-slate-900">
                      Prompt chuẩn hóa ép xuất đúng file JSON Storyboard
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Tự động đồng bộ theo chủ đề, ngôn ngữ ({language}), tỉ lệ ({aspectRatio}) và thời lượng mục tiêu ({targetDurationMinutes} phút). Copy sang ChatGPT / Gemini Web / Claude rồi dán JSON kết quả vào bên dưới.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopyStrictPrompt()}
                      data-testid="doc-copy-prompt-btn"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg whitespace-nowrap shrink-0"
                    >
                      {copiedPrompt ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedPrompt ? 'Đã sao chép Prompt' : 'Copy Prompt'}</span>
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
                  rows={12}
                  value={strictWebAiPrompt}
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
                        <span>Nhập file .json</span>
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
                      <span>Nhập .json</span>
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
                    <button
                      type="button"
                      onClick={handleApplyJsonDraft}
                      data-testid="doc-apply-json-btn"
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg whitespace-nowrap"
                    >
                      Kiểm tra &amp; Áp dụng JSON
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
                    {assets.map((asset) => (
                      <div
                        key={asset.id}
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
                        <div className="p-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-slate-900 truncate">
                              {asset.name}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {asset.credit || asset.source}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={!selectedScene}
                            onClick={() => assignAssetToSelectedScene(asset)}
                            className="px-2.5 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded whitespace-nowrap shrink-0"
                          >
                            Gán cảnh {selectedScene ? selectedScene.index + 1 : ''}
                          </button>
                        </div>
                      </div>
                    ))}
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
                  {stageDims.width}×{stageDims.height} · {fps}fps · {totalFrames} frames
                </p>
              </div>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showNarrationCaption}
                  onChange={(e) => setShowNarrationCaption(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Phụ đề lời bình</span>
              </label>
            </div>

            <div
              className={`w-full bg-slate-950 rounded-lg overflow-hidden border border-slate-800 mx-auto ${
                aspectRatio === '9:16' ? 'max-w-[340px]' : ''
              }`}
            >
              <Player
                ref={playerRef}
                acknowledgeRemotionLicense
                component={DocumentaryComposition}
                inputProps={{
                  storyboard,
                  aspectRatio,
                  resolvedAssetsBySceneId,
                  audioUrl: masterAudioUrl,
                  showNarrationCaption,
                }}
                durationInFrames={totalFrames}
                compositionWidth={stageDims.width}
                compositionHeight={stageDims.height}
                fps={fps}
                controls
                style={{
                  width: '100%',
                  aspectRatio: aspectRatio === '9:16' ? '9 / 16' : '16 / 9',
                }}
              />
            </div>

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
                  disabled={isRunningPipeline}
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

      {/* Hidden file input for JSON storyboard imports */}
      <input
        ref={jsonFileInputRef}
        type="file"
        accept=".json,application/json,text/plain"
        className="hidden"
        onChange={(e) => {
          void handleImportJsonFile(e.target.files?.[0] || null);
          e.target.value = '';
        }}
      />
    </div>
  );
};
