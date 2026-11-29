import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  assignFullVideoSegmentsToScenes,
  computeSyncedVideoSeekSec,
  createStarterDocumentaryStoryboard,
  DOCUMENTARY_LANGUAGE_LIST,
  DocumentaryTemplateId,
  ensureTemplatePayloadDefaults,
  normalizeDocumentaryLanguage,
  recalculateDocumentaryTiming,
  validateDocumentaryStoryboard,
} from '../documentarySchema.ts';
import {
  buildDocumentaryRepairPrompt,
  buildDocumentaryStoryboardPrompt,
  buildPowerPointJsonVideoPrompt,
  computeDocumentaryPromptTargets,
  parseAndValidateDocumentaryJson,
} from '../documentaryPromptBuilder.ts';
import {
  computeNarrationCaptionBox,
  computeSceneLayoutRegions,
  DocumentaryOutroSvg,
  DocumentarySceneSvg,
  DocumentaryWatermarkSvg,
  getDocumentaryDimensions,
  getDocumentZoomSafeLayout,
  safeSvgId,
  SceneRegionRect,
  wrapSvgLines,
} from '../../components/documentary/DocumentarySvgTemplates.tsx';
import { parsePptxArchiveEntries } from '../pptxOoxmlParser.ts';
import { computeDocumentaryTotalFrames } from '../../components/documentary/DocumentaryComposition.tsx';
import { RESOLUTION_OPTIONS } from '../mp4Config.ts';
import { resolveDocumentaryExportSize } from '../documentaryExporter.ts';
import {
  concatPcmWavBuffers,
  ensureVoiceGenderLabel,
  formatVoicevoxVoiceLabel,
  getSamplePreviewText,
  groupVoicesByGender,
  parseWavDurationSec,
  sortVoicesByGender,
  splitVoicevoxTextChunks,
  VOICEVOX_DEFAULT_VOICES,
} from '../voicevoxHelper.ts';
import { buildZipArchive, extractFilesFromZipArchive } from '../../utils/zipBuilder.ts';
import {
  findMissingMediaScenes,
  importDocumentaryZipEntries,
  resolveExistingAssetsForStoryboard,
} from '../documentaryZipImporter.ts';
import {
  autoIllustrateStoryboardScenes,
  buildExpandedImageQueries,
} from '../documentaryAutoIllustrate.ts';
import {
  buildDocumentaryCaptionChunks,
  buildSynchronizedCaptionTimings,
  resolveActiveCaptionTextAtTime,
} from '../documentaryCaptionSync.ts';
import {
  addCalloutToScene,
  addOverlayToScene,
  addPrimitiveToScene,
  moveTargetByDeltaPercent,
  resizeOrScaleTarget,
} from '../documentaryEditorMath.ts';

test('validateDocumentaryStoryboard validates Japanese starter storyboard across all 6 templates and preserves videoUrl', () => {
  const starter = createStarterDocumentaryStoryboard('16:9');
  assert.equal(starter.language, 'ja');
  const withVideo = {
    ...starter,
    scenes: starter.scenes.map((s, idx) =>
      idx === 1 ? { ...s, videoUrl: '/api/documentary/asset/sample.mp4' } : s,
    ),
  };
  const res = validateDocumentaryStoryboard(withVideo, '16:9');
  assert.equal(res.valid, true);
  assert.equal(res.errors.length, 0);
  assert.ok(res.storyboard);
  assert.equal(res.storyboard.language, 'ja');
  assert.equal(res.storyboard.scenes.length, 6);
  assert.equal(res.storyboard.scenes[1].videoUrl, '/api/documentary/asset/sample.mp4');

  const templates = new Set(res.storyboard.scenes.map((s) => s.templateId));
  const expected: DocumentaryTemplateId[] = [
    'chapter-card',
    'archival-photo',
    'document-zoom',
    'quote-card',
    'timeline-comparison',
    'schematic-diagram',
  ];
  for (const t of expected) {
    assert.equal(templates.has(t), true, `Missing template ${t}`);
  }
});

test('Documentary language helpers support ja default and 8 languages', () => {
  assert.equal(normalizeDocumentaryLanguage(undefined), 'ja');
  assert.equal(normalizeDocumentaryLanguage('de'), 'de');
  assert.equal(normalizeDocumentaryLanguage('unknown'), 'ja');
  assert.equal(DOCUMENTARY_LANGUAGE_LIST.length, 8);
});

test('validateDocumentaryStoryboard rejects invalid templateId and empty scenes', () => {
  const bad = validateDocumentaryStoryboard({
    title: 'Test',
    scenes: [
      {
        id: 's1',
        templateId: 'unknown-template',
        title: 'Scene 1',
        narration: 'Sample narration text.',
      },
    ],
  });
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.some((e) => e.includes('templateId')));

  const empty = validateDocumentaryStoryboard({ title: 'Empty', scenes: [] });
  assert.equal(empty.valid, false);
  assert.ok(empty.errors.some((e) => e.includes('$.scenes')));
});

test('recalculateDocumentaryTiming uses actualAudioDurationSec and Japanese CJK estimates', () => {
  const starter = createStarterDocumentaryStoryboard('9:16');
  const updated = starter.scenes.map((s, idx) => ({
    ...s,
    actualAudioDurationSec: idx === 0 ? 11.5 : 5.0,
  }));
  const timed = recalculateDocumentaryTiming(updated, 'ja');
  assert.equal(timed.scenes[0].startSec, 0);
  assert.equal(timed.scenes[0].endSec, 11.5);
  assert.equal(timed.scenes[1].startSec, 11.5);
  assert.equal(timed.scenes[1].endSec, 16.5);
  assert.equal(timed.totalDurationSec, Number((11.5 + 5 * 5).toFixed(2)));
});

test('wrapSvgLines cleanly wraps continuous Japanese sentences without ASCII spaces', () => {
  const jaSentence =
    '1977年に打ち上げられたボイジャー1号は人類史上最も遠い恒星間空間へ到達した探査機です。';
  const wrapped = wrapSvgLines(jaSentence, 28, 4);
  assert.ok(wrapped.length >= 2 && wrapped.length <= 4);
  assert.ok(wrapped[0].length < jaSentence.length);
});

test('getDocumentZoomSafeLayout enforces generous inner margins so zoom never clips left edge', () => {
  for (const aspect of ['16:9', '9:16'] as const) {
    const layout = getDocumentZoomSafeLayout(aspect);
    assert.ok(
      layout.minInnerLeftMarginPx >= 60,
      `Expected >= 60px inner margin for ${aspect}, got ${layout.minInnerLeftMarginPx}`,
    );
    assert.ok(layout.maxZoomScale <= 1.05);
  }
});

test('DocumentarySceneSvg renders valid SVG markup for all 6 templates, componentOverlay, and hasVideoBackdrop', () => {
  for (const aspect of ['16:9', '9:16'] as const) {
    const starter = createStarterDocumentaryStoryboard(aspect);
    for (const scene of starter.scenes) {
      const markup = renderToStaticMarkup(
        React.createElement(DocumentarySceneSvg, {
          scene,
          localFrame: 45,
          durationFrames: 180,
          fps: 30,
          aspectRatio: aspect,
          showNarrationCaption: true,
        }),
      );
      assert.ok(markup.startsWith('<svg'), `Expected <svg> root for ${scene.templateId}`);
      assert.ok(markup.includes(aspect === '9:16' ? '0 0 1080 1920' : '0 0 1920 1080'));
    }
  }

  const starter = createStarterDocumentaryStoryboard('16:9');
  const archivalWithVideo = renderToStaticMarkup(
    React.createElement(DocumentarySceneSvg, {
      scene: starter.scenes[1],
      localFrame: 30,
      durationFrames: 180,
      fps: 30,
      aspectRatio: '16:9',
      hasVideoBackdrop: true,
    }),
  );
  assert.ok(archivalWithVideo.includes('background:transparent'));

  const withOverlay = renderToStaticMarkup(
    React.createElement(DocumentarySceneSvg, {
      scene: {
        ...starter.scenes[2],
        componentOverlay: {
          variant: 'css-bento-stats',
          title: 'Key Telemetry',
          subtitle: 'Interstellar probe parameters',
          badge: 'BOOTSTRAP BENTO',
          items: ['1977 Launch', '163 AU Distance', '24B km'],
          progressPercent: 84,
          placement: 'bottom-right',
        },
      },
      localFrame: 90,
      durationFrames: 180,
      fps: 30,
      aspectRatio: '16:9',
    }),
  );
  assert.ok(withOverlay.includes('Key Telemetry'));
  assert.ok(withOverlay.includes('BOOTSTRAP BENTO'));
  assert.ok(withOverlay.includes('84%'));
});

