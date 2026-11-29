import React from 'react';
import { Easing, interpolate } from 'remotion';
import {
  DocumentaryAspectRatio,
  DocumentaryScene,
} from '../../engine/documentarySchema';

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
  const frameY = isVertical ? 140 : 76;
  const frameW = width - padX * 2;
  const frameH = isVertical ? 1180 : 710;
  return { padX, frameY, frameW, frameH };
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
          // Last allowed line: pack remainder and truncate with ellipsis if overflowing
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
        // Prefer breaking shortly after sentence/clause punctuation if available in tail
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

  const ruleW = interpolate(progress, [0, 0.3], [isVertical ? 220 : 320, isVertical ? 680 : 960], {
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
  const cy = height * (isVertical ? 0.44 : 0.47);
  const titleLines = wrapSvgLines(data.title, isVertical ? 20 : 32, 3);
  const subLines = wrapSvgLines(data.subtitle, isVertical ? 34 : 58, 3);
  const titleFontSize = isVertical ? 76 : 88;
  const titleLeading = isVertical ? 94 : 108;

  return (
    <g>
      <defs>
        <radialGradient id={`chap-bg-${scene.index}`} cx="50%" cy="45%" r="72%">
          <stop offset="0%" stopColor="#1E2430" stopOpacity={hasVideoBackdrop ? 0.45 : 1} />
          <stop offset="100%" stopColor="#0B0E14" stopOpacity={hasVideoBackdrop ? 0.72 : 1} />
        </radialGradient>
      </defs>
      <rect width={width} height={height} fill={`url(#chap-bg-${scene.index})`} />

      {/* Subtle architectural frame lines */}
      <rect
        x={isVertical ? 56 : 96}
        y={isVertical ? 84 : 72}
        width={width - (isVertical ? 112 : 192)}
        height={height - (isVertical ? 260 : 210)}
        fill="none"
        stroke="rgba(226, 232, 240, 0.12)"
        strokeWidth={2}
      />

      {/* Chapter Index + Era */}
      <g opacity={titleOpacity}>
        <text
          x={cx}
          y={cy - (titleLines.length * titleLeading) / 2 - 84}
          textAnchor="middle"
          fill={accent}
          fontSize={isVertical ? 28 : 26}
          fontWeight={700}
          letterSpacing={6}
          fontFamily="'JetBrains Mono', monospace"
        >
          {data.chapterNumber.toUpperCase()}
        </text>
        <text
          x={cx}
          y={cy - (titleLines.length * titleLeading) / 2 - 36}
          textAnchor="middle"
          fill="#94A3B8"
          fontSize={isVertical ? 24 : 22}
          fontWeight={500}
          letterSpacing={3}
          fontFamily="'Plus Jakarta Sans', sans-serif"
        >
          {data.eraLabel}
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
        y1={cy + (titleLines.length * titleLeading) / 2 + 44}
        x2={cx + ruleW / 2}
        y2={cy + (titleLines.length * titleLeading) / 2 + 44}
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
            y={cy + (titleLines.length * titleLeading) / 2 + 106 + i * 44}
            textAnchor="middle"
            fill="#CBD5E1"
            fontSize={isVertical ? 32 : 30}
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

  const padX = isVertical ? 64 : 120;
  const frameY = isVertical ? 140 : 76;
  const frameW = width - padX * 2;
  const frameH = isVertical ? 1180 : 710;

  let scale = 1;
  let tx = 0;
  let ty = 0;
  const p = easeOutCubic(progress);

  if (dir === 'zoom-in') {
    scale = 1.0 + p * 0.16;
    tx = -p * frameW * 0.04;
    ty = -p * frameH * 0.03;
  } else if (dir === 'zoom-out') {
    scale = 1.18 - p * 0.14;
    tx = -(1 - p) * frameW * 0.03;
    ty = -(1 - p) * frameH * 0.02;
  } else if (dir === 'pan-left') {
    scale = 1.14;
    tx = -p * frameW * 0.1;
    ty = -frameH * 0.04;
  } else {
    scale = 1.14;
    tx = -(1 - p) * frameW * 0.1;
    ty = -frameH * 0.04;
  }

  const captionOpacity = interpolate(progress, [0.08, 0.28], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const titleLines = wrapSvgLines(data.title, isVertical ? 28 : 48, 2);
  const captionLines = wrapSvgLines(data.caption, isVertical ? 42 : 76, 2);
  const clipId = `archival-clip-${scene.index}`;

  return (
    <g>
      {hasVideoBackdrop ? (
        /* Four matte bars framing a transparent window so the underlying <video> plays inside */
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
          <rect x={padX} y={frameY} width={frameW} height={frameH} rx={8} />
        </clipPath>
        <linearGradient id={`archival-vignette-${scene.index}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="rgba(10,12,16,0.22)" />
          <stop offset="65%" stopColor="rgba(10,12,16,0.08)" />
          <stop offset="100%" stopColor="rgba(10,12,16,0.72)" />
        </linearGradient>
      </defs>

      {/* Outer Archival Mount */}
      <rect
        x={padX - 10}
        y={frameY - 10}
        width={frameW + 20}
        height={frameH + 20}
        rx={12}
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
              /* Rich procedural archival engraving plate when no raster photo is attached */
              <g>
                <rect width={frameW} height={frameH} fill="#2A251D" />
                <circle
                  cx={frameW * 0.5}
                  cy={frameH * 0.45}
                  r={Math.min(frameW, frameH) * 0.34}
                  fill="none"
                  stroke="#C2A878"
                  strokeOpacity={0.35}
                  strokeWidth={2}
                  strokeDasharray="8 6"
                />
                <circle
                  cx={frameW * 0.5}
                  cy={frameH * 0.45}
                  r={Math.min(frameW, frameH) * 0.24}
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
                  y={frameH * 0.43}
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
                  y={frameH * 0.51}
                  textAnchor="middle"
                  fill="#BFA980"
                  fontSize={isVertical ? 22 : 24}
                  fontFamily="'JetBrains Mono', monospace"
                >
                  {data.imageQuery || data.title}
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

      {/* Archival Plate Metadata Bar */}
      <g opacity={captionOpacity}>
        <text
          x={padX + 24}
          y={frameY + frameH - 94}
          fill="#F59E0B"
          fontSize={22}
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
            x={padX + 24}
            y={frameY + frameH - 48 + i * 40}
            fill="#F8FAFC"
            fontSize={isVertical ? 34 : 36}
            fontWeight={700}
            fontFamily="Georgia, serif"
          >
            {line}
          </text>
        ))}
        {captionLines.map((line, i) => (
          <text
            key={i}
            x={padX}
            y={frameY + frameH + 56 + i * 36}
            fill="#CBD5E1"
            fontSize={isVertical ? 28 : 26}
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

  const p = easeOutCubic(progress);
  const zoomScale = 1.0 + p * 0.1;
  const zoomY = -p * (isVertical ? 45 : 28);
  const highlightSweep = interpolate(progress, [0.22, 0.72], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });
  const noteOpacity = interpolate(progress, [0.45, 0.72], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const sheetW = isVertical ? 940 : 1440;
  const sheetH = isVertical ? 1140 : 690;
  const sheetX = (width - sheetW) / 2;
  const sheetY = isVertical ? 160 : 88;
  const maxChars = isVertical ? 40 : 64;

  // Flatten excerptLines into wrapped lines and identify which lines contain highlightText
  const highlightLower = (data.highlightText || '').trim().toLowerCase();
  const displayRows: Array<{ text: string; highlighted: boolean }> = [];
  for (const rawLine of data.excerptLines) {
    const wrapped = wrapSvgLines(rawLine, maxChars, 3);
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
  const visibleRows = displayRows.slice(0, isVertical ? 11 : 7);

  return (
    <g>
      <rect width={width} height={height} fill={hasVideoBackdrop ? 'rgba(22, 20, 18, 0.45)' : '#161412'} />
      <defs>
        <clipPath id={`doc-clip-${scene.index}`}>
          <rect x={sheetX} y={sheetY} width={sheetW} height={sheetH} rx={10} />
        </clipPath>
      </defs>

      <g clipPath={`url(#doc-clip-${scene.index})`}>
        <g
          transform={`translate(${width / 2}, ${sheetY + sheetH / 2 + zoomY}) scale(${zoomScale}) translate(${-width / 2}, ${-(sheetY + sheetH / 2)})`}
        >
          {/* Aged Paper Sheet */}
          <rect x={sheetX} y={sheetY} width={sheetW} height={sheetH} rx={10} fill="#F5EEDB" />
          <rect
            x={sheetX + 18}
            y={sheetY + 18}
            width={sheetW - 36}
            height={sheetH - 36}
            fill="none"
            stroke="#C7B89B"
            strokeWidth={1.5}
          />

          {/* Document Header */}
          <text
            x={sheetX + 64}
            y={sheetY + 84}
            fill="#78350F"
            fontSize={22}
            fontWeight={700}
            letterSpacing={2}
            fontFamily="'JetBrains Mono', monospace"
          >
            {(data.archiveRef || 'ARCHIVE').toUpperCase()} · {data.dateLabel || ''}
          </text>
          <text
            x={sheetX + 64}
            y={sheetY + 138}
            fill="#1C1917"
            fontSize={isVertical ? 40 : 44}
            fontWeight={700}
            fontFamily="Georgia, serif"
          >
            {wrapSvgLines(data.documentTitle, isVertical ? 32 : 52, 1)[0] || data.documentTitle}
          </text>
          <line
            x1={sheetX + 64}
            y1={sheetY + 168}
            x2={sheetX + sheetW - 64}
            y2={sheetY + 168}
            stroke="#D6C9AF"
            strokeWidth={2}
          />

          {/* Document Body Lines with Animated Amber Highlight */}
          {visibleRows.map((row, idx) => {
            const lineY = sheetY + 245 + idx * (isVertical ? 68 : 64);
            const hlWidth = (sheetW - 128) * highlightSweep;
            return (
              <g key={idx}>
                {row.highlighted && (
                  <rect
                    x={sheetX + 56}
                    y={lineY - 36}
                    width={Math.max(0, hlWidth)}
                    height={48}
                    rx={6}
                    fill="rgba(245, 158, 11, 0.34)"
                  />
                )}
                <text
                  x={sheetX + 64}
                  y={lineY}
                  fill={row.highlighted ? '#1C1917' : '#3F3A32'}
                  fontSize={isVertical ? 32 : 31}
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

      {/* Marginalia Callout */}
      {data.annotation && (
        <g opacity={noteOpacity}>
          <rect
            x={sheetX + 40}
            y={sheetY + sheetH + 28}
            width={sheetW - 80}
            height={66}
            rx={8}
            fill="#27211B"
            stroke="#D97706"
            strokeOpacity={0.6}
            strokeWidth={1.5}
          />
          <text
            x={width / 2}
            y={sheetY + sheetH + 70}
            textAnchor="middle"
            fill="#FCD34D"
            fontSize={isVertical ? 26 : 25}
            fontWeight={600}
            fontFamily="'Plus Jakarta Sans', sans-serif"
          >
            {data.annotation}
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
  const quoteLines = wrapSvgLines(data.quote, isVertical ? 26 : 46, 5);
  const fontSize = isVertical ? 54 : 56;
  const lineHeight = isVertical ? 76 : 78;
  const startY =
    height * (isVertical ? 0.38 : 0.42) - ((quoteLines.length - 1) * lineHeight) / 2;

  const glyphOpacity = interpolate(progress, [0, 0.2], [0, 0.22], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const authorOpacity = interpolate(progress, [0.35, 0.65], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <g>
      <rect width={width} height={height} fill={hasVideoBackdrop ? 'rgba(20, 24, 32, 0.42)' : '#141820'} />
      <rect
        x={isVertical ? 56 : 140}
        y={isVertical ? 110 : 88}
        width={width - (isVertical ? 112 : 280)}
        height={height - (isVertical ? 320 : 250)}
        rx={12}
        fill={hasVideoBackdrop ? 'rgba(26, 32, 44, 0.72)' : '#1A202C'}
        stroke="rgba(226, 232, 240, 0.14)"
        strokeWidth={1.5}
      />

      {/* Giant Editorial Quotation Glyph */}
      <text
        x={isVertical ? 104 : 210}
        y={isVertical ? 290 : 240}
        fill="#F59E0B"
        opacity={glyphOpacity}
        fontSize={220}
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
        const lineYOffset = interpolate(progress, [lineStart, lineStart + 0.2], [18, 0], {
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

      {/* Attribution */}
      <g opacity={authorOpacity}>
        <line
          x1={width / 2 - 120}
          y1={startY + quoteLines.length * lineHeight + 28}
          x2={width / 2 + 120}
          y2={startY + quoteLines.length * lineHeight + 28}
          stroke="#F59E0B"
          strokeWidth={3}
        />
        <text
          x={width / 2}
          y={startY + quoteLines.length * lineHeight + 88}
          textAnchor="middle"
          fill="#FBBF24"
          fontSize={34}
          fontWeight={700}
          fontFamily="'Plus Jakarta Sans', sans-serif"
        >
          {data.author}
        </text>
        <text
          x={width / 2}
          y={startY + quoteLines.length * lineHeight + 132}
          textAnchor="middle"
          fill="#94A3B8"
          fontSize={24}
          fontFamily="'Plus Jakarta Sans', sans-serif"
        >
          {data.roleOrContext}
          {data.yearLabel ? ` · ${data.yearLabel}` : ''}
        </text>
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
  const headerY = isVertical ? 140 : 108;

  if (mode === 'comparison') {
    const tableW = width - padX * 2;
    const rowH = isVertical ? 170 : 112;
    const startY = headerY + 130;
    const leftX = padX;
    const midX = padX + tableW * 0.34;
    const rightX = padX + tableW * 0.67;

    return (
      <g>
        <rect width={width} height={height} fill={hasVideoBackdrop ? 'rgba(15, 23, 42, 0.5)' : '#0F172A'} />
        <text
          x={padX}
          y={headerY}
          fill="#F8FAFC"
          fontSize={isVertical ? 46 : 50}
          fontWeight={700}
          fontFamily="Georgia, serif"
        >
          {data.heading}
        </text>
        {data.subheading && (
          <text
            x={padX}
            y={headerY + 46}
            fill="#94A3B8"
            fontSize={24}
            fontFamily="'Plus Jakarta Sans', sans-serif"
          >
            {data.subheading}
          </text>
        )}

        {/* Table Header */}
        <rect x={padX} y={startY - 56} width={tableW} height={54} rx={8} fill="#1E293B" />
        <text x={leftX + 20} y={startY - 22} fill="#94A3B8" fontSize={22} fontWeight={700}>
          TIÊU CHÍ
        </text>
        <text x={midX + 20} y={startY - 22} fill="#FBBF24" fontSize={22} fontWeight={700}>
          {data.leftHeader || 'TRƯỚC ĐÂY'}
        </text>
        <text x={rightX + 20} y={startY - 22} fill="#38BDF8" fontSize={22} fontWeight={700}>
          {data.rightHeader || 'SAU BIẾN ĐỔI'}
        </text>

        {items.map((item, idx) => {
          const itemStart = 0.1 + idx * 0.12;
          const op = interpolate(progress, [itemStart, itemStart + 0.18], [0, 1], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          });
          const y = startY + idx * rowH + 12;
          return (
            <g key={idx} opacity={op}>
              <rect
                x={padX}
                y={y}
                width={tableW}
                height={rowH - 14}
                rx={8}
                fill={idx % 2 === 0 ? 'rgba(30, 41, 59, 0.65)' : 'rgba(30, 41, 59, 0.35)'}
                stroke="rgba(148, 163, 184, 0.18)"
                strokeWidth={1}
              />
              {wrapSvgLines(item.label, 18, 2).map((l, li) => (
                <text
                  key={li}
                  x={leftX + 20}
                  y={y + 42 + li * 30}
                  fill="#F8FAFC"
                  fontSize={24}
                  fontWeight={700}
                >
                  {l}
                </text>
              ))}
              {wrapSvgLines(item.detail, isVertical ? 18 : 26, 3).map((l, li) => (
                <text
                  key={li}
                  x={midX + 20}
                  y={y + 42 + li * 30}
                  fill="#E2E8F0"
                  fontSize={22}
                >
                  {l}
                </text>
              ))}
              {wrapSvgLines(item.subDetail || '—', isVertical ? 18 : 26, 3).map((l, li) => (
                <text
                  key={li}
                  x={rightX + 20}
                  y={y + 42 + li * 30}
                  fill="#BAE6FD"
                  fontSize={22}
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

  // Timeline & Flowchart modes (vertical spine in 9:16, horizontal or vertical rail in 16:9)
  const useVerticalLayout = isVertical || mode === 'timeline';
  const spineProgress = interpolate(progress, [0.05, 0.78], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  if (!useVerticalLayout && mode === 'flowchart') {
    const boxW = Math.min(340, (width - padX * 2 - (items.length - 1) * 60) / items.length);
    const boxH = 340;
    const totalW = items.length * boxW + (items.length - 1) * 60;
    const startX = (width - totalW) / 2;
    const boxY = height * 0.34;

    return (
      <g>
        <rect width={width} height={height} fill={hasVideoBackdrop ? 'rgba(15, 23, 42, 0.5)' : '#0F172A'} />
        <text
          x={padX}
          y={headerY}
          fill="#F8FAFC"
          fontSize={50}
          fontWeight={700}
          fontFamily="Georgia, serif"
        >
          {data.heading}
        </text>
        {data.subheading && (
          <text x={padX} y={headerY + 46} fill="#94A3B8" fontSize={24}>
            {data.subheading}
          </text>
        )}

        {items.map((item, idx) => {
          const itemStart = 0.08 + idx * 0.14;
          const op = interpolate(progress, [itemStart, itemStart + 0.18], [0, 1], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          });
          const bx = startX + idx * (boxW + 60);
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
                x={bx + 24}
                y={boxY + 48}
                fill="#FBBF24"
                fontSize={22}
                fontWeight={700}
                fontFamily="'JetBrains Mono', monospace"
              >
                0{idx + 1}. {item.label}
              </text>
              {wrapSvgLines(item.detail, 22, 4).map((l, li) => (
                <text key={li} x={bx + 24} y={boxY + 112 + li * 38} fill="#F8FAFC" fontSize={26} fontWeight={600}>
                  {l}
                </text>
              ))}
              {item.subDetail &&
                wrapSvgLines(item.subDetail, 26, 2).map((l, li) => (
                  <text key={li} x={bx + 24} y={boxY + 265 + li * 30} fill="#94A3B8" fontSize={20}>
                    {l}
                  </text>
                ))}
              {idx < items.length - 1 && (
                <line
                  x1={bx + boxW + 8}
                  y1={boxY + boxH / 2}
                  x2={bx + boxW + 52}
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

  // Chronological Timeline / Vertical Flowchart
  const spineX = isVertical ? 140 : 280;
  const topY = headerY + 120;
  const stepY = isVertical ? 260 : 168;
  const spineLen = Math.max(120, (items.length - 1) * stepY);

  return (
    <g>
      <rect width={width} height={height} fill={hasVideoBackdrop ? 'rgba(15, 23, 42, 0.5)' : '#0F172A'} />
      <text
        x={padX}
        y={headerY}
        fill="#F8FAFC"
        fontSize={isVertical ? 46 : 50}
        fontWeight={700}
        fontFamily="Georgia, serif"
      >
        {data.heading}
      </text>
      {data.subheading && (
        <text x={padX} y={headerY + 46} fill="#94A3B8" fontSize={24}>
          {data.subheading}
        </text>
      )}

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
        const itemStart = 0.06 + idx * 0.14;
        const op = interpolate(progress, [itemStart, itemStart + 0.18], [0, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        });
        const cardX = spineX + 46;
        const cardW = width - cardX - padX;
        return (
          <g key={idx} opacity={op}>
            <circle cx={spineX} cy={cy} r={14} fill="#F59E0B" stroke="#0F172A" strokeWidth={4} />
            <rect
              x={cardX}
              y={cy - 44}
              width={cardW}
              height={isVertical ? 190 : 126}
              rx={12}
              fill="#1E293B"
              stroke="rgba(148, 163, 184, 0.2)"
              strokeWidth={1.5}
            />
            <text
              x={cardX + 28}
              y={cy - 4}
              fill="#FBBF24"
              fontSize={24}
              fontWeight={700}
              fontFamily="'JetBrains Mono', monospace"
            >
              {item.label}
            </text>
            <text
              x={cardX + 28}
              y={cy + 36}
              fill="#F8FAFC"
              fontSize={isVertical ? 30 : 28}
              fontWeight={700}
              fontFamily="'Plus Jakarta Sans', sans-serif"
            >
              {wrapSvgLines(item.detail, isVertical ? 34 : 56, 1)[0] || item.detail}
            </text>
            {item.subDetail && (
              <text
                x={cardX + 28}
                y={cy + 72}
                fill="#CBD5E1"
                fontSize={22}
                fontFamily="'Plus Jakarta Sans', sans-serif"
              >
                {wrapSvgLines(item.subDetail, isVertical ? 40 : 68, 1)[0] || item.subDetail}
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
  const areaY = isVertical ? 230 : 180;
  const areaW = width - areaX * 2;
  const areaH = isVertical ? 1240 : 660;

  const nodeMap = new Map(
    data.nodes.map((n) => [
      n.id,
      {
        ...n,
        px: areaX + (Math.max(8, Math.min(92, n.x)) / 100) * areaW,
        py: areaY + (Math.max(12, Math.min(88, n.y)) / 100) * areaH,
      },
    ]),
  );

  const pulseOffset = (progress * 180) % 24;

  return (
    <g>
      {/* Blueprint Grid Background */}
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
        y={isVertical ? 130 : 108}
        fill="#F8FAFC"
        fontSize={isVertical ? 42 : 48}
        fontWeight={700}
        fontFamily="Georgia, serif"
      >
        {data.heading}
      </text>
      {data.legendLabel && (
        <text
          x={areaX}
          y={isVertical ? 178 : 148}
          fill="#38BDF8"
          fontSize={22}
          fontFamily="'JetBrains Mono', monospace"
        >
          {data.legendLabel}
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
            {edge.label && (
              <g>
                <rect
                  x={midX - 96}
                  y={midY - 18}
                  width={192}
                  height={32}
                  rx={6}
                  fill="#09111E"
                  stroke="rgba(56, 189, 248, 0.35)"
                  strokeWidth={1}
                />
                <text
                  x={midX}
                  y={midY + 5}
                  textAnchor="middle"
                  fill="#BAE6FD"
                  fontSize={18}
                  fontWeight={600}
                  fontFamily="'Plus Jakarta Sans', sans-serif"
                >
                  {edge.label}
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
        const boxW = isVertical ? 260 : 280;
        const boxH = isVertical ? 116 : 112;
        const strokeColor = isHub ? '#F59E0B' : isPrimary ? '#10B981' : '#38BDF8';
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
            <text
              x={node.px}
              y={node.py - 4}
              textAnchor="middle"
              fill="#F8FAFC"
              fontSize={25}
              fontWeight={700}
              fontFamily="'Plus Jakarta Sans', sans-serif"
            >
              {node.label}
            </text>
            {node.subLabel && (
              <text
                x={node.px}
                y={node.py + 28}
                textAnchor="middle"
                fill="#94A3B8"
                fontSize={19}
                fontFamily="'Plus Jakarta Sans', sans-serif"
              >
                {node.subLabel}
              </text>
            )}
          </g>
        );
      })}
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

  const lines = wrapSvgLines(lineText, isVertical ? 36 : 74, 2);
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
        fill="rgba(9, 11, 16, 0.84)"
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
