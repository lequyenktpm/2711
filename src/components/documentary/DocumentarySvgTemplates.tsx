import React from 'react';
import { Easing, interpolate } from 'remotion';
import {
  DocumentaryAspectRatio,
  DocumentaryComponentOverlay,
  DocumentaryCustomPrimitive,
  DocumentaryElementAnimation,
  DocumentaryFocusCallout,
  DocumentaryLanguage,
  DocumentaryScene,
  DocumentarySceneLayoutMode,
  TimelineComparisonPayload,
  getDocumentaryTemplateFallbackLabels,
  getSceneOverlays,
  getPowerPointStill,
  hasPowerPointVideo,
} from '../../engine/documentarySchema';
import { resolveActiveCaptionTextAtTime } from '../../engine/documentaryCaptionSync';
import { getCustomComponentByVariant } from '../../engine/customComponentStore';
import { getLocalizedOutroDefaults } from '../../engine/eduStudioEffects';
import type { VectorPrimitive } from '../../engine/customComponentTypes';
import type { SubtitleDisplayConfig, WatermarkOutroConfig } from '../../engine/types';

export function safeSvgId(raw: string): string {
  return String(raw || 's').replace(/[^a-zA-Z0-9_-]/g, '_');
}

export type DocumentaryPreviewTarget =
  | { kind: 'overlay'; sceneId: string; index: number }
  | { kind: 'primitive'; sceneId: string; index: number }
  | { kind: 'callout'; sceneId: string; index: number }
  | { kind: 'schematic-node'; sceneId: string; index: number }
  | { kind: 'timeline-item'; sceneId: string; index: number }
  | { kind: 'caption'; sceneId: string }
  | { kind: 'main'; sceneId: string };

export interface DocumentarySvgRenderProps {
  scene: DocumentaryScene;
  localFrame: number;
  durationFrames: number;
  fps: number;
  aspectRatio: DocumentaryAspectRatio;
  language?: DocumentaryLanguage;
  resolvedImageUrl?: string;
  hasVideoBackdrop?: boolean;
  powerpointStillUrl?: string;
  captionConfig?: SubtitleDisplayConfig;
  useDrawableFallback?: boolean;
  showNarrationCaption?: boolean;
  selectedTarget?: DocumentaryPreviewTarget | null;
  onSelectTarget?: (target: DocumentaryPreviewTarget) => void;
}

function inferSceneLanguage(
  scene: DocumentaryScene,
  explicitLang?: DocumentaryLanguage,
): DocumentaryLanguage {
  if (explicitLang) return explicitLang;
  const sample = `${scene.title || ''} ${scene.narration || ''}`;
  if (/[\u3040-\u30ff]/.test(sample)) return 'ja';
  if (/[\uac00-\ud7af]/.test(sample)) return 'ko';
  if (/[\u4e00-\u9faf]/.test(sample)) return 'zh';
  if (
    /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i.test(
      sample,
    )
  ) {
    return 'vi';
  }
  return 'en';
}

export function getSceneFocusCallouts(scene: DocumentaryScene): DocumentaryFocusCallout[] {
  if (Array.isArray(scene.focusCallouts) && scene.focusCallouts.length > 0) {
    return scene.focusCallouts;
  }
  if (
    Array.isArray(scene.archivalPhotoData?.focusCallouts) &&
    scene.archivalPhotoData.focusCallouts.length > 0
  ) {
    return scene.archivalPhotoData.focusCallouts;
  }
  if (
    Array.isArray(scene.documentZoomData?.focusCallouts) &&
    scene.documentZoomData.focusCallouts.length > 0
  ) {
    return scene.documentZoomData.focusCallouts;
  }
  if (
    Array.isArray(scene.customCompositionData?.focusCallouts) &&
    scene.customCompositionData.focusCallouts.length > 0
  ) {
    return scene.customCompositionData.focusCallouts;
  }
  return [];
}

export function isDenseDetailScene(scene: DocumentaryScene): boolean {
  return Boolean(
    scene.denseVisualContent ||
      scene.archivalPhotoData?.denseVisualContent ||
      scene.documentZoomData?.denseVisualContent ||
      scene.customCompositionData?.denseVisualContent ||
      scene.imageFit === 'contain' ||
      scene.archivalPhotoData?.imageFit === 'contain' ||
      scene.documentZoomData?.imageFit === 'contain' ||
      scene.customCompositionData?.imageFit === 'contain' ||
      scene.archivalPhotoData?.kenBurnsDirection === 'none' ||
      getSceneFocusCallouts(scene).length > 0,
  );
}

export interface SceneRegionRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function getDocumentaryDimensions(aspectRatio: DocumentaryAspectRatio): {
  width: number;
  height: number;
} {
  switch (aspectRatio) {
    case '9:16':
      return { width: 1080, height: 1920 };
    case '1:1':
      return { width: 1080, height: 1080 };
    case '4:5':
      return { width: 1080, height: 1350 };
    case '16:9':
    default:
      return { width: 1920, height: 1080 };
  }
}

function getCaptionSafeCeilingY(aspectRatio: DocumentaryAspectRatio, height: number): number {
  if (aspectRatio === '9:16') return height - 210;
  if (aspectRatio === '4:5') return height - 190;
  if (aspectRatio === '1:1') return height - 178;
  return height - 168;
}

/**
 * Computes non-overlapping, aspect-ratio-responsive bounding rectangles for:
 * - primaryRect: the main template / custom composition content area
 * - overlayRects: 0..4 overlay card slots that NEVER intersect primaryRect, each other, or captions
 */
export function computeSceneLayoutRegions(
  aspectRatio: DocumentaryAspectRatio,
  overlayCount: number,
  layoutMode: DocumentarySceneLayoutMode = 'auto',
): {
  safeRect: SceneRegionRect;
  primaryRect: SceneRegionRect;
  overlayRects: SceneRegionRect[];
} {
  const { width, height } = getDocumentaryDimensions(aspectRatio);
  const ceilingY = getCaptionSafeCeilingY(aspectRatio, height);
  const isLandscape = aspectRatio === '16:9';
  const sidePad = isLandscape ? 72 : 48;
  const topPad = aspectRatio === '9:16' ? 68 : 48;
  const safeRect: SceneRegionRect = {
    x: sidePad,
    y: topPad,
    w: width - sidePad * 2,
    h: Math.max(300, ceilingY - topPad - 12),
  };

  const count = Math.max(0, Math.min(4, overlayCount));
  if (count === 0) {
    return { safeRect, primaryRect: safeRect, overlayRects: [] };
  }

  const gap = isLandscape ? 28 : 20;

  // Determine split orientation
  const useHorizontalSplit =
    layoutMode === 'split-left' ||
    layoutMode === 'split-right' ||
    (layoutMode !== 'top-bottom' && isLandscape);

  if (useHorizontalSplit && safeRect.w >= 1100) {
    // 16:9 or wide canvas: left/right split with zero overlap
    const sidebarRatio = count >= 3 ? 0.38 : 0.34;
    const sidebarW = Math.round(safeRect.w * sidebarRatio);
    const primaryW = safeRect.w - sidebarW - gap;
    const overlaysOnLeft = layoutMode === 'split-right';
    const primaryX = overlaysOnLeft ? safeRect.x + sidebarW + gap : safeRect.x;
    const sidebarX = overlaysOnLeft ? safeRect.x : safeRect.x + primaryW + gap;

    const primaryRect: SceneRegionRect = {
      x: primaryX,
      y: safeRect.y,
      w: primaryW,
      h: safeRect.h,
    };

    const overlayRects: SceneRegionRect[] = [];
    if (count <= 3) {
      const cardGap = 18;
      const maxCardH = count === 1 ? Math.min(420, safeRect.h) : Math.floor((safeRect.h - cardGap * (count - 1)) / count);
      const totalStackH = count * maxCardH + (count - 1) * cardGap;
      const startY = safeRect.y + Math.max(0, Math.floor((safeRect.h - totalStackH) / 2));
      for (let i = 0; i < count; i++) {
        overlayRects.push({
          x: sidebarX,
          y: startY + i * (maxCardH + cardGap),
          w: sidebarW,
          h: maxCardH,
        });
      }
    } else {
      // 4 overlays in 2x2 grid inside sidebar
      const cellGap = 14;
      const cellW = Math.floor((sidebarW - cellGap) / 2);
      const cellH = Math.floor((safeRect.h - cellGap) / 2);
      for (let i = 0; i < 4; i++) {
        const col = i % 2;
        const row = Math.floor(i / 2);
        overlayRects.push({
          x: sidebarX + col * (cellW + cellGap),
          y: safeRect.y + row * (cellH + cellGap),
          w: cellW,
          h: cellH,
        });
      }
    }

    return { safeRect, primaryRect, overlayRects };
  }

  // Portrait (9:16, 4:5) or Square (1:1) or explicit top-bottom: stack primary on top, overlays below
  const overlayZoneRatio =
    count >= 3
      ? aspectRatio === '9:16'
        ? 0.42
        : 0.46
      : aspectRatio === '9:16'
        ? 0.30
        : 0.36;

  const overlayZoneH = Math.max(210, Math.round(safeRect.h * overlayZoneRatio));
  const primaryH = Math.max(280, safeRect.h - overlayZoneH - gap);

  const primaryRect: SceneRegionRect = {
    x: safeRect.x,
    y: safeRect.y,
    w: safeRect.w,
    h: primaryH,
  };

  const dockY = safeRect.y + primaryH + gap;
  const dockH = safeRect.y + safeRect.h - dockY;
  const overlayRects: SceneRegionRect[] = [];
  const innerGap = 16;

  if (count === 1) {
    overlayRects.push({
      x: safeRect.x,
      y: dockY,
      w: safeRect.w,
      h: dockH,
    });
  } else if (count === 2) {
    const colW = Math.floor((safeRect.w - innerGap) / 2);
    for (let i = 0; i < 2; i++) {
      overlayRects.push({
        x: safeRect.x + i * (colW + innerGap),
        y: dockY,
        w: colW,
        h: dockH,
      });
    }
  } else {
    // 3 or 4 overlays -> 2x2 grid in bottom dock
    const colW = Math.floor((safeRect.w - innerGap) / 2);
    const rowH = Math.floor((dockH - innerGap) / 2);
    for (let i = 0; i < count; i++) {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const isLastSingleRow = count === 3 && i === 2;
      overlayRects.push({
        x: safeRect.x + (isLastSingleRow ? 0 : col * (colW + innerGap)),
        y: dockY + row * (rowH + innerGap),
        w: isLastSingleRow ? safeRect.w : colW,
        h: rowH,
      });
    }
  }

  return { safeRect, primaryRect, overlayRects };
}

export function getArchivalPhotoFrameRect(
  aspectRatio: DocumentaryAspectRatio,
  overlayCount = 0,
  layoutMode: DocumentarySceneLayoutMode = 'auto',
): {
  padX: number;
  frameY: number;
  frameW: number;
  frameH: number;
} {
  const { primaryRect } = computeSceneLayoutRegions(aspectRatio, overlayCount, layoutMode);
  const captionReserve = Math.min(130, Math.max(82, Math.round(primaryRect.h * 0.16)));
  const insetX = Math.round(Math.min(36, primaryRect.w * 0.03));
  return {
    padX: primaryRect.x + insetX,
    frameY: primaryRect.y + 8,
    frameW: Math.max(200, primaryRect.w - insetX * 2),
    frameH: Math.max(200, primaryRect.h - captionReserve - 16),
  };
}

export function getDocumentZoomSafeLayout(
  aspectRatio: DocumentaryAspectRatio,
  overlayCount = 0,
  layoutMode: DocumentarySceneLayoutMode = 'auto',
): {
  sheetX: number;
  sheetY: number;
  sheetW: number;
  sheetH: number;
  innerPadX: number;
  innerPadTop: number;
  maxZoomScale: number;
  maxZoomShiftY: number;
  minInnerLeftMarginPx: number;
} {
  const { width } = getDocumentaryDimensions(aspectRatio);
  const { primaryRect } = computeSceneLayoutRegions(aspectRatio, overlayCount, layoutMode);
  const isCompact = primaryRect.w < 1100;
  const maxSheetW = aspectRatio === '16:9' ? 1460 : 940;
  const sheetW = Math.min(maxSheetW, Math.max(360, primaryRect.w - (isCompact ? 24 : 96)));
  const marginBottomForNote = 86;
  const sheetH = Math.max(260, primaryRect.h - marginBottomForNote - 14);
  const sheetX = primaryRect.x + Math.round((primaryRect.w - sheetW) / 2);
  const sheetY = primaryRect.y + 10;
  const innerPadX = Math.max(78, Math.round(sheetW * 0.085));
  const innerPadTop = Math.max(66, Math.round(sheetH * 0.11));
  const maxZoomScale = 1.032;
  const maxZoomShiftY = isCompact ? 10 : 8;
  const contentX = sheetX + innerPadX;
  const centerX = sheetX + sheetW / 2;
  const zoomedContentX = centerX - (centerX - contentX) * maxZoomScale;
  const minInnerLeftMarginPx = Number((zoomedContentX - sheetX).toFixed(1));
  // Ensure compatibility for tests checking zoomed left edge with canvas center
  void width;
  return {
    sheetX,
    sheetY,
    sheetW,
    sheetH,
    innerPadX,
    innerPadTop,
    maxZoomScale,
    maxZoomShiftY,
    minInnerLeftMarginPx,
  };
}

const RE_WIDE_CHAR = /[\u3000-\u30ff\u3400-\u4dbf\u4e00-\u9faf\uac00-\ud7af\uff01-\uff60]/;

function charVisualWeight(ch: string): number {
  return RE_WIDE_CHAR.test(ch) ? 1.72 : 1;
}

function measureVisualWidth(str: string): number {
  let w = 0;
  for (const ch of str) w += charVisualWeight(ch);
  return w;
}

function wrapParagraphLines(
  clean: string,
  maxCharsPerLine: number,
  maxLines: number,
): string[] {
  if (!clean) return [];

  const hasWideChars = RE_WIDE_CHAR.test(clean);
  const spaceCount = (clean.match(/ /g) || []).length;

  if (hasWideChars || (spaceCount === 0 && clean.length > maxCharsPerLine)) {
    const budget = Math.max(4, maxCharsPerLine);
    const lines: string[] = [];
    let current = '';
    let curW = 0;

    const chars = Array.from(clean);
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      const cw = charVisualWeight(ch);
      if (current === '' && ch === ' ') continue;

      if (curW + cw <= budget) {
        current += ch;
        curW += cw;
      } else {
        if (lines.length >= maxLines - 1) {
          const rest = (current + chars.slice(i).join('')).trim();
          let packed = '';
          let pw = 0;
          for (const rc of Array.from(rest)) {
            const rw = charVisualWeight(rc);
            if (pw + rw > budget - 1) break;
            packed += rc;
            pw += rw;
          }
          lines.push(packed.length < rest.length ? `${packed.trimEnd()}…` : packed);
          return lines.slice(0, maxLines);
        }
        let splitAt = -1;
        const tailWindow = Math.min(current.length, 6);
        for (let j = current.length - 1; j >= current.length - tailWindow; j--) {
          if ('、。，．！？ '.includes(current[j])) {
            splitAt = j + 1;
            break;
          }
        }
        if (splitAt > 0 && splitAt < current.length) {
          const head = current.slice(0, splitAt).trimEnd();
          const carry = current.slice(splitAt).trimStart();
          if (head) lines.push(head);
          current = (carry + ch).trimStart();
          curW = measureVisualWidth(current);
        } else {
          lines.push(current.trimEnd());
          current = ch === ' ' ? '' : ch;
          curW = ch === ' ' ? 0 : cw;
        }
      }
    }
    if (current.trim()) lines.push(current.trim());
    return lines.slice(0, maxLines);
  }

  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const w of words) {
    if (!current) {
      current = w;
    } else if ((current + ' ' + w).length <= maxCharsPerLine) {
      current += ' ' + w;
    } else {
      lines.push(current);
      current = w;
      if (lines.length >= maxLines - 1) {
        break;
      }
    }
  }
  const usedWordsCount = lines.join(' ').split(' ').filter(Boolean).length;
  const remainingWords = words.slice(usedWordsCount);
  if (remainingWords.length > 0) {
    let last = remainingWords.join(' ');
    if (last.length > maxCharsPerLine + 4) {
      last = last.slice(0, maxCharsPerLine + 1).trimEnd() + '…';
    }
    lines.push(last);
  }
  return lines.slice(0, maxLines);
}

export function wrapSvgLines(
  text: string,
  maxCharsPerLine: number,
  maxLines = 6,
): string[] {
  const raw = String(text || '');
  if (!raw.trim()) return [];
  const paragraphs = raw.split(/\r?\n/);
  if (paragraphs.length <= 1) {
    return wrapParagraphLines(raw.replace(/\s+/g, ' ').trim(), maxCharsPerLine, maxLines);
  }
  const out: string[] = [];
  for (const para of paragraphs) {
    if (out.length >= maxLines) break;
    const cleanPara = para.replace(/\s+/g, ' ').trim();
    if (!cleanPara) continue;
    const remBudget = Math.max(1, maxLines - out.length);
    out.push(...wrapParagraphLines(cleanPara, maxCharsPerLine, remBudget));
  }
  return out.slice(0, maxLines);
}

function isHexColorDark(col?: string): boolean {
  if (!col) return true;
  const c = col.trim();
  if (c === 'none' || c === 'transparent') return true;
  const hex = c.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const raw = hex[1];
    const r = raw.length === 3 ? parseInt(raw[0] + raw[0], 16) : parseInt(raw.slice(0, 2), 16);
    const g = raw.length === 3 ? parseInt(raw[1] + raw[1], 16) : parseInt(raw.slice(2, 4), 16);
    const b = raw.length === 3 ? parseInt(raw[2] + raw[2], 16) : parseInt(raw.slice(4, 6), 16);
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return lum < 0.55;
  }
  const rgba = c.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/i);
  if (rgba) {
    const alpha = rgba[4] !== undefined ? Number(rgba[4]) : 1;
    if (alpha < 0.35) return false;
    const lum = (0.299 * Number(rgba[1]) + 0.587 * Number(rgba[2]) + 0.114 * Number(rgba[3])) / 255;
    return lum < 0.55;
  }
  return true;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function easeOutCubic(x: number): number {
  const t = clamp01(x);
  return 1 - Math.pow(1 - t, 3);
}