test('buildDocumentaryStoryboardPrompt embeds source, autonomous empty-topic directive, Bootstrap/CSS catalog, and up to 60-min target', () => {
  const promptWithTopic = buildDocumentaryStoryboardPrompt({
    topicOrSource: 'Con đường tơ lụa cổ đại từ Trường An tới Địa Trung Hải',
    language: 'vi',
    aspectRatio: '9:16',
    targetDurationMinutes: 1.5,
  });

  assert.ok(promptWithTopic.includes('Con đường tơ lụa cổ đại'));
  assert.ok(promptWithTopic.includes('"aspectRatio": "9:16"'));
  assert.ok(promptWithTopic.includes('"language": "vi"'));
  assert.ok(promptWithTopic.includes('STRICT JSON OUTPUT CONTRACT'));
  assert.ok(promptWithTopic.includes('componentOverlay'));
  assert.ok(promptWithTopic.includes('bs-card-header'));
  assert.ok(promptWithTopic.includes('css-bento-stats'));
  for (const tid of [
    'chapter-card',
    'archival-photo',
    'document-zoom',
    'quote-card',
    'timeline-comparison',
    'schematic-diagram',
  ]) {
    assert.ok(promptWithTopic.includes(tid), `Prompt missing template rule ${tid}`);
  }

  const autoLongPrompt = buildDocumentaryStoryboardPrompt({
    topicOrSource: '',
    language: 'ja',
    aspectRatio: '16:9',
    targetDurationMinutes: 60,
  });
  const longTargets = computeDocumentaryPromptTargets(60);
  assert.equal(longTargets.targetSec, 3600);
  assert.ok(longTargets.targetScenes >= 100 && longTargets.targetScenes <= 240);
  assert.ok(autoLongPrompt.includes('<<<AUTONOMOUS_TOPIC_DIRECTIVE>>>'));
  assert.ok(autoLongPrompt.includes('"language": "ja"'));
  assert.ok(autoLongPrompt.includes('60 minutes'));
  assert.ok(
    autoLongPrompt.includes('merely suggestive orientation examples') ||
      autoLongPrompt.includes('NOT mandatory categories'),
  );
  assert.ok(autoLongPrompt.includes('STRICT FACTUAL INTEGRITY'));
  assert.ok(autoLongPrompt.includes('STORY DICTATES LENGTH & STRUCTURE'));
  assert.ok(autoLongPrompt.includes('STORY-FIRST'));
  assert.ok(autoLongPrompt.includes('ANTI-FORMULA RULE'));
  assert.ok(autoLongPrompt.includes('VISUAL DIVERSITY'));
  assert.ok(autoLongPrompt.includes('SURPRISE & CURIOSITY'));
  assert.ok(autoLongPrompt.includes('CREATIVE VISUAL DIRECTION'));
  assert.ok(autoLongPrompt.includes('CONTENT-DRIVEN GRAPHICS'));
  assert.ok(autoLongPrompt.includes('LESS UI, MORE DOCUMENTARY'));
  assert.ok(autoLongPrompt.includes('FACTUAL STORYTELLING'));
  assert.ok(autoLongPrompt.includes('DOWNLOADABLE ".json" FILE'));
});

test('parseAndValidateDocumentaryJson extracts fenced JSON from Web AI, preserves componentOverlay, and enforces strict payload checks', () => {
  const starter = createStarterDocumentaryStoryboard('16:9');
  starter.scenes[0].componentOverlay = {
    variant: 'bs-alert-tip',
    title: 'Historical Turning Point',
    badge: 'FACT',
    items: ['1977', 'Deep Space'],
    placement: 'bottom-right',
  };
  const wrapped = `Dưới đây là JSON storyboard chuẩn:\n\`\`\`json\n${JSON.stringify(starter, null, 2)}\n\`\`\`\nChúc bạn render thành công!`;

  const okRes = parseAndValidateDocumentaryJson(wrapped, {
    fallbackAspectRatio: '16:9',
    strictPayloads: true,
  });
  assert.equal(okRes.valid, true);
  assert.equal(okRes.extractedFromFences, true);
  assert.equal(okRes.storyboard?.scenes.length, 6);
  assert.equal(okRes.storyboard?.scenes[0].componentOverlay?.variant, 'bs-alert-tip');

  const brokenJson = JSON.stringify({
    version: '1.0',
    title: 'Broken Doc',
    subtitle: 'Sub',
    language: 'ja',
    aspectRatio: '16:9',
    scenes: [
      {
        id: 'dup-id',
        templateId: 'chapter-card',
        title: 'Missing chapterData',
        narration: '冒頭のナレーション。',
      },
      {
        id: 'dup-id',
        templateId: 'schematic-diagram',
        title: 'Bad Schematic',
        narration: '接続図の解説。',
        schematicDiagramData: {
          heading: '図解',
          nodes: [
            { id: 'a', label: 'Node A', x: 2, y: 50 },
            { id: 'b', label: 'Node B', x: 80, y: 50 },
          ],
          edges: [{ from: 'a', to: 'missing-node', label: 'Err' }],
        },
      },
    ],
  });

  const badRes = parseAndValidateDocumentaryJson(brokenJson, { strictPayloads: true });
  assert.equal(badRes.valid, false);
  assert.ok(badRes.errors.some((e) => e.includes('chapterData')));
  assert.ok(badRes.errors.some((e) => e.includes('trùng lặp id')));
  assert.ok(badRes.errors.some((e) => e.includes('tọa độ x')));
  assert.ok(badRes.errors.some((e) => e.includes('không khớp node.id')));

  const repairPrompt = buildDocumentaryRepairPrompt(brokenJson, badRes.errors, '16:9', 'ja');
  assert.ok(repairPrompt.includes('VALIDATION ERRORS TO FIX'));
  assert.ok(repairPrompt.includes('chapterData'));
});

function createSyntheticPcmWav(sampleRate: number, pcmByteCount: number): Uint8Array {
  const bytes = new Uint8Array(44 + pcmByteCount);
  const view = new DataView(bytes.buffer);
  const write = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) bytes[off + i] = s.charCodeAt(i);
  };
  write(0, 'RIFF');
  view.setUint32(4, 36 + pcmByteCount, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, pcmByteCount, true);
  return bytes;
}

test('voicevoxHelper formats [Nữ]/[Nam] labels, splits long text, and merges WAV buffers accurately', () => {
  for (const v of VOICEVOX_DEFAULT_VOICES) {
    assert.match(v.label, /^\[(Nữ|Nam)\]\s/);
  }
  assert.equal(formatVoicevoxVoiceLabel('ずんだもん', 'ノーマル', 3), '[Nữ] ずんだもん (ノーマル · ID 3)');
  assert.equal(formatVoicevoxVoiceLabel('玄野武宏', 'ノーマル', 11), '[Nam] 玄野武宏 (ノーマル · ID 11)');
  assert.equal(ensureVoiceGenderLabel('Nanami (Tiếng Nhật · Nữ)'), '[Nữ] Nanami (Tiếng Nhật · Nữ)');
  assert.equal(ensureVoiceGenderLabel('Keita (Tiếng Nhật · Nam)'), '[Nam] Keita (Tiếng Nhật · Nam)');

  const longJa = 'これはテスト文です。'.repeat(25);
  const chunks = splitVoicevoxTextChunks(longJa, 120);
  assert.ok(chunks.length >= 2);
  assert.ok(chunks.every((c) => c.length <= 120));

  const wav1 = createSyntheticPcmWav(24000, 48000); // 1.0s
  const wav2 = createSyntheticPcmWav(24000, 24000); // 0.5s
  const merged = concatPcmWavBuffers([wav1, wav2]);
  assert.equal(merged.wavBytes.byteLength, 44 + 72000);
  assert.equal(merged.durationSec, 1.5);
  assert.equal(parseWavDurationSec(merged.wavBytes), 1.5);

  assert.ok(getSamplePreviewText('ja').includes('こんにちは'));
  assert.ok(getSamplePreviewText('vi').includes('Xin chào'));
});

