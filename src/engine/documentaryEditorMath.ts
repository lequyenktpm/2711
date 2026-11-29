import {
  DocumentaryComponentOverlay,
  DocumentaryCustomPrimitive,
  DocumentaryFocusCallout,
  DocumentaryLanguage,
  DocumentaryScene,
  getSceneOverlays,
} from './documentarySchema';
import { DocumentaryPreviewTarget } from '../components/documentary/DocumentarySvgTemplates';

export type NewPrimitivePresetKind =
  | 'card'
  | 'badge'
  | 'text'
  | 'progress'
  | 'rect'
  | 'circle'
  | 'arrow';

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const round1 = (v: number) => Number(v.toFixed(1));

export function moveTargetByDeltaPercent(
  scene: DocumentaryScene,
  target: DocumentaryPreviewTarget,
  dxPercent: number,
  dyPercent: number,
): Partial<DocumentaryScene> | null {
  if (target.kind === 'primitive') {
    const primitives = Array.isArray(scene.customPrimitives) ? scene.customPrimitives : [];
    const prim = primitives[target.index];
    if (!prim) return null;
    const isStage = prim.coordSystem === 'stage';
    const dx = isStage ? (dxPercent / 100) * 1920 : dxPercent;
    const dy = isStage ? (dyPercent / 100) * 1080 : dyPercent;
    const maxX = isStage ? 1860 : 96;
    const maxY = isStage ? 1020 : 96;

    const nextPrim: DocumentaryCustomPrimitive = {
      ...prim,
      x: round1(clamp(prim.x + dx, 0, maxX)),
      y: round1(clamp(prim.y + dy, 0, maxY)),
      ...(typeof prim.x2 === 'number' ? { x2: round1(clamp(prim.x2 + dx, 0, maxX)) } : {}),
      ...(typeof prim.y2 === 'number' ? { y2: round1(clamp(prim.y2 + dy, 0, maxY)) } : {}),
    };
    return {
      customPrimitives: primitives.map((item, i) => (i === target.index ? nextPrim : item)),
    };
  }

  if (target.kind === 'overlay') {
    const overlays = getSceneOverlays(scene);
    const ov = overlays[target.index];
    if (!ov) return null;
    const curX = typeof ov.x === 'number' ? ov.x : 64;
    const curY = typeof ov.y === 'number' ? ov.y : 12 + target.index * 20;
    const curW = typeof ov.w === 'number' ? ov.w : 32;
    const curH = typeof ov.h === 'number' ? ov.h : 26;
    const nextOv: DocumentaryComponentOverlay = {
      ...ov,
      x: round1(clamp(curX + dxPercent, 0, Math.max(0, 96 - curW * 0.4))),
      y: round1(clamp(curY + dyPercent, 0, Math.max(0, 94 - curH * 0.4))),
      w: curW,
      h: curH,
    };
    return {
      componentOverlay: undefined,
      componentOverlays: overlays.map((item, i) => (i === target.index ? nextOv : item)),
    };
  }

  if (target.kind === 'callout') {
    const callouts = getCalloutList(scene);
    const cal = callouts[target.index];
    if (!cal) return null;
    const nextCal: DocumentaryFocusCallout = {
      ...cal,
      x: round1(clamp(cal.x + dxPercent, 2, 98)),
      y: round1(clamp(cal.y + dyPercent, 2, 98)),
      ...(typeof cal.fromX === 'number' ? { fromX: round1(clamp(cal.fromX + dxPercent, 2, 98)) } : {}),
      ...(typeof cal.fromY === 'number' ? { fromY: round1(clamp(cal.fromY + dyPercent, 2, 98)) } : {}),
    };
    return buildCalloutsPatch(
      scene,
      callouts.map((item, i) => (i === target.index ? nextCal : item)),
    );
  }

  if (target.kind === 'schematic-node' && scene.schematicDiagramData) {
    const nodes = scene.schematicDiagramData.nodes;
    const node = nodes[target.index];
    if (!node) return null;
    const nextNode = {
      ...node,
      x: round1(clamp(node.x + dxPercent, 5, 95)),
      y: round1(clamp(node.y + dyPercent, 10, 90)),
    };
    return {
      schematicDiagramData: {
        ...scene.schematicDiagramData,
        nodes: nodes.map((n, i) => (i === target.index ? nextNode : n)),
      },
    };
  }

  if (target.kind === 'main') {
    const tf = scene.mainFrameTransform || {};
    return {
      mainFrameTransform: {
        ...tf,
        offsetX: round1(clamp((tf.offsetX ?? 0) + dxPercent, -60, 60)),
        offsetY: round1(clamp((tf.offsetY ?? 0) + dyPercent, -60, 60)),
        scale: tf.scale ?? 1,
      },
    };
  }

  if (target.kind === 'caption') {
    const ctf = scene.captionTransform || {};
    return {
      captionTransform: {
        ...ctf,
        offsetX: round1(clamp((ctf.offsetX ?? 0) + dxPercent, -42, 42)),
        offsetY: round1(clamp((ctf.offsetY ?? 0) + dyPercent, -82, 18)),
        scale: ctf.scale ?? 1,
      },
    };
  }

  return null;
}

