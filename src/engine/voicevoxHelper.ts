import type { DocumentaryLanguage } from './documentarySchema';

export type VoiceGender = 'female' | 'male' | 'unknown';

export interface VoiceCatalogOption {
  id: string;
  label: string;
  lang: string;
  gender?: VoiceGender;
}

const VOICEVOX_CHARACTER_GENDER: Record<string, VoiceGender> = {
  '四国めたん': 'female',
  'ずんだもん': 'female',
  '春日部つむぎ': 'female',
  '雨晴はう': 'female',
  '波音リツ': 'female',
  '玄野武宏': 'male',
  '白上虎太郎': 'male',
  '青山龍星': 'male',
  '冥鳴ひまり': 'female',
  '九州そら': 'female',
  'もち子さん': 'female',
  '剣崎雌雄': 'male',
  'WhiteCUL': 'female',
  '後鬼': 'female',
  'No.7': 'female',
  'ちび式じい': 'male',
  '櫻歌ミコ': 'female',
  '桜歌ミコ': 'female',
  '小夜/SAYO': 'female',
  '小夜': 'female',
  'ナースロボ＿タイプＴ': 'female',
  'ナースロボ': 'female',
  '†聖騎士 紅桜†': 'male',
  '聖騎士 紅桜': 'male',
  '雀松朱司': 'male',
  '麒ヶ島宗麟': 'male',
  '春歌ナナ': 'female',
  '猫使アル': 'female',
  '猫使ビィ': 'female',
  '中国うさぎ': 'female',
  '栗田まろん': 'male',
  'あいえるたん': 'female',
  '満別花丸': 'female',
  '琴詠ニア': 'female',
  'Voidoll': 'female',
  'ぞん子': 'female',
  '中部つるぎ': 'female',
  '離途': 'male',
  '黒沢冴白': 'male',
  'ユーレイちゃん': 'female',
  'あんこもん': 'female',
  '東北ずん子': 'female',
  '東北きりたん': 'female',
  '東北イタコ': 'female',
};

export function inferVoicevoxGender(speakerName: string): VoiceGender {
  const clean = String(speakerName || '').trim();
  if (!clean) return 'unknown';
  if (VOICEVOX_CHARACTER_GENDER[clean]) {
    return VOICEVOX_CHARACTER_GENDER[clean];
  }
  for (const [key, gender] of Object.entries(VOICEVOX_CHARACTER_GENDER)) {
    if (clean.includes(key) || key.includes(clean)) {
      return gender;
    }
  }
  return 'unknown';
}

export function genderPrefixTag(gender: VoiceGender): string {
  if (gender === 'female') return '[Nữ]';
  if (gender === 'male') return '[Nam]';
  return '';
}

export function ensureVoiceGenderLabel(label: string, fallbackGender?: VoiceGender): string {
  const clean = String(label || '').trim();
  if (!clean) return clean;
  if (/^\[(Nữ|Nam)\]/i.test(clean)) return clean;

  let detected: VoiceGender = fallbackGender || 'unknown';
  if (detected === 'unknown') {
    if (/\bfemale\b|(?:^|[·(\[\s-])nữ(?=$|[·)\]\s,])/i.test(clean)) {
      detected = 'female';
    } else if (/\bmale\b|(?:^|[·(\[\s-])(?<!việt\s)nam(?=$|[·)\]\s,])/i.test(clean)) {
      detected = 'male';
    } else {
      const VVName = clean.split('(')[0]?.trim() || '';
      detected = inferVoicevoxGender(VVName);
    }
  }
  const tag = genderPrefixTag(detected);
  return tag ? `${tag} ${clean}` : clean;
}

