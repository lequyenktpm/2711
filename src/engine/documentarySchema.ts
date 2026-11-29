import type { WatermarkOutroConfig } from './types';

export type DocumentaryAspectRatio = '16:9' | '9:16' | '1:1' | '4:5';

export type DocumentaryTemplateId =
  | 'chapter-card'
  | 'archival-photo'
  | 'document-zoom'
  | 'quote-card'
  | 'timeline-comparison'
  | 'schematic-diagram'
  | 'custom-composition';

export interface DocumentaryElementAnimation {
  entrance?:
    | 'fade'
    | 'slide-up'
    | 'slide-down'
    | 'slide-left'
    | 'slide-right'
    | 'scale-pop'
    | 'draw'
    | 'none';
  exit?: 'fade' | 'slide-down' | 'slide-up' | 'scale-out' | 'none';
  enterAt?: number; // 0..1 normalized scene progress
  exitAt?: number; // 0..1 normalized scene progress
  moveX?: number;
  moveY?: number;
  highlightAt?: number; // 0..1 normalized pulse/highlight moment
}

export interface DocumentaryCustomPrimitive {
  id?: string;
  shape:
    | 'rect'
    | 'pill'
    | 'circle'
    | 'ellipse'
    | 'line'
    | 'arrow'
    | 'polygon'
    | 'text'
    | 'badge'
    | 'progress'
    | 'card'
    | 'image';
  coordSystem?: 'percent' | 'stage';
  x: number;
  y: number;
  w?: number;
  h?: number;
  r?: number;
  rx?: number;
  ry?: number;
  x2?: number;
  y2?: number;
  points?: Array<[number, number]>;
  fill?: string;
  backgroundGradient?: { from: string; to: string; angle?: number };
  stroke?: string;
  dashArray?: string;
  textColor?: string;
  lineWidth?: number;
  radius?: number;
  cornerRadius?: number;
  rotation?: number;
  opacity?: number;
  text?: string;
  subText?: string;
  bullets?: string[];
  fontSize?: number;
  fontWeight?: number | string;
  fontStyle?: 'normal' | 'italic';
  fontFamily?: string;
  align?: 'left' | 'center' | 'right';
  verticalAlign?: 'top' | 'middle' | 'bottom';
  maxLines?: number;
  progressPercent?: number;
  layerOrder?: number;
  imageUrl?: string;
  assetId?: string;
  assetPath?: string;
  imageFit?: 'cover' | 'contain';
  arrowDirection?: 'right' | 'left' | 'up' | 'down';
  pptxShapeName?: string;
  animation?: DocumentaryElementAnimation;
}

export interface DocumentaryFocusCallout {
  id?: string;
  shape?: 'circle' | 'rect' | 'arrow';
  x: number; // 0..100 (% inside image frame)
  y: number; // 0..100 (% inside image frame)
  w?: number;
  h?: number;
  r?: number;
  fromX?: number;
  fromY?: number;
  label?: string;
  color?: string;
  enterAt?: number;
  exitAt?: number;
}

export interface CustomCompositionPayload {
  heading?: string;
  subheading?: string;
  backgroundColor?: string;
  backgroundGradient?: { from: string; to: string; angle?: number };
  accentColor?: string;
  pptxNativeSlide?: boolean;
  imagePrompt?: string;
  imageQuery?: string;
  imageUrl?: string;
  assetId?: string;
  assetPath?: string;
  imageFit?: 'cover' | 'contain';
  denseVisualContent?: boolean;
  focusCallouts?: DocumentaryFocusCallout[];
}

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
  imagePrompt?: string;
  imageUrl?: string;
  imageQuery?: string;
  assetId?: string;
  assetPath?: string;
  kenBurnsDirection?: 'none' | 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right';
  imageFit?: 'cover' | 'contain';
  denseVisualContent?: boolean;
  focusCallouts?: DocumentaryFocusCallout[];
  sepiaTone?: boolean;
}

