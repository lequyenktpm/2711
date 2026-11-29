import React from 'react';
import { Maximize2, RotateCcw, Trash2, X, ZoomIn, ZoomOut } from 'lucide-react';
import {
  DocumentaryCaptionTransform,
  DocumentaryComponentOverlay,
  DocumentaryCustomPrimitive,
  DocumentaryFocusCallout,
  DocumentaryOverlayPlacement,
  DocumentaryScene,
  getSceneOverlays,
} from '../../engine/documentarySchema';
import { resizeOrScaleTarget } from '../../engine/documentaryEditorMath';
import {
  DocumentaryPreviewTarget,
  getSceneFocusCallouts,
} from './DocumentarySvgTemplates';

interface DocumentaryInlinePreviewEditorProps {
  scene: DocumentaryScene;
  target: DocumentaryPreviewTarget;
  onUpdateScene: (sceneId: string, patch: Partial<DocumentaryScene>) => void;
  onApplyCaptionTransformAll?: (tf?: DocumentaryCaptionTransform) => void;
  onClearSceneMedia: (sceneId: string) => void;
  onToggleCaption: (visible: boolean) => void;
  onSelectTarget: (next: DocumentaryPreviewTarget | null) => void;
  onOpenFullscreen?: () => void;
}

const OVERLAY_PLACEMENTS: Array<{ id: DocumentaryOverlayPlacement; label: string }> = [
  { id: 'auto', label: 'Tự động' },
  { id: 'right', label: 'Bên phải' },
  { id: 'left', label: 'Bên trái' },
  { id: 'top', label: 'Phía trên' },
  { id: 'bottom', label: 'Phía dưới' },
  { id: 'bottom-right', label: 'Dưới phải' },
  { id: 'bottom-left', label: 'Dưới trái' },
  { id: 'top-right', label: 'Trên phải' },
  { id: 'top-left', label: 'Trên trái' },
];

