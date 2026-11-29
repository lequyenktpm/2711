export type DocumentaryAspectRatio = '16:9' | '9:16';

export type DocumentaryTemplateId =
  | 'chapter-card'
  | 'archival-photo'
  | 'document-zoom'
  | 'quote-card'
  | 'timeline-comparison'
  | 'schematic-diagram';

export interface ChapterCardPayload {
  chapterNumber: string;
  eraLabel: string;
  title: string;
  subtitle: string;
  accentColor?: string;
}

export interface ArchivalPhotoPayload {
  title: string;
  caption: string;
  yearLabel?: string;
  sourceCredit?: string;
  imageUrl?: string;
  imageQuery?: string;
  kenBurnsDirection?: 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right';
  sepiaTone?: boolean;
}

export interface DocumentZoomPayload {
  documentTitle: string;
  archiveRef: string;
  dateLabel: string;
  excerptLines: string[];
  highlightText: string;
  annotation?: string;
  imageUrl?: string;
}

export interface QuoteCardPayload {
  quote: string;
  author: string;
  roleOrContext: string;
  yearLabel?: string;
}

export interface TimelineComparisonItem {
  label: string;
  detail: string;
  subDetail?: string;
}

export interface TimelineComparisonPayload {
  mode: 'timeline' | 'flowchart' | 'comparison';
  heading: string;
  subheading?: string;
  leftHeader?: string;
  rightHeader?: string;
  items: TimelineComparisonItem[];
}

export interface SchematicNode {
  id: string;
  label: string;
  subLabel?: string;
  x: number; // 0..100 normalized
  y: number; // 0..100 normalized
  kind?: 'primary' | 'secondary' | 'hub';
}

export interface SchematicEdge {
  from: string;
  to: string;
  label?: string;
  animated?: boolean;
}

export interface SchematicDiagramPayload {
  heading: string;
  legendLabel?: string;
  nodes: SchematicNode[];
  edges: SchematicEdge[];
}

export interface DocumentaryComponentOverlay {
  variant: string;
  title: string;
  subtitle?: string;
  badge?: string;
  items?: string[];
  accentColor?: string;
  progressPercent?: number;
  placement?: 'bottom-right' | 'top-right' | 'center-low';
}

export type DocumentaryLanguage = 'ja' | 'en' | 'vi' | 'zh' | 'ko' | 'fr' | 'es' | 'de';

export const DOCUMENTARY_LANGUAGE_LIST: ReadonlyArray<{
  code: DocumentaryLanguage;
  label: string;
  defaultEdgeVoice: string;
}> = [
  { code: 'ja', label: '日本語 (Tiếng Nhật)', defaultEdgeVoice: 'ja-JP-NanamiNeural' },
  { code: 'en', label: 'English (Tiếng Anh)', defaultEdgeVoice: 'en-US-AndrewMultilingualNeural' },
  { code: 'vi', label: 'Tiếng Việt', defaultEdgeVoice: 'vi-VN-NamMinhNeural' },
  { code: 'zh', label: '中文 (Tiếng Trung)', defaultEdgeVoice: 'zh-CN-XiaoxiaoNeural' },
  { code: 'ko', label: '한국어 (Tiếng Hàn)', defaultEdgeVoice: 'ko-KR-SunHiNeural' },
  { code: 'fr', label: 'Français (Tiếng Pháp)', defaultEdgeVoice: 'fr-FR-DeniseNeural' },
  { code: 'es', label: 'Español (Tiếng Tây Ban Nha)', defaultEdgeVoice: 'es-ES-ElviraNeural' },
  { code: 'de', label: 'Deutsch (Tiếng Đức)', defaultEdgeVoice: 'de-DE-KatjaNeural' },
];

export const VALID_DOCUMENTARY_LANGUAGES = new Set<DocumentaryLanguage>(
  DOCUMENTARY_LANGUAGE_LIST.map((l) => l.code),
);