export function inferVoiceOptionGender(voice: {
  label?: string;
  gender?: VoiceGender;
}): VoiceGender {
  if (voice.gender === 'female' || voice.gender === 'male') return voice.gender;
  const label = String(voice.label || '').trim();
  if (/^\[Nữ\]/i.test(label)) return 'female';
  if (/^\[Nam\]/i.test(label)) return 'male';
  if (/\bFemale\b|\bNữ\b/i.test(label)) return 'female';
  if (/\bMale\b|\bNam\b/i.test(label)) return 'male';
  const vvName = label.replace(/^\[[^\]]+\]\s*/, '').split('(')[0]?.trim() || '';
  return inferVoicevoxGender(vvName);
}

export function sortVoicesByGender<
  T extends { id: string; label: string; lang: string; gender?: VoiceGender },
>(voices: readonly T[]): T[] {
  const rank = (v: T): number => {
    const g = inferVoiceOptionGender(v);
    if (g === 'female') return 0;
    if (g === 'male') return 1;
    return 2;
  };
  return [...voices].sort((a, b) => {
    const diff = rank(a) - rank(b);
    if (diff !== 0) return diff;
    return a.label.localeCompare(b.label, 'vi', { numeric: true, sensitivity: 'base' });
  });
}

export function groupVoicesByGender<
  T extends { id: string; label: string; lang: string; gender?: VoiceGender },
>(voices: readonly T[]): { female: T[]; male: T[]; other: T[] } {
  const sorted = sortVoicesByGender(voices);
  const female: T[] = [];
  const male: T[] = [];
  const other: T[] = [];
  for (const v of sorted) {
    const g = inferVoiceOptionGender(v);
    if (g === 'female') female.push(v);
    else if (g === 'male') male.push(v);
    else other.push(v);
  }
  return { female, male, other };
}

export function formatVoicevoxVoiceLabel(
  speakerName: string,
  styleName: string,
  speakerId: number | string,
): string {
  const gender = inferVoicevoxGender(speakerName);
  const tag = genderPrefixTag(gender);
  const base = `${speakerName} (${styleName} · ID ${speakerId})`;
  return tag ? `${tag} ${base}` : base;
}

export const VOICEVOX_DEFAULT_VOICES: VoiceCatalogOption[] = [
  { id: '3', label: formatVoicevoxVoiceLabel('ずんだもん', 'ノーマル', 3), lang: 'ja-JP', gender: 'female' },
  { id: '1', label: formatVoicevoxVoiceLabel('ずんだもん', 'あまあま', 1), lang: 'ja-JP', gender: 'female' },
  { id: '2', label: formatVoicevoxVoiceLabel('四国めたん', 'ノーマル', 2), lang: 'ja-JP', gender: 'female' },
  { id: '0', label: formatVoicevoxVoiceLabel('四国めたん', 'あまあま', 0), lang: 'ja-JP', gender: 'female' },
  { id: '8', label: formatVoicevoxVoiceLabel('春日部つむぎ', 'ノーマル', 8), lang: 'ja-JP', gender: 'female' },
  { id: '10', label: formatVoicevoxVoiceLabel('雨晴はう', 'ノーマル', 10), lang: 'ja-JP', gender: 'female' },
  { id: '9', label: formatVoicevoxVoiceLabel('波音リツ', 'ノーマル', 9), lang: 'ja-JP', gender: 'female' },
  { id: '11', label: formatVoicevoxVoiceLabel('玄野武宏', 'ノーマル', 11), lang: 'ja-JP', gender: 'male' },
  { id: '13', label: formatVoicevoxVoiceLabel('青山龍星', 'ノーマル', 13), lang: 'ja-JP', gender: 'male' },
  { id: '14', label: formatVoicevoxVoiceLabel('冥鳴ひまり', 'ノーマル', 14), lang: 'ja-JP', gender: 'female' },
  { id: '16', label: formatVoicevoxVoiceLabel('九州そら', 'ノーマル', 16), lang: 'ja-JP', gender: 'female' },
  { id: '20', label: formatVoicevoxVoiceLabel('もち子さん', 'ノーマル', 20), lang: 'ja-JP', gender: 'female' },
  { id: '21', label: formatVoicevoxVoiceLabel('剣崎雌雄', 'ノーマル', 21), lang: 'ja-JP', gender: 'male' },
  { id: '23', label: formatVoicevoxVoiceLabel('WhiteCUL', 'ノーマル', 23), lang: 'ja-JP', gender: 'female' },
];