export interface DocumentZoomPayload {
  documentTitle: string;
  archiveRef: string;
  dateLabel: string;
  excerptLines: string[];
  highlightText: string;
  annotation?: string;
  imagePrompt?: string;
  imageUrl?: string;
  imageQuery?: string;
  assetId?: string;
  assetPath?: string;
  imageFit?: 'cover' | 'contain';
  denseVisualContent?: boolean;
  focusCallouts?: DocumentaryFocusCallout[];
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

export type DocumentaryOverlayPlacement =
  | 'auto'
  | 'bottom-right'
  | 'top-right'
  | 'bottom-left'
  | 'top-left'
  | 'center-low'
  | 'left'
  | 'right'
  | 'top'
  | 'bottom';

export interface DocumentaryComponentOverlay {
  variant: string;
  title: string;
  subtitle?: string;
  badge?: string;
  items?: string[];
  accentColor?: string;
  progressPercent?: number;
  placement?: DocumentaryOverlayPlacement;
  x?: number; // optional free-position 0..100 % stage width
  y?: number; // optional free-position 0..100 % stage height
  w?: number; // optional explicit width 5..100 % stage width
  h?: number; // optional explicit height 5..100 % stage height
  layerOrder?: number;
  animation?: DocumentaryElementAnimation;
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

export function normalizeDocumentaryAspectRatio(
  raw?: unknown,
  fallback: DocumentaryAspectRatio = '16:9',
): DocumentaryAspectRatio {
  if (raw === '16:9' || raw === '9:16' || raw === '1:1' || raw === '4:5') {
    return raw;
  }
  return fallback;
}

export type DocumentarySceneLayoutMode =
  | 'auto'
  | 'full'
  | 'split-left'
  | 'split-right'
  | 'top-bottom'
  | 'overlay-safe'
  | 'grid';

export interface DocumentaryCaptionTiming {
  text: string;
  startSec: number;
  endSec: number;
}

export interface DocumentaryCaptionTransform {
  offsetX?: number;
  offsetY?: number;
  scale?: number;
}

export type DocumentaryVideoSyncMode = 'fit-speed' | 'hold-last-frame' | 'loop';

export interface DocumentaryScene {
  id: string;
  index: number;
  templateId: DocumentaryTemplateId;
  title: string;
  narration: string;
  visualBrief: string;
  visualDescription?: string;
  estimatedDurationSec: number;
  actualAudioDurationSec?: number;
  durationSec: number;
  startSec: number;
  endSec: number;
  layoutMode?: DocumentarySceneLayoutMode;
  videoUrl?: string;
  videoClipStartSec?: number;
  videoClipEndSec?: number;
  videoSyncMode?: DocumentaryVideoSyncMode;
  imagePrompt?: string;
  imageQuery?: string;
  imageUrl?: string;
  assetId?: string;
  assetPath?: string;
  imageFit?: 'cover' | 'contain';
  denseVisualContent?: boolean;
  focusCallouts?: DocumentaryFocusCallout[];
  audioBase64?: string;
  audioMimeType?: string;
  captionTimings?: DocumentaryCaptionTiming[];
  captionTransform?: DocumentaryCaptionTransform;
  pptxSlideId?: string;
  pptxSlideIndex?: number;
  pptxNativeSlide?: boolean;
  pptxStillUrl?: string;
  pptxVideo?: boolean;
  pptxUseEditableLayout?: boolean;
  sourceUrl?: string;
  mainFrameTransform?: { offsetX?: number; offsetY?: number; scale?: number };
  chapterData?: ChapterCardPayload;
  archivalPhotoData?: ArchivalPhotoPayload;
  documentZoomData?: DocumentZoomPayload;
  quoteCardData?: QuoteCardPayload;
  timelineComparisonData?: TimelineComparisonPayload;
  schematicDiagramData?: SchematicDiagramPayload;
  customCompositionData?: CustomCompositionPayload;
  componentOverlay?: DocumentaryComponentOverlay;
  componentOverlays?: DocumentaryComponentOverlay[];
  customPrimitives?: DocumentaryCustomPrimitive[];
}

export interface DocumentaryAsset {
  id: string;
  name: string;
  url: string;
  assetPath?: string;
  sourceUrl?: string;
  kind?: 'image' | 'video';
  mimeType?: string;
  source:
    | 'upload'
    | 'imagegen'
    | 'wikimedia'
    | 'wikipedia'
    | 'nasa'
    | 'openverse'
    | 'loc'
    | 'external-url'
    | 'generated-plate';
  credit?: string;
  query?: string;
  imagePrompt?: string;
  createdAt: number;
}

export interface DocumentaryAssetResolveItem {
  sceneId: string;
  assetId?: string;
  title: string;
  query: string;
  imagePrompt?: string;
  status: 'downloaded' | 'fallback-plate' | 'error';
  source: string;
  url?: string;
  credit?: string;
  error?: string;
}

export interface DocumentaryStoryboard {
  version: '1.0';
  title: string;
  subtitle: string;
  topic: string;
  language: DocumentaryLanguage;
  aspectRatio: DocumentaryAspectRatio;
  totalDurationSec: number;
  pptxFileName?: string;
  visualFallbackRequired?: boolean;
  sourceFormat?: 'storyboard' | 'presentation-slides';
  watermarkOutro?: WatermarkOutroConfig;
  captionTransform?: DocumentaryCaptionTransform;
  assets?: DocumentaryAsset[];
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
    description: 'Ảnh tư liệu kết hợp chuyển động zoom/pan Ken Burns và chú thích.',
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
  'custom-composition': {
    label: 'Custom Creative Composition',
    shortLabel: 'Bố cục tự do',
    description: 'Bố cục sáng tạo tự do kết hợp Bootstrap 5, Tailwind CSS 4, shadcn/ui, Modern CSS, SVG & Custom Primitives.',
  },
};

const ANIMATION_SCHEMA = {
  type: 'object',
  properties: {
    entrance: {
      type: 'string',
      enum: ['fade', 'slide-up', 'slide-down', 'slide-left', 'slide-right', 'scale-pop', 'draw', 'none'],
    },
    exit: {
      type: 'string',
      enum: ['fade', 'slide-down', 'slide-up', 'scale-out', 'none'],
    },
    enterAt: { type: 'number', minimum: 0, maximum: 0.95 },
    exitAt: { type: 'number', minimum: 0.05, maximum: 1 },
    moveX: { type: 'number' },
    moveY: { type: 'number' },
    highlightAt: { type: 'number', minimum: 0, maximum: 1 },
  },
} as const;

const COMPONENT_OVERLAY_SCHEMA = {
  type: 'object',
  required: ['variant', 'title'],
  properties: {
    variant: { type: 'string' },
    title: { type: 'string' },
    visualFallbackRequired: { type: 'boolean' },
    subtitle: { type: 'string' },
    badge: { type: 'string' },
    items: { type: 'array', items: { type: 'string' } },
    accentColor: { type: 'string' },
    progressPercent: { type: 'number', minimum: 0, maximum: 100 },
    placement: {
      type: 'string',
      enum: [
        'auto',
        'bottom-right',
        'top-right',
        'bottom-left',
        'top-left',
        'center-low',
        'left',
        'right',
        'top',
        'bottom',
      ],
    },
    layerOrder: { type: 'number' },
    x: { type: 'number', minimum: 0, maximum: 95 },
    y: { type: 'number', minimum: 0, maximum: 95 },
    w: { type: 'number', minimum: 8, maximum: 100 },
    h: { type: 'number', minimum: 8, maximum: 100 },
    animation: ANIMATION_SCHEMA,
  },
} as const;

const FOCUS_CALLOUT_SCHEMA = {
  type: 'object',
  required: ['x', 'y'],
  properties: {
    id: { type: 'string' },
    shape: { type: 'string', enum: ['circle', 'rect', 'arrow'] },
    x: { type: 'number', minimum: 0, maximum: 100 },
    y: { type: 'number', minimum: 0, maximum: 100 },
    w: { type: 'number', minimum: 2, maximum: 100 },
    h: { type: 'number', minimum: 2, maximum: 100 },
    r: { type: 'number', minimum: 1, maximum: 50 },
    fromX: { type: 'number', minimum: 0, maximum: 100 },
    fromY: { type: 'number', minimum: 0, maximum: 100 },
    label: { type: 'string' },
    color: { type: 'string' },
    enterAt: { type: 'number', minimum: 0, maximum: 0.95 },
    exitAt: { type: 'number', minimum: 0.05, maximum: 1 },
  },
} as const;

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
    aspectRatio: { type: 'string', enum: ['16:9', '9:16', '1:1', '4:5'] },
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
              'custom-composition',
            ],
          },
          title: { type: 'string', minLength: 1 },
          narration: { type: 'string', minLength: 3 },
          visualBrief: { type: 'string' },
          visualDescription: { type: 'string' },
          layoutMode: {
            type: 'string',
            enum: ['auto', 'full', 'split-left', 'split-right', 'top-bottom', 'overlay-safe', 'grid'],
          },
          estimatedDurationSec: { type: 'number', minimum: 2, maximum: 300 },
          videoUrl: { type: 'string' },
          videoClipStartSec: { type: 'number', minimum: 0 },
          videoClipEndSec: { type: 'number', minimum: 0 },
          videoSyncMode: { type: 'string', enum: ['fit-speed', 'hold-last-frame', 'loop'] },
          imagePrompt: { type: 'string' },
          imageQuery: { type: 'string' },
          imageUrl: { type: 'string' },
          assetId: { type: 'string' },
          assetPath: { type: 'string' },
          imageFit: { type: 'string', enum: ['cover', 'contain'] },
          denseVisualContent: { type: 'boolean' },
          focusCallouts: {
            type: 'array',
            maxItems: 12,
            items: FOCUS_CALLOUT_SCHEMA,
          },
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
              imagePrompt: { type: 'string' },
              imageUrl: { type: 'string' },
              imageQuery: { type: 'string' },
              assetId: { type: 'string' },
              assetPath: { type: 'string' },
              kenBurnsDirection: {
                type: 'string',
                enum: ['none', 'zoom-in', 'zoom-out', 'pan-left', 'pan-right'],
              },
              imageFit: { type: 'string', enum: ['cover', 'contain'] },
              denseVisualContent: { type: 'boolean' },
              focusCallouts: {
                type: 'array',
                maxItems: 12,
                items: FOCUS_CALLOUT_SCHEMA,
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
              imagePrompt: { type: 'string' },
              imageUrl: { type: 'string' },
              imageQuery: { type: 'string' },
              assetId: { type: 'string' },
              assetPath: { type: 'string' },
              imageFit: { type: 'string', enum: ['cover', 'contain'] },
              denseVisualContent: { type: 'boolean' },
              focusCallouts: {
                type: 'array',
                maxItems: 12,
                items: FOCUS_CALLOUT_SCHEMA,
              },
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
          customCompositionData: {
            type: 'object',
            properties: {
              heading: { type: 'string' },
              subheading: { type: 'string' },
              backgroundColor: { type: 'string' },
              accentColor: { type: 'string' },
              imagePrompt: { type: 'string' },
              imageQuery: { type: 'string' },
              imageUrl: { type: 'string' },
              assetId: { type: 'string' },
              assetPath: { type: 'string' },
              imageFit: { type: 'string', enum: ['cover', 'contain'] },
              denseVisualContent: { type: 'boolean' },
              focusCallouts: {
                type: 'array',
                maxItems: 12,
                items: FOCUS_CALLOUT_SCHEMA,
              },
            },
          },
          componentOverlay: COMPONENT_OVERLAY_SCHEMA,
          componentOverlays: {
            type: 'array',
            maxItems: 4,
            items: COMPONENT_OVERLAY_SCHEMA,
          },
          customPrimitives: {
            type: 'array',
            maxItems: 48,
            items: {
              type: 'object',
              required: ['shape', 'x', 'y'],
              properties: {
                id: { type: 'string' },
                shape: {
                  type: 'string',
                  enum: ['rect', 'pill', 'circle', 'ellipse', 'line', 'arrow', 'polygon', 'text', 'badge', 'progress', 'card', 'image'],
                },
                coordSystem: { type: 'string', enum: ['percent', 'stage'] },
                x: { type: 'number' },
                y: { type: 'number' },
                w: { type: 'number' },
                h: { type: 'number' },
                r: { type: 'number' },
                rx: { type: 'number' },
                ry: { type: 'number' },
                x2: { type: 'number' },
                y2: { type: 'number' },
                points: { type: 'array' },
                fill: { type: 'string' },
                stroke: { type: 'string' },
                textColor: { type: 'string' },
                lineWidth: { type: 'number' },
                radius: { type: 'number' },
                rotation: { type: 'number' },
                opacity: { type: 'number', minimum: 0, maximum: 1 },
                text: { type: 'string' },
                subText: { type: 'string' },
                bullets: { type: 'array', items: { type: 'string' } },
                fontSize: { type: 'number', minimum: 8, maximum: 200 },
                fontWeight: { type: ['number', 'string'] },
                fontFamily: { type: 'string' },
                align: { type: 'string', enum: ['left', 'center', 'right'] },
                maxLines: { type: 'number', minimum: 1, maximum: 24 },
                progressPercent: { type: 'number', minimum: 0, maximum: 100 },
                layerOrder: { type: 'number' },
                imageUrl: { type: 'string' },
                assetId: { type: 'string' },
                assetPath: { type: 'string' },
                imageFit: { type: 'string', enum: ['cover', 'contain'] },
                animation: ANIMATION_SCHEMA,
              },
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
  'custom-composition',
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
    const durationSec = scene.actualAudioDurationSec && scene.actualAudioDurationSec > 0.3
      ? rawDur
      : Math.max(2.5, rawDur);
    const startSec = cursor;
    cursor += durationSec;
    const endSec = cursor;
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
    totalDurationSec: cursor,
  };
}

function normalizeElementAnimation(raw: unknown): DocumentaryElementAnimation | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const validEntrances = new Set([
    'fade',
    'slide-up',
    'slide-down',
    'slide-left',
    'slide-right',
    'scale-pop',
    'draw',
    'none',
  ]);
  const validExits = new Set(['fade', 'slide-down', 'slide-up', 'scale-out', 'none']);
  const enterAt = Number(obj.enterAt);
  const exitAt = Number(obj.exitAt);
  const moveX = Number(obj.moveX);
  const moveY = Number(obj.moveY);
  const highlightAt = Number(obj.highlightAt);
  return {
    entrance:
      typeof obj.entrance === 'string' && validEntrances.has(obj.entrance)
        ? (obj.entrance as DocumentaryElementAnimation['entrance'])
        : 'fade',
    exit:
      typeof obj.exit === 'string' && validExits.has(obj.exit)
        ? (obj.exit as DocumentaryElementAnimation['exit'])
        : 'none',
    enterAt: Number.isFinite(enterAt) ? Math.max(0, Math.min(0.95, enterAt)) : undefined,
    exitAt: Number.isFinite(exitAt) ? Math.max(0.05, Math.min(1, exitAt)) : undefined,
    moveX: Number.isFinite(moveX) ? Math.max(-200, Math.min(200, moveX)) : undefined,
    moveY: Number.isFinite(moveY) ? Math.max(-200, Math.min(200, moveY)) : undefined,
    highlightAt: Number.isFinite(highlightAt)
      ? Math.max(0, Math.min(1, highlightAt))
      : undefined,
  };
}