export function normalizeDocumentaryLanguage(raw?: unknown): DocumentaryLanguage {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (VALID_DOCUMENTARY_LANGUAGES.has(s as DocumentaryLanguage)) {
    return s as DocumentaryLanguage;
  }
  if (s.startsWith('ja')) return 'ja';
  if (s.startsWith('en')) return 'en';
  if (s.startsWith('vi')) return 'vi';
  if (s.startsWith('zh')) return 'zh';
  if (s.startsWith('ko')) return 'ko';
  if (s.startsWith('fr')) return 'fr';
  if (s.startsWith('es')) return 'es';
  if (s.startsWith('de')) return 'de';
  return 'ja';
}

export interface DocumentaryScene {
  id: string;
  index: number;
  templateId: DocumentaryTemplateId;
  title: string;
  narration: string;
  visualBrief: string;
  estimatedDurationSec: number;
  actualAudioDurationSec?: number;
  durationSec: number;
  startSec: number;
  endSec: number;
  videoUrl?: string;
  audioBase64?: string;
  audioMimeType?: string;
  chapterData?: ChapterCardPayload;
  archivalPhotoData?: ArchivalPhotoPayload;
  documentZoomData?: DocumentZoomPayload;
  quoteCardData?: QuoteCardPayload;
  timelineComparisonData?: TimelineComparisonPayload;
  schematicDiagramData?: SchematicDiagramPayload;
  componentOverlay?: DocumentaryComponentOverlay;
}

export interface DocumentaryAsset {
  id: string;
  name: string;
  url: string;
  kind?: 'image' | 'video';
  mimeType?: string;
  source: 'upload' | 'wikimedia' | 'generated-plate';
  credit?: string;
  query?: string;
  createdAt: number;
}

export interface DocumentaryStoryboard {
  version: '1.0';
  title: string;
  subtitle: string;
  topic: string;
  language: DocumentaryLanguage;
  aspectRatio: DocumentaryAspectRatio;
  totalDurationSec: number;
  scenes: DocumentaryScene[];
}

export const DOCUMENTARY_TEMPLATE_META: Record<
  DocumentaryTemplateId,
  { label: string; shortLabel: string; description: string }
> = {
  'chapter-card': {
    label: 'Chapter Card',
    shortLabel: 'Mở chương',
    description: 'Thẻ tiêu đề chương lịch sử với mốc thời gian và dẫn nhập luận điểm.',
  },
  'archival-photo': {
    label: 'Archival Photo (Ken Burns)',
    shortLabel: 'Ảnh tư liệu',
    description: 'Ảnh tư liệu lịch sử kết hợp chuyển động zoom/pan Ken Burns và chú thích.',
  },
  'document-zoom': {
    label: 'Document Zoom & Highlight',
    shortLabel: 'Soi văn bản',
    description: 'Phóng to tài liệu cổ/báo chí và tô sáng đoạn trích trọng tâm.',
  },
  'quote-card': {
    label: 'Historical Quote Card',
    shortLabel: 'Trích dẫn',
    description: 'Thẻ trích dẫn phát ngôn nhân vật lịch sử kèm bối cảnh năm tháng.',
  },
  'timeline-comparison': {
    label: 'Timeline / Flowchart / Comparison',
    shortLabel: 'Dòng thời gian',
    description: 'Biểu đồ niên biểu, lưu đồ nhân quả hoặc bảng đối chiếu lịch sử.',
  },
  'schematic-diagram': {
    label: 'Animated 2D Schematic',
    shortLabel: 'Sơ đồ 2D',
    description: 'Sơ đồ nguyên lý / địa chính trị 2D với luồng kết nối chuyển động.',
  },
};

