import {
  DocumentaryAspectRatio,
  DocumentaryCaptionTiming,
  DocumentaryScene,
} from './documentarySchema';
import { WordTiming } from './types';

const RE_HAS_CJK_OR_KANA = /[\u3000-\u30ff\u3400-\u4dbf\u4e00-\u9faf\uac00-\ud7af]/;
const RE_STRONG_END_PUNCT = /[.!?。！？]$/;
const RE_CLAUSE_PUNCT = /[,;:、，；：]$/;

function charSpeechWeight(ch: string): number {
  if (!ch || /\s/.test(ch)) return 0.12;
  if (/[.!?。！？]/.test(ch)) return 3.6;
  if (/[,;:、，；：]/.test(ch)) return 1.8;
  if (RE_HAS_CJK_OR_KANA.test(ch)) return 1.65;
  return 1.0;
}

function phraseSpeechWeight(text: string): number {
  let sum = 0;
  for (const ch of text) {
    sum += charSpeechWeight(ch);
  }
  const trimmed = text.trim();
  if (RE_STRONG_END_PUNCT.test(trimmed)) sum += 2.8;
  else if (RE_CLAUSE_PUNCT.test(trimmed)) sum += 1.4;
  return Math.max(2, sum);
}

/**
 * Splits narration into natural, punctuation-aware subtitle chunks sized for the aspect ratio.
 */
