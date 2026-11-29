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
  const fullComponentCatalog = effectiveCatalog
    .map(
      (c) =>
        `     * "${c.variant}" [${c.category}] (${c.label}${c.isCustom ? ' · Custom' : ''}): ${c.description}`,
    )
    .join('\n');

  const schemaJson = JSON.stringify(DOCUMENTARY_STORYBOARD_JSON_SCHEMA, null, 2);

  return `ROLE: You are a senior documentary filmmaker, investigative writer, cinematographer, ImageGen art director, and 2D motion-graphics director.
TASK: Follow the Story-First documentary production workflow and deliver a ready-to-render file deliverable:
  1. [Research & Story-First Structure] → Uncover verifiable facts, narrative tension, unexpected discoveries, and emotional beats BEFORE thinking about visual templates or scene count.
  2. [Visual Direction, ImageGen & Out-of-Tokens Web Search Fallback] →
     - TIER 1 (ImageGen): IF you have built-in ImageGen tools (e.g. image_gen / DALL·E / Imagen) and quota/tokens remain: ACTUALLY GENERATE bespoke cinematic images for key scenes (respecting explicit camera angle, focal length, lighting, and texture) and save them into "assets/" (e.g. "assets/cold-open.png").
     - TIER 2 (ImageGen tokens exhausted → Live Web Image Search): IF you do NOT have ImageGen tools OR you **run out of ImageGen tokens / hit daily quota / rate-limit mid-project**: DO NOT STOP and NEVER invent fake URLs! Automatically switch to your built-in **Web Search / Image Search** tool to find real, verified public-domain/open-license archival images (Wikimedia Commons, Wikipedia, NASA, Library of Congress, Openverse, Pexels, museum archives). If you retrieve/verify a real image, save it into "assets/" (if exporting a ZIP) OR put its verified direct "https://..." URL into "imageUrl".
     - TIER 3 (Search query & prompt for manual user upload): For ANY remaining scene where you ran out of ImageGen tokens AND could not verify/download a real image URL via search: omit "imageUrl", "assetId", and "assetPath" for that scene, and ALWAYS provide a clean, copy-ready English search command in "imageQuery" (plus full "imagePrompt" and "visualDescription") so the Studio displays the search query on that scene card for 1-click search and manual image upload!
  3. [Finalize Storyboard JSON] → Attach "assetId", "assetPath" (for generated/saved assets), "imageUrl" (ONLY if directly verified from real search), "imagePrompt", "imageQuery", "visualDescription", and top-level "assets": [...] so the Studio parser automatically resolves all media on import.
  4. [Deliver as File] →
     - IF generating images + files: Export and provide a downloadable **".zip" file** containing "storyboard.json" at root and images inside "assets/".
     - IF outputting JSON ONLY (without generated images): **YOU MUST WRITE AND DELIVER A DOWNLOADABLE ".json" FILE (e.g. "storyboard.json")** whenever your environment supports creating/saving files! Do NOT dump raw JSON text inside chat if you can export a ".json" file. Only output raw RFC-8259 JSON in chat as a last resort when your environment cannot create or attach files.

Never output AI video clips.

${sourceSection}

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

CORE CREATIVE & DOCUMENTARY PRINCIPLES (MANDATORY — FOLLOW EVERY ONE):
1. STORY-FIRST:
   - Outline the narrative arc, core mystery/thesis, and emotional progression FIRST. Only AFTER each beat's dramatic purpose is clear should you choose its "templateId" ("chapter-card", "archival-photo", "document-zoom", "quote-card", "timeline-comparison", "schematic-diagram", or "custom-composition").
2. ANTI-FORMULA RULE (NEVER DEFAULT TO 6–7 SCENES IN A FIXED SEQUENCE):
   - NEVER default every documentary to 6–7 scenes or a predictable template sequence (such as always opening with "chapter-card" → "archival-photo" → "document-zoom" → ...).
   - Design the opening hook specifically for THIS subject: one documentary should cold-open mid-action on a historical experiment, another with a counter-intuitive scientific paradox, an intimate human portrait, a shocking photograph/artifact, or an unanswered mystery question. Scene count, pacing, and visual treatment MUST be decided by the story.
3. VISUAL DIVERSITY:
   - NEVER reuse one visual layout, framing scale, or color mood across the entire video. Alternate intentionally between intimate close-ups, sweeping wide shots, stark dark archival frames, luminous macro diagrams, minimalist typography beats, and breathing space. Vary "accentColor", "sepiaTone", "kenBurnsDirection", and "layoutMode".
4. SURPRISE & CURIOSITY:
   - Every single scene MUST earn its place by introducing a question/hook, revealing an unexpected clue/contrast, deepening tension, or resolving a mystery. Cut filler summary scenes and repetitive transitions.
5. CINEMATIC DIRECTION:
   - For every scene's "visualDescription" and "imagePrompt", explicitly specify: camera angle & shot size (e.g. low-angle wide, overhead flat-lay, 85mm shallow-DOF portrait, extreme macro), lens/focal feel (24mm, 50mm, 100mm macro), lighting (chiaroscuro side-light, harsh lab tungsten, golden-hour rim light, overcast museum diffuse), physical texture/grain (35mm silver halide grain, weathered parchment fibers, brushed brass, matte obsidian), and motion ("kenBurnsDirection" / element "animation" choreography).
6. CONTENT-DRIVEN GRAPHICS:
   - Only use Bootstrap 5 ("bs-*"), Modern CSS ("css-*"), custom studio components ("p168-*" / custom), "schematic-diagram", or "customPrimitives" when visual structure genuinely clarifies a mechanism, comparison, causal chain, or key metric. Never force UI widgets onto scenes just to look busy.
7. LESS UI, MORE DOCUMENTARY:
   - Do NOT clutter every frame with info cards, badges, or dashboard boxes. Pure atmospheric imagery, archival frames, quiet primary quotes, or clean cinematic compositions with ZERO "componentOverlays" are often far stronger. Keep overlays (optional "componentOverlays" up to 4 max, with collision-free "placement" and "layerOrder") strictly purposeful and sparse.
8. FACTUAL STORYTELLING:
   - Every significant claim, measurement, date, historical quote, or scientific discovery MUST rest on real, verifiable human knowledge and cite credible provenance in "sourceCredit", "archiveRef", or "roleOrContext" (e.g., NASA/JPL, Royal Society Philosophical Transactions, Smithsonian Archives, peer-reviewed studies). Never fabricate citations or quotes.

DENSE-TEXT, DIAGRAM & MULTI-DETAIL IMAGE RULE (CRITICAL):
- Whenever an image you generated or sourced contains **dense printed text, labels, charts, infographics, annotated plates, historical documents, maps, or multiple small visual details**:
  1. **NO ZOOM & NO CROPPING**: Set "denseVisualContent": true, "kenBurnsDirection": "none", and "imageFit": "contain" (both on the scene and inside "archivalPhotoData" / "documentZoomData" / "customCompositionData") so edge text and small illustrations are NEVER clipped or zoomed out of frame.
  2. **ZERO COVERING OVERLAYS**: Do NOT place large title bars, dark gradients, text blocks, or "componentOverlays" on top of that image ("componentOverlays" MUST be omitted on dense-image scenes).
  3. **POINT, CIRCLE & NARRATE**: Explain what is inside the image in "narration", and optionally use lightweight "focusCallouts": [{ "shape": "circle"|"rect"|"arrow", "x": 0..100, "y": 0..100, "r"?: 4..20, "w"?: 10..40, "h"?: 8..30, "fromX"?: 0..100, "fromY"?: 0..100, "label"?: "short pointer label in ${options.language}", "color"?: "#F59E0B", "enterAt"?: 0.1..0.8, "exitAt"?: 0.4..0.98 }] to circle or point to specific regions while speaking!
  4. **EXPLANATORY UI AFTER THE IMAGE**: If you want to show key takeaways, Bootstrap 5 / Modern CSS cards, comparisons, or summary points about that dense image, place them in a **separate follow-up scene AFTER** the dense-image scene — NEVER stacked over the dense image itself.

STRUCTURAL & ENGINE CONSTRAINTS:
- If using "customPrimitives": [ ... ] ("rect", "pill", "circle", "ellipse", "line", "arrow", "polygon", "text", "badge", "progress", "card" with "coordSystem": "percent" 0..100), every text element MUST define explicit typography ("fontSize", "fontWeight", "align"), coordinates ("x", "y"), and box bounds ("w", "h", "maxLines") so nothing collides or clips across "16:9", "9:16", "1:1", and "4:5" (leave bottom caption room on "9:16"/"4:5").
- Describe intentional motion with "animation": { "entrance": "fade"|"slide-up"|"slide-down"|"slide-left"|"slide-right"|"scale-pop"|"draw"|"none", "exit": "fade"|"slide-down"|"slide-up"|"scale-out"|"none", "enterAt": 0..0.9, "exitAt": 0.1..1, "moveX": number, "moveY": number, "highlightAt": 0..1 } and "layerOrder": number.
- Never generate arbitrary React or JavaScript source code (no JSX, "<script>", "React.createElement", "eval", etc.) inside the storyboard JSON.

IMAGEGEN, WEB SEARCH FALLBACK & AUTOMATIC ASSET LINKING (ImageGen → Web Search fallback if out of tokens → Search Query for manual upload → Remotion render):
- For every scene using photography, archival artifacts, historical reconstructions, or scientific macro visuals ("archival-photo", "document-zoom", "custom-composition", etc.):
  1. "visualDescription": Cinematic art-direction brief (shot scale, lens/focal length, angle, lighting contrast, palette, texture, motion) so either ImageGen or a human researcher knows the exact visual target.
  2. "imagePrompt" (REQUIRED on "archival-photo", recommended on visual scenes): Bespoke ENGLISH ImageGen prompt incorporating the shot scale, angle, focal length, lighting, material texture, framing tailored for "${options.aspectRatio}", AND ending with "no text, no captions, no watermarks" (unless intentionally generating a labeled scientific plate/diagram that will use "denseVisualContent": true).
  3. "imageQuery" (REQUIRED on visual scenes — acts as both Studio auto-search query AND user manual search command): Clean, concise, factual ENGLISH search query ready for Google Images, Wikimedia Commons, Wikipedia, NASA, Openverse, and Library of Congress (e.g., "Voyager 1 Golden Record cover NASA"). Avoid broken boolean syntax or fake filenames so the user can search and upload straight into the scene card if ImageGen tokens ran out.
  4. "assetId", "assetPath" & "imageUrl" (Handle partial ImageGen / token exhaustion gracefully):
     - Case A (Generated or downloaded file saved into "assets/" e.g. "assets/cold-open.png"): set "assetId": "asset-cold-open", "assetPath": "assets/cold-open.png", and register it in top-level "assets": [{ "id": "asset-cold-open", "name": "cold-open.png", "assetPath": "assets/cold-open.png", "kind": "image", "source": "imagegen", "query": "...", "imagePrompt": "..." }].
     - Case B (ImageGen quota/tokens exhausted, but your Web Search verified a real public image URL): set "imageUrl": "https://..." ONLY if the exact URL appeared in your live search results (otherwise NEVER guess URLs).
     - Case C (Out of ImageGen tokens AND no verified image file/URL obtained for this scene): OMIT "imageUrl", "assetId", and "assetPath" on that scene and keep both "imageQuery" (ready-to-use search command) and "imagePrompt" populated. Partial "assets/" bundles (e.g. 3 generated images + 5 search-ready scenes) are 100% supported — NEVER refuse or abort when ImageGen tokens run out!

AVAILABLE COMPONENT LIBRARY (Use ONLY when content-driven graphics genuinely clarify the story — NEVER spam cards):
${fullComponentCatalog}

STRICT JSON OUTPUT CONTRACT (save as "storyboard.json" file — inside ".zip" with "assets/", OR standalone downloadable ".json" file):
1. File / output content MUST be ONE raw, valid RFC-8259 JSON object starting with "{" and ending with "}".
2. Do NOT include markdown code fences (\`\`\`json or \`\`\`), commentary, trailing commas, or "//" comments inside the JSON file.
3. Top-level object MUST contain:
   - "version": "1.0"
   - "title": string (>= 2 chars, strictly in "${options.language}")
   - "subtitle": string (concise thesis statement strictly in "${options.language}")
   - "topic": string (strictly in "${options.language}")
   - "language": "${options.language}"
   - "aspectRatio": "${options.aspectRatio}"
   - optional "assets": array of asset records [{ "id", "name", "assetPath"?, "url"?, "kind": "image"|"video", "source": "imagegen"|"upload"|"wikimedia"|"nasa"|"openverse"|"loc", "credit"?, "query"?, "imagePrompt"? }]
   - "scenes": array of scene objects (1..240, exact count decided organically by the story)
4. Every item in "scenes" MUST have unique "id", "templateId" ("chapter-card" | "archival-photo" | "document-zoom" | "quote-card" | "timeline-comparison" | "schematic-diagram" | "custom-composition"), "title", "narration" (clean spoken prose in "${options.language}" with NO markdown/brackets/stage cues), "visualBrief", optional "visualDescription", "estimatedDurationSec" (number 3..240), optional "imagePrompt", optional "imageQuery", optional "assetId", optional "assetPath", optional "denseVisualContent", optional "imageFit" ("cover"|"contain"), optional "focusCallouts", optional "layoutMode" ("auto"|"full"|"split-left"|"split-right"|"top-bottom"|"overlay-safe"|"grid"), PLUS the payload matching "templateId":
   - "chapter-card" -> "chapterData": { "chapterNumber", "eraLabel", "title", "subtitle", "accentColor" }
   - "archival-photo" -> "archivalPhotoData": { "title", "caption", "yearLabel", "sourceCredit", "imagePrompt", "imageQuery", "assetId"?, "assetPath"?, "kenBurnsDirection": "none"|"zoom-in"|"zoom-out"|"pan-left"|"pan-right", "imageFit"?: "cover"|"contain", "denseVisualContent"?: boolean, "focusCallouts"?: [...], "sepiaTone": boolean }
   - "document-zoom" -> "documentZoomData": { "documentTitle", "archiveRef", "dateLabel", "excerptLines": string[], "highlightText": string, "annotation", "imagePrompt"?, "imageQuery"?, "assetId"?, "assetPath"?, "denseVisualContent"?: boolean, "imageFit"?: "cover"|"contain", "focusCallouts"?: [...] }
   - "quote-card" -> "quoteCardData": { "quote", "author", "roleOrContext", "yearLabel" }
   - "timeline-comparison" -> "timelineComparisonData": { "mode": "timeline"|"flowchart"|"comparison", "heading", "subheading", "leftHeader", "rightHeader", "items": [ { "label", "detail", "subDetail" } ] } (>= 2 items)
   - "schematic-diagram" -> "schematicDiagramData": { "heading", "legendLabel", "nodes": [ { "id", "label", "subLabel", "x": 5..95, "y": 10..90, "kind": "primary"|"secondary"|"hub" } ], "edges": [ { "from", "to", "label", "animated": true } ] }
   - "custom-composition" -> optional "customCompositionData": { "heading", "subheading", "backgroundColor", "accentColor", "imagePrompt"?, "imageQuery"?, "assetId"?, "assetPath"?, "denseVisualContent"?: boolean, "imageFit"?: "cover"|"contain", "focusCallouts"?: [...] } PLUS "customPrimitives" and/or "componentOverlays".
5. Optional Overlays & Custom Primitives (ONLY when content-driven, and NEVER covering dense-text images):
   - "componentOverlays": [ { "variant", "title", "subtitle", "badge", "items", "accentColor", "progressPercent", "placement": "auto"|"bottom-right"|"top-right"|"bottom-left"|"top-left"|"center-low"|"left"|"right"|"top"|"bottom", "layerOrder", "animation": { ... } } ] (or legacy single "componentOverlay")
   - "customPrimitives": [ { "id", "shape", "coordSystem": "percent", "x": 0..100, "y": 0..100, "w", "h", "fill", "stroke", "text", "subText", "fontSize", "fontWeight", "align", "maxLines", "progressPercent", "layerOrder", "animation": { ... } } ].

FORMAL JSON SCHEMA REFERENCE:
${schemaJson}

STRUCTURAL SYNTAX ILLUSTRATION ONLY (DO NOT COPY THIS SCENE COUNT OR OPENING ORDER — let your story decide how the documentary opens and how many scenes it needs):
{
  "version": "1.0",
  "title": "...",
  "subtitle": "...",
  "topic": "...",
  "language": "${options.language}",
  "aspectRatio": "${options.aspectRatio}",
  "assets": [
    {
      "id": "asset-cold-open",
      "name": "cold-open.png",
      "assetPath": "assets/cold-open.png",
      "kind": "image",
      "source": "imagegen",
      "query": "Concise factual archival search keywords",
      "imagePrompt": "85mm close-up documentary still, moody side-lighting, authentic 35mm film grain matching ${options.aspectRatio} framing, no text, no captions, no watermarks"
    }
  ],
  "scenes": [
    {
      "id": "beat-01-cold-open-hook",
      "templateId": "archival-photo",
      "title": "...",
      "narration": "...",
      "visualBrief": "...",
      "visualDescription": "85mm low-angle close-up, chiaroscuro tungsten key light, weathered brass and glass texture, slow zoom-in to spark curiosity",
      "imagePrompt": "85mm close-up documentary still, moody side-lighting, authentic 35mm film grain matching ${options.aspectRatio} framing, no text, no captions, no watermarks",
      "imageQuery": "Concise factual archival search keywords",
      "assetId": "asset-cold-open",
      "assetPath": "assets/cold-open.png",
      "estimatedDurationSec": 9.0,
      "archivalPhotoData": {
        "title": "...",
        "caption": "...",
        "yearLabel": "...",
        "sourceCredit": "Verified archive / museum / institution",
        "imagePrompt": "85mm close-up documentary still, moody side-lighting, authentic 35mm film grain matching ${options.aspectRatio} framing, no text, no captions, no watermarks",
        "imageQuery": "Concise factual archival search keywords",
        "assetId": "asset-cold-open",
        "assetPath": "assets/cold-open.png",
        "kenBurnsDirection": "zoom-in",
        "sepiaTone": false
      }
    },
    {
      "id": "beat-02-pivot",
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
        "accentColor": "#D97706"
      }
    }
  ]
}

GENERATE & DELIVER AS A FILE NOW (".zip" containing "storyboard.json" + "assets/" if images were generated, OR a downloadable "storyboard.json" file if exporting JSON only; fall back to raw JSON text only if file export is unsupported):`;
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
          if (typeof ov.title !== 'string' || !ov.title.trim()) {
            errors.push(`${prefix}.componentOverlays[${ovIdx}].title: thiếu tiêu đề component.`);
          }
        });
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