export const DOCUMENTARY_STORYBOARD_JSON_SCHEMA = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  title: 'DocumentaryStoryboard',
  type: 'object',
  required: ['title', 'subtitle', 'language', 'scenes'],
  properties: {
    version: { type: 'string' },
    title: { type: 'string', minLength: 2 },
    subtitle: { type: 'string' },
    topic: { type: 'string' },
    language: { type: 'string', enum: ['ja', 'en', 'vi', 'zh', 'ko', 'fr', 'es', 'de'] },
    aspectRatio: { type: 'string', enum: ['16:9', '9:16'] },
    scenes: {
      type: 'array',
      minItems: 1,
      maxItems: 240,
      items: {
        type: 'object',
        required: ['id', 'templateId', 'title', 'narration'],
        properties: {
          id: { type: 'string', minLength: 1 },
          templateId: {
            type: 'string',
            enum: [
              'chapter-card',
              'archival-photo',
              'document-zoom',
              'quote-card',
              'timeline-comparison',
              'schematic-diagram',
            ],
          },
          title: { type: 'string', minLength: 1 },
          narration: { type: 'string', minLength: 3 },
          visualBrief: { type: 'string' },
          estimatedDurationSec: { type: 'number', minimum: 2, maximum: 300 },
          videoUrl: { type: 'string' },
          chapterData: {
            type: 'object',
            required: ['chapterNumber', 'eraLabel', 'title', 'subtitle'],
            properties: {
              chapterNumber: { type: 'string' },
              eraLabel: { type: 'string' },
              title: { type: 'string' },
              subtitle: { type: 'string' },
              accentColor: { type: 'string' },
            },
          },
          archivalPhotoData: {
            type: 'object',
            required: ['title', 'caption'],
            properties: {
              title: { type: 'string' },
              caption: { type: 'string' },
              yearLabel: { type: 'string' },
              sourceCredit: { type: 'string' },
              imageUrl: { type: 'string' },
              imageQuery: { type: 'string' },
              kenBurnsDirection: {
                type: 'string',
                enum: ['zoom-in', 'zoom-out', 'pan-left', 'pan-right'],
              },
              sepiaTone: { type: 'boolean' },
            },
          },
          documentZoomData: {
            type: 'object',
            required: ['documentTitle', 'excerptLines', 'highlightText'],
            properties: {
              documentTitle: { type: 'string' },
              archiveRef: { type: 'string' },
              dateLabel: { type: 'string' },
              excerptLines: { type: 'array', minItems: 1, items: { type: 'string' } },
              highlightText: { type: 'string' },
              annotation: { type: 'string' },
              imageUrl: { type: 'string' },
            },
          },
          quoteCardData: {
            type: 'object',
            required: ['quote', 'author', 'roleOrContext'],
            properties: {
              quote: { type: 'string' },
              author: { type: 'string' },
              roleOrContext: { type: 'string' },
              yearLabel: { type: 'string' },
            },
          },
          timelineComparisonData: {
            type: 'object',
            required: ['mode', 'heading', 'items'],
            properties: {
              mode: { type: 'string', enum: ['timeline', 'flowchart', 'comparison'] },
              heading: { type: 'string' },
              subheading: { type: 'string' },
              leftHeader: { type: 'string' },
              rightHeader: { type: 'string' },
              items: {
                type: 'array',
                minItems: 2,
                items: {
                  type: 'object',
                  required: ['label', 'detail'],
                  properties: {
                    label: { type: 'string' },
                    detail: { type: 'string' },
                    subDetail: { type: 'string' },
                  },
                },
              },
            },
          },
          schematicDiagramData: {
            type: 'object',
            required: ['heading', 'nodes', 'edges'],
            properties: {
              heading: { type: 'string' },
              legendLabel: { type: 'string' },
              nodes: {
                type: 'array',
                minItems: 2,
                items: {
                  type: 'object',
                  required: ['id', 'label', 'x', 'y'],
                  properties: {
                    id: { type: 'string' },
                    label: { type: 'string' },
                    subLabel: { type: 'string' },
                    x: { type: 'number', minimum: 5, maximum: 95 },
                    y: { type: 'number', minimum: 10, maximum: 90 },
                    kind: { type: 'string', enum: ['primary', 'secondary', 'hub'] },
                  },
                },
              },
              edges: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['from', 'to'],
                  properties: {
                    from: { type: 'string' },
                    to: { type: 'string' },
                    label: { type: 'string' },
                    animated: { type: 'boolean' },
                  },
                },
              },
            },
          },
          componentOverlay: {
            type: 'object',
            required: ['variant', 'title'],
            properties: {
              variant: { type: 'string' },
              title: { type: 'string' },
              subtitle: { type: 'string' },
              badge: { type: 'string' },
              items: { type: 'array', items: { type: 'string' } },
              accentColor: { type: 'string' },
              progressPercent: { type: 'number', minimum: 0, maximum: 100 },
              placement: { type: 'string', enum: ['bottom-right', 'top-right', 'center-low'] },
            },
          },
        },
      },
    },
  },
} as const;