const VALID_PLACEMENTS = new Set<DocumentaryOverlayPlacement>([
  'auto',
  'bottom-right',
  'top-right',
  'bottom-left',
  'top-left',
  'center-low',
  'left',
  'right',
  'top',
  'bottom',
]);

function normalizeComponentOverlay(
  raw: unknown,
): DocumentaryComponentOverlay | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const variant = typeof obj.variant === 'string' ? obj.variant.trim() : '';
  const title = typeof obj.title === 'string' ? obj.title.trim() : '';
  if (!variant || !title) return undefined;
  const placement: DocumentaryOverlayPlacement =
    typeof obj.placement === 'string' && VALID_PLACEMENTS.has(obj.placement as DocumentaryOverlayPlacement)
      ? (obj.placement as DocumentaryOverlayPlacement)
      : 'auto';
  const progressRaw = Number(obj.progressPercent);
  const layerOrderRaw = Number(obj.layerOrder);
  const num = (v: unknown, min: number, max: number) =>
    typeof v === 'number' && Number.isFinite(v)
      ? Math.max(min, Math.min(max, v))
      : undefined;
  return {
    variant,
    title,
    subtitle: typeof obj.subtitle === 'string' && obj.subtitle.trim() ? obj.subtitle.trim() : undefined,
    badge: typeof obj.badge === 'string' && obj.badge.trim() ? obj.badge.trim() : undefined,
    items: Array.isArray(obj.items)
      ? obj.items.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 6)
      : undefined,
    accentColor:
      typeof obj.accentColor === 'string' && /^#[0-9a-f]{3,8}$/i.test(obj.accentColor.trim())
        ? obj.accentColor.trim()
        : undefined,
    progressPercent: Number.isFinite(progressRaw)
      ? Math.max(0, Math.min(100, Math.round(progressRaw)))
      : undefined,
    placement,
    x: num(obj.x, 0, 95),
    y: num(obj.y, 0, 95),
    w: num(obj.w, 8, 100),
    h: num(obj.h, 8, 100),
    layerOrder: Number.isFinite(layerOrderRaw) ? Math.round(layerOrderRaw) : undefined,
    animation: normalizeElementAnimation(obj.animation),
  };
}

const VALID_PRIMITIVE_SHAPES = new Set<DocumentaryCustomPrimitive['shape']>([
  'rect',
  'pill',
  'circle',
  'ellipse',
  'line',
  'arrow',
  'polygon',
  'text',
  'badge',
  'progress',
  'card',
  'image',
]);

function normalizeCustomPrimitives(raw: unknown): DocumentaryCustomPrimitive[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: DocumentaryCustomPrimitive[] = [];
  for (let i = 0; i < Math.min(raw.length, 96); i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const shape = typeof obj.shape === 'string' ? obj.shape.trim() : '';
    if (!VALID_PRIMITIVE_SHAPES.has(shape as DocumentaryCustomPrimitive['shape'])) continue;
    const x = Number(obj.x);
    const y = Number(obj.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    const bullets = Array.isArray(obj.bullets)
      ? obj.bullets.map((b) => String(b || '').trim()).filter(Boolean).slice(0, 12)
      : undefined;
    out.push({
      id: str(obj.id) || `prim-${i + 1}`,
      shape: shape as DocumentaryCustomPrimitive['shape'],
      coordSystem: obj.coordSystem === 'stage' ? 'stage' : 'percent',
      x,
      y,
      w: num(obj.w),
      h: num(obj.h),
      r: num(obj.r),
      rx: num(obj.rx),
      ry: num(obj.ry),
      x2: num(obj.x2),
      y2: num(obj.y2),
      points: Array.isArray(obj.points)
        ? obj.points
            .filter((pt): pt is [number, number] => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1])))
            .map((pt) => [Number(pt[0]), Number(pt[1])] as [number, number])
        : undefined,
      fill: str(obj.fill),
      ...(obj.backgroundGradient && typeof obj.backgroundGradient === 'object'
        ? {
            backgroundGradient: {
              from: String((obj.backgroundGradient as Record<string, unknown>).from || '#1E293B'),
              to: String((obj.backgroundGradient as Record<string, unknown>).to || '#0F172A'),
              ...(typeof (obj.backgroundGradient as Record<string, unknown>).angle === 'number'
                ? { angle: Number((obj.backgroundGradient as Record<string, unknown>).angle) }
                : {}),
            },
          }
        : {}),
      stroke: str(obj.stroke),
      ...(str(obj.dashArray) ? { dashArray: str(obj.dashArray) } : {}),
      textColor: str(obj.textColor) || str(obj.color),
      lineWidth: num(obj.lineWidth),
      radius: num(obj.radius),
      cornerRadius: num(obj.cornerRadius),
      rotation: num(obj.rotation),
      opacity: typeof obj.opacity === 'number' && Number.isFinite(obj.opacity) ? Math.max(0, Math.min(1, obj.opacity)) : undefined,
      text: typeof obj.text === 'string' ? obj.text : undefined,
      subText: str(obj.subText),
      ...(bullets && bullets.length > 0 ? { bullets } : {}),
      fontSize: num(obj.fontSize),
      fontWeight:
        typeof obj.fontWeight === 'number' || typeof obj.fontWeight === 'string'
          ? obj.fontWeight
          : undefined,
      ...(obj.fontStyle === 'italic' || obj.fontStyle === 'normal' ? { fontStyle: obj.fontStyle } : {}),
      fontFamily: str(obj.fontFamily),
      align:
        obj.align === 'left' || obj.align === 'right' || obj.align === 'center'
          ? obj.align
          : undefined,
      ...(obj.verticalAlign === 'top' || obj.verticalAlign === 'middle' || obj.verticalAlign === 'bottom'
        ? { verticalAlign: obj.verticalAlign }
        : {}),
      maxLines: num(obj.maxLines),
      progressPercent: num(obj.progressPercent),
      layerOrder: num(obj.layerOrder),
      imageUrl: str(obj.imageUrl) || str(obj.src),
      assetId: str(obj.assetId),
      assetPath: str(obj.assetPath),
      imageFit: obj.imageFit === 'cover' || obj.imageFit === 'contain' ? obj.imageFit : undefined,
      ...(obj.arrowDirection === 'right' ||
      obj.arrowDirection === 'left' ||
      obj.arrowDirection === 'up' ||
      obj.arrowDirection === 'down'
        ? { arrowDirection: obj.arrowDirection }
        : {}),
      pptxShapeName: str(obj.pptxShapeName),
      animation: normalizeElementAnimation(obj.animation),
    });
  }
  return out.length > 0 ? out : undefined;
}

