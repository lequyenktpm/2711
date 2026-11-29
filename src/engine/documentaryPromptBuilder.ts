import {
  DOCUMENTARY_STORYBOARD_JSON_SCHEMA,
  DocumentaryAspectRatio,
  DocumentaryLanguage,
  DocumentaryStoryboard,
  DocumentaryTemplateId,
  StoryboardValidationResult,
  validateDocumentaryStoryboard,
} from './documentarySchema';
import { getEffectiveVectorCatalog } from './vectorComponentDb';

export interface DocumentaryPromptOptions {
  topicOrSource: string;
  language: DocumentaryLanguage;
  aspectRatio: DocumentaryAspectRatio;
  targetDurationMinutes?: number;
}

export interface DocumentaryJsonParseResult {
  valid: boolean;
  errors: string[];
  storyboard?: DocumentaryStoryboard;
  normalizedJsonText?: string;
  extractedFromFences?: boolean;
}

const REQUIRED_PAYLOAD_KEY: Record<DocumentaryTemplateId, string> = {
  'chapter-card': 'chapterData',
  'archival-photo': 'archivalPhotoData',
  'document-zoom': 'documentZoomData',
  'quote-card': 'quoteCardData',
  'timeline-comparison': 'timelineComparisonData',
  'schematic-diagram': 'schematicDiagramData',
};

const LANGUAGE_PROMPT_INSTRUCTIONS: Record<DocumentaryLanguage, string> = {
  ja: 'Japanese (日本語 — 知的で聞き取りやすいドキュメンタリー調の自然なナレーション文体；専門用語や人名は正確に)',
  en: 'English (clear, authoritative, deeply engaging documentary narration prose)',
  vi: 'Vietnamese (Tiếng Việt tự nhiên, sâu sắc, chuẩn giọng phim tài liệu phân tích; thuật ngữ riêng có thể giữ nguyên gốc)',
  zh: 'Chinese (自然流畅、富有深度的纪录片解说中文，事实严谨)',
  ko: 'Korean (자연스럽고 깊이 있는 다큐멘터리 내레이션 한국어)',
  fr: 'French (français fluide, érudit et captivant, adapté à une narration documentaire)',
  es: 'Spanish (español claro, profundo y narrativo propio de un documental educativo)',
  de: 'German (klares, tiefgründiges und fesselndes Dokumentarfilm-Deutsch)',
};

export function computeDocumentaryPromptTargets(targetDurationMinutes = 1.0): {
  targetSec: number;
  targetScenes: number;
} {
  const mins = Math.max(0.5, Math.min(60, Number(targetDurationMinutes) || 1.0));
  const targetSec = Math.round(mins * 60);
  const avgSecPerScene = mins >= 15 ? 24 : mins >= 5 ? 16 : 10;
  const targetScenes = Math.max(5, Math.min(180, Math.round(targetSec / avgSecPerScene)));
  return { targetSec, targetScenes };
}

/**
 * Generates a strict, self-contained prompt that forces any external Web AI (ChatGPT, Gemini Web, Claude Web)
 * to emit strictly valid DocumentaryStoryboard JSON.
 */