const VALID_TEMPLATES = new Set<DocumentaryTemplateId>([
  'chapter-card',
  'archival-photo',
  'document-zoom',
  'quote-card',
  'timeline-comparison',
  'schematic-diagram',
]);

export function estimateNarrationDurationSec(
  narration: string,
  language: DocumentaryLanguage = 'ja',
): number {
  const clean = String(narration || '').trim();
  if (!clean) return 5;
  const hasCjkOrKana = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9faf\uac00-\ud7af]/.test(clean);
  if (language === 'ja' || language === 'zh' || (hasCjkOrKana && clean.split(/\s+/).length <= 3)) {
    const compact = clean.replace(/\s+/g, '');
    const charsPerSec = language === 'zh' ? 4.4 : language === 'ko' ? 4.8 : 5.2;
    return Math.max(3.5, Math.min(240, Number((compact.length / charsPerSec + 0.8).toFixed(2))));
  }
  const words = clean.split(/\s+/).filter(Boolean).length;
  const wordsPerSec = language === 'vi' ? 2.6 : 2.45;
  return Math.max(3.5, Math.min(240, Number((words / wordsPerSec + 0.8).toFixed(2))));
}

export function recalculateDocumentaryTiming(
  scenes: DocumentaryScene[],
  language: DocumentaryLanguage = 'ja',
): { scenes: DocumentaryScene[]; totalDurationSec: number } {
  let cursor = 0;
  const next = scenes.map((scene, idx) => {
    const rawDur =
      typeof scene.actualAudioDurationSec === 'number' && scene.actualAudioDurationSec > 0.3
        ? scene.actualAudioDurationSec
        : typeof scene.estimatedDurationSec === 'number' && scene.estimatedDurationSec >= 2
          ? scene.estimatedDurationSec
          : estimateNarrationDurationSec(scene.narration, language);
    const durationSec = Number(Math.max(2.5, rawDur).toFixed(2));
    const startSec = Number(cursor.toFixed(2));
    const endSec = Number((cursor + durationSec).toFixed(2));
    cursor = endSec;
    return {
      ...scene,
      index: idx,
      durationSec,
      startSec,
      endSec,
    };
  });
  return {
    scenes: next,
    totalDurationSec: Number(cursor.toFixed(2)),
  };
}

function normalizeComponentOverlay(
  raw: unknown,
): DocumentaryComponentOverlay | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const variant = typeof obj.variant === 'string' ? obj.variant.trim() : '';
  const title = typeof obj.title === 'string' ? obj.title.trim() : '';
  if (!variant || !title) return undefined;
  const placement =
    obj.placement === 'top-right' ||
    obj.placement === 'center-low' ||
    obj.placement === 'bottom-right'
      ? obj.placement
      : 'bottom-right';
  const progressRaw = Number(obj.progressPercent);
  return {
    variant,
    title,
    subtitle: typeof obj.subtitle === 'string' && obj.subtitle.trim() ? obj.subtitle.trim() : undefined,
    badge: typeof obj.badge === 'string' && obj.badge.trim() ? obj.badge.trim() : undefined,
    items: Array.isArray(obj.items)
      ? obj.items.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 4)
      : undefined,
    accentColor:
      typeof obj.accentColor === 'string' && /^#[0-9a-f]{3,8}$/i.test(obj.accentColor.trim())
        ? obj.accentColor.trim()
        : undefined,
    progressPercent: Number.isFinite(progressRaw)
      ? Math.max(0, Math.min(100, Math.round(progressRaw)))
      : undefined,
    placement,
  };
}