export function resizeOrScaleTarget(
  scene: DocumentaryScene,
  target: DocumentaryPreviewTarget,
  scaleDeltaRatio: number, // e.g. 0.1 = +10%, -0.1 = -10%
  explicitWidthDeltaPct?: number,
  explicitHeightDeltaPct?: number,
): Partial<DocumentaryScene> | null {
  const factor = Math.max(0.25, 1 + scaleDeltaRatio);

  if (target.kind === 'primitive') {
    const primitives = Array.isArray(scene.customPrimitives) ? scene.customPrimitives : [];
    const prim = primitives[target.index];
    if (!prim) return null;

    let nextPrim: DocumentaryCustomPrimitive = { ...prim };
    if (typeof explicitWidthDeltaPct === 'number' || typeof explicitHeightDeltaPct === 'number') {
      const isStage = prim.coordSystem === 'stage';
      const dw = isStage ? ((explicitWidthDeltaPct || 0) / 100) * 1920 : explicitWidthDeltaPct || 0;
      const dh = isStage ? ((explicitHeightDeltaPct || 0) / 100) * 1080 : explicitHeightDeltaPct || 0;
      if (prim.shape === 'circle') {
        nextPrim.r = round1(clamp((prim.r ?? 8) + (dw + dh) / 2, 2, isStage ? 450 : 48));
      } else if (prim.shape === 'text') {
        nextPrim.fontSize = Math.round(clamp((prim.fontSize ?? 32) * (1 + (dw + dh) * 0.015), 14, 120));
      } else if (prim.shape === 'arrow' || prim.shape === 'line') {
        nextPrim.x2 = round1(clamp((prim.x2 ?? prim.x + 15) + dw, 0, isStage ? 1900 : 98));
        nextPrim.y2 = round1(clamp((prim.y2 ?? prim.y) + dh, 0, isStage ? 1060 : 98));
      } else {
        nextPrim.w = round1(clamp((prim.w ?? 28) + dw, isStage ? 60 : 6, isStage ? 1850 : 96));
        nextPrim.h = round1(clamp((prim.h ?? 16) + dh, isStage ? 40 : 4, isStage ? 950 : 92));
      }
    } else {
      const isStage = prim.coordSystem === 'stage';
      if (prim.shape === 'circle') {
        nextPrim.r = round1(clamp((prim.r ?? 8) * factor, 2, isStage ? 450 : 48));
      } else if (prim.shape === 'text') {
        nextPrim.fontSize = Math.round(clamp((prim.fontSize ?? 32) * factor, 14, 120));
      } else if (prim.shape === 'arrow' || prim.shape === 'line') {
        const dx = (prim.x2 ?? prim.x + 15) - prim.x;
        const dy = (prim.y2 ?? prim.y) - prim.y;
        nextPrim.x2 = round1(clamp(prim.x + dx * factor, 0, isStage ? 1900 : 98));
        nextPrim.y2 = round1(clamp(prim.y + dy * factor, 0, isStage ? 1060 : 98));
      } else {
        nextPrim.w = round1(clamp((prim.w ?? 28) * factor, isStage ? 60 : 6, isStage ? 1850 : 96));
        nextPrim.h = round1(clamp((prim.h ?? 16) * factor, isStage ? 40 : 4, isStage ? 950 : 92));
        if (typeof prim.fontSize === 'number') {
          nextPrim.fontSize = Math.round(clamp(prim.fontSize * (1 + scaleDeltaRatio * 0.45), 14, 64));
        }
      }
    }

    return {
      customPrimitives: primitives.map((item, i) => (i === target.index ? nextPrim : item)),
    };
  }

  if (target.kind === 'overlay') {
    const overlays = getSceneOverlays(scene);
    const ov = overlays[target.index];
    if (!ov) return null;
    const curX = typeof ov.x === 'number' ? ov.x : 64;
    const curY = typeof ov.y === 'number' ? ov.y : 12 + target.index * 20;
    const curW = typeof ov.w === 'number' ? ov.w : 32;
    const curH = typeof ov.h === 'number' ? ov.h : 26;
    const nextW =
      typeof explicitWidthDeltaPct === 'number'
        ? round1(clamp(curW + explicitWidthDeltaPct, 14, 92))
        : round1(clamp(curW * factor, 14, 92));
    const nextH =
      typeof explicitHeightDeltaPct === 'number'
        ? round1(clamp(curH + explicitHeightDeltaPct, 12, 88))
        : round1(clamp(curH * factor, 12, 88));

    const nextOv: DocumentaryComponentOverlay = {
      ...ov,
      x: curX,
      y: curY,
      w: nextW,
      h: nextH,
    };
    return {
      componentOverlay: undefined,
      componentOverlays: overlays.map((item, i) => (i === target.index ? nextOv : item)),
    };
  }

  if (target.kind === 'callout') {
    const callouts = getCalloutList(scene);
    const cal = callouts[target.index];
    if (!cal) return null;
    let nextCal: DocumentaryFocusCallout = { ...cal };
    if (cal.shape === 'rect') {
      nextCal.w = round1(
        clamp(
          typeof explicitWidthDeltaPct === 'number'
            ? (cal.w ?? 26) + explicitWidthDeltaPct
            : (cal.w ?? 26) * factor,
          6,
          92,
        ),
      );
      nextCal.h = round1(
        clamp(
          typeof explicitHeightDeltaPct === 'number'
            ? (cal.h ?? 18) + explicitHeightDeltaPct
            : (cal.h ?? 18) * factor,
          5,
          85,
        ),
      );
    } else if (cal.shape !== 'arrow') {
      const dr = typeof explicitWidthDeltaPct === 'number' ? explicitWidthDeltaPct * 0.5 : 0;
      nextCal.r = round1(
        clamp(dr !== 0 ? (cal.r ?? 8) + dr : (cal.r ?? 8) * factor, 3, 45),
      );
    }
    return buildCalloutsPatch(
      scene,
      callouts.map((item, i) => (i === target.index ? nextCal : item)),
    );
  }

  if (target.kind === 'main') {
    const tf = scene.mainFrameTransform || {};
    const curScale = tf.scale ?? 1;
    const explicitDelta =
      typeof explicitWidthDeltaPct === 'number' || typeof explicitHeightDeltaPct === 'number'
        ? ((explicitWidthDeltaPct || 0) + (explicitHeightDeltaPct || 0)) * 0.008
        : 0;
    const nextScale =
      explicitDelta !== 0 ? curScale + explicitDelta : curScale * factor;
    return {
      mainFrameTransform: {
        ...tf,
        offsetX: tf.offsetX ?? 0,
        offsetY: tf.offsetY ?? 0,
        scale: Number(clamp(nextScale, 0.4, 2.0).toFixed(3)),
      },
    };
  }

  if (target.kind === 'caption') {
    const ctf = scene.captionTransform || {};
    const curScale = ctf.scale ?? 1;
    const explicitDelta =
      typeof explicitWidthDeltaPct === 'number' || typeof explicitHeightDeltaPct === 'number'
        ? ((explicitWidthDeltaPct || 0) + (explicitHeightDeltaPct || 0)) * 0.008
        : 0;
    const nextScale =
      explicitDelta !== 0 ? curScale + explicitDelta : curScale * factor;
    return {
      captionTransform: {
        ...ctf,
        offsetX: ctf.offsetX ?? 0,
        offsetY: ctf.offsetY ?? 0,
        scale: Number(clamp(nextScale, 0.65, 1.7).toFixed(3)),
      },
    };
  }

  return null;
}