export function buildDocumentaryStoryboardPrompt(options: DocumentaryPromptOptions): string {
  const mins = Math.max(0.5, Math.min(60, Number(options.targetDurationMinutes) || 1.0));
  const { targetSec, targetScenes } = computeDocumentaryPromptTargets(mins);
  const langInstruction =
    LANGUAGE_PROMPT_INSTRUCTIONS[options.language] || LANGUAGE_PROMPT_INSTRUCTIONS.ja;
  const sourceBlock = String(options.topicOrSource || '')
    .trim()
    .slice(0, 14000);
  const isAutonomousTopic = sourceBlock.length === 0;

  const durationDisplay =
    mins >= 60
      ? '~1 hour (~60 minutes / ~3600s)'
      : mins >= 2
        ? `~${mins} minutes (~${targetSec}s)`
        : `~${targetSec} seconds`;

  const sourceSection = isAutonomousTopic
    ? `<<<AUTONOMOUS_TOPIC_DIRECTIVE>>>
No specific topic or source text was provided by the user.
YOU MUST AUTONOMOUSLY CHOOSE AND RESEARCH ONE REAL, HIGH-VALUE EDUCATIONAL SUBJECT from verified human knowledge.
- Domain scope is BROAD — do NOT restrict yourself only to political history. Great choices include:
  1. Health, daily-life habits (healthy vs. unhealthy routines, sleep science, nutrition, posture, focus), practical psychology, and longevity science.
  2. An extraordinary biography of a real historical figure, scientist, mathematician, artist, inventor, explorer, or thinker.
  3. Space, astrophysics, cosmology, astronomy, planetary exploration, or fundamental physics.
  4. Breakthrough scientific discoveries, medicine, biology, oceanography, earth science, technology, or deep history/civilizations.
- STRICT FACTUAL INTEGRITY: Choose a subject with solid, well-documented real-world facts. Every date, name, number, physical law, physiological mechanism, and quote MUST be scientifically/historically accurate — NEVER fabricate events, numbers, or quotes.
- Pick a genuinely meaningful, insightful angle worth watching from start to finish.
<<<END_AUTONOMOUS_TOPIC_DIRECTIVE>>>`
    : `<<<SOURCE_MATERIAL>>>
${sourceBlock}
<<<END_SOURCE_MATERIAL>>>`;

  const exampleChapterLabel = options.language === 'ja' ? '第01章' : 'CHAPTER 01';

  const effectiveCatalog = getEffectiveVectorCatalog();
  const bootstrapAndCssCatalog = effectiveCatalog
    .filter(
      (c) =>
        c.variant.startsWith('bs-') ||
        c.variant.startsWith('css-') ||
        c.variant.startsWith('p168-') ||
        c.isCustom,
    )
    .map(
      (c) =>
        `     * "${c.variant}" (${c.label}${c.isCustom ? ' [Custom]' : ''}): ${c.description}`,
    )
    .join('\n');

  const schemaJson = JSON.stringify(DOCUMENTARY_STORYBOARD_JSON_SCHEMA, null, 2);

  return `ROLE: You are a senior documentary researcher, writer, and 2D motion-graphics director.
TASK: Create a strictly valid JSON storyboard file for an insightful documentary video (using chapter cards, archival photos, document highlights, real quotes, timelines/flowcharts/comparisons, 2D schematic diagrams, and Bootstrap / Modern CSS infographic cards — NEVER AI video clips).

${sourceSection}

PRODUCTION PARAMETERS:
- "language": "${options.language}" (${langInstruction})
- "aspectRatio": "${options.aspectRatio}"
- Reference pacing target: ${durationDisplay} (roughly ~${targetScenes} scenes as a loose guide, max 240 scenes).
- PRIORITY ON DEPTH & ACCURACY OVER EXACT RUNTIME:
  - Rich, accurate, thought-provoking substance is MORE IMPORTANT than hitting an exact timestamp.
  - The final duration MAY freely be shorter OR longer than ${durationDisplay} whenever needed to explain the ideas thoroughly, clearly, and authentically without filler or rushed summaries.
  - Use longer per-scene narrations (10–35 seconds when diving deep into mechanisms/stories) for long-form documentaries up to 1 hour.

STRICT JSON OUTPUT CONTRACT (MUST FOLLOW 100%):
1. Output ONLY ONE raw, valid RFC-8259 JSON object starting with "{" and ending with "}".
2. Do NOT output markdown code fences (\`\`\`json or \`\`\`), commentary, explanations, apologies, trailing commas, or "//" comments.
3. Top-level object MUST contain:
   - "version": "1.0"
   - "title": string (>= 2 chars, compelling documentary title in "${options.language}")
   - "subtitle": string (concise thesis statement in "${options.language}")
   - "topic": string
   - "language": "${options.language}"
   - "aspectRatio": "${options.aspectRatio}"
   - "scenes": array of scene objects (1..240)
4. Every item in "scenes" MUST have unique "id" (e.g. "scene-1-chapter"), "templateId", "title", "narration", "visualBrief", "estimatedDurationSec" (number 4..240), PLUS the EXACT matching payload object for its "templateId":
   - "chapter-card" -> requires "chapterData": { "chapterNumber", "eraLabel", "title", "subtitle", "accentColor" (hex like "#B45309") }
   - "archival-photo" -> requires "archivalPhotoData": { "title", "caption", "yearLabel", "sourceCredit", "imageQuery" (concise ENGLISH Wikimedia Commons search query for real archival/space/portrait photos, e.g. "Voyager Golden Record NASA JPL"), "kenBurnsDirection": "zoom-in" | "zoom-out" | "pan-left" | "pan-right", "sepiaTone": boolean }. Omit "imageUrl" unless you have a verified URL.
   - "document-zoom" -> requires "documentZoomData": { "documentTitle", "archiveRef", "dateLabel", "excerptLines": string[] (3-4 short lines), "highlightText": string (MUST be an exact substring from one element of excerptLines), "annotation" }
   - "quote-card" -> requires "quoteCardData": { "quote" (real verified quote, never fabricated), "author", "roleOrContext", "yearLabel" }
   - "timeline-comparison" -> requires "timelineComparisonData": { "mode": "timeline" | "flowchart" | "comparison", "heading", "subheading", "leftHeader", "rightHeader", "items": [ { "label", "detail", "subDetail" } ] } (minimum 2 items; recommend 3-4 concise items)
   - "schematic-diagram" -> requires "schematicDiagramData": { "heading", "legendLabel", "nodes": [ { "id", "label", "subLabel", "x": number(5..95), "y": number(10..90), "kind": "primary" | "secondary" | "hub" } ] (minimum 2 nodes; space coordinates cleanly to avoid overlap), "edges": [ { "from" (must match a node.id), "to" (must match a node.id), "label", "animated": true } ] }
5. OPTIONAL BOOTSTRAP 5 / MODERN CSS COMPONENT OVERLAY (REUSED ACROSS STUDIO TABS):
   - You MAY enrich scenes (especially key stats, warnings, comparisons, rules, progress milestones, scientific breakdowns, daily-habit takeways) with an optional "componentOverlay" object to render crisp Bootstrap 5 / Modern CSS motion-graphic cards over the scene:
     "componentOverlay": {
       "variant": string (pick from the catalog below),
       "title": string (short punchy card headline),
       "subtitle": string (optional concise explanation),
       "badge": string (optional pill tag, e.g. "KEY DATA", "SCIENCE FACT"),
       "items": string[] (optional 2-4 crisp bullet/stat/step items),
       "accentColor": "#2563EB" (optional hex),
       "progressPercent": number (0..100, optional for progress/stat cards),
       "placement": "bottom-right" | "top-right" | "center-low"
     }
   - Available Bootstrap / Modern CSS / Custom Studio Components ("variant"):
${bootstrapAndCssCatalog}
6. Distribution & Narration Rules:
   - Use ALL 6 templates thoughtfully across the scenes (start with "chapter-card") and attach "componentOverlay" selectively on 25–50% of scenes where a Bootstrap/CSS card adds visual clarity (never clutter every scene).
   - Every "narration" MUST be natural spoken prose ready for TTS narration in "${options.language}". NEVER include markdown, bullet symbols, brackets, sound-effect cues, or stage directions in "narration".
   - Ground every claim in verified facts; provide genuine educational insight rather than superficial trivia.

FORMAL JSON SCHEMA REFERENCE:
${schemaJson}

MINIMAL OUTPUT SHAPE EXAMPLE (Follow key names exactly):
{
  "version": "1.0",
  "title": "...",
  "subtitle": "...",
  "topic": "...",
  "language": "${options.language}",
  "aspectRatio": "${options.aspectRatio}",
  "scenes": [
    {
      "id": "scene-1-chapter",
      "templateId": "chapter-card",
      "title": "...",
      "narration": "...",
      "visualBrief": "...",
      "estimatedDurationSec": 8.0,
      "chapterData": {
        "chapterNumber": "${exampleChapterLabel}",
        "eraLabel": "...",
        "title": "...",
        "subtitle": "...",
        "accentColor": "#D97706"
      }
    }
  ]
}

BEGIN RAW JSON OUTPUT NOW:`;
}

