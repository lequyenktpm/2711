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

const REQUIRED_PAYLOAD_KEY: Partial<Record<DocumentaryTemplateId, string>> = {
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

const VISUAL_AUTHORING_RULES = `VISUAL AUTHORING CONTRACT
- Start from what the viewer needs to see to understand this specific scene. A relationship can use a schematic, a change over time can use a timeline, and a contrast can use side-by-side compositions. Use a document frame for a real excerpt, a quote card for a sourced quote, and a chapter card only for a real chapter break. Templates are optional. Avoid repeating a layout on consecutive scenes unless the story intentionally compares them.
- Search for relevant, downloadable photographs for scenes that need them. A missing image, failed search, failed download, unavailable generator or failed embedding MUST trigger a scene-specific drawing. Keep drawable fallback geometry whenever delivery relies on a remote URL or image search. A prompt, URL guess, empty image slot, heading, generic card or instruction such as “add infographic” never counts as a drawing.
- Put the actual visual in JSON: use a properly linked schematicDiagramData (at least two labeled nodes and a connecting edge), timelineComparisonData (at least two meaningful items), or customPrimitives containing visible non-text geometry. Encode positions, dimensions, strokes/fills, points and endpoints. For example, draw two differently sized bars for a measured comparison, connected labeled shapes for a process, or a subject-specific silhouette for a physical object. Use only sourced quantities and relationships.
- Bootstrap 5, Tailwind CSS 4, shadcn/ui and Modern CSS are design options through registered component variants. SVG ideas must be encoded as drawable schema data, using Custom Primitives for geometry and OOXML Animation / animation fields for motion. Do not put arbitrary HTML, CSS, SVG markup or executable code into storyboard JSON. Do not use the component catalog as a checklist.
- Subtitles are timed from narration and rendered by Studio. Reserve space near the lower edge, keep the backdrop fitted to the current subtitle text with small padding, allow wrapping, and avoid fixed-width subtitle bars or baked-in narration text.
- Read a supplied full article, script or source passage as source material. Preserve its key facts and narrative intent and size the adaptation to the requested duration.
`;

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
 * to emit strictly valid DocumentaryStoryboard JSON with full Bootstrap 5, Modern CSS, and customPrimitives creative freedom.
 */
export function buildDocumentaryStoryboardPrompt(options: DocumentaryPromptOptions): string {
  const mins = Math.max(0.5, Math.min(60, Number(options.targetDurationMinutes) || 1.0));
  const { targetSec, targetScenes } = computeDocumentaryPromptTargets(mins);
  const langInstruction =
    LANGUAGE_PROMPT_INSTRUCTIONS[options.language] || LANGUAGE_PROMPT_INSTRUCTIONS.ja;
  const sourceBlock = String(options.topicOrSource || '').trim();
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
YOU HAVE FULL CREATIVE FREEDOM TO CHOOSE ANY REAL, HIGH-VALUE SUBJECT across all human knowledge, culture, technology, daily life, arts, nature, or human stories.
- **OPEN ORIENTATION ONLY (NEVER STRICT OR RESTRICTED)**: Example areas like everyday habits, biographies, space, science, psychology, economics, art, architecture, cooking/craft, history, nature, or modern engineering are **merely suggestive orientation examples — NOT mandatory categories or hard constraints**. Pick whichever fascinating, genuinely worthwhile topic you want!
- STRICT FACTUAL INTEGRITY: Ensure the chosen subject rests on real, verifiable human knowledge (never fabricate dates, measurements, physical laws, or quotes).
- Pick a genuinely meaningful, intriguing angle worth watching from start to finish.
<<<END_AUTONOMOUS_TOPIC_DIRECTIVE>>>`
    : `<<<SOURCE_MATERIAL>>>
${sourceBlock}
<<<END_SOURCE_MATERIAL>>>`;

  const exampleChapterLabel = options.language === 'ja' ? '第01章' : 'CHAPTER 01';

  const effectiveCatalog = getEffectiveVectorCatalog();
  const fullComponentCatalog = effectiveCatalog
    .map(
      (c) =>
        `     * "${c.variant}" [${c.category}] (${c.label}${c.isCustom ? ' · Custom' : ''}): ${c.description}`,
    )
    .join('\n');

  const schemaJson = JSON.stringify(DOCUMENTARY_STORYBOARD_JSON_SCHEMA, null, 2);

  return `ROLE: You are a senior visual storyteller, subject-matter researcher, art director, and 2D motion-graphics designer.
TASK: Follow the Story-First production workflow and deliver a strictly validated, ready-to-render JSON deliverable:
  1. [Research & Story-First Structure] → Uncover verifiable facts, core insights, narrative tension, and logical flow BEFORE choosing templates or scene count.
  2. [Visual Direction & Search-First Image Strategy (CRITICAL)] →
     - RULE A — CLEAN / SIMPLE VISUALS (NO EMBEDDED TEXT OR DENSE DIAGRAM INSIDE IMAGE): **ALWAYS prioritize finding real images on the internet FIRST** (Wikimedia Commons, Wikipedia, NASA, Library of Congress, Openverse, Pexels, museum/public archives). Use **Web Search / Image Search** to verify real images OR leave clean English keywords in "imageQuery" so the Studio automatically searches and downloads real internet photos. Do **NOT** prioritize AI ImageGen for ordinary photos or clean real-world subjects!
     - RULE B — WHEN TO USE ImageGen ("imagePrompt" / "assets/"): **ONLY** generate bespoke AI images when:
       (1) No matching real image can be found on the internet (or search returns nothing relevant), OR
       (2) You specifically want an **image with rich multi-element explanatory content inside it** (e.g., an annotated cutaway, comparative visual breakdown, multi-part mechanism, or conceptual scene that photography cannot capture — set "denseVisualContent": true and keep "imageFit": "contain").
     - RULE C — TOKEN / QUOTA FALLBACK & PARTIAL BUNDLES: IF ImageGen is unavailable or you **run out of ImageGen tokens / hit daily quota mid-project**, NEVER invent fake URLs or abort! Put verified search results in "imageUrl" OR omit "imageUrl"/"assetId"/"assetPath" and include clean English keywords in "imageQuery" alongside the scene-specific drawable fallback. Partial "assets/" bundles (e.g. 2 custom generated diagrams + 8 internet-searched scenes) are 100% supported!
  3. [Finalize Strict Storyboard JSON] → Ensure every scene strictly passes schema validation (especially payload matching "templateId", unique scene "id", "custom-composition" MUST include non-empty "customPrimitives" and/or "componentOverlays"). Set "visualFallbackRequired": true at the root and attach verified media metadata where applicable.
  4. [Deliver as File] →
     - IF generating images + files: Export and provide a downloadable **".zip" file** containing "storyboard.json" at root and images inside "assets/".
     - IF outputting JSON ONLY (without generated images): **YOU MUST WRITE AND DELIVER A DOWNLOADABLE ".json" FILE (e.g. "storyboard.json")** whenever your environment supports creating/saving files! Do NOT dump raw JSON text inside chat if you can export a ".json" file. Only output raw RFC-8259 JSON in chat as a last resort when your environment cannot create or attach files.

Never output AI video clips.

${sourceSection}

${VISUAL_AUTHORING_RULES}
PRODUCTION PARAMETERS:
- "language": "${options.language}" (${langInstruction})
- "aspectRatio": "${options.aspectRatio}" (Engine supports responsive framing across "16:9", "9:16", "1:1", and "4:5")
- Loose duration horizon: ${durationDisplay} (~${targetScenes} scenes ONLY as a rough mathematical ballpark — NOT a fixed scene target, max 240 scenes).
- STORY DICTATES LENGTH & STRUCTURE (CRITICAL):
  - Richness, curiosity, narrative flow, and factual depth outweigh hitting an exact duration or template quota.
  - Let the story dictate the exact number of scenes (whether 4 punchy scenes, 11 varied beats, or 45 deep-dive scenes), individual scene durations (3s quick contrast cuts up to 35s deep explorations), and pacing shifts.

STRICT LANGUAGE PURITY (ZERO FOREIGN-LANGUAGE LEAKAGE — CRITICAL):
- EVERY viewer-visible field in the JSON ("title", "subtitle", "topic", every scene's "title", "narration", "chapterData.*", "archivalPhotoData.title/caption/yearLabel/sourceCredit", "documentZoomData.documentTitle/archiveRef/dateLabel/excerptLines/highlightText/annotation", "quoteCardData.*", "timelineComparisonData.*", "schematicDiagramData.*", "componentOverlays[].title/subtitle/badge/items", "customCompositionData.heading/subheading", "customPrimitives[].text/subText", "focusCallouts[].label") MUST be written 100% in "${options.language}" (${langInstruction}).
- NEVER leak Vietnamese, random English placeholder headings (such as "BEFORE/AFTER" or "Phase 1" unless language="en"), or any unrelated language into visible text, badges, captions, table headers, or titles when "language" is "${options.language}".
- ONLY background production fields ("imagePrompt", "imageQuery", "visualDescription") should be written in concise English.

CORE CREATIVE & VISUAL PRINCIPLES (MANDATORY — FOLLOW EVERY ONE):
1. STORY-FIRST:
   - Outline the narrative arc, core insight/thesis, and emotional progression FIRST. Only AFTER each beat's dramatic purpose is clear should you choose its "templateId" ("chapter-card", "archival-photo", "document-zoom", "quote-card", "timeline-comparison", "schematic-diagram", or "custom-composition").
2. ANTI-FORMULA RULE (NEVER DEFAULT TO 6–7 SCENES IN A FIXED SEQUENCE):
   - NEVER default every project to 6–7 scenes or a predictable template sequence (such as always opening with "chapter-card" → "archival-photo" → "document-zoom" → ...).
   - Design the opening hook specifically for THIS subject: open with an intriguing question, a surprising everyday detail, a bold comparison, a clear schematic, or a vivid scene. Scene count, pacing, and visual treatment MUST be decided by the story.
3. VISUAL DIVERSITY:
   - NEVER reuse one visual layout, framing scale, or color mood across the entire video. Alternate intentionally between clean visual cards, wide context shots, bright editorial infographics, crisp 2D schematics, minimalist typography beats, and breathing space. Vary "accentColor", "sepiaTone" (keep false unless vintage history!), "kenBurnsDirection", and "layoutMode".
4. SURPRISE & CURIOSITY:
   - Every single scene MUST earn its place by introducing a question/hook, revealing an unexpected clue/contrast, clarifying a mechanism, or delivering an insight. Cut filler summary scenes and repetitive transitions.
5. CREATIVE VISUAL DIRECTION (TOPIC-ADAPTIVE — NO FORCED CINEMATIC OR VINTAGE STYLE):
   - Do **NOT** force cinematic film grain, dark chiaroscuro, or antique/archival aesthetics onto modern, scientific, health, psychological, technological, or everyday topics!
   - Choose the tone, lighting, color palette, and graphic style **creatively so it naturally fits the topic** (e.g., clean daylight laboratory visuals for science, crisp modern editorial typography for daily habits/psychology, sleek geometric vector schematics for engineering/software, vibrant warm tones for nature/culture — and vintage archival aesthetics ONLY when the subject is actually historical).
   - Express your chosen visual intent cleanly in "visualDescription" (subject focus, composition, color tone fitting the topic, motion choreography via "kenBurnsDirection" / element "animation").
6. CONTENT-DRIVEN GRAPHICS (7 VISUAL & MOTION TOOLKITS):
   - You can creatively combine **Bootstrap 5** ("bs-*"), **Tailwind CSS 4** ("tw-utility-card", "tw-metric-grid", "tw-gradient-pill"), **shadcn/ui** ("sh-card-badge", "sh-tabs-compare", "sh-callout-alert"), **Modern CSS** ("css-*"), **SVG** ("schematic-diagram", crisp vectors & focusCallouts), **Custom Primitives** ("customPrimitives[]"), and **OOXML Animation** (choreographed entrance/emphasis/path/exit keyframes) when visual structure genuinely clarifies a mechanism, comparison, causal chain, or key metric. Never force UI widgets onto scenes just to look busy.
7. LESS UI, MORE DOCUMENTARY STORYTELLING:
   - Do NOT clutter every frame with info cards, badges, or dashboard boxes. Clean photography, crisp minimalist quotes, focused diagrams, or bold key stats with ZERO "componentOverlays" are often far stronger. Keep overlays (optional "componentOverlays" up to 4 max, with collision-free "placement" and "layerOrder") strictly purposeful and sparse.
8. FACTUAL STORYTELLING:
   - Every significant claim, measurement, date, quote, or scientific discovery MUST rest on real, verifiable human knowledge and cite credible provenance in "sourceCredit", "archiveRef", or "roleOrContext" when citing a source. Never fabricate citations or quotes.

DENSE-TEXT, DIAGRAM & MULTI-DETAIL IMAGE RULE (CRITICAL):
- Whenever an image you sourced or generated contains **dense printed text, labels, charts, infographics, annotated plates, documents, maps, or multiple explanatory details**:
  1. **NO ZOOM & NO CROPPING**: Set "denseVisualContent": true, "kenBurnsDirection": "none", and "imageFit": "contain" (both on the scene and inside "archivalPhotoData" / "documentZoomData" / "customCompositionData") so edge text and small illustrations are NEVER clipped or zoomed out of frame.
  2. **ZERO COVERING OVERLAYS**: Do NOT place large title bars, dark gradients, text blocks, or "componentOverlays" on top of that image ("componentOverlays" MUST be omitted on dense-image scenes).
  3. **POINT, CIRCLE & NARRATE**: Explain what is inside the image in "narration", and optionally use lightweight "focusCallouts": [{ "shape": "circle"|"rect"|"arrow", "x": 0..100, "y": 0..100, "r"?: 4..20, "w"?: 10..40, "h"?: 8..30, "fromX"?: 0..100, "fromY"?: 0..100, "label"?: "short pointer label in ${options.language}", "color"?: "#F59E0B", "enterAt"?: 0.1..0.8, "exitAt"?: 0.4..0.98 }] to circle or point to specific regions while speaking!
  4. **EXPLANATORY UI AFTER THE IMAGE**: If you want to show key takeaways, Bootstrap 5 / Tailwind CSS 4 / shadcn/ui / Modern CSS cards, comparisons, or summary points about that dense image, place them in a **separate follow-up scene AFTER** the dense-image scene — NEVER stacked over the dense image itself.

STRUCTURAL & ENGINE CONSTRAINTS (STRICT — VALIDATOR WILL REJECT VIOLATIONS):
- Every scene MUST have a unique non-empty "id", valid "templateId", non-empty "title", and non-empty "narration" (>= 3 chars).
- Template payload requirements (MUST MATCH "templateId"):
  - "chapter-card" -> MUST have "chapterData" with "chapterNumber", "eraLabel", "title", and "subtitle".
  - "quote-card" -> MUST have "quoteCardData" with "quote", "author", and "roleOrContext".
  - "archival-photo" -> MUST have "archivalPhotoData" with "title" and "caption".
  - Every "componentOverlay" or entry in "componentOverlays" MUST have a catalog "variant" and nonempty "title". Omit unused entries.
  - "timeline-comparison" -> MUST have "timelineComparisonData.items" with >= 2 items.
  - "schematic-diagram" -> MUST have "schematicDiagramData.nodes" with >= 2 nodes (all "x" inside [5..95], "y" inside [10..90]), and every "edge.from" / "edge.to" MUST match a valid "node.id".
  - "document-zoom" -> MUST have "documentZoomData.excerptLines" with >= 1 line.
  - **"custom-composition" (CRITICAL ERROR PREVENTION)**: IF you choose "templateId": "custom-composition", you **MUST** include at least ONE non-empty "customPrimitives": [ ... ] array AND/OR non-empty "componentOverlays": [ ... ] (or "componentOverlay"). NEVER emit "custom-composition" with empty/missing "customPrimitives" and no overlays! If a scene mainly displays a photo + caption/callouts, use "archival-photo" instead.
- If using "customPrimitives": [ ... ] ("rect", "pill", "circle", "ellipse", "line", "arrow", "polygon", "text", "badge", "progress", "card" with "coordSystem": "percent" 0..100), every text element MUST define explicit typography ("fontSize", "fontWeight", "align"), coordinates ("x", "y"), and box bounds ("w", "h", "maxLines") so nothing collides or clips across "16:9", "9:16", "1:1", and "4:5" (leave bottom caption room on "9:16"/"4:5").
- Describe intentional motion (compatible with **OOXML Animation** & Remotion keyframes) with "animation": { "entrance": "fade"|"slide-up"|"slide-down"|"slide-left"|"slide-right"|"scale-pop"|"draw"|"none", "exit": "fade"|"slide-down"|"slide-up"|"scale-out"|"none", "enterAt": 0..0.9, "exitAt": 0.1..1, "moveX": number, "moveY": number, "highlightAt": 0..1 } and "layerOrder": number.
- Never generate arbitrary React or JavaScript source code (no JSX, "<script>", "React.createElement", "eval", etc.) inside the storyboard JSON.

IMAGE SOURCING & CONDITIONAL IMAGEGEN LINKING (Search Internet First → ImageGen Only When Search Fails or Rich Multi-Detail Diagram Is Wanted → Remotion render):
- For every scene using photography, real-world visuals, artifacts, or explanatory illustrations ("archival-photo", "document-zoom", "custom-composition", etc.):
  1. "visualDescription": Clear English art-direction brief matching the topic's natural tone (subject, framing, lighting, color palette fitting the subject, motion) so either image search or ImageGen knows the exact target.
  2. "imageQuery" (**PRIMARY & REQUIRED** for photographic / real-world scenes): Clean, concise, factual ENGLISH search query ready for Google Images, Wikimedia Commons, Wikipedia, NASA, Openverse, and Library of Congress (e.g., "circadian rhythm sunlight human eye morning", "Voyager 1 Golden Record cover NASA"). Avoid broken boolean syntax or fake filenames.
  3. "imagePrompt" (**CONDITIONAL — ONLY WHEN NEEDED**):
     - If the visual is a **simple, text-free real-world photo/subject** searchable online: **DO NOT prioritize ImageGen** — rely on "imageQuery" / verified Web Search "imageUrl" (only write a fallback "imagePrompt" in case search returns 0 results).
     - ONLY generate an image via ImageGen when internet search cannot find a matching image OR when you deliberately want a **complex explanatory visual with rich internal details, cutaways, or multi-part concepts** (write a detailed English "imagePrompt" matching "${options.aspectRatio}" framing and the topic's tone, and omit "no text" only when labeled diagrams use "denseVisualContent": true).
  4. "assetId", "assetPath" & "imageUrl":
     - Case A (Verified real public image URL found from Web Search): set "imageUrl": "https://..." ONLY if that exact URL came from live search (NEVER invent URLs).
     - Case B (Generated or saved local file in "assets/" e.g. "assets/diagram-01.png"): set "assetId": "asset-diagram-01", "assetPath": "assets/diagram-01.png", and register it in top-level "assets": [{ "id": "asset-diagram-01", "name": "diagram-01.png", "assetPath": "assets/diagram-01.png", "kind": "image", "source": "imagegen", "query": "...", "imagePrompt": "..." }].
     - Case C (Relying on Studio auto-search or manual user upload, or out of ImageGen tokens): OMIT "imageUrl", "assetId", and "assetPath" on that scene and keep a crisp English "imageQuery" for Studio or manual image upload. Add drawable fallback geometry in "customPrimitives".

AVAILABLE COMPONENT LIBRARY (Use ONLY when content-driven graphics genuinely clarify the story — NEVER spam cards):
${fullComponentCatalog}

STRICT JSON OUTPUT CONTRACT (save as "storyboard.json" file — inside ".zip" with "assets/", OR standalone downloadable ".json" file):
1. File / output content MUST be ONE raw, valid RFC-8259 JSON object starting with "{" and ending with "}".
2. Do NOT include markdown code fences (\`\`\`json or \`\`\`), commentary, trailing commas, or "//" comments inside the JSON file.
3. Top-level object MUST contain:
   - "version": "1.0"
   - "visualFallbackRequired": true
   - "title": string (>= 2 chars, strictly in "${options.language}")
   - "subtitle": string (concise thesis statement strictly in "${options.language}")
   - "topic": string (strictly in "${options.language}")
   - "language": "${options.language}"
   - "aspectRatio": "${options.aspectRatio}"
   - optional "assets": array of asset records [{ "id", "name", "assetPath"?, "url"?, "kind": "image"|"video", "source": "wikimedia"|"nasa"|"openverse"|"loc"|"imagegen"|"upload", "credit"?, "query"?, "imagePrompt"? }]
   - "scenes": array of scene objects (1..240, exact count decided organically by the story)
4. Every item in "scenes" MUST have unique "id", "templateId" ("chapter-card" | "archival-photo" | "document-zoom" | "quote-card" | "timeline-comparison" | "schematic-diagram" | "custom-composition"), "title", "narration" (clean spoken prose in "${options.language}" with NO markdown/brackets/stage cues), "visualBrief", optional "visualDescription", "estimatedDurationSec" (number 3..240), optional "imageQuery", optional "imagePrompt", optional "assetId", optional "assetPath", optional "denseVisualContent", optional "imageFit" ("cover"|"contain"), optional "focusCallouts", optional "layoutMode" ("auto"|"full"|"split-left"|"split-right"|"top-bottom"|"overlay-safe"|"grid"), PLUS the payload matching "templateId":
   - "chapter-card" -> "chapterData": { "chapterNumber", "eraLabel", "title", "subtitle", "accentColor" }
   - "archival-photo" -> "archivalPhotoData": { "title", "caption", "yearLabel", "sourceCredit", "imageQuery", "imagePrompt"?, "assetId"?, "assetPath"?, "kenBurnsDirection": "none"|"zoom-in"|"zoom-out"|"pan-left"|"pan-right", "imageFit"?: "cover"|"contain", "denseVisualContent"?: boolean, "focusCallouts"?: [...], "sepiaTone": false|true }
   - "document-zoom" -> "documentZoomData": { "documentTitle", "archiveRef", "dateLabel", "excerptLines": string[], "highlightText": string, "annotation", "imageQuery"?, "imagePrompt"?, "assetId"?, "assetPath"?, "denseVisualContent"?: boolean, "imageFit"?: "cover"|"contain", "focusCallouts"?: [...] }
   - "quote-card" -> "quoteCardData": { "quote", "author", "roleOrContext", "yearLabel" }
   - "timeline-comparison" -> "timelineComparisonData": { "mode": "timeline"|"flowchart"|"comparison", "heading", "subheading", "leftHeader", "rightHeader", "items": [ { "label", "detail", "subDetail" } ] } (>= 2 items)
   - "schematic-diagram" -> "schematicDiagramData": { "heading", "legendLabel", "nodes": [ { "id", "label", "subLabel", "x": 5..95, "y": 10..90, "kind": "primary"|"secondary"|"hub" } ], "edges": [ { "from", "to", "label", "animated": true } ] }
   - "custom-composition" -> optional "customCompositionData": { "heading", "subheading", "backgroundColor", "accentColor", "imageQuery"?, "imagePrompt"?, "assetId"?, "assetPath"?, "denseVisualContent"?: boolean, "imageFit"?: "cover"|"contain", "focusCallouts"?: [...] } PLUS **REQUIRED non-empty** "customPrimitives": [ ... ] and/or "componentOverlays": [ ... ].
5. Optional Overlays & Custom Primitives (ONLY when content-driven, and NEVER covering dense-text images):
   - "componentOverlays": [ { "variant", "title", "subtitle", "badge", "items", "accentColor", "progressPercent", "placement": "auto"|"bottom-right"|"top-right"|"bottom-left"|"top-left"|"center-low"|"left"|"right"|"top"|"bottom", "x"?: 0..95, "y"?: 0..95, "w"?: 10..90, "h"?: 10..90, "layerOrder", "animation": { ... } } ] (or legacy single "componentOverlay")
   - "customPrimitives": [ { "id", "shape", "coordSystem": "percent", "x": 0..100, "y": 0..100, "w", "h", "fill", "stroke", "text", "subText", "fontSize", "fontWeight", "align", "maxLines", "progressPercent", "layerOrder", "animation": { ... } } ].

FORMAL JSON SCHEMA REFERENCE:
${schemaJson}

STRUCTURAL SYNTAX ILLUSTRATION ONLY (DO NOT COPY THIS SCENE COUNT OR OPENING ORDER — let your story decide how to open and how many scenes it needs):
{
  "version": "1.0",
  "visualFallbackRequired": true,
  "title": "...",
  "subtitle": "...",
  "topic": "...",
  "language": "${options.language}",
  "aspectRatio": "${options.aspectRatio}",
  "scenes": [
    {
      "id": "beat-01-hook",
      "templateId": "custom-composition",
      "title": "...",
      "narration": "...",
      "visualBrief": "...",
      "visualDescription": "Crisp modern visual composition matched to the subject tone, animated comparison card + metric badge",
      "imageQuery": "Concise factual English search keywords matching the subject",
      "estimatedDurationSec": 8.0,
      "customCompositionData": {
        "heading": "...",
        "subheading": "...",
        "backgroundColor": "#0F172A",
        "accentColor": "#38BDF8"
      },
      "customPrimitives": [
        {
          "id": "card-1",
          "shape": "card",
          "coordSystem": "percent",
          "x": 8,
          "y": 18,
          "w": 46,
          "h": 42,
          "fill": "#1E293B",
          "stroke": "#38BDF8",
          "text": "...",
          "subText": "...",
          "fontSize": 24,
          "align": "left",
          "maxLines": 2,
          "layerOrder": 1,
          "animation": { "entrance": "slide-up", "enterAt": 0.05 }
        }
      ],
      "componentOverlays": [
        {
          "variant": "css-bento-stats",
          "title": "...",
          "badge": "KEY METRIC",
          "items": ["...", "..."],
          "placement": "right",
          "layerOrder": 2
        }
      ]
    },
    {
      "id": "beat-02-real-photo",
      "templateId": "archival-photo",
      "title": "...",
      "narration": "...",
      "visualBrief": "...",
      "visualDescription": "Clean natural photograph highlighting the real-world subject in balanced light matching ${options.aspectRatio} framing",
      "imageQuery": "Concise factual English internet search keywords",
      "estimatedDurationSec": 9.0,
      "customPrimitives": [
        { "id": "fallback-outline", "shape": "ellipse", "coordSystem": "percent", "x": 50, "y": 48, "rx": 21, "ry": 17, "fill": "#2563EB" },
        { "id": "fallback-detail", "shape": "line", "coordSystem": "percent", "x": 47, "y": 47, "x2": 65, "y2": 31, "stroke": "#F8FAFC" }
      ],
      "archivalPhotoData": {
        "title": "...",
        "caption": "...",
        "yearLabel": "...",
        "sourceCredit": "Verified source / institution",
        "imageQuery": "Concise factual English internet search keywords",
        "kenBurnsDirection": "zoom-in",
        "sepiaTone": false
      }
    },
    {
      "id": "beat-03-pivot",
      "templateId": "chapter-card",
      "title": "...",
      "narration": "...",
      "visualBrief": "...",
      "estimatedDurationSec": 6.5,
      "chapterData": {
        "chapterNumber": "${exampleChapterLabel}",
        "eraLabel": "...",
        "title": "...",
        "subtitle": "...",
        "accentColor": "#0EA5E9"
      }
    }
  ]
}

GENERATE & DELIVER AS A FILE NOW (".zip" containing "storyboard.json" + "assets/" ONLY if you had to generate custom explanatory images, OR a downloadable "storyboard.json" file; fall back to raw JSON text only if file export is unsupported):`;
}

/**
 * Generates a comprehensive Web AI prompt requesting a synchronized, Studio-importable .zip bundle:
 * - Real editable & OOXML-animated PowerPoint ("presentation.pptx")
 * - 1:1 linked Documentary Studio compatible JSON ("storyboard.json" / "presentation.json")
 * - Verified internet-sourced images ("assets/*") embedded in PPTX and linked in JSON
 * Web AI does NOT render MP4/audio; the user imports the .zip into Documentary Studio so the App renders
 * interactive editable slide previews, TTS audio, synced subtitles, and final MP4 video.
 */
export function buildPowerPointJsonVideoPrompt(options: DocumentaryPromptOptions): string {
  const mins = Math.max(0.5, Math.min(60, Number(options.targetDurationMinutes) || 1.0));
  const { targetSec, targetScenes } = computeDocumentaryPromptTargets(mins);
  const langInstruction =
    LANGUAGE_PROMPT_INSTRUCTIONS[options.language] || LANGUAGE_PROMPT_INSTRUCTIONS.vi;
  const sourceBlock = String(options.topicOrSource || '').trim();
  const isAutonomousTopic = sourceBlock.length === 0;

  const durationDisplay =
    mins >= 60
      ? '~60 minutes (~3600s)'
      : mins >= 2
        ? `~${mins} minutes (~${targetSec}s)`
        : `~${targetSec} seconds`;

  const slideDimensionsByRatio: Record<DocumentaryAspectRatio, string> = {
    '16:9': '13.333 in × 7.5 in (16:9 Widescreen)',
    '9:16': '7.5 in × 13.333 in (9:16 Vertical)',
    '1:1': '10 in × 10 in (1:1 Square)',
    '4:5': '8 in × 10 in (4:5 Portrait)',
  };
  const slideSizeSpec = slideDimensionsByRatio[options.aspectRatio] || slideDimensionsByRatio['16:9'];

  const effectiveCatalog = getEffectiveVectorCatalog();
  const showcaseVariants = [
    ...effectiveCatalog.filter((c) => c.variant.startsWith('tw-') || c.variant.startsWith('sh-')),
    ...effectiveCatalog.filter((c) => c.variant.startsWith('bs-') || c.variant.startsWith('css-')).slice(0, 12),
    ...effectiveCatalog.filter(
      (c) =>
        !c.variant.startsWith('tw-') &&
        !c.variant.startsWith('sh-') &&
        !c.variant.startsWith('bs-') &&
        !c.variant.startsWith('css-'),
    ).slice(0, 8),
  ];
  const compactCatalog = showcaseVariants
    .map((c) => `"${c.variant}" (${c.label})`)
    .join(', ');

  const sourceSection = isAutonomousTopic
    ? `<<<AUTONOMOUS_TOPIC_DIRECTIVE>>>
No specific topic or source text was provided by the user.
YOU HAVE FULL CREATIVE FREEDOM TO CHOOSE ANY ENGAGING, FACTUALLY GROUNDED SUBJECT across any field you find compelling (everyday life, culture, design, nature, science, technology, psychology, history, arts, economics, or practical explainers are merely suggestive orientation examples — NOT strict limits!). Ensure the subject has rich visual opportunities, diagrams, comparisons, or concrete details suitable for an animated slide deck + narrated video.
<<<END_AUTONOMOUS_TOPIC_DIRECTIVE>>>`
    : `<<<SOURCE_MATERIAL_OR_TOPIC>>>
${sourceBlock}
<<<END_SOURCE_MATERIAL_OR_TOPIC>>>`;

  return `ROLE: You are a senior Presentation Architect, Motion-Graphics Designer, Subject Researcher, and OOXML/Python Engineer.
OBJECTIVE: Build and package ONE complete, downloadable **".zip" archive** (e.g., "pptx-storyboard-bundle.zip") containing:
  1. **"presentation.pptx"** — A real, fully editable, natively animated PowerPoint file,
  2. **"storyboard.json"** — A Studio-ready, strictly valid JSON file linked 1:1 with every slide, shape, image, animation, and narration cue in "presentation.pptx",
  3. **"assets/*"** — Verified real images found on the Internet, saved locally into "assets/", embedded directly into "presentation.pptx", AND referenced by "assetPath" + "sourceUrl" inside "storyboard.json".

IMPORTANT WORKFLOW BOUNDARY & TOKEN CONSERVATION (CRITICAL):
- **DO NOT RENDER MP4 OR TTS AUDIO YOURSELF** inside your chat/sandbox!
- **STRICT ZERO EXTRA FILES — SAVE TOKENS**: Output ONLY **presentation.pptx**, **storyboard.json**, and **assets/*** inside the final ".zip"! Do **NOT** create unnecessary extra files such as "README.md", "*.md", "*.txt", summaries, logs, duplicate JSONs, or scratch scripts inside the downloadable archive or workspace output.
- The user will **import your ".zip" directly into our Studio App**, which will automatically:
  * Preview every slide cleanly and let the user move, resize, scale, and edit every component/callout on the canvas,
  * Synthesize TTS voiceover (or attach user audio) and measure real speech timestamps,
  * Synchronize subtitles, slide transitions, object entrance/exit animations, and focus highlights to real audio timestamps,
  * Render and export the final ".mp4" video inside the App!

${sourceSection}

${VISUAL_AUTHORING_RULES}
PRODUCTION PARAMETERS:
- Language: "${options.language}" (${langInstruction})
- Slide & Video Aspect Ratio: "${options.aspectRatio}" → ${slideSizeSpec}
- Target Duration Horizon: ${durationDisplay} (~${targetScenes} slides/scenes as a flexible guideline — let narrative clarity decide the exact slide count and per-slide pacing).
- Strict Language Purity: ALL viewer-visible text (PPTX slide titles, bullets, diagram labels, callouts, JSON "title", "narration", "customPrimitives[].text/subText", "componentOverlays[]", "focusCallouts[].label") MUST be 100% in "${options.language}" with zero stray foreign placeholder labels.

MANDATORY TECHNICAL SPECIFICATIONS:

1. TẠO POWERPOINT THỰC SỰ ("presentation.pptx") — EDITABLE SHAPES + REAL OOXML ANIMATIONS:
   - Generate a genuine ".pptx" using "python-pptx" + direct OOXML "<p:timing>" / "<p:bldLst>" animation XML injection (or verified OOXML animation XML).
   - **NEVER flatten slides into static full-slide PNG/JPEG screenshots.** Every slide MUST contain separate, individually selectable & editable native PowerPoint objects:
     * Editable text boxes (titles, subtitles, key points, stat cards, citations),
     * Separate embedded image shapes (real photos/diagrams inserted from "assets/"),
     * Native editable vector shapes: boxes/cards, arrows, connector lines, highlight circles, and annotation labels.
   - Assign EVERY shape a deterministic "name" matching the JSON ("pptxShapeName" / "id", e.g., "s01_title", "s01_hero_img", "s01_card_1", "s01_arrow_1").
   - **REAL OOXML ANIMATIONS**: Text, images, diagrams, arrows, and callout annotations MUST carry real PowerPoint animations (entrance: fade/appear/fly-in, emphasis: grow/zoom/shrink/pulse, motion path move, and exit/disappear) matching the cue timings in JSON.

2. TÌM KIẾM THẬT NHIỀU HÌNH ẢNH TRÊN INTERNET (KHÔNG CẦN NGUỒN CHÍNH THỐNG):
   - Search the open internet wherever a real photograph or artifact helps explain the scene. If a relevant image cannot be downloaded, build editable native shapes in the PPTX and matching non-text drawable primitives in JSON. There is no image quota.
   - **DO NOT restrict searches to official, academic, government, or museum archives!** Unsplash, Pexels, Pixabay, Google Image search results, tech blogs, editorial articles, magazines, educational sites, Wikimedia, and social/community photography are ALL great sources as long as the image is visually sharp, accurate to the slide, and free of intrusive stock-logo watermarks.
   - Download each selected image into "assets/" (e.g., "assets/slide-02.jpg") and embed it directly into both "presentation.pptx" AND "storyboard.json" ("assets[]" + scene "sourceUrl"/"assetPath"/"assetId").
   - If a scene relies on search or a remote image, it still needs a vector fallback in the JSON.

3. TẠO FILE JSON LIÊN KẾT 1:1 VỚI POWERPOINT ("storyboard.json" — STUDIO COMPATIBLE):
   - Output "storyboard.json" at the root of the ".zip" so BOTH PowerPoint AND our Studio App Preview/Editor read the exact same structure seamlessly:
   - Top-level fields:
     * "version": "1.0", "visualFallbackRequired": true
     * "title", "subtitle", "topic" (in "${options.language}")
     * "language": "${options.language}"
     * "aspectRatio": "${options.aspectRatio}"
     * "pptxFileName": "presentation.pptx"
     * "assets": [{ "id": "asset-s02", "name": "slide-02.jpg", "assetPath": "assets/slide-02.jpg", "sourceUrl": "https://...", "kind": "image", "source": "external-url", "credit": "...", "query": "..." }]
     * "scenes": array of slides (1..120), each synced 1:1 with a slide in "presentation.pptx":
       - "id": e.g. "slide-01"
       - "pptxSlideId": "slide-01", "pptxSlideIndex": 0
       - "templateId": Prefer **"custom-composition"** for multi-object animated PowerPoint slides (with non-empty **"customPrimitives"** and/or **"componentOverlays"** + optional backdrop image in "customCompositionData"), OR "archival-photo" / "schematic-diagram" / "timeline-comparison" / "document-zoom" / "quote-card" / "chapter-card" when matching cleanly.
       - "title": slide title (in "${options.language}")
       - "narration": clean spoken narration script for this slide (no markdown/stage cues) — our App uses this directly to synthesize TTS audio & auto-sync subtitles!
       - "visualBrief": concise visual summary
       - "estimatedDurationSec": target speech duration (3..120s)
       - "assetId", "assetPath", "sourceUrl", "imageQuery" (concise English search query fallback)
       - **"customPrimitives"** (1:1 editable PowerPoint shapes in % coordinates 0..100 so the App Preview displays every slide element and allows drag/resize/edit!):
         [{ "id": "s01_title", "pptxShapeName": "s01_title", "shape": "text"|"card"|"badge"|"rect"|"circle"|"ellipse"|"line"|"arrow"|"polygon"|"progress", "coordSystem": "percent", "x": 6, "y": 10, "w": 52, "h": 18, "fill": "#...", "stroke": "#...", "text": "...", "subText": "...", "fontSize": 26, "fontWeight": 700, "align": "left", "maxLines": 3, "layerOrder": 1, "animation": { "entrance": "fade"|"slide-up"|"slide-down"|"slide-left"|"slide-right"|"scale-pop"|"draw"|"none", "exit": "fade"|"slide-down"|"slide-up"|"scale-out"|"none", "enterAt": 0.05, "exitAt": 0.95, "moveX": 0, "moveY": 0, "highlightAt": 0.45 } }]
       - **"componentOverlays"** (optional rich visual overlays up to 4 max mixing **Bootstrap 5**, **Tailwind CSS 4**, **shadcn/ui**, **Modern CSS**, and **SVG** widgets from catalog: ${compactCatalog}; keep clear of dense photos).
       - **7 CREATIVE TOOLKITS AUTHORIZED**: Freely combine **Bootstrap 5** ("bs-*"), **Tailwind CSS 4** ("tw-utility-card", "tw-metric-grid", "tw-gradient-pill"), **shadcn/ui** ("sh-card-badge", "sh-tabs-compare", "sh-callout-alert"), **Modern CSS** ("css-*"), **SVG** (crisp diagrams/vectors), **Custom Primitives** ("customPrimitives[]"), and **OOXML Animation** (real PPTX timing + JSON animation keyframes).
       - **"focusCallouts"** (smart audio-synced circles, boxes, and arrows pointing out regions as narration speaks):
         [{ "id": "fc-1", "shape": "circle"|"rect"|"arrow", "x": 54, "y": 44, "r": 12, "w": 24, "h": 18, "fromX": 22, "fromY": 72, "label": "short label in ${options.language}", "color": "#F59E0B", "enterAt": 0.25, "exitAt": 0.65 }]

4. THUYẾT TRÌNH THÔNG MINH & DENSE-IMAGE SAFETY:
   - Choreograph object timings ("enterAt" / "exitAt" / "highlightAt" in 0..1 scene progress) AND matching PPTX OOXML animation delays so that as narration progresses:
     * Spoken focus points are circled/arrow-pointed ("focusCallouts") or emphasized ("scale-pop" / "highlightAt"),
     * Stale/completed items fade/exit ("exitAt" < 0.95) BEFORE new elements enter ("enterAt"), keeping slides clean and dynamic.
   - If an image contains dense printed text/charts/diagrams, set "denseVisualContent": true, "imageFit": "contain", "kenBurnsDirection": "none", omit covering "componentOverlays", and use "focusCallouts" + narration to highlight regions!

5. STRICT VALIDITY & COMPATIBILITY CONTRACT (CRITICAL):
   - Before delivery, parse the saved JSON. For every scene verify the payload matching its template, each overlay variant and title, node IDs and edges, minimum array lengths, and actual drawable fallback geometry. Use zero-based pptxSlideIndex throughout. Use custom-composition for scene-specific PPTX originals with drawable primitives.
   - "presentation.pptx" and "storyboard.json" MUST stay 100% compatible and linked 1:1 by identical slide index/ID, shape names ("pptxShapeName"), coordinates, image assets ("assets/*"), animations, and narration flow — NEVER create two unrelated files!

6. DELIVERABLE OUTPUT (FILE ZIP — ZERO EXTRA UNREQUESTED FILES):
   - Build and verify the archive structure locally, then provide ONE downloadable **".zip"** file containing ONLY:
     * "presentation.pptx" (real editable & OOXML-animated PowerPoint)
     * "storyboard.json" (strictly valid, 1:1 linked with PPTX & ready to import into the Studio App)
     * "assets/*" (all downloaded internet/generated images)
   - Do NOT bloat the ZIP or spend extra tokens creating README.md, guide files, duplicate JSONs, or helper scripts.

EXECUTE STEP-BY-STEP, VERIFY ONLY PPTX + STORYBOARD.JSON + ASSETS/ ARE INSIDE THE ZIP, AND DELIVER THE DOWNLOADABLE ".zip" NOW.`;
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
- Each scene "templateId" must be one of: "chapter-card", "archival-photo", "document-zoom", "quote-card", "timeline-comparison", "schematic-diagram", "custom-composition".
- Include the exact matching payload object for standard templates, OR customPrimitives / componentOverlays for "custom-composition".
- Preserve per-scene "imagePrompt", "imageQuery", "visualDescription", "assetPath", any "assetId" fields, and top-level "assets".
- In "schematic-diagram": nodes[].x in 5..95, nodes[].y in 10..90, and edges[].from/to must match node IDs.
- In "timeline-comparison": items must have >= 2 items.
- In "document-zoom": excerptLines >= 1 line and highlightText non-empty.
- Never include React/JSX/JavaScript source code anywhere inside the JSON.

${VISUAL_AUTHORING_RULES}
PREVIOUS INVALID OUTPUT TO REPAIR:
${invalidRawOutput}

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

function runStrictDocumentaryChecks(
  raw: unknown,
  linkedScenes: ReadonlySet<number>,
  availableAssetPaths?: ReadonlySet<string>,
): string[] {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return errors;
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.scenes)) return errors;

  const seenIds = new Set<string>();
  const variants = obj.visualFallbackRequired === true ? new Set(getEffectiveVectorCatalog().map((item) => item.variant)) : undefined;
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
    const payloadKey = tid ? REQUIRED_PAYLOAD_KEY[tid] : undefined;
    if (tid && payloadKey) {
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

    if (obj.visualFallbackRequired === true && !linkedScenes.has(idx) && tid === 'schematic-diagram') {
      const diagram = s.schematicDiagramData as { edges?: Array<{ from?: string; to?: string }> } | undefined;
      if (!diagram?.edges?.some?.((edge) => edge?.from && edge.to && edge.from !== edge.to)) {
        errors.push(`${prefix}.schematicDiagramData.edges: cần ít nhất một kết nối giữa hai nút khác nhau.`);
      }
    }

    if (obj.visualFallbackRequired === true && !linkedScenes.has(idx) && (
      tid === 'archival-photo' || tid === 'document-zoom' || tid === 'custom-composition'
    )) {
      const assets = Array.isArray(obj.assets) ? obj.assets : [];
      const hasLocalMedia = assets.some((asset) =>
        typeof asset?.assetPath === 'string' && asset.assetPath.startsWith('assets/') &&
        (!availableAssetPaths || availableAssetPaths.has(asset.assetPath.toLowerCase())) &&
        ((typeof s.assetId === 'string' && asset.id === s.assetId) || asset.assetPath === s.assetPath)
      );
      const shapes = Array.isArray(s.customPrimitives) ? s.customPrimitives : [];
      const hasDrawing = shapes.some((shape) => {
        if (!shape || !Number.isFinite(shape.x) || !Number.isFinite(shape.y) || shape.opacity === 0) return false;
        if (shape.shape === 'line' || shape.shape === 'arrow') {
          return Number.isFinite(shape.x2) && Number.isFinite(shape.y2) && (shape.x !== shape.x2 || shape.y !== shape.y2);
        }
        if (shape.shape === 'polygon') return Array.isArray(shape.points) && shape.points.length >= 3;
        if (shape.shape === 'circle') return shape.r > 0;
        if (shape.shape === 'ellipse') return shape.rx > 0 && shape.ry > 0;
        return ['rect', 'pill', 'card', 'progress'].includes(shape.shape) && shape.w > 0 && shape.h > 0 &&
          (shape.fill !== 'transparent' && shape.fill !== 'none' || Boolean(shape.stroke && shape.stroke !== 'none'));
      });
      if (!hasLocalMedia && !hasDrawing && !(typeof s.videoUrl === 'string' && s.videoUrl.trim())) {
        errors.push(`${prefix}.customPrimitives: cần hình vẽ có tọa độ và kích thước khi thiếu tệp media cục bộ.`);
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
        if (typeof ov.variant === 'string' && variants && !variants.has(ov.variant.trim())) {
          errors.push(`${prefix}.componentOverlay.variant: dùng mã có trong danh mục component.`);
        }
        if (typeof ov.title !== 'string' || !ov.title.trim()) {
          errors.push(`${prefix}.componentOverlay.title: thiếu tiêu đề componentOverlay.`);
        }
      }
    }

    if (s.componentOverlays !== undefined) {
      if (!Array.isArray(s.componentOverlays)) {
        errors.push(`${prefix}.componentOverlays: phải là mảng các component overlay.`);
      } else {
        s.componentOverlays.forEach((ovRaw, ovIdx) => {
          if (!ovRaw || typeof ovRaw !== 'object' || Array.isArray(ovRaw)) {
            errors.push(`${prefix}.componentOverlays[${ovIdx}]: phải là object hợp lệ.`);
            return;
          }
          const ov = ovRaw as Record<string, unknown>;
          if (typeof ov.variant !== 'string' || !ov.variant.trim()) {
            errors.push(`${prefix}.componentOverlays[${ovIdx}].variant: thiếu mã component.`);
          }
          if (typeof ov.variant === 'string' && variants && !variants.has(ov.variant.trim())) {
            errors.push(`${prefix}.componentOverlays[${ovIdx}].variant: dùng mã có trong danh mục component.`);
          }
          if (typeof ov.title !== 'string' || !ov.title.trim()) {
            errors.push(`${prefix}.componentOverlays[${ovIdx}].title: thiếu tiêu đề component.`);
          }
        });
      }
    }
  });

  return errors;
}

function mapSlideAnimationEffectToEntrance(
  effectRaw: unknown,
): 'fade' | 'slide-up' | 'slide-down' | 'slide-left' | 'slide-right' | 'scale-pop' | 'draw' | 'none' {
  const s = typeof effectRaw === 'string' ? effectRaw.toLowerCase().trim() : '';
  if (s.includes('draw')) return 'draw';
  if (s.includes('zoom') || s.includes('grow') || s.includes('scale') || s.includes('pop')) return 'scale-pop';
  if (s.includes('left')) return 'slide-left';
  if (s.includes('right')) return 'slide-right';
  if (s.includes('down')) return 'slide-down';
  if (s.includes('up') || s.includes('fly')) return 'slide-up';
  if (s === 'none' || s === 'appear') return 'fade';
  return 'fade';
}

function mapSlideAnimationEffectToExit(
  effectRaw: unknown,
): 'fade' | 'slide-down' | 'slide-up' | 'scale-out' | 'none' {
  const s = typeof effectRaw === 'string' ? effectRaw.toLowerCase().trim() : '';
  if (s.includes('shrink') || s.includes('scale-out')) return 'scale-out';
  if (s.includes('down')) return 'slide-down';
  if (s.includes('up')) return 'slide-up';
  if (s === 'none') return 'none';
  return 'fade';
}

/**
 * Converts PowerPoint-linked `slides[]` JSON (`presentation.json` style) into a standard
 * DocumentaryStoryboard object (`scenes[]`) so it validates, previews interactively, supports
 * inline/fullscreen component editing, and renders Audio + MP4 cleanly inside Documentary Studio.
 */
export function normalizePresentationSlidesPayload(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const obj = raw as Record<string, unknown>;
  if (Array.isArray(obj.scenes) && obj.scenes.length > 0) return raw;
  if (!Array.isArray(obj.slides) || obj.slides.length === 0) return raw;

  const rawAssets = Array.isArray(obj.assets) ? obj.assets : [];
  const normalizedAssets = rawAssets.map((aRaw, aIdx) => {
    const a = (aRaw && typeof aRaw === 'object' ? aRaw : {}) as Record<string, unknown>;
    const aid =
      (typeof a.id === 'string' && a.id.trim()) ||
      (typeof a.assetId === 'string' && a.assetId.trim()) ||
      `asset-slide-${aIdx + 1}`;
    const assetPath =
      typeof a.assetPath === 'string' && a.assetPath.trim()
        ? a.assetPath.trim()
        : typeof a.asset_path === 'string' && a.asset_path.trim()
          ? a.asset_path.trim()
          : undefined;
    const sourceUrl =
      typeof a.sourceUrl === 'string' && a.sourceUrl.trim() ? a.sourceUrl.trim() : undefined;
    const url =
      (typeof a.url === 'string' && a.url.trim()) || sourceUrl || assetPath || '';
    return {
      ...a,
      id: aid,
      name:
        (typeof a.name === 'string' && a.name.trim()) ||
        (assetPath ? assetPath.split('/').pop() : undefined) ||
        aid,
      url,
      ...(assetPath ? { assetPath } : {}),
      ...(sourceUrl ? { sourceUrl } : {}),
      credit:
        (typeof a.credit === 'string' && a.credit) ||
        (typeof a.sourceCredit === 'string' && a.sourceCredit) ||
        undefined,
      source: typeof a.source === 'string' ? a.source : sourceUrl ? 'external-url' : 'upload',
    };
  });

  const mappedScenes = obj.slides.map((sRaw, idx) => {
    const s = (sRaw && typeof sRaw === 'object' ? sRaw : {}) as Record<string, unknown>;
    const slideId =
      (typeof s.slideId === 'string' && s.slideId.trim()) ||
      (typeof s.id === 'string' && s.id.trim()) ||
      `slide-${idx + 1}`;
    const slideIndex = typeof s.slideIndex === 'number' ? s.slideIndex : idx;
    const title =
      (typeof s.title === 'string' && s.title.trim()) || `Slide ${idx + 1}`;
    const cues = Array.isArray(s.cues) ? s.cues : [];
    const cueText = cues
      .map((c) => (c && typeof c === 'object' ? String((c as Record<string, unknown>).text || '').trim() : ''))
      .filter(Boolean)
      .join(' ');
    const narration =
      (typeof s.narration === 'string' && s.narration.trim()) || cueText || title;

    const startSec = typeof s.startSec === 'number' ? s.startSec : 0;
    const endSec = typeof s.endSec === 'number' ? s.endSec : 0;
    const durationSec = Math.max(
      3,
      typeof s.durationSec === 'number'
        ? s.durationSec
        : typeof s.estimatedDurationSec === 'number'
          ? s.estimatedDurationSec
          : endSec > startSec
            ? endSec - startSec
            : 8,
    );

    const rawObjects = Array.isArray(s.objects) ? s.objects : [];
    let primaryImageObj: Record<string, unknown> | null = null;
    const customPrimitives: Array<Record<string, unknown>> = [];

    for (let oIdx = 0; oIdx < rawObjects.length; oIdx++) {
      const oRaw = rawObjects[oIdx];
      if (!oRaw || typeof oRaw !== 'object') continue;
      const o = oRaw as Record<string, unknown>;
      const typeStr = typeof o.type === 'string' ? o.type.toLowerCase().trim() : 'text';

      const shapeMap: Record<string, string> = {
        text: 'text',
        title: 'text',
        subtitle: 'text',
        callout: 'card',
        card: 'card',
        diagram: 'card',
        badge: 'badge',
        rect: 'rect',
        box: 'rect',
        pill: 'pill',
        circle: 'circle',
        ellipse: 'ellipse',
        line: 'line',
        arrow: 'arrow',
        polygon: 'polygon',
        progress: 'progress',
        image: 'image',
      };
      const mappedShape = shapeMap[typeStr] || 'card';
      const x = Number(o.xPct ?? o.x ?? 8);
      const y = Number(o.yPct ?? o.y ?? 16 + oIdx * 12);
      const w = Number(o.wPct ?? o.w ?? (mappedShape === 'circle' ? 14 : 42));
      const h = Number(o.hPct ?? o.h ?? (mappedShape === 'circle' ? 14 : 16));

      if (typeStr === 'image' && !primaryImageObj) {
        primaryImageObj = o;
      }

      const animList = Array.isArray(o.animations) ? o.animations : [];
      const entranceAnim = animList.find(
        (a) => a && typeof a === 'object' && (a as Record<string, unknown>).phase === 'entrance',
      ) as Record<string, unknown> | undefined;
      const exitAnim = animList.find(
        (a) => a && typeof a === 'object' && (a as Record<string, unknown>).phase === 'exit',
      ) as Record<string, unknown> | undefined;
      const motionAnim = animList.find(
        (a) => a && typeof a === 'object' && (a as Record<string, unknown>).phase === 'motion',
      ) as Record<string, unknown> | undefined;
      const emphasisAnim = animList.find(
        (a) => a && typeof a === 'object' && (a as Record<string, unknown>).phase === 'emphasis',
      ) as Record<string, unknown> | undefined;

      const relEnter =
        typeof o.enterAtSec === 'number'
          ? Math.max(0, Math.min(0.9, (o.enterAtSec - startSec) / durationSec))
          : 0;
      const relExit =
        typeof o.exitAtSec === 'number'
          ? Math.max(0.1, Math.min(1, (o.exitAtSec - startSec) / durationSec))
          : 1;
      const relHighlight =
        emphasisAnim && typeof emphasisAnim.startSec === 'number'
          ? Math.max(0.05, Math.min(0.95, (emphasisAnim.startSec - startSec) / durationSec))
          : undefined;

      const moveX =
        motionAnim &&
        typeof motionAnim.toXPct === 'number' &&
        typeof motionAnim.fromXPct === 'number'
          ? motionAnim.toXPct - motionAnim.fromXPct
          : undefined;
      const moveY =
        motionAnim &&
        typeof motionAnim.toYPct === 'number' &&
        typeof motionAnim.fromYPct === 'number'
          ? motionAnim.toYPct - motionAnim.fromYPct
          : undefined;

      const primText =
        (typeof o.text === 'string' && o.text.trim()) ||
        (typeof o.label === 'string' && o.label.trim()) ||
        undefined;
      const objImageUrl =
        (typeof o.imageUrl === 'string' && o.imageUrl.trim()) ||
        (typeof o.sourceUrl === 'string' && /^https?:|^data:|^\/api\//i.test(o.sourceUrl) ? o.sourceUrl.trim() : undefined);
      const objAssetId = typeof o.assetId === 'string' && o.assetId.trim() ? o.assetId.trim() : undefined;
      const objAssetPath = typeof o.assetPath === 'string' && o.assetPath.trim() ? o.assetPath.trim() : undefined;

      // Skip pushing slide-level background photo as primitive if there is only 1 object OR the image object omits explicit box coordinates (slide backdrop photo)
      const hasExplicitImageCoords = typeof o.xPct === 'number' || typeof o.x === 'number';
      const isSlideBackdropImage =
        typeStr === 'image' && (rawObjects.length === 1 || !hasExplicitImageCoords);
      if (isSlideBackdropImage) {
        continue;
      }

      customPrimitives.push({
        id:
          (typeof o.objectId === 'string' && o.objectId.trim()) ||
          (typeof o.id === 'string' && o.id.trim()) ||
          `${slideId}-obj-${oIdx + 1}`,
        pptxShapeName:
          (typeof o.pptxShapeName === 'string' && o.pptxShapeName.trim()) ||
          (typeof o.objectId === 'string' && o.objectId.trim()) ||
          undefined,
        shape: mappedShape,
        coordSystem: 'percent',
        x: Math.max(0, Math.min(96, x)),
        y: Math.max(0, Math.min(94, y)),
        w: Math.max(4, Math.min(100, w)),
        h: Math.max(4, Math.min(100, h)),
        ...(mappedShape === 'circle' ? { r: Math.max(3, Math.min(25, w / 2)) } : {}),
        ...(mappedShape === 'arrow' || mappedShape === 'line'
          ? {
              x2: Number(o.x2Pct ?? o.x2 ?? Math.min(96, x + Math.max(10, w))),
              y2: Number(o.y2Pct ?? o.y2 ?? y),
            }
          : {}),
        ...(mappedShape === 'image'
          ? {
              ...(objImageUrl ? { imageUrl: objImageUrl } : {}),
              ...(objAssetId ? { assetId: objAssetId } : {}),
              ...(objAssetPath ? { assetPath: objAssetPath } : {}),
              imageFit: o.imageFit === 'cover' ? 'cover' : 'contain',
              fill: 'transparent',
            }
          : {
              fill:
                typeof o.fill === 'string'
                  ? o.fill
                  : mappedShape === 'text'
                    ? 'transparent'
                    : '#1E293B',
            }),
        stroke: typeof o.stroke === 'string' ? o.stroke : mappedShape === 'image' ? 'none' : '#38BDF8',
        ...(typeof o.textColor === 'string'
          ? { textColor: o.textColor }
          : typeof o.color === 'string'
            ? { textColor: o.color }
            : {}),
        ...(primText ? { text: primText } : {}),
        ...(typeof o.subText === 'string' && o.subText.trim() ? { subText: o.subText.trim() } : {}),
        fontSize: typeof o.fontSize === 'number' ? o.fontSize : mappedShape === 'text' ? 28 : 20,
        fontWeight: o.fontWeight ?? (oIdx === 0 ? 700 : 500),
        align: o.align === 'center' || o.align === 'right' ? o.align : 'left',
        maxLines: typeof o.maxLines === 'number' ? o.maxLines : 6,
        layerOrder: typeof o.layerOrder === 'number' ? o.layerOrder : oIdx + 1,
        animation: {
          entrance: mapSlideAnimationEffectToEntrance(entranceAnim?.effect),
          exit: mapSlideAnimationEffectToExit(exitAnim?.effect),
          enterAt: relEnter,
          exitAt: relExit,
          ...(typeof moveX === 'number' ? { moveX } : {}),
          ...(typeof moveY === 'number' ? { moveY } : {}),
          ...(typeof relHighlight === 'number' ? { highlightAt: relHighlight } : {}),
        },
      });
    }

    const rawCallouts = Array.isArray(s.focusCallouts) ? s.focusCallouts : [];
    const focusCallouts = rawCallouts
      .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
      .map((c, cIdx) => {
        const rawShape = typeof c.shape === 'string' ? c.shape.toLowerCase() : 'circle';
        const shape = rawShape === 'arrow' ? 'arrow' : rawShape === 'rect' || rawShape === 'zoom-region' ? 'rect' : 'circle';
        const cStart =
          typeof c.enterAt === 'number'
            ? c.enterAt
            : typeof c.startSec === 'number'
              ? Math.max(0, Math.min(0.95, (c.startSec - startSec) / durationSec))
              : 0.1;
        const cEnd =
          typeof c.exitAt === 'number'
            ? c.exitAt
            : typeof c.endSec === 'number'
              ? Math.max(cStart + 0.05, Math.min(1, (c.endSec - startSec) / durationSec))
              : 0.92;
        return {
          id:
            (typeof c.calloutId === 'string' && c.calloutId.trim()) ||
            (typeof c.id === 'string' && c.id.trim()) ||
            `${slideId}-callout-${cIdx + 1}`,
          shape,
          x: Number(c.xPct ?? c.x ?? 50),
          y: Number(c.yPct ?? c.y ?? 50),
          ...(c.rPct !== undefined || c.r !== undefined ? { r: Number(c.rPct ?? c.r) } : {}),
          ...(c.wPct !== undefined || c.w !== undefined ? { w: Number(c.wPct ?? c.w) } : {}),
          ...(c.hPct !== undefined || c.h !== undefined ? { h: Number(c.hPct ?? c.h) } : {}),
          ...(c.fromXPct !== undefined || c.fromX !== undefined
            ? { fromX: Number(c.fromXPct ?? c.fromX) }
            : {}),
          ...(c.fromYPct !== undefined || c.fromY !== undefined
            ? { fromY: Number(c.fromYPct ?? c.fromY) }
            : {}),
          ...(typeof c.label === 'string' && c.label.trim() ? { label: c.label.trim() } : {}),
          color: typeof c.color === 'string' ? c.color : '#F59E0B',
          enterAt: cStart,
          exitAt: cEnd,
        };
      });

    const imgAssetId =
      (primaryImageObj?.assetId as string | undefined) ||
      (s.assetId as string | undefined);
    const imgAssetPath =
      (primaryImageObj?.assetPath as string | undefined) ||
      (s.assetPath as string | undefined);
    const imgSourceUrl =
      (primaryImageObj?.sourceUrl as string | undefined) ||
      (s.sourceUrl as string | undefined);
    const imgQuery =
      (primaryImageObj?.imageQuery as string | undefined) ||
      (s.imageQuery as string | undefined) ||
      title;
    const denseVisual = Boolean(primaryImageObj?.denseVisualContent ?? s.denseVisualContent);

    if (customPrimitives.length === 0) {
      customPrimitives.push({
        id: `${slideId}-title-card`,
        pptxShapeName: `${slideId}_title`,
        shape: 'card',
        coordSystem: 'percent',
        x: 6,
        y: 12,
        w: 88,
        h: 22,
        fill: '#0F172A',
        stroke: '#38BDF8',
        text: title,
        subText: narration.slice(0, 120),
        fontSize: 24,
        fontWeight: 700,
        align: 'left',
        maxLines: 2,
        layerOrder: 1,
        animation: { entrance: 'fade', exit: 'fade', enterAt: 0, exitAt: 1 },
      });
    }

    const useArchivalPhoto =
      Boolean(primaryImageObj || imgAssetPath || imgSourceUrl) &&
      rawObjects.filter((o) => (o as Record<string, unknown>)?.type !== 'image').length === 0;
    const hasImagePrimitives = customPrimitives.some((p) => p.shape === 'image');
    const slideBgColor =
      typeof s.backgroundColor === 'string' && s.backgroundColor.trim()
        ? s.backgroundColor.trim()
        : '#0F172A';
    const slideAccentColor =
      typeof s.accentColor === 'string' && s.accentColor.trim()
        ? s.accentColor.trim()
        : '#38BDF8';

    return {
      id: slideId,
      pptxSlideId: slideId,
      pptxSlideIndex: slideIndex,
      ...(!useArchivalPhoto ? { pptxNativeSlide: true } : {}),
      templateId: useArchivalPhoto ? 'archival-photo' : 'custom-composition',
      title,
      narration,
      visualBrief: (typeof s.visualBrief === 'string' && s.visualBrief.trim()) || title,
      estimatedDurationSec: durationSec,
      ...(imgAssetId && !hasImagePrimitives ? { assetId: imgAssetId } : {}),
      ...(imgAssetPath && !hasImagePrimitives ? { assetPath: imgAssetPath } : {}),
      ...(imgSourceUrl && !hasImagePrimitives && /^https?:/i.test(imgSourceUrl)
        ? { imageUrl: imgSourceUrl, sourceUrl: imgSourceUrl }
        : imgSourceUrl
          ? { sourceUrl: imgSourceUrl }
          : {}),
      ...(imgQuery ? { imageQuery: imgQuery } : {}),
      ...(denseVisual ? { denseVisualContent: true, imageFit: 'contain' } : {}),
      ...(focusCallouts.length > 0 ? { focusCallouts } : {}),
      ...(useArchivalPhoto
        ? {
            archivalPhotoData: {
              title,
              caption: narration.slice(0, 140),
              sourceCredit:
                (typeof primaryImageObj?.sourceCredit === 'string' && primaryImageObj.sourceCredit) ||
                imgSourceUrl ||
                'Web Source',
              ...(imgAssetId ? { assetId: imgAssetId } : {}),
              ...(imgAssetPath ? { assetPath: imgAssetPath } : {}),
              ...(imgSourceUrl && /^https?:/i.test(imgSourceUrl) ? { imageUrl: imgSourceUrl } : {}),
              imageQuery: imgQuery,
              kenBurnsDirection: denseVisual ? 'none' : 'zoom-in',
              ...(denseVisual ? { denseVisualContent: true, imageFit: 'contain' } : {}),
              ...(focusCallouts.length > 0 ? { focusCallouts } : {}),
              sepiaTone: false,
            },
          }
        : {
            customCompositionData: {
              heading: title,
              subheading: narration.slice(0, 110),
              backgroundColor: slideBgColor,
              accentColor: slideAccentColor,
              pptxNativeSlide: true,
              ...(imgAssetId && !hasImagePrimitives ? { assetId: imgAssetId } : {}),
              ...(imgAssetPath && !hasImagePrimitives ? { assetPath: imgAssetPath } : {}),
              ...(imgSourceUrl && !hasImagePrimitives && /^https?:/i.test(imgSourceUrl)
                ? { imageUrl: imgSourceUrl }
                : {}),
              imageQuery: imgQuery,
              ...(denseVisual && !hasImagePrimitives ? { denseVisualContent: true, imageFit: 'contain' } : {}),
              ...(focusCallouts.length > 0 ? { focusCallouts } : {}),
            },
            customPrimitives,
          }),
    };
  });

  return {
    version: '1.0',
    title:
      (typeof obj.title === 'string' && obj.title.trim()) ||
      (typeof obj.topic === 'string' && obj.topic.trim()) ||
      'PowerPoint Presentation',
    subtitle: typeof obj.subtitle === 'string' ? obj.subtitle.trim() : '',
    topic:
      (typeof obj.topic === 'string' && obj.topic.trim()) ||
      (typeof obj.title === 'string' && obj.title.trim()) ||
      'Presentation',
    language: obj.language || 'vi',
    aspectRatio: obj.aspectRatio || '16:9',
    pptxFileName: typeof obj.pptxFileName === 'string' ? obj.pptxFileName : 'presentation.pptx',
    sourceFormat: 'presentation-slides',
    ...(normalizedAssets.length > 0 ? { assets: normalizedAssets } : {}),
    scenes: mappedScenes,
  };
}

/**
 * Parses raw text (from Web AI paste, .json upload, or Gemini API response) and validates it strictly
 * against DocumentaryStoryboard JSON Schema + template payload rules (and auto-adapts `slides[]` presentation JSONs).
 */
export function parseAndValidateDocumentaryJson(
  rawText: string,
  options?: {
    fallbackAspectRatio?: DocumentaryAspectRatio;
    strictPayloads?: boolean;
    linkedPowerPoint?: { slideCount: number; aspectRatio: DocumentaryAspectRatio };
    availableAssetPaths?: ReadonlySet<string>;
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

  let adapted = normalizePresentationSlidesPayload(parsed);
  const linked = options?.linkedPowerPoint;
  const linkedScenes = new Set<number>();
  if (linked && adapted && typeof adapted === 'object' && !Array.isArray(adapted)) {
    const board = adapted as Record<string, unknown>;
    if (Array.isArray(board.scenes)) {
      const explicitIndices = board.scenes.map((scene) => scene?.pptxSlideIndex);
      const oneBased = explicitIndices.every((index) => index !== 0) &&
        explicitIndices.some((index) => index === linked.slideCount);
      adapted = {
        ...board,
        aspectRatio: linked.aspectRatio,
        scenes: board.scenes.map((scene, index) => {
          if (!scene || typeof scene !== 'object' || Array.isArray(scene)) return scene;
          const slideIndex = Number.isInteger(scene.pptxSlideIndex)
            ? scene.pptxSlideIndex - (oneBased ? 1 : 0)
            : index;
          if (slideIndex < 0 || slideIndex >= linked.slideCount) return scene;
          linkedScenes.add(index);
          const validOverlay = (overlay: unknown) => {
            if (!overlay || typeof overlay !== 'object') return false;
            const { variant, title } = overlay as Record<string, unknown>;
            return typeof variant === 'string' && variant.trim() && typeof title === 'string' && title.trim();
          };
          return {
            ...scene,
            templateId: 'custom-composition',
            pptxSlideIndex: slideIndex,
            visualBrief: scene.visualBrief || scene.title,
            componentOverlay: validOverlay(scene.componentOverlay) ? scene.componentOverlay : undefined,
            componentOverlays: Array.isArray(scene.componentOverlays) ? scene.componentOverlays.filter(validOverlay) : undefined,
          };
        }),
      };
    }
  }

  const baseCheck: StoryboardValidationResult = validateDocumentaryStoryboard(
    adapted,
    fallbackAspectRatio,
  );
  const strictErrors = strictPayloads ? runStrictDocumentaryChecks(adapted, linkedScenes, options?.availableAssetPaths) : [];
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