export function createNewPrimitivePreset(
  kind: NewPrimitivePresetKind,
  existingCount: number,
  language: DocumentaryLanguage,
): DocumentaryCustomPrimitive {
  const offset = (existingCount % 4) * 5;
  const id = `prim-${Date.now().toString(36)}-${existingCount + 1}`;
  const isVi = language === 'vi';

  switch (kind) {
    case 'badge':
      return {
        id,
        shape: 'badge',
        coordSystem: 'percent',
        x: 8 + offset,
        y: 10 + offset,
        fill: '#0284C7',
        text: isVi ? 'ĐIỂM NHẤN MỚI' : 'KEY HIGHLIGHT',
        fontSize: 18,
        layerOrder: existingCount + 1,
        animation: { entrance: 'scale-pop', enterAt: 0 },
      };
    case 'text':
      return {
        id,
        shape: 'text',
        coordSystem: 'percent',
        x: 12 + offset,
        y: 26 + offset,
        w: 44,
        h: 12,
        fill: '#F8FAFC',
        text: isVi ? 'Tiêu đề mới' : 'New Headline',
        fontSize: 34,
        fontWeight: 700,
        align: 'left',
        maxLines: 2,
        layerOrder: existingCount + 1,
        animation: { entrance: 'fade', enterAt: 0 },
      };
    case 'progress':
      return {
        id,
        shape: 'progress',
        coordSystem: 'percent',
        x: 10 + offset,
        y: 66 + (existingCount % 3) * 4,
        w: 42,
        h: 12,
        fill: '#10B981',
        text: isVi ? 'Chỉ số minh họa' : 'Metric Progress',
        progressPercent: 78,
        fontSize: 18,
        layerOrder: existingCount + 1,
        animation: { entrance: 'slide-up', enterAt: 0 },
      };
    case 'rect':
      return {
        id,
        shape: 'rect',
        coordSystem: 'percent',
        x: 14 + offset,
        y: 24 + offset,
        w: 36,
        h: 26,
        fill: 'rgba(15, 23, 42, 0.78)',
        stroke: '#38BDF8',
        lineWidth: 2,
        radius: 14,
        layerOrder: existingCount + 1,
        animation: { entrance: 'fade', enterAt: 0 },
      };
    case 'circle':
      return {
        id,
        shape: 'circle',
        coordSystem: 'percent',
        x: 42 + offset,
        y: 44 + offset,
        r: 9,
        fill: 'rgba(56, 189, 248, 0.18)',
        stroke: '#38BDF8',
        lineWidth: 3,
        layerOrder: existingCount + 1,
        animation: { entrance: 'scale-pop', enterAt: 0 },
      };
    case 'arrow':
      return {
        id,
        shape: 'arrow',
        coordSystem: 'percent',
        x: 24 + offset,
        y: 48,
        x2: 46 + offset,
        y2: 48,
        stroke: '#F59E0B',
        lineWidth: 5,
        layerOrder: existingCount + 1,
        animation: { entrance: 'draw', enterAt: 0 },
      };
    case 'card':
    default:
      return {
        id,
        shape: 'card',
        coordSystem: 'percent',
        x: 10 + offset,
        y: 20 + offset,
        w: 42,
        h: 32,
        fill: 'rgba(15, 23, 42, 0.92)',
        stroke: '#38BDF8',
        text: isVi ? 'Thẻ thông tin mới' : 'New Info Card',
        subText: isVi ? 'Kéo thả để di chuyển hoặc nắm góc để phóng to / thu nhỏ' : 'Drag to move or pull corner handle to resize',
        fontSize: 24,
        align: 'left',
        maxLines: 2,
        layerOrder: existingCount + 1,
        animation: { entrance: 'slide-up', enterAt: 0 },
      };
  }
}