/**
 * Builds a strict error-repair prompt when AI output fails JSON syntax or schema validation.
 */
export function buildDocumentaryRepairPrompt(
  invalidRawOutput: string,
  validationErrors: string[],
  aspectRatio: DocumentaryAspectRatio,
  language: DocumentaryLanguage,
): string {
  return `Your previous JSON output failed strict DocumentaryStoryboard schema validation.
Fix ALL errors listed below and return ONLY ONE raw valid JSON object (no markdown fences, no commentary).

VALIDATION ERRORS TO FIX:
${validationErrors.map((e, i) => `${i + 1}. ${e}`).join('\n')}

MANDATORY CONSTRAINTS:
- "version": "1.0", "language": "${language}", "aspectRatio": "${aspectRatio}"
- Each scene "id" must be unique.
- Each scene "templateId" must be one of: "chapter-card", "archival-photo", "document-zoom", "quote-card", "timeline-comparison", "schematic-diagram".
- Include the exact matching payload object for that templateId (e.g. chapterData, archivalPhotoData, documentZoomData, quoteCardData, timelineComparisonData, schematicDiagramData).
- In "schematic-diagram": nodes[].x in 5..95, nodes[].y in 10..90, and edges[].from/to must match node IDs.
- In "timeline-comparison": items must have >= 2 items.
- In "document-zoom": excerptLines >= 1 line and highlightText non-empty.

PREVIOUS INVALID OUTPUT TO REPAIR:
${invalidRawOutput.slice(0, 12000)}

RETURN ONLY THE REPAIRED RAW JSON OBJECT:`;
}