export function getSceneOverlays(scene: DocumentaryScene): DocumentaryComponentOverlay[] {
  const list: DocumentaryComponentOverlay[] = [];
  if (scene.componentOverlay) {
    list.push(scene.componentOverlay);
  }
  if (Array.isArray(scene.componentOverlays)) {
    for (const ov of scene.componentOverlays) {
      if (ov && ov.variant && ov.title) {
        list.push(ov);
      }
    }
  }
  return list.slice(0, 4);
}

export function getDocumentaryTemplateFallbackLabels(
  language: DocumentaryLanguage = 'ja',
): {
  scenePrefix: string;
  chapterLabel: (numStr: string) => string;
  eraLabel: string;
  archivalYearLabel: string;
  docDateLabel: string;
  docAnnotation: string;
  quoteAuthor: string;
  timelineMilestones: Array<{ label: string; detail: string }>;
  comparisonLeftHeader: string;
  comparisonRightHeader: string;
  comparisonMetricHeader: string;
  schematicLegend: string;
  schematicNodes: [string, string, string];
  schematicEdges: [string, string];
  attachedMediaLabel: string;
} {
  if (language === 'vi') {
    return {
      scenePrefix: 'Cảnh',
      chapterLabel: (numStr) => `CHƯƠNG ${numStr}`,
      eraLabel: 'TƯ LIỆU LỊCH SỬ',
      archivalYearLabel: 'Tư liệu lưu trữ',
      docDateLabel: 'Hồ sơ gốc',
      docAnnotation: 'Điểm nhấn tư liệu',
      quoteAuthor: 'Tư liệu lịch sử',
      timelineMilestones: [
        { label: 'Giai đoạn 1', detail: 'Khởi phát sự kiện' },
        { label: 'Giai đoạn 2', detail: 'Bước ngoặt chuyển biến' },
        { label: 'Giai đoạn 3', detail: 'Hệ quả dài hạn' },
      ],
      comparisonLeftHeader: 'TRƯỚC ĐÂY',
      comparisonRightHeader: 'SAU BIẾN ĐỔI',
      comparisonMetricHeader: 'TIÊU CHÍ',
      schematicLegend: 'Sơ đồ cơ chế tương tác',
      schematicNodes: ['Nguồn lực', 'Trung tâm', 'Tác động'],
      schematicEdges: ['Thúc đẩy', 'Lan tỏa'],
      attachedMediaLabel: 'Tư liệu đính kèm',
    };
  }
  if (language === 'ja') {
    return {
      scenePrefix: 'シーン',
      chapterLabel: (numStr) => `第${numStr}章`,
      eraLabel: '歴史アーカイブ',
      archivalYearLabel: '資料記録',
      docDateLabel: '原資料',
      docAnnotation: '資料の注目点',
      quoteAuthor: '歴史資料',
      timelineMilestones: [
        { label: '第1段階', detail: '事象の発端' },
        { label: '第2段階', detail: '重要な転換点' },
        { label: '第3段階', detail: '長期的な影響' },
      ],
      comparisonLeftHeader: '従来',
      comparisonRightHeader: '変化後',
      comparisonMetricHeader: '比較項目',
      schematicLegend: '相互作用メカニズム図',
      schematicNodes: ['要因', '中核', '影響'],
      schematicEdges: ['推進', '波及'],
      attachedMediaLabel: '添付資料',
    };
  }
  if (language === 'zh') {
    return {
      scenePrefix: '第',
      chapterLabel: (numStr) => `第${numStr}章`,
      eraLabel: '历史档案',
      archivalYearLabel: '档案记录',
      docDateLabel: '原始档案',
      docAnnotation: '关键批注',
      quoteAuthor: '历史文献',
      timelineMilestones: [
        { label: '阶段 1', detail: '事件开端' },
        { label: '阶段 2', detail: '关键转折' },
        { label: '阶段 3', detail: '深远影响' },
      ],
      comparisonLeftHeader: '此前',
      comparisonRightHeader: '转变后',
      comparisonMetricHeader: '对比项',
      schematicLegend: '机制关联图',
      schematicNodes: ['输入', '核心', '结果'],
      schematicEdges: ['驱动', '影响'],
      attachedMediaLabel: '附加素材',
    };
  }
  if (language === 'ko') {
    return {
      scenePrefix: '장면',
      chapterLabel: (numStr) => `제${numStr}장`,
      eraLabel: '역사 기록',
      archivalYearLabel: '기록 자료',
      docDateLabel: '원본 기록',
      docAnnotation: '핵심 주석',
      quoteAuthor: '역사 문헌',
      timelineMilestones: [
        { label: '1단계', detail: '발단' },
        { label: '2단계', detail: '전환점' },
        { label: '3단계', detail: '장기적 영향' },
      ],
      comparisonLeftHeader: '이전',
      comparisonRightHeader: '변화 후',
      comparisonMetricHeader: '항목',
      schematicLegend: '상호작용 도식',
      schematicNodes: ['요인', '핵심', '결과'],
      schematicEdges: ['촉진', '확산'],
      attachedMediaLabel: '첨부 자료',
    };
  }
  return {
    scenePrefix: 'Scene',
    chapterLabel: (numStr) => `CHAPTER ${numStr}`,
    eraLabel: 'HISTORICAL ARCHIVE',
    archivalYearLabel: 'Archival Record',
    docDateLabel: 'Primary Record',
    docAnnotation: 'Key Highlight',
    quoteAuthor: 'Historical Record',
    timelineMilestones: [
      { label: 'Phase 1', detail: 'Origin' },
      { label: 'Phase 2', detail: 'Turning Point' },
      { label: 'Phase 3', detail: 'Long-Term Impact' },
    ],
    comparisonLeftHeader: 'BEFORE',
    comparisonRightHeader: 'AFTER',
    comparisonMetricHeader: 'CRITERIA',
    schematicLegend: 'System Interaction Diagram',
    schematicNodes: ['Input', 'Core Hub', 'Outcome'],
    schematicEdges: ['Drives', 'Produces'],
    attachedMediaLabel: 'Attached Media',
  };
}