export function addPrimitiveToScene(
  scene: DocumentaryScene,
  kind: NewPrimitivePresetKind,
  language: DocumentaryLanguage,
): { patch: Partial<DocumentaryScene>; target: DocumentaryPreviewTarget } {
  const existing = Array.isArray(scene.customPrimitives) ? scene.customPrimitives : [];
  const nextPrim = createNewPrimitivePreset(kind, existing.length, language);
  const nextList = [...existing, nextPrim];
  return {
    patch: {
      customPrimitives: nextList,
      ...(scene.denseVisualContent ? { denseVisualContent: false } : {}),
    },
    target: { kind: 'primitive', sceneId: scene.id, index: nextList.length - 1 },
  };
}

export function addOverlayToScene(
  scene: DocumentaryScene,
  variant: string,
  label: string,
): { patch: Partial<DocumentaryScene>; target: DocumentaryPreviewTarget } {
  const existing = getSceneOverlays(scene);
  const offset = (existing.length % 3) * 6;
  const badgeText = variant.startsWith('tw-')
    ? 'TAILWIND 4'
    : variant.startsWith('sh-')
      ? 'SHADCN/UI'
      : variant.startsWith('css-')
        ? 'MODERN CSS'
        : 'BOOTSTRAP 5';
  const nextOv: DocumentaryComponentOverlay = {
    variant,
    title: label,
    subtitle: scene.title,
    badge: badgeText,
    items: [scene.title.slice(0, 32), 'Key Detail'],
    accentColor: variant.startsWith('tw-') ? '#06B6D4' : variant.startsWith('sh-') ? '#A855F7' : '#38BDF8',
    progressPercent: variant === 'bs-progress-meter' ? 80 : undefined,
    placement: 'auto',
    x: 60 - offset,
    y: 12 + offset,
    w: 34,
    h: 28,
    layerOrder: existing.length + 2,
    animation: { entrance: 'slide-left', enterAt: 0 },
  };
  const nextList = [...existing.slice(0, 3), nextOv];
  return {
    patch: {
      componentOverlay: undefined,
      componentOverlays: nextList,
      ...(scene.denseVisualContent ? { denseVisualContent: false } : {}),
    },
    target: { kind: 'overlay', sceneId: scene.id, index: nextList.length - 1 },
  };
}

