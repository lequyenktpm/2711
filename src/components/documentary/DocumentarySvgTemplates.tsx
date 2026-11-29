import React from 'react';
import { Easing, interpolate } from 'remotion';
import {
  DocumentaryAspectRatio,
  DocumentaryComponentOverlay,
  DocumentaryScene,
} from '../../engine/documentarySchema';
import { getCustomComponentByVariant } from '../../engine/customComponentStore';
import type { VectorPrimitive } from '../../engine/customComponentTypes';

export interface DocumentarySvgRenderProps {
  scene: DocumentaryScene;
  localFrame: number;
  durationFrames: number;
  fps: number;
  aspectRatio: DocumentaryAspectRatio;
  resolvedImageUrl?: string;
  hasVideoBackdrop?: boolean;
  showNarrationCaption?: boolean;
}

export function getDocumentaryDimensions(aspectRatio: DocumentaryAspectRatio): {
  width: number;
  height: number;
} {
  return aspectRatio === '9:16'
    ? { width: 1080, height: 1920 }
    : { width: 1920, height: 1080 };
}

export function getArchivalPhotoFrameRect(aspectRatio: DocumentaryAspectRatio): {
  padX: number;
  frameY: number;
  frameW: number;
  frameH: number;
} {
  const { width } = getDocumentaryDimensions(aspectRatio);
  const isVertical = aspectRatio === '9:16';
  const padX = isVertical ? 64 : 120;
  const frameY = isVertical ? 116 : 64;
  const frameW = width - padX * 2;
  const frameH = isVertical ? 1080 : 664;
  return { padX, frameY, frameW, frameH };
}

