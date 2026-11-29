import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  createStarterDocumentaryStoryboard,
  DOCUMENTARY_LANGUAGE_LIST,
  DocumentaryTemplateId,
  normalizeDocumentaryLanguage,
  recalculateDocumentaryTiming,
  validateDocumentaryStoryboard,
} from '../documentarySchema.ts';
import {
  buildDocumentaryRepairPrompt,
  buildDocumentaryStoryboardPrompt,
  computeDocumentaryPromptTargets,
  parseAndValidateDocumentaryJson,
} from '../documentaryPromptBuilder.ts';
import {
  DocumentarySceneSvg,
  getDocumentZoomSafeLayout,
  wrapSvgLines,
} from '../../components/documentary/DocumentarySvgTemplates.tsx';
import {
  concatPcmWavBuffers,
  ensureVoiceGenderLabel,
  formatVoicevoxVoiceLabel,
  getSamplePreviewText,
  parseWavDurationSec,
  splitVoicevoxTextChunks,
  VOICEVOX_DEFAULT_VOICES,
} from '../voicevoxHelper.ts';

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
  assert.ok(autoLongPrompt.includes('Health, daily-life habits'));
  assert.ok(autoLongPrompt.includes('STRICT FACTUAL INTEGRITY'));
  assert.ok(autoLongPrompt.includes('PRIORITY ON DEPTH & ACCURACY OVER EXACT RUNTIME'));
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