export function addCalloutToScene(
  scene: DocumentaryScene,
  shape: 'circle' | 'rect' | 'arrow',
  language: DocumentaryLanguage,
): { patch: Partial<DocumentaryScene>; target: DocumentaryPreviewTarget } {
  const existing = getCalloutList(scene);
  const offset = (existing.length % 4) * 7;
  const nextCal: DocumentaryFocusCallout = {
    id: `callout-${Date.now().toString(36)}-${existing.length + 1}`,
    shape,
    x: 38 + offset,
    y: 42 + offset,
    ...(shape === 'rect' ? { w: 26, h: 18 } : shape === 'circle' ? { r: 9 } : { fromX: 22, fromY: 28 }),
    label: language === 'vi' ? 'Điểm chú ý' : 'Focus Point',
    color: '#F59E0B',
    enterAt: 0,
    exitAt: 0.99,
  };
  const nextList = [...existing, nextCal];
  return {
    patch: buildCalloutsPatch(scene, nextList),
    target: { kind: 'callout', sceneId: scene.id, index: nextList.length - 1 },
  };
}

function getCalloutList(scene: DocumentaryScene): DocumentaryFocusCallout[] {
  if (Array.isArray(scene.focusCallouts) && scene.focusCallouts.length > 0) return scene.focusCallouts;
  if (Array.isArray(scene.archivalPhotoData?.focusCallouts) && scene.archivalPhotoData!.focusCallouts.length > 0) {
    return scene.archivalPhotoData!.focusCallouts;
  }
  if (Array.isArray(scene.documentZoomData?.focusCallouts) && scene.documentZoomData!.focusCallouts.length > 0) {
    return scene.documentZoomData!.focusCallouts;
  }
  if (Array.isArray(scene.customCompositionData?.focusCallouts) && scene.customCompositionData!.focusCallouts.length > 0) {
    return scene.customCompositionData!.focusCallouts;
  }
  return [];
}

function buildCalloutsPatch(
  scene: DocumentaryScene,
  nextList: DocumentaryFocusCallout[],
): Partial<DocumentaryScene> {
  return {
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
  };
}