function rectsIntersect(a: SceneRegionRect, b: SceneRegionRect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

test('computeSceneLayoutRegions guarantees zero bounding-box overlaps across all 4 aspect ratios and 1-4 overlays', () => {
  const aspects = ['16:9', '9:16', '1:1', '4:5'] as const;
  for (const aspect of aspects) {
    const dims = getDocumentaryDimensions(aspect);
    assert.ok(dims.width > 0 && dims.height > 0);
    const zoomLayout = getDocumentZoomSafeLayout(aspect);
    assert.ok(zoomLayout.minInnerLeftMarginPx >= 48);

    for (const overlayCount of [1, 2, 3, 4]) {
      const { primaryRect, overlayRects } = computeSceneLayoutRegions(aspect, overlayCount, 'auto');
      assert.equal(overlayRects.length, overlayCount);
      assert.ok(primaryRect.w > 200 && primaryRect.h > 200, `Primary too small on ${aspect}`);

      for (let i = 0; i < overlayRects.length; i++) {
        assert.equal(
          rectsIntersect(primaryRect, overlayRects[i]),
          false,
          `primaryRect overlapped overlayRect[${i}] on ${aspect} (count=${overlayCount})`,
        );
        for (let j = i + 1; j < overlayRects.length; j++) {
          assert.equal(
            rectsIntersect(overlayRects[i], overlayRects[j]),
            false,
            `overlayRect[${i}] overlapped overlayRect[${j}] on ${aspect} (count=${overlayCount})`,
          );
        }
      }
    }
  }
});

test('DocumentarySceneSvg renders responsive SVGs across 1:1 and 4:5 plus custom-composition with customPrimitives and multiple componentOverlays', () => {
  const starter = createStarterDocumentaryStoryboard('1:1');
  for (const aspect of ['1:1', '4:5'] as const) {
    const expectedDims = aspect === '1:1' ? '0 0 1080 1080' : '0 0 1080 1350';
    const customScene = {
      ...starter.scenes[0],
      id: 'custom-scene-1',
      templateId: 'custom-composition' as const,
      title: 'Solar Probe Telemetry',
      narration: 'Tàu thăm dò tiến sát vành nhật hoa.',
      customCompositionData: {
        heading: 'Parker Solar Probe',
        subheading: '6.1M km perihelion',
        accentColor: '#38BDF8',
      },
      customPrimitives: [
        {
          id: 'p1',
          shape: 'card' as const,
          coordSystem: 'percent' as const,
          x: 8,
          y: 12,
          w: 44,
          h: 34,
          text: 'Corona Temp',
          subText: '1,377°C Shield',
          layerOrder: 1,
          animation: { entrance: 'slide-up' as const, enterAt: 0.05, exitAt: 0.95 },
        },
        {
          id: 'p2',
          shape: 'progress' as const,
          coordSystem: 'percent' as const,
          x: 8,
          y: 55,
          w: 44,
          h: 12,
          text: 'Orbit Speed',
          progressPercent: 92,
          layerOrder: 2,
        },
      ],
      componentOverlays: [
        {
          variant: 'bs-progress-panel',
          title: 'Velocity Metric',
          badge: 'BOOTSTRAP 5',
          items: ['692,000 km/h', 'Heat Shield Active'],
          progressPercent: 92,
        },
        {
          variant: 'css-glass-metric',
          title: 'Perihelion Pass',
          badge: 'MODERN CSS',
          items: ['Pass #21', 'Telemetry Nominal'],
        },
      ],
    };

    const markup = renderToStaticMarkup(
      React.createElement(DocumentarySceneSvg, {
        scene: customScene,
        localFrame: 60,
        durationFrames: 180,
        fps: 30,
        aspectRatio: aspect,
        showNarrationCaption: true,
      }),
    );
    assert.ok(markup.startsWith('<svg'));
    assert.ok(markup.includes(expectedDims));
    assert.ok(markup.includes('Parker Solar Probe'));
    assert.ok(markup.includes('Corona Temp'));
    assert.ok(markup.includes('Velocity Metric'));
    assert.ok(markup.includes('Perihelion Pass'));
  }
});

test('validateDocumentaryStoryboard accepts custom-composition + customPrimitives and rejects raw React/JS source code', () => {
  const validCustom = validateDocumentaryStoryboard(
    {
      title: 'Creative Composition',
      language: 'vi',
      aspectRatio: '4:5',
      scenes: [
        {
          id: 'sc-custom',
          templateId: 'custom-composition',
          title: 'Infographic Scene',
          narration: 'Phân tích số liệu trực quan không trùng lặp.',
          customCompositionData: { heading: 'Bản đồ dữ liệu' },
          customPrimitives: [
            { shape: 'badge', x: 10, y: 10, w: 30, h: 10, text: 'DATA 2025' },
          ],
          componentOverlays: [
            { variant: 'bs-card-header', title: 'Ghi chú', items: ['Mục 1'] },
            { variant: 'css-bento-stats', title: 'Chỉ số', items: ['Mục 2'] },
          ],
        },
      ],
    },
    '4:5',
  );
  assert.equal(validCustom.valid, true, validCustom.errors.join('; '));
  assert.equal(validCustom.storyboard?.aspectRatio, '4:5');

  const injectedCode = validateDocumentaryStoryboard({
    title: 'Unsafe Scene',
    scenes: [
      {
        id: 'sc-unsafe',
        templateId: 'custom-composition',
        title: 'Bad Scene',
        narration: 'Contains disallowed code.',
        customPrimitives: [
          {
            shape: 'text',
            x: 10,
            y: 10,
            text: 'const Widget = () => { return <script>alert(1)</script>; }',
          },
        ],
      },
    ],
  });
  assert.equal(injectedCode.valid, false);
  assert.ok(injectedCode.errors.some((e) => e.toLowerCase().includes('react') || e.toLowerCase().includes('javascript')));
});

test('RESOLUTION_OPTIONS and resolveDocumentaryExportSize support 360p, 480p, and 1440p across all 4 aspect ratios', () => {
  const ids = RESOLUTION_OPTIONS.map((r) => r.id);
  for (const required of ['360p', '480p', '540p', '720p', '1080p', '1440p'] as const) {
    assert.ok(ids.includes(required), `Missing resolution option ${required}`);
  }

  assert.deepEqual(resolveDocumentaryExportSize('9:16', '360p'), { width: 360, height: 640 });
  assert.deepEqual(resolveDocumentaryExportSize('16:9', '360p'), { width: 640, height: 360 });
  assert.deepEqual(resolveDocumentaryExportSize('9:16', '480p'), { width: 480, height: 854 });
  assert.deepEqual(resolveDocumentaryExportSize('16:9', '480p'), { width: 854, height: 480 });
  assert.deepEqual(resolveDocumentaryExportSize('16:9', '1440p'), { width: 2560, height: 1440 });
  assert.deepEqual(resolveDocumentaryExportSize('1:1', '1440p'), { width: 1440, height: 1440 });
  assert.deepEqual(resolveDocumentaryExportSize('4:5', '1080p'), { width: 1080, height: 1350 });
});

test('buildDocumentaryStoryboardPrompt and validateDocumentaryStoryboard support 7-stage pipeline with imagePrompt, assetId, and assets[]', () => {
  const prompt = buildDocumentaryStoryboardPrompt({
    topicOrSource: 'Voyager 1 interstellar mission',
    language: 'vi',
    aspectRatio: '16:9',
    targetDurationMinutes: 2,
  });
  assert.ok(prompt.includes('imagePrompt'));
  assert.ok(prompt.includes('imageQuery'));
  assert.ok(prompt.includes('assetId'));
  assert.ok(prompt.includes('ImageGen'));
  assert.ok(prompt.includes('Remotion render'));
  assert.ok(prompt.includes('run out of ImageGen tokens'));
  assert.ok(prompt.includes('Web Search / Image Search'));
  assert.ok(prompt.includes('manual image upload'));
  assert.ok(prompt.includes('Partial "assets/" bundles'));

  const validated = validateDocumentaryStoryboard({
    version: '1.0',
    title: 'Hành trình Voyager',
    subtitle: 'Tài liệu vũ trụ',
    language: 'vi',
    aspectRatio: '16:9',
    assets: [
      {
        id: 'asset-abc123',
        name: 'Voyager Launch',
        url: '/api/documentary/asset/media-abc123.jpg',
        kind: 'image',
        source: 'nasa',
        query: 'Voyager 1 launch NASA',
        imagePrompt: 'Archival 1977 rocket launch at dusk, no text',
        createdAt: 1700000000000,
      },
    ],
    scenes: [
      {
        id: 'sc-1',
        templateId: 'archival-photo',
        title: 'Phóng tàu Voyager',
        narration: 'Tàu thăm dò rời bệ phóng năm 1977.',
        imagePrompt: 'Archival 1977 rocket launch at dusk, no text',
        imageQuery: 'Voyager 1 launch NASA',
        assetId: 'asset-abc123',
        archivalPhotoData: {
          title: 'Voyager Launch',
          caption: 'Cape Canaveral 1977',
          imagePrompt: 'Archival 1977 rocket launch at dusk, no text',
          imageQuery: 'Voyager 1 launch NASA',
          assetId: 'asset-abc123',
        },
      },
    ],
  });
  assert.equal(validated.valid, true, validated.errors.join('; '));
  assert.equal(validated.storyboard?.assets?.length, 1);
  assert.equal(validated.storyboard?.assets?.[0].id, 'asset-abc123');
  assert.equal(validated.storyboard?.scenes[0].assetId, 'asset-abc123');
  assert.equal(
    validated.storyboard?.scenes[0].imagePrompt,
    'Archival 1977 rocket launch at dusk, no text',
  );
});

test('importDocumentaryZipEntries extracts storyboard.json + assets/ from .zip, auto-links assetId/assetPath, and reports missing scenes with imagePrompt/imageQuery', async () => {
  const prompt = buildDocumentaryStoryboardPrompt({
    topicOrSource: 'Deep ocean hydrothermal vents',
    language: 'vi',
    aspectRatio: '16:9',
    targetDurationMinutes: 2,
  });
  assert.ok(prompt.includes('storyboard.json'));
  assert.ok(prompt.includes('assets/'));
  assert.ok(prompt.includes('assetPath'));
  assert.ok(prompt.includes('visualDescription'));

  const bundleJson = {
    version: '1.0',
    title: 'Hệ sinh thái miệng phun thủy nhiệt',
    subtitle: 'Sự sống không cần ánh sáng mặt trời',
    language: 'vi',
    aspectRatio: '16:9',
    assets: [
      {
        id: 'asset-vent-1',
        name: 'vent.png',
        asset_path: 'assets/vent-02.png',
        kind: 'image',
        source: 'imagegen',
        image_prompt: 'Deep ocean hydrothermal vent smoking in abyssal darkness, glowing mineral chimneys, no text',
      },
    ],
    scenes: [
      {
        id: 'scene-01-chapter',
        templateId: 'chapter-card',
        title: 'Chương 1: Đáy đại dương',
        narration: 'Dưới độ sâu hơn hai nghìn mét, không một tia sáng nào chạm tới.',
        chapterData: {
          chapterNumber: 'CHƯƠNG 01',
          eraLabel: 'ABYSSAL ZONE',
          title: 'Đáy đại dương',
          subtitle: 'Thế giới không ánh sáng',
        },
      },
      {
        id: 'scene-02-vent',
        templateId: 'archival-photo',
        title: 'Ống khói đen thủy nhiệt',
        narration: 'Những cột khói giàu khoáng chất phun trào từ vỏ Trái Đất.',
        visual_description: 'Cận cảnh cột thủy nhiệt phun khói đen giữa đáy biển thẳm.',
        image_prompt: 'Deep ocean hydrothermal vent smoking in abyssal darkness, glowing mineral chimneys, no text',
        image_query: 'hydrothermal vent black smoker ocean',
        asset_id: 'asset-vent-1',
        asset_path: 'assets/vent-02.png',
        archivalPhotoData: {
          title: 'Black Smoker Vent',
          caption: 'Miệng phun thủy nhiệt dưới đáy Thái Bình Dương',
        },
      },
      {
        id: 'scene-03-microbe',
        templateId: 'archival-photo',
        title: 'Vi khuẩn hóa tổng hợp',
        narration: 'Vi khuẩn biến đổi hydro sunfua thành năng lượng cho cả chuỗi thức ăn.',
        image_prompt: 'Microscopic fluorescence visual of chemosynthetic deep sea bacteria around mineral pores, no text',
        image_query: 'chemosynthetic bacteria hydrothermal vent',
        archivalPhotoData: {
          title: 'Chemosynthetic Microbes',
          caption: 'Cộng đồng vi sinh vật hóa tổng hợp',
        },
      },
    ],
  };

  // Package inside a nested directory ("doc-package/") to test real-world ZIP wrapping
  const fakePng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 1]);
  const zipBytes = buildZipArchive({
    'doc-package/storyboard.json': JSON.stringify(bundleJson, null, 2),
    'doc-package/assets/vent-02.png': fakePng,
  });
  const extracted = await extractFilesFromZipArchive(zipBytes);

  const imported = await importDocumentaryZipEntries(extracted, {
    fallbackAspectRatio: '16:9',
    uploadMediaFile: async (file) => ({
      id: `srv-${file.name}`,
      name: file.name,
      url: `/api/documentary/asset/${file.name}`,
      kind: 'image',
      mimeType: file.type,
      source: 'upload',
      createdAt: 1700000000000,
    }),
  });

  assert.equal(imported.storyboardEntryName, 'doc-package/storyboard.json');
  assert.equal(imported.matchedCount, 1);
  assert.equal(imported.resolvedUrlsBySceneId['scene-02-vent'], '/api/documentary/asset/vent-02.png');
  assert.equal(imported.storyboard.scenes[1].imageUrl, '/api/documentary/asset/vent-02.png');
  assert.equal(
    imported.storyboard.scenes[1].visualDescription,
    'Cận cảnh cột thủy nhiệt phun khói đen giữa đáy biển thẳm.',
  );

  // Scene 3 had no image in ZIP -> reported in missingMediaItems with ImagePrompt & Query ready to copy/upload
  assert.equal(imported.missingMediaItems.length, 1);
  assert.equal(imported.missingMediaItems[0].sceneId, 'scene-03-microbe');
  assert.equal(imported.missingMediaItems[0].query, 'chemosynthetic bacteria hydrothermal vent');
  assert.ok(imported.missingMediaItems[0].imagePrompt?.includes('chemosynthetic deep sea bacteria'));

  // Standalone JSON asset auto-resolution against existing Studio assets
  const res = resolveExistingAssetsForStoryboard(
    {
      ...imported.storyboard,
      scenes: imported.storyboard.scenes.map((s) =>
        s.id === 'scene-02-vent' ? { ...s, imageUrl: undefined, archivalPhotoData: { ...s.archivalPhotoData!, imageUrl: undefined } } : s,
      ),
    },
    imported.uploadedAssets,
  );
  assert.equal(res.resolvedUrlsBySceneId['scene-02-vent'], '/api/documentary/asset/vent-02.png');
  assert.equal(findMissingMediaScenes(res.storyboard, res.resolvedUrlsBySceneId).length, 1);
});

