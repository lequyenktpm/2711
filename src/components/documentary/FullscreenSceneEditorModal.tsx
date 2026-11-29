import { resolveActiveCaptionTextAtTime } from '../../engine/documentaryCaptionSync';
import type { SubtitleDisplayConfig } from '../../engine/types';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Circle,
  Edit3,
  Layers,
  Move,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  Target,
  Trash2,
  Type,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  DOCUMENTARY_TEMPLATE_META,
  DocumentaryAspectRatio,
  DocumentaryCaptionTransform,
  DocumentaryComponentOverlay,
  DocumentaryCustomPrimitive,
  DocumentaryElementAnimation,
  DocumentaryFocusCallout,
  DocumentaryLanguage,
  DocumentaryOverlayPlacement,
  DocumentaryScene,
  DocumentarySceneLayoutMode,
  DocumentaryTemplateId,
  getSceneOverlays,
  computeSyncedVideoSeekSec,
  getDocumentarySceneFrames,
  hasPowerPointVideo,
} from '../../engine/documentarySchema';
import {
  addCalloutToScene,
  addOverlayToScene,
  addPrimitiveToScene,
  moveTargetByDeltaPercent,
  NewPrimitivePresetKind,
  resizeOrScaleTarget,
} from '../../engine/documentaryEditorMath';
import {
  computeNarrationCaptionBox,
  computeSceneLayoutRegions,
  DocumentaryPreviewTarget,
  DocumentarySceneSvg,
  getDocumentaryDimensions,
  getSceneFocusCallouts,
  isDenseDetailScene,
  useDocumentaryPreviewImage,
  SceneRegionRect,
} from './DocumentarySvgTemplates';

interface FullscreenSceneEditorModalProps {
  scene: DocumentaryScene;
  scenes?: DocumentaryScene[];
  aspectRatio: DocumentaryAspectRatio;
  language: DocumentaryLanguage;
  fps: number;
  resolvedImageUrl?: string;
  resolvedAssetsBySceneId?: Record<string, string>;
  showNarrationCaption: boolean;
  captionConfig?: SubtitleDisplayConfig;
  useDrawableFallback?: boolean;
  initialTarget: DocumentaryPreviewTarget | null;
  initialLocalFrame?: number;
  onSelectTarget: (target: DocumentaryPreviewTarget | null) => void;
  onSelectSceneId?: (sceneId: string) => void;
  onUpdateScene: (sceneId: string, patch: Partial<DocumentaryScene>) => void;
  onApplyCaptionTransformAll?: (tf?: DocumentaryCaptionTransform) => void;
  onToggleCaption: (visible: boolean) => void;
  onClose: () => void;
}

interface StageBoxPct {
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
}

const PRESET_BUTTONS: Array<{
  kind: NewPrimitivePresetKind;
  label: string;
  icon: React.ReactNode;
}> = [
  { kind: 'card', label: 'Thẻ Card', icon: <Square className="w-3.5 h-3.5" /> },
  { kind: 'badge', label: 'Nhãn Badge', icon: <Layers className="w-3.5 h-3.5" /> },
  { kind: 'text', label: 'Chữ Text', icon: <Type className="w-3.5 h-3.5" /> },
  { kind: 'progress', label: 'Thanh %', icon: <Plus className="w-3.5 h-3.5" /> },
  { kind: 'circle', label: 'Vòng tròn', icon: <Circle className="w-3.5 h-3.5" /> },
  { kind: 'arrow', label: 'Mũi tên', icon: <ArrowUpRight className="w-3.5 h-3.5" /> },
];

const CURATED_COLOR_SWATCHES = [
  '#FFFFFF',
  '#F8FAFC',
  '#0F172A',
  '#1E293B',
  '#38BDF8',
  '#2563EB',
  '#10B981',
  '#F59E0B',
  '#EF4444',
  '#A78BFA',
];

const ENTRANCE_OPTIONS: Array<{ id: NonNullable<DocumentaryElementAnimation['entrance']>; label: string }> = [
  { id: 'fade', label: 'Mờ dần (Fade)' },
  { id: 'slide-up', label: 'Trượt lên (Slide Up)' },
  { id: 'slide-down', label: 'Trượt xuống (Slide Down)' },
  { id: 'slide-left', label: 'Trượt trái (Slide Left)' },
  { id: 'slide-right', label: 'Trượt phải (Slide Right)' },
  { id: 'scale-pop', label: 'Phóng bật (Scale Pop)' },
  { id: 'draw', label: 'Vẽ nét (Draw)' },
  { id: 'none', label: 'Không hiệu ứng' },
];

const EXIT_OPTIONS: Array<{ id: NonNullable<DocumentaryElementAnimation['exit']>; label: string }> = [
  { id: 'none', label: 'Giữ tới hết cảnh' },
  { id: 'fade', label: 'Mờ dần khi ẩn (Fade Out)' },
  { id: 'slide-down', label: 'Trượt xuống khi ẩn' },
  { id: 'slide-up', label: 'Trượt lên khi ẩn' },
  { id: 'scale-out', label: 'Thu nhỏ khi ẩn (Scale Out)' },
];

function toHexForColorInput(raw: string | undefined, fallback = '#38BDF8'): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed;
  const shortHex = trimmed.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i);
  if (shortHex) {
    return `#${shortHex[1]}${shortHex[1]}${shortHex[2]}${shortHex[2]}${shortHex[3]}${shortHex[3]}`;
  }
  const rgb = trimmed.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgb) {
    const to2 = (n: string) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0');
    return `#${to2(rgb[1])}${to2(rgb[2])}${to2(rgb[3])}`;
  }
  return fallback;
}

const ColorCirclePicker: React.FC<{
  label: string;
  value?: string;
  fallback?: string;
  allowTransparent?: boolean;
  onChange: (nextColor: string) => void;
}> = ({ label, value, fallback = '#38BDF8', allowTransparent = false, onChange }) => {
  const hexValue = toHexForColorInput(value, fallback);
  const isTransparent = value === 'transparent' || value === 'none';

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10.5px] font-medium text-slate-300">{label}</span>
        <div className="flex items-center gap-1.5">
          {allowTransparent && (
            <button
              type="button"
              onClick={() => onChange('transparent')}
              className={`px-1.5 py-0.5 text-[10px] rounded border ${
                isTransparent
                  ? 'bg-sky-600 text-white border-sky-400'
                  : 'bg-slate-900 text-slate-400 border-slate-700 hover:text-white'
              }`}
            >
              Trong suốt
            </button>
          )}
          <input
            type="text"
            value={value || ''}
            placeholder={fallback}
            onChange={(e) => onChange(e.target.value)}
            className="w-[82px] px-1.5 py-0.5 text-[10.5px] font-mono bg-slate-950 border border-slate-700 rounded text-slate-100"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <label
          title="Mở bảng chọn màu đầy đủ"
          className="relative w-6 h-6 rounded-full border-2 border-white/80 shadow cursor-pointer overflow-hidden shrink-0 flex items-center justify-center"
          style={{
            background: isTransparent
              ? 'repeating-conic-gradient(#475569 0% 25%, #1e293b 0% 50%) 50% / 8px 8px'
              : value || hexValue,
          }}
        >
          <input
            type="color"
            value={hexValue}
            onChange={(e) => onChange(e.target.value)}
            className="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
          />
        </label>
        {CURATED_COLOR_SWATCHES.map((sw) => {
          const active = value?.toLowerCase() === sw.toLowerCase();
          return (
            <button
              key={sw}
              type="button"
              title={`Chọn màu ${sw}`}
              onClick={() => onChange(sw)}
              className={`w-5 h-5 rounded-full border transition-transform hover:scale-110 ${
                active ? 'border-amber-400 ring-2 ring-amber-400/50 scale-110' : 'border-slate-600'
              }`}
              style={{ backgroundColor: sw }}
            />
          );
        })}
      </div>
    </div>
  );
};