function stripTrailingCommasOutsideStrings(jsonText: string): string {
  let result = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < jsonText.length; i++) {
    const ch = jsonText[i];
    if (inString) {
      result += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      result += ch;
      continue;
    }
    if (ch === ',') {
      // Look ahead past whitespace for } or ]
      let j = i + 1;
      while (j < jsonText.length && /\s/.test(jsonText[j])) j++;
      if (j < jsonText.length && (jsonText[j] === '}' || jsonText[j] === ']')) {
        continue;
      }
    }
    result += ch;
  }
  return result;
}

function extractBalancedJsonObject(text: string): string | null {
  const start = text.indexOf('{');
  if (start < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }
  return null;
}

/**
 * Extracts raw JSON string from Web AI text (handles BOM, markdown fences, and stray preamble).
 */
export function extractDocumentaryJsonCandidate(rawText: string): {
  candidate: string;
  extractedFromFences: boolean;
} {
  let cleaned = String(rawText || '').replace(/^\uFEFF/, '').trim();
  let extractedFromFences = false;

  const fenceMatch = cleaned.match(/```(?:json|JSON)?\s*([\s\S]*?)\s*```/);
  if (fenceMatch && fenceMatch[1]) {
    cleaned = fenceMatch[1].trim();
    extractedFromFences = true;
  }

  if (!cleaned.startsWith('{')) {
    const balanced = extractBalancedJsonObject(cleaned);
    if (balanced) {
      cleaned = balanced;
      extractedFromFences = true;
    }
  } else {
    const balanced = extractBalancedJsonObject(cleaned);
    if (balanced && balanced.length < cleaned.length) {
      cleaned = balanced;
      extractedFromFences = true;
    }
  }

  return { candidate: cleaned, extractedFromFences };
}