test('sortVoicesByGender and groupVoicesByGender sort female ([Nữ]) voices before male ([Nam]) voices cleanly', () => {
  const mixed = [
    { id: 'm2', label: '[Nam] Keita (日本語)', lang: 'ja-JP' },
    { id: 'f2', label: '[Nữ] Zundamon', lang: 'ja-JP' },
    { id: 'u1', label: 'Narrator Alpha', lang: 'en-US' },
    { id: 'm1', label: '[Nam] Aoyama', lang: 'ja-JP' },
    { id: 'f1', label: '[Nữ] Anko', lang: 'ja-JP' },
  ];
  const sorted = sortVoicesByGender(mixed);
  assert.deepEqual(
    sorted.map((v) => v.id),
    ['f1', 'f2', 'm1', 'm2', 'u1'],
  );

  const grouped = groupVoicesByGender(mixed);
  assert.deepEqual(grouped.female.map((v) => v.id), ['f1', 'f2']);
  assert.deepEqual(grouped.male.map((v) => v.id), ['m1', 'm2']);
  assert.deepEqual(grouped.other.map((v) => v.id), ['u1']);

  const defaultSorted = sortVoicesByGender(VOICEVOX_DEFAULT_VOICES);
  const firstMaleIdx = defaultSorted.findIndex((v) => v.label.includes('[Nam]'));
  const lastFemaleIdx = defaultSorted.reduce(
    (acc, v, idx) => (v.label.includes('[Nữ]') ? idx : acc),
    -1,
  );
  assert.ok(lastFemaleIdx >= 0 && firstMaleIdx > lastFemaleIdx);
});

test('Japanese storyboard normalization, Web AI prompt, and SVG templates emit zero Vietnamese fallback leaks', () => {
  const viLeakTokens = [
    'CHƯƠNG',
    'Tư liệu lưu trữ',
    'Hồ sơ gốc',
    'TIÊU CHÍ',
    'TRƯỚC ĐÂY',
    'SAU BIẾN ĐỔI',
    'Đầu vào',
    'Trung tâm',
    'Đầu ra',
    'Dữ liệu',
    'Tài liệu lịch sử',
    'NGUỒN TƯ LIỆU',
    'Hồ sơ số',
  ];

  const jaPrompt = buildDocumentaryStoryboardPrompt({
    topicOrSource: '江戸時代の建築技術',
    language: 'ja',
    aspectRatio: '16:9',
    targetDurationMinutes: 2,
  });
  assert.ok(jaPrompt.includes('STRICT LANGUAGE PURITY'));
  assert.ok(jaPrompt.includes('DENSE-TEXT, DIAGRAM & MULTI-DETAIL IMAGE RULE'));
  assert.ok(!jaPrompt.includes('KHÔNG MẶC ĐỊNH'));
  assert.ok(!jaPrompt.includes('[Đạo diễn'));

  const templates: DocumentaryTemplateId[] = [
    'chapter-card',
    'archival-photo',
    'document-zoom',
    'quote-card',
    'timeline-comparison',
    'schematic-diagram',
  ];

  // Test 1: Fallback payloads generated by ensureTemplatePayloadDefaults when payload objects are omitted
  for (let idx = 0; idx < templates.length; idx++) {
    const templateId = templates[idx];
    const normalized = ensureTemplatePayloadDefaults(
      {
        id: `ja-empty-${idx + 1}`,
        templateId,
        title: `第${idx + 1}章 伝統構法`,
        narration: '心柱と呼ばれる中央の柱が地震の揺れを吸収し、建物を守っています。',
      },
      idx,
      'ja',
    );
    const serialized = JSON.stringify(normalized);
    const svg = renderToStaticMarkup(
      React.createElement(DocumentarySceneSvg, {
        scene: normalized,
        localFrame: 20,
        durationFrames: 180,
        fps: 30,
        aspectRatio: '16:9',
        language: 'ja',
        showNarrationCaption: true,
      }),
    );
    for (const viToken of viLeakTokens) {
      assert.ok(
        !serialized.includes(viToken),
        `Normalized scene payload leaked Vietnamese token "${viToken}": ${serialized}`,
      );
      assert.ok(
        !svg.includes(viToken),
        `SVG output for ${templateId} leaked Vietnamese token "${viToken}"`,
      );
    }
  }

  // Test 2: Validated storyboard where optional labels are omitted
  const validMinimalJaJson = JSON.stringify({
    title: '江戸の木造建築',
    subtitle: '五重塔の耐震構造',
    language: 'ja',
    aspectRatio: '16:9',
    scenes: [
      {
        id: 'ja-v-1',
        templateId: 'chapter-card',
        title: '第1章 伝統構法',
        narration: '心柱と呼ばれる中央の柱が地震の揺れを吸収します。',
      },
      {
        id: 'ja-v-2',
        templateId: 'archival-photo',
        title: '五重塔の写真',
        narration: '江戸時代から残る木造塔の姿です。',
      },
      {
        id: 'ja-v-3',
        templateId: 'timeline-comparison',
        title: '構法の比較',
        narration: '従来構法と耐震構法を比較します。',
        timelineComparisonData: {
          mode: 'comparison',
          heading: '構法の比較',
          items: [
            { label: '柔軟性', detail: '柔構造で揺れを逃がす' },
            { label: '耐久性', detail: '数百年維持される' },
          ],
        },
      },
    ],
  });
  const parsed = parseAndValidateDocumentaryJson(validMinimalJaJson, {
    fallbackAspectRatio: '16:9',
    strictPayloads: false,
  });
  assert.equal(parsed.valid, true, parsed.errors.join('; '));
  for (const scene of parsed.storyboard!.scenes) {
    const svg = renderToStaticMarkup(
      React.createElement(DocumentarySceneSvg, {
        scene,
        localFrame: 20,
        durationFrames: 180,
        fps: 30,
        aspectRatio: '16:9',
        language: 'ja',
        showNarrationCaption: true,
      }),
    );
    for (const viToken of viLeakTokens) {
      assert.ok(!svg.includes(viToken), `Validated scene ${scene.id} leaked "${viToken}"`);
    }
  }
});