export function normalizeVoicevoxBaseUrl(rawUrl?: string): string {
  const candidate = String(rawUrl || 'http://127.0.0.1:50021').trim() || 'http://127.0.0.1:50021';
  const u = new URL(candidate);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('VOICEVOX URL phải bắt đầu bằng http:// hoặc https://');
  }
  return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`;
}

export function isLocalLoopbackVoicevoxUrl(rawUrl?: string): boolean {
  try {
    const u = new URL(String(rawUrl || 'http://127.0.0.1:50021').trim());
    const h = u.hostname.toLowerCase();
    return h === '127.0.0.1' || h === 'localhost' || h === '::1';
  } catch {
    return false;
  }
}

export function sanitizeVoicevoxText(raw: string): string {
  return String(raw || '')
    .replace(/\u200B|\uFEFF/g, '')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/<[^>]+>/g, ' ')
    .replace(/[`*_~#|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function splitVoicevoxTextChunks(text: string, maxChars = 175): string[] {
  const clean = sanitizeVoicevoxText(text);
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const sentences = clean.split(/(?<=[.!?。！？])\s*/);
  const chunks: string[] = [];
  let buf = '';
  for (const s of sentences) {
    const trimmed = s.trim();
    if (!trimmed) continue;
    if (!buf) {
      if (trimmed.length <= maxChars) {
        buf = trimmed;
      } else {
        for (let i = 0; i < trimmed.length; i += maxChars) {
          chunks.push(trimmed.slice(i, i + maxChars).trim());
        }
      }
    } else if (buf.length + 1 + trimmed.length <= maxChars) {
      buf = `${buf} ${trimmed}`;
    } else {
      chunks.push(buf);
      if (trimmed.length <= maxChars) {
        buf = trimmed;
      } else {
        buf = '';
        for (let i = 0; i < trimmed.length; i += maxChars) {
          chunks.push(trimmed.slice(i, i + maxChars).trim());
        }
      }
    }
  }
  if (buf) chunks.push(buf);
  return chunks.filter(Boolean);
}

interface ParsedWavChunkInfo {
  audioFormat: number;
  channels: number;
  sampleRate: number;
  byteRate: number;
  blockAlign: number;
  bitsPerSample: number;
  dataOffset: number;
  dataSize: number;
}

export function parseWavHeader(bytes: Uint8Array): ParsedWavChunkInfo | null {
  if (bytes.byteLength < 44) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (off: number) =>
    String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);

  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;

  let offset = 12;
  let audioFormat = 1;
  let channels = 1;
  let sampleRate = 24000;
  let byteRate = 48000;
  let blockAlign = 2;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= bytes.byteLength) {
    const chunkId = tag(offset);
    const chunkSize = view.getUint32(offset + 4, true);
    const payloadOffset = offset + 8;

    if (chunkId === 'fmt ' && payloadOffset + 16 <= bytes.byteLength) {
      audioFormat = view.getUint16(payloadOffset, true);
      channels = view.getUint16(payloadOffset + 2, true);
      sampleRate = view.getUint32(payloadOffset + 4, true);
      byteRate = view.getUint32(payloadOffset + 8, true);
      blockAlign = view.getUint16(payloadOffset + 12, true);
      bitsPerSample = view.getUint16(payloadOffset + 14, true);
    } else if (chunkId === 'data') {
      dataOffset = payloadOffset;
      dataSize = Math.min(chunkSize, Math.max(0, bytes.byteLength - payloadOffset));
      break;
    }

    offset = payloadOffset + chunkSize + (chunkSize % 2);
  }

  if (dataOffset < 0 || byteRate <= 0) return null;
  return {
    audioFormat,
    channels,
    sampleRate,
    byteRate,
    blockAlign,
    bitsPerSample,
    dataOffset,
    dataSize,
  };
}

