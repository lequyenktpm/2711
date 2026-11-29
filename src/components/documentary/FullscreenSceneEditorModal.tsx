import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Circle,
  Layers,
  Move,
  Plus,
  Square,
  Target,
  Trash2,
  Type,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  DocumentaryAspectRatio,
  DocumentaryComponentOverlay,
  DocumentaryCustomPrimitive,
  DocumentaryFocusCallout,
  DocumentaryLanguage,
  DocumentaryOverlayPlacement,
  DocumentaryScene,
  getSceneOverlays,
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
  computeSceneLayoutRegions,
  DocumentaryPreviewTarget,
  DocumentarySceneSvg,
  getDocumentaryDimensions,
  getSceneFocusCallouts,
  isDenseDetailScene,
  SceneRegionRect,
} from './DocumentarySvgTemplates';

interface FullscreenSceneEditorModalProps {
  scene: DocumentaryScene;
  aspectRatio: DocumentaryAspectRatio;
  language: DocumentaryLanguage;
  fps: number;
  resolvedImageUrl?: string;
  showNarrationCaption: boolean;
  initialTarget: DocumentaryPreviewTarget | null;
  initialLocalFrame?: number;
  onSelectTarget: (target: DocumentaryPreviewTarget | null) => void;
  onUpdateScene: (sceneId: string, patch: Partial<DocumentaryScene>) => void;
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

export const FullscreenSceneEditorModal: React.FC<FullscreenSceneEditorModalProps> = ({
  scene,
  aspectRatio,
  language,
  fps,
  resolvedImageUrl,
  showNarrationCaption,
  initialTarget,
  initialLocalFrame = 15,
  onSelectTarget,
  onUpdateScene,
  onToggleCaption,
  onClose,
}) => {
  const durationFrames = Math.max(15, Math.round(scene.durationSec * fps));
  const defaultActiveFrame = Math.max(
    0,
    Math.min(durationFrames - 1, Math.round(durationFrames * 0.25)),
  );
  const [localFrame, setLocalFrame] = useState<number>(() =>
    Math.max(defaultActiveFrame, Math.min(durationFrames - 1, initialLocalFrame)),
  );
  const [zoomMode, setZoomMode] = useState<'fit' | 0.75 | 1 | 1.25>('fit');
  const [selectedTarget, setSelectedTarget] = useState<DocumentaryPreviewTarget | null>(
    initialTarget || { kind: 'main', sceneId: scene.id },
  );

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

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    setLocalFrame((prev) => Math.max(0, Math.min(durationFrames - 1, prev)));
  }, [durationFrames]);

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
      setSelectedTarget(t);
      onSelectTarget(t);
      ensureFrameVisibleForTarget(t, sceneRef.current);
    },
    [ensureFrameVisibleForTarget, onSelectTarget],
  );

  // Compute approximate stage bounding box (0..100%) for draggable/resizable overlay frame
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

      let region = primaryRect;
      if (scene.templateId === 'custom-composition') {
        const comp = scene.customCompositionData || {};
        const heading = comp.heading || scene.title;
        const primitivesHasOwnHeading = primitives.some(
          (item) =>
            item.shape === 'text' &&
            ((item.coordSystem === 'stage' ? item.y <= primaryRect.y + 120 : item.y <= 18) ||
              (heading && (item.text || '').toLowerCase().includes(heading.toLowerCase()))),
        );
        const showDefaultHeader = !isDense && Boolean(heading) && !primitivesHasOwnHeading;
        const headerReserveH = showDefaultHeader ? (comp.subheading ? 104 : 68) : 0;
        if (headerReserveH > 0) {
          region = {
            x: primaryRect.x,
            y: primaryRect.y + headerReserveH,
            w: primaryRect.w,
            h: Math.max(160, primaryRect.h - headerReserveH),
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
        const fontSize = p.fontSize ?? 28;
        pw = p.w ? sw(p.w) : region.w * 0.42;
        ph = Math.max(48, fontSize * 2.1);
        if (p.align === 'center') px -= pw / 2;
        else if (p.align === 'right') px -= pw;
        py -= fontSize;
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
      const cx = (primaryRect.x + (cal.x / 100) * primaryRect.w) / stageDims.width;
      const cy = (primaryRect.y + (cal.y / 100) * primaryRect.h) / stageDims.height;
      const bw = Math.max(6, (cw * primaryRect.w) / stageDims.width);
      const bh = Math.max(6, (ch * primaryRect.h) / stageDims.height);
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
      const cx = (primaryRect.x + (node.x / 100) * primaryRect.w) / stageDims.width;
      const cy = (primaryRect.y + (node.y / 100) * primaryRect.h) / stageDims.height;
      return {
        xPct: Math.max(0, cx * 100 - 9),
        yPct: Math.max(0, cy * 100 - 6),
        wPct: 18,
        hPct: 12,
      };
    }

    return null;
  }, [aspectRatio, callouts, overlays, primitives, scene, schematicNodes, selectedTarget, stageDims]);

  // Seed free x/y/w/h on auto-slotted overlay right before first pointer drag/resize so it never jumps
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

  // Pointer Move & Up listeners for smooth canvas drag & resize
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
    if (!selectedTarget) return;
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

  const isCanDragOrResize =
    selectedTarget &&
    (selectedTarget.kind === 'primitive' ||
      selectedTarget.kind === 'overlay' ||
      selectedTarget.kind === 'callout' ||
      selectedTarget.kind === 'schematic-node');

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
          <span className="text-xs font-semibold text-white truncate max-w-[260px]">
            Cảnh {scene.index + 1}: {scene.title}
          </span>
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
            <DocumentarySceneSvg
              scene={scene}
              localFrame={localFrame}
              durationFrames={durationFrames}
              fps={fps}
              aspectRatio={aspectRatio}
              language={language}
              resolvedImageUrl={resolvedImageUrl}
              showNarrationCaption={showNarrationCaption}
              selectedTarget={selectedTarget}
              onSelectTarget={(t) => handleSelect(t)}
            />

            {/* Interactive Move + Resize Selection Overlay Box */}
            {activeStageBox && isCanDragOrResize && (
              <div
                data-testid="doc-fs-selection-box"
                onPointerDown={(e) => startDrag('move', e)}
                title="Kéo để di chuyển component"
                style={{
                  position: 'absolute',
                  left: `${activeStageBox.xPct}%`,
                  top: `${activeStageBox.yPct}%`,
                  width: `${activeStageBox.wPct}%`,
                  height: `${activeStageBox.hPct}%`,
                  zIndex: 20,
                }}
                className="border-2 border-sky-400 bg-sky-400/10 cursor-move rounded-md group"
              >
                <div className="absolute -top-6 left-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-500 text-slate-950 text-[10px] font-bold shadow pointer-events-none whitespace-nowrap">
                  <Move className="w-2.5 h-2.5" />
                  <span>Kéo để di chuyển</span>
                </div>

                {/* Bottom-Right Corner Resize Handle */}
                {selectedTarget?.kind !== 'schematic-node' && (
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

          {/* Frame Scrubber Strip */}
          <div className="mt-3 w-full max-w-[780px] flex items-center gap-3 px-3 py-2 bg-slate-900 border border-slate-800 rounded-lg text-xs">
            <span className="text-[11px] font-medium text-slate-400 whitespace-nowrap">
              Khung hình trong cảnh:
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(1, durationFrames - 1)}
              value={localFrame}
              onChange={(e) => setLocalFrame(Number(e.target.value))}
              className="flex-1 accent-amber-500"
            />
            <span className="font-mono text-[11px] text-slate-200 tabular-nums whitespace-nowrap">
              {(localFrame / Math.max(1, fps)).toFixed(2)}s / {scene.durationSec.toFixed(1)}s
            </span>
          </div>
        </div>

        {/* Right Layer & Property Inspector */}
        <aside className="w-full lg:w-[360px] shrink-0 bg-slate-900 border-t lg:border-t-0 lg:border-l border-slate-800 p-4 overflow-y-auto space-y-4 text-xs">
          {/* Scale Quick Actions */}
          {isCanDragOrResize && (
            <div className="bg-slate-800/70 border border-slate-700 rounded-lg p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-100">Di chuyển &amp; Phóng to / Thu nhỏ</span>
                {selectedTarget?.kind !== 'schematic-node' && (
                  <div className="flex items-center gap-1">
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
                Nắm khung xanh trên màn hình để kéo vị trí, hoặc nắm ô vuông vàng ở góc dưới-phải để kéo đổi kích thước.
              </p>
            </div>
          )}

          {/* Selected Target Inspector */}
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
                  <label className="block text-[10.5px] text-slate-400 mb-0.5">Chữ chính</label>
                  <input
                    type="text"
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
                    <span>X (%)</span>
                    <input
                      type="number"
                      value={prim.x}
                      onChange={(e) => updatePrim({ x: Number(e.target.value) || 0 })}
                      className="mt-0.5 w-full px-2 py-1 font-mono bg-slate-950 border border-slate-700 rounded text-white"
                    />
                  </label>
                  <label className="block text-[10.5px] text-slate-400">
                    <span>Y (%)</span>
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
                    <span>Màu nền / Viền</span>
                    <input
                      type="text"
                      value={prim.fill || ''}
                      onChange={(e) => updatePrim({ fill: e.target.value })}
                      className="mt-0.5 w-full px-2 py-1 font-mono bg-slate-950 border border-slate-700 rounded text-white"
                    />
                  </label>
                </div>
              </div>
            );
          })()}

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
              </div>
            );
          })()}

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
              </div>
            );
          })()}

          {selectedTarget?.kind === 'caption' && (
            <div className="bg-slate-800/70 border border-slate-700 rounded-lg p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-200">Phụ đề lời bình</span>
                <button
                  type="button"
                  onClick={() => onToggleCaption(!showNarrationCaption)}
                  className="px-2 py-1 text-[11px] bg-slate-700 hover:bg-slate-600 rounded"
                >
                  {showNarrationCaption ? 'Ẩn phụ đề' : 'Hiện phụ đề'}
                </button>
              </div>
              <textarea
                rows={3}
                value={scene.narration}
                onChange={(e) => onUpdateScene(scene.id, { narration: e.target.value })}
                className="w-full px-2.5 py-1.5 text-xs bg-slate-950 border border-slate-700 rounded text-white"
              />
            </div>
          )}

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
              <span className="truncate">Nền cảnh: {scene.title}</span>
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