export function getDocumentZoomSafeLayout(aspectRatio: DocumentaryAspectRatio): {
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
  const isVertical = aspectRatio === '9:16';
  const sheetW = isVertical ? 940 : 1460;
  const sheetH = isVertical ? 1080 : 660;
  const sheetX = (width - sheetW) / 2;
  const sheetY = isVertical ? 140 : 70;
  const innerPadX = isVertical ? 76 : 114;
  const innerPadTop = isVertical ? 88 : 92;
  const maxZoomScale = 1.036;
  const maxZoomShiftY = isVertical ? 14 : 8;
  // Worst-case horizontal margin between zoomed content left X and paper clip left edge (sheetX)
  const contentX = sheetX + innerPadX;
  const zoomedContentX = width / 2 - (width / 2 - contentX) * maxZoomScale;
  const minInnerLeftMarginPx = Number((zoomedContentX - sheetX).toFixed(1));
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

export function wrapSvgLines(
  text: string,
  maxCharsPerLine: number,
  maxLines = 6,
): string[] {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];

  const hasWideChars = RE_WIDE_CHAR.test(clean);
  const spaceCount = (clean.match(/ /g) || []).length;

  // Use visual-width character wrapping for Japanese / CJK or unspaced text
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

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function easeOutCubic(x: number): number {
  const t = clamp01(x);
  return 1 - Math.pow(1 - t, 3);
}

function getCaptionSafeCeilingY(height: number, isVertical: boolean): number {
  // Top of NarrationCaptionOverlay is height - 106 - 42 = height - 148 (16:9) or height - 190 (9:16)
  return height - (isVertical ? 210 : 168);
}

// ── 1. Chapter Card ──────────────────────────────────────────────────────────

const ChapterCardSvg: React.FC<{
  scene: DocumentaryScene;
  progress: number;
  width: number;
  height: number;
  isVertical: boolean;
  hasVideoBackdrop?: boolean;
}> = ({ scene, progress, width, height, isVertical, hasVideoBackdrop }) => {
  const data = scene.chapterData || {
    chapterNumber: `CHƯƠNG ${String(scene.index + 1).padStart(2, '0')}`,
    eraLabel: 'TƯ LIỆU LỊCH SỬ',
    title: scene.title,
    subtitle: scene.visualBrief || '',
    accentColor: '#D97706',
  };
  const accent = data.accentColor || '#D97706';

  const ruleW = interpolate(progress, [0, 0.3], [isVertical ? 220 : 320, isVertical ? 660 : 920], {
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

  const cx = width / 2;
  const cy = height * (isVertical ? 0.43 : 0.44);
  const titleLines = wrapSvgLines(data.title, isVertical ? 18 : 28, 3);
  const subLines = wrapSvgLines(data.subtitle, isVertical ? 32 : 52, 2);
  const titleFontSize = isVertical ? 72 : 82;
  const titleLeading = isVertical ? 90 : 102;
  const frameX = isVertical ? 64 : 104;
  const frameY = isVertical ? 88 : 68;
  const frameW = width - frameX * 2;
  const frameH = getCaptionSafeCeilingY(height, isVertical) - frameY - 24;

  return (
    <g>
      <defs>
        <radialGradient id={`chap-bg-${scene.index}`} cx="50%" cy="45%" r="72%">
          <stop offset="0%" stopColor="#1E2430" stopOpacity={hasVideoBackdrop ? 0.45 : 1} />
          <stop offset="100%" stopColor="#0B0E14" stopOpacity={hasVideoBackdrop ? 0.72 : 1} />
        </radialGradient>
      </defs>
      <rect width={width} height={height} fill={`url(#chap-bg-${scene.index})`} />

      {/* Subtle architectural frame lines safely clear of subtitle bar */}
      <rect
        x={frameX}
        y={frameY}
        width={frameW}
        height={frameH}
        fill="none"
        stroke="rgba(226, 232, 240, 0.14)"
        strokeWidth={2}
      />

      {/* Chapter Index + Era */}
      <g opacity={titleOpacity}>
        <text
          x={cx}
          y={cy - (titleLines.length * titleLeading) / 2 - 80}
          textAnchor="middle"
          fill={accent}
          fontSize={isVertical ? 28 : 25}
          fontWeight={700}
          letterSpacing={5}
          fontFamily="'JetBrains Mono', monospace"
        >
          {wrapSvgLines(data.chapterNumber.toUpperCase(), 32, 1)[0] || data.chapterNumber.toUpperCase()}
        </text>
        <text
          x={cx}
          y={cy - (titleLines.length * titleLeading) / 2 - 34}
          textAnchor="middle"
          fill="#94A3B8"
          fontSize={isVertical ? 24 : 22}
          fontWeight={500}
          letterSpacing={2.5}
          fontFamily="'Plus Jakarta Sans', sans-serif"
        >
          {wrapSvgLines(data.eraLabel, isVertical ? 36 : 56, 1)[0] || data.eraLabel}
        </text>
      </g>

      {/* Main Title */}
      <g opacity={titleOpacity} transform={`translate(0, ${titleY})`}>
        {titleLines.map((line, i) => (
          <text
            key={i}
            x={cx}
            y={cy - ((titleLines.length - 1) * titleLeading) / 2 + i * titleLeading + 22}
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

      {/* Animated Golden Divider */}
      <line
        x1={cx - ruleW / 2}
        y1={cy + (titleLines.length * titleLeading) / 2 + 40}
        x2={cx + ruleW / 2}
        y2={cy + (titleLines.length * titleLeading) / 2 + 40}
        stroke={accent}
        strokeWidth={4}
        strokeLinecap="round"
      />

      {/* Subtitle */}
      <g opacity={subOpacity}>
        {subLines.map((line, i) => (
          <text
            key={i}
            x={cx}
            y={cy + (titleLines.length * titleLeading) / 2 + 100 + i * 44}
            textAnchor="middle"
            fill="#CBD5E1"
            fontSize={isVertical ? 30 : 28}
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

// ── 2. Archival Photo with Ken Burns Effect ──────────────────────────────────

const ArchivalPhotoSvg: React.FC<{
  scene: DocumentaryScene;
  progress: number;
  width: number;
  height: number;
  isVertical: boolean;
  resolvedImageUrl?: string;
  hasVideoBackdrop?: boolean;
}> = ({ scene, progress, width, height, isVertical, resolvedImageUrl, hasVideoBackdrop }) => {
  const data = scene.archivalPhotoData || {
    title: scene.title,
    caption: scene.visualBrief,
    yearLabel: 'Tư liệu lưu trữ',
    kenBurnsDirection: 'zoom-in',
    sepiaTone: true,
  };
  const imgSrc = resolvedImageUrl || data.imageUrl;
  const dir = data.kenBurnsDirection || 'zoom-in';

  const { padX, frameY, frameW, frameH } = getArchivalPhotoFrameRect(
    isVertical ? '9:16' : '16:9',
  );

  let scale = 1;
  let tx = 0;
  let ty = 0;
  const p = easeOutCubic(progress);

  if (dir === 'zoom-in') {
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
  const titleLines = wrapSvgLines(data.title, isVertical ? 26 : 46, 2);
  const captionLines = wrapSvgLines(data.caption, isVertical ? 38 : 72, 2);
  const clipId = `archival-clip-${scene.index}`;
  const queryLine = wrapSvgLines(data.imageQuery || data.title, isVertical ? 34 : 52, 1)[0] || '';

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
        <linearGradient id={`archival-vignette-${scene.index}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0A0C10" stopOpacity={0.22} />
          <stop offset="62%" stopColor="#0A0C10" stopOpacity={0.08} />
          <stop offset="100%" stopColor="#0A0C10" stopOpacity={0.78} />
        </linearGradient>
      </defs>

      {/* Outer Archival Mount */}
      <rect
        x={padX - 10}
        y={frameY - 10}
        width={frameW + 20}
        height={frameH + 20}
        rx={14}
        fill={hasVideoBackdrop ? 'none' : '#1E2028'}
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
                preserveAspectRatio="xMidYMid slice"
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
                {Array.from({ length: 12 }).map((_, idx) => {
                  const yLine = frameH * 0.14 + idx * (frameH * 0.065);
                  return (
                    <line
                      key={idx}
                      x1={frameW * 0.1}
                      y1={yLine}
                      x2={frameW * 0.9}
                      y2={yLine}
                      stroke="#D6C6A8"
                      strokeOpacity={0.09}
                      strokeWidth={1}
                    />
                  );
                })}
                <text
                  x={frameW * 0.5}
                  y={frameH * 0.42}
                  textAnchor="middle"
                  fill="#E5D5B5"
                  fontSize={isVertical ? 34 : 38}
                  fontWeight={700}
                  fontFamily="Georgia, serif"
                >
                  {data.yearLabel || 'TƯ LIỆU LƯU TRỮ'}
                </text>
                <text
                  x={frameW * 0.5}
                  y={frameH * 0.5}
                  textAnchor="middle"
                  fill="#BFA980"
                  fontSize={isVertical ? 21 : 23}
                  fontFamily="'JetBrains Mono', monospace"
                >
                  {queryLine}
                </text>
              </g>
            )}
          </g>
        )}

        {data.sepiaTone !== false && (
          <rect
            x={padX}
            y={frameY}
            width={frameW}
            height={frameH}
            fill="rgba(120, 82, 34, 0.14)"
          />
        )}
        <rect
          x={padX}
          y={frameY}
          width={frameW}
          height={frameH}
          fill={`url(#archival-vignette-${scene.index})`}
        />
      </g>

      {/* Archival Plate Metadata Bar (stays comfortably inside frame & clear of bottom subtitle box) */}
      <g opacity={captionOpacity}>
        <text
          x={padX + 28}
          y={frameY + frameH - (titleLines.length > 1 ? 116 : 82)}
          fill="#F59E0B"
          fontSize={21}
          fontWeight={700}
          letterSpacing={2}
          fontFamily="'JetBrains Mono', monospace"
        >
          {(data.yearLabel || 'ARCHIVAL PLATE').toUpperCase()}
          {data.sourceCredit ? ` · ${data.sourceCredit}` : ''}
        </text>
        {titleLines.map((line, i) => (
          <text
            key={i}
            x={padX + 28}
            y={frameY + frameH - (titleLines.length > 1 ? 74 : 36) + i * 40}
            fill="#F8FAFC"
            fontSize={isVertical ? 32 : 34}
            fontWeight={700}
            fontFamily="Georgia, serif"
          >
            {line}
          </text>
        ))}
        {captionLines.map((line, i) => (
          <text
            key={i}
            x={padX + 12}
            y={frameY + frameH + 48 + i * 34}
            fill="#CBD5E1"
            fontSize={isVertical ? 26 : 25}
            fontFamily="'Plus Jakarta Sans', sans-serif"
          >
            {line}
          </text>
        ))}
      </g>
    </g>
  );
};

// ── 3. Document Zoom and Text Highlight ──────────────────────────────────────

const DocumentZoomSvg: React.FC<{
  scene: DocumentaryScene;
  progress: number;
  width: number;
  height: number;
  isVertical: boolean;
  hasVideoBackdrop?: boolean;
}> = ({ scene, progress, width, height, isVertical, hasVideoBackdrop }) => {
  const data = scene.documentZoomData || {
    documentTitle: scene.title,
    archiveRef: 'ARCHIVE · FOLIO',
    dateLabel: 'Hồ sơ gốc',
    excerptLines: [scene.narration],
    highlightText: scene.narration.slice(0, 60),
    annotation: 'Điểm nhấn tư liệu',
  };

  const layout = getDocumentZoomSafeLayout(isVertical ? '9:16' : '16:9');
  const { sheetX, sheetY, sheetW, sheetH, innerPadX, innerPadTop, maxZoomScale, maxZoomShiftY } = layout;

  const p = easeOutCubic(progress);
  const zoomScale = 1.0 + p * (maxZoomScale - 1.0);
  const zoomY = -p * maxZoomShiftY;
  const highlightSweep = interpolate(progress, [0.22, 0.72], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });
  const noteOpacity = interpolate(progress, [0.4, 0.68], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const maxBodyChars = isVertical ? 36 : 56;
  const contentWidth = sheetW - innerPadX * 2;
  const headerRefText = wrapSvgLines(
    `${(data.archiveRef || 'ARCHIVE').toUpperCase()}${data.dateLabel ? ` · ${data.dateLabel}` : ''}`,
    isVertical ? 40 : 64,
    1,
  )[0] || 'ARCHIVE';
  const titleLines = wrapSvgLines(data.documentTitle, isVertical ? 26 : 44, 2);
  const dividerY = sheetY + innerPadTop + 54 + (titleLines.length > 1 ? 46 : 0);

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
  const maxVisibleRows = isVertical ? 9 : titleLines.length > 1 ? 5 : 6;
  const visibleRows = displayRows.slice(0, maxVisibleRows);
  const rowStartY = dividerY + 62;
  const rowStepY = isVertical ? 68 : 62;

  const annotationLines = data.annotation
    ? wrapSvgLines(data.annotation, isVertical ? 42 : 68, 1)
    : [];

  return (
    <g>
      <rect width={width} height={height} fill={hasVideoBackdrop ? 'rgba(22, 20, 18, 0.48)' : '#161412'} />

      {/* Outer stationery shadow & crisp mount border (never clipped by zoom) */}
      <rect
        x={sheetX - 4}
        y={sheetY - 4}
        width={sheetW + 8}
        height={sheetH + 8}
        rx={14}
        fill="#0E0C0A"
        opacity={0.45}
      />
      <rect
        x={sheetX}
        y={sheetY}
        width={sheetW}
        height={sheetH}
        rx={12}
        fill="#F5EEDB"
      />
      <rect
        x={sheetX + 20}
        y={sheetY + 20}
        width={sheetW - 40}
        height={sheetH - 40}
        rx={6}
        fill="none"
        stroke="#C7B89B"
        strokeWidth={1.75}
      />

      <defs>
        <clipPath id={`doc-clip-${scene.index}`}>
          <rect
            x={sheetX + 28}
            y={sheetY + 28}
            width={sheetW - 56}
            height={sheetH - 56}
            rx={6}
          />
        </clipPath>
      </defs>

      <g clipPath={`url(#doc-clip-${scene.index})`}>
        <g
          transform={`translate(${width / 2}, ${sheetY + sheetH * 0.54 + zoomY}) scale(${zoomScale}) translate(${-width / 2}, ${-(sheetY + sheetH * 0.54)})`}
        >
          {/* Document Header */}
          <text
            x={sheetX + innerPadX}
            y={sheetY + innerPadTop}
            fill="#78350F"
            fontSize={21}
            fontWeight={700}
            letterSpacing={2}
            fontFamily="'JetBrains Mono', monospace"
          >
            {headerRefText}
          </text>

          {titleLines.map((tLine, ti) => (
            <text
              key={ti}
              x={sheetX + innerPadX}
              y={sheetY + innerPadTop + 50 + ti * 46}
              fill="#1C1917"
              fontSize={isVertical ? 36 : 40}
              fontWeight={700}
              fontFamily="Georgia, serif"
            >
              {tLine}
            </text>
          ))}

          <line
            x1={sheetX + innerPadX}
            y1={dividerY + 18}
            x2={sheetX + sheetW - innerPadX}
            y2={dividerY + 18}
            stroke="#D6C9AF"
            strokeWidth={2}
          />

          {/* Document Body Lines with Animated Amber Highlight */}
          {visibleRows.map((row, idx) => {
            const lineY = rowStartY + idx * rowStepY;
            const hlWidth = contentWidth * highlightSweep;
            return (
              <g key={idx}>
                {row.highlighted && (
                  <rect
                    x={sheetX + innerPadX - 10}
                    y={lineY - 34}
                    width={Math.max(0, hlWidth + 20)}
                    height={46}
                    rx={6}
                    fill="rgba(245, 158, 11, 0.34)"
                  />
                )}
                <text
                  x={sheetX + innerPadX}
                  y={lineY}
                  fill={row.highlighted ? '#1C1917' : '#3F3A32'}
                  fontSize={isVertical ? 30 : 29}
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

      {/* Marginalia Callout safely above bottom narration bar */}
      {annotationLines.length > 0 && (
        <g opacity={noteOpacity}>
          <rect
            x={sheetX + 36}
            y={sheetY + sheetH + 22}
            width={sheetW - 72}
            height={62}
            rx={10}
            fill="#27211B"
            stroke="#D97706"
            strokeOpacity={0.6}
            strokeWidth={1.5}
          />
          <text
            x={width / 2}
            y={sheetY + sheetH + 62}
            textAnchor="middle"
            fill="#FCD34D"
            fontSize={isVertical ? 24 : 24}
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
  isVertical: boolean;
  hasVideoBackdrop?: boolean;
}> = ({ scene, progress, width, height, isVertical, hasVideoBackdrop }) => {
  const data = scene.quoteCardData || {
    quote: scene.narration,
    author: 'Tư liệu lịch sử',
    roleOrContext: scene.title,
  };
  const cardX = isVertical ? 60 : 140;
  const cardY = isVertical ? 104 : 76;
  const cardW = width - cardX * 2;
  const cardH = getCaptionSafeCeilingY(height, isVertical) - cardY - 24;

  const quoteLines = wrapSvgLines(data.quote, isVertical ? 24 : 42, 5);
  const fontSize = quoteLines.length >= 4 ? (isVertical ? 46 : 48) : (isVertical ? 52 : 54);
  const lineHeight = quoteLines.length >= 4 ? 66 : 74;
  const totalBlockH = quoteLines.length * lineHeight + 160;
  const startY = cardY + Math.max(120, (cardH - totalBlockH) / 2 + 48);

  const glyphOpacity = interpolate(progress, [0, 0.2], [0, 0.2], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const authorOpacity = interpolate(progress, [0.32, 0.62], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const authorText = wrapSvgLines(data.author, isVertical ? 30 : 48, 1)[0] || data.author;
  const contextText =
    wrapSvgLines(
      `${data.roleOrContext}${data.yearLabel ? ` · ${data.yearLabel}` : ''}`,
      isVertical ? 38 : 64,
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

      {/* Giant Editorial Quotation Glyph safely inside card top-left */}
      <text
        x={cardX + 46}
        y={cardY + 150}
        fill="#F59E0B"
        opacity={glyphOpacity}
        fontSize={180}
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
            x={width / 2}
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

      {/* Attribution safely inside card bottom */}
      <g opacity={authorOpacity}>
        <line
          x1={width / 2 - 120}
          y1={startY + quoteLines.length * lineHeight + 18}
          x2={width / 2 + 120}
          y2={startY + quoteLines.length * lineHeight + 18}
          stroke="#F59E0B"
          strokeWidth={3}
        />
        <text
          x={width / 2}
          y={startY + quoteLines.length * lineHeight + 72}
          textAnchor="middle"
          fill="#FBBF24"
          fontSize={32}
          fontWeight={700}
          fontFamily="'Plus Jakarta Sans', sans-serif"
        >
          {authorText}
        </text>
        {contextText && (
          <text
            x={width / 2}
            y={startY + quoteLines.length * lineHeight + 114}
            textAnchor="middle"
            fill="#94A3B8"
            fontSize={23}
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
  isVertical: boolean;
  hasVideoBackdrop?: boolean;
}> = ({ scene, progress, width, height, isVertical, hasVideoBackdrop }) => {
  const data = scene.timelineComparisonData || {
    mode: 'timeline',
    heading: scene.title,
    items: [
      { label: 'Mốc 1', detail: 'Khởi điểm' },
      { label: 'Mốc 2', detail: 'Chuyển biến' },
    ],
  };
  const items = data.items.slice(0, 5);
  const mode = data.mode || 'timeline';

  const padX = isVertical ? 72 : 120;
  const headerY = isVertical ? 116 : 88;
  const ceilingY = getCaptionSafeCeilingY(height, isVertical);
  const headingLines = wrapSvgLines(data.heading, isVertical ? 24 : 44, 2);
  const headingShift = headingLines.length > 1 ? 52 : 0;
  const subheadingLine = data.subheading
    ? wrapSvgLines(data.subheading, isVertical ? 38 : 74, 1)[0] || ''
    : '';

  const renderHeader = () => (
    <g>
      {headingLines.map((hLine, hi) => (
        <text
          key={hi}
          x={padX}
          y={headerY + hi * 52}
          fill="#F8FAFC"
          fontSize={isVertical ? 42 : 46}
          fontWeight={700}
          fontFamily="Georgia, serif"
        >
          {hLine}
        </text>
      ))}
      {subheadingLine && (
        <text
          x={padX}
          y={headerY + 46 + headingShift}
          fill="#94A3B8"
          fontSize={23}
          fontFamily="'Plus Jakarta Sans', sans-serif"
        >
          {subheadingLine}
        </text>
      )}
    </g>
  );

  if (mode === 'comparison') {
    const tableW = width - padX * 2;
    const startY = headerY + 116 + headingShift;
    const availH = Math.max(240, ceilingY - startY - 24);
    const rowH = Math.min(isVertical ? 170 : 114, availH / Math.max(1, items.length));
    const leftX = padX;
    const midX = padX + tableW * 0.34;
    const rightX = padX + tableW * 0.67;

    return (
      <g>
        <rect width={width} height={height} fill={hasVideoBackdrop ? 'rgba(15, 23, 42, 0.5)' : '#0F172A'} />
        {renderHeader()}

        {/* Table Header */}
        <rect x={padX} y={startY - 56} width={tableW} height={52} rx={8} fill="#1E293B" />
        <text x={leftX + 20} y={startY - 22} fill="#94A3B8" fontSize={21} fontWeight={700}>
          TIÊU CHÍ
        </text>
        <text x={midX + 20} y={startY - 22} fill="#FBBF24" fontSize={21} fontWeight={700}>
          {wrapSvgLines(data.leftHeader || 'TRƯỚC ĐÂY', 20, 1)[0]}
        </text>
        <text x={rightX + 20} y={startY - 22} fill="#38BDF8" fontSize={21} fontWeight={700}>
          {wrapSvgLines(data.rightHeader || 'SAU BIẾN ĐỔI', 20, 1)[0]}
        </text>

        {items.map((item, idx) => {
          const itemStart = 0.08 + idx * 0.11;
          const op = interpolate(progress, [itemStart, itemStart + 0.16], [0, 1], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          });
          const y = startY + idx * rowH + 10;
          return (
            <g key={idx} opacity={op}>
              <rect
                x={padX}
                y={y}
                width={tableW}
                height={rowH - 14}
                rx={8}
                fill={idx % 2 === 0 ? 'rgba(30, 41, 59, 0.68)' : 'rgba(30, 41, 59, 0.38)'}
                stroke="rgba(148, 163, 184, 0.2)"
                strokeWidth={1}
              />
              {wrapSvgLines(item.label, isVertical ? 14 : 20, 2).map((l, li) => (
                <text
                  key={li}
                  x={leftX + 20}
                  y={y + 38 + li * 28}
                  fill="#F8FAFC"
                  fontSize={22}
                  fontWeight={700}
                >
                  {l}
                </text>
              ))}
              {wrapSvgLines(item.detail, isVertical ? 16 : 24, 2).map((l, li) => (
                <text
                  key={li}
                  x={midX + 20}
                  y={y + 38 + li * 28}
                  fill="#E2E8F0"
                  fontSize={21}
                >
                  {l}
                </text>
              ))}
              {wrapSvgLines(item.subDetail || '—', isVertical ? 16 : 24, 2).map((l, li) => (
                <text
                  key={li}
                  x={rightX + 20}
                  y={y + 38 + li * 28}
                  fill="#BAE6FD"
                  fontSize={21}
                >
                  {l}
                </text>
              ))}
            </g>
          );
        })}
      </g>
    );
  }

  const useVerticalLayout = isVertical || mode === 'timeline';
  const spineProgress = interpolate(progress, [0.05, 0.78], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  if (!useVerticalLayout && mode === 'flowchart') {
    const gap = 52;
    const boxW = Math.min(340, (width - padX * 2 - (items.length - 1) * gap) / items.length);
    const boxH = 340;
    const totalW = items.length * boxW + (items.length - 1) * gap;
    const startX = (width - totalW) / 2;
    const boxY = Math.max(headerY + 130 + headingShift, height * 0.34);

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
          const stepTitle = wrapSvgLines(`0${idx + 1}. ${item.label}`, 20, 1)[0] || item.label;
          return (
            <g key={idx} opacity={op}>
              <rect
                x={bx}
                y={boxY}
                width={boxW}
                height={boxH}
                rx={14}
                fill="#1E293B"
                stroke="#F59E0B"
                strokeOpacity={0.55}
                strokeWidth={2}
              />
              <text
                x={bx + 22}
                y={boxY + 46}
                fill="#FBBF24"
                fontSize={21}
                fontWeight={700}
                fontFamily="'JetBrains Mono', monospace"
              >
                {stepTitle}
              </text>
              {wrapSvgLines(item.detail, 20, 4).map((l, li) => (
                <text key={li} x={bx + 22} y={boxY + 106 + li * 36} fill="#F8FAFC" fontSize={24} fontWeight={600}>
                  {l}
                </text>
              ))}
              {item.subDetail &&
                wrapSvgLines(item.subDetail, 24, 2).map((l, li) => (
                  <text key={li} x={bx + 22} y={boxY + 266 + li * 28} fill="#94A3B8" fontSize={19}>
                    {l}
                  </text>
                ))}
              {idx < items.length - 1 && (
                <line
                  x1={bx + boxW + 8}
                  y1={boxY + boxH / 2}
                  x2={bx + boxW + gap - 8}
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

  // Chronological Timeline / Vertical Flowchart — dynamically fit within ceilingY!
  const spineX = isVertical ? 128 : 250;
  const topY = headerY + 114 + headingShift;
  const maxBottomY = ceilingY - 96;
  const availableSpan = Math.max(180, maxBottomY - topY);
  const stepY =
    items.length > 1
      ? Math.min(isVertical ? 260 : 148, Math.floor(availableSpan / (items.length - 1)))
      : 160;
  const cardH = Math.max(isVertical ? 140 : 102, Math.min(isVertical ? 200 : 126, stepY - 18));
  const spineLen = Math.max(100, (items.length - 1) * stepY);

  return (
    <g>
      <rect width={width} height={height} fill={hasVideoBackdrop ? 'rgba(15, 23, 42, 0.5)' : '#0F172A'} />
      {renderHeader()}

      {/* Animated Timeline Spine */}
      <line
        x1={spineX}
        y1={topY}
        x2={spineX}
        y2={topY + spineLen * spineProgress}
        stroke="#F59E0B"
        strokeWidth={4}
        strokeLinecap="round"
      />

      {items.map((item, idx) => {
        const cy = topY + idx * stepY;
        const itemStart = 0.06 + idx * 0.13;
        const op = interpolate(progress, [itemStart, itemStart + 0.16], [0, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        });
        const cardX = spineX + 46;
        const cardW = width - cardX - padX;
        const cardTopY = cy - cardH / 2 + 12;
        return (
          <g key={idx} opacity={op}>
            <circle cx={spineX} cy={cy} r={14} fill="#F59E0B" stroke="#0F172A" strokeWidth={4} />
            <rect
              x={cardX}
              y={cardTopY}
              width={cardW}
              height={cardH}
              rx={12}
              fill="#1E293B"
              stroke="rgba(148, 163, 184, 0.22)"
              strokeWidth={1.5}
            />
            <text
              x={cardX + 26}
              y={cardTopY + 34}
              fill="#FBBF24"
              fontSize={22}
              fontWeight={700}
              fontFamily="'JetBrains Mono', monospace"
            >
              {wrapSvgLines(item.label, 34, 1)[0] || item.label}
            </text>
            <text
              x={cardX + 26}
              y={cardTopY + 68}
              fill="#F8FAFC"
              fontSize={isVertical ? 28 : 26}
              fontWeight={700}
              fontFamily="'Plus Jakarta Sans', sans-serif"
            >
              {wrapSvgLines(item.detail, isVertical ? 32 : 54, 1)[0] || item.detail}
            </text>
            {item.subDetail && cardH >= 108 && (
              <text
                x={cardX + 26}
                y={cardTopY + 98}
                fill="#CBD5E1"
                fontSize={20}
                fontFamily="'Plus Jakarta Sans', sans-serif"
              >
                {wrapSvgLines(item.subDetail, isVertical ? 38 : 66, 1)[0] || item.subDetail}
              </text>
            )}
          </g>
        );
      })}
    </g>
  );
};

// ── 6. Animated 2D Schematic Diagram ─────────────────────────────────────────

const SchematicDiagramSvg: React.FC<{
  scene: DocumentaryScene;
  progress: number;
  width: number;
  height: number;
  isVertical: boolean;
  hasVideoBackdrop?: boolean;
}> = ({ scene, progress, width, height, isVertical, hasVideoBackdrop }) => {
  const data = scene.schematicDiagramData || {
    heading: scene.title,
    nodes: [
      { id: 'a', label: 'Đầu vào', x: 25, y: 50, kind: 'secondary' },
      { id: 'b', label: 'Trung tâm', x: 75, y: 50, kind: 'hub' },
    ],
    edges: [{ from: 'a', to: 'b', label: 'Luồng', animated: true }],
  };

  const areaX = isVertical ? 60 : 110;
  const areaY = isVertical ? 210 : 168;
  const areaW = width - areaX * 2;
  const ceilingY = getCaptionSafeCeilingY(height, isVertical);
  const areaH = Math.max(360, ceilingY - areaY - 24);

  const boxW = isVertical ? 256 : 276;
  const boxH = isVertical ? 116 : 110;
  const minPx = areaX + boxW / 2 + 24;
  const maxPx = areaX + areaW - boxW / 2 - 24;
  const minPy = areaY + boxH / 2 + 24;
  const maxPy = areaY + areaH - boxH / 2 - 24;

  const nodeMap = new Map(
    data.nodes.map((n) => {
      const rawPx = areaX + (Math.max(5, Math.min(95, n.x)) / 100) * areaW;
      const rawPy = areaY + (Math.max(10, Math.min(90, n.y)) / 100) * areaH;
      return [
        n.id,
        {
          ...n,
          px: Math.max(minPx, Math.min(maxPx, rawPx)),
          py: Math.max(minPy, Math.min(maxPy, rawPy)),
        },
      ];
    }),
  );

  const pulseOffset = (progress * 180) % 24;
  const headingLine = wrapSvgLines(data.heading, isVertical ? 28 : 48, 1)[0] || data.heading;
  const legendLine = data.legendLabel
    ? wrapSvgLines(data.legendLabel, isVertical ? 40 : 70, 1)[0] || data.legendLabel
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

      {Array.from({ length: 11 }).map((_, idx) => {
        const gx = areaX + ((idx + 1) / 12) * areaW;
        return (
          <line
            key={`gx-${idx}`}
            x1={gx}
            y1={areaY}
            x2={gx}
            y2={areaY + areaH}
            stroke="rgba(56, 189, 248, 0.08)"
            strokeWidth={1}
          />
        );
      })}
      {Array.from({ length: 7 }).map((_, idx) => {
        const gy = areaY + ((idx + 1) / 8) * areaH;
        return (
          <line
            key={`gy-${idx}`}
            x1={areaX}
            y1={gy}
            x2={areaX + areaW}
            y2={gy}
            stroke="rgba(56, 189, 248, 0.08)"
            strokeWidth={1}
          />
        );
      })}

      {/* Header */}
      <text
        x={areaX}
        y={isVertical ? 120 : 96}
        fill="#F8FAFC"
        fontSize={isVertical ? 40 : 46}
        fontWeight={700}
        fontFamily="Georgia, serif"
      >
        {headingLine}
      </text>
      {legendLine && (
        <text
          x={areaX}
          y={isVertical ? 168 : 136}
          fill="#38BDF8"
          fontSize={22}
          fontFamily="'JetBrains Mono', monospace"
        >
          {legendLine}
        </text>
      )}

      {/* Edges with Animated Signal Pulses */}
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
        const edgeText = edge.label ? wrapSvgLines(edge.label, 22, 1)[0] || '' : '';
        const pillW = Math.max(136, Math.min(272, Math.round(measureVisualWidth(edgeText) * 11.5 + 32)));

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
            {edge.animated !== false && (
              <circle cx={dotX} cy={dotY} r={8} fill="#FBBF24" />
            )}
            {edgeText && (
              <g>
                <rect
                  x={midX - pillW / 2}
                  y={midY - 17}
                  width={pillW}
                  height={34}
                  rx={6}
                  fill="#09111E"
                  stroke="rgba(56, 189, 248, 0.4)"
                  strokeWidth={1}
                />
                <text
                  x={midX}
                  y={midY + 6}
                  textAnchor="middle"
                  fill="#BAE6FD"
                  fontSize={18}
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

      {/* Nodes */}
      {Array.from(nodeMap.values()).map((node, idx) => {
        const nodeOp = interpolate(progress, [0.04 + idx * 0.08, 0.2 + idx * 0.08], [0, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        });
        const isHub = node.kind === 'hub';
        const isPrimary = node.kind === 'primary';
        const strokeColor = isHub ? '#F59E0B' : isPrimary ? '#10B981' : '#38BDF8';
        const nodeTitleLines = wrapSvgLines(node.label, isVertical ? 16 : 18, 2);
        const nodeSubLine = node.subLabel ? wrapSvgLines(node.subLabel, isVertical ? 20 : 22, 1)[0] || '' : '';
        return (
          <g key={node.id} opacity={nodeOp}>
            {isHub && (
              <rect
                x={node.px - boxW / 2 - 8}
                y={node.py - boxH / 2 - 8}
                width={boxW + 16}
                height={boxH + 16}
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
              stroke={strokeColor}
              strokeWidth={2.5}
            />
            {nodeTitleLines.map((nl, nli) => (
              <text
                key={nli}
                x={node.px}
                y={
                  node.py -
                  (nodeTitleLines.length > 1 ? 14 : nodeSubLine ? 4 : -8) +
                  nli * 26
                }
                textAnchor="middle"
                fill="#F8FAFC"
                fontSize={nodeTitleLines.length > 1 ? 21 : 23}
                fontWeight={700}
                fontFamily="'Plus Jakarta Sans', sans-serif"
              >
                {nl}
              </text>
            ))}
            {nodeSubLine && (
              <text
                x={node.px}
                y={node.py + (nodeTitleLines.length > 1 ? 36 : 30)}
                textAnchor="middle"
                fill="#94A3B8"
                fontSize={18}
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

// ── 7. Bootstrap 5 / Modern CSS / Custom Studio Component Overlay ────────────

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
  progress: number;
  width: number;
  height: number;
  isVertical: boolean;
}> = ({ overlay, progress, width, height, isVertical }) => {
  const variant = String(overlay.variant || 'bs-card-header').trim();
  const accent = overlay.accentColor || (variant.startsWith('bs-alert') ? '#F59E0B' : variant.startsWith('css-') ? '#38BDF8' : '#2563EB');
  const op = interpolate(progress, [0.06, 0.24], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const slideY = interpolate(progress, [0.06, 0.26], [14, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });

  const items = Array.isArray(overlay.items) ? overlay.items.slice(0, 4) : [];
  const customDef = getCustomComponentByVariant(variant);
  const sidePad = isVertical ? 64 : 84;
  const ceilingY = getCaptionSafeCeilingY(height, isVertical);
  const cardW = isVertical ? width - sidePad * 2 : Math.min(540, Math.round(width * 0.31));
  const hasBento = variant === 'css-bento-stats' && items.length >= 2;
  const cardH = customDef?.primitives?.length
    ? 230
    : hasBento
      ? 250
      : 132 + (overlay.subtitle ? 36 : 0) + (items.length > 0 ? Math.min(items.length, 3) * 34 + 12 : 0) + (typeof overlay.progressPercent === 'number' || variant === 'bs-progress-meter' ? 32 : 0);

  const placement = overlay.placement || 'bottom-right';
  const cardX =
    placement === 'center-low' || isVertical
      ? (width - cardW) / 2
      : width - cardW - sidePad;
  const cardY =
    placement === 'top-right'
      ? isVertical
        ? 86
        : 54
      : Math.max(80, ceilingY - cardH - 12);

  if (customDef && customDef.primitives.length > 0) {
    return (
      <g opacity={op} transform={`translate(0, ${slideY})`}>
        <rect
          x={cardX}
          y={cardY}
          width={cardW}
          height={cardH}
          rx={16}
          fill="rgba(15, 23, 42, 0.88)"
          stroke={accent}
          strokeWidth={2}
        />
        {renderCustomPrimitivesGroup(customDef.primitives, cardX + 12, cardY + 12, cardW - 24, cardH - 24)}
      </g>
    );
  }

  const badgeText = overlay.badge || (variant.startsWith('bs-') ? 'BOOTSTRAP UI' : variant.startsWith('css-') ? 'CSS CARD' : 'STUDIO CARD');
  const titleLines = wrapSvgLines(overlay.title, isVertical ? 32 : 28, 2);
  const subLines = overlay.subtitle ? wrapSvgLines(overlay.subtitle, isVertical ? 40 : 34, 2) : [];
  const pct = Math.max(0, Math.min(100, overlay.progressPercent ?? 76));
  const animatedPct = pct * clamp01(progress * 2.2);

  const isHeaderBar = variant === 'bs-card-header' || variant === 'bs-modal-quiz' || variant === 'css-browser-mockup';
  const isAlertStripe = variant === 'bs-alert-tip' || variant === 'css-sticky-note';
  const isBadgeCluster = variant === 'bs-badge-cluster' || variant === 'bs-breadcrumb-path';

  return (
    <g opacity={op} transform={`translate(0, ${slideY})`}>
      {/* Card Shell */}
      <rect
        x={cardX}
        y={cardY}
        width={cardW}
        height={cardH}
        rx={14}
        fill={variant === 'css-sticky-note' ? '#FEF3C7' : 'rgba(15, 23, 42, 0.92)'}
        stroke={accent}
        strokeOpacity={0.65}
        strokeWidth={2}
      />

      {/* Alert Left Stripe or Header Bar */}
      {isAlertStripe && (
        <rect x={cardX} y={cardY} width={10} height={cardH} rx={4} fill={accent} />
      )}
      {isHeaderBar && (
        <g>
          <rect x={cardX} y={cardY} width={cardW} height={46} rx={12} fill={accent} />
          <rect x={cardX} y={cardY + 26} width={cardW} height={20} fill={accent} />
          {variant === 'css-browser-mockup' && (
            <g>
              <circle cx={cardX + 24} cy={cardY + 23} r={5.5} fill="#FCA5A5" />
              <circle cx={cardX + 42} cy={cardY + 23} r={5.5} fill="#FDE047" />
              <circle cx={cardX + 60} cy={cardY + 23} r={5.5} fill="#86EFAC" />
            </g>
          )}
        </g>
      )}

      {/* Badge / Top Pill */}
      <text
        x={cardX + (variant === 'css-browser-mockup' ? 82 : 24)}
        y={cardY + (isHeaderBar ? 30 : 34)}
        fill={isHeaderBar ? '#FFFFFF' : variant === 'css-sticky-note' ? '#92400E' : accent}
        fontSize={16}
        fontWeight={800}
        letterSpacing={1.5}
        fontFamily="'JetBrains Mono', monospace"
      >
        {wrapSvgLines(badgeText.toUpperCase(), 26, 1)[0]}
      </text>

      {/* Card Headline */}
      {titleLines.map((tl, ti) => (
        <text
          key={ti}
          x={cardX + 24}
          y={cardY + (isHeaderBar ? 80 : 72) + ti * 30}
          fill={variant === 'css-sticky-note' ? '#1C1917' : '#F8FAFC'}
          fontSize={23}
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
          x={cardX + 24}
          y={cardY + (isHeaderBar ? 82 : 74) + titleLines.length * 30 + si * 24}
          fill={variant === 'css-sticky-note' ? '#451A03' : '#CBD5E1'}
          fontSize={18}
          fontFamily="'Plus Jakarta Sans', sans-serif"
        >
          {sl}
        </text>
      ))}

      {/* Progress Meter (Bootstrap Progress Bar) */}
      {(variant === 'bs-progress-meter' || typeof overlay.progressPercent === 'number') && (
        <g>
          <rect
            x={cardX + 24}
            y={cardY + cardH - 42}
            width={cardW - 108}
            height={16}
            rx={8}
            fill="rgba(148, 163, 184, 0.25)"
          />
          <rect
            x={cardX + 24}
            y={cardY + cardH - 42}
            width={Math.max(12, ((cardW - 108) * animatedPct) / 100)}
            height={16}
            rx={8}
            fill={accent}
          />
          <text
            x={cardX + cardW - 24}
            y={cardY + cardH - 28}
            textAnchor="end"
            fill="#FBBF24"
            fontSize={18}
            fontWeight={700}
            fontFamily="'JetBrains Mono', monospace"
          >
            {Math.round(pct)}%
          </text>
        </g>
      )}

      {/* Bento 2x2 Grid */}
      {hasBento && (
        <g>
          {items.slice(0, 4).map((it, ii) => {
            const col = ii % 2;
            const row = Math.floor(ii / 2);
            const cellW = (cardW - 60) / 2;
            const cellX = cardX + 24 + col * (cellW + 12);
            const cellY = cardY + cardH - 122 + row * 54;
            return (
              <g key={ii}>
                <rect
                  x={cellX}
                  y={cellY}
                  width={cellW}
                  height={44}
                  rx={8}
                  fill="rgba(30, 41, 59, 0.85)"
                  stroke="rgba(148, 163, 184, 0.25)"
                  strokeWidth={1}
                />
                <text
                  x={cellX + 12}
                  y={cellY + 28}
                  fill="#E2E8F0"
                  fontSize={16}
                  fontWeight={600}
                  fontFamily="'Plus Jakarta Sans', sans-serif"
                >
                  {wrapSvgLines(it, 18, 1)[0]}
                </text>
              </g>
            );
          })}
        </g>
      )}

      {/* Standard List / Badge Cluster */}
      {!hasBento && items.length > 0 && (
        <g>
          {items.slice(0, 3).map((it, ii) => {
            const baseListY =
              cardY +
              (isHeaderBar ? 88 : 80) +
              titleLines.length * 30 +
              subLines.length * 24 +
              ii * 30;
            const prefix = isBadgeCluster ? '◆' : `${ii + 1}.`;
            return (
              <text
                key={ii}
                x={cardX + 24}
                y={baseListY}
                fill={variant === 'css-sticky-note' ? '#78350F' : '#E2E8F0'}
                fontSize={18}
                fontWeight={500}
                fontFamily="'Plus Jakarta Sans', sans-serif"
              >
                {prefix} {wrapSvgLines(it, isVertical ? 36 : 32, 1)[0]}
              </text>
            );
          })}
        </g>
      )}
    </g>
  );
};

// ── Lower-Third Synchronized Narration Caption ───────────────────────────────

const NarrationCaptionOverlay: React.FC<{
  narration: string;
  progress: number;
  width: number;
  height: number;
  isVertical: boolean;
}> = ({ narration, progress, width, height, isVertical }) => {
  const clean = String(narration || '').replace(/\s+/g, ' ').trim();
  if (!clean) return null;

  const hasWideChars = RE_WIDE_CHAR.test(clean);
  const spaceCount = (clean.match(/ /g) || []).length;

  let lineText = '';
  if (hasWideChars || (spaceCount === 0 && clean.length > 24)) {
    const chars = Array.from(clean);
    const pageBudgetChars = isVertical ? 26 : 44;
    const totalPages = Math.max(1, Math.ceil(chars.length / pageBudgetChars));
    const pageIdx = Math.min(totalPages - 1, Math.floor(progress * totalPages));
    const start = pageIdx * pageBudgetChars;
    lineText = chars.slice(start, start + pageBudgetChars).join('').trim();
  } else {
    const words = clean.split(' ').filter(Boolean);
    const activeIdx = Math.min(words.length - 1, Math.floor(progress * words.length));
    const windowSize = isVertical ? 10 : 16;
    const pageIdx = Math.floor(activeIdx / windowSize);
    lineText = words.slice(pageIdx * windowSize, (pageIdx + 1) * windowSize).join(' ');
  }

  const lines = wrapSvgLines(lineText, isVertical ? 34 : 72, 2);
  if (lines.length === 0) return null;

  const boxW = isVertical ? width - 96 : width - 320;
  const boxH = lines.length > 1 ? 106 : 74;
  const boxX = (width - boxW) / 2;
  const boxY = height - boxH - (isVertical ? 84 : 42);

  return (
    <g>
      <rect
        x={boxX}
        y={boxY}
        width={boxW}
        height={boxH}
        rx={12}
        fill="rgba(9, 11, 16, 0.86)"
        stroke="rgba(255, 255, 255, 0.14)"
        strokeWidth={1.5}
      />
      {lines.map((l, i) => (
        <text
          key={i}
          x={width / 2}
          y={boxY + (lines.length > 1 ? 42 : 46) + i * 38}
          textAnchor="middle"
          fill="#F8FAFC"
          fontSize={isVertical ? 28 : 27}
          fontWeight={500}
          fontFamily="'Plus Jakarta Sans', 'Hiragino Sans', 'Yu Gothic', sans-serif"
        >
          {l}
        </text>
      ))}
    </g>
  );
};

// ── Master Pure SVG Scene Renderer ───────────────────────────────────────────

export const DocumentarySceneSvg: React.FC<DocumentarySvgRenderProps> = ({
  scene,
  localFrame,
  durationFrames,
  aspectRatio,
  resolvedImageUrl,
  hasVideoBackdrop = false,
  showNarrationCaption = true,
}) => {
  const { width, height } = getDocumentaryDimensions(aspectRatio);
  const isVertical = aspectRatio === '9:16';
  const safeDurFrames = Math.max(1, durationFrames);
  const progress = clamp01(localFrame / safeDurFrames);

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${width} ${height}`}
      width="100%"
      height="100%"
      style={{
        display: 'block',
        position: 'relative',
        zIndex: 2,
        background: hasVideoBackdrop ? 'transparent' : '#0B0E14',
      }}
    >
      {scene.templateId === 'chapter-card' && (
        <ChapterCardSvg
          scene={scene}
          progress={progress}
          width={width}
          height={height}
          isVertical={isVertical}
          hasVideoBackdrop={hasVideoBackdrop}
        />
      )}
      {scene.templateId === 'archival-photo' && (
        <ArchivalPhotoSvg
          scene={scene}
          progress={progress}
          width={width}
          height={height}
          isVertical={isVertical}
          resolvedImageUrl={resolvedImageUrl}
          hasVideoBackdrop={hasVideoBackdrop}
        />
      )}
      {scene.templateId === 'document-zoom' && (
        <DocumentZoomSvg
          scene={scene}
          progress={progress}
          width={width}
          height={height}
          isVertical={isVertical}
          hasVideoBackdrop={hasVideoBackdrop}
        />
      )}
      {scene.templateId === 'quote-card' && (
        <HistoricalQuoteSvg
          scene={scene}
          progress={progress}
          width={width}
          height={height}
          isVertical={isVertical}
          hasVideoBackdrop={hasVideoBackdrop}
        />
      )}
      {scene.templateId === 'timeline-comparison' && (
        <TimelineComparisonSvg
          scene={scene}
          progress={progress}
          width={width}
          height={height}
          isVertical={isVertical}
          hasVideoBackdrop={hasVideoBackdrop}
        />
      )}
      {scene.templateId === 'schematic-diagram' && (
        <SchematicDiagramSvg
          scene={scene}
          progress={progress}
          width={width}
          height={height}
          isVertical={isVertical}
          hasVideoBackdrop={hasVideoBackdrop}
        />
      )}

      {scene.componentOverlay && (
        <ComponentOverlaySvg
          overlay={scene.componentOverlay}
          progress={progress}
          width={width}
          height={height}
          isVertical={isVertical}
        />
      )}

      {showNarrationCaption && (
        <NarrationCaptionOverlay
          narration={scene.narration}
          progress={progress}
          width={width}
          height={height}
          isVertical={isVertical}
        />
      )}

      {/* Subtle Documentary Top Progress Line */}
      <rect x={0} y={0} width={width * progress} height={4} fill="#F59E0B" opacity={0.85} />
    </svg>
  );
};