export function parseWavDurationSec(bytes: Uint8Array): number {
  const info = parseWavHeader(bytes);
  if (!info || info.byteRate <= 0) return 0;
  return Number((info.dataSize / info.byteRate).toFixed(3));
}

export function concatPcmWavBuffers(chunks: Uint8Array[]): {
  wavBytes: Uint8Array;
  durationSec: number;
} {
  if (chunks.length === 0) {
    throw new Error('Không có dữ liệu WAV để ghép.');
  }
  if (chunks.length === 1) {
    return {
      wavBytes: chunks[0],
      durationSec: parseWavDurationSec(chunks[0]),
    };
  }

  const parsed = chunks.map((c) => {
    const info = parseWavHeader(c);
    if (!info) throw new Error('Định dạng WAV trả về từ VOICEVOX không hợp lệ.');
    return { bytes: c, info };
  });

  const first = parsed[0].info;
  const totalDataSize = parsed.reduce((acc, p) => acc + p.info.dataSize, 0);
  const out = new Uint8Array(44 + totalDataSize);
  const view = new DataView(out.buffer);

  const writeStr = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      out[off + i] = str.charCodeAt(i);
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + totalDataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, first.audioFormat || 1, true);
  view.setUint16(22, first.channels || 1, true);
  view.setUint32(24, first.sampleRate || 24000, true);
  view.setUint32(28, first.byteRate || 48000, true);
  view.setUint16(32, first.blockAlign || 2, true);
  view.setUint16(34, first.bitsPerSample || 16, true);
  writeStr(36, 'data');
  view.setUint32(40, totalDataSize, true);

  let cursor = 44;
  for (const part of parsed) {
    const slice = part.bytes.subarray(
      part.info.dataOffset,
      part.info.dataOffset + part.info.dataSize,
    );
    out.set(slice, cursor);
    cursor += slice.byteLength;
  }

  const durationSec = first.byteRate > 0 ? Number((totalDataSize / first.byteRate).toFixed(3)) : 0;
  return { wavBytes: out, durationSec };
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(bytes.byteLength, i + CHUNK));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export interface DesktopVoicevoxSpeakersResult {
  online: boolean;
  corsBlocked: boolean;
  httpsPrivateNetworkBlocked?: boolean;
  baseUrl: string;
  voices: VoiceCatalogOption[];
  errorMessage?: string;
}

function getVoicevoxCandidateUrls(baseUrl: string): string[] {
  const candidates = [baseUrl];
  try {
    const u = new URL(baseUrl);
    if (u.hostname === '127.0.0.1') {
      candidates.push(`${u.protocol}//localhost${u.port ? `:${u.port}` : ''}${u.pathname.replace(/\/+$/, '')}`);
    } else if (u.hostname.toLowerCase() === 'localhost') {
      candidates.push(`${u.protocol}//127.0.0.1${u.port ? `:${u.port}` : ''}${u.pathname.replace(/\/+$/, '')}`);
    }
  } catch {
    // ignore
  }
  return Array.from(new Set(candidates));
}

export function isHttpsToHttpLoopbackBlocked(targetUrl: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const pageHttps = window.location?.protocol === 'https:';
    const u = new URL(targetUrl);
    return pageHttps && u.protocol === 'http:' && isLocalLoopbackVoicevoxUrl(targetUrl);
  } catch {
    return false;
  }
}

