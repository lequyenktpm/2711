import {
  DocumentaryAspectRatio,
  DocumentaryComponentOverlay,
  DocumentaryCustomPrimitive,
  DocumentaryFocusCallout,
  DocumentaryLanguage,
  DocumentaryScene,
  DocumentaryStoryboard,
  ensureTemplatePayloadDefaults,
  getDocumentaryTemplateFallbackLabels,
  getSceneOverlays,
} from './documentarySchema';

const TOPIC_PALETTES = [
  { bg: '#0F172A', card: 'rgba(15, 23, 42, 0.92)', accent: '#38BDF8', secondary: '#10B981', pill: '#0284C7' },
  { bg: '#111827', card: 'rgba(17, 24, 39, 0.92)', accent: '#F59E0B', secondary: '#FB7185', pill: '#D97706' },
  { bg: '#0C1424', card: 'rgba(15, 23, 42, 0.92)', accent: '#A78BFA', secondary: '#34D399', pill: '#7C3AED' },
  { bg: '#091B18', card: 'rgba(10, 31, 27, 0.92)', accent: '#2DD4BF', secondary: '#38BDF8', pill: '#0D9488' },
] as const;

export function buildExpandedImageQueries(scene: DocumentaryScene, topic?: string): string[] {
  const rawCandidates = [
    scene.imageQuery,
    scene.archivalPhotoData?.imageQuery,
    scene.documentZoomData?.imageQuery,
    scene.customCompositionData?.imageQuery,
    scene.title,
    topic,
  ]
    .map((s) => String(s || '').trim())
    .filter(Boolean);

  const unique: string[] = [];
  const seen = new Set<string>();
  const push = (q: string) => {
    const clean = q
      .replace(/["'`()[\]{}]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (clean.length < 3) return;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(clean);
    }
  };

  for (const cand of rawCandidates) {
    push(cand);
    const shortWords = cand.split(/\s+/).slice(0, 4).join(' ');
    if (shortWords) push(shortWords);
  }
  return unique;
}

function extractKeyClauses(narration: string, maxItems = 3): string[] {
  const clean = String(narration || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const parts = clean
    .split(/(?<=[.!?。！？;；])\s*|[,、]\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 6);
  if (parts.length === 0) return [clean.slice(0, 72)];
  return parts.slice(0, maxItems).map((p) => (p.length > 68 ? `${p.slice(0, 65).trim()}…` : p));
}

function extractHighlightToken(scene: DocumentaryScene): string | null {
  const joined = `${scene.title} ${scene.narration}`;
  const numMatch = joined.match(/\b\d[\d.,/%°+\-–]{0,14}(?:\s?(?:%|km|m|kg|g|ms|s|Hz|AU|℃|°C|°F|năm|thế kỷ|triệu|tỷ|年|億|万|％))?/u);
  if (numMatch) return numMatch[0].trim();
  return null;
}

export function isFallbackGeneratedPlateUrl(url?: string): boolean {
  if (!url) return false;
  return /\/plate-[a-z0-9-]+\.svg(?:$|\?)/i.test(url);
}

/**
 * Generates vibrant, scene-specific vector primitives and overlays so any scene
 * missing an external photo is genuinely illustrated and animated instead of showing an empty plate.
 */
export function buildAutoIllustrationForScene(
  scene: DocumentaryScene,
  options: {
    language: DocumentaryLanguage;
    aspectRatio: DocumentaryAspectRatio;
    sceneIndex: number;
    hasRealExternalImage?: boolean;
    forceRegenerate?: boolean;
    cycleSeed?: number;
  },
): DocumentaryScene {
  const seed = options.cycleSeed || 0;
  const palette = TOPIC_PALETTES[(options.sceneIndex + seed) % TOPIC_PALETTES.length];
  const layoutVariant = (options.sceneIndex + seed) % 3;
  const L = getDocumentaryTemplateFallbackLabels(options.language);
  const clauses = extractKeyClauses(scene.narration, 3);
  const metricToken = extractHighlightToken(scene);
  const existingOverlays = options.forceRegenerate ? [] : getSceneOverlays(scene);
  const existingPrimitives = options.forceRegenerate
    ? []
    : Array.isArray(scene.customPrimitives)
      ? scene.customPrimitives
      : [];
  const isCompact = options.aspectRatio !== '16:9';

  const cleanImageUrl = isFallbackGeneratedPlateUrl(scene.imageUrl) ? undefined : scene.imageUrl;
  const cleanArchUrl = isFallbackGeneratedPlateUrl(scene.archivalPhotoData?.imageUrl)
    ? undefined
    : scene.archivalPhotoData?.imageUrl;
  const cleanCustomUrl = isFallbackGeneratedPlateUrl(scene.customCompositionData?.imageUrl)
    ? undefined
    : scene.customCompositionData?.imageUrl;

  const hasUsablePhoto = Boolean(
    options.hasRealExternalImage || scene.videoUrl || cleanImageUrl || cleanArchUrl || cleanCustomUrl,
  );

  // If the scene already has a real photo/video, enrich it lightly with callouts/overlays without wiping media
  if (hasUsablePhoto) {
    const overlayVariants = ['css-bento-stats', 'bs-alert-tip', 'css-roadmap-steps'] as const;
    const nextOverlays: DocumentaryComponentOverlay[] =
      existingOverlays.length > 0 || scene.denseVisualContent
        ? existingOverlays
        : [
            {
              variant: metricToken && layoutVariant === 0 ? 'css-bento-stats' : overlayVariants[layoutVariant],
              title: scene.title,
              subtitle: clauses[0] || scene.visualBrief,
              badge: metricToken || L.scenePrefix.toUpperCase(),
              items: clauses.slice(0, 3),
              accentColor: palette.accent,
              progressPercent: layoutVariant === 1 ? 84 : undefined,
              placement: options.aspectRatio === '16:9' ? (layoutVariant === 2 ? 'left' : 'right') : 'bottom',
              layerOrder: 2,
              animation: { entrance: layoutVariant === 2 ? 'slide-right' : 'slide-left', enterAt: 0.08 },
            },
          ];

    const nextCallouts: DocumentaryFocusCallout[] =
      Array.isArray(scene.focusCallouts) && scene.focusCallouts.length > 0 && !options.forceRegenerate
        ? scene.focusCallouts
        : scene.denseVisualContent || options.forceRegenerate
          ? [
              {
                id: `auto-callout-${scene.index}-${seed + 1}`,
                shape: layoutVariant === 1 ? 'rect' : 'circle',
                x: layoutVariant === 1 ? 42 : layoutVariant === 2 ? 60 : 50,
                y: layoutVariant === 1 ? 42 : 46,
                ...(layoutVariant === 1 ? { w: 28, h: 20 } : { r: 12 }),
                label: metricToken || scene.title.slice(0, 26),
                color: palette.accent,
                enterAt: 0.12,
                exitAt: 0.94,
              },
            ]
          : scene.focusCallouts || [];

    return ensureTemplatePayloadDefaults(
      {
        ...scene,
        imageUrl: cleanImageUrl,
        archivalPhotoData: scene.archivalPhotoData
          ? { ...scene.archivalPhotoData, imageUrl: cleanArchUrl }
          : undefined,
        customCompositionData: scene.customCompositionData
          ? { ...scene.customCompositionData, imageUrl: cleanCustomUrl }
          : undefined,
        ...(nextCallouts.length > 0 ? { focusCallouts: nextCallouts } : {}),
        componentOverlay: undefined,
        componentOverlays: nextOverlays.length > 0 ? nextOverlays : undefined,
      },
      options.sceneIndex,
      options.language,
    );
  }

  // Scene has NO usable real photo/video -> build rich animated visual illustration components
  const badgeText = (metricToken || `${L.scenePrefix} ${String(options.sceneIndex + 1).padStart(2, '0')}`).toUpperCase();
  const synthesizedPrimitives: DocumentaryCustomPrimitive[] =
    existingPrimitives.length > 0
      ? existingPrimitives
      : isCompact
        ? [
            {
              id: `auto-pill-${options.sceneIndex}-1`,
              shape: 'badge',
              coordSystem: 'percent',
              x: 6,
              y: 6,
              fill: palette.pill,
              text: badgeText.slice(0, 24),
              fontSize: 18,
              layerOrder: 1,
              animation: { entrance: 'slide-down', enterAt: 0.04 },
            },
            {
              id: `auto-hero-${options.sceneIndex}-2`,
              shape: 'card',
              coordSystem: 'percent',
              x: 6,
              y: 16,
              w: 88,
              h: 42,
              fill: palette.card,
              stroke: palette.accent,
              text: scene.title,
              subText: clauses[0] || scene.visualBrief || scene.narration.slice(0, 120),
              fontSize: 28,
              align: layoutVariant === 2 ? 'center' : 'left',
              maxLines: 2,
              layerOrder: 2,
              animation: { entrance: 'slide-up', enterAt: 0.08 },
            },
            ...(layoutVariant === 1
              ? [
                  {
                    id: `auto-prog-${options.sceneIndex}-3`,
                    shape: 'progress' as const,
                    coordSystem: 'percent' as const,
                    x: 6,
                    y: 65,
                    w: 88,
                    h: 10,
                    fill: palette.secondary,
                    text: clauses[1] || scene.visualBrief || scene.title,
                    progressPercent: 82,
                    fontSize: 20,
                    layerOrder: 3,
                    animation: { entrance: 'slide-right' as const, enterAt: 0.16 },
                  },
                ]
              : clauses[1]
                ? [
                    {
                      id: `auto-detail-${options.sceneIndex}-3`,
                      shape: 'card' as const,
                      coordSystem: 'percent' as const,
                      x: 6,
                      y: 63,
                      w: 88,
                      h: 28,
                      fill: 'rgba(30, 41, 59, 0.88)',
                      stroke: palette.secondary,
                      text: clauses[1],
                      subText: clauses[2] || '',
                      fontSize: 21,
                      align: 'left' as const,
                      maxLines: 2,
                      layerOrder: 3,
                      animation: { entrance: 'fade' as const, enterAt: 0.18 },
                    },
                  ]
                : []),
          ]
        : layoutVariant === 1
          ? [
              {
                id: `auto-pill-${options.sceneIndex}-1`,
                shape: 'badge',
                coordSystem: 'percent',
                x: 5,
                y: 7,
                fill: palette.pill,
                text: badgeText.slice(0, 26),
                fontSize: 19,
                layerOrder: 1,
                animation: { entrance: 'scale-pop', enterAt: 0.04 },
              },
              {
                id: `auto-circle-${options.sceneIndex}-2`,
                shape: 'circle',
                coordSystem: 'percent',
                x: 19,
                y: 44,
                r: 13,
                fill: palette.card,
                stroke: palette.accent,
                lineWidth: 4,
                text: (metricToken || `${options.sceneIndex + 1}`).slice(0, 10),
                textColor: '#F8FAFC',
                fontSize: 28,
                layerOrder: 2,
                animation: { entrance: 'scale-pop', enterAt: 0.08 },
              },
              {
                id: `auto-hero-${options.sceneIndex}-3`,
                shape: 'card',
                coordSystem: 'percent',
                x: 35,
                y: 18,
                w: 58,
                h: 44,
                fill: palette.card,
                stroke: palette.accent,
                text: scene.title,
                subText: clauses[0] || scene.visualBrief || scene.narration.slice(0, 130),
                fontSize: 28,
                align: 'left',
                maxLines: 2,
                layerOrder: 3,
                animation: { entrance: 'slide-left', enterAt: 0.1 },
              },
              {
                id: `auto-prog-${options.sceneIndex}-4`,
                shape: 'progress',
                coordSystem: 'percent',
                x: 35,
                y: 70,
                w: 58,
                h: 10,
                fill: palette.secondary,
                text: clauses[1] || scene.visualBrief || scene.title,
                progressPercent: 85,
                fontSize: 20,
                layerOrder: 4,
                animation: { entrance: 'slide-up', enterAt: 0.2 },
              },
            ]
          : [
              {
                id: `auto-pill-${options.sceneIndex}-1`,
                shape: 'badge',
                coordSystem: 'percent',
                x: 5,
                y: 7,
                fill: palette.pill,
                text: badgeText.slice(0, 26),
                fontSize: 19,
                layerOrder: 1,
                animation: { entrance: 'slide-down', enterAt: 0.04 },
              },
              {
                id: `auto-hero-${options.sceneIndex}-2`,
                shape: 'card',
                coordSystem: 'percent',
                x: 5,
                y: 18,
                w: 58,
                h: 44,
                fill: palette.card,
                stroke: palette.accent,
                text: scene.title,
                subText: clauses[0] || scene.visualBrief || scene.narration.slice(0, 130),
                fontSize: 30,
                align: layoutVariant === 2 ? 'center' : 'left',
                maxLines: 2,
                layerOrder: 2,
                animation: { entrance: 'slide-up', enterAt: 0.08 },
              },
              {
                id: `auto-arrow-${options.sceneIndex}-3`,
                shape: 'arrow',
                coordSystem: 'percent',
                x: 65,
                y: 40,
                x2: 73,
                y2: 40,
                stroke: palette.secondary,
                lineWidth: 5,
                layerOrder: 3,
                animation: { entrance: 'draw', enterAt: 0.16 },
              },
              {
                id: `auto-insight-${options.sceneIndex}-4`,
                shape: 'card',
                coordSystem: 'percent',
                x: 5,
                y: 67,
                w: 58,
                h: 24,
                fill: 'rgba(30, 41, 59, 0.88)',
                stroke: palette.secondary,
                text: clauses[1] || scene.visualBrief,
                subText: clauses[2] || '',
                fontSize: 21,
                align: 'left',
                maxLines: 2,
                layerOrder: 4,
                animation: { entrance: 'slide-right', enterAt: 0.2 },
              },
            ];

  const synthesizedOverlays: DocumentaryComponentOverlay[] =
    existingOverlays.length > 0
      ? existingOverlays
      : [
          {
            variant: layoutVariant === 2 ? 'css-bento-stats' : clauses.length >= 2 ? 'css-roadmap-steps' : 'bs-card-header',
            title: scene.title,
            subtitle: metricToken ? `${metricToken} · ${clauses[0] || ''}`.trim() : clauses[0],
            badge: badgeText,
            items: clauses.length > 0 ? clauses : [scene.visualBrief || scene.title],
            accentColor: palette.accent,
            progressPercent: 78,
            placement: isCompact ? 'bottom' : 'right',
            layerOrder: 5,
            animation: { entrance: 'slide-left', enterAt: 0.14 },
          },
        ];

  const upgradeToCustom =
    Boolean(options.forceRegenerate) ||
    scene.templateId === 'archival-photo' ||
    scene.templateId === 'document-zoom' ||
    scene.templateId === 'custom-composition';

  return ensureTemplatePayloadDefaults(
    {
      ...scene,
      templateId: upgradeToCustom ? 'custom-composition' : scene.templateId,
      imageUrl: undefined,
      assetId: undefined,
      assetPath: undefined,
      denseVisualContent: false,
      imageFit: undefined,
      archivalPhotoData:
        !upgradeToCustom && scene.archivalPhotoData
          ? { ...scene.archivalPhotoData, imageUrl: undefined, assetId: undefined, assetPath: undefined }
          : undefined,
      documentZoomData:
        !upgradeToCustom && scene.documentZoomData
          ? { ...scene.documentZoomData, imageUrl: undefined, assetId: undefined, assetPath: undefined }
          : undefined,
      customCompositionData: upgradeToCustom
        ? {
            heading: scene.customCompositionData?.heading || scene.title,
            subheading:
              scene.customCompositionData?.subheading ||
              clauses[0] ||
              scene.visualBrief,
            backgroundColor: options.forceRegenerate
              ? palette.bg
              : scene.customCompositionData?.backgroundColor || palette.bg,
            accentColor: options.forceRegenerate
              ? palette.accent
              : scene.customCompositionData?.accentColor || palette.accent,
            imageQuery: scene.imageQuery,
            imagePrompt: scene.imagePrompt,
          }
        : scene.customCompositionData,
      customPrimitives: synthesizedPrimitives,
      componentOverlay: undefined,
      componentOverlays: synthesizedOverlays,
    },
    options.sceneIndex,
    options.language,
  );
}

export function autoIllustrateStoryboardScenes(
  storyboard: DocumentaryStoryboard,
  options?: {
    targetSceneIds?: Set<string>;
    resolvedAssetsBySceneId?: Record<string, string>;
    forceRegenerate?: boolean;
    cycleSeed?: number;
  },
): {
  storyboard: DocumentaryStoryboard;
  updatedSceneIds: string[];
  cleanedAssetsBySceneId: Record<string, string>;
} {
  const assetMap = { ...(options?.resolvedAssetsBySceneId || {}) };
  const targetIds = options?.targetSceneIds;
  const updatedSceneIds: string[] = [];

  const nextScenes = storyboard.scenes.map((scene, idx) => {
    const resolvedUrl = assetMap[scene.id];
    const hasRealExternal =
      Boolean(resolvedUrl && !isFallbackGeneratedPlateUrl(resolvedUrl)) ||
      Boolean(scene.imageUrl && !isFallbackGeneratedPlateUrl(scene.imageUrl)) ||
      Boolean(scene.archivalPhotoData?.imageUrl && !isFallbackGeneratedPlateUrl(scene.archivalPhotoData.imageUrl)) ||
      Boolean(scene.videoUrl);

    const shouldIllustrate = targetIds
      ? targetIds.has(scene.id)
      : options?.forceRegenerate || !hasRealExternal || isFallbackGeneratedPlateUrl(resolvedUrl);

    if (!shouldIllustrate) return scene;

    if (resolvedUrl && isFallbackGeneratedPlateUrl(resolvedUrl)) {
      delete assetMap[scene.id];
    }

    updatedSceneIds.push(scene.id);
    return buildAutoIllustrationForScene(scene, {
      language: storyboard.language,
      aspectRatio: storyboard.aspectRatio,
      sceneIndex: idx,
      hasRealExternalImage: hasRealExternal,
      forceRegenerate: options?.forceRegenerate,
      cycleSeed: options?.cycleSeed,
    });
  });

  return {
    storyboard: {
      ...storyboard,
      scenes: nextScenes,
    },
    updatedSceneIds,
    cleanedAssetsBySceneId: assetMap,
  };
}