function normalizeFocusCallouts(raw: unknown): DocumentaryFocusCallout[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: DocumentaryFocusCallout[] = [];
  for (let i = 0; i < Math.min(raw.length, 12); i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const x = Number(obj.x);
    const y = Number(obj.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const shape =
      obj.shape === 'rect' || obj.shape === 'arrow' || obj.shape === 'circle'
        ? obj.shape
        : 'circle';
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    out.push({
      id: str(obj.id) || `callout-${i + 1}`,
      shape,
      x: Math.max(0, Math.min(100, x)),
      y: Math.max(0, Math.min(100, y)),
      w: num(obj.w),
      h: num(obj.h),
      r: num(obj.r),
      fromX: num(obj.fromX),
      fromY: num(obj.fromY),
      label: str(obj.label),
      color: str(obj.color),
      enterAt: num(obj.enterAt),
      exitAt: num(obj.exitAt),
    });
  }
  return out.length > 0 ? out : undefined;
}

export function ensureTemplatePayloadDefaults(
  scene: Partial<DocumentaryScene>,
  index: number,
  language: DocumentaryLanguage = 'ja',
): DocumentaryScene {
  const L = getDocumentaryTemplateFallbackLabels(language);
  const templateId: DocumentaryTemplateId = VALID_TEMPLATES.has(
    scene.templateId as DocumentaryTemplateId,
  )
    ? (scene.templateId as DocumentaryTemplateId)
    : 'chapter-card';
  const title = String(scene.title || `${L.scenePrefix} ${index + 1}`).trim();
  const narration = String(scene.narration || '').trim();
  const singleOverlay = normalizeComponentOverlay(scene.componentOverlay);
  const multiOverlays = Array.isArray(scene.componentOverlays)
    ? scene.componentOverlays
        .map((ov) => normalizeComponentOverlay(ov))
        .filter((ov): ov is DocumentaryComponentOverlay => Boolean(ov))
        .slice(0, 4)
    : undefined;

  const rawAny = scene as Record<string, unknown>;
  const pickStr = (...vals: unknown[]): string | undefined => {
    for (const v of vals) {
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
    return undefined;
  };
  const archRaw = scene.archivalPhotoData as (ArchivalPhotoPayload & Record<string, unknown>) | undefined;
  const docRaw = scene.documentZoomData as (DocumentZoomPayload & Record<string, unknown>) | undefined;
  const customRaw = scene.customCompositionData as (CustomCompositionPayload & Record<string, unknown>) | undefined;

  const resolvedVisualDesc = pickStr(
    scene.visualDescription,
    rawAny.visual_description,
    scene.visualBrief,
  );
  const resolvedImagePrompt = pickStr(
    scene.imagePrompt,
    rawAny.image_prompt,
    archRaw?.imagePrompt,
    archRaw?.image_prompt,
    docRaw?.imagePrompt,
    docRaw?.image_prompt,
    customRaw?.imagePrompt,
    customRaw?.image_prompt,
  );
  const resolvedImageQuery = pickStr(
    scene.imageQuery,
    rawAny.image_query,
    rawAny.searchQuery,
    archRaw?.imageQuery,
    archRaw?.image_query,
    docRaw?.imageQuery,
    docRaw?.image_query,
    customRaw?.imageQuery,
    customRaw?.image_query,
  );
  const resolvedAssetId = pickStr(
    scene.assetId,
    rawAny.asset_id,
    archRaw?.assetId,
    archRaw?.asset_id,
    docRaw?.assetId,
    docRaw?.asset_id,
    customRaw?.assetId,
    customRaw?.asset_id,
  );
  const resolvedAssetPath = pickStr(
    scene.assetPath,
    rawAny.asset_path,
    archRaw?.assetPath,
    archRaw?.asset_path,
    docRaw?.assetPath,
    docRaw?.asset_path,
    customRaw?.assetPath,
    customRaw?.asset_path,
  );

  const resolvedCallouts =
    normalizeFocusCallouts(scene.focusCallouts) ||
    normalizeFocusCallouts(archRaw?.focusCallouts) ||
    normalizeFocusCallouts(docRaw?.focusCallouts) ||
    normalizeFocusCallouts(customRaw?.focusCallouts);
  const resolvedPptxNative = Boolean(
    scene.pptxNativeSlide || scene.customCompositionData?.pptxNativeSlide,
  );
  const explicitDenseVisual = Boolean(
    scene.denseVisualContent ||
      archRaw?.denseVisualContent ||
      docRaw?.denseVisualContent ||
      customRaw?.denseVisualContent,
  );
  const resolvedDenseVisual = Boolean(
    explicitDenseVisual ||
      (!resolvedPptxNative &&
        resolvedCallouts &&
        resolvedCallouts.length > 0 &&
        !(Array.isArray(scene.customPrimitives) && scene.customPrimitives.length > 0)),
  );
  const resolvedImageFit: 'cover' | 'contain' | undefined =
    scene.imageFit === 'contain' ||
    archRaw?.imageFit === 'contain' ||
    docRaw?.imageFit === 'contain' ||
    customRaw?.imageFit === 'contain' ||
    resolvedDenseVisual
      ? 'contain'
      : scene.imageFit === 'cover' || archRaw?.imageFit === 'cover'
        ? 'cover'
        : undefined;

  const base: DocumentaryScene = {
    id: String(scene.id || `doc-scene-${index + 1}`).trim(),
    index,
    templateId,
    title,
    narration,
    visualBrief: pickStr(scene.visualBrief, resolvedVisualDesc) || title,
    ...(resolvedVisualDesc ? { visualDescription: resolvedVisualDesc } : {}),
    estimatedDurationSec:
      typeof scene.estimatedDurationSec === 'number' && Number.isFinite(scene.estimatedDurationSec)
        ? scene.estimatedDurationSec
        : estimateNarrationDurationSec(narration, language),
    actualAudioDurationSec:
      typeof scene.actualAudioDurationSec === 'number' && scene.actualAudioDurationSec > 0
        ? scene.actualAudioDurationSec
        : undefined,
    durationSec:
      typeof scene.durationSec === 'number' && scene.durationSec > 0
        ? scene.durationSec
        : estimateNarrationDurationSec(narration, language),
    startSec: typeof scene.startSec === 'number' ? scene.startSec : 0,
    endSec: typeof scene.endSec === 'number' ? scene.endSec : 5,
    layoutMode: scene.layoutMode,
    videoUrl: typeof scene.videoUrl === 'string' && scene.videoUrl.trim() ? scene.videoUrl.trim() : undefined,
    ...(typeof scene.videoClipStartSec === 'number' && Number.isFinite(scene.videoClipStartSec) && scene.videoClipStartSec >= 0
      ? { videoClipStartSec: Number(scene.videoClipStartSec.toFixed(3)) }
      : {}),
    ...(typeof scene.videoClipEndSec === 'number' && Number.isFinite(scene.videoClipEndSec) && scene.videoClipEndSec > 0
      ? { videoClipEndSec: Number(scene.videoClipEndSec.toFixed(3)) }
      : {}),
    ...(scene.videoSyncMode === 'fit-speed' || scene.videoSyncMode === 'hold-last-frame' || scene.videoSyncMode === 'loop'
      ? { videoSyncMode: scene.videoSyncMode }
      : {}),
    imagePrompt: resolvedImagePrompt,
    imageQuery: resolvedImageQuery,
    imageUrl: typeof scene.imageUrl === 'string' && scene.imageUrl.trim() ? scene.imageUrl.trim() : undefined,
    assetId: resolvedAssetId,
    assetPath: resolvedAssetPath,
    ...(resolvedImageFit ? { imageFit: resolvedImageFit } : {}),
    ...(resolvedDenseVisual ? { denseVisualContent: true } : {}),
    ...(resolvedCallouts ? { focusCallouts: resolvedCallouts } : {}),
    ...(scene.mainFrameTransform && typeof scene.mainFrameTransform === 'object'
      ? {
          mainFrameTransform: {
            ...(typeof scene.mainFrameTransform.offsetX === 'number' && Number.isFinite(scene.mainFrameTransform.offsetX)
              ? { offsetX: scene.mainFrameTransform.offsetX }
              : {}),
            ...(typeof scene.mainFrameTransform.offsetY === 'number' && Number.isFinite(scene.mainFrameTransform.offsetY)
              ? { offsetY: scene.mainFrameTransform.offsetY }
              : {}),
            ...(typeof scene.mainFrameTransform.scale === 'number' && Number.isFinite(scene.mainFrameTransform.scale)
              ? { scale: scene.mainFrameTransform.scale }
              : {}),
          },
        }
      : {}),
    ...(scene.captionTransform && typeof scene.captionTransform === 'object'
      ? {
          captionTransform: {
            ...(typeof scene.captionTransform.offsetX === 'number' && Number.isFinite(scene.captionTransform.offsetX)
              ? { offsetX: scene.captionTransform.offsetX }
              : {}),
            ...(typeof scene.captionTransform.offsetY === 'number' && Number.isFinite(scene.captionTransform.offsetY)
              ? { offsetY: scene.captionTransform.offsetY }
              : {}),
            ...(typeof scene.captionTransform.scale === 'number' && Number.isFinite(scene.captionTransform.scale)
              ? { scale: scene.captionTransform.scale }
              : {}),
          },
        }
      : {}),
    ...(typeof scene.pptxSlideId === 'string' && scene.pptxSlideId.trim()
      ? { pptxSlideId: scene.pptxSlideId.trim() }
      : {}),
    ...(typeof scene.pptxSlideIndex === 'number' && Number.isFinite(scene.pptxSlideIndex)
      ? { pptxSlideIndex: scene.pptxSlideIndex }
      : {}),
    ...(resolvedPptxNative ? { pptxNativeSlide: true } : {}),
    ...(pickStr(scene.pptxStillUrl) ? { pptxStillUrl: pickStr(scene.pptxStillUrl) } : {}),
    ...(scene.pptxVideo === true ? { pptxVideo: true } : {}),
    ...(scene.pptxUseEditableLayout === true ? { pptxUseEditableLayout: true } : {}),
    ...(typeof scene.sourceUrl === 'string' && scene.sourceUrl.trim()
      ? { sourceUrl: scene.sourceUrl.trim() }
      : {}),
    audioBase64: typeof scene.audioBase64 === 'string' ? scene.audioBase64 : undefined,
    audioMimeType: typeof scene.audioMimeType === 'string' ? scene.audioMimeType : undefined,
    captionTimings: Array.isArray(scene.captionTimings)
      ? scene.captionTimings
          .filter(
            (ct): ct is DocumentaryCaptionTiming =>
              Boolean(
                ct &&
                  typeof ct === 'object' &&
                  typeof ct.text === 'string' &&
                  ct.text.trim().length > 0 &&
                  typeof ct.startSec === 'number' &&
                  typeof ct.endSec === 'number',
              ),
          )
          .map((ct) => ({
            text: ct.text.trim(),
            startSec: Math.max(0, Number(ct.startSec)),
            endSec: Math.max(Number(ct.startSec) + 0.1, Number(ct.endSec)),
          }))
      : undefined,
    chapterData: scene.chapterData,
    archivalPhotoData: scene.archivalPhotoData
      ? {
          ...scene.archivalPhotoData,
          ...(resolvedImagePrompt && !scene.archivalPhotoData.imagePrompt ? { imagePrompt: resolvedImagePrompt } : {}),
          ...(resolvedImageQuery && !scene.archivalPhotoData.imageQuery ? { imageQuery: resolvedImageQuery } : {}),
          ...(resolvedAssetId && !scene.archivalPhotoData.assetId ? { assetId: resolvedAssetId } : {}),
          ...(resolvedAssetPath && !scene.archivalPhotoData.assetPath ? { assetPath: resolvedAssetPath } : {}),
          ...(resolvedDenseVisual ? { denseVisualContent: true, kenBurnsDirection: 'none' as const, imageFit: 'contain' as const } : {}),
          ...(resolvedCallouts && !scene.archivalPhotoData.focusCallouts ? { focusCallouts: resolvedCallouts } : {}),
        }
      : undefined,
    documentZoomData: scene.documentZoomData
      ? {
          ...scene.documentZoomData,
          ...(resolvedImagePrompt && !scene.documentZoomData.imagePrompt ? { imagePrompt: resolvedImagePrompt } : {}),
          ...(resolvedImageQuery && !scene.documentZoomData.imageQuery ? { imageQuery: resolvedImageQuery } : {}),
          ...(resolvedAssetId && !scene.documentZoomData.assetId ? { assetId: resolvedAssetId } : {}),
          ...(resolvedAssetPath && !scene.documentZoomData.assetPath ? { assetPath: resolvedAssetPath } : {}),
          ...(resolvedDenseVisual ? { denseVisualContent: true, imageFit: 'contain' as const } : {}),
          ...(resolvedCallouts && !scene.documentZoomData.focusCallouts ? { focusCallouts: resolvedCallouts } : {}),
        }
      : undefined,
    quoteCardData: scene.quoteCardData,
    timelineComparisonData: scene.timelineComparisonData,
    schematicDiagramData: scene.schematicDiagramData,
    customCompositionData: scene.customCompositionData
      ? {
          ...scene.customCompositionData,
          ...(resolvedPptxNative ? { pptxNativeSlide: true } : {}),
    ...(pickStr(scene.pptxStillUrl) ? { pptxStillUrl: pickStr(scene.pptxStillUrl) } : {}),
    ...(scene.pptxVideo === true ? { pptxVideo: true } : {}),
    ...(scene.pptxUseEditableLayout === true ? { pptxUseEditableLayout: true } : {}),
          ...(resolvedImagePrompt && !scene.customCompositionData.imagePrompt ? { imagePrompt: resolvedImagePrompt } : {}),
          ...(resolvedImageQuery && !scene.customCompositionData.imageQuery ? { imageQuery: resolvedImageQuery } : {}),
          ...(resolvedAssetId && !scene.customCompositionData.assetId ? { assetId: resolvedAssetId } : {}),
          ...(resolvedAssetPath && !scene.customCompositionData.assetPath ? { assetPath: resolvedAssetPath } : {}),
          ...(resolvedDenseVisual ? { denseVisualContent: true, imageFit: 'contain' as const } : {}),
          ...(resolvedCallouts && !scene.customCompositionData.focusCallouts ? { focusCallouts: resolvedCallouts } : {}),
        }
      : undefined,
    componentOverlay: singleOverlay,
    componentOverlays: multiOverlays && multiOverlays.length > 0 ? multiOverlays : undefined,
    customPrimitives: normalizeCustomPrimitives(scene.customPrimitives),
  };

  if (templateId === 'chapter-card' && !base.chapterData) {
    base.chapterData = {
      chapterNumber: L.chapterLabel(String(index + 1).padStart(2, '0')),
      eraLabel: L.eraLabel,
      title,
      subtitle: narration.slice(0, 120),
    };
  }
  if (templateId === 'archival-photo' && !base.archivalPhotoData) {
    base.archivalPhotoData = {
      title,
      caption: narration.slice(0, 140),
      yearLabel: L.archivalYearLabel,
      imagePrompt: base.imagePrompt,
      imageQuery: base.imageQuery,
      imageUrl: base.imageUrl,
      assetId: base.assetId,
      assetPath: base.assetPath,
      kenBurnsDirection: resolvedDenseVisual ? 'none' : 'zoom-in',
      ...(resolvedImageFit ? { imageFit: resolvedImageFit } : {}),
      ...(resolvedDenseVisual ? { denseVisualContent: true } : {}),
      ...(resolvedCallouts ? { focusCallouts: resolvedCallouts } : {}),
      sepiaTone: !resolvedDenseVisual,
    };
  }
  if (templateId === 'document-zoom' && !base.documentZoomData) {
    const sentences = narration
      .split(/(?<=[.!?。！？])\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    const lines = sentences.length > 0 ? sentences.slice(0, 4) : [narration];
    base.documentZoomData = {
      documentTitle: title,
      archiveRef: `ARC-${100 + index}`,
      dateLabel: L.docDateLabel,
      excerptLines: lines,
      highlightText: lines[0] || title,
      annotation: L.docAnnotation,
      imagePrompt: base.imagePrompt,
      imageUrl: base.imageUrl,
      imageQuery: base.imageQuery,
      assetId: base.assetId,
      assetPath: base.assetPath,
      ...(resolvedImageFit ? { imageFit: resolvedImageFit } : {}),
      ...(resolvedDenseVisual ? { denseVisualContent: true } : {}),
      ...(resolvedCallouts ? { focusCallouts: resolvedCallouts } : {}),
    };
  }
  if (templateId === 'quote-card' && !base.quoteCardData) {
    base.quoteCardData = {
      quote: narration.slice(0, 180),
      author: L.quoteAuthor,
      roleOrContext: title,
    };
  }
  if (templateId === 'timeline-comparison' && !base.timelineComparisonData) {
    base.timelineComparisonData = {
      mode: 'timeline',
      heading: title,
      items: L.timelineMilestones,
    };
  }
  if (templateId === 'schematic-diagram' && !base.schematicDiagramData) {
    base.schematicDiagramData = {
      heading: title,
      legendLabel: L.schematicLegend,
      nodes: [
        { id: 'n1', label: L.schematicNodes[0], x: 20, y: 50, kind: 'secondary' },
        { id: 'n2', label: L.schematicNodes[1], x: 50, y: 45, kind: 'hub' },
        { id: 'n3', label: L.schematicNodes[2], x: 80, y: 50, kind: 'primary' },
      ],
      edges: [
        { from: 'n1', to: 'n2', label: L.schematicEdges[0], animated: true },
        { from: 'n2', to: 'n3', label: L.schematicEdges[1], animated: true },
      ],
    };
  }
  if (templateId === 'custom-composition' && !base.customCompositionData) {
    base.customCompositionData = {
      heading: title,
      subheading: base.visualBrief,
      accentColor: '#38BDF8',
      imagePrompt: base.imagePrompt,
      imageQuery: base.imageQuery,
      imageUrl: base.imageUrl,
      assetId: base.assetId,
      ...(resolvedImageFit ? { imageFit: resolvedImageFit } : {}),
      ...(resolvedDenseVisual ? { denseVisualContent: true } : {}),
      ...(resolvedCallouts ? { focusCallouts: resolvedCallouts } : {}),
    };
  }
  if (
    templateId === 'custom-composition' &&
    (!base.customPrimitives || base.customPrimitives.length === 0) &&
    !base.componentOverlay &&
    (!base.componentOverlays || base.componentOverlays.length === 0) &&
    !base.denseVisualContent
  ) {
    const hasBackdropMedia = Boolean(
      base.imageUrl ||
        base.videoUrl ||
        base.imageQuery ||
        base.imagePrompt ||
        base.assetId ||
        base.assetPath ||
        base.customCompositionData?.imageUrl ||
        base.customCompositionData?.imageQuery ||
        base.customCompositionData?.imagePrompt ||
        (base.focusCallouts && base.focusCallouts.length > 0),
    );
    const accent = base.customCompositionData?.accentColor || '#38BDF8';
    base.customPrimitives = hasBackdropMedia
      ? [
          {
            id: `auto-badge-${index + 1}`,
            shape: 'badge',
            coordSystem: 'percent',
            x: 5,
            y: 6,
            fill: accent,
            text: title.slice(0, 28),
            fontSize: 18,
            layerOrder: 1,
            animation: { entrance: 'slide-down', enterAt: 0.04 },
          },
        ]
      : [
          {
            id: `auto-card-${index + 1}`,
            shape: 'card',
            coordSystem: 'percent',
            x: 8,
            y: 22,
            w: 84,
            h: 48,
            fill: 'rgba(15, 23, 42, 0.92)',
            stroke: accent,
            text: base.customCompositionData?.heading || title,
            subText: (base.customCompositionData?.subheading || base.visualBrief || narration).slice(0, 140),
            fontSize: 28,
            align: 'left',
            maxLines: 2,
            layerOrder: 1,
            animation: { entrance: 'slide-up', enterAt: 0.04 },
          },
        ];
  }

  return base;
}

const DISALLOWED_CODE_PATTERN =
  /(<script[\s>]|React\.createElement\s*\(|dangerouslySetInnerHTML|new\s+Function\s*\(|\beval\s*\(|import\s+React\s+from\s+['"]react['"]|export\s+default\s+function)/i;

function scanForDisallowedCode(value: unknown, pathLabel: string, errors: string[]): void {
  if (typeof value === 'string') {
    if (DISALLOWED_CODE_PATTERN.test(value)) {
      errors.push(
        `${pathLabel}: Không được chèn mã React hoặc JavaScript tùy ý vào Storyboard JSON. Hãy dùng cấu trúc customPrimitives / componentOverlays.`,
      );
    }
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      scanForDisallowedCode(value[i], `${pathLabel}[${i}]`, errors);
    }
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === 'jsx' || k === 'reactCode' || k === 'sourceCode' || k === 'jsCode') {
        errors.push(`${pathLabel}.${k}: Trường mã nguồn React/JS không được phép.`);
        continue;
      }
      scanForDisallowedCode(v, `${pathLabel}.${k}`, errors);
    }
  }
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

  scanForDisallowedCode(raw, '$', errors);

  const obj = raw as Record<string, unknown>;
  if (typeof obj.title !== 'string' || obj.title.trim().length < 2) {
    errors.push('$.title: phải là chuỗi không rỗng (>= 2 ký tự).');
  }
  if (!Array.isArray(obj.scenes) || obj.scenes.length === 0) {
    errors.push('$.scenes: phải là mảng có ít nhất 1 cảnh.');
  }

  const language: DocumentaryLanguage = normalizeDocumentaryLanguage(obj.language);
  const aspectRatio: DocumentaryAspectRatio = normalizeDocumentaryAspectRatio(
    obj.aspectRatio,
    fallbackAspectRatio,
  );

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
        `${prefix}.templateId: "${String(s.templateId)}" không thuộc các mẫu hợp lệ (6 mẫu chuẩn hoặc "custom-composition").`,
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
    if (s.templateId === 'custom-composition') {
      const hasPrimitives = Array.isArray(s.customPrimitives) && s.customPrimitives.length > 0;
      const hasOverlays =
        Boolean(s.componentOverlay) ||
        (Array.isArray(s.componentOverlays) && s.componentOverlays.length > 0);
      const customObj =
        s.customCompositionData && typeof s.customCompositionData === 'object'
          ? (s.customCompositionData as Record<string, unknown>)
          : null;
      const hasCustomContext = Boolean(
        (customObj &&
          (typeof customObj.heading === 'string' ||
            typeof customObj.subheading === 'string' ||
            typeof customObj.imageUrl === 'string' ||
            typeof customObj.imageQuery === 'string' ||
            typeof customObj.imagePrompt === 'string' ||
            (Array.isArray(customObj.focusCallouts) && customObj.focusCallouts.length > 0))) ||
          (typeof s.imageUrl === 'string' && s.imageUrl.trim()) ||
          (typeof s.videoUrl === 'string' && s.videoUrl.trim()) ||
          (typeof s.imageQuery === 'string' && s.imageQuery.trim()) ||
          (typeof s.imagePrompt === 'string' && s.imagePrompt.trim()) ||
          (Array.isArray(s.focusCallouts) && s.focusCallouts.length > 0) ||
          (typeof s.visualBrief === 'string' && s.visualBrief.trim().length > 4),
      );
      if (!hasPrimitives && !hasOverlays && !hasCustomContext) {
        errors.push(
          `${prefix}: mẫu "custom-composition" cần ít nhất customPrimitives hoặc componentOverlays/componentOverlay.`,
        );
      }
    }

    normalizedScenes.push(
      ensureTemplatePayloadDefaults(s as Partial<DocumentaryScene>, idx, language),
    );
  });

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const normalizedAssets: DocumentaryAsset[] | undefined = Array.isArray(obj.assets)
    ? obj.assets
        .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object' && !Array.isArray(a)))
        .filter((a) => {
          const hasId = typeof a.id === 'string' && a.id.trim().length > 0;
          const hasLoc =
            (typeof a.url === 'string' && a.url.trim().length > 0) ||
            (typeof a.assetPath === 'string' && a.assetPath.trim().length > 0) ||
            (typeof a.asset_path === 'string' && a.asset_path.trim().length > 0);
          return hasId && hasLoc;
        })
        .map((a) => {
          const ap =
            typeof a.assetPath === 'string' && a.assetPath.trim()
              ? a.assetPath.trim()
              : typeof a.asset_path === 'string' && a.asset_path.trim()
                ? a.asset_path.trim()
                : undefined;
          const url = typeof a.url === 'string' && a.url.trim() ? a.url.trim() : ap || '';
          return {
            id: String(a.id).trim(),
            name: typeof a.name === 'string' && a.name.trim() ? a.name.trim() : String(a.id).trim(),
            url,
            ...(ap ? { assetPath: ap } : {}),
            ...(typeof a.sourceUrl === 'string' && a.sourceUrl.trim()
              ? { sourceUrl: a.sourceUrl.trim() }
              : {}),
            kind: a.kind === 'video' ? ('video' as const) : ('image' as const),
            mimeType: typeof a.mimeType === 'string' ? a.mimeType : undefined,
            source: (typeof a.source === 'string' ? a.source : 'upload') as DocumentaryAsset['source'],
            credit: typeof a.credit === 'string' ? a.credit : undefined,
            query:
              typeof a.query === 'string'
                ? a.query
                : typeof a.imageQuery === 'string'
                  ? a.imageQuery
                  : undefined,
            imagePrompt:
              typeof a.imagePrompt === 'string'
                ? a.imagePrompt
                : typeof a.image_prompt === 'string'
                  ? a.image_prompt
                  : undefined,
            createdAt: typeof a.createdAt === 'number' ? a.createdAt : Date.now(),
          };
        })
    : undefined;

  const findUsableAssetUrl = (assetId?: string, assetPath?: string): { matched?: DocumentaryAsset; usableUrl?: string } => {
    if (!normalizedAssets || normalizedAssets.length === 0) return {};
    const matched =
      (assetId && normalizedAssets.find((a) => a.id === assetId)) ||
      (assetPath &&
        normalizedAssets.find(
          (a) => a.assetPath === assetPath || a.url === assetPath,
        ));
    if (!matched) return {};
    const usableUrl =
      matched.url &&
      (matched.url.startsWith('/api/') ||
        matched.url.startsWith('http://') ||
        matched.url.startsWith('https://') ||
        matched.url.startsWith('data:'))
        ? matched.url
        : undefined;
    return { matched, usableUrl };
  };

  // Auto-resolve asset links from storyboard.assets by assetId or assetPath (including image primitives)
  const assetLinkedScenes =
    normalizedAssets && normalizedAssets.length > 0
      ? normalizedScenes.map((sc) => {
          const { matched, usableUrl } = findUsableAssetUrl(sc.assetId, sc.assetPath);
          const nextPrimitives = Array.isArray(sc.customPrimitives)
            ? sc.customPrimitives.map((p) => {
                if (p.shape !== 'image') return p;
                const primLookup = findUsableAssetUrl(p.assetId, p.assetPath);
                if (!primLookup.matched) return p;
                return {
                  ...p,
                  assetId: primLookup.matched.id,
                  ...(primLookup.matched.assetPath && !p.assetPath ? { assetPath: primLookup.matched.assetPath } : {}),
                  ...(primLookup.usableUrl && !p.imageUrl ? { imageUrl: primLookup.usableUrl } : {}),
                };
              })
            : sc.customPrimitives;

          if (!matched) {
            return nextPrimitives !== sc.customPrimitives
              ? { ...sc, customPrimitives: nextPrimitives }
              : sc;
          }
          const resolvedUrl = usableUrl || sc.imageUrl;
          return {
            ...sc,
            assetId: matched.id,
            ...(matched.assetPath && !sc.assetPath ? { assetPath: matched.assetPath } : {}),
            ...(matched.sourceUrl && !sc.sourceUrl ? { sourceUrl: matched.sourceUrl } : {}),
            ...(resolvedUrl && !sc.imageUrl ? { imageUrl: resolvedUrl } : {}),
            archivalPhotoData: sc.archivalPhotoData
              ? {
                  ...sc.archivalPhotoData,
                  assetId: matched.id,
                  ...(resolvedUrl && !sc.archivalPhotoData.imageUrl ? { imageUrl: resolvedUrl } : {}),
                }
              : undefined,
            documentZoomData: sc.documentZoomData
              ? {
                  ...sc.documentZoomData,
                  assetId: matched.id,
                  ...(resolvedUrl && !sc.documentZoomData.imageUrl ? { imageUrl: resolvedUrl } : {}),
                }
              : undefined,
            customCompositionData: sc.customCompositionData
              ? {
                  ...sc.customCompositionData,
                  assetId: matched.id,
                  ...(resolvedUrl && !sc.customCompositionData.imageUrl ? { imageUrl: resolvedUrl } : {}),
                }
              : undefined,
            ...(nextPrimitives ? { customPrimitives: nextPrimitives } : {}),
          };
        })
      : normalizedScenes;

  const timed = recalculateDocumentaryTiming(assetLinkedScenes, language);
  const rawWatermarkOutro =
    obj.watermarkOutro && typeof obj.watermarkOutro === 'object' && !Array.isArray(obj.watermarkOutro)
      ? (obj.watermarkOutro as WatermarkOutroConfig)
      : undefined;
  const rawCaptionTransform =
    obj.captionTransform && typeof obj.captionTransform === 'object' && !Array.isArray(obj.captionTransform)
      ? (obj.captionTransform as DocumentaryCaptionTransform)
      : undefined;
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
      ...(typeof obj.pptxFileName === 'string' && obj.pptxFileName.trim()
        ? { pptxFileName: obj.pptxFileName.trim() }
        : {}),
      ...(obj.sourceFormat === 'storyboard' || obj.sourceFormat === 'presentation-slides'
        ? { sourceFormat: obj.sourceFormat }
        : {}),
      ...(rawWatermarkOutro ? { watermarkOutro: rawWatermarkOutro } : {}),
      ...(rawCaptionTransform ? { captionTransform: rawCaptionTransform } : {}),
      ...(obj.visualFallbackRequired === true ? { visualFallbackRequired: true } : {}),
      ...(normalizedAssets && normalizedAssets.length > 0 ? { assets: normalizedAssets } : {}),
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
      imagePrompt:
        'Documentary archival photograph style of a 1977 Titan IIIE Centaur rocket launching at Cape Canaveral launchpad, warm sunlit exhaust plume billowing over coastal scrubland, authentic Kodak 35mm film grain, crisp telephoto framing, no text, no watermarks',
      imageQuery: 'Voyager 1 launch Titan IIIE Centaur NASA',
      estimatedDurationSec: 8.0,
      archivalPhotoData: {
        title: 'ボイジャー1号 打ち上げ記録',
        caption: '1977年9月5日、ケープカナベラル空軍基地から星間空間への旅が始まる',
        yearLabel: '1977年',
        sourceCredit: 'NASA / JPL Archival Record',
        imagePrompt:
          'Documentary archival photograph style of a 1977 Titan IIIE Centaur rocket launching at Cape Canaveral launchpad, warm sunlit exhaust plume billowing over coastal scrubland, authentic Kodak 35mm film grain, crisp telephoto framing, no text, no watermarks',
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
      imagePrompt:
        'Macro studio photograph of the gold-plated copper Voyager Golden Record cover resting on dark archival velvet, warm directional museum spotlight revealing engraved geometric scientific markings, shallow depth of field, no text overlays, no watermarks',
      imageQuery: 'Voyager Golden Record NASA',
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
        imagePrompt:
          'Macro studio photograph of the gold-plated copper Voyager Golden Record cover resting on dark archival velvet, warm directional museum spotlight revealing engraved geometric scientific markings, shallow depth of field, no text overlays, no watermarks',
        imageQuery: 'Voyager Golden Record NASA',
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

/**
 * Computes exact video seek timestamp and playback rate so an attached slide/scene video
 * stays 1:1 synchronized with the scene's audio duration (in both Remotion preview & FFmpeg export).
 */
export function computeSyncedVideoSeekSec(
  localSec: number,
  sceneDurationSec: number,
  opts: {
    clipDurationSec: number;
    clipStartSec?: number;
    clipEndSec?: number;
    syncMode?: DocumentaryVideoSyncMode;
  },
): {
  seekSec: number;
  effectiveClipStart: number;
  effectiveClipEnd: number;
  playbackRate: number;
} {
  const safeSceneDur = Math.max(0.25, Number.isFinite(sceneDurationSec) ? sceneDurationSec : 1);
  const safeClipDur = Math.max(0.1, Number.isFinite(opts.clipDurationSec) ? opts.clipDurationSec : safeSceneDur);
  const rawStart =
    typeof opts.clipStartSec === 'number' && Number.isFinite(opts.clipStartSec)
      ? Math.max(0, Math.min(safeClipDur - 0.05, opts.clipStartSec))
      : 0;
  const rawEnd =
    typeof opts.clipEndSec === 'number' && Number.isFinite(opts.clipEndSec)
      ? Math.max(rawStart + 0.05, Math.min(safeClipDur, opts.clipEndSec))
      : safeClipDur;
  const clipSpan = Math.max(0.05, rawEnd - rawStart);
  const t = Math.max(0, Math.min(safeSceneDur, Number.isFinite(localSec) ? localSec : 0));
  const mode: DocumentaryVideoSyncMode = opts.syncMode || 'fit-speed';

  if (mode === 'hold-last-frame') {
    const offset = Math.min(clipSpan - 0.001, t);
    return {
      seekSec: Number((rawStart + Math.max(0, offset)).toFixed(4)),
      effectiveClipStart: rawStart,
      effectiveClipEnd: rawEnd,
      playbackRate: 1,
    };
  }

  if (mode === 'loop') {
    const offset = clipSpan > 0 ? t % clipSpan : 0;
    return {
      seekSec: Number((rawStart + offset).toFixed(4)),
      effectiveClipStart: rawStart,
      effectiveClipEnd: rawEnd,
      playbackRate: 1,
    };
  }

  // 'fit-speed': smoothly time-stretch [rawStart..rawEnd] to match exact scene audio duration
  const rawRate = clipSpan / safeSceneDur;
  const seekSec = rawStart + Math.min(clipSpan - 0.001, t * rawRate);
  const playbackRate = rawRate;
  return {
    seekSec: Number(seekSec.toFixed(4)),
    effectiveClipStart: rawStart,
    effectiveClipEnd: rawEnd,
    playbackRate,
  };
}

export function getDocumentarySceneFrames(scene: DocumentaryScene, fps: number): number {
  const { startSec, endSec, durationSec } = scene;
  return Math.max(1, Math.abs(endSec - startSec - durationSec) < 0.0001
    ? Math.round(endSec * fps + 1e-8) - Math.round(startSec * fps + 1e-8)
    : Math.round(durationSec * fps));
}

export function isPowerPointClipFile(name: string): boolean {
  return /^slide[-_]?\d+(?:[-_][^.]+)?\.(?:mp4|webm|mov)$/i.test(name);
}

export function hasPowerPointVideo(scene: DocumentaryScene): boolean {
  return Boolean(scene.videoUrl && !scene.pptxUseEditableLayout && (
    scene.pptxVideo || scene.pptxSlideIndex !== undefined || scene.pptxSlideId
  ));
}

export function getPowerPointStill(scene: DocumentaryScene): string | undefined {
  return scene.pptxUseEditableLayout || hasPowerPointVideo(scene) ? undefined : scene.pptxStillUrl;
}

export function getDocumentaryVideoUrl(scene: DocumentaryScene): string | undefined {
  return scene.pptxUseEditableLayout ? undefined : scene.videoUrl;
}

export function assignFullVideoSegmentsToScenes(
  scenes: DocumentaryScene[],
  videoAssetUrl: string,
  totalVideoSec: number,
  sceneStartsSec: number[],
): DocumentaryScene[] {
  if (scenes.length === 0 || !Number.isFinite(totalVideoSec) || totalVideoSec <= 0) {
    throw new Error('Không đọc được thời lượng video PowerPoint.');
  }
  const bounds = [0, ...sceneStartsSec, totalVideoSec];
  if (bounds.length !== scenes.length + 1 || bounds.some((time, index) =>
    !Number.isFinite(time) || (index > 0 && time - bounds[index - 1] < 0.05)
  )) {
    throw new Error(`Nhập đúng ${scenes.length - 1} mốc chuyển slide theo thứ tự tăng, trước cuối video (mỗi cảnh ít nhất 0,05 giây).`);
  }
  return scenes.map((scene, index) => ({
    ...scene,
    videoUrl: videoAssetUrl,
    videoClipStartSec: bounds[index],
    videoClipEndSec: bounds[index + 1],
    videoSyncMode: 'fit-speed',
    pptxVideo: true,
    pptxUseEditableLayout: undefined,
  }));
}