export async function fetchDesktopVoicevoxSpeakers(
  rawBaseUrl?: string,
  timeoutMs = 1800,
): Promise<DesktopVoicevoxSpeakersResult> {
  let baseUrl = 'http://127.0.0.1:50021';
  try {
    baseUrl = normalizeVoicevoxBaseUrl(rawBaseUrl);
  } catch (err) {
    return {
      online: false,
      corsBlocked: false,
      baseUrl,
      voices: VOICEVOX_DEFAULT_VOICES,
      errorMessage: err instanceof Error ? err.message : 'URL VOICEVOX không hợp lệ.',
    };
  }

  const candidates = getVoicevoxCandidateUrls(baseUrl);
  let lastErrMsg = '';
  let lastStatus = 0;

  for (const candidateUrl of candidates) {
    try {
      const fetchInit: RequestInit & { targetAddressSpace?: string } = {
        signal: AbortSignal.timeout(timeoutMs),
      };
      // Chrome Private Network Access / Local Network Access opt-in when supported
      if (isLocalLoopbackVoicevoxUrl(candidateUrl)) {
        fetchInit.targetAddressSpace = 'loopback';
      }
      const res = await fetch(`${candidateUrl}/speakers`, fetchInit);
      if (!res.ok) {
        lastStatus = res.status;
        lastErrMsg = `VOICEVOX Desktop HTTP ${res.status}`;
        continue;
      }
      const list = (await res.json()) as Array<{
        name?: string;
        styles?: Array<{ id?: number; name?: string }>;
      }>;
      if (!Array.isArray(list) || list.length === 0) {
        lastErrMsg = 'Không có danh sách giọng từ VOICEVOX Desktop.';
        continue;
      }
      const voices: VoiceCatalogOption[] = [];
      for (const sp of list) {
        const charName = String(sp?.name || '').trim();
        if (!charName) continue;
        const gender = inferVoicevoxGender(charName);
        for (const st of sp?.styles || []) {
          if (typeof st?.id === 'number') {
            const styleName = String(st?.name || 'ノーマル').trim();
            voices.push({
              id: String(st.id),
              label: formatVoicevoxVoiceLabel(charName, styleName, st.id),
              lang: 'ja-JP',
              gender,
            });
          }
        }
      }
      return {
        online: voices.length > 0,
        corsBlocked: false,
        httpsPrivateNetworkBlocked: false,
        baseUrl: candidateUrl,
        voices: voices.length > 0 ? sortVoicesByGender(voices) : sortVoicesByGender(VOICEVOX_DEFAULT_VOICES),
      };
    } catch (err) {
      lastErrMsg = err instanceof Error ? err.message : String(err);
    }
  }

  const looksCorsOrNetwork =
    lastStatus === 403 || /failed to fetch|networkerror|load failed|cors|private network/i.test(lastErrMsg);
  return {
    online: false,
    corsBlocked: looksCorsOrNetwork,
    httpsPrivateNetworkBlocked: looksCorsOrNetwork && isHttpsToHttpLoopbackBlocked(baseUrl),
    baseUrl,
    voices: VOICEVOX_DEFAULT_VOICES,
    errorMessage: lastErrMsg || 'Không kết nối được VOICEVOX Desktop.',
  };
}