export function ensureTemplatePayloadDefaults(
  scene: Partial<DocumentaryScene>,
  index: number,
): DocumentaryScene {
  const templateId: DocumentaryTemplateId = VALID_TEMPLATES.has(
    scene.templateId as DocumentaryTemplateId,
  )
    ? (scene.templateId as DocumentaryTemplateId)
    : 'chapter-card';
  const title = String(scene.title || `Cảnh ${index + 1}`).trim();
  const narration = String(scene.narration || '').trim();
  const base: DocumentaryScene = {
    id: String(scene.id || `doc-scene-${index + 1}`).trim(),
    index,
    templateId,
    title,
    narration,
    visualBrief: String(scene.visualBrief || title).trim(),
    estimatedDurationSec:
      typeof scene.estimatedDurationSec === 'number' && Number.isFinite(scene.estimatedDurationSec)
        ? scene.estimatedDurationSec
        : estimateNarrationDurationSec(narration),
    actualAudioDurationSec:
      typeof scene.actualAudioDurationSec === 'number' && scene.actualAudioDurationSec > 0
        ? scene.actualAudioDurationSec
        : undefined,
    durationSec:
      typeof scene.durationSec === 'number' && scene.durationSec > 0
        ? scene.durationSec
        : estimateNarrationDurationSec(narration),
    startSec: typeof scene.startSec === 'number' ? scene.startSec : 0,
    endSec: typeof scene.endSec === 'number' ? scene.endSec : 5,
    videoUrl: typeof scene.videoUrl === 'string' && scene.videoUrl.trim() ? scene.videoUrl.trim() : undefined,
    audioBase64: typeof scene.audioBase64 === 'string' ? scene.audioBase64 : undefined,
    audioMimeType: typeof scene.audioMimeType === 'string' ? scene.audioMimeType : undefined,
    chapterData: scene.chapterData,
    archivalPhotoData: scene.archivalPhotoData,
    documentZoomData: scene.documentZoomData,
    quoteCardData: scene.quoteCardData,
    timelineComparisonData: scene.timelineComparisonData,
    schematicDiagramData: scene.schematicDiagramData,
    componentOverlay: normalizeComponentOverlay(scene.componentOverlay),
  };

  if (templateId === 'chapter-card' && !base.chapterData) {
    base.chapterData = {
      chapterNumber: `CHƯƠNG ${String(index + 1).padStart(2, '0')}`,
      eraLabel: 'Bối cảnh lịch sử',
      title,
      subtitle: narration.slice(0, 120),
    };
  }
  if (templateId === 'archival-photo' && !base.archivalPhotoData) {
    base.archivalPhotoData = {
      title,
      caption: narration.slice(0, 140),
      yearLabel: 'Tư liệu lưu trữ',
      kenBurnsDirection: 'zoom-in',
      sepiaTone: true,
    };
  }
  if (templateId === 'document-zoom' && !base.documentZoomData) {
    const sentences = narration
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const lines = sentences.length > 0 ? sentences.slice(0, 4) : [narration];
    base.documentZoomData = {
      documentTitle: title,
      archiveRef: `ARC-${100 + index}`,
      dateLabel: 'Hồ sơ gốc',
      excerptLines: lines,
      highlightText: lines[0] || title,
      annotation: 'Điểm nhấn tư liệu',
    };
  }
  if (templateId === 'quote-card' && !base.quoteCardData) {
    base.quoteCardData = {
      quote: narration.slice(0, 180),
      author: 'Tư liệu lịch sử',
      roleOrContext: title,
    };
  }
  if (templateId === 'timeline-comparison' && !base.timelineComparisonData) {
    base.timelineComparisonData = {
      mode: 'timeline',
      heading: title,
      items: [
        { label: 'Giai đoạn 1', detail: 'Khởi phát sự kiện' },
        { label: 'Giai đoạn 2', detail: 'Bước ngoặt chuyển biến' },
        { label: 'Giai đoạn 3', detail: 'Hệ quả dài hạn' },
      ],
    };
  }
  if (templateId === 'schematic-diagram' && !base.schematicDiagramData) {
    base.schematicDiagramData = {
      heading: title,
      legendLabel: 'Sơ đồ cơ chế tương tác',
      nodes: [
        { id: 'n1', label: 'Nguồn lực', x: 20, y: 50, kind: 'secondary' },
        { id: 'n2', label: 'Trung tâm', x: 50, y: 45, kind: 'hub' },
        { id: 'n3', label: 'Tác động', x: 80, y: 50, kind: 'primary' },
      ],
      edges: [
        { from: 'n1', to: 'n2', label: 'Thúc đẩy', animated: true },
        { from: 'n2', to: 'n3', label: 'Lan tỏa', animated: true },
      ],
    };
  }

  return base;
}