const AnimationInspectorBlock: React.FC<{
  animation?: DocumentaryElementAnimation;
  onChange: (nextAnim: DocumentaryElementAnimation) => void;
}> = ({ animation, onChange }) => {
  const anim: DocumentaryElementAnimation = animation || {
    entrance: 'slide-up',
    exit: 'none',
    enterAt: 0.04,
    exitAt: 1,
  };
  const enterPct = Math.round((anim.enterAt ?? 0.04) * 100);
  const exitPct = Math.round((anim.exitAt ?? 1) * 100);
  const hasHighlight = typeof anim.highlightAt === 'number';
  const highlightPct = Math.round((anim.highlightAt ?? 0.5) * 100);

  return (
    <div className="pt-2 border-t border-slate-700/80 space-y-2">
      <div className="flex items-center gap-1.5 text-[10.5px] font-bold text-amber-300 uppercase">
        <Sparkles className="w-3 h-3" />
        <span>Hiệu ứng xuất hiện &amp; ẩn</span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-[10.5px] text-slate-400">
          <span>Kiểu xuất hiện</span>
          <select
            value={anim.entrance || 'slide-up'}
            onChange={(e) =>
              onChange({
                ...anim,
                entrance: e.target.value as DocumentaryElementAnimation['entrance'],
              })
            }
            className="mt-0.5 w-full px-1.5 py-1 text-[11px] bg-slate-950 border border-slate-700 rounded text-white"
          >
            {ENTRANCE_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-[10.5px] text-slate-400">
          <span>Kiểu ẩn đi (Exit)</span>
          <select
            value={anim.exit || 'none'}
            onChange={(e) =>
              onChange({
                ...anim,
                exit: e.target.value as DocumentaryElementAnimation['exit'],
                exitAt:
                  e.target.value !== 'none' && (anim.exitAt ?? 1) >= 0.99
                    ? 0.9
                    : anim.exitAt,
              })
            }
            className="mt-0.5 w-full px-1.5 py-1 text-[11px] bg-slate-950 border border-slate-700 rounded text-white"
          >
            {EXIT_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <label className="block text-[10.5px] text-slate-400">
          <span>Xuất hiện lúc ({enterPct}%)</span>
          <input
            type="range"
            min={0}
            max={90}
            step={2}
            value={enterPct}
            onChange={(e) =>
              onChange({ ...anim, enterAt: Number((Number(e.target.value) / 100).toFixed(2)) })
            }
            className="mt-1 w-full accent-sky-400"
          />
        </label>
        <label className="block text-[10.5px] text-slate-400">
          <span>Ẩn lúc ({exitPct}%)</span>
          <input
            type="range"
            min={10}
            max={100}
            step={2}
            value={exitPct}
            onChange={(e) => {
              const nextVal = Number((Number(e.target.value) / 100).toFixed(2));
              onChange({
                ...anim,
                exitAt: nextVal,
                exit: nextVal < 0.98 && (!anim.exit || anim.exit === 'none') ? 'fade' : anim.exit,
              });
            }}
            className="mt-1 w-full accent-rose-400"
          />
        </label>
      </div>

      <div className="flex items-center justify-between gap-2 text-[10.5px] text-slate-300">
        <label className="inline-flex items-center gap-1.5 cursor-pointer">
          <input
            type="checkbox"
            checked={hasHighlight}
            onChange={(e) =>
              onChange({
                ...anim,
                highlightAt: e.target.checked ? 0.5 : undefined,
              })
            }
            className="rounded border-slate-600 bg-slate-900 accent-amber-400"
          />
          <span>Nhấn nhá giữa cảnh</span>
        </label>
        {hasHighlight && (
          <div className="flex items-center gap-1.5">
            <input
              type="range"
              min={10}
              max={90}
              step={5}
              value={highlightPct}
              onChange={(e) =>
                onChange({ ...anim, highlightAt: Number((Number(e.target.value) / 100).toFixed(2)) })
              }
              className="w-24 accent-amber-400"
            />
            <span className="font-mono text-[10px] text-amber-300">{highlightPct}%</span>
          </div>
        )}
      </div>
    </div>
  );
};

export const FullscreenSceneEditorModal: React.FC<FullscreenSceneEditorModalProps> = ({
  scene,
  scenes,
  aspectRatio,
  language,
  fps,
  resolvedImageUrl,
  resolvedAssetsBySceneId,
  showNarrationCaption,
  captionConfig,
  useDrawableFallback,
  initialTarget,
  initialLocalFrame = 15,
  onSelectTarget,
  onSelectSceneId,
  onUpdateScene,
  onApplyCaptionTransformAll,
  onToggleCaption,
  onClose,
}) => {
  const durationFrames = getDocumentarySceneFrames(scene, fps);
  const defaultActiveFrame = Math.max(
    0,
    Math.min(durationFrames - 1, Math.round(durationFrames * 0.25)),
  );
  const [localFrame, setLocalFrame] = useState<number>(() =>
    Math.max(defaultActiveFrame, Math.min(durationFrames - 1, initialLocalFrame)),
  );
  const pptxVideoRef = useRef<HTMLVideoElement | null>(null);
  const pptxVideoUrl = hasPowerPointVideo(scene) ? scene.videoUrl : undefined;
  const updatePowerPointFrame = useCallback(() => {
    const video = pptxVideoRef.current;
    if (!video || !Number.isFinite(video.duration) || !video.duration) return;
    const { seekSec } = computeSyncedVideoSeekSec(localFrame / fps, durationFrames / fps, {
      clipDurationSec: video.duration,
      clipStartSec: scene.videoClipStartSec,
      clipEndSec: scene.videoClipEndSec,
      syncMode: scene.videoSyncMode,
    });
    if (Math.abs(video.currentTime - seekSec) > 0.001) video.currentTime = seekSec;
  }, [localFrame, fps, durationFrames, scene.videoClipStartSec, scene.videoClipEndSec, scene.videoSyncMode]);
  useEffect(updatePowerPointFrame, [updatePowerPointFrame, pptxVideoUrl]);

  const [isPlayingPreview, setIsPlayingPreview] = useState<boolean>(false);
  const [zoomMode, setZoomMode] = useState<'fit' | 0.75 | 1 | 1.25>('fit');
  const [selectedTarget, setSelectedTarget] = useState<DocumentaryPreviewTarget | null>(
    initialTarget || { kind: 'main', sceneId: scene.id },
  );
  const [isInlineEditingText, setIsInlineEditingText] = useState<boolean>(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef(scene);
  sceneRef.current = scene;

  const dragStateRef = useRef<{
    mode: 'move' | 'resize';
    target: DocumentaryPreviewTarget;
    startClientX: number;
    startClientY: number;
    lastClientX: number;
    lastClientY: number;
  } | null>(null);

  const effectiveResolvedImageUrl =
    resolvedImageUrl || (resolvedAssetsBySceneId ? resolvedAssetsBySceneId[scene.id] : undefined);
  const readyImageUrl = useDocumentaryPreviewImage(effectiveResolvedImageUrl, useDrawableFallback);

  const sceneList = scenes && scenes.length > 0 ? scenes : [scene];
  const currentScenePos = Math.max(
    0,
    sceneList.findIndex((s) => s.id === scene.id),
  );

  const switchToScene = useCallback(
    (nextSceneId: string) => {
      if (!onSelectSceneId || nextSceneId === scene.id) return;
      setIsInlineEditingText(false);
      setIsPlayingPreview(false);
      onSelectSceneId(nextSceneId);
      const nextTarget: DocumentaryPreviewTarget = { kind: 'main', sceneId: nextSceneId };
      setSelectedTarget(nextTarget);
      onSelectTarget(nextTarget);
      setLocalFrame(Math.min(15, Math.max(0, defaultActiveFrame)));
    },
    [defaultActiveFrame, onSelectSceneId, onSelectTarget, scene.id],
  );

  useEffect(() => {
    setIsInlineEditingText(false);
    setSelectedTarget((prev) => {
      if (prev && prev.sceneId === scene.id) return prev;
      return { kind: 'main', sceneId: scene.id };
    });
  }, [scene.id]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isInlineEditingText) {
          setIsInlineEditingText(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isInlineEditingText, onClose]);

  useEffect(() => {
    setLocalFrame((prev) => Math.max(0, Math.min(durationFrames - 1, prev)));
  }, [durationFrames]);

  useEffect(() => {
    if (!isPlayingPreview) return;
    const stepMs = Math.max(16, Math.round(1000 / Math.max(12, fps)));
    const timer = window.setInterval(() => {
      setLocalFrame((prev) => (prev + 1 >= durationFrames ? 0 : prev + 1));
    }, stepMs);
    return () => window.clearInterval(timer);
  }, [durationFrames, fps, isPlayingPreview]);

  const stageDims = useMemo(() => getDocumentaryDimensions(aspectRatio), [aspectRatio]);
  const overlays = useMemo(() => getSceneOverlays(scene), [scene]);
  const primitives = useMemo(
    () => (Array.isArray(scene.customPrimitives) ? scene.customPrimitives : []),
    [scene.customPrimitives],
  );
  const callouts = useMemo(() => getSceneFocusCallouts(scene), [scene]);
  const schematicNodes = useMemo(
    () => (scene.schematicDiagramData ? scene.schematicDiagramData.nodes : []),
    [scene.schematicDiagramData],
  );
  const timelineItems = useMemo(
    () => (scene.timelineComparisonData ? scene.timelineComparisonData.items : []),
    [scene.timelineComparisonData],
  );

  const ensureFrameVisibleForTarget = useCallback(
    (t: DocumentaryPreviewTarget | null, sc: DocumentaryScene) => {
      if (!t || durationFrames <= 1) return;
      let enterAt = 0;
      let exitAt = 1;
      if (t.kind === 'primitive') {
        const p = (sc.customPrimitives || [])[t.index];
        enterAt = p?.animation?.enterAt ?? 0;
        exitAt = p?.animation?.exitAt ?? 1;
      } else if (t.kind === 'overlay') {
        const ov = getSceneOverlays(sc)[t.index];
        enterAt = ov?.animation?.enterAt ?? 0;
        exitAt = ov?.animation?.exitAt ?? 1;
      } else if (t.kind === 'callout') {
        const cal = getSceneFocusCallouts(sc)[t.index];
        enterAt = cal?.enterAt ?? 0;
        exitAt = cal?.exitAt ?? 1;
      } else {
        return;
      }
      const minVisible = Math.min(durationFrames - 1, Math.ceil((enterAt + 0.18) * durationFrames));
      const maxVisible = Math.max(minVisible, Math.floor((exitAt - 0.15) * durationFrames));
      setLocalFrame((prev) => {
        if (prev < minVisible || prev > maxVisible) {
          return Math.max(minVisible, Math.min(maxVisible, Math.round((minVisible + maxVisible) / 2)));
        }
        return prev;
      });
    },
    [durationFrames],
  );

  const handleSelect = useCallback(
    (t: DocumentaryPreviewTarget | null) => {
      setIsInlineEditingText(false);
      setSelectedTarget(t);
      onSelectTarget(t);
      ensureFrameVisibleForTarget(t, sceneRef.current);
    },
    [ensureFrameVisibleForTarget, onSelectTarget],
  );

  const activeStageBox = useMemo<StageBoxPct | null>(() => {
    if (!selectedTarget) return null;
    const isDense = isDenseDetailScene(scene);
    const activeOverlays = isDense ? [] : overlays;
    const autoSlottedIndices = activeOverlays
      .map((ov, idx) => (typeof ov.x === 'number' && typeof ov.y === 'number' ? -1 : idx))
      .filter((idx) => idx >= 0);

    const { primaryRect, overlayRects } = computeSceneLayoutRegions(
      aspectRatio,
      autoSlottedIndices.length,
      scene.layoutMode || 'auto',
    );
    const isPptxNative = Boolean(
      scene.pptxNativeSlide || scene.pptxSlideId || scene.customCompositionData?.pptxNativeSlide,
    );
    const effectivePrimaryRect: SceneRegionRect =
      isPptxNative && autoSlottedIndices.length === 0
        ? { x: 0, y: 0, w: stageDims.width, h: stageDims.height }
        : primaryRect;

    if (selectedTarget.kind === 'main') {
      const tf = scene.mainFrameTransform || {};
      const scale = tf.scale ?? 1;
      const dx = ((tf.offsetX ?? 0) / 100) * stageDims.width;
      const dy = ((tf.offsetY ?? 0) / 100) * stageDims.height;
      const cx = effectivePrimaryRect.x + effectivePrimaryRect.w / 2;
      const cy = effectivePrimaryRect.y + effectivePrimaryRect.h / 2;
      const rx = effectivePrimaryRect.x * scale + cx * (1 - scale) + dx;
      const ry = effectivePrimaryRect.y * scale + cy * (1 - scale) + dy;
      const rw = effectivePrimaryRect.w * scale;
      const rh = effectivePrimaryRect.h * scale;
      return {
        xPct: Math.max(0, Math.min(96, (rx / stageDims.width) * 100)),
        yPct: Math.max(0, Math.min(96, (ry / stageDims.height) * 100)),
        wPct: Math.max(10, Math.min(100, (rw / stageDims.width) * 100)),
        hPct: Math.max(10, Math.min(100, (rh / stageDims.height) * 100)),
      };
    }

    if (selectedTarget.kind === 'overlay') {
      const ov = overlays[selectedTarget.index];
      if (!ov) return null;
      if (typeof ov.x === 'number' && typeof ov.y === 'number') {
        return {
          xPct: ov.x,
          yPct: ov.y,
          wPct: ov.w ?? 32,
          hPct: ov.h ?? 26,
        };
      }
      const autoOrder = autoSlottedIndices.indexOf(selectedTarget.index);
      const slot: SceneRegionRect | undefined =
        overlayRects[autoOrder >= 0 ? autoOrder : 0] || overlayRects[0];
      if (!slot) return null;
      return {
        xPct: (slot.x / stageDims.width) * 100,
        yPct: (slot.y / stageDims.height) * 100,
        wPct: (slot.w / stageDims.width) * 100,
        hPct: (slot.h / stageDims.height) * 100,
      };
    }

    if (selectedTarget.kind === 'primitive') {
      const p = primitives[selectedTarget.index];
      if (!p) return null;

      let region = effectivePrimaryRect;
      if (scene.templateId === 'custom-composition') {
        const comp = scene.customCompositionData || {};
        const heading = comp.heading || scene.title;
        const primitivesHasOwnHeading = primitives.some(
          (item) =>
            item.shape === 'text' &&
            ((item.coordSystem === 'stage' ? item.y <= region.y + 120 : item.y <= 18) ||
              (heading && (item.text || '').toLowerCase().includes(heading.toLowerCase()))),
        );
        const showDefaultHeader = !isPptxNative && !isDense && Boolean(heading) && !primitivesHasOwnHeading;
        const headerReserveH = showDefaultHeader ? (comp.subheading ? 104 : 68) : 0;
        if (headerReserveH > 0) {
          region = {
            x: effectivePrimaryRect.x,
            y: effectivePrimaryRect.y + headerReserveH,
            w: effectivePrimaryRect.w,
            h: Math.max(160, effectivePrimaryRect.h - headerReserveH),
          };
        }
      }

      const isStage = p.coordSystem === 'stage';
      const sx = (v: number) =>
        isStage ? region.x + (v / 1920) * region.w : region.x + (v / 100) * region.w;
      const sy = (v: number) =>
        isStage ? region.y + (v / 1080) * region.h : region.y + (v / 100) * region.h;
      const sw = (v: number) => (isStage ? (v / 1920) * region.w : (v / 100) * region.w);
      const sh = (v: number) => (isStage ? (v / 1080) * region.h : (v / 100) * region.h);

      let px = sx(p.x);
      let py = sy(p.y);
      let pw = sw(p.w ?? (p.shape === 'badge' ? 18 : 26));
      let ph = sh(p.h ?? (p.shape === 'badge' ? 7 : 12));

      if (p.shape === 'circle') {
        const r = sw(p.r ?? 8);
        px -= r;
        py -= r;
        pw = r * 2;
        ph = r * 2;
      } else if (p.shape === 'ellipse') {
        const rx = sw(p.rx ?? 10);
        const ry = sh(p.ry ?? 6);
        px -= rx;
        py -= ry;
        pw = rx * 2;
        ph = ry * 2;
      } else if (p.shape === 'text') {
        const isBoxed = Boolean(
          p.pptxShapeName ||
            p.verticalAlign ||
            (typeof p.h === 'number' && typeof p.w === 'number' && (p.h >= 6 || String(p.text || '').includes('\n'))),
        );
        const fontSize = p.fontSize ?? 28;
        pw = p.w ? sw(p.w) : region.w * 0.42;
        ph = p.h ? Math.max(sh(p.h), fontSize * 1.6) : Math.max(48, fontSize * 2.1);
        if (!isBoxed) {
          if (p.align === 'center') px -= pw / 2;
          else if (p.align === 'right') px -= pw;
          py -= fontSize;
        }
      } else if (p.shape === 'arrow' || p.shape === 'line') {
        const x2 = sx(p.x2 ?? p.x + 15);
        const y2 = sy(p.y2 ?? p.y);
        const minX = Math.min(px, x2) - 18;
        const minY = Math.min(py, y2) - 18;
        pw = Math.max(44, Math.abs(x2 - px) + 36);
        ph = Math.max(44, Math.abs(y2 - py) + 36);
        px = minX;
        py = minY;
      }

      const mainTf = scene.mainFrameTransform;
      const mScale = mainTf?.scale ?? 1;
      const mdx = ((mainTf?.offsetX ?? 0) / 100) * stageDims.width;
      const mdy = ((mainTf?.offsetY ?? 0) / 100) * stageDims.height;
      const mCx = effectivePrimaryRect.x + effectivePrimaryRect.w / 2;
      const mCy = effectivePrimaryRect.y + effectivePrimaryRect.h / 2;
      px = px * mScale + mCx * (1 - mScale) + mdx;
      py = py * mScale + mCy * (1 - mScale) + mdy;
      pw *= mScale;
      ph *= mScale;

      return {
        xPct: Math.max(0, (px / stageDims.width) * 100),
        yPct: Math.max(0, (py / stageDims.height) * 100),
        wPct: Math.max(4, (pw / stageDims.width) * 100),
        hPct: Math.max(4, (ph / stageDims.height) * 100),
      };
    }

    if (selectedTarget.kind === 'callout') {
      const cal = callouts[selectedTarget.index];
      if (!cal) return null;
      const cw = cal.shape === 'rect' ? cal.w ?? 24 : (cal.r ?? 8) * 2;
      const ch = cal.shape === 'rect' ? cal.h ?? 16 : (cal.r ?? 8) * 2.4;
      const cx = (effectivePrimaryRect.x + (cal.x / 100) * effectivePrimaryRect.w) / stageDims.width;
      const cy = (effectivePrimaryRect.y + (cal.y / 100) * effectivePrimaryRect.h) / stageDims.height;
      const bw = Math.max(6, (cw * effectivePrimaryRect.w) / stageDims.width);
      const bh = Math.max(6, (ch * effectivePrimaryRect.h) / stageDims.height);
      return {
        xPct: Math.max(0, cx * 100 - bw / 2),
        yPct: Math.max(0, cy * 100 - bh / 2),
        wPct: bw,
        hPct: bh,
      };
    }

    if (selectedTarget.kind === 'schematic-node') {
      const node = schematicNodes[selectedTarget.index];
      if (!node) return null;
      const cx = (effectivePrimaryRect.x + (node.x / 100) * effectivePrimaryRect.w) / stageDims.width;
      const cy = (effectivePrimaryRect.y + (node.y / 100) * effectivePrimaryRect.h) / stageDims.height;
      return {
        xPct: Math.max(0, cx * 100 - 9),
        yPct: Math.max(0, cy * 100 - 6),
        wPct: 18,
        hPct: 12,
      };
    }

    if (selectedTarget.kind === 'caption') {
      const text = resolveActiveCaptionTextAtTime(scene, localFrame / fps, durationFrames / fps, aspectRatio);
      if (!text) return null;
      const box = computeNarrationCaptionBox(scene, aspectRatio, text, captionConfig);
      return {
        xPct: (box.boxX / box.width) * 100,
        yPct: (box.boxY / box.height) * 100,
        wPct: (box.boxW / box.width) * 100,
        hPct: (box.boxH / box.height) * 100,
      };
    }

    return null;
  }, [aspectRatio, callouts, captionConfig, durationFrames, fps, localFrame, overlays, primitives, scene, schematicNodes, selectedTarget, stageDims]);

  const materializeOverlayBoundsIfAuto = useCallback(
    (idx: number) => {
      const curScene = sceneRef.current;
      const curOverlays = getSceneOverlays(curScene);
      const ov = curOverlays[idx];
      if (!ov || (typeof ov.x === 'number' && typeof ov.y === 'number')) return;
      const isDense = isDenseDetailScene(curScene);
      const activeOverlays = isDense ? [] : curOverlays;
      const autoSlottedIndices = activeOverlays
        .map((item, i) => (typeof item.x === 'number' && typeof item.y === 'number' ? -1 : i))
        .filter((i) => i >= 0);
      const { overlayRects } = computeSceneLayoutRegions(
        aspectRatio,
        autoSlottedIndices.length,
        curScene.layoutMode || 'auto',
      );
      const autoOrder = autoSlottedIndices.indexOf(idx);
      const slot = overlayRects[autoOrder >= 0 ? autoOrder : 0] || overlayRects[0];
      if (!slot) return;
      const nextOv: DocumentaryComponentOverlay = {
        ...ov,
        x: Number(((slot.x / stageDims.width) * 100).toFixed(1)),
        y: Number(((slot.y / stageDims.height) * 100).toFixed(1)),
        w: Number(((slot.w / stageDims.width) * 100).toFixed(1)),
        h: Number(((slot.h / stageDims.height) * 100).toFixed(1)),
      };
      onUpdateScene(curScene.id, {
        componentOverlay: undefined,
        componentOverlays: curOverlays.map((item, i) => (i === idx ? nextOv : item)),
      });
    },
    [aspectRatio, onUpdateScene, stageDims],
  );

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const st = dragStateRef.current;
      const el = stageRef.current;
      if (!st || !el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const dxPx = e.clientX - st.lastClientX;
      const dyPx = e.clientY - st.lastClientY;
      if (Math.abs(dxPx) < 0.5 && Math.abs(dyPx) < 0.5) return;

      st.lastClientX = e.clientX;
      st.lastClientY = e.clientY;

      const dxPct = (dxPx / rect.width) * 100;
      const dyPct = (dyPx / rect.height) * 100;
      const curScene = sceneRef.current;

      const patch =
        st.mode === 'move'
          ? moveTargetByDeltaPercent(curScene, st.target, dxPct, dyPct)
          : resizeOrScaleTarget(curScene, st.target, 0, dxPct, dyPct);
      if (patch) {
        onUpdateScene(curScene.id, patch);
      }
    };

    const onPointerUp = () => {
      dragStateRef.current = null;
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [onUpdateScene]);

  const startDrag = (mode: 'move' | 'resize', e: React.PointerEvent) => {
    if (!selectedTarget || isInlineEditingText) return;
    e.preventDefault();
    e.stopPropagation();
    if (selectedTarget.kind === 'overlay') {
      materializeOverlayBoundsIfAuto(selectedTarget.index);
    }
    dragStateRef.current = {
      mode,
      target: selectedTarget,
      startClientX: e.clientX,
      startClientY: e.clientY,
      lastClientX: e.clientX,
      lastClientY: e.clientY,
    };
  };

  const applyScaleDelta = (deltaRatio: number) => {
    if (!selectedTarget) return;
    if (selectedTarget.kind === 'overlay') {
      materializeOverlayBoundsIfAuto(selectedTarget.index);
    }
    const patch = resizeOrScaleTarget(sceneRef.current, selectedTarget, deltaRatio);
    if (patch) {
      onUpdateScene(scene.id, patch);
    }
  };

  const handleAddPrimitive = (kind: NewPrimitivePresetKind) => {
    const { patch, target } = addPrimitiveToScene(scene, kind, language);
    onUpdateScene(scene.id, patch);
    handleSelect(target);
  };

  const handleAddOverlay = () => {
    const { patch, target } = addOverlayToScene(
      scene,
      'bs-card-header',
      language === 'vi' ? 'Điểm nhấn mới' : 'Key Highlight',
    );
    onUpdateScene(scene.id, patch);
    handleSelect(target);
  };

  const handleAddCallout = () => {
    const { patch, target } = addCalloutToScene(scene, 'circle', language);
    onUpdateScene(scene.id, patch);
    handleSelect(target);
  };

  const commitOverlaysList = (nextList: DocumentaryComponentOverlay[]) => {
    onUpdateScene(scene.id, {
      componentOverlay: undefined,
      componentOverlays: nextList,
    });
  };

  const commitCalloutsList = (nextList: DocumentaryFocusCallout[]) => {
    onUpdateScene(scene.id, {
      focusCallouts: nextList,
      ...(scene.archivalPhotoData
        ? { archivalPhotoData: { ...scene.archivalPhotoData, focusCallouts: nextList } }
        : {}),
      ...(scene.documentZoomData
        ? { documentZoomData: { ...scene.documentZoomData, focusCallouts: nextList } }
        : {}),
      ...(scene.customCompositionData
        ? { customCompositionData: { ...scene.customCompositionData, focusCallouts: nextList } }
        : {}),
    });
  };

  const updateMainTitleSynced = (nextTitle: string) => {
    onUpdateScene(scene.id, {
      title: nextTitle,
      ...(scene.chapterData ? { chapterData: { ...scene.chapterData, title: nextTitle } } : {}),
      ...(scene.archivalPhotoData
        ? { archivalPhotoData: { ...scene.archivalPhotoData, title: nextTitle } }
        : {}),
      ...(scene.documentZoomData
        ? { documentZoomData: { ...scene.documentZoomData, documentTitle: nextTitle } }
        : {}),
      ...(scene.timelineComparisonData
        ? { timelineComparisonData: { ...scene.timelineComparisonData, heading: nextTitle } }
        : {}),
      ...(scene.schematicDiagramData
        ? { schematicDiagramData: { ...scene.schematicDiagramData, heading: nextTitle } }
        : {}),
      ...(scene.customCompositionData
        ? { customCompositionData: { ...scene.customCompositionData, heading: nextTitle } }
        : {}),
    });
  };

  // Helper to read/write primary text for on-canvas inline text editing
  const getEditableTextForTarget = (): { value: string; canEdit: boolean; hint: string } => {
    if (!selectedTarget) return { value: '', canEdit: false, hint: '' };
    if (selectedTarget.kind === 'primitive') {
      const p = primitives[selectedTarget.index];
      if (!p) return { value: '', canEdit: false, hint: '' };
      return { value: p.text || '', canEdit: true, hint: 'Sửa chữ trực tiếp (Ctrl/Cmd+Enter để xong)' };
    }
    if (selectedTarget.kind === 'overlay') {
      const ov = overlays[selectedTarget.index];
      return { value: ov?.title || '', canEdit: Boolean(ov), hint: 'Sửa tiêu đề Overlay' };
    }
    if (selectedTarget.kind === 'callout') {
      const cal = callouts[selectedTarget.index];
      return { value: cal?.label || '', canEdit: Boolean(cal), hint: 'Sửa nhãn Callout' };
    }
    if (selectedTarget.kind === 'schematic-node') {
      const node = schematicNodes[selectedTarget.index];
      return { value: node?.label || '', canEdit: Boolean(node), hint: 'Sửa tên nút sơ đồ' };
    }
    if (selectedTarget.kind === 'timeline-item') {
      const item = timelineItems[selectedTarget.index];
      return { value: item?.detail || '', canEdit: Boolean(item), hint: 'Sửa nội dung mục' };
    }
    if (selectedTarget.kind === 'caption') {
      return { value: scene.narration || '', canEdit: true, hint: 'Sửa lời bình / phụ đề cảnh' };
    }
    if (selectedTarget.kind === 'main') {
      return { value: scene.title || '', canEdit: true, hint: 'Sửa tiêu đề chính của cảnh' };
    }
    return { value: '', canEdit: false, hint: '' };
  };

  const setEditableTextForTarget = (nextText: string) => {
    if (!selectedTarget) return;
    if (selectedTarget.kind === 'primitive') {
      onUpdateScene(scene.id, {
        customPrimitives: primitives.map((item, i) =>
          i === selectedTarget.index ? { ...item, text: nextText } : item,
        ),
      });
    } else if (selectedTarget.kind === 'overlay') {
      commitOverlaysList(
        overlays.map((item, i) =>
          i === selectedTarget.index ? { ...item, title: nextText } : item,
        ),
      );
    } else if (selectedTarget.kind === 'callout') {
      commitCalloutsList(
        callouts.map((c, i) => (i === selectedTarget.index ? { ...c, label: nextText } : c)),
      );
    } else if (selectedTarget.kind === 'schematic-node' && scene.schematicDiagramData) {
      onUpdateScene(scene.id, {
        schematicDiagramData: {
          ...scene.schematicDiagramData,
          nodes: scene.schematicDiagramData.nodes.map((n, i) =>
            i === selectedTarget.index ? { ...n, label: nextText } : n,
          ),
        },
      });
    } else if (selectedTarget.kind === 'timeline-item' && scene.timelineComparisonData) {
      onUpdateScene(scene.id, {
        timelineComparisonData: {
          ...scene.timelineComparisonData,
          items: scene.timelineComparisonData.items.map((it, i) =>
            i === selectedTarget.index ? { ...it, detail: nextText } : it,
          ),
        },
      });
    } else if (selectedTarget.kind === 'caption') {
      onUpdateScene(scene.id, { narration: nextText });
    } else if (selectedTarget.kind === 'main') {
      updateMainTitleSynced(nextText);
    }
  };

  const inlineTextMeta = getEditableTextForTarget();

  const isCanDragOrResize =
    selectedTarget &&
    (selectedTarget.kind === 'main' ||
      selectedTarget.kind === 'primitive' ||
      selectedTarget.kind === 'overlay' ||
      selectedTarget.kind === 'callout' ||
      selectedTarget.kind === 'schematic-node' ||
      selectedTarget.kind === 'caption');

  const stageStyle: React.CSSProperties =
    zoomMode === 'fit'
      ? {
          width: '100%',
          maxWidth:
            aspectRatio === '9:16'
              ? '440px'
              : aspectRatio === '4:5'
                ? '560px'
                : aspectRatio === '1:1'
                  ? '680px'
                  : '1120px',
          aspectRatio: `${stageDims.width} / ${stageDims.height}`,
        }
      : {
          width: `${Math.round(stageDims.width * zoomMode * 0.62)}px`,
          aspectRatio: `${stageDims.width} / ${stageDims.height}`,
        };

  return (
    <div
      data-testid="doc-fullscreen-editor-modal"
      className="fixed inset-0 z-50 bg-slate-950/96 text-slate-100 flex flex-col overflow-hidden"
    >
      {/* Top Toolbar */}
      <header className="px-4 py-2.5 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="px-2 py-0.5 text-[11px] font-bold rounded bg-amber-500 text-slate-950 uppercase">
            Sửa toàn màn hình
          </span>
          {sceneList.length > 1 && onSelectSceneId ? (
            <div className="flex items-center gap-1 bg-slate-800 border border-slate-700 rounded-lg px-1 py-0.5">
              <button
                type="button"
                title="Cảnh trước"
                disabled={currentScenePos <= 0}
                onClick={() => switchToScene(sceneList[currentScenePos - 1].id)}
                className="p-1 text-slate-200 hover:text-white disabled:opacity-30 rounded"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <select
                aria-label="Chọn cảnh để chỉnh sửa"
                data-testid="doc-fs-scene-switcher"
                value={scene.id}
                onChange={(e) => switchToScene(e.target.value)}
                className="bg-slate-900 text-white text-xs font-semibold px-2 py-1 rounded border border-slate-700 max-w-[230px]"
              >
                {sceneList.map((sc, i) => (
                  <option key={sc.id} value={sc.id}>
                    Cảnh {i + 1}/{sceneList.length}: {sc.title}
                  </option>
                ))}
              </select>
              <button
                type="button"
                title="Cảnh tiếp theo"
                disabled={currentScenePos >= sceneList.length - 1}
                onClick={() => switchToScene(sceneList[currentScenePos + 1].id)}
                className="p-1 text-slate-200 hover:text-white disabled:opacity-30 rounded"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <span className="text-xs font-semibold text-white truncate max-w-[260px]">
              Cảnh {scene.index + 1}: {scene.title}
            </span>
          )}
          <span className="text-[11px] text-slate-400 font-mono">
            {aspectRatio} · {stageDims.width}×{stageDims.height}
          </span>
        </div>

        {/* Add Component Strip */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold text-slate-400 mr-1">Tạo component:</span>
          {PRESET_BUTTONS.map((btn) => (
            <button
              key={btn.kind}
              type="button"
              data-testid={`doc-fs-add-${btn.kind}-btn`}
              onClick={() => handleAddPrimitive(btn.kind)}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-slate-800 hover:bg-indigo-600 text-slate-100 border border-slate-700 rounded-md transition-colors whitespace-nowrap"
            >
              {btn.icon}
              <span>{btn.label}</span>
            </button>
          ))}
          <button
            type="button"
            data-testid="doc-fs-add-overlay-btn"
            onClick={handleAddOverlay}
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-sky-900/70 hover:bg-sky-700 text-sky-100 border border-sky-700 rounded-md transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Overlay UI</span>
          </button>
          <button
            type="button"
            data-testid="doc-fs-add-callout-btn"
            onClick={handleAddCallout}
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-amber-900/60 hover:bg-amber-700 text-amber-100 border border-amber-700 rounded-md transition-colors whitespace-nowrap"
          >
            <Target className="w-3.5 h-3.5" />
            <span>Callout</span>
          </button>
        </div>

        {/* Zoom + Done */}
        <div className="flex items-center gap-1.5 shrink-0">
          {(['fit', 0.75, 1, 1.25] as const).map((z) => (
            <button
              key={String(z)}
              type="button"
              onClick={() => setZoomMode(z)}
              className={`px-2 py-1 text-[11px] font-mono font-semibold rounded border ${
                zoomMode === z
                  ? 'bg-sky-500 text-slate-950 border-sky-400'
                  : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
              }`}
            >
              {z === 'fit' ? 'Fit' : `${Math.round(z * 100)}%`}
            </button>
          ))}
          <button
            type="button"
            data-testid="doc-fs-close-btn"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg ml-1"
          >
            <Check className="w-3.5 h-3.5" />
            <span>Xong</span>
          </button>
        </div>
      </header>

      {/* Main Split Area: Interactive Canvas + Right Inspector */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Center Interactive Stage Canvas */}
        <div className="flex-1 min-h-0 overflow-auto flex flex-col items-center justify-center p-4 lg:p-6 bg-slate-950">
          <div
            ref={stageRef}
            data-testid="doc-fs-canvas-stage"
            className="relative rounded-xl overflow-hidden border border-slate-700 shadow-2xl bg-[#0B0E14] select-none shrink-0"
            style={stageStyle}
          >
            {pptxVideoUrl && <video
              ref={pptxVideoRef}
              key={pptxVideoUrl}
              src={pptxVideoUrl}
              muted
              playsInline
              preload="auto"
              onLoadedData={updatePowerPointFrame}
              className="absolute inset-0 w-full h-full object-contain pointer-events-none"
            />}
            <DocumentarySceneSvg
              scene={scene}
              localFrame={localFrame}
              durationFrames={durationFrames}
              fps={fps}
              aspectRatio={aspectRatio}
              language={language}
              resolvedImageUrl={readyImageUrl}
              useDrawableFallback={useDrawableFallback}
              showNarrationCaption={showNarrationCaption}
              captionConfig={captionConfig}
              hasVideoBackdrop={Boolean(pptxVideoUrl)}
              selectedTarget={selectedTarget}
              onSelectTarget={(t) => handleSelect(t)}
            />

            {/* Interactive Move + Resize Selection Overlay Box */}
            {activeStageBox && isCanDragOrResize && (
              <div
                data-testid="doc-fs-selection-box"
                onPointerDown={(e) => startDrag('move', e)}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (inlineTextMeta.canEdit) setIsInlineEditingText(true);
                }}
                title="Kéo để di chuyển · Nhấp đúp để sửa chữ trực tiếp"
                style={{
                  position: 'absolute',
                  left: `${activeStageBox.xPct}%`,
                  top: `${activeStageBox.yPct}%`,
                  width: `${activeStageBox.wPct}%`,
                  height: `${activeStageBox.hPct}%`,
                  zIndex: 20,
                }}
                className="border-2 border-sky-400 bg-sky-400/5 cursor-move rounded-md group"
              >
                <div className="absolute -top-7 left-0 inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-sky-500 text-slate-950 text-[10px] font-bold shadow whitespace-nowrap">
                  <Move className="w-2.5 h-2.5 pointer-events-none" />
                  <span className="pointer-events-none">
                    {selectedTarget?.kind === 'main' ? 'Thành phần gốc (kéo / zoom)' : 'Kéo để di chuyển'}
                  </span>
                  {inlineTextMeta.canEdit && (
                    <button
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsInlineEditingText((v) => !v);
                      }}
                      className="ml-1 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-950 text-sky-300 hover:text-white"
                    >
                      <Edit3 className="w-2.5 h-2.5" />
                      <span>{isInlineEditingText ? 'Đóng' : 'Sửa chữ'}</span>
                    </button>
                  )}
                </div>

                {/* Direct On-Canvas Inline Textarea */}
                {isInlineEditingText && inlineTextMeta.canEdit && (
                  <div
                    onPointerDown={(e) => e.stopPropagation()}
                    className="absolute inset-1 z-30 flex flex-col gap-1 bg-slate-950/92 border-2 border-amber-400 rounded-md p-2 shadow-xl"
                  >
                    <textarea
                      autoFocus
                      data-testid="doc-fs-inline-canvas-textarea"
                      value={inlineTextMeta.value}
                      onChange={(e) => setEditableTextForTarget(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                          setIsInlineEditingText(false);
                        }
                      }}
                      placeholder={inlineTextMeta.hint}
                      className="flex-1 w-full bg-slate-900 text-white text-xs sm:text-sm p-2 rounded border border-slate-700 focus:outline-none focus:border-sky-400 resize-none"
                    />
                    <div className="flex items-center justify-between text-[10px] text-slate-400">
                      <span>{inlineTextMeta.hint}</span>
                      <button
                        type="button"
                        onClick={() => setIsInlineEditingText(false)}
                        className="px-2 py-0.5 rounded bg-emerald-600 text-white font-semibold"
                      >
                        Xong
                      </button>
                    </div>
                  </div>
                )}

                {/* Bottom-Right Corner Resize Handle */}
                {selectedTarget?.kind !== 'schematic-node' && !isInlineEditingText && (
                  <button
                    type="button"
                    aria-label="Kéo góc để phóng to hoặc thu nhỏ"
                    data-testid="doc-fs-resize-handle"
                    onPointerDown={(e) => startDrag('resize', e)}
                    className="absolute -right-2 -bottom-2 w-4 h-4 rounded-sm bg-amber-400 border-2 border-slate-950 cursor-nwse-resize shadow hover:scale-125 transition-transform"
                  />
                )}
              </div>
            )}
          </div>

          {/* Frame Scrubber + Play/Pause Strip */}
          <div className="mt-3 w-full max-w-[820px] flex items-center gap-3 px-3 py-2 bg-slate-900 border border-slate-800 rounded-lg text-xs">
            <button
              type="button"
              data-testid="doc-fs-play-toggle-btn"
              onClick={() => setIsPlayingPreview((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-[11px] shrink-0"
            >
              {isPlayingPreview ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{isPlayingPreview ? 'Tạm dừng' : 'Xem chạy'}</span>
            </button>
            <span className="text-[11px] font-medium text-slate-400 whitespace-nowrap">
              Khung hình:
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(1, durationFrames - 1)}
              value={localFrame}
              onChange={(e) => {
                setIsPlayingPreview(false);
                setLocalFrame(Number(e.target.value));
              }}
              className="flex-1 accent-amber-500"
            />
            <span className="font-mono text-[11px] text-slate-200 tabular-nums whitespace-nowrap">
              {(localFrame / Math.max(1, fps)).toFixed(2)}s / {scene.durationSec.toFixed(1)}s
            </span>
          </div>
        </div>

        {/* Right Layer & Property Inspector */}
        <aside className="w-full lg:w-[390px] shrink-0 bg-slate-900 border-t lg:border-t-0 lg:border-l border-slate-800 p-4 overflow-y-auto space-y-4 text-xs">
          {/* Scale & Direct Text Quick Actions */}
          {isCanDragOrResize && (
            <div className="bg-slate-800/70 border border-slate-700 rounded-lg p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="font-bold text-slate-100">Di chuyển &amp; Kích thước</span>
                {selectedTarget?.kind !== 'schematic-node' && (
                  <div className="flex items-center gap-1">
                    {inlineTextMeta.canEdit && (
                      <button
                        type="button"
                        onClick={() => setIsInlineEditingText((v) => !v)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded"
                      >
                        <Edit3 className="w-3 h-3" />
                        <span>Sửa chữ</span>
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="doc-fs-scale-down-btn"
                      onClick={() => applyScaleDelta(-0.12)}
                      title="Thu nhỏ 12%"
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-slate-700 hover:bg-slate-600 rounded text-slate-100"
                    >
                      <ZoomOut className="w-3 h-3" />
                      <span>Thu nhỏ</span>
                    </button>
                    <button
                      type="button"
                      data-testid="doc-fs-scale-up-btn"
                      onClick={() => applyScaleDelta(0.12)}
                      title="Phóng to 12%"
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-sky-600 hover:bg-sky-500 rounded text-white"
                    >
                      <ZoomIn className="w-3 h-3" />
                      <span>Phóng to</span>
                    </button>
                  </div>
                )}
              </div>
              <p className="text-[11px] text-slate-400">
                Kéo khung xanh để di chuyển, kéo ô vàng góc dưới-phải để phóng to/thu nhỏ, hoặc nhấp đúp để sửa chữ trực tiếp.
              </p>
            </div>
          )}

          {/* MAIN SCENE COMPONENT INSPECTOR */}
          {selectedTarget?.kind === 'main' && (() => {
            const tf = scene.mainFrameTransform || {};
            const bgColor =
              scene.customCompositionData?.backgroundColor || '#0D1322';
            const accentColor =
              scene.customCompositionData?.accentColor ||
              scene.chapterData?.accentColor ||
              '#38BDF8';
            return (
              <div
                data-testid="doc-fs-main-inspector"
                className="bg-slate-800/70 border border-amber-500/40 rounded-lg p-3 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-amber-300 uppercase text-[11px]">
                    Thành phần gốc · {scene.templateId}
                  </span>
                  {scene.mainFrameTransform && (
                    <button
                      type="button"
                      onClick={() => onUpdateScene(scene.id, { mainFrameTransform: undefined })}
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[10.5px] bg-slate-700 hover:bg-slate-600 text-slate-100 rounded"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Đặt lại khung</span>
                    </button>
                  )}
                </div>

                <div>
                  <label className="block text-[10.5px] text-slate-400 mb-0.5">Tiêu đề cảnh</label>
                  <input
                    type="text"
                    data-testid="doc-fs-text-input"
                    value={scene.title}
                    onChange={(e) => updateMainTitleSynced(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs bg-slate-950 border border-slate-700 rounded text-white font-semibold"
                  />
                </div>

                <div>
                  <label className="block text-[10.5px] text-slate-400 mb-0.5">Lời bình / Phụ đề</label>
                  <textarea
                    rows={2}
                    value={scene.narration}
                    onChange={(e) => onUpdateScene(scene.id, { narration: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs bg-slate-950 border border-slate-700 rounded text-white"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-[10.5px] text-slate-400">
                    <span>Template cảnh</span>
                    <select
                      value={scene.templateId}
                      onChange={(e) =>
                        onUpdateScene(scene.id, {
                          templateId: e.target.value as DocumentaryTemplateId,
                        })
                      }
                      className="mt-0.5 w-full px-2 py-1 text-[11px] bg-slate-950 border border-slate-700 rounded text-white"
                    >
                      {(Object.keys(DOCUMENTARY_TEMPLATE_META) as DocumentaryTemplateId[]).map((tid) => (
                        <option key={tid} value={tid}>
                          {DOCUMENTARY_TEMPLATE_META[tid].shortLabel}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-[10.5px] text-slate-400">
                    <span>Bố cục (Layout)</span>
                    <select
                      value={scene.layoutMode || 'auto'}
                      onChange={(e) =>
                        onUpdateScene(scene.id, {
                          layoutMode: e.target.value as DocumentarySceneLayoutMode,
                        })
                      }
                      className="mt-0.5 w-full px-2 py-1 text-[11px] bg-slate-950 border border-slate-700 rounded text-white"
                    >
                      <option value="auto">Tự động</option>
                      <option value="full">Toàn khung</option>
                      <option value="split-left">Chia trái</option>
                      <option value="split-right">Chia phải</option>
                      <option value="top-bottom">Trên / Dưới</option>
                    </select>
                  </label>
                </div>

                {/* Transform sliders for moving & zooming root component */}
                <div className="pt-2 border-t border-slate-700/80 space-y-2">
                  <div className="text-[10.5px] font-bold text-slate-200">
                    Dịch chuyển &amp; Tỉ lệ thành phần gốc
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <label className="block text-[10px] text-slate-400">
                      <span>X ({(tf.offsetX ?? 0).toFixed(1)}%)</span>
                      <input
                        type="range"
                        min={-50}
                        max={50}
                        step={1}
                        value={tf.offsetX ?? 0}
                        onChange={(e) =>
                          onUpdateScene(scene.id, {
                            mainFrameTransform: { ...tf, offsetX: Number(e.target.value) },
                          })
                        }
                        className="mt-1 w-full accent-sky-400"
                      />
                    </label>
                    <label className="block text-[10px] text-slate-400">
                      <span>Y ({(tf.offsetY ?? 0).toFixed(1)}%)</span>
                      <input
                        type="range"
                        min={-50}
                        max={50}
                        step={1}
                        value={tf.offsetY ?? 0}
                        onChange={(e) =>
                          onUpdateScene(scene.id, {
                            mainFrameTransform: { ...tf, offsetY: Number(e.target.value) },
                          })
                        }
                        className="mt-1 w-full accent-sky-400"
                      />
                    </label>
                    <label className="block text-[10px] text-slate-400">
                      <span>Scale ({Math.round((tf.scale ?? 1) * 100)}%)</span>
                      <input
                        type="range"
                        min={40}
                        max={180}
                        step={5}
                        value={Math.round((tf.scale ?? 1) * 100)}
                        onChange={(e) =>
                          onUpdateScene(scene.id, {
                            mainFrameTransform: { ...tf, scale: Number(e.target.value) / 100 },
                          })
                        }
                        className="mt-1 w-full accent-amber-400"
                      />
                    </label>
                  </div>
                </div>

                {/* Color Circles for Background & Accent */}
                <div className="pt-2 border-t border-slate-700/80 space-y-2.5">
                  <ColorCirclePicker
                    label="Màu nền chính (Background)"
                    value={bgColor}
                    fallback="#0D1322"
                    onChange={(nextCol) =>
                      onUpdateScene(scene.id, {
                        customCompositionData: {
                          ...(scene.customCompositionData || {}),
                          backgroundColor: nextCol,
                          backgroundGradient: undefined,
                        },
                      })
                    }
                  />
                  <ColorCirclePicker
                    label="Màu nhấn chủ đạo (Accent)"
                    value={accentColor}
                    fallback="#38BDF8"
                    onChange={(nextCol) =>
                      onUpdateScene(scene.id, {
                        customCompositionData: {
                          ...(scene.customCompositionData || {}),
                          accentColor: nextCol,
                        },
                        ...(scene.chapterData
                          ? { chapterData: { ...scene.chapterData, accentColor: nextCol } }
                          : {}),
                      })
                    }
                  />
                </div>
              </div>
            );
          })()}

          {/* PRIMITIVE INSPECTOR */}
          {selectedTarget?.kind === 'primitive' && primitives[selectedTarget.index] && (() => {
            const prim = primitives[selectedTarget.index];
            const updatePrim = (patch: Partial<DocumentaryCustomPrimitive>) => {
              onUpdateScene(scene.id, {
                customPrimitives: primitives.map((item, i) =>
                  i === selectedTarget.index ? { ...item, ...patch } : item,
                ),
              });
            };
            return (
              <div className="bg-slate-800/70 border border-indigo-500/40 rounded-lg p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-indigo-300 uppercase text-[11px]">
                    Primitive · {prim.shape} #{selectedTarget.index + 1}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateScene(scene.id, {
                        customPrimitives: primitives.filter((_, i) => i !== selectedTarget.index),
                      });
                      handleSelect({ kind: 'main', sceneId: scene.id });
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-rose-950/70 hover:bg-rose-800 text-rose-200 border border-rose-800 rounded"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Xóa</span>
                  </button>
                </div>

                <div>
                  <label className="block text-[10.5px] text-slate-400 mb-0.5">Chữ chính (hỗ trợ xuống dòng)</label>
                  <textarea
                    rows={2}
                    data-testid="doc-fs-text-input"
                    value={prim.text || ''}
                    onChange={(e) => updatePrim({ text: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs bg-slate-950 border border-slate-700 rounded text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10.5px] text-slate-400 mb-0.5">Chữ phụ</label>
                  <input
                    type="text"
                    value={prim.subText || ''}
                    onChange={(e) => updatePrim({ subText: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs bg-slate-950 border border-slate-700 rounded text-white"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-[10.5px] text-slate-400">
                    <span>X ({prim.coordSystem === 'stage' ? 'px' : '%'})</span>
                    <input
                      type="number"
                      value={prim.x}
                      onChange={(e) => updatePrim({ x: Number(e.target.value) || 0 })}
                      className="mt-0.5 w-full px-2 py-1 font-mono bg-slate-950 border border-slate-700 rounded text-white"
                    />
                  </label>
                  <label className="block text-[10.5px] text-slate-400">
                    <span>Y ({prim.coordSystem === 'stage' ? 'px' : '%'})</span>
                    <input
                      type="number"
                      value={prim.y}
                      onChange={(e) => updatePrim({ y: Number(e.target.value) || 0 })}
                      className="mt-0.5 w-full px-2 py-1 font-mono bg-slate-950 border border-slate-700 rounded text-white"
                    />
                  </label>
                  <label className="block text-[10.5px] text-slate-400">
                    <span>Rộng (W)</span>
                    <input
                      type="number"
                      value={prim.w ?? 24}
                      onChange={(e) => updatePrim({ w: Math.max(4, Number(e.target.value) || 10) })}
                      className="mt-0.5 w-full px-2 py-1 font-mono bg-slate-950 border border-slate-700 rounded text-white"
                    />
                  </label>
                  <label className="block text-[10.5px] text-slate-400">
                    <span>Cao (H)</span>
                    <input
                      type="number"
                      value={prim.h ?? 12}
                      onChange={(e) => updatePrim({ h: Math.max(4, Number(e.target.value) || 10) })}
                      className="mt-0.5 w-full px-2 py-1 font-mono bg-slate-950 border border-slate-700 rounded text-white"
                    />
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-[10.5px] text-slate-400">
                    <span>Cỡ chữ (px)</span>
                    <input
                      type="number"
                      value={prim.fontSize ?? 26}
                      onChange={(e) => updatePrim({ fontSize: Math.max(12, Number(e.target.value) || 24) })}
                      className="mt-0.5 w-full px-2 py-1 font-mono bg-slate-950 border border-slate-700 rounded text-white"
                    />
                  </label>
                  <label className="block text-[10.5px] text-slate-400">
                    <span>Căn lề chữ</span>
                    <select
                      value={prim.align || 'left'}
                      onChange={(e) =>
                        updatePrim({ align: e.target.value as 'left' | 'center' | 'right' })
                      }
                      className="mt-0.5 w-full px-2 py-1 text-xs bg-slate-950 border border-slate-700 rounded text-white"
                    >
                      <option value="left">Trái</option>
                      <option value="center">Giữa</option>
                      <option value="right">Phải</option>
                    </select>
                  </label>
                </div>

                {/* Color Circles & Swatches */}
                <div className="pt-2 border-t border-slate-700/80 space-y-2.5">
                  <ColorCirclePicker
                    label={prim.shape === 'text' ? 'Màu chữ / Nền' : 'Màu nền (Fill)'}
                    value={prim.fill}
                    fallback={prim.shape === 'text' ? '#F8FAFC' : '#0F172A'}
                    allowTransparent
                    onChange={(nextCol) =>
                      updatePrim({ fill: nextCol, backgroundGradient: undefined })
                    }
                  />
                  {prim.shape !== 'line' && prim.shape !== 'arrow' && (
                    <ColorCirclePicker
                      label="Màu chữ riêng (Text Color)"
                      value={prim.textColor}
                      fallback="#F8FAFC"
                      onChange={(nextCol) => updatePrim({ textColor: nextCol })}
                    />
                  )}
                  <ColorCirclePicker
                    label="Màu viền / Nét (Stroke)"
                    value={prim.stroke}
                    fallback="#38BDF8"
                    allowTransparent
                    onChange={(nextCol) => updatePrim({ stroke: nextCol })}
                  />
                </div>

                <AnimationInspectorBlock
                  animation={prim.animation}
                  onChange={(nextAnim) => updatePrim({ animation: nextAnim })}
                />
              </div>
            );
          })()}

          {/* OVERLAY INSPECTOR */}
          {selectedTarget?.kind === 'overlay' && overlays[selectedTarget.index] && (() => {
            const ov = overlays[selectedTarget.index];
            const updateOv = (patch: Partial<DocumentaryComponentOverlay>) => {
              commitOverlaysList(
                overlays.map((item, i) => (i === selectedTarget.index ? { ...item, ...patch } : item)),
              );
            };
            return (
              <div className="bg-slate-800/70 border border-sky-500/40 rounded-lg p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sky-300 uppercase text-[11px]">
                    Overlay UI #{selectedTarget.index + 1} · {ov.variant}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      commitOverlaysList(overlays.filter((_, i) => i !== selectedTarget.index));
                      handleSelect({ kind: 'main', sceneId: scene.id });
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-rose-950/70 hover:bg-rose-800 text-rose-200 border border-rose-800 rounded"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Xóa</span>
                  </button>
                </div>
                <div>
                  <label className="block text-[10.5px] text-slate-400 mb-0.5">Tiêu đề</label>
                  <input
                    type="text"
                    data-testid="doc-fs-text-input"
                    value={ov.title}
                    onChange={(e) => updateOv({ title: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs bg-slate-950 border border-slate-700 rounded text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10.5px] text-slate-400 mb-0.5">Mô tả phụ</label>
                  <input
                    type="text"
                    value={ov.subtitle || ''}
                    onChange={(e) => updateOv({ subtitle: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs bg-slate-950 border border-slate-700 rounded text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10.5px] text-slate-400 mb-0.5">Các dòng nội dung</label>
                  <textarea
                    rows={2}
                    value={(ov.items || []).join('\n')}
                    onChange={(e) =>
                      updateOv({
                        items: e.target.value
                          .split('\n')
                          .map((s) => s.trim())
                          .filter(Boolean),
                      })
                    }
                    className="w-full px-2 py-1 text-xs bg-slate-950 border border-slate-700 rounded text-white"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-[10.5px] text-slate-400">
                    <span>X (%)</span>
                    <input
                      type="number"
                      value={ov.x ?? ''}
                      placeholder="auto"
                      onChange={(e) =>
                        updateOv({
                          x: e.target.value === '' ? undefined : Number(e.target.value),
                        })
                      }
                      className="mt-0.5 w-full px-2 py-1 font-mono bg-slate-950 border border-slate-700 rounded text-white"
                    />
                  </label>
                  <label className="block text-[10.5px] text-slate-400">
                    <span>Y (%)</span>
                    <input
                      type="number"
                      value={ov.y ?? ''}
                      placeholder="auto"
                      onChange={(e) =>
                        updateOv({
                          y: e.target.value === '' ? undefined : Number(e.target.value),
                        })
                      }
                      className="mt-0.5 w-full px-2 py-1 font-mono bg-slate-950 border border-slate-700 rounded text-white"
                    />
                  </label>
                  <label className="block text-[10.5px] text-slate-400">
                    <span>Rộng (W %)</span>
                    <input
                      type="number"
                      value={ov.w ?? 32}
                      onChange={(e) => updateOv({ w: Math.max(14, Number(e.target.value) || 28) })}
                      className="mt-0.5 w-full px-2 py-1 font-mono bg-slate-950 border border-slate-700 rounded text-white"
                    />
                  </label>
                  <label className="block text-[10.5px] text-slate-400">
                    <span>Cao (H %)</span>
                    <input
                      type="number"
                      value={ov.h ?? 26}
                      onChange={(e) => updateOv({ h: Math.max(12, Number(e.target.value) || 22) })}
                      className="mt-0.5 w-full px-2 py-1 font-mono bg-slate-950 border border-slate-700 rounded text-white"
                    />
                  </label>
                </div>
                {typeof ov.x !== 'number' && (
                  <div>
                    <label className="block text-[10.5px] text-slate-400 mb-0.5">Vị trí tự động</label>
                    <select
                      value={ov.placement || 'auto'}
                      onChange={(e) =>
                        updateOv({ placement: e.target.value as DocumentaryOverlayPlacement })
                      }
                      className="w-full px-2 py-1.5 text-xs bg-slate-950 border border-slate-700 rounded text-white"
                    >
                      <option value="auto">Tự động</option>
                      <option value="right">Bên phải</option>
                      <option value="left">Bên trái</option>
                      <option value="top">Phía trên</option>
                      <option value="bottom">Phía dưới</option>
                    </select>
                  </div>
                )}

                <div className="pt-2 border-t border-slate-700/80">
                  <ColorCirclePicker
                    label="Màu nhấn Overlay (Accent)"
                    value={ov.accentColor}
                    fallback="#38BDF8"
                    onChange={(nextCol) => updateOv({ accentColor: nextCol })}
                  />
                </div>

                <AnimationInspectorBlock
                  animation={ov.animation}
                  onChange={(nextAnim) => updateOv({ animation: nextAnim })}
                />
              </div>
            );
          })()}

          {/* CALLOUT INSPECTOR */}
          {selectedTarget?.kind === 'callout' && callouts[selectedTarget.index] && (() => {
            const cal = callouts[selectedTarget.index];
            const updateCal = (patch: Partial<DocumentaryFocusCallout>) => {
              commitCalloutsList(
                callouts.map((c, i) => (i === selectedTarget.index ? { ...c, ...patch } : c)),
              );
            };
            return (
              <div className="bg-slate-800/70 border border-amber-500/40 rounded-lg p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-amber-300 uppercase text-[11px]">
                    Callout #{selectedTarget.index + 1} · {cal.shape || 'circle'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      commitCalloutsList(callouts.filter((_, i) => i !== selectedTarget.index));
                      handleSelect({ kind: 'main', sceneId: scene.id });
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-rose-950/70 hover:bg-rose-800 text-rose-200 border border-rose-800 rounded"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Xóa</span>
                  </button>
                </div>
                <div>
                  <label className="block text-[10.5px] text-slate-400 mb-0.5">Nhãn chú thích</label>
                  <input
                    type="text"
                    data-testid="doc-fs-text-input"
                    value={cal.label || ''}
                    onChange={(e) => updateCal({ label: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs bg-slate-950 border border-slate-700 rounded text-white"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-[10.5px] text-slate-400">
                    <span>X (%)</span>
                    <input
                      type="number"
                      value={cal.x}
                      onChange={(e) => updateCal({ x: Number(e.target.value) || 50 })}
                      className="mt-0.5 w-full px-2 py-1 font-mono bg-slate-950 border border-slate-700 rounded text-white"
                    />
                  </label>
                  <label className="block text-[10.5px] text-slate-400">
                    <span>Y (%)</span>
                    <input
                      type="number"
                      value={cal.y}
                      onChange={(e) => updateCal({ y: Number(e.target.value) || 50 })}
                      className="mt-0.5 w-full px-2 py-1 font-mono bg-slate-950 border border-slate-700 rounded text-white"
                    />
                  </label>
                </div>
                <ColorCirclePicker
                  label="Màu Callout"
                  value={cal.color}
                  fallback="#F59E0B"
                  onChange={(nextCol) => updateCal({ color: nextCol })}
                />
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <label className="block text-[10.5px] text-slate-400">
                    <span>Xuất hiện lúc ({Math.round((cal.enterAt ?? 0) * 100)}%)</span>
                    <input
                      type="range"
                      min={0}
                      max={90}
                      step={2}
                      value={Math.round((cal.enterAt ?? 0) * 100)}
                      onChange={(e) => updateCal({ enterAt: Number(e.target.value) / 100 })}
                      className="mt-1 w-full accent-amber-400"
                    />
                  </label>
                  <label className="block text-[10.5px] text-slate-400">
                    <span>Ẩn lúc ({Math.round((cal.exitAt ?? 1) * 100)}%)</span>
                    <input
                      type="range"
                      min={10}
                      max={100}
                      step={2}
                      value={Math.round((cal.exitAt ?? 1) * 100)}
                      onChange={(e) => updateCal({ exitAt: Number(e.target.value) / 100 })}
                      className="mt-1 w-full accent-rose-400"
                    />
                  </label>
                </div>
              </div>
            );
          })()}

          {/* SCHEMATIC NODE INSPECTOR */}
          {selectedTarget?.kind === 'schematic-node' &&
            schematicNodes[selectedTarget.index] &&
            scene.schematicDiagramData && (() => {
              const node = schematicNodes[selectedTarget.index];
              const updateNode = (patch: Partial<typeof node>) => {
                onUpdateScene(scene.id, {
                  schematicDiagramData: {
                    ...scene.schematicDiagramData!,
                    nodes: schematicNodes.map((n, i) =>
                      i === selectedTarget.index ? { ...n, ...patch } : n,
                    ),
                  },
                });
              };
              return (
                <div className="bg-slate-800/70 border border-sky-500/40 rounded-lg p-3 space-y-2.5">
                  <div className="font-bold text-sky-300 uppercase text-[11px]">
                    Nút sơ đồ #{selectedTarget.index + 1}
                  </div>
                  <div>
                    <label className="block text-[10.5px] text-slate-400 mb-0.5">Tên nút</label>
                    <input
                      type="text"
                      data-testid="doc-fs-text-input"
                      value={node.label}
                      onChange={(e) => updateNode({ label: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs bg-slate-950 border border-slate-700 rounded text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] text-slate-400 mb-0.5">Chú thích</label>
                    <input
                      type="text"
                      value={node.subLabel || ''}
                      onChange={(e) => updateNode({ subLabel: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs bg-slate-950 border border-slate-700 rounded text-white"
                    />
                  </div>
                </div>
              );
            })()}

          {/* CAPTION INSPECTOR */}
          {selectedTarget?.kind === 'caption' && (() => {
            const capTf = { offsetX: 0, offsetY: 0, scale: 1, ...scene.captionTransform };
            const updateCapTf = (patch: Partial<DocumentaryCaptionTransform>) => {
              onUpdateScene(scene.id, {
                captionTransform: {
                  offsetX: patch.offsetX ?? capTf.offsetX ?? 0,
                  offsetY: patch.offsetY ?? capTf.offsetY ?? 0,
                  scale: patch.scale ?? capTf.scale ?? 1,
                },
              });
            };
            return (
              <div className="bg-slate-800/70 border border-slate-700 rounded-lg p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-1.5 flex-wrap">
                  <span className="font-bold text-slate-200">Phụ đề lời bình (Kéo thả được)</span>
                  <div className="flex items-center gap-1">
                    {scene.captionTransform && (
                      <button
                        type="button"
                        onClick={() => onUpdateScene(scene.id, { captionTransform: undefined })}
                        className="px-2 py-1 text-[10.5px] bg-slate-700 hover:bg-slate-600 rounded"
                        title="Đặt lại vị trí phụ đề mặc định"
                      >
                        Mặc định
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onToggleCaption(!showNarrationCaption)}
                      className="px-2 py-1 text-[11px] bg-slate-700 hover:bg-slate-600 rounded"
                    >
                      {showNarrationCaption ? 'Ẩn phụ đề' : 'Hiện phụ đề'}
                    </button>
                  </div>
                </div>
                <textarea
                  rows={3}
                  data-testid="doc-fs-text-input"
                  value={scene.narration}
                  onChange={(e) => onUpdateScene(scene.id, { narration: e.target.value })}
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-950 border border-slate-700 rounded text-white"
                />
                <div className="grid grid-cols-1 gap-2 pt-1 border-t border-slate-700/80">
                  <label className="block text-[10.5px] text-slate-400">
                    <span>Dịch ngang X ({Math.round(capTf.offsetX)}%)</span>
                    <input
                      type="range"
                      min={-45}
                      max={45}
                      step={1}
                      value={capTf.offsetX}
                      onChange={(e) => updateCapTf({ offsetX: Number(e.target.value) })}
                      className="mt-1 w-full accent-sky-400"
                    />
                  </label>
                  <label className="block text-[10.5px] text-slate-400">
                    <span>Độ cao Y ({Math.round(capTf.offsetY)}%)</span>
                    <input
                      type="range"
                      min={-75}
                      max={15}
                      step={1}
                      value={capTf.offsetY}
                      onChange={(e) => updateCapTf({ offsetY: Number(e.target.value) })}
                      className="mt-1 w-full accent-sky-400"
                    />
                  </label>
                  <label className="block text-[10.5px] text-slate-400">
                    <span>Cỡ chữ &amp; khung ({(capTf.scale ?? 1).toFixed(2)}×)</span>
                    <input
                      type="range"
                      min={0.65}
                      max={1.6}
                      step={0.05}
                      value={capTf.scale ?? 1}
                      onChange={(e) => updateCapTf({ scale: Number(e.target.value) })}
                      className="mt-1 w-full accent-sky-400"
                    />
                  </label>
                </div>
                {onApplyCaptionTransformAll && (
                  <button
                    type="button"
                    data-testid="doc-fs-caption-apply-all-btn"
                    onClick={() => onApplyCaptionTransformAll(scene.captionTransform)}
                    className="w-full px-2.5 py-1.5 text-[11px] font-semibold bg-sky-700 hover:bg-sky-600 text-white rounded"
                  >
                    Áp dụng vị trí phụ đề cho tất cả cảnh
                  </button>
                )}
              </div>
            );
          })()}

          {/* Layer List */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-bold text-slate-300 uppercase tracking-wide">
              Danh sách thành phần ({primitives.length + overlays.length + callouts.length})
            </div>
            <button
              type="button"
              onClick={() => handleSelect({ kind: 'main', sceneId: scene.id })}
              className={`w-full text-left px-2.5 py-1.5 rounded-md border text-[11px] flex items-center justify-between ${
                selectedTarget?.kind === 'main'
                  ? 'bg-amber-500/20 border-amber-400 text-amber-200 font-semibold'
                  : 'bg-slate-800/60 border-slate-700 text-slate-300 hover:bg-slate-800'
              }`}
            >
              <span className="truncate">Nền cảnh gốc: {scene.title}</span>
              <span className="text-[10px] opacity-70">{scene.templateId}</span>
            </button>

            {primitives.map((p, idx) => (
              <div
                key={p.id || idx}
                className={`px-2.5 py-1.5 rounded-md border text-[11px] flex items-center justify-between gap-2 ${
                  selectedTarget?.kind === 'primitive' && selectedTarget.index === idx
                    ? 'bg-indigo-500/25 border-indigo-400 text-white font-semibold'
                    : 'bg-slate-800/60 border-slate-700 text-slate-300 hover:bg-slate-800'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleSelect({ kind: 'primitive', sceneId: scene.id, index: idx })}
                  className="flex-1 text-left truncate"
                >
                  [{p.shape}] {p.text || `#${idx + 1}`}
                </button>
                <button
                  type="button"
                  aria-label={`Xóa primitive ${idx + 1}`}
                  onClick={() => {
                    onUpdateScene(scene.id, {
                      customPrimitives: primitives.filter((_, i) => i !== idx),
                    });
                    if (selectedTarget?.kind === 'primitive' && selectedTarget.index === idx) {
                      handleSelect({ kind: 'main', sceneId: scene.id });
                    }
                  }}
                  className="text-rose-400 hover:text-rose-300 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}

            {overlays.map((ov, idx) => (
              <div
                key={`fs-ov-${idx}`}
                className={`px-2.5 py-1.5 rounded-md border text-[11px] flex items-center justify-between gap-2 ${
                  selectedTarget?.kind === 'overlay' && selectedTarget.index === idx
                    ? 'bg-sky-500/25 border-sky-400 text-white font-semibold'
                    : 'bg-slate-800/60 border-slate-700 text-slate-300 hover:bg-slate-800'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleSelect({ kind: 'overlay', sceneId: scene.id, index: idx })}
                  className="flex-1 text-left truncate"
                >
                  [Overlay] {ov.title}
                </button>
                <button
                  type="button"
                  aria-label={`Xóa overlay ${idx + 1}`}
                  onClick={() => {
                    commitOverlaysList(overlays.filter((_, i) => i !== idx));
                    if (selectedTarget?.kind === 'overlay' && selectedTarget.index === idx) {
                      handleSelect({ kind: 'main', sceneId: scene.id });
                    }
                  }}
                  className="text-rose-400 hover:text-rose-300 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}

            {callouts.map((c, idx) => (
              <div
                key={`fs-cal-${idx}`}
                className={`px-2.5 py-1.5 rounded-md border text-[11px] flex items-center justify-between gap-2 ${
                  selectedTarget?.kind === 'callout' && selectedTarget.index === idx
                    ? 'bg-amber-500/25 border-amber-400 text-white font-semibold'
                    : 'bg-slate-800/60 border-slate-700 text-slate-300 hover:bg-slate-800'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleSelect({ kind: 'callout', sceneId: scene.id, index: idx })}
                  className="flex-1 text-left truncate"
                >
                  [Callout] {c.label || `#${idx + 1}`}
                </button>
                <button
                  type="button"
                  aria-label={`Xóa callout ${idx + 1}`}
                  onClick={() => {
                    commitCalloutsList(callouts.filter((_, i) => i !== idx));
                    if (selectedTarget?.kind === 'callout' && selectedTarget.index === idx) {
                      handleSelect({ kind: 'main', sceneId: scene.id });
                    }
                  }}
                  className="text-rose-400 hover:text-rose-300 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
};