export async function synthesizeDesktopVoicevoxWav(params: {
  text: string;
  speakerVoice: string;
  rate?: number;
  baseUrl?: string;
  signal?: AbortSignal;
}): Promise<{ audioBase64: string; mimeType: string; durationSec: number }> {
  const baseUrl = normalizeVoicevoxBaseUrl(params.baseUrl);
  const chunks = splitVoicevoxTextChunks(params.text, 175);
  if (chunks.length === 0) {
    throw new Error('VOICEVOX: Nội dung lời bình trống.');
  }

  const m = String(params.speakerVoice || '3')
    .replace(/^voicevox:/i, '')
    .trim()
    .match(/^\d{1,5}$/);
  const speakerId = m ? Number(m[0]) : 3;
  const speedScale = Number(Math.max(0.5, Math.min(2.0, params.rate ?? 1.0)).toFixed(2));

  const candidates = getVoicevoxCandidateUrls(baseUrl);
  let activeBaseUrl = candidates[0];
  let lastNetworkErr: unknown = null;

  const wavParts: Uint8Array[] = [];
  for (let chunkIdx = 0; chunkIdx < chunks.length; chunkIdx++) {
    const chunk = chunks[chunkIdx];
    let qRes: Response | null = null;
    if (chunkIdx === 0) {
      for (const candidateUrl of candidates) {
        try {
          const qInit: RequestInit & { targetAddressSpace?: string } = {
            method: 'POST',
            signal: params.signal,
          };
          if (isLocalLoopbackVoicevoxUrl(candidateUrl)) {
            qInit.targetAddressSpace = 'loopback';
          }
          qRes = await fetch(
            `${candidateUrl}/audio_query?text=${encodeURIComponent(chunk)}&speaker=${speakerId}`,
            qInit,
          );
          activeBaseUrl = candidateUrl;
          break;
        } catch (err) {
          lastNetworkErr = err;
        }
      }
      if (!qRes) {
        if (isHttpsToHttpLoopbackBlocked(baseUrl)) {
          throw new Error(
            `Trình duyệt HTTPS chặn gọi trực tiếp ${baseUrl} (Mixed Content / Private Network Access, dù đã bật CORS = all).`,
          );
        }
        throw lastNetworkErr instanceof Error
          ? lastNetworkErr
          : new Error('Failed to fetch VOICEVOX Desktop');
      }
    } else {
      const qInit: RequestInit & { targetAddressSpace?: string } = {
        method: 'POST',
        signal: params.signal,
      };
      if (isLocalLoopbackVoicevoxUrl(activeBaseUrl)) {
        qInit.targetAddressSpace = 'loopback';
      }
      qRes = await fetch(
        `${activeBaseUrl}/audio_query?text=${encodeURIComponent(chunk)}&speaker=${speakerId}`,
        qInit,
      );
    }

    if (!qRes.ok) {
      throw new Error(`VOICEVOX Desktop /audio_query HTTP ${qRes.status}`);
    }
    const queryJson = (await qRes.json()) as Record<string, unknown>;
    queryJson.speedScale = speedScale;

    const sInit: RequestInit & { targetAddressSpace?: string } = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(queryJson),
      signal: params.signal,
    };
    if (isLocalLoopbackVoicevoxUrl(activeBaseUrl)) {
      sInit.targetAddressSpace = 'loopback';
    }
    const sRes = await fetch(`${activeBaseUrl}/synthesis?speaker=${speakerId}`, sInit);
    if (!sRes.ok) {
      throw new Error(`VOICEVOX Desktop /synthesis HTTP ${sRes.status}`);
    }
    const buf = new Uint8Array(await sRes.arrayBuffer());
    if (buf.byteLength < 64) {
      throw new Error('VOICEVOX Desktop trả về file WAV rỗng.');
    }
    wavParts.push(buf);
  }

  const { wavBytes, durationSec } = concatPcmWavBuffers(wavParts);
  return {
    audioBase64: uint8ArrayToBase64(wavBytes),
    mimeType: 'audio/wav',
    durationSec: Math.max(0.3, durationSec),
  };
}

export function getSamplePreviewText(language: DocumentaryLanguage): string {
  const map: Record<DocumentaryLanguage, string> = {
    ja: 'こんにちは。この音声はドキュメンタリー制作のテスト再生です。',
    en: 'Hello. This is a live voice preview for your documentary narration.',
    vi: 'Xin chào, đây là giọng đọc thử nghiệm cho phim tài liệu của bạn.',
    zh: '你好，这是纪录片配音的试听语音效果。',
    ko: '안녕하세요. 다큐멘터리 내레이션 음성 미리듣기입니다.',
    fr: 'Bonjour, ceci est un aperçu vocal pour votre documentaire.',
    es: 'Hola, esta es una prueba de voz para su documental educativo.',
    de: 'Hallo, dies ist eine Stimmprobe für Ihren Dokumentarfilm.',
  };
  return map[language] || map.ja;
}