test('Dense-detail archival scene disables Ken Burns zoom, uses contain (no cropping), suppresses overlapping cards, and renders focusCallouts', () => {
  const denseScene = ensureTemplatePayloadDefaults(
    {
      id: 'dense-blueprint-1',
      templateId: 'archival-photo',
      title: '五重塔の断面図解',
      narration: '図面の上部と中央の心柱に注目してください。',
      denseVisualContent: true,
      imageFit: 'contain',
      imageUrl: '/api/documentary/asset/sample-blueprint.png',
      focusCallouts: [
        {
          id: 'c1',
          shape: 'circle',
          x: 50,
          y: 32,
          r: 12,
          label: '心柱',
          color: '#F59E0B',
        },
        {
          id: 'c2',
          shape: 'arrow',
          fromX: 18,
          fromY: 75,
          x: 42,
          y: 58,
          label: '免震構造',
          color: '#38BDF8',
        },
      ],
      componentOverlays: [
        {
          variant: 'bs-card-callout',
          title: 'SHOULD_NOT_COVER_DENSE_IMAGE',
          subtitle: 'Hidden overlay',
        },
      ],
      archivalPhotoData: {
        title: 'ON_PHOTO_TITLE_HIDDEN',
        caption: '断面図の詳細',
        yearLabel: '1880年',
        kenBurnsDirection: 'zoom-in',
        sepiaTone: true,
      },
    },
    0,
    'ja',
  );

  const svg = renderToStaticMarkup(
    React.createElement(DocumentarySceneSvg, {
      scene: denseScene,
      localFrame: 45,
      durationFrames: 180,
      fps: 30,
      aspectRatio: '16:9',
      language: 'ja',
      resolvedImageUrl: '/api/documentary/asset/sample-blueprint.png',
      showNarrationCaption: true,
    }),
  );

  assert.ok(svg.includes('preserveAspectRatio="xMidYMid meet"'), 'Dense image must use contain (xMidYMid meet)');
  assert.ok(!svg.includes('scale(1.'), 'Dense image must not apply Ken Burns zoom scale');
  assert.ok(!svg.includes('SHOULD_NOT_COVER_DENSE_IMAGE'), 'Overlapping component overlays must be suppressed on dense images');
  assert.ok(!svg.includes('ON_PHOTO_TITLE_HIDDEN'), 'On-photo title must not cover dense image content');
  assert.ok(svg.includes('data-testid="doc-focus-callouts-layer"'), 'FocusCallouts layer must render');
  assert.ok(svg.includes('心柱') && svg.includes('免震構造'), 'Callout labels must appear in SVG');
});

test('custom-composition normalizes gracefully when context exists and rejects completely empty scenes', () => {
  const withContext = validateDocumentaryStoryboard({
    title: 'Modern Design Systems',
    language: 'vi',
    aspectRatio: '16:9',
    scenes: [
      {
        id: 'sc-context',
        templateId: 'custom-composition',
        title: 'Nguyên lý lưới Bento',
        narration: 'Hệ thống lưới giúp phân cấp thông tin rõ ràng.',
        visualBrief: 'Bento grid overview diagram',
        customCompositionData: {
          heading: 'Bento Grid Architecture',
          subheading: 'Modular spacing tokens',
        },
      },
    ],
  });
  assert.equal(withContext.valid, true, withContext.errors.join('; '));
  const synthesized = withContext.storyboard?.scenes[0];
  assert.ok(synthesized);
  assert.ok(
    (synthesized.customPrimitives && synthesized.customPrimitives.length > 0) ||
      (synthesized.componentOverlays && synthesized.componentOverlays.length > 0),
    'Context-bearing custom-composition must synthesize fallback primitives/overlays',
  );

  const emptyCustom = validateDocumentaryStoryboard({
    title: 'Empty Custom',
    language: 'vi',
    aspectRatio: '16:9',
    scenes: [
      {
        id: 'sc-empty',
        templateId: 'custom-composition',
        title: 'Trống rỗng',
        narration: 'Không có bất kỳ nội dung đồ họa hay media nào.',
      },
    ],
  });
  assert.equal(emptyCustom.valid, false);
  assert.ok(emptyCustom.errors.some((e) => e.includes('custom-composition')));
});

test('Prompt prioritizes Internet Image Search over ImageGen and empowers creative visual direction without forced archival look', () => {
  const prompt = buildDocumentaryStoryboardPrompt({
    topicOrSource: 'Cách hoạt động của pin thể rắn cho xe điện tương lai',
    language: 'vi',
    aspectRatio: '16:9',
    targetDurationMinutes: 2,
  });
  assert.ok(prompt.includes('IMAGE SOURCING & CONDITIONAL IMAGEGEN LINKING'));
  assert.ok(prompt.includes('ALWAYS prioritize finding real images on the internet FIRST'));
  assert.ok(prompt.includes('CREATIVE VISUAL DIRECTION'));
  assert.ok(prompt.includes('NOT** force cinematic film grain'));
});

test('autoIllustrateStoryboardScenes cleans fallback plate SVG URLs and synthesizes rich vector components', () => {
  const starter = createStarterDocumentaryStoryboard('16:9');
  const targetSceneId = starter.scenes[1].id;
  const queries = buildExpandedImageQueries(starter.scenes[1], starter.title);
  assert.ok(queries.length >= 1);

  const res = autoIllustrateStoryboardScenes(starter, {
    targetSceneIds: new Set([targetSceneId]),
    resolvedAssetsBySceneId: {
      [targetSceneId]: '/api/documentary/asset/plate-scene-2.svg',
    },
  });

  assert.deepEqual(res.updatedSceneIds, [targetSceneId]);
  assert.equal(res.cleanedAssetsBySceneId[targetSceneId], undefined);
  const updated = res.storyboard.scenes.find((s) => s.id === targetSceneId)!;
  assert.equal(updated.templateId, 'custom-composition');
  assert.ok((updated.customPrimitives?.length || 0) >= 3);
  assert.ok((updated.componentOverlays?.length || 0) >= 1);
  assert.ok(updated.customCompositionData?.heading);
});

test('buildSynchronizedCaptionTimings & resolveActiveCaptionTextAtTime align audio words and frame-accurate SVG subtitle', () => {
  const narration = 'Tàu thăm dò bay qua sao Mộc. Sau đó nó tiến ra ngoài rìa hệ Mặt Trời.';
  const timings = buildSynchronizedCaptionTimings(narration, 6.0, '16:9', {
    wordTimings: [
      { word: 'Tàu thăm dò bay qua sao Mộc.', start: 0.1, end: 2.3 },
      { word: 'Sau đó nó tiến ra ngoài rìa hệ Mặt Trời.', start: 2.45, end: 5.2 },
    ],
    spokenEndSec: 5.2,
  });
  assert.equal(timings.length, 2);
  const sceneLike = { narration, captionTimings: timings, durationSec: 6.0 };
  assert.equal(resolveActiveCaptionTextAtTime(sceneLike, 0.5, 6.0, '16:9').includes('sao Mộc'), true);
  assert.equal(resolveActiveCaptionTextAtTime(sceneLike, 3.0, 6.0, '16:9').includes('hệ Mặt Trời'), true);

  const fallbackTimings = buildSynchronizedCaptionTimings(narration, 6.0, '9:16');
  assert.ok(fallbackTimings.length >= 2);
  assert.ok(Math.abs(fallbackTimings[fallbackTimings.length - 1].endSec - 6.0) < 0.05);

  const starter = createStarterDocumentaryStoryboard('16:9');
  const svgAtEarlyFrame = renderToStaticMarkup(
    React.createElement(DocumentarySceneSvg, {
      scene: {
        ...starter.scenes[0],
        captionTimings: timings,
      },
      localFrame: 15, // 0.5s at 30fps
      durationFrames: 180,
      fps: 30,
      aspectRatio: '16:9',
      showNarrationCaption: true,
    }),
  );
  assert.ok(svgAtEarlyFrame.includes('sao Mộc'));
  assert.ok(!svgAtEarlyFrame.includes('hệ Mặt Trời'));
});