function runStrictDocumentaryChecks(raw: unknown): string[] {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return errors;
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.scenes)) return errors;

  const seenIds = new Set<string>();
  obj.scenes.forEach((item, idx) => {
    const prefix = `$.scenes[${idx}]`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) return;
    const s = item as Record<string, unknown>;
    const sceneId = typeof s.id === 'string' ? s.id.trim() : '';
    if (sceneId) {
      if (seenIds.has(sceneId)) {
        errors.push(`${prefix}.id: trùng lặp id "${sceneId}".`);
      }
      seenIds.add(sceneId);
    }

    const tid = s.templateId as DocumentaryTemplateId | undefined;
    if (tid && REQUIRED_PAYLOAD_KEY[tid]) {
      const payloadKey = REQUIRED_PAYLOAD_KEY[tid];
      const payload = s[payloadKey];
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        errors.push(`${prefix}.${payloadKey}: thiếu object dữ liệu bắt buộc cho mẫu "${tid}".`);
        return;
      }
      const p = payload as Record<string, unknown>;

      if (tid === 'chapter-card') {
        if (typeof p.chapterNumber !== 'string' || !p.chapterNumber.trim()) {
          errors.push(`${prefix}.chapterData.chapterNumber: thiếu số chương.`);
        }
        if (typeof p.eraLabel !== 'string' || !p.eraLabel.trim()) {
          errors.push(`${prefix}.chapterData.eraLabel: thiếu nhãn thời kỳ.`);
        }
        if (typeof p.title !== 'string' || !p.title.trim()) {
          errors.push(`${prefix}.chapterData.title: thiếu tiêu đề chương.`);
        }
        if (typeof p.subtitle !== 'string' || !p.subtitle.trim()) {
          errors.push(`${prefix}.chapterData.subtitle: thiếu phụ đề chương.`);
        }
      } else if (tid === 'archival-photo') {
        if (typeof p.title !== 'string' || !p.title.trim()) {
          errors.push(`${prefix}.archivalPhotoData.title: thiếu tiêu đề ảnh.`);
        }
        if (typeof p.caption !== 'string' || !p.caption.trim()) {
          errors.push(`${prefix}.archivalPhotoData.caption: thiếu chú thích ảnh.`);
        }
      } else if (tid === 'document-zoom') {
        if (typeof p.documentTitle !== 'string' || !p.documentTitle.trim()) {
          errors.push(`${prefix}.documentZoomData.documentTitle: thiếu tên văn bản.`);
        }
        if (typeof p.highlightText !== 'string' || !p.highlightText.trim()) {
          errors.push(`${prefix}.documentZoomData.highlightText: thiếu đoạn chữ tô sáng.`);
        }
      } else if (tid === 'quote-card') {
        if (typeof p.quote !== 'string' || !p.quote.trim()) {
          errors.push(`${prefix}.quoteCardData.quote: thiếu nội dung trích dẫn.`);
        }
        if (typeof p.author !== 'string' || !p.author.trim()) {
          errors.push(`${prefix}.quoteCardData.author: thiếu tên tác giả.`);
        }
        if (typeof p.roleOrContext !== 'string' || !p.roleOrContext.trim()) {
          errors.push(`${prefix}.quoteCardData.roleOrContext: thiếu chức danh / bối cảnh.`);
        }
      } else if (tid === 'timeline-comparison') {
        if (
          p.mode !== 'timeline' &&
          p.mode !== 'flowchart' &&
          p.mode !== 'comparison'
        ) {
          errors.push(
            `${prefix}.timelineComparisonData.mode: phải là "timeline", "flowchart", hoặc "comparison".`,
          );
        }
        if (typeof p.heading !== 'string' || !p.heading.trim()) {
          errors.push(`${prefix}.timelineComparisonData.heading: thiếu tiêu đề biểu đồ.`);
        }
        if (Array.isArray(p.items)) {
          p.items.forEach((it, itemIdx) => {
            const row = it as Record<string, unknown> | null;
            if (!row || typeof row.label !== 'string' || !row.label.trim()) {
              errors.push(
                `${prefix}.timelineComparisonData.items[${itemIdx}].label: thiếu nhãn mục.`,
              );
            }
            if (!row || typeof row.detail !== 'string' || !row.detail.trim()) {
              errors.push(
                `${prefix}.timelineComparisonData.items[${itemIdx}].detail: thiếu mô tả chi tiết.`,
              );
            }
          });
        }
      } else if (tid === 'schematic-diagram') {
        if (typeof p.heading !== 'string' || !p.heading.trim()) {
          errors.push(`${prefix}.schematicDiagramData.heading: thiếu tiêu đề sơ đồ.`);
        }
        const nodeIds = new Set<string>();
        if (Array.isArray(p.nodes)) {
          p.nodes.forEach((n, nodeIdx) => {
            const node = n as Record<string, unknown> | null;
            if (!node || typeof node.id !== 'string' || !node.id.trim()) {
              errors.push(`${prefix}.schematicDiagramData.nodes[${nodeIdx}].id: thiếu id nút.`);
            } else {
              nodeIds.add(node.id.trim());
            }
            if (!node || typeof node.label !== 'string' || !node.label.trim()) {
              errors.push(`${prefix}.schematicDiagramData.nodes[${nodeIdx}].label: thiếu nhãn nút.`);
            }
            if (typeof node?.x !== 'number' || node.x < 5 || node.x > 95) {
              errors.push(
                `${prefix}.schematicDiagramData.nodes[${nodeIdx}].x: tọa độ x phải nằm trong 5..95.`,
              );
            }
            if (typeof node?.y !== 'number' || node.y < 10 || node.y > 90) {
              errors.push(
                `${prefix}.schematicDiagramData.nodes[${nodeIdx}].y: tọa độ y phải nằm trong 10..90.`,
              );
            }
          });
        }
        if (!Array.isArray(p.edges)) {
          errors.push(`${prefix}.schematicDiagramData.edges: phải là mảng các kết nối.`);
        } else {
          p.edges.forEach((e, edgeIdx) => {
            const edge = e as Record<string, unknown> | null;
            const fromId = typeof edge?.from === 'string' ? edge.from.trim() : '';
            const toId = typeof edge?.to === 'string' ? edge.to.trim() : '';
            if (!fromId || (nodeIds.size > 0 && !nodeIds.has(fromId))) {
              errors.push(
                `${prefix}.schematicDiagramData.edges[${edgeIdx}].from: "${fromId}" không khớp node.id nào.`,
              );
            }
            if (!toId || (nodeIds.size > 0 && !nodeIds.has(toId))) {
              errors.push(
                `${prefix}.schematicDiagramData.edges[${edgeIdx}].to: "${toId}" không khớp node.id nào.`,
              );
            }
          });
        }
      }
    }

    if (s.componentOverlay !== undefined) {
      if (!s.componentOverlay || typeof s.componentOverlay !== 'object' || Array.isArray(s.componentOverlay)) {
        errors.push(`${prefix}.componentOverlay: phải là một object hợp lệ.`);
      } else {
        const ov = s.componentOverlay as Record<string, unknown>;
        if (typeof ov.variant !== 'string' || !ov.variant.trim()) {
          errors.push(`${prefix}.componentOverlay.variant: thiếu mã component (vd: bs-card-header, css-bento-stats).`);
        }
        if (typeof ov.title !== 'string' || !ov.title.trim()) {
          errors.push(`${prefix}.componentOverlay.title: thiếu tiêu đề componentOverlay.`);
        }
      }
    }
  });

  return errors;
}