export interface StoryboardValidationResult {
  valid: boolean;
  errors: string[];
  storyboard?: DocumentaryStoryboard;
}

export function validateDocumentaryStoryboard(
  raw: unknown,
  fallbackAspectRatio: DocumentaryAspectRatio = '16:9',
): StoryboardValidationResult {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, errors: ['Storyboard JSON phải là một object hợp lệ.'] };
  }

  const obj = raw as Record<string, unknown>;
  if (typeof obj.title !== 'string' || obj.title.trim().length < 2) {
    errors.push('$.title: phải là chuỗi không rỗng (>= 2 ký tự).');
  }
  if (!Array.isArray(obj.scenes) || obj.scenes.length === 0) {
    errors.push('$.scenes: phải là mảng có ít nhất 1 cảnh.');
  }

  const language: DocumentaryLanguage = normalizeDocumentaryLanguage(obj.language);
  const aspectRatio: DocumentaryAspectRatio =
    obj.aspectRatio === '9:16' || obj.aspectRatio === '16:9'
      ? obj.aspectRatio
      : fallbackAspectRatio;

  const rawScenes = Array.isArray(obj.scenes) ? obj.scenes : [];
  const normalizedScenes: DocumentaryScene[] = [];

  rawScenes.forEach((item, idx) => {
    const prefix = `$.scenes[${idx}]`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      errors.push(`${prefix}: cảnh phải là một object.`);
      return;
    }
    const s = item as Record<string, unknown>;
    if (typeof s.id !== 'string' || !s.id.trim()) {
      errors.push(`${prefix}.id: thiếu id cảnh.`);
    }
    if (
      typeof s.templateId !== 'string' ||
      !VALID_TEMPLATES.has(s.templateId as DocumentaryTemplateId)
    ) {
      errors.push(
        `${prefix}.templateId: "${String(s.templateId)}" không thuộc 6 mẫu hợp lệ.`,
      );
    }
    if (typeof s.title !== 'string' || !s.title.trim()) {
      errors.push(`${prefix}.title: thiếu tiêu đề cảnh.`);
    }
    if (typeof s.narration !== 'string' || s.narration.trim().length < 3) {
      errors.push(`${prefix}.narration: thiếu lời bình (>= 3 ký tự).`);
    }

    if (s.templateId === 'timeline-comparison') {
      const tc = s.timelineComparisonData as Record<string, unknown> | undefined;
      if (!tc || !Array.isArray(tc.items) || tc.items.length < 2) {
        errors.push(`${prefix}.timelineComparisonData.items: cần tối thiểu 2 mục.`);
      }
    }
    if (s.templateId === 'schematic-diagram') {
      const sd = s.schematicDiagramData as Record<string, unknown> | undefined;
      if (!sd || !Array.isArray(sd.nodes) || sd.nodes.length < 2) {
        errors.push(`${prefix}.schematicDiagramData.nodes: cần tối thiểu 2 nút sơ đồ.`);
      }
    }
    if (s.templateId === 'document-zoom') {
      const dz = s.documentZoomData as Record<string, unknown> | undefined;
      if (!dz || !Array.isArray(dz.excerptLines) || dz.excerptLines.length < 1) {
        errors.push(`${prefix}.documentZoomData.excerptLines: cần tối thiểu 1 dòng trích đoạn.`);
      }
    }

    normalizedScenes.push(
      ensureTemplatePayloadDefaults(s as Partial<DocumentaryScene>, idx),
    );
  });

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const timed = recalculateDocumentaryTiming(normalizedScenes, language);
  return {
    valid: true,
    errors: [],
    storyboard: {
      version: '1.0',
      title: String(obj.title).trim(),
      subtitle: typeof obj.subtitle === 'string' ? obj.subtitle.trim() : '',
      topic: typeof obj.topic === 'string' ? obj.topic.trim() : String(obj.title).trim(),
      language,
      aspectRatio,
      totalDurationSec: timed.totalDurationSec,
      scenes: timed.scenes,
    },
  };
}