test('documentaryEditorMath moves, scales, and adds components accurately, and SVG renders free-positioned overlays', () => {
  const starter = createStarterDocumentaryStoryboard('16:9');
  const baseScene = starter.scenes[0];

  const addedPrim = addPrimitiveToScene(baseScene, 'card', 'vi');
  const sceneWithPrim = { ...baseScene, ...addedPrim.patch };
  assert.equal(sceneWithPrim.customPrimitives?.length, 1);
  assert.equal(sceneWithPrim.customPrimitives?.[0].animation?.enterAt, 0);

  const movedPatch = moveTargetByDeltaPercent(sceneWithPrim, addedPrim.target, 10, -5);
  assert.ok(movedPatch?.customPrimitives?.[0]);
  assert.notEqual(
    movedPatch!.customPrimitives![0].x,
    sceneWithPrim.customPrimitives![0].x,
  );

  const scaledPatch = resizeOrScaleTarget(sceneWithPrim, addedPrim.target, 0.25);
  assert.ok(scaledPatch?.customPrimitives?.[0]);
  assert.ok(
    (scaledPatch!.customPrimitives![0].w || 0) > (sceneWithPrim.customPrimitives![0].w || 0),
  );

  const addedOverlay = addOverlayToScene(sceneWithPrim, 'bs-card-header', 'New Card');
  const sceneWithFreeOv = { ...sceneWithPrim, ...addedOverlay.patch };
  assert.ok(typeof sceneWithFreeOv.componentOverlays?.[0].x === 'number');
  assert.equal(sceneWithFreeOv.componentOverlays?.[0].animation?.enterAt, 0);

  const addedCallout = addCalloutToScene(sceneWithFreeOv, 'circle', 'vi');
  assert.equal(addedCallout.patch.focusCallouts?.length, 1);
  assert.equal(addedCallout.patch.focusCallouts?.[0].enterAt, 0);

  const svg = renderToStaticMarkup(
    React.createElement(DocumentarySceneSvg, {
      scene: sceneWithFreeOv,
      localFrame: 30,
      durationFrames: 180,
      fps: 30,
      aspectRatio: '16:9',
    }),
  );
  assert.ok(svg.includes('New Card'));
});

test('Japanese narration chunks fit cleanly on 16:9 caption overlay without 1-char orphan wraps', () => {
  const jaText =
    'ボイジャー1号と2号は、木星と土星の重力を利用し、重力アシストによって太陽系外縁部へと向かう壮大な旅を続けました。';
  const chunks = buildDocumentaryCaptionChunks(jaText, '16:9');
  assert.ok(chunks.length >= 2);
  for (const chunk of chunks) {
    assert.ok(chunk.length >= 8, `Chunk too short / orphaned: ${chunk}`);
    const wrapped = wrapSvgLines(chunk, 90, 2);
    assert.equal(wrapped.length, 1, `Expected single-line caption chunk in 16:9, got: ${JSON.stringify(wrapped)}`);
  }
});

test('buildPowerPointJsonVideoPrompt instructs Web AI to deliver PPTX + linked JSON + internet images ZIP without rendering MP4', () => {
  const promptWithTopic = buildPowerPointJsonVideoPrompt({
    topicOrSource: 'Cơ chế quang hợp ở thực vật bậc cao',
    language: 'vi',
    aspectRatio: '16:9',
    targetDurationMinutes: 2.5,
  });
  assert.ok(promptWithTopic.includes('Cơ chế quang hợp ở thực vật bậc cao'));
  assert.ok(promptWithTopic.includes('13.333 in × 7.5 in'));
  assert.ok(promptWithTopic.includes('presentation.pptx'));
  assert.ok(promptWithTopic.includes('storyboard.json'));
  assert.ok(promptWithTopic.includes('assets/*'));
  assert.ok(promptWithTopic.includes('<p:timing>'));
  assert.ok(promptWithTopic.includes('sourceUrl'));
  assert.ok(promptWithTopic.includes('focusCallouts'));
  assert.ok(promptWithTopic.includes('customPrimitives'));
  assert.ok(promptWithTopic.includes('pptxShapeName'));
  assert.ok(promptWithTopic.includes('DO NOT RENDER MP4 OR TTS AUDIO YOURSELF'));
  assert.ok(promptWithTopic.includes('NEVER flatten slides into static'));

  const autonomousPrompt = buildPowerPointJsonVideoPrompt({
    topicOrSource: '   ',
    language: 'ja',
    aspectRatio: '9:16',
    targetDurationMinutes: 1.0,
  });
  assert.ok(autonomousPrompt.includes('AUTONOMOUS_TOPIC_DIRECTIVE'));
  assert.ok(autonomousPrompt.includes('7.5 in × 13.333 in'));
  assert.ok(autonomousPrompt.includes('"ja"'));
});

test('importDocumentaryZipEntries imports PPTX + presentation.json slides + assets ZIP into editable Studio preview scenes', async () => {
  const fakePng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 1]);
  const fakePptx = new Uint8Array([80, 75, 3, 4, 20, 0, 0, 0]);

  const presentationJson = {
    title: 'Quang hợp ở thực vật',
    topic: 'Quang hợp',
    language: 'vi',
    aspectRatio: '16:9',
    pptxFileName: 'presentation.pptx',
    assets: [
      {
        assetId: 'asset-leaf',
        assetPath: 'assets/slide-01.png',
        sourceUrl: 'https://example.org/chloroplast.png',
        sourceCredit: 'Botany Atlas',
      },
    ],
    slides: [
      {
        slideId: 'slide-01',
        slideIndex: 0,
        title: 'Lục lạp và ánh sáng',
        startSec: 0,
        endSec: 9,
        durationSec: 9,
        narration: 'Diệp lục trong lục lạp hấp thụ ánh sáng xanh và đỏ để chuyển hóa năng lượng.',
        objects: [
          {
            objectId: 's01_photo',
            type: 'image',
            assetId: 'asset-leaf',
            assetPath: 'assets/slide-01.png',
            sourceUrl: 'https://example.org/chloroplast.png',
            denseVisualContent: true,
          },
          {
            objectId: 's01_title',
            pptxShapeName: 's01_title',
            type: 'text',
            text: 'Cấu trúc Lục Lạp',
            xPct: 8,
            yPct: 10,
            wPct: 48,
            hPct: 14,
            enterAtSec: 0.4,
            exitAtSec: 8.5,
            animations: [{ phase: 'entrance', effect: 'fly-in', startSec: 0.4 }],
          },
          {
            objectId: 's01_arrow',
            pptxShapeName: 's01_arrow',
            type: 'arrow',
            xPct: 24,
            yPct: 38,
            wPct: 22,
            hPct: 12,
            enterAtSec: 2.0,
            exitAtSec: 8.0,
            animations: [{ phase: 'entrance', effect: 'draw', startSec: 2.0 }],
          },
        ],
        focusCallouts: [
          {
            calloutId: 'fc-thylakoid',
            shape: 'circle',
            xPct: 58,
            yPct: 48,
            rPct: 12,
            label: 'Thylakoid',
            startSec: 2.5,
            endSec: 7.5,
          },
        ],
      },
    ],
  };

  const zipBytes = buildZipArchive({
    'presentation.pptx': fakePptx,
    'presentation.json': JSON.stringify(presentationJson, null, 2),
    'assets/slide-01.png': fakePng,
  });

  const extracted = await extractFilesFromZipArchive(zipBytes);
  const imported = await importDocumentaryZipEntries(extracted, {
    fallbackAspectRatio: '16:9',
    uploadMediaFile: async (file) => ({
      id: `srv-${file.name}`,
      name: file.name,
      url: `/api/documentary/asset/${file.name}`,
      kind: 'image',
      mimeType: file.type,
      source: 'upload',
      createdAt: 1700000000000,
    }),
  });

  assert.equal(imported.storyboardEntryName, 'presentation.json');
  assert.equal(imported.pptxEntry?.fileName, 'presentation.pptx');
  assert.equal(imported.storyboard.pptxFileName, 'presentation.pptx');
  assert.equal(imported.storyboard.scenes.length, 1);

  const slideScene = imported.storyboard.scenes[0];
  assert.equal(slideScene.templateId, 'custom-composition');
  assert.equal(slideScene.pptxSlideId, 'slide-01');
  assert.equal(slideScene.imageUrl, '/api/documentary/asset/slide-01.png');
  assert.equal(slideScene.denseVisualContent, true);
  assert.equal(slideScene.customPrimitives?.length, 2);
  assert.equal(slideScene.customPrimitives?.[0].pptxShapeName, 's01_title');
  assert.equal(slideScene.focusCallouts?.length, 1);
  assert.equal(slideScene.focusCallouts?.[0].label, 'Thylakoid');

  // Verify scene previews via SVG and allows interactive component movement
  const moved = moveTargetByDeltaPercent(
    slideScene,
    { kind: 'primitive', sceneId: slideScene.id, index: 0 },
    8,
    4,
  );
  assert.ok(moved?.customPrimitives?.[0]);
  assert.notEqual(moved!.customPrimitives![0].x, slideScene.customPrimitives![0].x);

  const svg = renderToStaticMarkup(
    React.createElement(DocumentarySceneSvg, {
      scene: slideScene,
      localFrame: 120,
      durationFrames: 270,
      fps: 30,
      aspectRatio: '16:9',
      resolvedImageUrl: slideScene.imageUrl,
    }),
  );
  assert.ok(svg.includes('Cấu trúc Lục Lạp'));
  assert.ok(svg.includes('Thylakoid'));
});