/**
 * Parses raw text (from Web AI paste, .json upload, or Gemini API response) and validates it strictly
 * against DocumentaryStoryboard JSON Schema + template payload rules.
 */
export function parseAndValidateDocumentaryJson(
  rawText: string,
  options?: {
    fallbackAspectRatio?: DocumentaryAspectRatio;
    strictPayloads?: boolean;
  },
): DocumentaryJsonParseResult {
  const fallbackAspectRatio = options?.fallbackAspectRatio ?? '16:9';
  const strictPayloads = options?.strictPayloads ?? true;

  if (!rawText || !rawText.trim()) {
    return {
      valid: false,
      errors: ['Nội dung JSON đang trống. Hãy dán JSON từ Web AI hoặc tải file .json vào.'],
    };
  }

  const { candidate, extractedFromFences } = extractDocumentaryJsonCandidate(rawText);
  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch (firstErr) {
    try {
      const noTrailingCommas = stripTrailingCommasOutsideStrings(candidate);
      parsed = JSON.parse(noTrailingCommas);
    } catch {
      return {
        valid: false,
        extractedFromFences,
        errors: [
          firstErr instanceof Error
            ? `JSON Syntax Error: ${firstErr.message}`
            : 'Cú pháp JSON không hợp lệ.',
        ],
      };
    }
  }

  const baseCheck: StoryboardValidationResult = validateDocumentaryStoryboard(
    parsed,
    fallbackAspectRatio,
  );
  const strictErrors = strictPayloads ? runStrictDocumentaryChecks(parsed) : [];
  const allErrors = [...baseCheck.errors, ...strictErrors];

  if (allErrors.length > 0 || !baseCheck.valid || !baseCheck.storyboard) {
    return {
      valid: false,
      extractedFromFences,
      errors: allErrors.length > 0 ? allErrors : ['Storyboard không đạt chuẩn JSON Schema.'],
    };
  }

  return {
    valid: true,
    extractedFromFences,
    errors: [],
    storyboard: baseCheck.storyboard,
    normalizedJsonText: JSON.stringify(baseCheck.storyboard, null, 2),
  };
}