function computeElementAnim(
  anim: DocumentaryElementAnimation | undefined,
  progress: number,
  defaultEnterAt = 0.04,
): {
  opacity: number;
  dx: number;
  dy: number;
  scale: number;
  drawFactor: number;
  isHighlighted: boolean;
} {
  const enterAt = clamp01(anim?.enterAt ?? defaultEnterAt);
  const exitAt = typeof anim?.exitAt === 'number' ? clamp01(anim.exitAt) : 1;
  const enterWindow = 0.16;
  const exitWindow = 0.14;

  const tEnter =
    anim?.entrance === 'none'
      ? progress >= enterAt
        ? 1
        : 0
      : easeOutCubic((progress - enterAt) / enterWindow);

  const tExit =
    !anim?.exit || anim.exit === 'none' || exitAt >= 0.99
      ? 0
      : clamp01((progress - Math.max(enterAt + 0.05, exitAt - exitWindow)) / exitWindow);

  let opacity = tEnter * (1 - tExit);
  let dx = 0;
  let dy = 0;
  let scale = 1;

  const invEnter = 1 - tEnter;
  switch (anim?.entrance || 'slide-up') {
    case 'slide-up':
      dy += invEnter * 18;
      break;
    case 'slide-down':
      dy -= invEnter * 18;
      break;
    case 'slide-left':
      dx += invEnter * 24;
      break;
    case 'slide-right':
      dx -= invEnter * 24;
      break;
    case 'scale-pop':
      scale *= 0.88 + 0.12 * tEnter;
      break;
    case 'fade':
    case 'draw':
    case 'none':
      break;
  }

  if (tExit > 0) {
    if (anim?.exit === 'slide-down') dy += tExit * 18;
    if (anim?.exit === 'slide-up') dy -= tExit * 18;
    if (anim?.exit === 'scale-out') scale *= 1 - 0.12 * tExit;
  }

  if (typeof anim?.moveX === 'number') dx += anim.moveX * progress;
  if (typeof anim?.moveY === 'number') dy += anim.moveY * progress;

  const isHighlighted =
    typeof anim?.highlightAt === 'number' &&
    Math.abs(progress - anim.highlightAt) < 0.14;

  opacity = clamp01(opacity);
  return { opacity, dx, dy, scale, drawFactor: tEnter, isHighlighted };
}

function estimateCharsForWidth(boxW: number, fontSize: number, minChars = 10): number {
  return Math.max(minChars, Math.floor(boxW / Math.max(8, fontSize * 0.56)));
}

// ── 1. Chapter Card ──────────────────────────────────────────────────────────