test('PPTX native slide SVG renders image primitives, solid light background, explicit line breaks, and honors textColor', () => {
  const starter = createStarterDocumentaryStoryboard('16:9');
  const slideScene = {
    ...starter.scenes[0],
    id: 'pptx-fidelity-test',
    templateId: 'custom-composition' as const,
    customCompositionData: {
      pptxNativeSlide: true,
      backgroundColor: '#FFFFFF',
    },
    customPrimitives: [
      {
        shape: 'image' as const,
        x: 52,
        y: 12,
        w: 42,
        h: 72,
        imageUrl: '/api/documentary/asset/slide-photo.png',
        imageFit: 'contain' as const,
      },
      {
        shape: 'text' as const,
        x: 6,
        y: 14,
        w: 42,
        h: 24,
        text: 'Dòng 1 tiêu đề\nDòng 2 chi tiết',
        textColor: '#1E293B',
        fontSize: 28,
        fontWeight: 'bold' as const,
      },
    ],
  };

  const lines = wrapSvgLines('Alpha\nBeta Gamma', 40);
  assert.equal(lines[0], 'Alpha');
  assert.equal(lines[1], 'Beta Gamma');

  const svg = renderToStaticMarkup(
    React.createElement(DocumentarySceneSvg, {
      scene: slideScene,
      localFrame: 30,
      durationFrames: 180,
      fps: 30,
      aspectRatio: '16:9',
    }),
  );

  assert.ok(svg.includes('#FFFFFF'), 'Light PPTX slide background #FFFFFF must be preserved');
  assert.ok(!svg.includes('#090D16'), 'Dark documentary gradient fallback must not override PPTX slide');
  assert.ok(svg.includes('<image'), 'Image primitive must render <image> element');
  assert.ok(svg.includes('/api/documentary/asset/slide-photo.png'));
  assert.ok(svg.includes('#1E293B'), 'Custom textColor must be preserved');
  assert.ok(svg.includes('Dòng 1 tiêu đề'));
  assert.ok(svg.includes('Dòng 2 chi tiết'));
});

test('Documentary Watermark, Outro SVG & total frame calculation match config', () => {
  const starter = createStarterDocumentaryStoryboard('16:9');
  const baseFrames = computeDocumentaryTotalFrames(starter, 30);
  const wmOutro = {
    watermarkEnabled: true,
    watermarkText: '@MyDocChannel',
    watermarkCorner: 'top-right' as const,
    watermarkOpacity: 0.8,
    outroSeconds: 4,
    outroLine1: 'Cảm ơn đã xem!',
    outroLine2: 'Theo dõi kênh để xem thêm',
  };
  const withOutroFrames = computeDocumentaryTotalFrames(starter, 30, wmOutro);
  assert.equal(withOutroFrames - baseFrames, 120);

  const wmSvg = renderToStaticMarkup(
    React.createElement(DocumentaryWatermarkSvg, {
      aspectRatio: '16:9',
      config: wmOutro,
    }),
  );
  assert.ok(wmSvg.includes('@MyDocChannel'));

  const outroSvg = renderToStaticMarkup(
    React.createElement(DocumentaryOutroSvg, {
      aspectRatio: '16:9',
      localFrame: 45,
      durationFrames: 120,
      config: wmOutro,
    }),
  );
  assert.ok(outroSvg.includes('Cảm ơn đã xem!'));
  assert.ok(outroSvg.includes('Theo dõi kênh để xem thêm'));
});

test('Root main component supports dragging/moving and scaling via mainFrameTransform', () => {
  const starter = createStarterDocumentaryStoryboard('16:9');
  const sc = starter.scenes[0];

  const movedPatch = moveTargetByDeltaPercent(sc, { kind: 'main', sceneId: sc.id }, 12, -8);
  assert.ok(movedPatch?.mainFrameTransform);
  assert.equal(movedPatch!.mainFrameTransform!.offsetX, 12);
  assert.equal(movedPatch!.mainFrameTransform!.offsetY, -8);
  const movedScene = { ...sc, ...movedPatch! };

  const scaledPatch = resizeOrScaleTarget(movedScene, { kind: 'main', sceneId: sc.id }, 0.25);
  assert.ok(scaledPatch?.mainFrameTransform);
  assert.equal(scaledPatch!.mainFrameTransform!.scale, 1.25);
  const scaledScene = { ...movedScene, ...scaledPatch! };

  const svg = renderToStaticMarkup(
    React.createElement(DocumentarySceneSvg, {
      scene: scaledScene,
      localFrame: 20,
      durationFrames: 180,
      fps: 30,
      aspectRatio: '16:9',
    }),
  );
  assert.ok(svg.includes('translate(') && svg.includes('scale(1.250)'));
});

test('autoIllustrateStoryboardScenes supports forceRegenerate & cycleSeed when manual regeneration is clicked', () => {
  const starter = createStarterDocumentaryStoryboard('16:9');
  const firstPass = autoIllustrateStoryboardScenes(starter, {
    targetSceneIds: new Set([starter.scenes[0].id]),
    forceRegenerate: true,
    cycleSeed: 1,
  });
  assert.ok(firstPass.updatedSceneIds.includes(starter.scenes[0].id));
  const prim1 = firstPass.storyboard.scenes[0].customPrimitives;
  assert.ok(prim1 && prim1.length >= 2);

  const secondPass = autoIllustrateStoryboardScenes(firstPass.storyboard, {
    targetSceneIds: new Set([starter.scenes[0].id]),
    forceRegenerate: true,
    cycleSeed: 2,
  });
  assert.ok(secondPass.updatedSceneIds.includes(starter.scenes[0].id));
  assert.notEqual(
    JSON.stringify(secondPass.storyboard.scenes[0].customPrimitives),
    JSON.stringify(prim1),
  );
});

test('buildPowerPointJsonVideoPrompt strictly forbids extra files to save tokens and encourages broad non-formal internet imagery', () => {
  const prompt = buildPowerPointJsonVideoPrompt({
    topicOrSource: 'Lịch sử máy ảnh kỹ thuật số',
    language: 'vi',
    aspectRatio: '16:9',
    targetDurationMinutes: 3,
  });
  assert.ok(prompt.includes('STRICT ZERO EXTRA FILES') && prompt.includes('SAVE TOKENS'));
  assert.ok(prompt.includes('Do NOT bloat the ZIP') || prompt.includes('Do **NOT** create unnecessary extra files'));
  assert.ok(prompt.includes('DO NOT restrict searches to official'));

  const autoPrompt = buildPowerPointJsonVideoPrompt({
    topicOrSource: '',
    language: 'vi',
    aspectRatio: '16:9',
    targetDurationMinutes: 3,
  });
  assert.ok(autoPrompt.includes('merely suggestive orientation examples') || autoPrompt.includes('NOT strict limits'));
});

test('Documentary & PPTX prompts authorize all 7 creative toolkits including tw-* and sh-* variants', () => {
  const expectedToolkits = [
    'Bootstrap 5',
    'Tailwind CSS 4',
    'shadcn/ui',
    'Modern CSS',
    'SVG',
    'Custom Primitives',
    'OOXML Animation',
  ];

  const docPrompt = buildDocumentaryStoryboardPrompt({
    topicOrSource: 'Kiến trúc cầu dây văng hiện đại',
    language: 'vi',
    aspectRatio: '16:9',
    targetDurationMinutes: 2,
  });
  for (const toolkit of expectedToolkits) {
    assert.ok(docPrompt.includes(toolkit), `Documentary prompt missing toolkit "${toolkit}"`);
  }
  assert.ok(docPrompt.includes('tw-utility-card'));
  assert.ok(docPrompt.includes('sh-card-badge'));

  const pptxPrompt = buildPowerPointJsonVideoPrompt({
    topicOrSource: 'Cấu tạo pin thể rắn',
    language: 'vi',
    aspectRatio: '16:9',
    targetDurationMinutes: 2,
  });
  for (const toolkit of expectedToolkits) {
    assert.ok(pptxPrompt.includes(toolkit), `PPTX prompt missing toolkit "${toolkit}"`);
  }
  assert.ok(pptxPrompt.includes('tw-utility-card'));
  assert.ok(pptxPrompt.includes('sh-card-badge'));
});