export const DocumentaryInlinePreviewEditor: React.FC<DocumentaryInlinePreviewEditorProps> = ({
  scene,
  target,
  onUpdateScene,
  onApplyCaptionTransformAll,
  onClearSceneMedia,
  onToggleCaption,
  onSelectTarget,
  onOpenFullscreen,
}) => {
  const overlays = getSceneOverlays(scene);
  const primitives = Array.isArray(scene.customPrimitives) ? scene.customPrimitives : [];
  const callouts = getSceneFocusCallouts(scene);

  const scaleCurrentTarget = (delta: number) => {
    const patch = resizeOrScaleTarget(scene, target, delta);
    if (patch) onUpdateScene(scene.id, patch);
  };

  const FullscreenBtn = onOpenFullscreen ? (
    <button
      type="button"
      data-testid="doc-inline-open-fullscreen-btn"
      onClick={onOpenFullscreen}
      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-md whitespace-nowrap"
    >
      <Maximize2 className="w-3 h-3" />
      <span>Sửa toàn màn hình</span>
    </button>
  ) : null;

  const commitOverlaysList = (nextList: DocumentaryComponentOverlay[]) => {
    onUpdateScene(scene.id, {
      componentOverlay: undefined,
      componentOverlays: nextList,
    });
  };

  const commitCalloutsList = (nextList: DocumentaryFocusCallout[]) => {
    onUpdateScene(scene.id, {
      focusCallouts: nextList,
      archivalPhotoData: scene.archivalPhotoData
        ? { ...scene.archivalPhotoData, focusCallouts: nextList }
        : undefined,
      documentZoomData: scene.documentZoomData
        ? { ...scene.documentZoomData, focusCallouts: nextList }
        : undefined,
      customCompositionData: scene.customCompositionData
        ? { ...scene.customCompositionData, focusCallouts: nextList }
        : undefined,
    });
  };

  // 1. Overlay Component Editor
  if (target.kind === 'overlay') {
    const ov = overlays[target.index];
    if (!ov) return null;
    const updateOv = (patch: Partial<DocumentaryComponentOverlay>) => {
      const next = overlays.map((item, i) => (i === target.index ? { ...item, ...patch } : item));
      commitOverlaysList(next);
    };
    return (
      <div
        data-testid="doc-inline-preview-editor"
        className="w-full rounded-xl border border-sky-300 bg-sky-50/80 p-3 space-y-2.5 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-sky-600 text-white uppercase shrink-0">
              Overlay #{target.index + 1}
            </span>
            <span className="font-semibold text-slate-900 truncate">
              Cảnh {scene.index + 1} · {ov.variant}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {FullscreenBtn}
            <button
              type="button"
              onClick={() => scaleCurrentTarget(-0.12)}
              title="Thu nhỏ component"
              className="p-1 text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-100"
            >
              <ZoomOut className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => scaleCurrentTarget(0.12)}
              title="Phóng to component"
              className="p-1 text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-100"
            >
              <ZoomIn className="w-3 h-3" />
            </button>
            <button
              type="button"
              data-testid="doc-inline-delete-btn"
              onClick={() => {
                commitOverlaysList(overlays.filter((_, i) => i !== target.index));
                onSelectTarget(null);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-rose-700 bg-white border border-rose-200 rounded-md hover:bg-rose-50"
            >
              <Trash2 className="w-3 h-3" />
              <span>Xóa component</span>
            </button>
            <button
              type="button"
              aria-label="Đóng chỉnh sửa"
              onClick={() => onSelectTarget(null)}
              className="p-1 text-slate-400 hover:text-slate-700 rounded hover:bg-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div>
            <label className="block text-[10.5px] text-slate-600 mb-0.5">Tiêu đề component</label>
            <input
              type="text"
              data-testid="doc-inline-title-input"
              value={ov.title}
              onChange={(e) => updateOv({ title: e.target.value })}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg font-semibold"
            />
          </div>
          <div>
            <label className="block text-[10.5px] text-slate-600 mb-0.5">Nhãn / Badge</label>
            <input
              type="text"
              value={ov.badge || ''}
              onChange={(e) => updateOv({ badge: e.target.value })}
              placeholder="BOOTSTRAP 5 / KEY FACT"
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-[10.5px] text-slate-600 mb-0.5">Nội dung phụ</label>
            <input
              type="text"
              data-testid="doc-inline-subtitle-input"
              value={ov.subtitle || ''}
              onChange={(e) => updateOv({ subtitle: e.target.value })}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-[10.5px] text-slate-600 mb-0.5">Các mục (mỗi dòng 1 mục)</label>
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
              className="w-full px-2 py-1 text-xs bg-white border border-slate-200 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-[10.5px] text-slate-600 mb-0.5">Màu nhấn &amp; Vị trí đặt</label>
            <div className="flex items-center gap-1.5">
              <input
                type="color"
                aria-label="Chọn màu nhấn Overlay"
                value={/^#[0-9a-f]{6}$/i.test(ov.accentColor || '') ? ov.accentColor : '#38BDF8'}
                onChange={(e) => updateOv({ accentColor: e.target.value })}
                className="w-7 h-7 rounded-full border border-slate-300 cursor-pointer shrink-0 p-0 bg-white"
              />
              <select
                value={ov.placement || 'auto'}
                onChange={(e) =>
                  updateOv({ placement: e.target.value as DocumentaryOverlayPlacement })
                }
                className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
              >
                {OVERLAY_PLACEMENTS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 2. Custom Primitive Editor
  if (target.kind === 'primitive') {
    const prim = primitives[target.index];
    if (!prim) return null;
    const updatePrim = (patch: Partial<DocumentaryCustomPrimitive>) => {
      onUpdateScene(scene.id, {
        customPrimitives: primitives.map((item, i) =>
          i === target.index ? { ...item, ...patch } : item,
        ),
      });
    };
    return (
      <div
        data-testid="doc-inline-preview-editor"
        className="w-full rounded-xl border border-indigo-300 bg-indigo-50/80 p-3 space-y-2.5 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-indigo-600 text-white uppercase">
              Primitive · {prim.shape}
            </span>
            <span className="font-semibold text-slate-900">
              Cảnh {scene.index + 1} · Phần tử #{target.index + 1}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {FullscreenBtn}
            <button
              type="button"
              onClick={() => scaleCurrentTarget(-0.12)}
              title="Thu nhỏ"
              className="p-1 text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-100"
            >
              <ZoomOut className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => scaleCurrentTarget(0.12)}
              title="Phóng to"
              className="p-1 text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-100"
            >
              <ZoomIn className="w-3 h-3" />
            </button>
            <button
              type="button"
              data-testid="doc-inline-delete-btn"
              onClick={() => {
                onUpdateScene(scene.id, {
                  customPrimitives: primitives.filter((_, i) => i !== target.index),
                });
                onSelectTarget(null);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-rose-700 bg-white border border-rose-200 rounded-md hover:bg-rose-50"
            >
              <Trash2 className="w-3 h-3" />
              <span>Xóa component</span>
            </button>
            <button
              type="button"
              aria-label="Đóng chỉnh sửa"
              onClick={() => onSelectTarget(null)}
              className="p-1 text-slate-400 hover:text-slate-700 rounded hover:bg-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div>
            <label className="block text-[10.5px] text-slate-600 mb-0.5">Chữ chính</label>
            <input
              type="text"
              data-testid="doc-inline-title-input"
              value={prim.text || ''}
              onChange={(e) => updatePrim({ text: e.target.value })}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg font-semibold"
            />
          </div>
          <div>
            <label className="block text-[10.5px] text-slate-600 mb-0.5">Chữ phụ</label>
            <input
              type="text"
              data-testid="doc-inline-subtitle-input"
              value={prim.subText || ''}
              onChange={(e) => updatePrim({ subText: e.target.value })}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-[10.5px] text-slate-600">
              <span>X</span>
              <input
                type="number"
                value={prim.x}
                onChange={(e) => updatePrim({ x: Number(e.target.value) || 0 })}
                className="mt-0.5 w-full px-2 py-1 text-xs font-mono bg-white border border-slate-200 rounded"
              />
            </label>
            <label className="block text-[10.5px] text-slate-600">
              <span>Y</span>
              <input
                type="number"
                value={prim.y}
                onChange={(e) => updatePrim({ y: Number(e.target.value) || 0 })}
                className="mt-0.5 w-full px-2 py-1 text-xs font-mono bg-white border border-slate-200 rounded"
              />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-[10.5px] text-slate-600">
              <span>Rộng (W)</span>
              <input
                type="number"
                value={prim.w ?? 24}
                onChange={(e) => updatePrim({ w: Math.max(4, Number(e.target.value) || 10) })}
                className="mt-0.5 w-full px-2 py-1 text-xs font-mono bg-white border border-slate-200 rounded"
              />
            </label>
            <label className="block text-[10.5px] text-slate-600">
              <span>Cao (H)</span>
              <input
                type="number"
                value={prim.h ?? 12}
                onChange={(e) => updatePrim({ h: Math.max(4, Number(e.target.value) || 10) })}
                className="mt-0.5 w-full px-2 py-1 text-xs font-mono bg-white border border-slate-200 rounded"
              />
            </label>
          </div>
          <div className="sm:col-span-2 flex flex-wrap items-center gap-3 pt-1">
            <label className="inline-flex items-center gap-1.5 text-[10.5px] text-slate-700">
              <span>Màu nền/chữ:</span>
              <input
                type="color"
                value={/^#[0-9a-f]{6}$/i.test(prim.fill || '') ? prim.fill : '#0F172A'}
                onChange={(e) => updatePrim({ fill: e.target.value })}
                className="w-6 h-6 rounded-full border border-slate-300 cursor-pointer p-0 bg-white"
              />
            </label>
            <label className="inline-flex items-center gap-1.5 text-[10.5px] text-slate-700">
              <span>Màu chữ:</span>
              <input
                type="color"
                value={/^#[0-9a-f]{6}$/i.test(prim.textColor || '') ? prim.textColor : '#F8FAFC'}
                onChange={(e) => updatePrim({ textColor: e.target.value })}
                className="w-6 h-6 rounded-full border border-slate-300 cursor-pointer p-0 bg-white"
              />
            </label>
            <label className="inline-flex items-center gap-1.5 text-[10.5px] text-slate-700">
              <span>Màu viền:</span>
              <input
                type="color"
                value={/^#[0-9a-f]{6}$/i.test(prim.stroke || '') ? prim.stroke : '#38BDF8'}
                onChange={(e) => updatePrim({ stroke: e.target.value })}
                className="w-6 h-6 rounded-full border border-slate-300 cursor-pointer p-0 bg-white"
              />
            </label>
          </div>
        </div>
      </div>
    );
  }

  // 3. Focus Callout Editor
  if (target.kind === 'callout') {
    const callout = callouts[target.index];
    if (!callout) return null;
    const updateCallout = (patch: Partial<DocumentaryFocusCallout>) => {
      commitCalloutsList(
        callouts.map((c, i) => (i === target.index ? { ...c, ...patch } : c)),
      );
    };
    return (
      <div
        data-testid="doc-inline-preview-editor"
        className="w-full rounded-xl border border-amber-300 bg-amber-50/80 p-3 space-y-2.5 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-amber-600 text-white uppercase">
              Focus Callout #{target.index + 1}
            </span>
            <span className="font-semibold text-slate-900">
              Cảnh {scene.index + 1} · {callout.shape || 'circle'}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {FullscreenBtn}
            <button
              type="button"
              data-testid="doc-inline-delete-btn"
              onClick={() => {
                commitCalloutsList(callouts.filter((_, i) => i !== target.index));
                onSelectTarget(null);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-rose-700 bg-white border border-rose-200 rounded-md hover:bg-rose-50"
            >
              <Trash2 className="w-3 h-3" />
              <span>Xóa đánh dấu</span>
            </button>
            <button
              type="button"
              aria-label="Đóng chỉnh sửa"
              onClick={() => onSelectTarget(null)}
              className="p-1 text-slate-400 hover:text-slate-700 rounded hover:bg-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
          <div className="sm:col-span-2">
            <label className="block text-[10.5px] text-slate-600 mb-0.5">Nhãn chú thích</label>
            <input
              type="text"
              data-testid="doc-inline-title-input"
              value={callout.label || ''}
              onChange={(e) => updateCallout({ label: e.target.value })}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg font-semibold"
            />
          </div>
          <div>
            <label className="block text-[10.5px] text-slate-600 mb-0.5">Hình dạng</label>
            <select
              value={callout.shape || 'circle'}
              onChange={(e) =>
                updateCallout({ shape: e.target.value as 'circle' | 'rect' | 'arrow' })
              }
              className="w-full px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
            >
              <option value="circle">Khoanh tròn</option>
              <option value="rect">Khung chữ nhật</option>
              <option value="arrow">Mũi tên chỉ</option>
            </select>
          </div>
          <div>
            <label className="block text-[10.5px] text-slate-600 mb-0.5">Tọa độ X / Y (%)</label>
            <div className="flex gap-1">
              <input
                type="number"
                value={callout.x}
                onChange={(e) =>
                  updateCallout({ x: Math.max(2, Math.min(98, Number(e.target.value) || 50)) })
                }
                className="w-1/2 px-1.5 py-1 text-xs font-mono bg-white border border-slate-200 rounded"
              />
              <input
                type="number"
                value={callout.y}
                onChange={(e) =>
                  updateCallout({ y: Math.max(2, Math.min(98, Number(e.target.value) || 50)) })
                }
                className="w-1/2 px-1.5 py-1 text-xs font-mono bg-white border border-slate-200 rounded"
              />
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 4. Schematic Node Editor
  if (target.kind === 'schematic-node' && scene.schematicDiagramData) {
    const nodes = scene.schematicDiagramData.nodes;
    const node = nodes[target.index];
    if (!node) return null;
    const updateNode = (patch: Partial<(typeof nodes)[number]>) => {
      onUpdateScene(scene.id, {
        schematicDiagramData: {
          ...scene.schematicDiagramData!,
          nodes: nodes.map((n, i) => (i === target.index ? { ...n, ...patch } : n)),
        },
      });
    };
    return (
      <div
        data-testid="doc-inline-preview-editor"
        className="w-full rounded-xl border border-sky-300 bg-sky-50/80 p-3 space-y-2.5 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-sky-700 text-white uppercase">
              Nút sơ đồ #{target.index + 1}
            </span>
            <span className="font-semibold text-slate-900">Cảnh {scene.index + 1}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="doc-inline-delete-btn"
              disabled={nodes.length <= 2}
              title={nodes.length <= 2 ? 'Sơ đồ cần giữ tối thiểu 2 nút' : 'Xóa nút này khỏi sơ đồ'}
              onClick={() => {
                const removedId = node.id;
                onUpdateScene(scene.id, {
                  schematicDiagramData: {
                    ...scene.schematicDiagramData!,
                    nodes: nodes.filter((_, i) => i !== target.index),
                    edges: scene.schematicDiagramData!.edges.filter(
                      (ed) => ed.from !== removedId && ed.to !== removedId,
                    ),
                  },
                });
                onSelectTarget(null);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-rose-700 bg-white border border-rose-200 rounded-md hover:bg-rose-50 disabled:opacity-40"
            >
              <Trash2 className="w-3 h-3" />
              <span>Xóa nút</span>
            </button>
            <button
              type="button"
              aria-label="Đóng chỉnh sửa"
              onClick={() => onSelectTarget(null)}
              className="p-1 text-slate-400 hover:text-slate-700 rounded hover:bg-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <div>
            <label className="block text-[10.5px] text-slate-600 mb-0.5">Tên nút</label>
            <input
              type="text"
              data-testid="doc-inline-title-input"
              value={node.label}
              onChange={(e) => updateNode({ label: e.target.value })}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg font-semibold"
            />
          </div>
          <div>
            <label className="block text-[10.5px] text-slate-600 mb-0.5">Chú thích nút</label>
            <input
              type="text"
              data-testid="doc-inline-subtitle-input"
              value={node.subLabel || ''}
              onChange={(e) => updateNode({ subLabel: e.target.value })}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-[10.5px] text-slate-600 mb-0.5">Loại nút</label>
            <select
              value={node.kind || 'secondary'}
              onChange={(e) =>
                updateNode({ kind: e.target.value as 'primary' | 'secondary' | 'hub' })
              }
              className="w-full px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
            >
              <option value="hub">Trung tâm (Hub)</option>
              <option value="primary">Chính (Primary)</option>
              <option value="secondary">Phụ (Secondary)</option>
            </select>
          </div>
        </div>
      </div>
    );
  }

  // 5. Timeline / Flowchart / Comparison Item Editor
  if (target.kind === 'timeline-item' && scene.timelineComparisonData) {
    const items = scene.timelineComparisonData.items;
    const item = items[target.index];
    if (!item) return null;
    const updateItem = (patch: Partial<(typeof items)[number]>) => {
      onUpdateScene(scene.id, {
        timelineComparisonData: {
          ...scene.timelineComparisonData!,
          items: items.map((it, i) => (i === target.index ? { ...it, ...patch } : it)),
        },
      });
    };
    return (
      <div
        data-testid="doc-inline-preview-editor"
        className="w-full rounded-xl border border-amber-300 bg-amber-50/80 p-3 space-y-2.5 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-amber-700 text-white uppercase">
              Mục #{target.index + 1}
            </span>
            <span className="font-semibold text-slate-900">
              Cảnh {scene.index + 1} · {scene.timelineComparisonData.mode}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="doc-inline-delete-btn"
              disabled={items.length <= 2}
              title={items.length <= 2 ? 'Biểu đồ cần giữ tối thiểu 2 mục' : 'Xóa mục này'}
              onClick={() => {
                onUpdateScene(scene.id, {
                  timelineComparisonData: {
                    ...scene.timelineComparisonData!,
                    items: items.filter((_, i) => i !== target.index),
                  },
                });
                onSelectTarget(null);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-rose-700 bg-white border border-rose-200 rounded-md hover:bg-rose-50 disabled:opacity-40"
            >
              <Trash2 className="w-3 h-3" />
              <span>Xóa mục</span>
            </button>
            <button
              type="button"
              aria-label="Đóng chỉnh sửa"
              onClick={() => onSelectTarget(null)}
              className="p-1 text-slate-400 hover:text-slate-700 rounded hover:bg-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <div>
            <label className="block text-[10.5px] text-slate-600 mb-0.5">Mốc / Nhãn</label>
            <input
              type="text"
              data-testid="doc-inline-title-input"
              value={item.label}
              onChange={(e) => updateItem({ label: e.target.value })}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg font-semibold"
            />
          </div>
          <div>
            <label className="block text-[10.5px] text-slate-600 mb-0.5">Nội dung chính</label>
            <input
              type="text"
              data-testid="doc-inline-subtitle-input"
              value={item.detail}
              onChange={(e) => updateItem({ detail: e.target.value })}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-[10.5px] text-slate-600 mb-0.5">Chi tiết bổ sung</label>
            <input
              type="text"
              value={item.subDetail || ''}
              onChange={(e) => updateItem({ subDetail: e.target.value })}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
            />
          </div>
        </div>
      </div>
    );
  }

  // 6. Narration Caption Bar Editor
  if (target.kind === 'caption') {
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
      <div
        data-testid="doc-inline-preview-editor"
        className="w-full rounded-xl border border-slate-300 bg-slate-50 p-3 space-y-2.5 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-slate-800 text-white uppercase">
              Phụ đề lời bình
            </span>
            <span className="font-semibold text-slate-900">Cảnh {scene.index + 1}</span>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {FullscreenBtn}
            {onApplyCaptionTransformAll && (
              <button
                type="button"
                data-testid="doc-inline-caption-apply-all-btn"
                onClick={() => onApplyCaptionTransformAll(scene.captionTransform)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-sky-800 bg-sky-50 border border-sky-200 rounded-md hover:bg-sky-100"
              >
                <span>Áp dụng tất cả cảnh</span>
              </button>
            )}
            {scene.captionTransform && (
              <button
                type="button"
                onClick={() => onUpdateScene(scene.id, { captionTransform: undefined })}
                title="Đặt lại vị trí phụ đề mặc định"
                className="p-1 text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-100"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            )}
            <button
              type="button"
              data-testid="doc-inline-delete-btn"
              onClick={() => {
                onToggleCaption(false);
                onSelectTarget(null);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-rose-700 bg-white border border-rose-200 rounded-md hover:bg-rose-50"
            >
              <Trash2 className="w-3 h-3" />
              <span>Ẩn phụ đề</span>
            </button>
            <button
              type="button"
              aria-label="Đóng chỉnh sửa"
              onClick={() => onSelectTarget(null)}
              className="p-1 text-slate-400 hover:text-slate-700 rounded hover:bg-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
        <textarea
          rows={2}
          data-testid="doc-inline-title-input"
          value={scene.narration}
          onChange={(e) => onUpdateScene(scene.id, { narration: e.target.value })}
          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
        />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 border-t border-slate-200">
          <label className="block text-[10.5px] text-slate-600">
            <span>Vị trí ngang X ({Math.round(capTf.offsetX)}%)</span>
            <input
              type="range"
              min={-45}
              max={45}
              step={1}
              data-testid="doc-inline-caption-x-slider"
              value={capTf.offsetX}
              onChange={(e) => updateCapTf({ offsetX: Number(e.target.value) })}
              className="mt-1 w-full accent-indigo-600"
            />
          </label>
          <label className="block text-[10.5px] text-slate-600">
            <span>Độ cao Y ({Math.round(capTf.offsetY)}%)</span>
            <input
              type="range"
              min={-75}
              max={15}
              step={1}
              data-testid="doc-inline-caption-y-slider"
              value={capTf.offsetY}
              onChange={(e) => updateCapTf({ offsetY: Number(e.target.value) })}
              className="mt-1 w-full accent-indigo-600"
            />
          </label>
          <label className="block text-[10.5px] text-slate-600">
            <span>Cỡ khung ({(capTf.scale ?? 1).toFixed(2)}×)</span>
            <input
              type="range"
              min={0.65}
              max={1.6}
              step={0.05}
              data-testid="doc-inline-caption-scale-slider"
              value={capTf.scale ?? 1}
              onChange={(e) => updateCapTf({ scale: Number(e.target.value) })}
              className="mt-1 w-full accent-indigo-600"
            />
          </label>
        </div>
      </div>
    );
  }

  // 7. Main Scene Content Editor (plus quick delete chips for overlays/callouts/media)
  const hasImageOrVideo = Boolean(
    scene.videoUrl ||
      scene.imageUrl ||
      scene.archivalPhotoData?.imageUrl ||
      scene.documentZoomData?.imageUrl ||
      scene.customCompositionData?.imageUrl,
  );

  return (
    <div
      data-testid="doc-inline-preview-editor"
      className="w-full rounded-xl border border-slate-300 bg-slate-50/90 p-3 space-y-2.5 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-slate-900 text-white uppercase shrink-0">
            Cảnh {scene.index + 1} · {scene.templateId}
          </span>
          <span className="font-semibold text-slate-900 truncate">{scene.title}</span>
        </div>
        <div className="flex items-center gap-1.5">
          {FullscreenBtn}
          <button
            type="button"
            onClick={() => scaleCurrentTarget(-0.1)}
            title="Thu nhỏ khung gốc"
            className="p-1 text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-100"
          >
            <ZoomOut className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => scaleCurrentTarget(0.1)}
            title="Phóng to khung gốc"
            className="p-1 text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-100"
          >
            <ZoomIn className="w-3 h-3" />
          </button>
          {scene.mainFrameTransform && (
            <button
              type="button"
              onClick={() => onUpdateScene(scene.id, { mainFrameTransform: undefined })}
              title="Đặt lại vị trí & tỉ lệ gốc"
              className="p-1 text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-100"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          )}
          {hasImageOrVideo && (
            <button
              type="button"
              data-testid="doc-inline-delete-btn"
              onClick={() => onClearSceneMedia(scene.id)}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-rose-700 bg-white border border-rose-200 rounded-md hover:bg-rose-50"
            >
              <Trash2 className="w-3 h-3" />
              <span>Gỡ ảnh/video</span>
            </button>
          )}
          <button
            type="button"
            aria-label="Đóng chỉnh sửa"
            onClick={() => onSelectTarget(null)}
            className="p-1 text-slate-400 hover:text-slate-700 rounded hover:bg-white"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div>
          <label className="block text-[10.5px] text-slate-600 mb-0.5">Tiêu đề hiển thị</label>
          <input
            type="text"
            data-testid="doc-inline-title-input"
            value={scene.title}
            onChange={(e) => {
              const val = e.target.value;
              onUpdateScene(scene.id, {
                title: val,
                ...(scene.chapterData ? { chapterData: { ...scene.chapterData, title: val } } : {}),
                ...(scene.archivalPhotoData
                  ? { archivalPhotoData: { ...scene.archivalPhotoData, title: val } }
                  : {}),
                ...(scene.documentZoomData
                  ? { documentZoomData: { ...scene.documentZoomData, documentTitle: val } }
                  : {}),
                ...(scene.timelineComparisonData
                  ? { timelineComparisonData: { ...scene.timelineComparisonData, heading: val } }
                  : {}),
                ...(scene.schematicDiagramData
                  ? { schematicDiagramData: { ...scene.schematicDiagramData, heading: val } }
                  : {}),
                ...(scene.customCompositionData
                  ? { customCompositionData: { ...scene.customCompositionData, heading: val } }
                  : {}),
              });
            }}
            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg font-semibold"
          />
        </div>
        {scene.templateId === 'archival-photo' && scene.archivalPhotoData && (
          <div>
            <label className="block text-[10.5px] text-slate-600 mb-0.5">Chú thích ảnh</label>
            <input
              type="text"
              data-testid="doc-inline-subtitle-input"
              value={scene.archivalPhotoData.caption}
              onChange={(e) =>
                onUpdateScene(scene.id, {
                  archivalPhotoData: {
                    ...scene.archivalPhotoData!,
                    caption: e.target.value,
                  },
                })
              }
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
            />
          </div>
        )}
        {scene.templateId === 'chapter-card' && scene.chapterData && (
          <div>
            <label className="block text-[10.5px] text-slate-600 mb-0.5">Phụ đề chương</label>
            <input
              type="text"
              data-testid="doc-inline-subtitle-input"
              value={scene.chapterData.subtitle}
              onChange={(e) =>
                onUpdateScene(scene.id, {
                  chapterData: {
                    ...scene.chapterData!,
                    subtitle: e.target.value,
                  },
                })
              }
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
            />
          </div>
        )}
        {scene.templateId === 'quote-card' && scene.quoteCardData && (
          <div>
            <label className="block text-[10.5px] text-slate-600 mb-0.5">Trích dẫn</label>
            <input
              type="text"
              data-testid="doc-inline-subtitle-input"
              value={scene.quoteCardData.quote}
              onChange={(e) =>
                onUpdateScene(scene.id, {
                  quoteCardData: {
                    ...scene.quoteCardData!,
                    quote: e.target.value,
                  },
                })
              }
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
            />
          </div>
        )}
      </div>

      {(overlays.length > 0 || primitives.length > 0 || callouts.length > 0) && (
        <div className="pt-1.5 border-t border-slate-200 flex flex-wrap items-center gap-1.5">
          <span className="text-[10.5px] font-semibold text-slate-600">Thành phần trong cảnh:</span>
          {overlays.map((ov, i) => (
            <span
              key={`chip-ov-${i}`}
              className="inline-flex items-center gap-1 px-2 py-0.5 text-[10.5px] bg-white border border-sky-200 text-sky-900 rounded"
            >
              <button
                type="button"
                onClick={() => onSelectTarget({ kind: 'overlay', sceneId: scene.id, index: i })}
                className="font-medium hover:underline truncate max-w-[140px]"
              >
                {ov.title}
              </button>
              <button
                type="button"
                aria-label={`Xóa ${ov.title}`}
                onClick={() => commitOverlaysList(overlays.filter((_, idx) => idx !== i))}
                className="text-rose-600 hover:text-rose-800"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
          {callouts.map((c, i) => (
            <span
              key={`chip-call-${i}`}
              className="inline-flex items-center gap-1 px-2 py-0.5 text-[10.5px] bg-white border border-amber-200 text-amber-900 rounded"
            >
              <button
                type="button"
                onClick={() => onSelectTarget({ kind: 'callout', sceneId: scene.id, index: i })}
                className="font-medium hover:underline truncate max-w-[140px]"
              >
                Callout: {c.label || `#${i + 1}`}
              </button>
              <button
                type="button"
                aria-label={`Xóa callout ${i + 1}`}
                onClick={() => commitCalloutsList(callouts.filter((_, idx) => idx !== i))}
                className="text-rose-600 hover:text-rose-800"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
          {primitives.map((p, i) => (
            <span
              key={`chip-prim-${i}`}
              className="inline-flex items-center gap-1 px-2 py-0.5 text-[10.5px] bg-white border border-indigo-200 text-indigo-900 rounded"
            >
              <button
                type="button"
                onClick={() => onSelectTarget({ kind: 'primitive', sceneId: scene.id, index: i })}
                className="font-medium hover:underline truncate max-w-[140px]"
              >
                {p.shape}: {p.text || `#${i + 1}`}
              </button>
              <button
                type="button"
                aria-label={`Xóa primitive ${i + 1}`}
                onClick={() =>
                  onUpdateScene(scene.id, {
                    customPrimitives: primitives.filter((_, idx) => idx !== i),
                  })
                }
                className="text-rose-600 hover:text-rose-800"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
};