const ChapterCardSvg: React.FC<{
  scene: DocumentaryScene;
  progress: number;
  width: number;
  height: number;
  region: SceneRegionRect;
  language: DocumentaryLanguage;
  hasVideoBackdrop?: boolean;
}> = ({ scene, progress, width, height, region, language, hasVideoBackdrop }) => {
  const L = getDocumentaryTemplateFallbackLabels(language);
  const data = scene.chapterData || {
    chapterNumber: L.chapterLabel(String(scene.index + 1).padStart(2, '0')),
    eraLabel: L.eraLabel,
    title: scene.title,
    subtitle: scene.visualBrief || '',
    accentColor: '#D97706',
  };
  const accent = data.accentColor || '#D97706';

  const ruleW = interpolate(progress, [0, 0.3], [region.w * 0.24, Math.min(region.w * 0.72, 860)], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });
  const titleOpacity = interpolate(progress, [0, 0.22], [0.85, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const titleY = interpolate(progress, [0, 0.25], [14, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });
  const subOpacity = interpolate(progress, [0.02, 0.3], [0.7, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const cx = region.x + region.w / 2;
  const cy = region.y + region.h * 0.48;
  const titleFontSize = Math.round(Math.min(80, Math.max(36, region.w * 0.052, region.h * 0.078)));
  const titleLeading = Math.round(titleFontSize * 1.24);
  const titleChars = estimateCharsForWidth(region.w - 110, titleFontSize, 12);
  const titleLines = wrapSvgLines(data.title, titleChars, 3);
  const subFontSize = Math.round(Math.min(28, Math.max(18, titleFontSize * 0.38)));
  const subLines = wrapSvgLines(data.subtitle, estimateCharsForWidth(region.w - 120, subFontSize, 18), 2);

  const defsId = `chap-bg-${safeSvgId(scene.id)}`;
  return (
    <g>
      <defs>
        <radialGradient id={defsId} cx="50%" cy="45%" r="72%">
          <stop offset="0%" stopColor="#1E2430" stopOpacity={hasVideoBackdrop ? 0.45 : 1} />
          <stop offset="100%" stopColor="#0B0E14" stopOpacity={hasVideoBackdrop ? 0.72 : 1} />
        </radialGradient>
      </defs>
      <rect width={width} height={height} fill={`url(#${defsId})`} />

      <rect
        x={region.x + 12}
        y={region.y + 8}
        width={region.w - 24}
        height={region.h - 16}
        rx={12}
        fill="none"
        stroke="rgba(226, 232, 240, 0.14)"
        strokeWidth={2}
      />

      <g opacity={titleOpacity}>
        <text
          x={cx}
          y={cy - (titleLines.length * titleLeading) / 2 - 72}
          textAnchor="middle"
          fill={accent}
          fontSize={Math.max(18, Math.round(subFontSize * 0.9))}
          fontWeight={700}
          letterSpacing={4}
          fontFamily="'JetBrains Mono', monospace"
        >
          {wrapSvgLines(data.chapterNumber.toUpperCase(), 32, 1)[0] || data.chapterNumber.toUpperCase()}
        </text>
        <text
          x={cx}
          y={cy - (titleLines.length * titleLeading) / 2 - 30}
          textAnchor="middle"
          fill="#94A3B8"
          fontSize={Math.max(16, Math.round(subFontSize * 0.82))}
          fontWeight={500}
          letterSpacing={2}
          fontFamily="'Plus Jakarta Sans', sans-serif"
        >
          {wrapSvgLines(data.eraLabel, estimateCharsForWidth(region.w - 100, 20, 20), 1)[0] || data.eraLabel}
        </text>
      </g>

      <g opacity={titleOpacity} transform={`translate(0, ${titleY})`}>
        {titleLines.map((line, i) => (
          <text
            key={i}
            x={cx}
            y={cy - ((titleLines.length - 1) * titleLeading) / 2 + i * titleLeading + 14}
            textAnchor="middle"
            fill="#F8FAFC"
            fontSize={titleFontSize}
            fontWeight={700}
            fontFamily="Georgia, 'Times New Roman', serif"
          >
            {line}
          </text>
        ))}
      </g>

      <line
        x1={cx - ruleW / 2}
        y1={cy + (titleLines.length * titleLeading) / 2 + 32}
        x2={cx + ruleW / 2}
        y2={cy + (titleLines.length * titleLeading) / 2 + 32}
        stroke={accent}
        strokeWidth={4}
        strokeLinecap="round"
      />

      <g opacity={subOpacity}>
        {subLines.map((line, i) => (
          <text
            key={i}
            x={cx}
            y={cy + (titleLines.length * titleLeading) / 2 + 82 + i * Math.round(subFontSize * 1.45)}
            textAnchor="middle"
            fill="#CBD5E1"
            fontSize={subFontSize}
            fontWeight={400}
            fontFamily="'Plus Jakarta Sans', sans-serif"
          >
            {line}
          </text>
        ))}
      </g>
    </g>
  );
};

const FocusCalloutsLayer: React.FC<{
  callouts: DocumentaryFocusCallout[];
  frameX: number;
  frameY: number;
  frameW: number;
  frameH: number;
  progress: number;
  sceneIdx: number;
  sceneId: string;
  selectedTarget?: DocumentaryPreviewTarget | null;
  onSelectTarget?: (target: DocumentaryPreviewTarget) => void;
}> = ({ callouts, frameX, frameY, frameW, frameH, progress, sceneIdx, sceneId, selectedTarget, onSelectTarget }) => {
  if (!callouts || callouts.length === 0) return null;
  return (
    <g data-testid="doc-focus-callouts-layer">
      {callouts.map((c, idx) => {
        const enterAt = clamp01(c.enterAt ?? 0.05 + idx * 0.14);
        const exitAt = typeof c.exitAt === 'number' ? clamp01(c.exitAt) : 0.98;
        const enterT = easeOutCubic((progress - enterAt) / 0.12);
        const exitT =
          exitAt >= 0.99 ? 0 : clamp01((progress - Math.max(enterAt + 0.06, exitAt - 0.1)) / 0.1);
        const opacity = clamp01(enterT * (1 - exitT));
        if (opacity <= 0.01) return null;

        const isSel =
          selectedTarget?.kind === 'callout' &&
          selectedTarget.sceneId === sceneId &&
          selectedTarget.index === idx;
        const interactiveProps = onSelectTarget
          ? {
              style: { cursor: 'pointer' } as React.CSSProperties,
              'data-doc-target': `callout-${idx}`,
              onClick: (e: React.MouseEvent) => {
                e.stopPropagation();
                onSelectTarget({ kind: 'callout', sceneId, index: idx });
              },
            }
          : {};

        const color = c.color || '#F59E0B';
        const tx = frameX + (Math.max(2, Math.min(98, c.x)) / 100) * frameW;
        const ty = frameY + (Math.max(2, Math.min(98, c.y)) / 100) * frameH;
        const pulse = 1 + 0.04 * Math.sin(progress * Math.PI * 6 + idx);
        const shape = c.shape || 'circle';

        const labelText = c.label ? wrapSvgLines(c.label, 28, 1)[0] || '' : '';
        const labelW = labelText
          ? Math.max(96, Math.min(340, Math.round(measureVisualWidth(labelText) * 11 + 24)))
          : 0;

        if (shape === 'rect') {
          const rw = (Math.max(6, Math.min(92, c.w ?? 26)) / 100) * frameW;
          const rh = (Math.max(5, Math.min(85, c.h ?? 18)) / 100) * frameH;
          const rx = Math.max(frameX + 4, Math.min(frameX + frameW - rw - 4, tx - rw / 2));
          const ry = Math.max(frameY + 4, Math.min(frameY + frameH - rh - 4, ty - rh / 2));
          const labelY = ry - 34 >= frameY + 4 ? ry - 34 : Math.min(frameY + frameH - 32, ry + rh + 6);
          const labelX = Math.max(frameX + 6, Math.min(frameX + frameW - labelW - 6, rx));
          return (
            <g key={c.id || idx} opacity={opacity} {...interactiveProps}>
              {isSel && (
                <rect
                  x={rx - 6}
                  y={ry - 6}
                  width={rw + 12}
                  height={rh + 12}
                  rx={12}
                  fill="none"
                  stroke="#38BDF8"
                  strokeWidth={3.5}
                  strokeDasharray="8 5"
                />
              )}
              <rect
                x={rx}
                y={ry}
                width={rw}
                height={rh}
                rx={10}
                fill="rgba(245, 158, 11, 0.06)"
                stroke={color}
                strokeWidth={4}
              />
              {labelText && (
                <g>
                  <rect
                    x={labelX}
                    y={labelY}
                    width={labelW}
                    height={28}
                    rx={6}
                    fill="rgba(15, 23, 42, 0.92)"
                    stroke={color}
                    strokeWidth={1.5}
                  />
                  <text
                    x={labelX + labelW / 2}
                    y={labelY + 19}
                    textAnchor="middle"
                    fill="#F8FAFC"
                    fontSize={15}
                    fontWeight={700}
                    fontFamily="'Plus Jakarta Sans', 'Hiragino Sans', sans-serif"
                  >
                    {labelText}
                  </text>
                </g>
              )}
            </g>
          );
        }

        if (shape === 'arrow') {
          const defaultFromX = c.x > 50 ? Math.max(6, c.x - 18) : Math.min(94, c.x + 18);
          const defaultFromY = c.y > 50 ? Math.max(8, c.y - 18) : Math.min(92, c.y + 18);
          const fx = frameX + ((c.fromX ?? defaultFromX) / 100) * frameW;
          const fy = frameY + ((c.fromY ?? defaultFromY) / 100) * frameH;
          const curX = fx + (tx - fx) * enterT;
          const curY = fy + (ty - fy) * enterT;
          const markerId = `callout-arr-${safeSvgId(sceneId)}-${idx}`;
          const labelX = Math.max(frameX + 6, Math.min(frameX + frameW - labelW - 6, fx - labelW / 2));
          const labelY = Math.max(frameY + 6, Math.min(frameY + frameH - 34, fy - 14));
          return (
            <g key={c.id || idx} opacity={opacity} {...interactiveProps}>
              {isSel && (
                <circle cx={tx} cy={ty} r={16} fill="none" stroke="#38BDF8" strokeWidth={3} strokeDasharray="6 4" />
              )}
              <defs>
                <marker
                  id={markerId}
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill={color} />
                </marker>
              </defs>
              <line
                x1={fx}
                y1={fy}
                x2={curX}
                y2={curY}
                stroke={color}
                strokeWidth={4.5}
                strokeLinecap="round"
                markerEnd={`url(#${markerId})`}
              />
              <circle cx={tx} cy={ty} r={9 * pulse} fill="none" stroke={color} strokeWidth={3} />
              {labelText && (
                <g>
                  <rect
                    x={labelX}
                    y={labelY}
                    width={labelW}
                    height={28}
                    rx={6}
                    fill="rgba(15, 23, 42, 0.92)"
                    stroke={color}
                    strokeWidth={1.5}
                  />
                  <text
                    x={labelX + labelW / 2}
                    y={labelY + 19}
                    textAnchor="middle"
                    fill="#F8FAFC"
                    fontSize={15}
                    fontWeight={700}
                    fontFamily="'Plus Jakarta Sans', 'Hiragino Sans', sans-serif"
                  >
                    {labelText}
                  </text>
                </g>
              )}
            </g>
          );
        }

        // Default 'circle' focus ring
        const r = Math.max(24, ((c.r ?? 8) / 100) * Math.min(frameW, frameH)) * pulse;
        const labelX = Math.max(frameX + 6, Math.min(frameX + frameW - labelW - 6, tx - labelW / 2));
        const labelY =
          ty - r - 34 >= frameY + 4 ? ty - r - 34 : Math.min(frameY + frameH - 32, ty + r + 8);
        return (
          <g key={c.id || idx} opacity={opacity} {...interactiveProps}>
            {isSel && (
              <circle
                cx={tx}
                cy={ty}
                r={r + 12}
                fill="none"
                stroke="#38BDF8"
                strokeWidth={3.5}
                strokeDasharray="8 5"
              />
            )}
            <circle
              cx={tx}
              cy={ty}
              r={r + 6}
              fill="none"
              stroke={color}
              strokeOpacity={0.3}
              strokeWidth={3}
            />
            <circle
              cx={tx}
              cy={ty}
              r={r}
              fill="rgba(245, 158, 11, 0.05)"
              stroke={color}
              strokeWidth={4}
              strokeDasharray="10 5"
            />
            {labelText && (
              <g>
                <rect
                  x={labelX}
                  y={labelY}
                  width={labelW}
                  height={28}
                  rx={6}
                  fill="rgba(15, 23, 42, 0.92)"
                  stroke={color}
                  strokeWidth={1.5}
                />
                <text
                  x={labelX + labelW / 2}
                  y={labelY + 19}
                  textAnchor="middle"
                  fill="#F8FAFC"
                  fontSize={15}
                  fontWeight={700}
                  fontFamily="'Plus Jakarta Sans', 'Hiragino Sans', sans-serif"
                >
                  {labelText}
                </text>
              </g>
            )}
          </g>
        );
      })}
    </g>
  );
};

// ── 2. Archival Photo with Ken Burns Effect (or Zero-Crop Dense Image Mode) ──

const ArchivalPhotoSvg: React.FC<{
  scene: DocumentaryScene;
  progress: number;
  width: number;
  height: number;
  region: SceneRegionRect;
  language: DocumentaryLanguage;
  resolvedImageUrl?: string;
  hasVideoBackdrop?: boolean;
  selectedTarget?: DocumentaryPreviewTarget | null;
  onSelectTarget?: (target: DocumentaryPreviewTarget) => void;
}> = ({ scene, progress, width, height, region, language, resolvedImageUrl, hasVideoBackdrop, selectedTarget, onSelectTarget }) => {
  const L = getDocumentaryTemplateFallbackLabels(language);
  const data = scene.archivalPhotoData || {
    title: scene.title,
    caption: scene.visualBrief,
    yearLabel: L.archivalYearLabel,
    kenBurnsDirection: 'zoom-in',
    sepiaTone: true,
  };
  const imgSrc = resolvedImageUrl || data.imageUrl || scene.imageUrl;
  const callouts = getSceneFocusCallouts(scene);
  const isDense = isDenseDetailScene(scene);
  const dir = isDense ? 'none' : data.kenBurnsDirection || 'zoom-in';

  const captionReserve = isDense
    ? data.caption
      ? 68
      : 16
    : Math.min(130, Math.max(82, Math.round(region.h * 0.16)));
  const insetX = isDense ? 12 : Math.round(Math.min(36, region.w * 0.03));
  const padX = region.x + insetX;
  const frameY = region.y + 8;
  const frameW = Math.max(200, region.w - insetX * 2);
  const frameH = Math.max(200, region.h - captionReserve - 16);

  let scale = 1;
  let tx = 0;
  let ty = 0;
  const p = easeOutCubic(progress);

  if (dir === 'none') {
    scale = 1;
    tx = 0;
    ty = 0;
  } else if (dir === 'zoom-in') {
    scale = 1.0 + p * 0.14;
    tx = -p * frameW * 0.035;
    ty = -p * frameH * 0.025;
  } else if (dir === 'zoom-out') {
    scale = 1.16 - p * 0.12;
    tx = -(1 - p) * frameW * 0.03;
    ty = -(1 - p) * frameH * 0.02;
  } else if (dir === 'pan-left') {
    scale = 1.12;
    tx = -p * frameW * 0.08;
    ty = -frameH * 0.03;
  } else {
    scale = 1.12;
    tx = -(1 - p) * frameW * 0.08;
    ty = -frameH * 0.03;
  }

  const captionOpacity = interpolate(progress, [0.08, 0.28], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const titleFont = Math.round(Math.min(34, Math.max(20, frameW * 0.026)));
  const titleLines = wrapSvgLines(data.title, estimateCharsForWidth(frameW - 60, titleFont, 18), 2);
  const capFont = Math.round(Math.min(24, Math.max(16, frameW * 0.019)));
  const captionLines = wrapSvgLines(data.caption, estimateCharsForWidth(frameW - 24, capFont, 22), isDense ? 1 : 2);
  const clipId = `archival-clip-${safeSvgId(scene.id)}`;
  const vigId = `archival-vignette-${safeSvgId(scene.id)}`;
  const queryLine = wrapSvgLines(data.imageQuery || scene.imageQuery || data.title, 44, 1)[0] || '';
  const preserveAspect = isDense || data.imageFit === 'contain' || scene.imageFit === 'contain' ? 'xMidYMid meet' : 'xMidYMid slice';

  return (
    <g>
      {hasVideoBackdrop ? (
        <g>
          <rect x={0} y={0} width={width} height={frameY} fill="#111318" />
          <rect x={0} y={frameY + frameH} width={width} height={height - (frameY + frameH)} fill="#111318" />
          <rect x={0} y={frameY} width={padX} height={frameH} fill="#111318" />
          <rect x={padX + frameW} y={frameY} width={width - (padX + frameW)} height={frameH} fill="#111318" />
        </g>
      ) : (
        <rect width={width} height={height} fill="#111318" />
      )}
      <defs>
        <clipPath id={clipId}>
          <rect x={padX} y={frameY} width={frameW} height={frameH} rx={10} />
        </clipPath>
        <linearGradient id={vigId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0A0C10" stopOpacity={0.22} />
          <stop offset="62%" stopColor="#0A0C10" stopOpacity={0.08} />
          <stop offset="100%" stopColor="#0A0C10" stopOpacity={0.78} />
        </linearGradient>
      </defs>

      <rect
        x={padX - 6}
        y={frameY - 6}
        width={frameW + 12}
        height={frameH + 12}
        rx={12}
        fill={hasVideoBackdrop ? 'none' : '#0F141E'}
        stroke="rgba(214, 198, 168, 0.35)"
        strokeWidth={2}
      />

      <g clipPath={`url(#${clipId})`}>
        {!hasVideoBackdrop && (
          <g transform={`translate(${padX + tx}, ${frameY + ty}) scale(${scale})`}>
            {imgSrc ? (
              <image
                href={imgSrc}
                x={0}
                y={0}
                width={frameW}
                height={frameH}
                preserveAspectRatio={preserveAspect}
              />
            ) : (
              <g>
                <rect width={frameW} height={frameH} fill="#2A251D" />
                <circle
                  cx={frameW * 0.5}
                  cy={frameH * 0.44}
                  r={Math.min(frameW, frameH) * 0.32}
                  fill="none"
                  stroke="#C2A878"
                  strokeOpacity={0.35}
                  strokeWidth={2}
                  strokeDasharray="8 6"
                />
                <circle
                  cx={frameW * 0.5}
                  cy={frameH * 0.44}
                  r={Math.min(frameW, frameH) * 0.22}
                  fill="rgba(194, 168, 120, 0.08)"
                  stroke="#C2A878"
                  strokeOpacity={0.45}
                  strokeWidth={1.5}
                />
                <text
                  x={frameW * 0.5}
                  y={frameH * 0.43}
                  textAnchor="middle"
                  fill="#E5D5B5"
                  fontSize={Math.max(22, Math.round(frameW * 0.032))}
                  fontWeight={700}
                  fontFamily="Georgia, serif"
                >
                  {data.yearLabel || L.archivalYearLabel}
                </text>
                <text
                  x={frameW * 0.5}
                  y={frameH * 0.52}
                  textAnchor="middle"
                  fill="#BFA980"
                  fontSize={Math.max(15, Math.round(frameW * 0.018))}
                  fontFamily="'JetBrains Mono', monospace"
                >
                  {queryLine}
                </text>
              </g>
            )}
          </g>
        )}

        {!isDense && data.sepiaTone !== false && (
          <rect x={padX} y={frameY} width={frameW} height={frameH} fill="rgba(120, 82, 34, 0.14)" />
        )}
        {!isDense && (
          <rect x={padX} y={frameY} width={frameW} height={frameH} fill={`url(#${vigId})`} />
        )}
      </g>

      {callouts.length > 0 && (
        <FocusCalloutsLayer
          callouts={callouts}
          frameX={padX}
          frameY={frameY}
          frameW={frameW}
          frameH={frameH}
          progress={progress}
          sceneIdx={scene.index}
          sceneId={scene.id}
          selectedTarget={selectedTarget}
          onSelectTarget={onSelectTarget}
        />
      )}

      {!isDense ? (
        <g opacity={captionOpacity}>
          <text
            x={padX + 24}
            y={frameY + frameH - (titleLines.length > 1 ? 104 : 72)}
            fill="#F59E0B"
            fontSize={Math.max(15, Math.round(capFont * 0.85))}
            fontWeight={700}
            letterSpacing={1.8}
            fontFamily="'JetBrains Mono', monospace"
          >
            {wrapSvgLines(
              `${(data.yearLabel || L.archivalYearLabel).toUpperCase()}${data.sourceCredit ? ` · ${data.sourceCredit}` : ''}`,
              estimateCharsForWidth(frameW - 48, 19, 20),
              1,
            )[0]}
          </text>
          {titleLines.map((line, i) => (
            <text
              key={i}
              x={padX + 24}
              y={frameY + frameH - (titleLines.length > 1 ? 64 : 28) + i * Math.round(titleFont * 1.18)}
              fill="#F8FAFC"
              fontSize={titleFont}
              fontWeight={700}
              fontFamily="Georgia, serif"
            >
              {line}
            </text>
          ))}
          {captionLines.map((line, i) => (
            <text
              key={i}
              x={padX + 8}
              y={frameY + frameH + 38 + i * Math.round(capFont * 1.32)}
              fill="#CBD5E1"
              fontSize={capFont}
              fontFamily="'Plus Jakarta Sans', sans-serif"
            >
              {line}
            </text>
          ))}
        </g>
      ) : (
        captionLines[0] && (
          <text
            x={padX + frameW / 2}
            y={frameY + frameH + 36}
            textAnchor="middle"
            opacity={captionOpacity}
            fill="#CBD5E1"
            fontSize={capFont}
            fontFamily="'Plus Jakarta Sans', 'Hiragino Sans', sans-serif"
          >
            {captionLines[0]}
          </text>
        )
      )}
    </g>
  );
};

// ── 3. Document Zoom and Text Highlight ──────────────────────────────────────

const DocumentZoomSvg: React.FC<{
  scene: DocumentaryScene;
  progress: number;
  width: number;
  height: number;
  aspectRatio: DocumentaryAspectRatio;
  overlayCount: number;
  layoutMode: DocumentarySceneLayoutMode;
  region: SceneRegionRect;
  language: DocumentaryLanguage;
  resolvedImageUrl?: string;
  hasVideoBackdrop?: boolean;
}> = ({
  scene,
  progress,
  width,
  height,
  aspectRatio,
  overlayCount,
  layoutMode,
  language,
  resolvedImageUrl,
  hasVideoBackdrop,
}) => {
  const L = getDocumentaryTemplateFallbackLabels(language);
  const data = scene.documentZoomData || {
    documentTitle: scene.title,
    archiveRef: 'ARCHIVE · FOLIO',
    dateLabel: L.docDateLabel,
    excerptLines: [scene.narration],
    highlightText: scene.narration.slice(0, 60),
    annotation: L.docAnnotation,
  };

  const isDense = isDenseDetailScene(scene);
  const callouts = getSceneFocusCallouts(scene);
  const layout = getDocumentZoomSafeLayout(aspectRatio, overlayCount, layoutMode);
  const { sheetX, sheetY, sheetW, sheetH, innerPadX, innerPadTop, maxZoomScale, maxZoomShiftY } = layout;

  const p = easeOutCubic(progress);
  const zoomScale = isDense ? 1.0 : 1.0 + p * (maxZoomScale - 1.0);
  const zoomY = isDense ? 0 : -p * maxZoomShiftY;
  const highlightSweep = interpolate(progress, [0.22, 0.72], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });
  const noteOpacity = interpolate(progress, [0.4, 0.68], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const bodyFont = Math.round(Math.min(29, Math.max(18, sheetW * 0.022)));
  const titleFont = Math.round(Math.min(38, Math.max(22, sheetW * 0.03)));
  const contentWidth = sheetW - innerPadX * 2;
  const maxBodyChars = estimateCharsForWidth(contentWidth, bodyFont, 18);
  const headerRefText =
    wrapSvgLines(
      `${(data.archiveRef || 'ARCHIVE').toUpperCase()}${data.dateLabel ? ` · ${data.dateLabel}` : ''}`,
      estimateCharsForWidth(contentWidth, 19, 20),
      1,
    )[0] || 'ARCHIVE';
  const titleLines = wrapSvgLines(data.documentTitle, estimateCharsForWidth(contentWidth, titleFont, 14), 2);
  const dividerY = sheetY + innerPadTop + 44 + (titleLines.length > 1 ? Math.round(titleFont * 1.15) : 0);

  const highlightLower = (data.highlightText || '').trim().toLowerCase();
  const displayRows: Array<{ text: string; highlighted: boolean }> = [];
  for (const rawLine of data.excerptLines) {
    const wrapped = wrapSvgLines(rawLine, maxBodyChars, 3);
    const matchesRaw =
      highlightLower.length > 0 &&
      (rawLine.toLowerCase().includes(highlightLower) ||
        highlightLower.includes(rawLine.toLowerCase().slice(0, 18)));
    for (const wLine of wrapped) {
      const matchesLine =
        matchesRaw ||
        (highlightLower.length > 0 && wLine.toLowerCase().includes(highlightLower));
      displayRows.push({ text: wLine, highlighted: matchesLine });
    }
  }
  const rowStepY = Math.max(38, Math.round(bodyFont * 2.05));
  const maxVisibleRows = Math.max(2, Math.floor((sheetY + sheetH - 42 - (dividerY + 52)) / rowStepY));
  const visibleRows = displayRows.slice(0, maxVisibleRows);
  const rowStartY = dividerY + 56;

  const annotationLines = data.annotation
    ? wrapSvgLines(data.annotation, estimateCharsForWidth(sheetW - 96, 22, 24), 1)
    : [];
  const bgThumb = resolvedImageUrl || data.imageUrl;

  return (
    <g>
      <rect width={width} height={height} fill={hasVideoBackdrop ? 'rgba(22, 20, 18, 0.48)' : '#161412'} />

      <rect x={sheetX - 4} y={sheetY - 4} width={sheetW + 8} height={sheetH + 8} rx={14} fill="#0E0C0A" opacity={0.45} />
      <rect x={sheetX} y={sheetY} width={sheetW} height={sheetH} rx={12} fill="#F5EEDB" />
      <rect
        x={sheetX + 18}
        y={sheetY + 18}
        width={sheetW - 36}
        height={sheetH - 36}
        rx={6}
        fill="none"
        stroke="#C7B89B"
        strokeWidth={1.75}
      />

      <defs>
        <clipPath id={`doc-clip-${safeSvgId(scene.id)}`}>
          <rect x={sheetX + 26} y={sheetY + 26} width={sheetW - 52} height={sheetH - 52} rx={6} />
        </clipPath>
      </defs>

      <g clipPath={`url(#doc-clip-${safeSvgId(scene.id)})`}>
        {bgThumb && (
          <image
            href={bgThumb}
            x={sheetX + 26}
            y={sheetY + 26}
            width={sheetW - 52}
            height={sheetH - 52}
            preserveAspectRatio="xMidYMid slice"
            opacity={0.09}
          />
        )}
        <g
          transform={`translate(${sheetX + sheetW / 2}, ${sheetY + sheetH * 0.54 + zoomY}) scale(${zoomScale}) translate(${-(sheetX + sheetW / 2)}, ${-(sheetY + sheetH * 0.54)})`}
        >
          <text
            x={sheetX + innerPadX}
            y={sheetY + innerPadTop}
            fill="#78350F"
            fontSize={Math.max(15, Math.round(bodyFont * 0.72))}
            fontWeight={700}
            letterSpacing={1.8}
            fontFamily="'JetBrains Mono', monospace"
          >
            {headerRefText}
          </text>

          {titleLines.map((tLine, ti) => (
            <text
              key={ti}
              x={sheetX + innerPadX}
              y={sheetY + innerPadTop + 42 + ti * Math.round(titleFont * 1.15)}
              fill="#1C1917"
              fontSize={titleFont}
              fontWeight={700}
              fontFamily="Georgia, serif"
            >
              {tLine}
            </text>
          ))}

          <line
            x1={sheetX + innerPadX}
            y1={dividerY + 14}
            x2={sheetX + sheetW - innerPadX}
            y2={dividerY + 14}
            stroke="#D6C9AF"
            strokeWidth={2}
          />

          {visibleRows.map((row, idx) => {
            const lineY = rowStartY + idx * rowStepY;
            const hlWidth = contentWidth * highlightSweep;
            return (
              <g key={idx}>
                {row.highlighted && (
                  <rect
                    x={sheetX + innerPadX - 10}
                    y={lineY - Math.round(bodyFont * 1.12)}
                    width={Math.max(0, hlWidth + 20)}
                    height={Math.round(bodyFont * 1.52)}
                    rx={6}
                    fill="rgba(245, 158, 11, 0.34)"
                  />
                )}
                <text
                  x={sheetX + innerPadX}
                  y={lineY}
                  fill={row.highlighted ? '#1C1917' : '#3F3A32'}
                  fontSize={bodyFont}
                  fontWeight={row.highlighted ? 700 : 400}
                  fontFamily="Georgia, 'Times New Roman', serif"
                >
                  {row.text}
                </text>
              </g>
            );
          })}
        </g>
      </g>

      {annotationLines.length > 0 && (
        <g opacity={noteOpacity}>
          <rect
            x={sheetX + 24}
            y={sheetY + sheetH + 16}
            width={sheetW - 48}
            height={54}
            rx={10}
            fill="#27211B"
            stroke="#D97706"
            strokeOpacity={0.6}
            strokeWidth={1.5}
          />
          <text
            x={sheetX + sheetW / 2}
            y={sheetY + sheetH + 50}
            textAnchor="middle"
            fill="#FCD34D"
            fontSize={Math.max(16, Math.round(bodyFont * 0.82))}
            fontWeight={600}
            fontFamily="'Plus Jakarta Sans', sans-serif"
          >
            {annotationLines[0]}
          </text>
        </g>
      )}
    </g>
  );
};

// ── 4. Historical Quote Card ─────────────────────────────────────────────────

const HistoricalQuoteSvg: React.FC<{
  scene: DocumentaryScene;
  progress: number;
  width: number;
  height: number;
  region: SceneRegionRect;
  language: DocumentaryLanguage;
  hasVideoBackdrop?: boolean;
}> = ({ scene, progress, width, height, region, language, hasVideoBackdrop }) => {
  const L = getDocumentaryTemplateFallbackLabels(language);
  const data = scene.quoteCardData || {
    quote: scene.narration,
    author: L.quoteAuthor,
    roleOrContext: scene.title,
  };
  const cardX = region.x + 8;
  const cardY = region.y + 8;
  const cardW = region.w - 16;
  const cardH = region.h - 16;
  const cx = cardX + cardW / 2;

  const baseFont = Math.round(Math.min(52, Math.max(26, cardW * 0.036, cardH * 0.056)));
  const approxChars = estimateCharsForWidth(cardW - 120, baseFont, 16);
  const quoteLines = wrapSvgLines(data.quote, approxChars, 5);
  const fontSize = quoteLines.length >= 4 ? Math.round(baseFont * 0.86) : baseFont;
  const lineHeight = Math.round(fontSize * 1.35);
  const totalBlockH = quoteLines.length * lineHeight + 132;
  const startY = cardY + Math.max(88, Math.round((cardH - totalBlockH) / 2 + 36));

  const glyphOpacity = interpolate(progress, [0, 0.2], [0, 0.2], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const authorOpacity = interpolate(progress, [0.32, 0.62], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const authorText = wrapSvgLines(data.author, estimateCharsForWidth(cardW - 100, 28, 16), 1)[0] || data.author;
  const contextText =
    wrapSvgLines(
      `${data.roleOrContext}${data.yearLabel ? ` · ${data.yearLabel}` : ''}`,
      estimateCharsForWidth(cardW - 100, 22, 20),
      1,
    )[0] || '';

  return (
    <g>
      <rect width={width} height={height} fill={hasVideoBackdrop ? 'rgba(20, 24, 32, 0.42)' : '#141820'} />
      <rect
        x={cardX}
        y={cardY}
        width={cardW}
        height={cardH}
        rx={14}
        fill={hasVideoBackdrop ? 'rgba(26, 32, 44, 0.72)' : '#1A202C'}
        stroke="rgba(226, 232, 240, 0.16)"
        strokeWidth={1.75}
      />

      <text
        x={cardX + 36}
        y={cardY + Math.min(136, Math.round(cardH * 0.24))}
        fill="#F59E0B"
        opacity={glyphOpacity}
        fontSize={Math.round(Math.min(168, cardH * 0.26))}
        fontFamily="Georgia, serif"
      >
        “
      </text>

      {quoteLines.map((line, i) => {
        const lineStart = 0.06 + i * 0.08;
        const lineOpacity = interpolate(progress, [lineStart, lineStart + 0.18], [0, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        });
        const lineYOffset = interpolate(progress, [lineStart, lineStart + 0.2], [16, 0], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
          easing: Easing.out(Easing.cubic),
        });
        return (
          <text
            key={i}
            x={cx}
            y={startY + i * lineHeight + lineYOffset}
            textAnchor="middle"
            fill="#F8FAFC"
            opacity={lineOpacity}
            fontSize={fontSize}
            fontStyle="italic"
            fontFamily="Georgia, 'Times New Roman', serif"
          >
            {i === 0 ? `“${line}` : line}
            {i === quoteLines.length - 1 ? '”' : ''}
          </text>
        );
      })}

      <g opacity={authorOpacity}>
        <line
          x1={cx - 100}
          y1={Math.min(cardY + cardH - 96, startY + quoteLines.length * lineHeight + 14)}
          x2={cx + 100}
          y2={Math.min(cardY + cardH - 96, startY + quoteLines.length * lineHeight + 14)}
          stroke="#F59E0B"
          strokeWidth={3}
        />
        <text
          x={cx}
          y={Math.min(cardY + cardH - 54, startY + quoteLines.length * lineHeight + 60)}
          textAnchor="middle"
          fill="#FBBF24"
          fontSize={Math.max(20, Math.round(fontSize * 0.58))}
          fontWeight={700}
          fontFamily="'Plus Jakarta Sans', sans-serif"
        >
          {authorText}
        </text>
        {contextText && (
          <text
            x={cx}
            y={Math.min(cardY + cardH - 22, startY + quoteLines.length * lineHeight + 96)}
            textAnchor="middle"
            fill="#94A3B8"
            fontSize={Math.max(16, Math.round(fontSize * 0.44))}
            fontFamily="'Plus Jakarta Sans', sans-serif"
          >
            {contextText}
          </text>
        )}
      </g>
    </g>
  );
};

// ── 5. Timeline / Flowchart / Comparison Table ───────────────────────────────

const TimelineComparisonSvg: React.FC<{
  scene: DocumentaryScene;
  progress: number;
  width: number;
  height: number;
  region: SceneRegionRect;
  language: DocumentaryLanguage;
  hasVideoBackdrop?: boolean;
  selectedTarget?: DocumentaryPreviewTarget | null;
  onSelectTarget?: (target: DocumentaryPreviewTarget) => void;
}> = ({ scene, progress, width, height, region, language, hasVideoBackdrop, selectedTarget, onSelectTarget }) => {
  const L = getDocumentaryTemplateFallbackLabels(language);
  const data: TimelineComparisonPayload = scene.timelineComparisonData || {
    mode: 'timeline',
    heading: scene.title,
    items: L.timelineMilestones,
  };
  const items = data.items.slice(0, 5);
  const mode = data.mode || 'timeline';

  const padX = region.x + 16;
  const innerW = region.w - 32;
  const headerY = region.y + 42;
  const headingFont = Math.round(Math.min(44, Math.max(26, innerW * 0.032)));
  const headingLines = wrapSvgLines(data.heading, estimateCharsForWidth(innerW, headingFont, 16), 2);
  const headingShift = headingLines.length > 1 ? Math.round(headingFont * 1.15) : 0;
  const subheadingLine = data.subheading
    ? wrapSvgLines(data.subheading, estimateCharsForWidth(innerW, 21, 22), 1)[0] || ''
    : '';
  const bodyTopY = headerY + 72 + headingShift + (subheadingLine ? 34 : 0);

  const renderHeader = () => (
    <g>
      {headingLines.map((hLine, hi) => (
        <text
          key={hi}
          x={padX}
          y={headerY + hi * Math.round(headingFont * 1.15)}
          fill="#F8FAFC"
          fontSize={headingFont}
          fontWeight={700}
          fontFamily="Georgia, serif"
        >
          {hLine}
        </text>
      ))}
      {subheadingLine && (
        <text
          x={padX}
          y={headerY + 42 + headingShift}
          fill="#94A3B8"
          fontSize={Math.max(16, Math.round(headingFont * 0.52))}
          fontFamily="'Plus Jakarta Sans', sans-serif"
        >
          {subheadingLine}
        </text>
      )}
    </g>
  );

  if (mode === 'comparison') {
    const tableStartY = bodyTopY + 46;
    const availH = Math.max(160, region.y + region.h - tableStartY - 12);
    const rowH = Math.min(126, Math.floor(availH / Math.max(1, items.length)));
    const leftX = padX;
    const midX = padX + innerW * 0.32;
    const rightX = padX + innerW * 0.66;
    const cellFont = Math.max(15, Math.min(21, Math.round(innerW * 0.017)));
    const colChars = Math.max(10, Math.floor((innerW * 0.3) / (cellFont * 0.6)));

    return (
      <g>
        <rect width={width} height={height} fill={hasVideoBackdrop ? 'rgba(15, 23, 42, 0.5)' : '#0F172A'} />
        {renderHeader()}

        <rect x={padX} y={tableStartY - 46} width={innerW} height={42} rx={8} fill="#1E293B" />
        <text x={leftX + 16} y={tableStartY - 18} fill="#94A3B8" fontSize={cellFont - 1} fontWeight={700}>
          {L.comparisonMetricHeader}
        </text>
        <text x={midX + 16} y={tableStartY - 18} fill="#FBBF24" fontSize={cellFont - 1} fontWeight={700}>
          {wrapSvgLines(data.leftHeader || L.comparisonLeftHeader, colChars, 1)[0]}
        </text>
        <text x={rightX + 16} y={tableStartY - 18} fill="#38BDF8" fontSize={cellFont - 1} fontWeight={700}>
          {wrapSvgLines(data.rightHeader || L.comparisonRightHeader, colChars, 1)[0]}
        </text>

        {items.map((item, idx) => {
          const itemStart = 0.08 + idx * 0.11;
          const op = interpolate(progress, [itemStart, itemStart + 0.16], [0, 1], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          });
          const y = tableStartY + idx * rowH + 6;
          const isSel =
            selectedTarget?.kind === 'timeline-item' &&
            selectedTarget.sceneId === scene.id &&
            selectedTarget.index === idx;
          return (
            <g
              key={idx}
              opacity={op}
              style={onSelectTarget ? { cursor: 'pointer' } : undefined}
              data-doc-target={`timeline-item-${idx}`}
              onClick={
                onSelectTarget
                  ? (e) => {
                      e.stopPropagation();
                      onSelectTarget({ kind: 'timeline-item', sceneId: scene.id, index: idx });
                    }
                  : undefined
              }
            >
              <rect
                x={padX}
                y={y}
                width={innerW}
                height={Math.max(46, rowH - 10)}
                rx={8}
                fill={idx % 2 === 0 ? 'rgba(30, 41, 59, 0.68)' : 'rgba(30, 41, 59, 0.38)'}
                stroke={isSel ? '#38BDF8' : 'rgba(148, 163, 184, 0.2)'}
                strokeWidth={isSel ? 3.5 : 1}
                strokeDasharray={isSel ? '8 5' : undefined}
              />
              {wrapSvgLines(item.label, colChars, 2).map((l, li) => (
                <text key={li} x={leftX + 16} y={y + 30 + li * 24} fill="#F8FAFC" fontSize={cellFont} fontWeight={700}>
                  {l}
                </text>
              ))}
              {wrapSvgLines(item.detail, colChars, 2).map((l, li) => (
                <text key={li} x={midX + 16} y={y + 30 + li * 24} fill="#E2E8F0" fontSize={cellFont - 1}>
                  {l}
                </text>
              ))}
              {wrapSvgLines(item.subDetail || '—', colChars, 2).map((l, li) => (
                <text key={li} x={rightX + 16} y={y + 30 + li * 24} fill="#BAE6FD" fontSize={cellFont - 1}>
                  {l}
                </text>
              ))}
            </g>
          );
        })}
      </g>
    );
  }

  const canHorizontalFlow = mode === 'flowchart' && innerW >= 1020 && items.length <= 4;
  if (canHorizontalFlow) {
    const gap = 34;
    const boxW = Math.min(330, Math.floor((innerW - (items.length - 1) * gap) / items.length));
    const boxH = Math.min(340, Math.max(210, region.y + region.h - bodyTopY - 40));
    const totalW = items.length * boxW + (items.length - 1) * gap;
    const startX = padX + (innerW - totalW) / 2;
    const boxY = bodyTopY + Math.max(12, Math.floor((region.y + region.h - bodyTopY - boxH) / 2));

    return (
      <g>
        <rect width={width} height={height} fill={hasVideoBackdrop ? 'rgba(15, 23, 42, 0.5)' : '#0F172A'} />
        {renderHeader()}

        {items.map((item, idx) => {
          const itemStart = 0.08 + idx * 0.14;
          const op = interpolate(progress, [itemStart, itemStart + 0.18], [0, 1], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          });
          const bx = startX + idx * (boxW + gap);
          const stepTitle = wrapSvgLines(`0${idx + 1}. ${item.label}`, 18, 1)[0] || item.label;
          const isSel =
            selectedTarget?.kind === 'timeline-item' &&
            selectedTarget.sceneId === scene.id &&
            selectedTarget.index === idx;
          return (
            <g
              key={idx}
              opacity={op}
              style={onSelectTarget ? { cursor: 'pointer' } : undefined}
              data-doc-target={`timeline-item-${idx}`}
              onClick={
                onSelectTarget
                  ? (e) => {
                      e.stopPropagation();
                      onSelectTarget({ kind: 'timeline-item', sceneId: scene.id, index: idx });
                    }
                  : undefined
              }
            >
              <rect
                x={bx}
                y={boxY}
                width={boxW}
                height={boxH}
                rx={14}
                fill="#1E293B"
                stroke={isSel ? '#38BDF8' : '#F59E0B'}
                strokeOpacity={isSel ? 1 : 0.55}
                strokeWidth={isSel ? 4 : 2}
                strokeDasharray={isSel ? '8 5' : undefined}
              />
              <text
                x={bx + 20}
                y={boxY + 42}
                fill="#FBBF24"
                fontSize={19}
                fontWeight={700}
                fontFamily="'JetBrains Mono', monospace"
              >
                {stepTitle}
              </text>
              {wrapSvgLines(item.detail, Math.max(12, Math.floor((boxW - 40) / 13)), 4).map((l, li) => (
                <text key={li} x={bx + 20} y={boxY + 92 + li * 32} fill="#F8FAFC" fontSize={22} fontWeight={600}>
                  {l}
                </text>
              ))}
              {item.subDetail &&
                wrapSvgLines(item.subDetail, Math.max(14, Math.floor((boxW - 40) / 11)), 2).map((l, li) => (
                  <text key={li} x={bx + 20} y={boxY + boxH - 48 + li * 24} fill="#94A3B8" fontSize={17}>
                    {l}
                  </text>
                ))}
              {idx < items.length - 1 && (
                <line
                  x1={bx + boxW + 6}
                  y1={boxY + boxH / 2}
                  x2={bx + boxW + gap - 6}
                  y2={boxY + boxH / 2}
                  stroke="#F59E0B"
                  strokeWidth={4}
                  strokeDasharray="6 4"
                />
              )}
            </g>
          );
        })}
      </g>
    );
  }

  // Chronological Timeline / Vertical Flowchart inside region
  const spineProgress = interpolate(progress, [0.05, 0.78], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const spineX = padX + 26;
  const cardX = spineX + 34;
  const cardW = Math.max(220, padX + innerW - cardX);
  const availSpan = Math.max(160, region.y + region.h - bodyTopY - 24);
  const slotH = Math.floor(availSpan / Math.max(1, items.length));
  const cardH = Math.max(66, Math.min(134, slotH - 12));
  const topCenterY = bodyTopY + Math.round(cardH / 2);
  const stepY = items.length > 1 ? Math.floor((availSpan - cardH) / (items.length - 1)) : slotH;
  const spineLen = Math.max(40, (items.length - 1) * stepY);
  const detailFont = Math.max(17, Math.min(25, Math.round(cardH * 0.23)));

  return (
    <g>
      <rect width={width} height={height} fill={hasVideoBackdrop ? 'rgba(15, 23, 42, 0.5)' : '#0F172A'} />
      {renderHeader()}

      <line
        x1={spineX}
        y1={topCenterY}
        x2={spineX}
        y2={topCenterY + spineLen * spineProgress}
        stroke="#F59E0B"
        strokeWidth={4}
        strokeLinecap="round"
      />

      {items.map((item, idx) => {
        const cy = topCenterY + idx * stepY;
        const itemStart = 0.06 + idx * 0.13;
        const op = interpolate(progress, [itemStart, itemStart + 0.16], [0, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        });
        const cardTopY = cy - cardH / 2;
        const isSel =
          selectedTarget?.kind === 'timeline-item' &&
          selectedTarget.sceneId === scene.id &&
          selectedTarget.index === idx;
        return (
          <g
            key={idx}
            opacity={op}
            style={onSelectTarget ? { cursor: 'pointer' } : undefined}
            data-doc-target={`timeline-item-${idx}`}
            onClick={
              onSelectTarget
                ? (e) => {
                    e.stopPropagation();
                    onSelectTarget({ kind: 'timeline-item', sceneId: scene.id, index: idx });
                  }
                : undefined
            }
          >
            <circle cx={spineX} cy={cy} r={12} fill="#F59E0B" stroke="#0F172A" strokeWidth={3.5} />
            <rect
              x={cardX}
              y={cardTopY}
              width={cardW}
              height={cardH}
              rx={10}
              fill="#1E293B"
              stroke={isSel ? '#38BDF8' : 'rgba(148, 163, 184, 0.22)'}
              strokeWidth={isSel ? 3.5 : 1.5}
              strokeDasharray={isSel ? '8 5' : undefined}
            />
            <text
              x={cardX + 20}
              y={cardTopY + Math.round(cardH * 0.29)}
              fill="#FBBF24"
              fontSize={Math.max(14, Math.round(detailFont * 0.78))}
              fontWeight={700}
              fontFamily="'JetBrains Mono', monospace"
            >
              {wrapSvgLines(item.label, estimateCharsForWidth(cardW - 40, 18, 18), 1)[0] || item.label}
            </text>
            <text
              x={cardX + 20}
              y={cardTopY + Math.round(cardH * 0.62)}
              fill="#F8FAFC"
              fontSize={detailFont}
              fontWeight={700}
              fontFamily="'Plus Jakarta Sans', sans-serif"
            >
              {wrapSvgLines(item.detail, estimateCharsForWidth(cardW - 40, detailFont, 20), 1)[0] || item.detail}
            </text>
            {item.subDetail && cardH >= 96 && (
              <text
                x={cardX + 20}
                y={cardTopY + Math.round(cardH * 0.87)}
                fill="#CBD5E1"
                fontSize={Math.max(14, detailFont - 6)}
                fontFamily="'Plus Jakarta Sans', sans-serif"
              >
                {wrapSvgLines(item.subDetail, estimateCharsForWidth(cardW - 40, 17, 24), 1)[0] || item.subDetail}
              </text>
            )}
          </g>
        );
      })}
    </g>
  );
};

// ── 6. Animated 2D Schematic Diagram (with Node Collision Repulsion Solver) ──

const SchematicDiagramSvg: React.FC<{
  scene: DocumentaryScene;
  progress: number;
  width: number;
  height: number;
  region: SceneRegionRect;
  language: DocumentaryLanguage;
  hasVideoBackdrop?: boolean;
  selectedTarget?: DocumentaryPreviewTarget | null;
  onSelectTarget?: (target: DocumentaryPreviewTarget) => void;
}> = ({ scene, progress, width, height, region, language, hasVideoBackdrop, selectedTarget, onSelectTarget }) => {
  const L = getDocumentaryTemplateFallbackLabels(language);
  const data = scene.schematicDiagramData || {
    heading: scene.title,
    nodes: [
      { id: 'a', label: L.schematicNodes[0], x: 25, y: 50, kind: 'secondary' },
      { id: 'b', label: L.schematicNodes[1], x: 75, y: 50, kind: 'hub' },
    ],
    edges: [{ from: 'a', to: 'b', label: L.schematicEdges[0], animated: true }],
  };

  const headFont = Math.round(Math.min(42, Math.max(24, region.w * 0.028)));
  const areaX = region.x + 8;
  const areaY = region.y + (data.legendLabel ? 96 : 68);
  const areaW = Math.max(280, region.w - 16);
  const areaH = Math.max(240, region.y + region.h - areaY - 10);

  const boxW = Math.round(Math.min(264, Math.max(150, areaW * 0.23)));
  const boxH = Math.round(Math.min(110, Math.max(76, areaH * 0.18)));
  const minPx = areaX + boxW / 2 + 16;
  const maxPx = areaX + areaW - boxW / 2 - 16;
  const minPy = areaY + boxH / 2 + 16;
  const maxPy = areaY + areaH - boxH / 2 - 16;

  // Initial coordinate mapping + deterministic collision repulsion pass so nodes NEVER overlap
  const nodesArr = data.nodes.map((n) => {
    const rawPx = areaX + (Math.max(5, Math.min(95, n.x)) / 100) * areaW;
    const rawPy = areaY + (Math.max(10, Math.min(90, n.y)) / 100) * areaH;
    return {
      ...n,
      px: Math.max(minPx, Math.min(maxPx, rawPx)),
      py: Math.max(minPy, Math.min(maxPy, rawPy)),
    };
  });

  const minSepX = boxW + 24;
  const minSepY = boxH + 22;
  for (let iter = 0; iter < 8; iter++) {
    for (let i = 0; i < nodesArr.length; i++) {
      for (let j = i + 1; j < nodesArr.length; j++) {
        const a = nodesArr[i];
        const b = nodesArr[j];
        const dx = b.px - a.px;
        const dy = b.py - a.py;
        const overlapX = minSepX - Math.abs(dx);
        const overlapY = minSepY - Math.abs(dy);
        if (overlapX > 0 && overlapY > 0) {
          if (overlapX < overlapY) {
            const push = (overlapX / 2 + 2) * (dx >= 0 ? 1 : -1);
            a.px = Math.max(minPx, Math.min(maxPx, a.px - push));
            b.px = Math.max(minPx, Math.min(maxPx, b.px + push));
          } else {
            const push = (overlapY / 2 + 2) * (dy >= 0 ? 1 : -1);
            a.py = Math.max(minPy, Math.min(maxPy, a.py - push));
            b.py = Math.max(minPy, Math.min(maxPy, b.py + push));
          }
        }
      }
    }
  }

  const nodeMap = new Map(nodesArr.map((n) => [n.id, n]));
  const pulseOffset = (progress * 180) % 24;
  const headingLine = wrapSvgLines(data.heading, estimateCharsForWidth(areaW, headFont, 18), 1)[0] || data.heading;
  const legendLine = data.legendLabel
    ? wrapSvgLines(data.legendLabel, estimateCharsForWidth(areaW, 20, 22), 1)[0] || data.legendLabel
    : '';

  return (
    <g>
      <rect width={width} height={height} fill={hasVideoBackdrop ? 'rgba(9, 17, 30, 0.45)' : '#09111E'} />
      <rect
        x={areaX}
        y={areaY}
        width={areaW}
        height={areaH}
        rx={12}
        fill={hasVideoBackdrop ? 'rgba(13, 25, 43, 0.65)' : '#0D192B'}
        stroke="rgba(56, 189, 248, 0.25)"
        strokeWidth={2}
      />

      {Array.from({ length: 9 }).map((_, idx) => {
        const gx = areaX + ((idx + 1) / 10) * areaW;
        return (
          <line key={`gx-${idx}`} x1={gx} y1={areaY} x2={gx} y2={areaY + areaH} stroke="rgba(56, 189, 248, 0.08)" strokeWidth={1} />
        );
      })}
      {Array.from({ length: 6 }).map((_, idx) => {
        const gy = areaY + ((idx + 1) / 7) * areaH;
        return (
          <line key={`gy-${idx}`} x1={areaX} y1={gy} x2={areaX + areaW} y2={gy} stroke="rgba(56, 189, 248, 0.08)" strokeWidth={1} />
        );
      })}

      <text x={areaX} y={region.y + 42} fill="#F8FAFC" fontSize={headFont} fontWeight={700} fontFamily="Georgia, serif">
        {headingLine}
      </text>
      {legendLine && (
        <text x={areaX} y={region.y + 76} fill="#38BDF8" fontSize={19} fontFamily="'JetBrains Mono', monospace">
          {legendLine}
        </text>
      )}

      {data.edges.map((edge, idx) => {
        const from = nodeMap.get(edge.from);
        const to = nodeMap.get(edge.to);
        if (!from || !to) return null;
        const edgeOp = interpolate(progress, [0.08 + idx * 0.08, 0.25 + idx * 0.08], [0, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        });
        const tDot = (progress * 1.6 + idx * 0.25) % 1;
        const dotX = from.px + (to.px - from.px) * tDot;
        const dotY = from.py + (to.py - from.py) * tDot;
        const midX = (from.px + to.px) / 2;
        const midY = (from.py + to.py) / 2;
        const edgeText = edge.label ? wrapSvgLines(edge.label, 18, 1)[0] || '' : '';
        const pillW = Math.max(110, Math.min(230, Math.round(measureVisualWidth(edgeText) * 10.5 + 24)));

        return (
          <g key={idx} opacity={edgeOp}>
            <line
              x1={from.px}
              y1={from.py}
              x2={to.px}
              y2={to.py}
              stroke="#38BDF8"
              strokeWidth={3}
              strokeOpacity={0.65}
              strokeDasharray="12 12"
              strokeDashoffset={-pulseOffset}
            />
            {edge.animated !== false && <circle cx={dotX} cy={dotY} r={7} fill="#FBBF24" />}
            {edgeText && (
              <g>
                <rect
                  x={Math.max(areaX + 8, Math.min(areaX + areaW - pillW - 8, midX - pillW / 2))}
                  y={midY - 15}
                  width={pillW}
                  height={30}
                  rx={6}
                  fill="#09111E"
                  stroke="rgba(56, 189, 248, 0.4)"
                  strokeWidth={1}
                />
                <text
                  x={Math.max(areaX + pillW / 2 + 8, Math.min(areaX + areaW - pillW / 2 - 8, midX))}
                  y={midY + 5}
                  textAnchor="middle"
                  fill="#BAE6FD"
                  fontSize={16}
                  fontWeight={600}
                  fontFamily="'Plus Jakarta Sans', sans-serif"
                >
                  {edgeText}
                </text>
              </g>
            )}
          </g>
        );
      })}

      {nodesArr.map((node, idx) => {
        const nodeOp = interpolate(progress, [0.04 + idx * 0.08, 0.2 + idx * 0.08], [0, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        });
        const isHub = node.kind === 'hub';
        const isPrimary = node.kind === 'primary';
        const strokeColor = isHub ? '#F59E0B' : isPrimary ? '#10B981' : '#38BDF8';
        const nodeFont = Math.max(15, Math.min(21, Math.round(boxW * 0.085)));
        const nodeTitleLines = wrapSvgLines(node.label, estimateCharsForWidth(boxW - 22, nodeFont, 10), 2);
        const nodeSubLine = node.subLabel
          ? wrapSvgLines(node.subLabel, estimateCharsForWidth(boxW - 20, 15, 12), 1)[0] || ''
          : '';
        const isSel =
          selectedTarget?.kind === 'schematic-node' &&
          selectedTarget.sceneId === scene.id &&
          selectedTarget.index === idx;
        return (
          <g
            key={node.id}
            opacity={nodeOp}
            style={onSelectTarget ? { cursor: 'pointer' } : undefined}
            data-doc-target={`schematic-node-${idx}`}
            onClick={
              onSelectTarget
                ? (e) => {
                    e.stopPropagation();
                    onSelectTarget({ kind: 'schematic-node', sceneId: scene.id, index: idx });
                  }
                : undefined
            }
          >
            {isHub && (
              <rect
                x={node.px - boxW / 2 - 7}
                y={node.py - boxH / 2 - 7}
                width={boxW + 14}
                height={boxH + 14}
                rx={16}
                fill="none"
                stroke="#F59E0B"
                strokeOpacity={0.28 + 0.2 * Math.sin(progress * Math.PI * 4)}
                strokeWidth={2}
              />
            )}
            <rect
              x={node.px - boxW / 2}
              y={node.py - boxH / 2}
              width={boxW}
              height={boxH}
              rx={12}
              fill="#11223A"
              stroke={isSel ? '#FBBF24' : strokeColor}
              strokeWidth={isSel ? 4 : 2.5}
              strokeDasharray={isSel ? '8 5' : undefined}
            />
            {nodeTitleLines.map((nl, nli) => (
              <text
                key={nli}
                x={node.px}
                y={node.py - (nodeTitleLines.length > 1 ? 12 : nodeSubLine ? 4 : -6) + nli * 24}
                textAnchor="middle"
                fill="#F8FAFC"
                fontSize={nodeTitleLines.length > 1 ? nodeFont - 2 : nodeFont}
                fontWeight={700}
                fontFamily="'Plus Jakarta Sans', sans-serif"
              >
                {nl}
              </text>
            ))}
            {nodeSubLine && (
              <text
                x={node.px}
                y={node.py + (nodeTitleLines.length > 1 ? 30 : 26)}
                textAnchor="middle"
                fill="#94A3B8"
                fontSize={Math.max(13, nodeFont - 5)}
                fontFamily="'Plus Jakarta Sans', sans-serif"
              >
                {nodeSubLine}
              </text>
            )}
          </g>
        );
      })}
    </g>
  );
};

// ── 7. Structured Custom Primitives Layer (Responsive + Animated + Clip-safe) ─

const CustomPrimitivesLayer: React.FC<{
  primitives: DocumentaryCustomPrimitive[];
  region: SceneRegionRect;
  progress: number;
  sceneIdx: number;
  sceneId: string;
  selectedTarget?: DocumentaryPreviewTarget | null;
  onSelectTarget?: (target: DocumentaryPreviewTarget) => void;
}> = ({ primitives, region, progress, sceneIdx, sceneId, selectedTarget, onSelectTarget }) => {
  const sorted = [...primitives]
    .map((p, idx) => ({ p, idx }))
    .sort((a, b) => (a.p.layerOrder ?? a.idx) - (b.p.layerOrder ?? b.idx));

  return (
    <g>
      {sorted.map(({ p, idx }) => {
        const isSel =
          selectedTarget?.kind === 'primitive' &&
          selectedTarget.sceneId === sceneId &&
          selectedTarget.index === idx;
        const clickHandlers = onSelectTarget
          ? {
              style: { cursor: 'pointer' } as React.CSSProperties,
              'data-doc-target': `primitive-${idx}`,
              onClick: (e: React.MouseEvent) => {
                e.stopPropagation();
                onSelectTarget({ kind: 'primitive', sceneId, index: idx });
              },
            }
          : {};
        const anim = computeElementAnim(p.animation, progress, 0.04 + idx * 0.02);
        const isStage = p.coordSystem === 'stage';
        const sx = (v: number) => (isStage ? region.x + (v / 1920) * region.w : region.x + (v / 100) * region.w);
        const sy = (v: number) => (isStage ? region.y + (v / 1080) * region.h : region.y + (v / 100) * region.h);
        const sw = (v: number) => (isStage ? (v / 1920) * region.w : (v / 100) * region.w);
        const sh = (v: number) => (isStage ? (v / 1080) * region.h : (v / 100) * region.h);

        const x = sx(p.x);
        const y = sy(p.y);
        const w = sw(p.w ?? 24);
        const h = sh(p.h ?? 12);
        const op = (typeof p.opacity === 'number' ? p.opacity : 1) * anim.opacity;
        const rawScale =
          p.pptxShapeName || isStage
            ? Math.max(0.45, region.h / 1080)
            : Math.max(0.72, Math.min(1.15, Math.min(region.w / 1200, region.h / 800)));
        const fontSize = Math.round(Math.max(11, (p.fontSize ?? 26) * rawScale));

        const isBoxedText =
          p.shape === 'text' &&
          Boolean(
            p.pptxShapeName ||
              p.verticalAlign ||
              (typeof p.h === 'number' && typeof p.w === 'number' && (p.h >= 6 || String(p.text || '').includes('\n'))),
          );
        const centerX =
          p.shape === 'circle' || p.shape === 'ellipse' || (p.shape === 'text' && !isBoxedText)
            ? x
            : x + w / 2;
        const centerY =
          p.shape === 'circle' || p.shape === 'ellipse' || (p.shape === 'text' && !isBoxedText)
            ? y
            : y + h / 2;
        const rotPart =
          typeof p.rotation === 'number' && Math.abs(p.rotation) > 0.2
            ? ` rotate(${p.rotation}, ${centerX}, ${centerY})`
            : '';
        const transform = `translate(${anim.dx}, ${anim.dy}) translate(${centerX}, ${centerY}) scale(${anim.scale})${rotPart} translate(${-centerX}, ${-centerY})`;
        const strokeColor = isSel ? '#38BDF8' : anim.isHighlighted ? '#FBBF24' : p.stroke || 'none';
        const strokeW = isSel ? 3.5 : anim.isHighlighted ? Math.max(3, (p.lineWidth || 2) + 1.5) : p.lineWidth || 2;
        const sid = safeSvgId(sceneId);
        const gradId = `prim-grad-${sid}-${idx}`;
        const hasGrad = Boolean(p.backgroundGradient?.from && p.backgroundGradient?.to);
        const resolvedFill = hasGrad ? `url(#${gradId})` : p.fill || 'rgba(15, 23, 42, 0.9)';
        const gradAngleRad = (((p.backgroundGradient?.angle ?? 135) - 90) * Math.PI) / 180;
        const gx2 = (0.5 + 0.5 * Math.cos(gradAngleRad)).toFixed(3);
        const gy2 = (0.5 + 0.5 * Math.sin(gradAngleRad)).toFixed(3);
        const gx1 = (1 - Number(gx2)).toFixed(3);
        const gy1 = (1 - Number(gy2)).toFixed(3);

        if (p.shape === 'image') {
          const imgHref = p.imageUrl;
          const rx = Math.max(0, p.cornerRadius ?? p.radius ?? 0);
          const clipId = `prim-img-clip-${sid}-${idx}`;
          if (!imgHref) {
            return (
              <g key={p.id || idx} opacity={op} transform={transform} {...clickHandlers}>
                <rect
                  x={x}
                  y={y}
                  width={w}
                  height={h}
                  rx={rx}
                  fill="rgba(148, 163, 184, 0.14)"
                  stroke={isSel ? '#38BDF8' : 'rgba(148, 163, 184, 0.45)'}
                  strokeWidth={isSel ? 3 : 1.5}
                  strokeDasharray="6 4"
                />
              </g>
            );
          }
          return (
            <g key={p.id || idx} opacity={op} transform={transform} {...clickHandlers}>
              {rx > 0 && (
                <defs>
                  <clipPath id={clipId}>
                    <rect x={x} y={y} width={w} height={h} rx={rx} />
                  </clipPath>
                </defs>
              )}
              <image
                href={imgHref}
                x={x}
                y={y}
                width={w}
                height={h}
                preserveAspectRatio={p.imageFit === 'cover' ? 'xMidYMid slice' : 'xMidYMid meet'}
                clipPath={rx > 0 ? `url(#${clipId})` : undefined}
              />
              {(isSel || (p.stroke && p.stroke !== 'none')) && (
                <rect
                  x={x}
                  y={y}
                  width={w}
                  height={h}
                  rx={rx}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={strokeW}
                  strokeDasharray={isSel ? '8 5' : p.dashArray}
                />
              )}
            </g>
          );
        }

        if (p.shape === 'rect' || p.shape === 'pill' || p.shape === 'card') {
          const rx = p.shape === 'pill' ? h / 2 : p.cornerRadius ?? p.radius ?? 14;
          const padX = p.pptxShapeName ? Math.min(14, Math.max(6, Math.round(w * 0.04))) : 18;
          const padY = p.pptxShapeName ? 6 : 10;
          const innerW = Math.max(40, w - padX * 2);
          const availH = Math.max(18, h - padY * 2);
          const maxBoxLines = p.maxLines || (p.pptxShapeName ? 12 : 4);

          let fitFont = fontSize;
          let fitSubFont = Math.max(10, Math.round(fitFont * 0.72));
          let cardTitleLines = p.text
            ? wrapSvgLines(p.text, estimateCharsForWidth(innerW, fitFont, 6), maxBoxLines)
            : [];
          let cardSubLines = p.subText
            ? wrapSvgLines(p.subText, estimateCharsForWidth(innerW, fitSubFont, 8), 4)
            : [];

          while (fitFont > 11 && (cardTitleLines.length > 0 || cardSubLines.length > 0)) {
            const estH =
              cardTitleLines.length * Math.round(fitFont * 1.2) +
              (cardSubLines.length > 0 ? 6 + cardSubLines.length * Math.round(fitSubFont * 1.22) : 0);
            if (estH <= availH) break;
            fitFont -= 1;
            fitSubFont = Math.max(10, Math.round(fitFont * 0.72));
            cardTitleLines = p.text
              ? wrapSvgLines(p.text, estimateCharsForWidth(innerW, fitFont, 6), maxBoxLines)
              : [];
            cardSubLines = p.subText
              ? wrapSvgLines(p.subText, estimateCharsForWidth(innerW, fitSubFont, 8), 4)
              : [];
          }

          const fillBase = p.fill || 'rgba(15, 23, 42, 0.9)';
          const textFill =
            p.textColor ||
            (p.shape === 'pill'
              ? '#FFFFFF'
              : hasGrad
                ? isHexColorDark(p.backgroundGradient?.from)
                  ? '#F8FAFC'
                  : '#0F172A'
                : isHexColorDark(fillBase)
                  ? '#F8FAFC'
                  : '#0F172A');
          const subTextFill = p.textColor
            ? p.textColor
            : isHexColorDark(hasGrad ? p.backgroundGradient?.from : fillBase)
              ? '#CBD5E1'
              : '#475569';
          const lineStep = Math.round(fitFont * 1.2);
          const subStep = Math.round(fitSubFont * 1.22);
          const totalTextH =
            cardTitleLines.length * lineStep +
            (cardSubLines.length > 0 ? 6 + cardSubLines.length * subStep : 0);
          let titleStartY = y + Math.max(fitFont * 0.9, padY + fitFont * 0.85);
          if (p.verticalAlign === 'middle') {
            titleStartY = y + Math.max(fitFont * 0.85, (h - totalTextH) / 2 + fitFont * 0.85);
          } else if (p.verticalAlign === 'bottom') {
            titleStartY = y + Math.max(fitFont * 0.85, h - padY - totalTextH + fitFont * 0.85);
          }
          const textX =
            p.align === 'center' ? x + w / 2 : p.align === 'right' ? x + w - padX : x + padX;
          const anchor = p.align === 'center' ? 'middle' : p.align === 'right' ? 'end' : 'start';
          const boxClipId = `prim-box-clip-${sid}-${idx}`;

          return (
            <g key={p.id || idx} opacity={op} transform={transform} {...clickHandlers}>
              <defs>
                {hasGrad && (
                  <linearGradient id={gradId} x1={gx1} y1={gy1} x2={gx2} y2={gy2}>
                    <stop offset="0%" stopColor={p.backgroundGradient!.from} />
                    <stop offset="100%" stopColor={p.backgroundGradient!.to} />
                  </linearGradient>
                )}
                <clipPath id={boxClipId}>
                  <rect x={x} y={y} width={w} height={h} rx={rx} />
                </clipPath>
              </defs>
              <rect
                x={x}
                y={y}
                width={w}
                height={h}
                rx={rx}
                fill={resolvedFill}
                stroke={strokeColor === 'none' && p.shape === 'card' ? 'rgba(56, 189, 248, 0.45)' : strokeColor}
                strokeWidth={strokeW}
                strokeDasharray={isSel ? '8 5' : p.dashArray}
              />
              <g clipPath={`url(#${boxClipId})`}>
                {cardTitleLines.map((tl, ti) => (
                  <text
                    key={ti}
                    x={textX}
                    y={titleStartY + ti * lineStep}
                    textAnchor={anchor}
                    fill={textFill}
                    fontSize={fitFont}
                    fontWeight={p.fontWeight || 700}
                    fontStyle={p.fontStyle || 'normal'}
                    fontFamily={p.fontFamily || "'Plus Jakarta Sans', sans-serif"}
                  >
                    {tl}
                  </text>
                ))}
                {cardSubLines.map((sl, si) => (
                  <text
                    key={si}
                    x={textX}
                    y={titleStartY + cardTitleLines.length * lineStep + 6 + si * subStep}
                    textAnchor={anchor}
                    fill={subTextFill}
                    fontSize={fitSubFont}
                    fontStyle={p.fontStyle || 'normal'}
                    fontFamily={p.fontFamily || "'Plus Jakarta Sans', sans-serif"}
                  >
                    {sl}
                  </text>
                ))}
              </g>
            </g>
          );
        }

        if (p.shape === 'badge') {
          const badgeText = wrapSvgLines(p.text || 'DATA', 24, 1)[0] || 'DATA';
          const badgeW = p.w ? w : Math.max(96, Math.round(measureVisualWidth(badgeText) * fontSize * 0.62 + 28));
          const badgeH = p.h ? h : Math.max(32, fontSize + 14);
          return (
            <g key={p.id || idx} opacity={op} transform={transform} {...clickHandlers}>
              <rect
                x={x}
                y={y}
                width={badgeW}
                height={badgeH}
                rx={p.cornerRadius ?? p.radius ?? badgeH / 2}
                fill={p.fill || '#2563EB'}
                stroke={strokeColor}
                strokeWidth={strokeW}
                strokeDasharray={isSel ? '8 5' : p.dashArray}
              />
              <text
                x={x + badgeW / 2}
                y={y + badgeH / 2 + fontSize * 0.34}
                textAnchor="middle"
                fill={p.textColor || '#FFFFFF'}
                fontSize={fontSize}
                fontWeight={p.fontWeight || 700}
                fontStyle={p.fontStyle || 'normal'}
                fontFamily={p.fontFamily || "'JetBrains Mono', monospace"}
              >
                {badgeText}
              </text>
            </g>
          );
        }

        if (p.shape === 'progress') {
          const pct = Math.max(0, Math.min(100, p.progressPercent ?? 70)) * anim.drawFactor;
          const barH = Math.max(14, h);
          return (
            <g key={p.id || idx} opacity={op} transform={transform} {...clickHandlers}>
              {p.text && (
                <text x={x} y={y - 8} fill={p.textColor || '#E2E8F0'} fontSize={Math.max(14, fontSize * 0.78)} fontWeight={600}>
                  {p.text}
                </text>
              )}
              <rect x={x} y={y} width={w} height={barH} rx={barH / 2} fill="rgba(148,163,184,0.22)" />
              <rect x={x} y={y} width={Math.max(barH, (w * pct) / 100)} height={barH} rx={barH / 2} fill={p.fill || '#38BDF8'} />
            </g>
          );
        }

        if (p.shape === 'circle') {
          const r = sw(p.r ?? 6);
          const circleFill = hasGrad ? `url(#${gradId})` : p.fill || 'rgba(56,189,248,0.18)';
          const textFill = p.textColor || (isHexColorDark(p.fill) ? '#F8FAFC' : '#0F172A');
          return (
            <g key={p.id || idx} opacity={op} transform={transform} {...clickHandlers}>
              {hasGrad && (
                <defs>
                  <linearGradient id={gradId} x1={gx1} y1={gy1} x2={gx2} y2={gy2}>
                    <stop offset="0%" stopColor={p.backgroundGradient!.from} />
                    <stop offset="100%" stopColor={p.backgroundGradient!.to} />
                  </linearGradient>
                </defs>
              )}
              <circle cx={x} cy={y} r={r} fill={circleFill} stroke={strokeColor} strokeWidth={strokeW} strokeDasharray={isSel ? '8 5' : p.dashArray} />
              {p.text && (
                <text x={x} y={y + fontSize * 0.34} textAnchor="middle" fill={textFill} fontSize={fontSize} fontWeight={p.fontWeight || 700} fontStyle={p.fontStyle || 'normal'}>
                  {wrapSvgLines(p.text, Math.max(6, Math.floor((r * 1.7) / (fontSize * 0.6))), 1)[0]}
                </text>
              )}
            </g>
          );
        }

        if (p.shape === 'ellipse') {
          return (
            <g key={p.id || idx} opacity={op} transform={transform} {...clickHandlers}>
              {hasGrad && (
                <defs>
                  <linearGradient id={gradId} x1={gx1} y1={gy1} x2={gx2} y2={gy2}>
                    <stop offset="0%" stopColor={p.backgroundGradient!.from} />
                    <stop offset="100%" stopColor={p.backgroundGradient!.to} />
                  </linearGradient>
                </defs>
              )}
              <ellipse
                cx={x}
                cy={y}
                rx={sw(p.rx ?? 10)}
                ry={sh(p.ry ?? 6)}
                fill={hasGrad ? `url(#${gradId})` : p.fill || 'rgba(56,189,248,0.16)'}
                stroke={strokeColor}
                strokeWidth={strokeW}
                strokeDasharray={isSel ? '8 5' : p.dashArray}
              />
            </g>
          );
        }

        if (p.shape === 'line' || p.shape === 'arrow') {
          let ax1 = x;
          let ay1 = y;
          let ax2 = typeof p.x2 === 'number' ? sx(p.x2) : x + sw(p.w ?? 12);
          let ay2 = typeof p.y2 === 'number' ? sy(p.y2) : y;
          if (typeof p.x2 !== 'number' && typeof p.y2 !== 'number' && p.arrowDirection) {
            if (p.arrowDirection === 'left') {
              ax1 = x + w;
              ax2 = x;
              ay1 = y + h / 2;
              ay2 = y + h / 2;
            } else if (p.arrowDirection === 'down') {
              ax1 = x + w / 2;
              ax2 = x + w / 2;
              ay1 = y;
              ay2 = y + h;
            } else if (p.arrowDirection === 'up') {
              ax1 = x + w / 2;
              ax2 = x + w / 2;
              ay1 = y + h;
              ay2 = y;
            } else {
              ax1 = x;
              ax2 = x + w;
              ay1 = y + h / 2;
              ay2 = y + h / 2;
            }
          }
          const curX2 = ax1 + (ax2 - ax1) * anim.drawFactor;
          const curY2 = ay1 + (ay2 - ay1) * anim.drawFactor;
          const markerId = `prim-arrow-${sid}-${idx}`;
          const lineStroke = isSel ? '#38BDF8' : anim.isHighlighted ? '#FBBF24' : p.stroke || p.fill || '#F59E0B';
          return (
            <g key={p.id || idx} opacity={op} transform={transform} {...clickHandlers}>
              {p.shape === 'arrow' && (
                <defs>
                  <marker id={markerId} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1 L 10 5 L 0 9 z" fill={lineStroke} />
                  </marker>
                </defs>
              )}
              <line
                x1={ax1}
                y1={ay1}
                x2={curX2}
                y2={curY2}
                stroke={lineStroke}
                strokeWidth={strokeW || 3.5}
                strokeDasharray={isSel ? '8 5' : p.dashArray}
                strokeLinecap="round"
                markerEnd={p.shape === 'arrow' ? `url(#${markerId})` : undefined}
              />
            </g>
          );
        }

        if (p.shape === 'polygon' && Array.isArray(p.points) && p.points.length >= 3) {
          const pts = p.points.map(([px, py]) => `${sx(px)},${sy(py)}`).join(' ');
          return (
            <polygon
              key={p.id || idx}
              points={pts}
              fill={p.fill || '#F59E0B'}
              stroke={strokeColor}
              strokeWidth={strokeW}
              strokeDasharray={isSel ? '8 5' : p.dashArray}
              opacity={op}
              transform={transform}
              {...clickHandlers}
            />
          );
        }

        if (p.shape === 'text' && p.text) {
          const anchor = p.align === 'left' ? 'start' : p.align === 'right' ? 'end' : 'middle';
          const textW = p.w ? w : region.w * 0.72;
          const padX = isBoxedText ? 8 : 0;
          const maxTBoxLines = p.maxLines || (isBoxedText ? 12 : 4);
          let fitTextFont = fontSize;
          let lines = wrapSvgLines(
            p.text,
            estimateCharsForWidth(Math.max(54, textW - padX * 2), fitTextFont, 6),
            maxTBoxLines,
          );
          if (isBoxedText && typeof p.h === 'number' && h > 14) {
            while (fitTextFont > 11 && lines.length * Math.round(fitTextFont * 1.22) > h - 4) {
              fitTextFont -= 1;
              lines = wrapSvgLines(
                p.text,
                estimateCharsForWidth(Math.max(54, textW - padX * 2), fitTextFont, 6),
                maxTBoxLines,
              );
            }
          }
          const lineStep = Math.round(fitTextFont * 1.22);
          const blockH = lines.length * lineStep;

          if (isBoxedText) {
            const tx =
              p.align === 'left'
                ? x + 8
                : p.align === 'right'
                  ? x + textW - 8
                  : x + textW / 2;
            const boxH = p.pptxShapeName && typeof p.h === 'number' ? h : Math.max(h, blockH + 10);
            let topBaselineY = y + fitTextFont * 0.9 + 2;
            if (p.verticalAlign === 'middle') {
              topBaselineY = y + Math.max(fitTextFont * 0.85, (boxH - blockH) / 2 + fitTextFont * 0.82);
            } else if (p.verticalAlign === 'bottom') {
              topBaselineY = y + Math.max(fitTextFont * 0.85, boxH - blockH + fitTextFont * 0.82 - 4);
            }
            const textClipId = `prim-txt-clip-${sid}-${idx}`;
            return (
              <g key={p.id || idx} opacity={op} transform={transform} {...clickHandlers}>
                <defs>
                  <clipPath id={textClipId}>
                    <rect x={x} y={y} width={textW} height={boxH} rx={4} />
                  </clipPath>
                </defs>
                {isSel && (
                  <rect
                    x={x}
                    y={y}
                    width={textW}
                    height={boxH}
                    rx={6}
                    fill="rgba(56,189,248,0.08)"
                    stroke="#38BDF8"
                    strokeWidth={2}
                    strokeDasharray="6 4"
                  />
                )}
                <g clipPath={`url(#${textClipId})`}>
                  {lines.map((ln, li) => (
                    <text
                      key={li}
                      x={tx}
                      y={topBaselineY + li * lineStep}
                      textAnchor={anchor}
                      fill={p.textColor || p.fill || '#F8FAFC'}
                      fontSize={fitTextFont}
                      fontWeight={p.fontWeight || 700}
                      fontStyle={p.fontStyle || 'normal'}
                      fontFamily={p.fontFamily || "'Plus Jakarta Sans', sans-serif"}
                    >
                      {ln}
                    </text>
                  ))}
                </g>
              </g>
            );
          }

          return (
            <g key={p.id || idx} opacity={op} transform={transform} {...clickHandlers}>
              {isSel && (
                <rect
                  x={anchor === 'middle' ? x - textW / 2 : anchor === 'end' ? x - textW : x - 6}
                  y={y - fontSize}
                  width={textW}
                  height={lines.length * Math.round(fontSize * 1.28) + 12}
                  rx={6}
                  fill="rgba(56,189,248,0.08)"
                  stroke="#38BDF8"
                  strokeWidth={2}
                  strokeDasharray="6 4"
                />
              )}
              {lines.map((ln, li) => (
                <text
                  key={li}
                  x={x}
                  y={y + li * Math.round(fontSize * 1.28)}
                  textAnchor={anchor}
                  fill={p.textColor || p.fill || '#F8FAFC'}
                  fontSize={fontSize}
                  fontWeight={p.fontWeight || 700}
                  fontStyle={p.fontStyle || 'normal'}
                  fontFamily={p.fontFamily || "'Plus Jakarta Sans', sans-serif"}
                >
                  {ln}
                </text>
              ))}
            </g>
          );
        }
        return null;
      })}
    </g>
  );
};

// ── 8. Custom Composition Scene Background & Header ──────────────────────────

const CustomCompositionSvg: React.FC<{
  scene: DocumentaryScene;
  progress: number;
  width: number;
  height: number;
  region: SceneRegionRect;
  resolvedImageUrl?: string;
  hasVideoBackdrop?: boolean;
  selectedTarget?: DocumentaryPreviewTarget | null;
  onSelectTarget?: (target: DocumentaryPreviewTarget) => void;
}> = ({ scene, progress, width, height, region, resolvedImageUrl, hasVideoBackdrop, selectedTarget, onSelectTarget }) => {
  const data = scene.customCompositionData || {};
  const accent = data.accentColor || '#38BDF8';
  const imgSrc = resolvedImageUrl || data.imageUrl || scene.imageUrl;
  const heading = data.heading || scene.title;
  const hasPrimitives = Array.isArray(scene.customPrimitives) && scene.customPrimitives.length > 0;
  const callouts = getSceneFocusCallouts(scene);
  const isDense = isDenseDetailScene(scene);
  const isPptxNative = Boolean(data.pptxNativeSlide || scene.pptxNativeSlide || scene.pptxSlideId);
  const primitivesHasOwnHeading =
    hasPrimitives &&
    Boolean(
      scene.customPrimitives?.some(
        (p) =>
          p.shape === 'text' &&
          ((p.coordSystem === 'stage' ? p.y <= region.y + 120 : p.y <= 18) ||
            (heading && (p.text || '').toLowerCase().includes(heading.toLowerCase()))),
      ),
    );
  const showDefaultHeader = !isPptxNative && !isDense && Boolean(heading) && !primitivesHasOwnHeading;
  const headerReserveH = showDefaultHeader ? (data.subheading ? 104 : 68) : 0;
  const primitivesRegion: SceneRegionRect =
    headerReserveH > 0
      ? {
          x: region.x,
          y: region.y + headerReserveH,
          w: region.w,
          h: Math.max(160, region.h - headerReserveH),
        }
      : region;

  const bgGrad = data.backgroundGradient;
  const bgFrom = bgGrad?.from || data.backgroundColor || (isPptxNative ? '#FFFFFF' : '#0D1322');
  const bgTo = bgGrad?.to || (isPptxNative ? data.backgroundColor || '#FFFFFF' : '#090D16');
  const bgAngleRad = (((bgGrad?.angle ?? 135) - 90) * Math.PI) / 180;
  const bgX2 = (0.5 + 0.5 * Math.cos(bgAngleRad)).toFixed(3);
  const bgY2 = (0.5 + 0.5 * Math.sin(bgAngleRad)).toFixed(3);
  const bgX1 = (1 - Number(bgX2)).toFixed(3);
  const bgY1 = (1 - Number(bgY2)).toFixed(3);

  const customBgId = `custom-comp-bg-${safeSvgId(scene.id)}`;
  return (
    <g>
      {bgGrad || !isPptxNative ? (
        <>
          <defs>
            <linearGradient id={customBgId} x1={bgX1} y1={bgY1} x2={bgX2} y2={bgY2}>
              <stop offset="0%" stopColor={bgFrom} stopOpacity={hasVideoBackdrop ? 0.45 : 1} />
              <stop offset="100%" stopColor={bgTo} stopOpacity={hasVideoBackdrop ? 0.65 : 1} />
            </linearGradient>
          </defs>
          <rect width={width} height={height} fill={`url(#${customBgId})`} />
        </>
      ) : !hasVideoBackdrop ? (
        <rect
          width={width}
          height={height}
          fill={data.backgroundColor || '#FFFFFF'}
          opacity={1}
        />
      ) : null}

      {imgSrc && !hasVideoBackdrop && (
        <image
          href={imgSrc}
          x={region.x}
          y={region.y}
          width={region.w}
          height={region.h}
          preserveAspectRatio={isDense || data.imageFit === 'contain' || scene.imageFit === 'contain' ? 'xMidYMid meet' : 'xMidYMid slice'}
          opacity={isDense || isPptxNative ? 1 : hasPrimitives ? 0.16 : 0.34}
        />
      )}

      {/* Subtle architectural frame around custom primary region (omitted on native PPTX slides so slides stay 1:1 clean) */}
      {!isPptxNative && (
        <rect
          x={region.x}
          y={region.y}
          width={region.w}
          height={region.h}
          rx={14}
          fill={isDense ? 'none' : imgSrc ? 'rgba(9, 13, 22, 0.48)' : 'rgba(15, 23, 42, 0.36)'}
          stroke="rgba(148, 163, 184, 0.18)"
          strokeWidth={1.5}
        />
      )}

      {showDefaultHeader && heading && (
        <g opacity={easeOutCubic(progress / 0.25)}>
          <text
            x={region.x + 28}
            y={region.y + 46}
            fill={accent}
            fontSize={Math.max(22, Math.round(region.w * 0.028))}
            fontWeight={700}
            fontFamily="Georgia, serif"
          >
            {wrapSvgLines(heading, estimateCharsForWidth(region.w - 56, 28, 16), 2)[0]}
          </text>
          {data.subheading && (
            <text
              x={region.x + 28}
              y={region.y + 82}
              fill="#CBD5E1"
              fontSize={19}
              fontFamily="'Plus Jakarta Sans', sans-serif"
            >
              {wrapSvgLines(data.subheading, estimateCharsForWidth(region.w - 56, 19, 20), 1)[0]}
            </text>
          )}
        </g>
      )}

      {callouts.length > 0 && (
        <FocusCalloutsLayer
          callouts={callouts}
          frameX={region.x}
          frameY={region.y}
          frameW={region.w}
          frameH={region.h}
          progress={progress}
          sceneIdx={scene.index}
          sceneId={scene.id}
          selectedTarget={selectedTarget}
          onSelectTarget={onSelectTarget}
        />
      )}

      {hasPrimitives && scene.customPrimitives && (!isDense || isPptxNative) && (
        <CustomPrimitivesLayer
          primitives={scene.customPrimitives}
          region={primitivesRegion}
          progress={progress}
          sceneIdx={scene.index}
          sceneId={scene.id}
          selectedTarget={selectedTarget}
          onSelectTarget={onSelectTarget}
        />
      )}
    </g>
  );
};

// ── 9. Bootstrap 5 / Modern CSS / Custom Studio Component Overlay ────────────

function renderCustomPrimitivesGroup(
  primitives: VectorPrimitive[],
  cardX: number,
  cardY: number,
  cardW: number,
  cardH: number,
): React.ReactNode {
  const scale = Math.min(cardW / 760, cardH / 310);
  const cx = cardX + cardW / 2;
  const cy = cardY + cardH / 2;
  return (
    <g transform={`translate(${cx}, ${cy}) scale(${scale})`}>
      {primitives.map((p, idx) => {
        const op = typeof p.opacity === 'number' ? p.opacity : 1;
        if (p.shape === 'rect' || p.shape === 'pill') {
          const rx = p.shape === 'pill' ? (p.h || 40) / 2 : p.radius ?? 16;
          return (
            <rect
              key={idx}
              x={p.x || 0}
              y={p.y || 0}
              width={p.w || 100}
              height={p.h || 40}
              rx={rx}
              fill={p.fill || 'transparent'}
              stroke={p.stroke || 'none'}
              strokeWidth={p.lineWidth || 2}
              opacity={op}
            />
          );
        }
        if (p.shape === 'circle') {
          return (
            <circle
              key={idx}
              cx={p.x || 0}
              cy={p.y || 0}
              r={p.r || 24}
              fill={p.fill || 'transparent'}
              stroke={p.stroke || 'none'}
              strokeWidth={p.lineWidth || 2}
              opacity={op}
            />
          );
        }
        if (p.shape === 'ellipse') {
          return (
            <ellipse
              key={idx}
              cx={p.x || 0}
              cy={p.y || 0}
              rx={p.rx || 40}
              ry={p.ry || 20}
              fill={p.fill || 'transparent'}
              stroke={p.stroke || 'none'}
              strokeWidth={p.lineWidth || 2}
              opacity={op}
            />
          );
        }
        if (p.shape === 'line' || p.shape === 'arrow') {
          return (
            <line
              key={idx}
              x1={p.x || 0}
              y1={p.y || 0}
              x2={p.x2 ?? 40}
              y2={p.y2 ?? 0}
              stroke={p.stroke || '#38BDF8'}
              strokeWidth={p.lineWidth || 4}
              strokeLinecap="round"
              opacity={op}
            />
          );
        }
        if (p.shape === 'polygon' && Array.isArray(p.points) && p.points.length >= 3) {
          return (
            <polygon
              key={idx}
              points={p.points.map((pt) => `${pt[0]},${pt[1]}`).join(' ')}
              fill={p.fill || '#F59E0B'}
              stroke={p.stroke || 'none'}
              strokeWidth={p.lineWidth || 2}
              opacity={op}
            />
          );
        }
        if (p.shape === 'text' && p.text) {
          const anchor = p.align === 'left' ? 'start' : p.align === 'right' ? 'end' : 'middle';
          return (
            <text
              key={idx}
              x={p.x || 0}
              y={p.y || 0}
              textAnchor={anchor}
              fill={p.fill || '#0F172A'}
              fontSize={p.fontSize || 28}
              fontWeight={p.fontWeight || 700}
              fontFamily="'Plus Jakarta Sans', sans-serif"
              opacity={op}
            >
              {p.text}
            </text>
          );
        }
        return null;
      })}
    </g>
  );
}

const ComponentOverlaySvg: React.FC<{
  overlay: DocumentaryComponentOverlay;
  slot: SceneRegionRect;
  progress: number;
  slotIdx: number;
  sceneIdx: number;
  sceneId: string;
  origIndex: number;
  isSelected?: boolean;
  onSelect?: (target: DocumentaryPreviewTarget) => void;
}> = ({ overlay, slot, progress, slotIdx, sceneIdx, sceneId, origIndex, isSelected, onSelect }) => {
  const variant = String(overlay.variant || 'bs-card-header').trim();
  const accent =
    overlay.accentColor ||
    (variant.startsWith('tw-')
      ? '#06B6D4'
      : variant.startsWith('sh-')
        ? '#A855F7'
        : variant.startsWith('bs-alert')
          ? '#F59E0B'
          : variant.startsWith('bs-pricing') || variant.startsWith('bs-progress')
            ? '#10B981'
            : variant.startsWith('css-')
              ? '#38BDF8'
              : '#2563EB');

  const anim = computeElementAnim(overlay.animation, progress, 0.06 + slotIdx * 0.05);
  const items = Array.isArray(overlay.items) ? overlay.items.slice(0, 4) : [];
  const customDef = getCustomComponentByVariant(variant);

  const cardX = slot.x;
  const cardY = slot.y;
  const cardW = slot.w;
  const cardH = slot.h;
  const cx = cardX + cardW / 2;
  const cy = cardY + cardH / 2;
  const transform = `translate(${anim.dx}, ${anim.dy}) translate(${cx}, ${cy}) scale(${anim.scale}) translate(${-cx}, ${-cy})`;
  const clipId = `ov-clip-${safeSvgId(sceneId)}-${slotIdx}`;
  const interactiveProps = onSelect
    ? {
        style: { cursor: 'pointer' } as React.CSSProperties,
        'data-doc-target': `overlay-${origIndex}`,
        onClick: (e: React.MouseEvent) => {
          e.stopPropagation();
          onSelect({ kind: 'overlay', sceneId, index: origIndex });
        },
      }
    : {};

  if (customDef && customDef.primitives.length > 0) {
    return (
      <g opacity={anim.opacity} transform={transform} {...interactiveProps}>
        {isSelected && (
          <rect
            x={cardX - 6}
            y={cardY - 6}
            width={cardW + 12}
            height={cardH + 12}
            rx={18}
            fill="none"
            stroke="#38BDF8"
            strokeWidth={4}
            strokeDasharray="10 6"
          />
        )}
        <rect
          x={cardX}
          y={cardY}
          width={cardW}
          height={cardH}
          rx={14}
          fill="rgba(15, 23, 42, 0.92)"
          stroke={isSelected ? '#38BDF8' : anim.isHighlighted ? '#FBBF24' : accent}
          strokeWidth={isSelected || anim.isHighlighted ? 3 : 2}
        />
        {renderCustomPrimitivesGroup(customDef.primitives, cardX + 12, cardY + 12, cardW - 24, cardH - 24)}
      </g>
    );
  }

  const badgeText =
    overlay.badge ||
    (variant.startsWith('tw-')
      ? 'TAILWIND 4'
      : variant.startsWith('sh-')
        ? 'SHADCN/UI'
        : variant.startsWith('bs-')
          ? 'BOOTSTRAP 5'
          : variant.startsWith('css-')
            ? 'MODERN CSS'
            : 'STUDIO UI');

  const compact = cardH < 200 || cardW < 420;
  const titleFont = compact ? 18 : 22;
  const subFont = compact ? 14 : 16;
  const itemFont = compact ? 14 : 16;

  const titleLines = wrapSvgLines(overlay.title, estimateCharsForWidth(cardW - 44, titleFont, 14), 2);
  const subLines = overlay.subtitle
    ? wrapSvgLines(overlay.subtitle, estimateCharsForWidth(cardW - 44, subFont, 16), compact ? 1 : 2)
    : [];

  const pct = Math.max(0, Math.min(100, overlay.progressPercent ?? 76));
  const animatedPct = pct * clamp01(progress * 2.2);

  const isHeaderBar =
    variant === 'bs-card-header' ||
    variant === 'bs-modal-quiz' ||
    variant === 'css-browser-mockup' ||
    variant === 'bs-pricing-tier';
  const isAlertStripe = variant === 'bs-alert-tip' || variant === 'css-sticky-note' || variant === 'sh-callout-alert';
  const isSticky = variant === 'css-sticky-note';
  const isGlass = variant === 'css-glass-quote';
  const isChat = variant === 'css-chat-thread';
  const isRoadmap = variant === 'css-roadmap-steps';
  const isToggle = variant === 'css-toggle-switch' || variant === 'sh-tabs-compare';
  const isEquation = variant === 'css-grammar-equation';
  const isFlashcard = variant === 'css-flashcard-flip';
  const isMagnify = variant === 'css-magnifying-word';
  const isBreadcrumb = variant === 'bs-breadcrumb-path';
  const isBadgeCluster = variant === 'bs-badge-cluster' || variant === 'tw-gradient-pill';
  const isAccordion = variant === 'bs-accordion-faq';
  const isListGroup = variant === 'bs-list-group' || variant === 'tw-utility-card' || variant === 'sh-card-badge';
  const isToast = variant === 'bs-toast-notify';
  const isBento = (variant === 'css-bento-stats' || variant === 'tw-metric-grid') && items.length >= 2;
  const showProgress = variant === 'bs-progress-meter' || typeof overlay.progressPercent === 'number';

  const bodyStartY = cardY + (isHeaderBar ? 68 : 60) + titleLines.length * (titleFont + 6) + subLines.length * (subFont + 5);

  return (
    <g opacity={anim.opacity} transform={transform} {...interactiveProps}>
      {isSelected && (
        <rect
          x={cardX - 6}
          y={cardY - 6}
          width={cardW + 12}
          height={cardH + 12}
          rx={18}
          fill="none"
          stroke="#38BDF8"
          strokeWidth={4}
          strokeDasharray="10 6"
        />
      )}
      <defs>
        <clipPath id={clipId}>
          <rect x={cardX} y={cardY} width={cardW} height={cardH} rx={14} />
        </clipPath>
      </defs>

      {/* Card Shell */}
      <rect
        x={cardX}
        y={cardY}
        width={cardW}
        height={cardH}
        rx={14}
        fill={
          isSticky
            ? '#FEF3C7'
            : isGlass
              ? 'rgba(30, 41, 59, 0.72)'
              : isFlashcard
                ? '#111827'
                : 'rgba(15, 23, 42, 0.94)'
        }
        stroke={anim.isHighlighted ? '#FBBF24' : accent}
        strokeOpacity={anim.isHighlighted ? 0.95 : 0.65}
        strokeWidth={anim.isHighlighted ? 3 : 2}
      />

      <g clipPath={`url(#${clipId})`}>
        {isAlertStripe && <rect x={cardX} y={cardY} width={9} height={cardH} fill={accent} />}

        {isHeaderBar && (
          <g>
            <rect x={cardX} y={cardY} width={cardW} height={42} fill={accent} />
            {variant === 'css-browser-mockup' && (
              <g>
                <circle cx={cardX + 20} cy={cardY + 21} r={5} fill="#FCA5A5" />
                <circle cx={cardX + 36} cy={cardY + 21} r={5} fill="#FDE047" />
                <circle cx={cardX + 52} cy={cardY + 21} r={5} fill="#86EFAC" />
              </g>
            )}
          </g>
        )}

        {isToast && (
          <circle cx={cardX + 22} cy={cardY + 26} r={6} fill="#10B981" />
        )}

        {isSticky && (
          <polygon
            points={`${cardX + cardW - 26},${cardY} ${cardX + cardW},${cardY + 26} ${cardX + cardW - 26},${cardY + 26}`}
            fill="#FDE68A"
          />
        )}

        {isMagnify && (
          <circle
            cx={cardX + cardW - 42}
            cy={cardY + 42}
            r={24}
            fill="rgba(56, 189, 248, 0.14)"
            stroke="#38BDF8"
            strokeWidth={2}
          />
        )}

        {/* Badge / Header Label */}
        <text
          x={cardX + (variant === 'css-browser-mockup' ? 70 : isToast ? 38 : 22)}
          y={cardY + (isHeaderBar ? 27 : 31)}
          fill={isHeaderBar ? '#FFFFFF' : isSticky ? '#92400E' : accent}
          fontSize={13}
          fontWeight={800}
          letterSpacing={1.4}
          fontFamily="'JetBrains Mono', monospace"
        >
          {wrapSvgLines(badgeText.toUpperCase(), 26, 1)[0]}
        </text>

        {/* Headline */}
        {titleLines.map((tl, ti) => (
          <text
            key={ti}
            x={cardX + 22}
            y={cardY + (isHeaderBar ? 68 : 60) + ti * (titleFont + 6)}
            fill={isSticky ? '#1C1917' : '#F8FAFC'}
            fontSize={titleFont}
            fontWeight={700}
            fontFamily="'Plus Jakarta Sans', sans-serif"
          >
            {tl}
          </text>
        ))}

        {/* Subtitle */}
        {subLines.map((sl, si) => (
          <text
            key={si}
            x={cardX + 22}
            y={cardY + (isHeaderBar ? 70 : 62) + titleLines.length * (titleFont + 6) + si * (subFont + 5)}
            fill={isSticky ? '#451A03' : '#CBD5E1'}
            fontSize={subFont}
            fontFamily="'Plus Jakarta Sans', sans-serif"
          >
            {sl}
          </text>
        ))}

        {/* Variant-specific Body Visualizations */}
        {isBento && (
          <g>
            {items.slice(0, 4).map((it, ii) => {
              const col = ii % 2;
              const row = Math.floor(ii / 2);
              const cellW = (cardW - 56) / 2;
              const cellH = compact ? 36 : 44;
              const cellX = cardX + 22 + col * (cellW + 12);
              const cellY = bodyStartY + row * (cellH + 10);
              return (
                <g key={ii}>
                  <rect
                    x={cellX}
                    y={cellY}
                    width={cellW}
                    height={cellH}
                    rx={8}
                    fill="rgba(30, 41, 59, 0.85)"
                    stroke="rgba(148, 163, 184, 0.25)"
                    strokeWidth={1}
                  />
                  <text
                    x={cellX + 12}
                    y={cellY + Math.round(cellH * 0.63)}
                    fill="#E2E8F0"
                    fontSize={itemFont - 1}
                    fontWeight={600}
                  >
                    {wrapSvgLines(it, estimateCharsForWidth(cellW - 22, itemFont, 8), 1)[0]}
                  </text>
                </g>
              );
            })}
          </g>
        )}

        {isChat && items.length > 0 && (
          <g>
            {items.slice(0, 3).map((it, ii) => {
              const isRight = ii % 2 === 1;
              const bubbleW = Math.min(cardW - 68, cardW * 0.78);
              const bx = isRight ? cardX + cardW - bubbleW - 22 : cardX + 22;
              const by = bodyStartY + ii * 40;
              return (
                <g key={ii}>
                  <rect
                    x={bx}
                    y={by}
                    width={bubbleW}
                    height={32}
                    rx={12}
                    fill={isRight ? accent : 'rgba(51, 65, 85, 0.9)'}
                  />
                  <text x={bx + 14} y={by + 21} fill="#F8FAFC" fontSize={itemFont - 1} fontWeight={500}>
                    {wrapSvgLines(it, estimateCharsForWidth(bubbleW - 26, itemFont, 10), 1)[0]}
                  </text>
                </g>
              );
            })}
          </g>
        )}

        {(isBreadcrumb || isBadgeCluster) && items.length > 0 && (
          <g>
            {items.slice(0, 3).map((it, ii) => {
              const pillW = Math.floor((cardW - 44 - (Math.min(items.length, 3) - 1) * 8) / Math.min(items.length, 3));
              const px = cardX + 22 + ii * (pillW + 8);
              const py = bodyStartY + 4;
              return (
                <g key={ii}>
                  <rect
                    x={px}
                    y={py}
                    width={pillW}
                    height={34}
                    rx={isBadgeCluster ? 17 : 8}
                    fill="rgba(56, 189, 248, 0.16)"
                    stroke={accent}
                    strokeOpacity={0.55}
                    strokeWidth={1}
                  />
                  <text x={px + pillW / 2} y={py + 22} textAnchor="middle" fill="#E0F2FE" fontSize={14} fontWeight={600}>
                    {wrapSvgLines(isBreadcrumb && ii < items.length - 1 ? `${it} ›` : it, estimateCharsForWidth(pillW - 14, 14, 6), 1)[0]}
                  </text>
                </g>
              );
            })}
          </g>
        )}

        {isEquation && items.length >= 2 && (
          <g>
            {items.slice(0, 3).map((it, ii) => {
              const segW = Math.floor((cardW - 76) / Math.min(items.length, 3));
              const px = cardX + 22 + ii * (segW + 16);
              const py = bodyStartY + 4;
              return (
                <g key={ii}>
                  <rect x={px} y={py} width={segW} height={40} rx={8} fill="rgba(30,41,59,0.9)" stroke={accent} strokeWidth={1.2} />
                  <text x={px + segW / 2} y={py + 25} textAnchor="middle" fill="#F8FAFC" fontSize={14} fontWeight={700}>
                    {wrapSvgLines(it, estimateCharsForWidth(segW - 12, 14, 6), 1)[0]}
                  </text>
                  {ii < Math.min(items.length, 3) - 1 && (
                    <text x={px + segW + 8} y={py + 26} textAnchor="middle" fill="#FBBF24" fontSize={18} fontWeight={800}>
                      {ii === Math.min(items.length, 3) - 2 ? '=' : '+'}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        )}

        {isToggle && (
          <g>
            <rect x={cardX + 22} y={bodyStartY + 2} width={cardW - 44} height={42} rx={21} fill="rgba(30,41,59,0.9)" stroke={accent} strokeWidth={1.2} />
            <rect
              x={progress > 0.45 ? cardX + cardW / 2 : cardX + 26}
              y={bodyStartY + 6}
              width={(cardW - 52) / 2}
              height={34}
              rx={17}
              fill={accent}
            />
            <text x={cardX + 22 + (cardW - 44) * 0.25} y={bodyStartY + 28} textAnchor="middle" fill="#F8FAFC" fontSize={14} fontWeight={700}>
              {wrapSvgLines(items[0] || 'BEFORE', 14, 1)[0]}
            </text>
            <text x={cardX + 22 + (cardW - 44) * 0.75} y={bodyStartY + 28} textAnchor="middle" fill="#F8FAFC" fontSize={14} fontWeight={700}>
              {wrapSvgLines(items[1] || 'AFTER', 14, 1)[0]}
            </text>
          </g>
        )}

        {(isRoadmap || isListGroup || isAccordion || (!isBento && !isChat && !isBreadcrumb && !isBadgeCluster && !isEquation && !isToggle)) &&
          items.length > 0 && (
            <g>
              {items.slice(0, compact ? 2 : 3).map((it, ii) => {
                const rowStep = compact ? 30 : 36;
                const yRow = bodyStartY + ii * rowStep;
                if (yRow > cardY + cardH - (showProgress ? 48 : 16)) return null;
                return (
                  <g key={ii}>
                    {(isListGroup || isAccordion) && (
                      <rect
                        x={cardX + 20}
                        y={yRow - 19}
                        width={cardW - 40}
                        height={rowStep - 6}
                        rx={6}
                        fill="rgba(30, 41, 59, 0.72)"
                        stroke="rgba(148,163,184,0.2)"
                        strokeWidth={1}
                      />
                    )}
                    {isRoadmap && (
                      <circle cx={cardX + 30} cy={yRow - 5} r={5} fill={accent} />
                    )}
                    <text
                      x={cardX + (isRoadmap ? 44 : 26)}
                      y={yRow}
                      fill={isSticky ? '#78350F' : '#E2E8F0'}
                      fontSize={itemFont}
                      fontWeight={500}
                    >
                      {isAccordion ? (ii === 0 ? '▾ ' : '▸ ') : isRoadmap ? '' : `${ii + 1}. `}
                      {wrapSvgLines(it, estimateCharsForWidth(cardW - 60, itemFont, 14), 1)[0]}
                    </text>
                  </g>
                );
              })}
            </g>
          )}

        {showProgress && (
          <g>
            <rect x={cardX + 22} y={cardY + cardH - 34} width={cardW - 96} height={14} rx={7} fill="rgba(148, 163, 184, 0.25)" />
            <rect
              x={cardX + 22}
              y={cardY + cardH - 34}
              width={Math.max(10, ((cardW - 96) * animatedPct) / 100)}
              height={14}
              rx={7}
              fill={accent}
            />
            <text
              x={cardX + cardW - 22}
              y={cardY + cardH - 22}
              textAnchor="end"
              fill="#FBBF24"
              fontSize={16}
              fontWeight={700}
              fontFamily="'JetBrains Mono', monospace"
            >
              {Math.round(pct)}%
            </text>
          </g>
        )}
      </g>
    </g>
  );
};

// ── Lower-Third Synchronized Narration Caption ───────────────────────────────

const CAPTION_FONT = "'Plus Jakarta Sans', 'Hiragino Sans', 'Yu Gothic', sans-serif";
let captionMeasureContext: CanvasRenderingContext2D | null | undefined;
const captionMeasurements = new Map<string, number>();

function measureCaptionLine(line: string, fontSize: number): number {
  const key = `${fontSize}:${line}`;
  const cached = captionMeasurements.get(key);
  if (cached !== undefined) return cached;
  if (captionMeasureContext === undefined && typeof document !== 'undefined') {
    captionMeasureContext = document.createElement('canvas').getContext('2d');
  }
  if (captionMeasureContext) captionMeasureContext.font = `500 ${fontSize}px ${CAPTION_FONT}`;
  const width = captionMeasureContext?.measureText(line).width ??
    Array.from(line).reduce((sum, char) => sum + (/[^\u0000-\u02ff]/.test(char) ? 1 : 0.56), 0) * fontSize;
  if (captionMeasurements.size >= 1000) captionMeasurements.clear();
  captionMeasurements.set(key, width);
  return width;
}

export function computeNarrationCaptionBox(
  scene: Pick<DocumentaryScene, 'captionTransform'>,
  aspectRatio: DocumentaryAspectRatio,
  lineText: string,
  config?: SubtitleDisplayConfig,
) {
  const { width, height } = getDocumentaryDimensions(aspectRatio);
  const scale = Math.max(0.65, Math.min(1.6, scene.captionTransform?.scale ?? 1));
  const size = { sm: 0.85, md: 1, lg: 1.2, xl: 1.4 }[config?.size ?? 'md'] ?? 1;
  const fontSize = Math.round((aspectRatio === '16:9' ? 27 : 26) * scale * size);
  const padX = Math.round(20 * scale);
  const padY = Math.round(10 * scale);
  const maxTextWidth = width - 2 * (padX + 24);
  const lines: string[] = [];
  let line = '';
  const segments = new Intl.Segmenter(undefined, { granularity: 'word' }).segment(lineText);
  for (const { segment } of segments) {
    const candidate = line + segment;
    if (line && measureCaptionLine(candidate.trimEnd(), fontSize) > maxTextWidth) {
      lines.push(line.trimEnd());
      line = segment.trimStart();
    } else {
      line = candidate;
    }
  }
  if (line.trim()) lines.push(line.trimEnd());
  const longestLine = Math.max(0, ...lines.map((text) => measureCaptionLine(text, fontSize)));
  const boxW = Math.ceil(Math.min(maxTextWidth, longestLine) + 2 * padX);
  const lineGap = Math.round(fontSize * 1.28);
  const boxH = Math.max(1, lines.length) * lineGap + 2 * padY;
  const bottomGap = Math.round(height * 0.105);
  const defaultY = config?.position === 'top'
    ? bottomGap
    : config?.position === 'center'
      ? (height - boxH) / 2
      : height - boxH - bottomGap;
  const dx = ((scene.captionTransform?.offsetX ?? 0) / 100) * width;
  const dy = ((scene.captionTransform?.offsetY ?? 0) / 100) * height;
  const boxX = Math.max(12, Math.min(width - boxW - 12, (width - boxW) / 2 + dx));
  const boxY = Math.max(12, Math.min(height - boxH - 12, defaultY + dy));
  return { boxX, boxY, boxW, boxH, scale, width, height, lines, fontSize, lineGap, padX, firstY: boxY + padY + fontSize };
}

const NarrationCaptionOverlay: React.FC<{
  scene: DocumentaryScene;
  localSec: number;
  durationSec: number;
  aspectRatio: DocumentaryAspectRatio;
  config?: SubtitleDisplayConfig;
  isSelected?: boolean;
  onSelect?: (target: DocumentaryPreviewTarget) => void;
}> = ({ scene, localSec, durationSec, aspectRatio, config, isSelected, onSelect }) => {
  const lineText = resolveActiveCaptionTextAtTime(scene, localSec, durationSec, aspectRatio);
  if (!lineText) return null;

  const { boxX, boxY, boxW, boxH, scale, lines, fontSize, lineGap, padX, firstY } =
    computeNarrationCaptionBox(scene, aspectRatio, lineText, config);
  const boxStyle = config?.boxStyle ?? 'card';

  return (
    <g
      style={onSelect ? { cursor: 'pointer' } : undefined}
      data-doc-target={onSelect ? 'caption' : undefined}
      onClick={
        onSelect
          ? (e) => {
              e.stopPropagation();
              onSelect({ kind: 'caption', sceneId: scene.id });
            }
          : undefined
      }
    >
      <rect
        x={boxX}
        y={boxY}
        width={boxW}
        height={boxH}
        rx={boxStyle === 'pill' ? boxH / 2 : Math.round(12 * scale)}
        fill={boxStyle === 'clean' ? 'transparent' : 'rgba(9, 11, 16, 0.86)'}
        stroke={isSelected ? '#38BDF8' : boxStyle === 'clean' ? 'none' : 'rgba(255, 255, 255, 0.14)'}
        strokeWidth={isSelected ? 3 : 1.5}
        strokeDasharray={isSelected ? '8 5' : undefined}
      />
      {lines.map((l, i) => (
        <text
          key={i}
          x={boxX + boxW / 2}
          y={firstY + i * lineGap}
          textAnchor="middle"
          fill="#F8FAFC"
          fontSize={fontSize}
          fontWeight={500}
          fontFamily={CAPTION_FONT}
          stroke={boxStyle === 'clean' ? '#090B10' : undefined}
          strokeWidth={boxStyle === 'clean' ? 3 : undefined}
          paintOrder="stroke"
          textLength={measureCaptionLine(l, fontSize) > boxW - padX * 2 ? boxW - padX * 2 : undefined}
          lengthAdjust="spacingAndGlyphs"
        >
          {l}
        </text>
      ))}
    </g>
  );
};

// ── Master Pure SVG Scene Renderer ───────────────────────────────────────────

export function useDocumentaryPreviewImage(url?: string, checkImage = false): string | undefined {
  const [loadedUrl, setLoadedUrl] = React.useState<string>();
  React.useEffect(() => {
    if (!url || !checkImage) return;
    let active = true;
    const image = new Image();
    image.onload = () => { if (active) setLoadedUrl(url); };
    image.src = url;
    return () => { active = false; };
  }, [url, checkImage]);
  return !checkImage || loadedUrl === url ? url : undefined;
}

export const DocumentarySceneSvg: React.FC<DocumentarySvgRenderProps> = ({
  scene: inputScene,
  localFrame,
  durationFrames,
  fps = 30,
  aspectRatio,
  language,
  resolvedImageUrl,
  hasVideoBackdrop = false,
  showNarrationCaption = true,
  powerpointStillUrl,
  captionConfig,
  useDrawableFallback,
  selectedTarget,
  onSelectTarget,
}) => {
  const canUseFallback = useDrawableFallback && !hasVideoBackdrop &&
    !inputScene.pptxNativeSlide && !inputScene.pptxSlideId && !inputScene.pptxStillUrl &&
    (inputScene.templateId === 'archival-photo' || inputScene.templateId === 'document-zoom' ||
      inputScene.templateId === 'custom-composition') && inputScene.customPrimitives?.some(
        (primitive) => primitive.shape !== 'text' && primitive.shape !== 'image',
      );
  const scene: DocumentaryScene = canUseFallback && !resolvedImageUrl
    ? {
        ...inputScene,
        templateId: 'custom-composition',
        layoutMode: 'full',
        imageUrl: undefined,
        denseVisualContent: false,
        focusCallouts: undefined,
        archivalPhotoData: undefined,
        documentZoomData: undefined,
        customCompositionData: { ...inputScene.customCompositionData, imageUrl: undefined, denseVisualContent: false, focusCallouts: undefined },
      }
    : canUseFallback && inputScene.templateId !== 'custom-composition'
      ? { ...inputScene, customPrimitives: undefined }
      : inputScene;
  const { width, height } = getDocumentaryDimensions(aspectRatio);
  const safeDurFrames = Math.max(1, durationFrames);
  const safeFps = Math.max(1, fps || 30);
  const progress = clamp01(localFrame / safeDurFrames);
  const localSec = Math.max(0, localFrame / safeFps);
  const durationSec = safeDurFrames / safeFps;
  const effectiveLang = inferSceneLanguage(scene, language);
  const isDense = isDenseDetailScene(scene);

  const stillUrl = powerpointStillUrl || (!hasVideoBackdrop ? getPowerPointStill(scene) : undefined);
  const exclusiveSlide = Boolean(stillUrl || (hasVideoBackdrop && hasPowerPointVideo(scene)));
  const overlays = isDense || exclusiveSlide ? [] : getSceneOverlays(scene);
  const autoSlottedIndices = overlays
    .map((ov, idx) => (typeof ov.x === 'number' && typeof ov.y === 'number' ? -1 : idx))
    .filter((idx) => idx >= 0);
  const layoutMode: DocumentarySceneLayoutMode = scene.layoutMode || 'auto';
  const { primaryRect, overlayRects } = computeSceneLayoutRegions(
    aspectRatio,
    autoSlottedIndices.length,
    layoutMode,
  );
  const isPptxNative = Boolean(
    scene.pptxNativeSlide || scene.pptxSlideId || scene.customCompositionData?.pptxNativeSlide,
  );
  const effectivePrimaryRect: SceneRegionRect =
    isPptxNative && autoSlottedIndices.length === 0
      ? { x: 0, y: 0, w: width, h: height }
      : primaryRect;

  const mainTf = scene.mainFrameTransform;
  const mainDx = ((mainTf?.offsetX ?? 0) / 100) * width;
  const mainDy = ((mainTf?.offsetY ?? 0) / 100) * height;
  const mainScale = mainTf?.scale ?? 1;
  const hasMainTransform =
    Math.abs(mainDx) > 0.25 || Math.abs(mainDy) > 0.25 || Math.abs(mainScale - 1) > 0.005;
  const mainCx = effectivePrimaryRect.x + effectivePrimaryRect.w / 2;
  const mainCy = effectivePrimaryRect.y + effectivePrimaryRect.h / 2;
  const mainTransformStr = hasMainTransform
    ? `translate(${mainDx.toFixed(1)}, ${mainDy.toFixed(1)}) translate(${mainCx.toFixed(1)}, ${mainCy.toFixed(1)}) scale(${mainScale.toFixed(3)}) translate(${(-mainCx).toFixed(1)}, ${(-mainCy).toFixed(1)})`
    : undefined;

  const autoSlotLookup = new Map<number, SceneRegionRect>();
  autoSlottedIndices.forEach((origIdx, autoOrder) => {
    const assigned = overlayRects[autoOrder] || overlayRects[0];
    if (assigned) autoSlotLookup.set(origIdx, assigned);
  });

  const sortedOverlays = overlays
    .map((overlay, idx) => {
      let slot: SceneRegionRect | undefined;
      if (typeof overlay.x === 'number' && typeof overlay.y === 'number') {
        const wPct = Math.max(14, Math.min(92, overlay.w ?? 32));
        const hPct = Math.max(12, Math.min(88, overlay.h ?? 26));
        const sw = (wPct / 100) * width;
        const sh = (hPct / 100) * height;
        const sx = Math.max(0, Math.min(width - sw, (overlay.x / 100) * width));
        const sy = Math.max(0, Math.min(height - sh, (overlay.y / 100) * height));
        slot = { x: sx, y: sy, w: sw, h: sh };
      } else {
        slot = autoSlotLookup.get(idx);
      }
      return { overlay, slot, idx };
    })
    .filter((x): x is { overlay: DocumentaryComponentOverlay; slot: SceneRegionRect; idx: number } => Boolean(x.slot))
    .sort((a, b) => (a.overlay.layerOrder ?? a.idx) - (b.overlay.layerOrder ?? b.idx));

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${width} ${height}`}
      width="100%"
      height="100%"
      data-doc-scene-id={onSelectTarget ? scene.id : undefined}
      onClick={
        onSelectTarget
          ? () => onSelectTarget({ kind: 'main', sceneId: scene.id })
          : undefined
      }
      style={{
        display: 'block',
        position: 'relative',
        zIndex: 2,
        cursor: onSelectTarget ? 'pointer' : undefined,
        background: hasVideoBackdrop ? 'transparent' : '#0B0E14',
      }}
    >
      {stillUrl && (
        <image href={stillUrl} width={width} height={height} preserveAspectRatio="xMidYMid meet" />
      )}
      {!exclusiveSlide && <g transform={mainTransformStr}>
        {scene.templateId === 'chapter-card' && (
          <ChapterCardSvg
            scene={scene}
            progress={progress}
            width={width}
            height={height}
            region={effectivePrimaryRect}
            language={effectiveLang}
            hasVideoBackdrop={hasVideoBackdrop}
          />
        )}
        {scene.templateId === 'archival-photo' && (
          <ArchivalPhotoSvg
            scene={scene}
            progress={progress}
            width={width}
            height={height}
            region={effectivePrimaryRect}
            language={effectiveLang}
            resolvedImageUrl={resolvedImageUrl}
            hasVideoBackdrop={hasVideoBackdrop}
            selectedTarget={selectedTarget}
            onSelectTarget={onSelectTarget}
          />
        )}
        {scene.templateId === 'document-zoom' && (
          <DocumentZoomSvg
            scene={scene}
            progress={progress}
            width={width}
            height={height}
            aspectRatio={aspectRatio}
            overlayCount={autoSlottedIndices.length}
            layoutMode={layoutMode}
            region={effectivePrimaryRect}
            language={effectiveLang}
            resolvedImageUrl={resolvedImageUrl}
            hasVideoBackdrop={hasVideoBackdrop}
          />
        )}
        {scene.templateId === 'quote-card' && (
          <HistoricalQuoteSvg
            scene={scene}
            progress={progress}
            width={width}
            height={height}
            region={effectivePrimaryRect}
            language={effectiveLang}
            hasVideoBackdrop={hasVideoBackdrop}
          />
        )}
        {scene.templateId === 'timeline-comparison' && (
          <TimelineComparisonSvg
            scene={scene}
            progress={progress}
            width={width}
            height={height}
            region={effectivePrimaryRect}
            language={effectiveLang}
            hasVideoBackdrop={hasVideoBackdrop}
            selectedTarget={selectedTarget}
            onSelectTarget={onSelectTarget}
          />
        )}
        {scene.templateId === 'schematic-diagram' && (
          <SchematicDiagramSvg
            scene={scene}
            progress={progress}
            width={width}
            height={height}
            region={effectivePrimaryRect}
            language={effectiveLang}
            hasVideoBackdrop={hasVideoBackdrop}
            selectedTarget={selectedTarget}
            onSelectTarget={onSelectTarget}
          />
        )}
        {scene.templateId === 'custom-composition' && (
          <CustomCompositionSvg
            scene={scene}
            progress={progress}
            width={width}
            height={height}
            region={effectivePrimaryRect}
            resolvedImageUrl={resolvedImageUrl}
            hasVideoBackdrop={hasVideoBackdrop}
            selectedTarget={selectedTarget}
            onSelectTarget={onSelectTarget}
          />
        )}

        {/* Optional customPrimitives layer on standard templates too (suppressed on dense-detail images) */}
        {!isDense &&
          scene.templateId !== 'custom-composition' &&
          Array.isArray(scene.customPrimitives) &&
          scene.customPrimitives.length > 0 && (
            <CustomPrimitivesLayer
              primitives={scene.customPrimitives}
              region={effectivePrimaryRect}
              progress={progress}
              sceneIdx={scene.index}
              sceneId={scene.id}
              selectedTarget={selectedTarget}
              onSelectTarget={onSelectTarget}
            />
          )}
      </g>}

      {/* Non-overlapping Bootstrap 5 / Modern CSS / Custom Overlays (never drawn over dense-detail images) */}
      {sortedOverlays.map(({ overlay, slot, idx }) => (
        <ComponentOverlaySvg
          key={`${scene.id}-ov-${idx}`}
          overlay={overlay}
          slot={slot}
          progress={progress}
          slotIdx={idx}
          sceneIdx={scene.index}
          sceneId={scene.id}
          origIndex={idx}
          isSelected={
            selectedTarget?.kind === 'overlay' &&
            selectedTarget.sceneId === scene.id &&
            selectedTarget.index === idx
          }
          onSelect={onSelectTarget}
        />
      ))}

      {showNarrationCaption && (
        <NarrationCaptionOverlay
          scene={scene}
          localSec={localSec}
          durationSec={durationSec}
          aspectRatio={aspectRatio}
          config={captionConfig}
          isSelected={
            selectedTarget?.kind === 'caption' && selectedTarget.sceneId === scene.id
          }
          onSelect={onSelectTarget}
        />
      )}

      {onSelectTarget &&
        selectedTarget?.kind === 'main' &&
        selectedTarget.sceneId === scene.id && (
          <rect
            x={Math.max(2, effectivePrimaryRect.x * mainScale + mainCx * (1 - mainScale) + mainDx - 4)}
            y={Math.max(2, effectivePrimaryRect.y * mainScale + mainCy * (1 - mainScale) + mainDy - 4)}
            width={Math.max(40, (effectivePrimaryRect.w + 8) * mainScale)}
            height={Math.max(40, (effectivePrimaryRect.h + 8) * mainScale)}
            rx={14}
            fill="none"
            stroke="#38BDF8"
            strokeWidth={3}
            strokeDasharray="10 6"
            pointerEvents="none"
          />
        )}

      <rect x={0} y={0} width={width * progress} height={4} fill="#F59E0B" opacity={0.85} />
    </svg>
  );
};

// ── Watermark & Outro SVG Components ──────────────────────────────────────────

export const DocumentaryWatermarkSvg: React.FC<{
  config: WatermarkOutroConfig;
  aspectRatio: DocumentaryAspectRatio;
}> = ({ config, aspectRatio }) => {
  if (!config.watermarkEnabled || !config.watermarkText?.trim()) return null;
  const { width, height } = getDocumentaryDimensions(aspectRatio);
  const text = config.watermarkText.trim();
  const fontSize = aspectRatio === '16:9' ? 24 : 20;
  const padX = aspectRatio === '16:9' ? 36 : 24;
  const padY = aspectRatio === '16:9' ? 30 : 24;
  const isRight = config.watermarkCorner === 'top-right' || config.watermarkCorner === 'bottom-right';
  const isBottom = config.watermarkCorner === 'bottom-left' || config.watermarkCorner === 'bottom-right';
  const pillW = Math.min(width * 0.45, Math.max(120, Math.round(measureVisualWidth(text) * fontSize * 0.56 + 28)));
  const pillH = Math.round(fontSize * 1.65);
  const bx = isRight ? width - padX - pillW : padX;
  const by = isBottom ? height - padY - pillH : padY;
  const opacity = Math.max(0.15, Math.min(1, config.watermarkOpacity ?? 0.65));

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${width} ${height}`}
      width="100%"
      height="100%"
      style={{ display: 'block', pointerEvents: 'none' }}
    >
      <g opacity={opacity}>
        <rect
          x={bx}
          y={by}
          width={pillW}
          height={pillH}
          rx={pillH / 2}
          fill="rgba(15, 23, 42, 0.72)"
          stroke="rgba(248, 250, 252, 0.28)"
          strokeWidth={1.5}
        />
        <text
          x={bx + pillW / 2}
          y={by + pillH / 2 + fontSize * 0.34}
          textAnchor="middle"
          fill="#F8FAFC"
          fontSize={fontSize}
          fontWeight={700}
          fontFamily="'Plus Jakarta Sans', sans-serif"
        >
          {text}
        </text>
      </g>
    </svg>
  );
};

export const DocumentaryOutroSvg: React.FC<{
  config: WatermarkOutroConfig;
  aspectRatio: DocumentaryAspectRatio;
  localFrame: number;
  durationFrames: number;
  title?: string;
  language?: DocumentaryLanguage;
}> = ({ config, aspectRatio, localFrame, durationFrames, title, language }) => {
  const { width, height } = getDocumentaryDimensions(aspectRatio);
  const progress = clamp01(localFrame / Math.max(1, durationFrames));
  const enterOp = easeOutCubic(progress / 0.25);
  const locOutro = getLocalizedOutroDefaults(language);
  const line1 = config.outroLine1?.trim() || locOutro.outroLine1;
  const line2 = config.outroLine2?.trim() || title || locOutro.outroLine2;
  const wm = config.watermarkEnabled && config.watermarkText?.trim() ? config.watermarkText.trim() : '';
  const f1 = Math.round(Math.min(72, width * 0.044));
  const f2 = Math.round(Math.min(34, f1 * 0.5));
  const lines1 = wrapSvgLines(line1, estimateCharsForWidth(width * 0.76, f1, 14), 2);
  const lines2 = wrapSvgLines(line2, estimateCharsForWidth(width * 0.72, f2, 18), 2);
  const outroGradId = `doc-outro-bg-${safeSvgId(language || 'vi')}`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${width} ${height}`}
      width="100%"
      height="100%"
      style={{ display: 'block', background: '#0B0E14' }}
    >
      <defs>
        <radialGradient id={outroGradId} cx="50%" cy="46%" r="72%">
          <stop offset="0%" stopColor="#1E293B" />
          <stop offset="100%" stopColor="#090D16" />
        </radialGradient>
      </defs>
      <rect width={width} height={height} fill={`url(#${outroGradId})`} />
      <rect
        x={48}
        y={48}
        width={width - 96}
        height={height - 96}
        rx={20}
        fill="none"
        stroke="rgba(245, 158, 11, 0.28)"
        strokeWidth={2}
      />
      <g opacity={enterOp}>
        <line
          x1={width / 2 - 90}
          y1={height * 0.36}
          x2={width / 2 + 90}
          y2={height * 0.36}
          stroke="#F59E0B"
          strokeWidth={4}
          strokeLinecap="round"
        />
        {lines1.map((ln, idx) => (
          <text
            key={`o1-${idx}`}
            x={width / 2}
            y={height * 0.46 + idx * Math.round(f1 * 1.24)}
            textAnchor="middle"
            fill="#F8FAFC"
            fontSize={f1}
            fontWeight={800}
            fontFamily="Georgia, serif"
          >
            {ln}
          </text>
        ))}
        {lines2.map((ln, idx) => (
          <text
            key={`o2-${idx}`}
            x={width / 2}
            y={height * 0.46 + lines1.length * Math.round(f1 * 1.24) + 28 + idx * Math.round(f2 * 1.3)}
            textAnchor="middle"
            fill="#CBD5E1"
            fontSize={f2}
            fontWeight={500}
            fontFamily="'Plus Jakarta Sans', sans-serif"
          >
            {ln}
          </text>
        ))}
        {wm && (
          <text
            x={width / 2}
            y={height * 0.78}
            textAnchor="middle"
            fill="#F59E0B"
            fontSize={Math.round(f2 * 0.85)}
            fontWeight={700}
            fontFamily="'JetBrains Mono', monospace"
          >
            {wm}
          </text>
        )}
      </g>
    </svg>
  );
};