test('PPTX OOXML parser applies normAutofit fontScale + defRPr sz and SVG generates unique safeSvgId per scene', () => {
  const presentationXml = `<?xml version="1.0" encoding="UTF-8"?>
    <p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
      <p:sldSz cx="12192000" cy="6858000"/>
      <p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst>
    </p:presentation>`;
  const slideXml = `<?xml version="1.0" encoding="UTF-8"?>
    <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <p:cSld>
        <p:spTree>
          <p:sp>
            <p:nvSpPr><p:cNvPr id="2" name="TitleBox"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
            <p:spPr>
              <a:xfrm><a:off x="609600" y="685800"/><a:ext cx="6096000" cy="1371600"/></a:xfrm>
              <a:prstGeom prst="rect"/>
            </p:spPr>
            <p:txBody>
              <a:bodyPr><a:normAutofit fontScale="75000"/></a:bodyPr>
              <a:p>
                <a:pPr><a:defRPr sz="2400"/></a:pPr>
                <a:r><a:t>Tiêu đề thu gọn</a:t></a:r>
              </a:p>
            </p:txBody>
          </p:sp>
        </p:spTree>
      </p:cSld>
    </p:sld>`;
  const enc = (s: string) => new TextEncoder().encode(s);
  const parsed = parsePptxArchiveEntries({
    'ppt/presentation.xml': enc(presentationXml),
    'ppt/_rels/presentation.xml.rels': enc(
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/></Relationships>',
    ),
    'ppt/slides/slide1.xml': enc(slideXml),
  });
  assert.equal(parsed.slides.length, 1);
  const prim = parsed.slides[0].primitives[0];
  assert.ok(prim);
  assert.equal(prim.text, 'Tiêu đề thu gọn');
  // A 7.5-inch slide maps to 1080 SVG units, or 2 units per PowerPoint point.
  assert.equal(prim.fontSize, 24 * 0.75 * 2);

  // Unique safeSvgId prevents cross-slide clipPath/gradient bleed
  assert.notEqual(safeSvgId('scene-1:bg'), safeSvgId('scene-2:bg'));
  assert.match(safeSvgId('scene 1/bg#01'), /^[A-Za-z0-9_-]+$/);

  const starter = createStarterDocumentaryStoryboard('16:9');
  const svg1 = renderToStaticMarkup(
    React.createElement(DocumentarySceneSvg, {
      scene: { ...starter.scenes[0], id: 'slide-alpha' },
      localFrame: 15,
      durationFrames: 180,
      fps: 30,
      aspectRatio: '16:9',
    }),
  );
  const svg2 = renderToStaticMarkup(
    React.createElement(DocumentarySceneSvg, {
      scene: { ...starter.scenes[0], id: 'slide-beta' },
      localFrame: 15,
      durationFrames: 180,
      fps: 30,
      aspectRatio: '16:9',
    }),
  );
  assert.ok(svg1.includes('slide-alpha'));
  assert.ok(svg2.includes('slide-beta'));
  assert.notEqual(svg1, svg2);
});

test('Documentary subtitle box defaults higher, moves/scales cleanly, and video sync helpers stay 1:1 with audio', async () => {
  const starter = createStarterDocumentaryStoryboard('16:9');
  const baseScene = starter.scenes[0];

  // Default 16:9 (1920x1080) & 9:16 (1080x1920) subtitle position sits higher than bottom edge
  const box169 = computeNarrationCaptionBox(baseScene, '16:9', 'Phụ đề ngắn');
  assert.ok(1080 - (box169.boxY + box169.boxH) >= 90, `Expected 16:9 bottom clearance >= 90, got ${1080 - (box169.boxY + box169.boxH)}`);
  const box916 = computeNarrationCaptionBox(baseScene, '9:16', 'Phụ đề ngắn');
  assert.ok(1920 - (box916.boxY + box916.boxH) >= 135, `Expected 9:16 bottom clearance >= 135, got ${1920 - (box916.boxY + box916.boxH)}`);

  // Dragging & scaling caption target updates captionTransform and shifts boxX/boxY/scale
  const movedCap = moveTargetByDeltaPercent(baseScene, { kind: 'caption', sceneId: baseScene.id }, 8, -15);
  assert.ok(movedCap?.captionTransform);
  assert.equal(movedCap!.captionTransform!.offsetX, 8);
  assert.equal(movedCap!.captionTransform!.offsetY, -15);

  const scaledCap = resizeOrScaleTarget(
    { ...baseScene, ...movedCap },
    { kind: 'caption', sceneId: baseScene.id },
    0.2,
  );
  assert.ok(scaledCap?.captionTransform);
  assert.equal(scaledCap!.captionTransform!.scale, 1.2);

  const movedBox = computeNarrationCaptionBox({ ...baseScene, ...movedCap, ...scaledCap }, '16:9', 'Phụ đề ngắn');
  assert.ok(movedBox.boxY < box169.boxY, 'Negative offsetY should move subtitle upward');
  assert.ok(movedBox.boxX > box169.boxX, 'Positive offsetX should shift subtitle rightward');

  // Video sync modes: fit-speed, hold-last-frame, loop
  const fitMid = computeSyncedVideoSeekSec(5, 10, {
    clipDurationSec: 4,
    syncMode: 'fit-speed',
  });
  assert.ok(Math.abs(fitMid.seekSec - 2) < 0.02);
  assert.equal(fitMid.playbackRate, 0.4);

  const holdEnd = computeSyncedVideoSeekSec(8, 10, {
    clipDurationSec: 4,
    syncMode: 'hold-last-frame',
  });
  assert.ok(holdEnd.seekSec >= 3.99 && holdEnd.seekSec <= 4);

  const loopMid = computeSyncedVideoSeekSec(5.5, 10, {
    clipDurationSec: 4,
    syncMode: 'loop',
  });
  assert.ok(Math.abs(loopMid.seekSec - 1.5) < 0.01);

  // Source slide cuts stay fixed when narration durations change.
  const sliced = assignFullVideoSegmentsToScenes(
    starter.scenes,
    '/api/documentary/asset/full-deck.mp4',
    60,
    [3.2, 8, 14.5, 25, 39.8],
  );
  assert.equal(sliced[0].videoClipStartSec, 0);
  assert.equal(sliced[0].videoClipEndSec, 3.2);
  assert.equal(sliced[3].videoClipStartSec, 14.5);
  assert.equal(sliced[sliced.length - 1].videoClipEndSec, 60);
  assert.throws(() => assignFullVideoSegmentsToScenes(starter.scenes, '/full.mp4', 60, []));
  const longer = computeNarrationCaptionBox(baseScene, '16:9', 'Phụ đề dài hơn rõ rệt để so sánh độ rộng');
  assert.ok(longer.boxW > box169.boxW);
  assert.ok(computeNarrationCaptionBox(baseScene, '16:9', 'Phụ đề ngắn', { position: 'top' }).boxY < box169.boxY);
  for (let i = 1; i < sliced.length; i++) {
    assert.equal(sliced[i].videoClipStartSec, sliced[i - 1].videoClipEndSec);
    assert.equal(sliced[i].videoSyncMode, 'fit-speed');
  }

  // ZIP importer matches Slide1.mp4 flexibly and defaults videoSyncMode to 'fit-speed'
  const fakeMp4 = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 109, 112, 52, 50]);
  const sbJson = {
    version: '1.0',
    title: 'Deck Slide Video Test',
    subtitle: 'Sync test',
    language: 'vi',
    aspectRatio: '16:9',
    scenes: [
      {
        id: 'scene-01',
        templateId: 'archival-photo',
        title: 'Mở đầu',
        archivalPhotoData: { title: 'Mở đầu', caption: 'Slide đầu' },
        narration: 'Trình chiếu video slide một khớp hoàn toàn với âm thanh thuyết minh.',
      },
    ],
  };
  const zipBytes = buildZipArchive({
    'storyboard.json': JSON.stringify(sbJson),
    'Slide1.mp4': fakeMp4,
  });
  const extracted = await extractFilesFromZipArchive(zipBytes);
  const imported = await importDocumentaryZipEntries(extracted, {
    fallbackAspectRatio: '16:9',
    uploadMediaFile: async (file) => ({
      id: `srv-${file.name}`,
      name: file.name,
      url: `/api/documentary/asset/${file.name}`,
      kind: 'video',
      mimeType: file.type,
      source: 'upload',
      createdAt: 1700000000000,
    }),
  });
  assert.equal(imported.storyboard.scenes[0].videoUrl, '/api/documentary/asset/Slide1.mp4');
  assert.equal(imported.storyboard.scenes[0].videoSyncMode, 'fit-speed');
});







test('strict visual fallback rejects descriptions and missing ZIP assets, then renders actual geometry', () => {
  const source = {
    title: 'Explain the mechanism',
    language: 'en',
    visualFallbackRequired: true,
    assets: [{ id: 'missing', assetPath: 'assets/missing.png' }],
    scenes: [{
      id: 'mechanism',
      templateId: 'archival-photo',
      title: 'Air intake',
      narration: 'Air enters through the left side.',
      imageUrl: 'https://example.invalid/air-intake.jpg',
      assetId: 'missing',
      archivalPhotoData: { title: 'Air intake', caption: 'Air flows from left to right.' },
      visualBrief: 'Add an infographic here.',
    }],
  };
  const options = { availableAssetPaths: new Set<string>() };
  const missing = parseAndValidateDocumentaryJson(JSON.stringify(source), options);
  assert.equal(missing.valid, false);
  assert.match(missing.errors.join(' '), /customPrimitives/);

  const drawn = parseAndValidateDocumentaryJson(JSON.stringify({
    ...source,
    scenes: source.scenes.map((scene) => ({
      ...scene,
      customPrimitives: [{
        id: 'airflow', shape: 'arrow', x: 20, y: 48, x2: 80, y2: 48, stroke: '#CC3C22',
        animation: { entrance: 'none' },
      }],
    })),
  }), options);
  assert.equal(drawn.valid, true);
  const props = {
    scene: drawn.storyboard!.scenes[0], localFrame: 20, durationFrames: 90, fps: 30,
    aspectRatio: '16:9' as const, useDrawableFallback: true,
  };
  const fallback = renderToStaticMarkup(React.createElement(DocumentarySceneSvg, props));
  assert.match(fallback, /#CC3C22/);
  assert.doesNotMatch(fallback, /example\.invalid/);
  const loaded = renderToStaticMarkup(React.createElement(DocumentarySceneSvg, {
    ...props, resolvedImageUrl: '/api/documentary/asset/photo.png',
  }));
  assert.match(loaded, /photo\.png/);
  assert.doesNotMatch(loaded, /#CC3C22/);
});