export function createStarterDocumentaryStoryboard(
  aspectRatio: DocumentaryAspectRatio = '16:9',
): DocumentaryStoryboard {
  const scenes: Array<Partial<DocumentaryScene>> = [
    {
      id: 'scene-1-chapter',
      templateId: 'chapter-card',
      title: '太陽系の果てへ向かう旅立ち',
      narration:
        '1977年、人類は外惑星を巡り、やがて星間空間へと旅立つ二機の無人探査機ボイジャーを打ち上げました。',
      visualBrief: 'Chapter opener introducing the 1977 Voyager Grand Tour cosmic mission',
      estimatedDurationSec: 7.5,
      chapterData: {
        chapterNumber: 'CHAPTER 01',
        eraLabel: '1977 – PRESENT · NASA JET PROPULSION LAB',
        title: 'ボイジャー計画の奇跡',
        subtitle: '176年に一度の惑星直列を活かした人類最遠の宇宙探査',
        accentColor: '#D97706',
      },
    },
    {
      id: 'scene-2-archival',
      templateId: 'archival-photo',
      title: 'タイタンIII・セントールでの打ち上げ',
      narration:
        '木星・土星・天王星・海王星が一方向に並ぶ希少な軌道配置を利用し、重力アシストによって探査機は加速を続けました。',
      visualBrief: 'Voyager spacecraft launch Titan IIIE Centaur rocket NASA',
      estimatedDurationSec: 8.0,
      archivalPhotoData: {
        title: 'ボイジャー1号 打ち上げ記録',
        caption: '1977年9月5日、ケープカナベラル空軍基地から星間空間への旅が始まる',
        yearLabel: '1977年',
        sourceCredit: 'NASA / JPL Archival Record',
        imageQuery: 'Voyager 1 launch Titan IIIE Centaur NASA',
        kenBurnsDirection: 'zoom-in',
        sepiaTone: false,
      },
    },
    {
      id: 'scene-3-document',
      templateId: 'document-zoom',
      title: 'ゴールデンレコードに刻まれた人類の声',
      narration:
        'ボイジャーには地球の自然音、音楽、そして55言語の挨拶を収めた銅製のゴールデンレコードが搭載されました。',
      visualBrief: 'Voyager Golden Record technical folio highlighting interstellar message',
      estimatedDurationSec: 8.5,
      documentZoomData: {
        documentTitle: 'NASA 計画資料 — ゴールデンレコード仕様書',
        archiveRef: 'JPL-VGR-1977 · GOLDEN RECORD',
        dateLabel: '1977/08/20',
        excerptLines: [
          '異星文明へのメッセージとして直径30cmの金メッキ銅盤を製作。',
          '太陽系から見た地球の位置を示す14個のパルサー地図を刻印し、',
          '55の言語による挨拶、世界の音楽、地球の自然音を収録した。',
          '十億年以上にわたり星間空間で保存可能な耐久設計である。',
        ],
        highlightText: '太陽系から見た地球の位置を示す14個のパルサー地図を刻印し、',
        annotation: 'カール・セーガン率いる委員会が人類の記録を編纂',
      },
    },
    {
      id: 'scene-4-schematic',
      templateId: 'schematic-diagram',
      title: '重力アシスト（スイングバイ）の力学',
      narration:
        '惑星の公転運動からわずかな運動エネルギーを受け取ることで、燃料を消費せずに太陽脱出速度へと到達しました。',
      visualBrief: '2D animated schematic of planetary gravity assist trajectory across Jupiter and Saturn',
      estimatedDurationSec: 8.5,
      schematicDiagramData: {
        heading: '重力スイングバイ軌道メカニズム',
        legendLabel: '太陽系脱出までの加速ステップ',
        nodes: [
          { id: 'earth', label: '地球打ち上げ', subLabel: '初期脱出軌道', x: 18, y: 36, kind: 'secondary' },
          { id: 'jupiter', label: '木星スイングバイ', subLabel: '1979年 大幅加速', x: 50, y: 28, kind: 'hub' },
          { id: 'saturn', label: '土星・タイタン', subLabel: '1980年 観測完了', x: 82, y: 36, kind: 'secondary' },
          { id: 'interstellar', label: 'ヘリオポーズ突破', subLabel: '星間空間へ到達', x: 50, y: 74, kind: 'primary' },
        ],
        edges: [
          { from: 'earth', to: 'jupiter', label: '軌道投入', animated: true },
          { from: 'jupiter', to: 'saturn', label: '秒速+16km加速', animated: true },
          { from: 'saturn', to: 'interstellar', label: '太陽系外縁へ', animated: true },
        ],
      },
    },
    {
      id: 'scene-5-timeline',
      templateId: 'timeline-comparison',
      title: '半世紀にわたる探査の軌跡',
      narration:
        '木星イオの活火山の発見から、太陽系の果ての突破まで、ボイジャーは宇宙物理学の教科書を幾度も書き換えました。',
      visualBrief: 'Chronological timeline of Voyager milestones from 1977 to interstellar space',
      estimatedDurationSec: 8.5,
      timelineComparisonData: {
        mode: 'timeline',
        heading: 'ボイジャー計画の主要マイルストーン',
        subheading: '1977年の打ち上げから現在も続く深宇宙通信',
        items: [
          { label: '1977', detail: 'ボイジャー1号・2号 打ち上げ', subDetail: 'グランドツアー開始' },
          { label: '1979', detail: '木星の衛星イオで活火山を発見', subDetail: '地球外初の火山観測' },
          { label: '1990', detail: '名写真「ペイル・ブルー・ドット」撮影', subDetail: '約60億km彼方からの地球' },
          { label: '2012', detail: 'ボイジャー1号が星間空間へ突入', subDetail: '人類初の人工物到達' },
        ],
      },
    },
    {
      id: 'scene-6-quote',
      templateId: 'quote-card',
      title: 'ペイル・ブルー・ドットが残した問い',
      narration:
        '暗闇の中に浮かぶわずか1ピクセル以下の青い点を見つめ、天文学者カール・セーガンは人類に謙虚さと連帯を訴えました。',
      visualBrief: 'Closing quote card by Carl Sagan on Pale Blue Dot',
      estimatedDurationSec: 8.0,
      quoteCardData: {
        quote:
          'もう一度あの点を見てほしい。そこがここであり、私たちの故郷であり、私たちのすべてなのだ。',
        author: 'カール・セーガン',
        roleOrContext: '天文学者 · 『ペイル・ブルー・ドット』',
        yearLabel: '1994年',
      },
    },
  ];

  const filled = scenes.map((s, idx) => ensureTemplatePayloadDefaults(s, idx));
  const timed = recalculateDocumentaryTiming(filled, 'ja');
  return {
    version: '1.0',
    title: 'ボイジャー計画：太陽系を越えた人類の旅',
    subtitle: '重力アシストとゴールデンレコードが紡ぐ深宇宙探査の叙事詩',
    topic: 'ボイジャー計画と星間空間探査',
    language: 'ja',
    aspectRatio,
    totalDurationSec: timed.totalDurationSec,
    scenes: timed.scenes,
  };
}