export function buildDocumentaryCaptionChunks(
  narration: string,
  aspectRatio: DocumentaryAspectRatio,
): string[] {
  const clean = String(narration || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];

  const isCompact = aspectRatio !== '16:9';
  const hasWideChars = RE_HAS_CJK_OR_KANA.test(clean);
  const spaceCount = (clean.match(/ /g) || []).length;

  // Step 1: break by sentence/clause boundaries first
  const rawClauses = clean
    .split(/(?<=[.!?。！？;；])\s*|(?<=[,、，:])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const clauses = rawClauses.length > 0 ? rawClauses : [clean];

  const chunks: string[] = [];

  if (hasWideChars || (spaceCount === 0 && clean.length > 24)) {
    const budget = isCompact ? 22 : 34;
    let current = '';
    for (const clause of clauses) {
      if (clause.length <= budget) {
        if (current && current.length + clause.length <= budget) {
          current += clause;
        } else {
          if (current.trim()) chunks.push(current.trim());
          current = clause;
        }
        continue;
      }
      if (current.trim()) {
        chunks.push(current.trim());
        current = '';
      }
      const chars = Array.from(clause);
      const pieces = Math.max(2, Math.ceil(chars.length / budget));
      const pieceLen = Math.ceil(chars.length / pieces);
      for (let i = 0; i < chars.length; i += pieceLen) {
        const piece = chars.slice(i, i + pieceLen).join('').trim();
        if (piece) chunks.push(piece);
      }
    }
    if (current.trim()) chunks.push(current.trim());
    return chunks.length > 0 ? chunks : [clean];
  }

  const maxWordsPerChunk = isCompact ? 9 : 15;
  const maxCharsPerChunk = isCompact ? 54 : 104;
  let current = '';

  const flush = () => {
    if (current.trim()) {
      chunks.push(current.trim());
      current = '';
    }
  };

  for (const clause of clauses) {
    const clauseWords = clause.split(' ').filter(Boolean);
    const currentWords = current ? current.split(' ').filter(Boolean) : [];
    const canAppendClause =
      current.length > 0 &&
      currentWords.length + clauseWords.length <= maxWordsPerChunk &&
      current.length + 1 + clause.length <= maxCharsPerChunk &&
      !RE_STRONG_END_PUNCT.test(current);

    if (canAppendClause) {
      current = `${current} ${clause}`;
      if (RE_STRONG_END_PUNCT.test(clause)) flush();
      continue;
    }

    flush();
    if (clauseWords.length <= maxWordsPerChunk && clause.length <= maxCharsPerChunk) {
      current = clause;
      if (RE_STRONG_END_PUNCT.test(clause)) flush();
      continue;
    }

    // Wrap oversized single clause evenly by word count
    const pieces = Math.max(2, Math.ceil(Math.max(clauseWords.length / maxWordsPerChunk, clause.length / maxCharsPerChunk)));
    const wordsPerPiece = Math.ceil(clauseWords.length / pieces);
    for (let i = 0; i < clauseWords.length; i += wordsPerPiece) {
      const seg = clauseWords.slice(i, i + wordsPerPiece).join(' ').trim();
      if (seg) chunks.push(seg);
    }
  }
  flush();

  return chunks.length > 0 ? chunks : [clean];
}

function normalizeTokenForMatch(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\s,.!?;:、。！？「」『』（）()【】"'\-–—]+/g, '')
    .trim();
}

/**
 * Aligns subtitle chunks onto exact speech duration using real word timings when present,
 * or phonetic + punctuation pause weights otherwise, so subtitles stay locked with spoken TTS.
 */
export function buildSynchronizedCaptionTimings(
  narration: string,
  totalAudioSec: number,
  aspectRatio: DocumentaryAspectRatio,
  options?: {
    wordTimings?: WordTiming[];
    speechStartSec?: number;
    spokenEndSec?: number;
    tailPauseSec?: number;
  },
): DocumentaryCaptionTiming[] {
  const chunks = buildDocumentaryCaptionChunks(narration, aspectRatio);
  if (chunks.length === 0) return [];

  const safeTotal = Math.max(0.4, totalAudioSec);
  const words = Array.isArray(options?.wordTimings) ? options!.wordTimings : [];

  if (words.length > 0) {
    // Map each chunk strictly to its contiguous slice of real WordTimings
    const matchedTimings: DocumentaryCaptionTiming[] = [];
    let wordCursor = 0;
    const totalWordChars = Math.max(
      1,
      words.reduce((acc, w) => acc + Math.max(1, normalizeTokenForMatch(w.word).length), 0),
    );
    const totalChunkChars = Math.max(
      1,
      chunks.reduce((acc, ch) => acc + Math.max(1, normalizeTokenForMatch(ch).length), 0),
    );

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      const normChunk = normalizeTokenForMatch(chunk);
      const startIdx = Math.min(words.length - 1, wordCursor);

      if (i === chunks.length - 1) {
        wordCursor = words.length;
      } else if (normChunk.length > 0) {
        let matchedChars = 0;
        // Consume words until cumulative normalized length reaches chunk target length
        const targetLen = Math.round((normChunk.length / totalChunkChars) * totalWordChars);
        while (wordCursor < words.length - (chunks.length - 1 - i)) {
          const tokLen = Math.max(1, normalizeTokenForMatch(words[wordCursor].word).length);
          const beforeDiff = Math.abs(matchedChars - normChunk.length);
          const afterDiff = Math.abs(matchedChars + tokLen - normChunk.length);
          if (wordCursor > startIdx && afterDiff > beforeDiff && matchedChars >= Math.min(targetLen, normChunk.length) * 0.72) {
            break;
          }
          matchedChars += tokLen;
          wordCursor += 1;
          if (matchedChars >= normChunk.length) break;
        }
      } else {
        wordCursor = Math.min(words.length, startIdx + 1);
      }

      const endIdx = Math.max(startIdx, Math.min(words.length - 1, wordCursor - 1));
      const rawStart = i === 0 ? Math.max(0, words[startIdx].start - 0.04) : words[startIdx].start;
      const rawEnd =
        i === chunks.length - 1
          ? Math.min(safeTotal, Math.max(rawStart + 0.25, words[endIdx].end + 0.12))
          : Math.max(rawStart + 0.15, words[endIdx].end);

      matchedTimings.push({
        text: chunk,
        startSec: Number(rawStart.toFixed(3)),
        endSec: Number(rawEnd.toFixed(3)),
      });
    }

    // Ensure gapless contiguous presentation across speech boundaries
    for (let i = 0; i < matchedTimings.length - 1; i++) {
      const nextStart = matchedTimings[i + 1].startSec;
      const midpoint = Number(((matchedTimings[i].endSec + nextStart) / 2).toFixed(3));
      const clampedMid = Math.max(matchedTimings[i].startSec + 0.12, Math.min(nextStart, midpoint));
      matchedTimings[i].endSec = clampedMid;
      matchedTimings[i + 1].startSec = clampedMid;
    }
    if (matchedTimings.length > 0) {
      matchedTimings[0].startSec = 0;
      matchedTimings[matchedTimings.length - 1].endSec = Number(safeTotal.toFixed(3));
    }
    return matchedTimings;
  }

  // Fallback when no word boundaries exist: allocate across spoken region with punctuation weighting
  const defaultPauseTail = safeTotal > 2.2 ? 0.18 : 0.06;
  const pauseTail = Math.max(0, Math.min(safeTotal * 0.25, options?.tailPauseSec ?? defaultPauseTail));
  const speechStart = Math.max(0, Math.min(safeTotal * 0.15, options?.speechStartSec ?? 0.02));
  const spokenEnd = Math.max(
    speechStart + 0.35,
    Math.min(safeTotal, options?.spokenEndSec ?? safeTotal - pauseTail),
  );
  const activeSpan = Math.max(0.3, spokenEnd - speechStart);

  const weights = chunks.map((c) => phraseSpeechWeight(c));
  const totalWeight = Math.max(1, weights.reduce((a, b) => a + b, 0));

  let cursor = speechStart;
  return chunks.map((text, idx) => {
    const startSec = idx === 0 ? 0 : Number(cursor.toFixed(3));
    const dur = (weights[idx] / totalWeight) * activeSpan;
    cursor += dur;
    const endSec =
      idx === chunks.length - 1 ? Number(safeTotal.toFixed(3)) : Number(cursor.toFixed(3));
    return { text, startSec, endSec };
  });
}

/**
 * Resolves the active subtitle text for a scene at a specific local playback second.
 */
export function resolveActiveCaptionTextAtTime(
  scene: Pick<DocumentaryScene, 'narration' | 'captionTimings' | 'durationSec'>,
  localSec: number,
  durationSec: number,
  aspectRatio: DocumentaryAspectRatio,
): string {
  const clean = String(scene.narration || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';

  const timings =
    Array.isArray(scene.captionTimings) && scene.captionTimings.length > 0
      ? scene.captionTimings
      : buildSynchronizedCaptionTimings(clean, Math.max(0.5, durationSec), aspectRatio);

  if (timings.length === 0) return '';
  const t = Math.max(0, localSec);
  for (let i = 0; i < timings.length; i++) {
    const item = timings[i];
    if (t < item.endSec || i === timings.length - 1) {
      return item.text;
    }
  }
  return timings[timings.length - 1].text;
}
