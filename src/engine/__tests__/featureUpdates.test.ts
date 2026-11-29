import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {
  hitTestCanvasOverlayZone,
  resolveElementLayoutForAspect,
  resolveLessonTitleBox,
} from '../canvasRenderer';
import { computeSpeechLipSyncState } from '../cartoonHostAnimator';
import { splitMixedLanguageTtsSpans } from '../bilingualTtsHelper';
import {
  buildAiCreatorWebAiPrompt,
  buildEnglishReelsWebAiPrompt,
  buildReelCardsRuleBased,
  buildSpeakerVoiceMap,
  buildStarterLessonForLanguage,
  buildTranslationChallengePrompt,
  cardLeavesRoomForIllustration,
  CREATOR_FORMAT_OPTIONS,
  detectQuizCategoryLabel,
  getQuizCardSpeechParts,
  parseEnglishReelsAiJson,
  recommendCreatorItemCount,
  recommendTranslationItemCount,
  reelCardsToLessonProject,
  SOURCE_QUIZ_FOCUS_OPTIONS,
} from '../englishReelsEngine';
import { buildSceneGenerationPrompt } from '../aiPromptBuilder';
import {
  detectActiveStageOverlaps,
  estimateElementHalfExtents,
  reflowElementsAvoidingOverlap,
} from '../layoutSolver';
import { estimateMp4FileSize, formatMegabytesLabel } from '../mp4Config';
import { LAYOUT_COMPOSITIONS } from '../illustrationLayouts';
import {
  buildBatchPromptZipBundle,
  buildBatchPromptZipName,
  buildBatchTtsSegmentsForReelCards,
  filterBatchResultUploadFiles,
  generateBatchPromptsForTopics,
  getBatchPromptSubfolder,
  mapBatchSynthesisDurations,
  mapBatchWordBoundariesToProjectCues,
} from '../multiTabBatchHelper';
import {
  buildReadingWebAiPrompt,
  computeReadingTargetLength,
} from '../readingPromptBuilder';
import {
  buildLeveledOutputStem,
  cleanOutputTitleStem,
  formatAudienceLevelLabel,
  toPlatformSafeDiskFileName,
} from '../outputNaming';
import { LessonProject, SceneElement, TranscriptCue } from '../types';
import { buildZipArchive, extractFilesFromZipArchive } from '../../utils/zipBuilder';
import { getLocalizedOutroDefaults, isDefaultOutroPair } from '../eduStudioEffects';
import { getEffectiveVectorCatalog, VECTOR_COMPONENT_CATALOG } from '../vectorComponentDb';
import { inferLangFromTextSample } from '../videoDescriptionBuilder';

test('zipBuilder roundtrips STORE and DEFLATE entries cleanly', async () => {
  const helloBytes = new TextEncoder().encode('{"title":"Pharsal Verbs Deep Dive","cards":[]}');
  const readmeBytes = new TextEncoder().encode('Batch prompt readme content');
  const storeZip = buildZipArchive({
    'lesson_01.json': helloBytes,
    'notes/info.txt': readmeBytes,
  });

  const unpackedStore = await extractFilesFromZipArchive(storeZip);
  assert.equal(
    new TextDecoder().decode(unpackedStore['lesson_01.json']),
    '{"title":"Pharsal Verbs Deep Dive","cards":[]}',
  );
  assert.equal(new TextDecoder().decode(unpackedStore['notes/info.txt']), 'Batch prompt readme content');

  // Craft a valid minimal DEFLATE zip buffer manually via Node zlib to test DEFLATE extraction path
  const rawContent = Buffer.from('{"hello":"compressed"}', 'utf-8');
  const deflated = zlib.deflateRawSync(rawContent);
  const nameBuf = Buffer.from('compressed.json', 'utf-8');
  const localHdr = Buffer.alloc(30 + nameBuf.length);
  localHdr.writeUInt32LE(0x04034b50, 0);
  localHdr.writeUInt16LE(20, 4);
  localHdr.writeUInt16LE(8, 8); // method 8 = DEFLATE
  localHdr.writeUInt32LE(deflated.length, 18);
  localHdr.writeUInt32LE(rawContent.length, 22);
  localHdr.writeUInt16LE(nameBuf.length, 26);
  nameBuf.copy(localHdr, 30);

  const centralHdr = Buffer.alloc(46 + nameBuf.length);
  centralHdr.writeUInt32LE(0x02014b50, 0);
  centralHdr.writeUInt16LE(20, 4);
  centralHdr.writeUInt16LE(20, 6);
  centralHdr.writeUInt16LE(8, 10);
  centralHdr.writeUInt32LE(deflated.length, 20);
  centralHdr.writeUInt32LE(rawContent.length, 24);
  centralHdr.writeUInt16LE(nameBuf.length, 28);
  centralHdr.writeUInt32LE(0, 42);
  nameBuf.copy(centralHdr, 46);

  const cdOffset = localHdr.length + deflated.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(centralHdr.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  const deflatedZip = new Uint8Array(Buffer.concat([localHdr, deflated, centralHdr, eocd]));
  const unpackedDeflate = await extractFilesFromZipArchive(deflatedZip);
  assert.equal(new TextDecoder().decode(unpackedDeflate['compressed.json']), '{"hello":"compressed"}');

  // Large (>256KB) DEFLATE entry with Data Descriptor (bit 3 = 0x08, local compSize = 0)
  // This previously deadlocked Web DecompressionStream when output exceeded ~16KB-64KB!
  const largePayload = Buffer.from('A'.repeat(280000) + '-END', 'utf-8');
  const largeDeflated = zlib.deflateRawSync(largePayload);
  const largeNameBuf = Buffer.from('assets/large-image.bin', 'utf-8');
  const largeLocalHdr = Buffer.alloc(30 + largeNameBuf.length);
  largeLocalHdr.writeUInt32LE(0x04034b50, 0);
  largeLocalHdr.writeUInt16LE(20, 4);
  largeLocalHdr.writeUInt16LE(0x0808, 6); // UTF-8 + Data Descriptor
  largeLocalHdr.writeUInt16LE(8, 8); // DEFLATE
  largeLocalHdr.writeUInt32LE(0, 18); // local compSize omitted (in data descriptor)
  largeLocalHdr.writeUInt32LE(0, 22);
  largeLocalHdr.writeUInt16LE(largeNameBuf.length, 26);
  largeNameBuf.copy(largeLocalHdr, 30);

  const dataDesc = Buffer.alloc(16);
  dataDesc.writeUInt32LE(0x08074b50, 0);
  dataDesc.writeUInt32LE(largeDeflated.length, 8);
  dataDesc.writeUInt32LE(largePayload.length, 12);

  const largeCentralHdr = Buffer.alloc(46 + largeNameBuf.length);
  largeCentralHdr.writeUInt32LE(0x02014b50, 0);
  largeCentralHdr.writeUInt16LE(20, 4);
  largeCentralHdr.writeUInt16LE(20, 6);
  largeCentralHdr.writeUInt16LE(0x0808, 8);
  largeCentralHdr.writeUInt16LE(8, 10);
  largeCentralHdr.writeUInt32LE(largeDeflated.length, 20);
  largeCentralHdr.writeUInt32LE(largePayload.length, 24);
  largeCentralHdr.writeUInt16LE(largeNameBuf.length, 28);
  largeCentralHdr.writeUInt32LE(0, 42);
  largeNameBuf.copy(largeCentralHdr, 46);

  const largeCdOffset = largeLocalHdr.length + largeDeflated.length + dataDesc.length;
  const largeEocd = Buffer.alloc(22);
  largeEocd.writeUInt32LE(0x06054b50, 0);
  largeEocd.writeUInt16LE(1, 8);
  largeEocd.writeUInt16LE(1, 10);
  largeEocd.writeUInt32LE(largeCentralHdr.length, 12);
  largeEocd.writeUInt32LE(largeCdOffset, 16);

  const largeZip = new Uint8Array(
    Buffer.concat([largeLocalHdr, largeDeflated, dataDesc, largeCentralHdr, largeEocd]),
  );
  const unpackedLarge = await extractFilesFromZipArchive(largeZip);
  assert.equal(unpackedLarge['assets/large-image.bin']?.byteLength, largePayload.length);
  assert.equal(
    new TextDecoder().decode(unpackedLarge['assets/large-image.bin']!.slice(-4)),
    '-END',
  );
});

test('resolveLessonTitleBox lowers default title Y and supports custom titleLayout + hitTest', () => {
  const project: LessonProject = {
    id: 'p1',
    title: 'Sound More Natural with Phrasal Verbs',
    subtitle: '',
    theme: 'pastel-sunrise',
    compositionId: 'cartoon-host',
    aspectRatio: '9:16',
    duration: 20,
    fps: 30,
    cues: [],
    elements: [],
  };

  const default916 = resolveLessonTitleBox(project, '9:16', 1);
  assert.ok(default916 && default916.y >= 110, `Expected lowered default 9:16 title Y >= 110, got ${default916?.y}`);

  const default169 = resolveLessonTitleBox({ ...project, aspectRatio: '16:9' }, '16:9', 1);
  assert.ok(default169 && default169.y >= 100, `Expected lowered default 16:9 title Y >= 100, got ${default169?.y}`);

  const customProj: LessonProject = {
    ...project,
    titleLayout: { x: 420, y: 210, scale: 1.15 },
  };
  const customBox = resolveLessonTitleBox(customProj, '9:16', 1);
  assert.ok(customBox);
  assert.equal(customBox!.x, 420);
  assert.equal(customBox!.y, 210);
  assert.equal(customBox!.scale, 1.15);

  const hit = hitTestCanvasOverlayZone(customProj, 420, 210, 1);
  assert.equal(hit, 'title');

  const hiddenProj: LessonProject = { ...project, titleLayout: { hidden: true } };
  assert.equal(resolveLessonTitleBox(hiddenProj, '9:16', 1), null);
});

test('detectActiveStageOverlaps detects collisions and reflowElementsAvoidingOverlap resolves them', () => {
  const elA: SceneElement = {
    id: 'card-1',
    type: 'sentence-card',
    label: 'Thẻ 1',
    startTime: 0,
    endTime: 10,
    enterAnimation: 'pop-up',
    exitAnimation: 'fade-out',
    layout: { x: 540, y: 400, width: 820, height: 180, scale: 1, zIndex: 10 },
    props: { kind: 'sentence-card', text: 'First card' },
  };
  const elB: SceneElement = {
    id: 'card-2',
    type: 'sentence-card',
    label: 'Thẻ 2',
    startTime: 0,
    endTime: 10,
    enterAnimation: 'pop-up',
    exitAnimation: 'fade-out',
    layout: { x: 540, y: 450, width: 820, height: 180, scale: 1, zIndex: 11 },
    props: { kind: 'sentence-card', text: 'Second card' },
  };

  const resolvedMap = new Map([
    ['card-1', { ...elA.layout }],
    ['card-2', { ...elB.layout }],
  ]);

  const warnings = detectActiveStageOverlaps([elA, elB], resolvedMap, 2);
  assert.ok(warnings.length >= 1, 'Expected overlap warning between card-1 and card-2');

  const reflowed = reflowElementsAvoidingOverlap([elA, elB], 'card-1', resolvedMap);
  const newA = reflowed.get('card-1')!;
  const newB = reflowed.get('card-2')!;
  assert.equal(newA.y, 400); // pinned
  assert.ok(newB.y > elB.layout.y, `Expected card-2 to move down (was ${elB.layout.y}, now ${newB.y})`);
  const afterWarnings = detectActiveStageOverlaps(
    [
      { ...elA, layout: newA },
      { ...elB, layout: newB },
    ],
    reflowed,
    2,
  );
  assert.equal(afterWarnings.length, 0, 'Expected zero overlap warnings after reflow');
});

test('computeSpeechLipSyncState eliminates whole-body squash/stretch and hopping across moods', () => {
  const cues: TranscriptCue[] = [
    { id: 'c1', start: 0, end: 4, text: 'Let us practice phrasal verbs naturally!', words: [] },
  ];
  const moods = ['happy', 'excited', 'curious', 'worried', 'proud', 'surprised', 'cool'] as const;
  for (const mood of moods) {
    for (let t = 0; t <= 3.5; t += 0.35) {
      const state = computeSpeechLipSyncState(cues, t, {
        explicitMood: mood,
        customSpec: { bounceIntensity: 2, bodySquashStretch: 1 },
      });
      assert.equal(state.bodySquashX, 1, `Expected bodySquashX === 1 for ${mood}`);
      assert.equal(state.bodySquashY, 1, `Expected bodySquashY === 1 for ${mood}`);
      assert.equal(state.jumpOffsetY, 0, `Expected jumpOffsetY === 0 for ${mood}`);
    }
  }
});

test('30-minute capacity, pedagogical depth, adapt-text mode, and multi-tab batch prompt generation', () => {
  assert.equal(recommendCreatorItemCount(30, false), 60);
  assert.equal(recommendTranslationItemCount(30, 3, 2), 60);

  const creatorPrompt = buildAiCreatorWebAiPrompt({
    topicHint: 'Sound More Natural with These 8 Phrasal Verbs',
    learningLanguage: 'en',
    level: 'B1',
    durationMinutes: 30,
    itemCount: 40,
    targetLang: 'vi',
  });
  assert.match(creatorPrompt, /40 core teaching items/i);
  assert.match(creatorPrompt, /WHY.*native speakers|Don't say X/i);

  const trPrompt = buildTranslationChallengePrompt({
    topicHint: 'Office small talk',
    learningLanguage: 'en',
    level: 'B2',
    durationMinutes: 25,
    itemCount: 45,
    targetLang: 'vi',
  });
  assert.match(trPrompt, /45 challenge sentences/i);

  const readLen = computeReadingTargetLength('en', 30);
  assert.equal(readLen.count, 3750);
  const adaptedPrompt = buildReadingWebAiPrompt({
    mode: 'adapt-text',
    learningLanguage: 'en',
    level: 'A2',
    durationMinutes: 10,
    sourceText: 'Quantum entanglement happens when pairs of particles interact in correlated ways.',
  });
  assert.match(adaptedPrompt, /BIÊN TẬP LẠI THEO ĐỘ KHÓ "A2"/);
  assert.match(adaptedPrompt, /Quantum entanglement/);

  assert.equal(buildBatchPromptZipName('studio'), 'Prompts_Tab_1_Studio.zip');
  assert.equal(buildBatchPromptZipName('creator'), 'Prompts_Tab_2_AI_Creator.zip');
  assert.equal(buildBatchPromptZipName('translation'), 'Prompts_Tab_3_Phan_Xa_Dich.zip');
  assert.equal(buildBatchPromptZipName('reading'), 'Prompts_Tab_4_Doc_Theo_Chu.zip');
  assert.equal(getBatchPromptSubfolder('creator'), 'Prompts/Tab-2-AI-Creator');

  const fixedBatch = generateBatchPromptsForTopics({
    subTab: 'studio',
    topics: [],
    promptCount: 4,
    learningLanguage: 'en',
    level: 'B1',
    durationMode: 'fixed',
    durationMinutes: 5,
    targetLang: 'vi',
  });
  assert.equal(fixedBatch.length, 4);
  for (const item of fixedBatch) {
    assert.equal(item.durationMinutes, 5);
    assert.match(item.promptText, /5 phút/);
    assert.match(item.promptText, /STORYBOARD SCHEMA v1\.9/);
  }

  const randomBatch = generateBatchPromptsForTopics({
    subTab: 'creator',
    topics: ['Morning Habits', 'Ordering Coffee'],
    promptCount: 5,
    learningLanguage: 'ja',
    level: 'N3',
    durationMode: 'random',
    minDurationMinutes: 3,
    maxDurationMinutes: 15,
    rng: () => 0.5,
  });
  assert.equal(randomBatch.length, 5);
  assert.equal(randomBatch[0].durationMinutes, 9);
  assert.ok(randomBatch.every((p) => p.durationMinutes >= 3 && p.durationMinutes <= 15));
});

test('default 16:9 Reels cartoon-host has zero active overlaps and reflow clears karaoke collisions', () => {
  const built = buildReelCardsRuleBased(
    'Hotel Check-in & Polite Requests. Could we have a quiet room? Direct commands sound blunt.',
    { mode: 'vocab', targetLang: 'Tiếng Việt' },
  );
  const proj = reelCardsToLessonProject(built.cards, {
    title: built.title,
    aspectRatio: '16:9',
    compositionId: 'cartoon-host',
    subtitleConfig: { position: 'bottom', size: 'md', boxStyle: 'card' },
  });
  const map = resolveElementLayoutForAspect(
    proj.elements,
    0.5,
    '16:9',
    proj.subtitleConfig,
    'cartoon-host',
  );
  const tb = resolveLessonTitleBox(proj, '16:9', 0.5);
  const initialOverlaps = detectActiveStageOverlaps(
    proj.elements,
    map,
    0.5,
    tb ? { x: tb.x, y: tb.y, width: tb.width, height: tb.height } : null,
  );
  assert.equal(initialOverlaps.length, 0, `Expected 0 default overlaps on 16:9, got: ${JSON.stringify(initialOverlaps)}`);

  // Simulate user enlarging/lowering @Gimmys so it overlaps the bottom karaoke-card
  const host = proj.elements.find((e) => e.id.includes('cartoon-host'))!;
  const collidedMap = new Map(map);
  collidedMap.set(host.id, {
    ...(map.get(host.id) || host.layout),
    y: 620,
    scale: 0.93,
    manualPosition: true,
  });
  const beforeReflow = detectActiveStageOverlaps(proj.elements, collidedMap, 0.5);
  assert.ok(beforeReflow.some((w) => w.firstId === host.id && w.secondId.includes('karaoke')));

  const fixedMap = reflowElementsAvoidingOverlap(proj.elements, host.id, collidedMap, {
    stageWidth: 1920,
    stageHeight: 1080,
  });
  const afterReflow = detectActiveStageOverlaps(proj.elements, fixedMap, 0.5);
  assert.equal(afterReflow.length, 0, `Expected karaoke overlap to clear after reflow, got: ${JSON.stringify(afterReflow)}`);
});

test('bilingual prompts enforce native-only intro/outro, learning-language embedded terms, and anti-1-word/single-letter rules', () => {
  // 1. buildEnglishReelsWebAiPrompt in bilingual mode vs monolingual mode
  const reelsBilingual = buildEnglishReelsWebAiPrompt({
    sourceText: 'Could we have a quiet room? Please tell me when we arrive.',
    mode: 'vocab',
    targetLang: 'Tiếng Việt',
    learningLanguage: 'en',
  });
  assert.match(reelsBilingual, /"ttsText": ""/);
  assert.match(reelsBilingual, /CHẾ ĐỘ SONG NGỮ CHỈ ĐỌC NGÔN NGỮ GỐC/i);
  assert.match(reelsBilingual, /viết trực tiếp bằng.*learningLang/i);
  assert.match(reelsBilingual, /HẠN CHẾ TỐI ĐA chuỗi ngôn ngữ gốc chỉ có 1 từ/i);

  const reelsMonolingual = buildEnglishReelsWebAiPrompt({
    sourceText: 'Could we have a quiet room? Please tell me when we arrive.',
    mode: 'vocab',
    targetLang: 'learning',
    learningLanguage: 'en',
  });
  assert.doesNotMatch(reelsMonolingual, /intro\/outro CHỈ CẦN NGÔN NGỮ GỐC/i);

  // 2. buildAiCreatorWebAiPrompt in bilingual mode (even with splitAudioByRole: false)
  const creatorBilingual = buildAiCreatorWebAiPrompt({
    topicHint: 'Giao tiếp khách sạn',
    learningLanguage: 'ja',
    level: 'N4',
    durationMinutes: 5,
    targetLang: 'Tiếng Việt',
    splitAudioByRole: false,
  });
  assert.match(creatorBilingual, /"speech": ""/);
  assert.match(creatorBilingual, /NATURAL LEARNING LANGUAGE FOR TARGET TERMS, TOPIC & GRAMMAR/);
  assert.match(creatorBilingual, /MINIMIZE 1-WORD NATIVE STRINGS & BAN SINGLE-LETTER SYMBOLS IN TTS/);

  // 3. buildTranslationChallengePrompt in bilingual mode
  const trPrompt = buildTranslationChallengePrompt({
    topicHint: 'Đặt món tại nhà hàng',
    learningLanguage: 'zh',
    level: 'HSK2',
    durationMinutes: 5,
    targetLang: 'vi',
  });
  assert.match(trPrompt, /"speech": ""/);
  assert.match(trPrompt, /CHẾ ĐỘ NGÔN NGỮ GỐC/);
  assert.match(trPrompt, /HẠN CHẾ TỐI ĐA CHUỖI NGÔN NGỮ GỐC CHỈ 1 TỪ/);

  // 4. generateBatchPromptsForTopics studio tab in bilingual mode
  const studioBatch = generateBatchPromptsForTopics({
    subTab: 'studio',
    topics: ['Giao tiếp quán cà phê'],
    promptCount: 1,
    learningLanguage: 'ko',
    level: 'TOPIK1',
    durationMode: 'fixed',
    durationMinutes: 4,
    targetLang: 'vi',
  });
  assert.match(studioBatch[0].promptText, /Phần mở đầu \(Intro\) và kết thúc \(Outro\).*ngôn ngữ gốc/);
  assert.match(studioBatch[0].promptText, /từ vựng mục tiêu, từ khóa chủ đề và cấu trúc ngữ pháp/);
  assert.match(studioBatch[0].promptText, /Hạn chế tối đa chuỗi vi chỉ có 1 từ & cấm ký tự đơn lẻ/);

  // 5. parseEnglishReelsAiJson preserves empty ttsText on bilingual intro/outro with explanationSpeech
  const parsed = parseEnglishReelsAiJson(
    JSON.stringify({
      title: 'Hotel Check-in',
      mode: 'vocab',
      cards: [
        {
          type: 'intro',
          title: 'Hotel Check-in',
          ttsText: '',
          explanationSpeech: 'Hôm nay chúng ta học chủ đề Hotel Check-in cùng mẫu câu Could we have để nói lịch sự hơn nhé.',
          translation: 'Học giao tiếp khách sạn lịch sự.',
        },
        {
          type: 'vocab',
          title: 'Could we have...',
          ttsText: 'Could we have a quiet room?',
          explanationSpeech: 'Khi nhờ nhân viên, bạn dùng cấu trúc Could we have thay vì mệnh lệnh trực tiếp nhé.',
          translation: 'Chúng tôi có thể xin một phòng yên tĩnh được không?',
        },
        {
          type: 'outro',
          title: 'Tổng kết',
          ttsText: '',
          explanationSpeech: 'Hãy lưu lại mẫu Could we have để luyện tập hằng ngày nhé.',
          translation: 'Lưu mẫu câu để ôn tập hằng ngày.',
        },
      ],
    }),
    { targetLang: 'Tiếng Việt' },
  );
  assert.ok(parsed);
  const introCard = parsed.cards[0];
  const outroCard = parsed.cards[2];
  assert.ok(introCard && outroCard);
  assert.equal(introCard.ttsText, '');
  assert.ok((introCard.durationSec ?? 0) > 1.5, 'Expected intro duration estimated from explanationSpeech');
  assert.equal(outroCard.ttsText, '');
  assert.ok((outroCard.durationSec ?? 0) > 1.5, 'Expected outro duration estimated from explanationSpeech');

  // 6. splitMixedLanguageTtsSpans splits embedded learning words/topics/grammar inside native intro/outro speech
  const enSpans = splitMixedLanguageTtsSpans(
    'Hôm nay chúng ta học chủ đề Hotel Check-in với mẫu câu Could we have nhé.',
    {
      primaryLang: 'vi',
      secondaryLang: 'en',
      primaryVoice: 'vi-VN-HoaiMyNeural',
      secondaryVoice: 'en-US-JennyNeural',
      autoSplit: true,
    },
  );
  assert.ok(enSpans.some((s) => s.lang === 'vi'));
  assert.ok(enSpans.some((s) => s.lang === 'en' && /Could we have/i.test(s.text)));

  const jaSpans = splitMixedLanguageTtsSpans(
    'Hôm nay mình học mẫu ngữ pháp お願いします rất hay dùng khi gọi món.',
    {
      primaryLang: 'vi',
      secondaryLang: 'ja',
      primaryVoice: 'vi-VN-HoaiMyNeural',
      secondaryVoice: 'ja-JP-NanamiNeural',
      autoSplit: true,
    },
  );
  assert.ok(jaSpans.some((s) => s.lang === 'vi'));
  assert.ok(jaSpans.some((s) => s.lang === 'ja' && s.text.includes('お願いします')));

  const zhSpans = splitMixedLanguageTtsSpans(
    'Trong chủ đề 点菜, bạn nhớ câu 不好意思 để mở lời lịch sự nhé.',
    {
      primaryLang: 'vi',
      secondaryLang: 'zh',
      primaryVoice: 'vi-VN-HoaiMyNeural',
      secondaryVoice: 'zh-CN-XiaoxiaoNeural',
      autoSplit: true,
    },
  );
  assert.ok(zhSpans.some((s) => s.lang === 'vi'));
  assert.ok(zhSpans.some((s) => s.lang === 'zh' && s.text.includes('不好意思')));

  const koSpans = splitMixedLanguageTtsSpans(
    'Hôm nay mình luyện cụm 잠시만요 và cấu trúc 주세요 khi giao tiếp nhé.',
    {
      primaryLang: 'vi',
      secondaryLang: 'ko',
      primaryVoice: 'vi-VN-HoaiMyNeural',
      secondaryVoice: 'ko-KR-SunHiNeural',
      autoSplit: true,
    },
  );
  assert.ok(koSpans.some((s) => s.lang === 'vi'));
  assert.ok(koSpans.some((s) => s.lang === 'ko' && s.text.includes('잠시만요')));
});

test('leveled | topic filename puts catchy title first and target-language audience level after with Windows-safe mapping', () => {
  // formatAudienceLevelLabel matches the target learning language across all 6 languages
  assert.equal(formatAudienceLevelLabel('A1', 'en'), 'For Beginners (ENGLISH A1)');
  assert.equal(formatAudienceLevelLabel('B1', 'en'), 'For Intermediate Learners (ENGLISH B1)');
  assert.equal(formatAudienceLevelLabel('A2', 'es'), 'Para nivel básico (ESPAÑOL A2)');
  assert.equal(formatAudienceLevelLabel('A2', 'fr'), 'Pour niveau élémentaire (FRANÇAIS A2)');
  assert.equal(formatAudienceLevelLabel('N4', 'ja'), '初中級者向け (日本語 N4)');
  assert.equal(formatAudienceLevelLabel('HSK 2', 'zh'), '适合初级学习者 (中文 HSK 2)');
  assert.equal(formatAudienceLevelLabel('TOPIK 3', 'ko'), '중급 학습자용 (한국어 TOPIK 3)');
  // Auto-infers script-based languages even when learningLanguage is omitted
  assert.equal(formatAudienceLevelLabel('N4'), '初中級者向け (日本語 N4)');
  assert.equal(formatAudienceLevelLabel('HSK 2'), '适合初级学习者 (中文 HSK 2)');
  assert.equal(formatAudienceLevelLabel('TOPIK 3'), '중급 학습자용 (한국어 TOPIK 3)');

  // cleanOutputTitleStem preserves Japanese '？', ellipsis '…', Spanish accents, and single normalized pipe separator
  assert.equal(
    cleanOutputTitleStem('Todo empezó con un pequeño favor… y terminó en un reencuentro inesperado  |  Para nivel básico (ESPAÑOL A2)_720p.mp4'),
    'Todo empezó con un pequeño favor… y terminó en un reencuentro inesperado | Para nivel básico (ESPAÑOL A2)',
  );

  // buildLeveledOutputStem keeps long Spanish cliffhanger hook uncut and appends Spanish audience level
  assert.equal(
    buildLeveledOutputStem({
      title: 'Todo empezó con un pequeño favor… y terminó en un reencuentro inesperado',
      level: 'A2',
      learningLanguage: 'es',
      fallback: 'Reading Along',
    }),
    'Todo empezó con un pequeño favor… y terminó en un reencuentro inesperado | Para nivel básico (ESPAÑOL A2)',
  );

  // Strips mismatched Vietnamese audience tail and replaces with target learning language label
  assert.equal(
    buildLeveledOutputStem({
      title: 'La bicicleta roja que esperaba a Mateo | Cho người cơ bản (A2)',
      level: 'A2',
      learningLanguage: 'es',
      fallback: 'Reading Along',
    }),
    'La bicicleta roja que esperaba a Mateo | Para nivel básico (ESPAÑOL A2)',
  );

  assert.equal(
    buildLeveledOutputStem({
      title: 'B1 | Hotel Check-in Requests',
      level: 'B1',
      learningLanguage: 'en',
      fallback: 'English Reels',
    }),
    'Hotel Check-in Requests | For Intermediate Learners (ENGLISH B1)',
  );
  assert.equal(
    buildLeveledOutputStem({
      title: 'その誘い方、英語で自然に言える？',
      level: 'B1',
      learningLanguage: 'en',
      fallback: 'English Reels',
    }),
    'その誘い方、英語で自然に言える？ | For Intermediate Learners (ENGLISH B1)',
  );
  assert.equal(
    buildLeveledOutputStem({
      title: 'Why 5 AM Changes Everything!',
      level: 'N3',
      topic: 'JLPT N3 · DAILY HABITS',
      learningLanguage: 'ja',
      fallback: 'Reading Along',
    }),
    'Why 5 AM Changes Everything! | 中級者向け (日本語 N3)',
  );
  assert.equal(
    buildLeveledOutputStem({
      title: 'Todo empezó con un pequeño favor… y terminó en un reencuentro inesperado | Para viajeros curiosos (A2)',
      level: 'A2',
      learningLanguage: 'es',
      fallback: 'English Reels',
    }),
    'Todo empezó con un pequeño favor… y terminó en un reencuentro inesperado | Para viajeros curiosos (A2)',
  );
  assert.equal(
    buildLeveledOutputStem({
      prefix: '01',
      level: 'B1',
      topic: 'Ordering Coffee',
      learningLanguage: 'en',
      fallback: 'Prompt',
    }),
    '01 | Ordering Coffee | For Intermediate Learners (ENGLISH B1)',
  );

  // Windows disk/browser filename mapping prevents NTFS EINVAL on ASCII '|'
  assert.equal(
    toPlatformSafeDiskFileName('Todo empezó con un pequeño favor… y terminó en un reencuentro inesperado | Para nivel básico (ESPAÑOL A2).mp4', true),
    'Todo empezó con un pequeño favor… y terminó en un reencuentro inesperado ｜ Para nivel básico (ESPAÑOL A2).mp4',
  );
  assert.equal(
    toPlatformSafeDiskFileName('Todo empezó con un pequeño favor… y terminó en un reencuentro inesperado | Para nivel básico (ESPAÑOL A2).mp4', false),
    'Todo empezó con un pequeño favor… y terminó en un reencuentro inesperado | Para nivel básico (ESPAÑOL A2).mp4',
  );

  // Batch prompt filenames include index | topic | target-language audience level
  const batchPromptsEn = generateBatchPromptsForTopics({
    subTab: 'creator',
    topics: ['Ordering Coffee'],
    promptCount: 1,
    learningLanguage: 'en',
    level: 'B1',
    durationMode: 'fixed',
    durationMinutes: 3,
  });
  assert.equal(
    batchPromptsEn[0]?.fileName,
    '01 | Ordering Coffee | For Intermediate Learners (ENGLISH B1).prompt.txt',
  );

  const batchPromptsEs = generateBatchPromptsForTopics({
    subTab: 'reading',
    topics: ['Un reencuentro inesperado'],
    promptCount: 1,
    learningLanguage: 'es',
    level: 'A2',
    durationMode: 'fixed',
    durationMinutes: 3,
  });
  assert.equal(
    batchPromptsEs[0]?.fileName,
    '01 | Un reencuentro inesperado | Para nivel básico (ESPAÑOL A2).prompt.txt',
  );

  // Prompt builders and JSON parser support root level & matching-language audience label + anti-flat-title guidance
  const parsedWithLevel = parseEnglishReelsAiJson(
    JSON.stringify({
      title: 'Todo empezó con un pequeño favor… y terminó en un reencuentro inesperado | Para nivel básico (ESPAÑOL A2)',
      level: 'A2',
      mode: 'vocab',
      cards: [{ type: 'vocab', title: '¿Me haces un favor?', ttsText: 'Todo empezó con un pequeño favor.' }],
    }),
    { targetLang: 'Tiếng Việt' },
  );
  assert.ok(parsedWithLevel);
  assert.equal(parsedWithLevel.level, 'A2');

  const reelsPrompt = buildEnglishReelsWebAiPrompt({
    sourceText: 'Pedir un favor en español de forma natural.',
    mode: 'vocab',
    targetLang: 'Tiếng Việt',
    learningLanguage: 'es',
  });
  assert.match(reelsPrompt, /TÊN HOOK CUỐN HÚT TRƯỚC \| LEVEL DÀNH CHO AI BẰNG ĐÚNG NGÔN NGỮ HỌC SAU/);
  assert.match(reelsPrompt, /PHẦN LEVEL SAU DẤU `\|` BẮT BUỘC TRÙNG VỚI NGÔN NGỮ HỌC/);
  assert.match(reelsPrompt, /Todo empezó con un pequeño favor/);

  const creatorPrompt = buildAiCreatorWebAiPrompt({
    topicHint: 'Un favor inesperado',
    learningLanguage: 'es',
    level: 'A2',
    durationMinutes: 3,
    targetLang: 'Tiếng Việt',
  });
  assert.match(creatorPrompt, /\| Para nivel básico \(ESPAÑOL A2\)/);
  assert.match(creatorPrompt, /Todo empezó con un pequeño favor/);

  const translationPrompt = buildTranslationChallengePrompt({
    topicHint: 'Nhờ giúp đỡ bằng tiếng Tây Ban Nha',
    learningLanguage: 'es',
    level: 'A2',
    durationMinutes: 3,
    targetLang: 'Tiếng Việt',
  });
  assert.match(translationPrompt, /\| Para nivel básico \(ESPAÑOL A2\)/);
  assert.match(translationPrompt, /Todo empezó con un pequeño favor/);

  const readingPromptEs = buildReadingWebAiPrompt({
    mode: 'topic',
    topic: 'Un reencuentro inesperado',
    learningLanguage: 'es',
    level: 'A2',
    durationMinutes: 2,
  });
  assert.match(readingPromptEs, /Para nivel básico \(ESPAÑOL A2\)/);
  assert.match(readingPromptEs, /Todo empezó con un pequeño favor… y terminó en un reencuentro inesperado/);
  assert.match(readingPromptEs, /KHÔNG ĐẶT TÊN TRUYỆN PHẲNG/);
});

test('expanded A-N creator formats and level-calibrated Kanji-only Hiragana / no-full-sentence reading rules across prompts', () => {
  const formatIds = CREATOR_FORMAT_OPTIONS.map((o) => o.id);
  for (const requiredId of [
    'shadowing_solo',
    'shadowing_dialogue',
    'podcast_solo',
    'podcast_duo',
    'trending_social',
    'workplace_tech',
    'news_storytelling',
  ] as const) {
    assert.ok(formatIds.includes(requiredId), `Missing CREATOR_FORMAT_OPTIONS id: ${requiredId}`);
  }

  const parsedPodcastDuo = parseEnglishReelsAiJson(
    JSON.stringify({
      title: 'なぜ会議でみんな黙る？ | 中級者向け (日本語 N3)',
      level: 'N3',
      mode: 'podcast_duo',
      cards: [
        {
          type: 'vocab',
          title: '雰囲気を読む',
          content: '会議の雰囲気を読んで発言する。',
          phonetic: '',
          vocabNotes: '雰囲気（ふんいき）: bầu không khí — dùng để chỉ không khí chung; chú ý dễ đọc nhầm chữ 雰.',
          grammarNote: '〜て発言する: nhìn nhận tình huống rồi mới phát biểu.',
          ttsText: '会議の雰囲気を読んで発言する。',
        },
      ],
    }),
    { targetLang: 'Tiếng Việt' },
  );
  assert.ok(parsedPodcastDuo);
  assert.equal(parsedPodcastDuo.mode, 'vocab');
  assert.equal(parsedPodcastDuo.creatorSubMode, 'podcast_duo');
  assert.equal(parsedPodcastDuo.cards[0]?.phonetic, undefined);
  assert.match(parsedPodcastDuo.cards[0]?.vocabNotes || '', /雰囲気（ふんいき）/);

  const reelsPromptJa = buildEnglishReelsWebAiPrompt({
    sourceText: '会議の雰囲気を読んで発言する。',
    mode: 'vocab',
    learningLanguage: 'ja',
    targetLang: 'Tiếng Việt',
  });
  assert.match(reelsPromptJa, /CẤM VIẾT CÁCH ĐỌC CẢ CÂU/);
  assert.match(reelsPromptJa, /Hiragana của riêng từ Kanji khó đó/i);

  const creatorPromptPodcast = buildAiCreatorWebAiPrompt({
    topicHint: 'Podcast hai người bàn về AI tại công sở Nhật',
    formatPreference: 'podcast_duo',
    learningLanguage: 'ja',
    level: 'N3',
    durationMinutes: 3,
    targetLang: 'Tiếng Việt',
  });
  assert.match(creatorPromptPodcast, /K\. Podcast 2 người/);
  assert.match(creatorPromptPodcast, /Tuyệt đối KHÔNG viết lại cả câu bằng Hiragana/);
  assert.match(creatorPromptPodcast, /Hiragana của riêng từ Kanji khó đó/i);

  const translationPromptJa = buildTranslationChallengePrompt({
    topicHint: 'Đi ăn quán',
    learningLanguage: 'ja',
    level: 'N4',
    durationMinutes: 2,
    targetLang: 'Tiếng Việt',
  });
  assert.match(translationPromptJa, /KHÔNG viết Hiragana cho cả câu/);
  assert.match(translationPromptJa, /giải thích, cách dùng và chú ý/);

  const readingPromptJa = buildReadingWebAiPrompt({
    mode: 'topic',
    topic: '朝の習慣',
    learningLanguage: 'ja',
    level: 'N4',
    durationMinutes: 2,
  });
  assert.match(readingPromptJa, /TUYỆT ĐỐI KHÔNG viết lại cả câu bằng Hiragana/);
  assert.match(readingPromptJa, /studyNotes/);
  assert.match(readingPromptJa, /Hiragana của CHÍNH TỪ KANJI ĐÓ/);

  const scenePromptJa = buildSceneGenerationPrompt(
    [
      {
        id: 'cue_1',
        start: 0,
        end: 3.5,
        text: '会議の雰囲気を読んで発言する。',
        words: [],
      },
    ],
    {
      learningLanguage: 'ja',
      level: 'N3',
    },
  );
  assert.match(scenePromptJa, /CẤM TẠO CÁCH ĐỌC CẢ CÂU/);
  assert.match(scenePromptJa, /Hiragana của CHÍNH TỪ KANJI ĐÓ/);
});

test('strict A-F vs G-N prompt separation, mandatory end-of-lesson summary, and 2-3 speaker TTS/visuals', () => {
  // 1. Creator prompts strictly separate A-F vocab teaching from G-N dialogue/podcast/workplace scripts
  const vocabCreatorPrompt = buildAiCreatorWebAiPrompt({
    topicHint: 'Từ vựng công sở',
    formatPreference: 'vocab',
    learningLanguage: 'en',
    level: 'B1',
    durationMinutes: 2,
    targetLang: 'Tiếng Việt',
  });
  const vocabSection6 = vocabCreatorPrompt.split('## 6. STRICT JSON OUTPUT FORMAT')[1] || '';
  assert.match(vocabSection6, /"type": "vocab"/);
  assert.doesNotMatch(vocabSection6, /"type": "dialogue"/);

  const shadowingDialoguePrompt = buildAiCreatorWebAiPrompt({
    topicHint: 'Shadowing họp dự án AI',
    formatPreference: 'shadowing_dialogue',
    learningLanguage: 'ja',
    level: 'N3',
    durationMinutes: 3,
    targetLang: 'Tiếng Việt',
  });
  assert.match(shadowingDialoguePrompt, /"type": "dialogue"/);
  assert.match(shadowingDialoguePrompt, /"speaker":/);
  assert.match(shadowingDialoguePrompt, /"speakerGender":/);
  assert.match(shadowingDialoguePrompt, /TỔNG KẾT BÀI HỌC/);
  assert.doesNotMatch(shadowingDialoguePrompt, /"word": "break down"/);

  const workplacePrompt = buildAiCreatorWebAiPrompt({
    topicHint: 'Ứng xử khi sếp yêu cầu dùng AI trong công việc',
    formatPreference: 'workplace_tech',
    learningLanguage: 'en',
    level: 'B2',
    durationMinutes: 3,
    targetLang: 'Tiếng Việt',
  });
  assert.match(workplacePrompt, /SITUATIONAL KNOWLEDGE STRICT RULE.*Công sở.*AI\/Tech/i);
  assert.match(workplacePrompt, /tình huống thực tế cụ thể/i);
  assert.match(workplacePrompt, /TỔNG KẾT BÀI HỌC/);

  // Reading and Reels prompts require end-of-lesson summary of what was learned
  const readingSummaryPrompt = buildReadingWebAiPrompt({
    mode: 'topic',
    topic: 'AI at Work',
    learningLanguage: 'en',
    level: 'B1',
    durationMinutes: 2,
  });
  assert.match(readingSummaryPrompt, /"lessonSummary"/);
  assert.match(readingSummaryPrompt, /keyTakeaways/);

  const reelsSummaryPrompt = buildEnglishReelsWebAiPrompt({
    sourceText: 'A short dialogue about using AI tools safely at work.',
    mode: 'reading',
    learningLanguage: 'en',
    targetLang: 'Tiếng Việt',
  });
  assert.match(reelsSummaryPrompt, /tổng kết.*đã học được những gì/i);

  // 2. Parse multi-speaker dialogue JSON (3 speakers: Yuki, Ken, Maya)
  const dialogueJson = JSON.stringify({
    title: '会議でAIをどう使う？ | 中級者向け (日本語 N3)',
    level: 'N3',
    mode: 'podcast_duo',
    cards: [
      {
        type: 'intro',
        badge: 'PODCAST · N3',
        title: 'Hội thoại AI tại công sở Nhật',
        content: 'Nghe & shadowing tình huống thảo luận dùng AI trong cuộc họp.',
        explanationSpeech: 'Hôm nay chúng ta nghe hội thoại công sở về cách dùng AI hợp lý trong cuộc họp.',
      },
      {
        type: 'dialogue',
        speaker: 'Yuki',
        speakerGender: 'female',
        speakerRole: 'PM',
        title: '会議の議事録、AIに任せてもいいですか？',
        content: '会議の議事録、AIに任せてもいいですか？',
        translation: 'Tôi giao biên bản cuộc họp cho AI làm có được không?',
        ttsText: '会議の議事録、AIに任せてもいいですか？',
        explanationSpeech: 'Yuki hỏi xem có thể nhờ AI ghi biên bản cuộc họp không.',
        vocabNotes: '議事録（ぎじろく）: biên bản cuộc họp — danh từ hành chính hay gặp.',
      },
      {
        type: 'dialogue',
        speaker: 'Ken',
        speakerGender: 'male',
        speakerRole: 'Tech Lead',
        title: '機密情報が入っていなければ大丈夫ですよ。',
        content: '機密情報が入っていなければ大丈夫ですよ。',
        translation: 'Miễn là không có thông tin mật thì ổn thôi.',
        ttsText: '機密情報が入っていなければ大丈夫ですよ。',
        explanationSpeech: 'Ken lưu ý nguyên tắc bảo mật trước khi đưa dữ liệu vào AI.',
      },
      {
        type: 'dialogue',
        speaker: 'Maya',
        speakerGender: 'female',
        speakerRole: 'QA',
        title: '最後に人間が内容を確認しましょう。',
        content: '最後に人間が内容を確認しましょう。',
        translation: 'Cuối cùng con người vẫn nên kiểm tra lại nội dung nhé.',
        ttsText: '最後に人間が内容を確認しましょう。',
        explanationSpeech: 'Maya nhắc bước kiểm chứng lại kết quả của AI.',
      },
      {
        type: 'outro',
        badge: 'TỔNG KẾT BÀI HỌC',
        title: 'Tổng kết: Dùng AI an toàn ở công sở',
        content: '1) Lọc thông tin mật; 2) Con người kiểm tra cuối; 3) Từ khóa: 議事録・機密情報.',
        explanationSpeech: 'Tổng kết hôm nay: không đưa thông tin mật vào AI và luôn kiểm tra lại biên bản.',
      },
    ],
  });

  const parsedDialogue = parseEnglishReelsAiJson(dialogueJson, { targetLang: 'Tiếng Việt' });
  assert.ok(parsedDialogue);
  assert.equal(parsedDialogue.cards.length, 5);
  assert.equal(parsedDialogue.cards[1]?.speaker, 'Yuki');
  assert.equal(parsedDialogue.cards[1]?.speakerGender, 'female');
  assert.equal(parsedDialogue.cards[1]?.speakerRole, 'PM');
  assert.equal(parsedDialogue.cards[2]?.speaker, 'Ken');
  assert.equal(parsedDialogue.cards[2]?.speakerGender, 'male');
  assert.equal(parsedDialogue.cards[3]?.speaker, 'Maya');

  // 3. Multi-speaker TTS voice assignment across 3 speakers in JA & EN
  const jaVoices = buildSpeakerVoiceMap(parsedDialogue.cards, {
    defaultVoice: 'ja-JP-NanamiNeural',
    defaultLang: 'ja-JP',
    provider: 'edge',
  });
  assert.equal(jaVoices.get(parsedDialogue.cards[1].id), 'ja-JP-NanamiNeural');
  assert.equal(jaVoices.get(parsedDialogue.cards[2].id), 'ja-JP-KeitaNeural');
  const mayaVoice = jaVoices.get(parsedDialogue.cards[3].id);
  assert.ok(mayaVoice && mayaVoice !== 'ja-JP-NanamiNeural' && mayaVoice !== 'ja-JP-KeitaNeural',
    `Expected 3rd distinct JA voice for Maya, got ${mayaVoice}`);

  // Batch TTS helper propagates distinct speaker voices into segments
  const batchTts = buildBatchTtsSegmentsForReelCards(parsedDialogue.cards, {
    learningLanguage: 'ja',
    enableDualTts: true,
  });
  const segYuki = batchTts.segments.find((s) => s.id === parsedDialogue.cards[1].id);
  const segKen = batchTts.segments.find((s) => s.id === parsedDialogue.cards[2].id);
  assert.equal(segYuki?.voice, 'ja-JP-NanamiNeural');
  assert.equal(segKen?.voice, 'ja-JP-KeitaNeural');

  // 4. Preview project uses color-coded speaker pills and dialogue/audio components
  const dialogueProject = reelCardsToLessonProject(parsedDialogue.cards, {
    title: parsedDialogue.title,
    compositionId: 'avatar-dialogue',
    targetLang: 'Tiếng Việt',
  });
  const pill1 = dialogueProject.elements.find((e) => e.id === 'reel-pill-1');
  const pill2 = dialogueProject.elements.find((e) => e.id === 'reel-pill-2');
  assert.equal(pill1?.props.kind, 'topic-pill');
  assert.match(String(pill1?.props.kind === 'topic-pill' ? pill1.props.text : ''), /🎙️ Yuki/);
  assert.match(String(pill2?.props.kind === 'topic-pill' ? pill2.props.text : ''), /🎙️ Ken/);
  assert.notEqual(
    pill1?.props.kind === 'topic-pill' ? pill1.props.bgColor : '',
    pill2?.props.kind === 'topic-pill' ? pill2.props.bgColor : '',
  );

  const prop1 = dialogueProject.elements.find((e) => e.id === 'reel-prop-1');
  assert.equal(prop1?.props.kind, 'illustration-prop');
  if (prop1?.props.kind === 'illustration-prop') {
    assert.ok(
      ['p168-story-dialogue', 'css-chat-thread', 'ear-listen', 'speech-bubble', 'avatar-speech'].includes(
        prop1.props.variant,
      ),
      `Expected dialogue/audio variant, got ${prop1.props.variant}`,
    );
  }
});

test('estimateMp4FileSize scales accurately across quality/resolution/duration presets', () => {
  const std1080 = estimateMp4FileSize(60, {
    aspectRatio: '9:16',
    resolution: '1080p',
    quality: 'standard',
    fps: 30,
  });
  const high1080 = estimateMp4FileSize(60, {
    aspectRatio: '9:16',
    resolution: '1080p',
    quality: 'high',
    fps: 30,
  });
  const ultra1080 = estimateMp4FileSize(60, {
    aspectRatio: '9:16',
    resolution: '1080p',
    quality: 'ultra',
    fps: 30,
  });
  const std540 = estimateMp4FileSize(60, {
    aspectRatio: '9:16',
    resolution: '540p',
    quality: 'standard',
    fps: 30,
  });

  assert.match(std1080.qualityDescription, /CRF 27/);
  assert.ok(std540.bytes < std1080.bytes, '540p should be lighter than 1080p');
  assert.ok(std1080.bytes < high1080.bytes, 'standard should be lighter than high');
  assert.ok(high1080.bytes < ultra1080.bytes, 'high should be lighter than ultra');
  assert.ok(std1080.minBytes > 0 && std1080.minBytes < std1080.bytes && std1080.maxBytes > std1080.bytes);
  assert.match(formatMegabytesLabel(std1080.bytes), /MB$/);

  const zeroDur = estimateMp4FileSize(0, {
    aspectRatio: '9:16',
    resolution: '1080p',
    quality: 'standard',
    fps: 30,
  });
  assert.equal(zeroDur.bytes, 0);
});

test('podcast-duo, dialogue-stage & full-study-cards layouts render cleanly without overlaps + strict 2-language prompts', () => {
  const compIds = LAYOUT_COMPOSITIONS.map((c) => c.id);
  for (const id of ['podcast-duo', 'dialogue-stage', 'full-study-cards'] as const) {
    assert.ok(compIds.includes(id), `Missing layout composition ${id}`);
  }

  const parsed = parseEnglishReelsAiJson(
    JSON.stringify({
      title: '会議でAIの記録を残す？ | 中級者向け (日本語 N3)',
      level: 'N3',
      mode: 'podcast_duo',
      cards: [
        {
          type: 'intro',
          badge: 'PODCAST · N3',
          title: 'Tranh luận dùng AI trong họp nhóm',
          content: 'Nghe hội thoại giữa hai kỹ sư Nhật về cách lưu dấu vết kiểm chứng AI.',
        },
        {
          type: 'dialogue',
          speaker: 'Yuki',
          speakerGender: 'female',
          speakerRole: 'PM',
          title: 'Trưởng nhóm đề xuất lưu lịch sử',
          content: '賛成です。加えて、入力した指示、参照資料、生成結果、修正履歴を保存します。',
          translation: 'Tôi đồng ý. Ngoài ra, chúng ta lưu cả câu lệnh, tài liệu tham chiếu và lịch sử chỉnh sửa.',
          vocabNotes: '修正履歴（しゅうせいりれき）: lịch sử chỉnh sửa — dùng khi cần kiểm tra ai sửa gì.',
          grammarNote: '〜ておけば: chuẩn bị sẵn từ trước để sau này có thể truy vết.',
          ttsText: '賛成です。加えて、入力した指示、参照資料、生成結果、修正履歴を保存します。',
        },
        {
          type: 'dialogue',
          speaker: 'Ken',
          speakerGender: 'male',
          speakerRole: 'Lead',
          title: 'Xác nhận quy trình kiểm tra',
          content: '根拠を後から追跡できれば、問題が起きても検証できますね。',
          translation: 'Nếu truy vết được căn cứ sau này thì khi gặp sự cố vẫn kiểm chứng được nhé.',
          ttsText: '根拠を後から追跡できれば、問題が起きても検証できますね。',
        },
        {
          type: 'outro',
          badge: 'TỔNG KẾT BÀI HỌC',
          title: 'Tổng kết: Kiểm chứng AI nơi công sở',
          content: 'Đã học: 修正履歴 (lịch sử sửa) và mẫu 〜ておけば (làm sẵn trước).',
        },
      ],
    }),
    { targetLang: 'Tiếng Việt' },
  );
  assert.ok(parsed);

  // podcast-duo builds podcast-studio scene with speaker roster & zero visual overlap
  const podcastProj = reelCardsToLessonProject(parsed.cards, {
    title: parsed.title,
    compositionId: 'podcast-duo',
    targetLang: 'Tiếng Việt',
  });
  const studioProp = podcastProj.elements.find(
    (e) => e.props.kind === 'illustration-prop' && e.props.variant === 'podcast-studio',
  );
  assert.ok(studioProp, 'Expected podcast-studio visual element in podcast-duo');
  if (studioProp?.props.kind === 'illustration-prop') {
    assert.ok((studioProp.props.data?.nodes?.length || 0) >= 2);
  }
  const activeMidPodcast = resolveElementLayoutForAspect(
    podcastProj.elements,
    podcastProj.cues[1] ? (podcastProj.cues[1].start + podcastProj.cues[1].end) / 2 : 3.5,
    '9:16',
    podcastProj.subtitleConfig,
    podcastProj.compositionId,
  );
  assert.equal(
    detectActiveStageOverlaps(
      podcastProj.elements,
      activeMidPodcast,
      podcastProj.cues[1] ? (podcastProj.cues[1].start + podcastProj.cues[1].end) / 2 : 3.5,
    ).length,
    0,
  );

  // full-study-cards builds multi-section sentence-cards preserving 100% vocab/grammar notes in 9:16 and 16:9
  for (const aspect of ['9:16', '16:9'] as const) {
    const studyProj = reelCardsToLessonProject(parsed.cards, {
      title: parsed.title,
      compositionId: 'full-study-cards',
      aspectRatio: aspect,
      targetLang: 'Tiếng Việt',
    });
    const fullCardEl = studyProj.elements.find(
      (e) => e.type === 'sentence-card' && e.props.kind === 'sentence-card' && (e.props.sections?.length || 0) >= 2,
    );
    assert.ok(fullCardEl, `Expected structured sections in full-study-cards (${aspect})`);
    if (fullCardEl?.props.kind === 'sentence-card') {
      const combined = fullCardEl.props.sections?.map((s) => s.text).join(' ') || '';
      assert.match(combined, /修正履歴（しゅうせいりれき）/);
      assert.match(combined, /〜ておけば/);
    }
    const midTime = studyProj.cues[1] ? (studyProj.cues[1].start + studyProj.cues[1].end) / 2 : 3.5;
    const resolvedStudy = resolveElementLayoutForAspect(
      studyProj.elements,
      midTime,
      aspect,
      studyProj.subtitleConfig,
      studyProj.compositionId,
    );
    assert.equal(detectActiveStageOverlaps(studyProj.elements, resolvedStudy, midTime).length, 0);
  }

  // Strict 2-language purity in Japanese + Vietnamese prompts
  const jaCreatorPrompt = buildAiCreatorWebAiPrompt({
    topicHint: 'Trình bày phương án kỹ thuật',
    formatPreference: 'workplace_tech',
    learningLanguage: 'ja',
    level: 'N3',
    durationMinutes: 3,
    targetLang: 'Tiếng Việt',
  });
  for (const leakedEn of [
    'Real Situation Episode',
    '2–3 Speakers Conversation',
    'Ready to Use',
    'Key Situational Insight',
    'Save & Practice Today',
  ]) {
    assert.ok(!jaCreatorPrompt.includes(leakedEn), `Creator JA+VI prompt leaked English "${leakedEn}"`);
  }

  const jaReelsPrompt = buildEnglishReelsWebAiPrompt({
    sourceText: '賛成です。修正履歴を保存しましょう。',
    mode: 'vocab',
    learningLanguage: 'ja',
    targetLang: 'Tiếng Việt',
  });
  for (const leakedEn of [
    'TODAY LESSON GOAL',
    'KEY VOCAB & GRAMMAR',
    'Key Takeaways',
    'Lesson Complete!',
  ]) {
    assert.ok(!jaReelsPrompt.includes(leakedEn), `Reels JA+VI prompt leaked English "${leakedEn}"`);
  }
});

test('strict 2-language purity across stage components, zero dialogue/study-card truncation, and responsive 4-aspect bounds', () => {
  const longJaLine1 =
    '賛成です。加えて、入力した指示、参照資料、生成結果、修正履歴を必ずチーム全体で共有フォルダに保存しましょう。';
  const longJaLine2 =
    '根拠を後から追跡できれば、顧客への説明や社内監査で問題が起きてもすぐ検証できますね。';
  const longVocab =
    '修正履歴（しゅうせいりれき）: lịch sử chỉnh sửa để kiểm chứng thay đổi; 共有フォルダ: thư mục dùng chung nội bộ.';
  const longGrammar =
    '〜ておけば: làm sẵn từ trước để sau này có thể đối chiếu và xử lý nhanh khi phát sinh sự cố.';

  const jaViParsed = parseEnglishReelsAiJson(
    JSON.stringify({
      title: '会議でAIの記録を残す？ | 中級者向け (日本語 N3)',
      level: 'N3',
      mode: 'podcast_duo',
      cards: [
        {
          type: 'intro',
          badge: 'PODCAST · N3',
          title: 'Tranh luận dùng AI trong họp nhóm',
          content: 'Nghe hội thoại giữa hai kỹ sư Nhật về cách lưu dấu vết kiểm chứng AI.',
        },
        {
          type: 'dialogue',
          speaker: 'Yuki',
          speakerGender: 'female',
          speakerRole: 'PM',
          title: '提案：履歴保存',
          content: longJaLine1,
          translation: 'Tôi đồng ý. Ngoài ra hãy lưu cả chỉ dẫn, tài liệu tham chiếu và lịch sử sửa vào thư mục chung.',
          vocabNotes: longVocab,
          grammarNote: longGrammar,
          explanation: 'Dùng trong cuộc họp dự án để thống nhất quy trình lưu trữ dấu vết AI minh bạch.',
          ttsText: longJaLine1,
        },
        {
          type: 'dialogue',
          speaker: 'Ken',
          speakerGender: 'male',
          speakerRole: 'Lead',
          title: '確認：後から追跡',
          content: longJaLine2,
          translation: 'Nếu truy vết được căn cứ sau này thì khi giải thích khách hàng hay kiểm toán đều xác minh ngay.',
          ttsText: longJaLine2,
        },
        {
          type: 'vocab',
          title: '❌ AIに全部任せる vs ✅ 根拠を残す',
          content: longJaLine1,
          translation: 'Đừng giao phó hoàn toàn; hãy giữ lại căn cứ kiểm chứng.',
          vocabNotes: longVocab,
          grammarNote: longGrammar,
          ttsText: longJaLine1,
        },
      ],
    }),
    { targetLang: 'Tiếng Việt' },
  );
  assert.ok(jaViParsed);

  // 1. Strict 2-language purity (JA + VI must contain ZERO leaked English labels like PODCAST STUDIO / AVOID / NATURAL / ON MIC / Host)
  for (const comp of ['full-study-cards', 'podcast-duo', 'dialogue-stage', 'spatial-contrast', 'dialogue-upgrade'] as const) {
    const proj = reelCardsToLessonProject(jaViParsed.cards, {
      title: jaViParsed.title,
      compositionId: comp,
      learningLanguage: 'ja',
      targetLang: 'Tiếng Việt',
    });
    const textDump = JSON.stringify(proj.elements);
    for (const leakedEn of ['PODCAST STUDIO', '● ON MIC', 'AVOID', 'NATURAL', 'Host A', 'Co-Host']) {
      assert.ok(
        !textDump.includes(leakedEn),
        `JA+VI project (${comp}) leaked English label "${leakedEn}"`,
      );
    }
  }

  // 2. JA + Japanese self-explanation (targetLang = 'learning') must contain ZERO leaked Vietnamese labels ('Từ vựng', 'Ngữ pháp', 'Giải thích', 'Chi tiết')
  const jaSelfStudy = reelCardsToLessonProject(jaViParsed.cards, {
    title: jaViParsed.title,
    compositionId: 'full-study-cards',
    learningLanguage: 'ja',
    targetLang: 'learning',
  });
  const selfDump = JSON.stringify(jaSelfStudy.elements);
  for (const leakedVi of ['Từ vựng', 'Ngữ pháp', 'Giải thích', 'Chi tiết', 'NÊN TRÁNH', 'TỰ NHIÊN']) {
    assert.ok(
      !selfDump.includes(leakedVi),
      `JA-only project leaked Vietnamese label "${leakedVi}"`,
    );
  }
  assert.match(selfDump, /語彙|文法|解説/);

  // 3. Zero mid-sentence ellipsis truncation in dialogue-stage (css-chat-thread) and full-study-cards
  const dialogueProj = reelCardsToLessonProject(jaViParsed.cards, {
    title: jaViParsed.title,
    compositionId: 'dialogue-stage',
    learningLanguage: 'ja',
    targetLang: 'Tiếng Việt',
  });
  const threadProps = dialogueProj.elements
    .map((e) => e.props)
    .filter((p) => p.kind === 'illustration-prop' && p.variant === 'css-chat-thread');
  assert.ok(threadProps.length > 0, 'Expected css-chat-thread prop in dialogue-stage');
  const threadJson = JSON.stringify(threadProps);
  assert.ok(threadJson.includes(longJaLine1), 'Expected full uncut line 1 in dialogue-stage');
  assert.ok(threadJson.includes(longJaLine2), 'Expected full uncut line 2 in dialogue-stage');

  // 4. Responsive full-study-cards across all 4 aspect ratios (9:16, 16:9, 1:1, 4:5) fits cleanly with zero overlaps
  for (const aspect of ['9:16', '16:9', '1:1', '4:5'] as const) {
    const studyProj = reelCardsToLessonProject(jaViParsed.cards, {
      title: jaViParsed.title,
      compositionId: 'full-study-cards',
      aspectRatio: aspect,
      learningLanguage: 'ja',
      targetLang: 'Tiếng Việt',
    });
    const fullCardEl = studyProj.elements.find(
      (e) => e.type === 'sentence-card' && e.props.kind === 'sentence-card' && (e.props.sections?.length || 0) >= 3,
    );
    assert.ok(fullCardEl, `Expected >=3 study sections on full-study-cards (${aspect})`);
    if (fullCardEl?.props.kind === 'sentence-card') {
      const joined = fullCardEl.props.sections?.map((s) => `${s.label}: ${s.text}`).join('\n') || '';
      assert.ok(joined.includes(longVocab), `Expected full vocab note in ${aspect}`);
      assert.ok(joined.includes(longGrammar), `Expected full grammar note in ${aspect}`);
    }
    const midTime = studyProj.cues[1] ? (studyProj.cues[1].start + studyProj.cues[1].end) / 2 : 3.5;
    const resolved = resolveElementLayoutForAspect(
      studyProj.elements,
      midTime,
      aspect,
      studyProj.subtitleConfig,
      studyProj.compositionId,
    );
    assert.equal(
      detectActiveStageOverlaps(studyProj.elements, resolved, midTime).length,
      0,
      `Expected 0 stage overlaps on full-study-cards (${aspect})`,
    );
  }
});

test('starter lessons and outro bento/composition cards stay pure in target language when targetLang=learning', () => {
  for (const lang of ['ja', 'zh', 'ko', 'fr', 'es'] as const) {
    const starter = buildStarterLessonForLanguage(lang, 'learning');
    const starterDump = JSON.stringify({ title: starter.title, cards: starter.cards });
    for (const leakedViOrEn of [
      'Hoàn thành bài học',
      'Luyện đọc to',
      'Từ vựng',
      'Ngữ pháp',
      'Tiếng Việt',
      'Thử ngay',
      'exciting / prize',
      'be going to + V',
      'Quiz Ready',
      'PODCAST STUDIO',
      'KEY TAKEAWAY',
    ]) {
      assert.ok(
        !starterDump.includes(leakedViOrEn),
        `Starter (${lang} self-mode) leaked "${leakedViOrEn}"`,
      );
    }

    for (const comp of ['full-study-cards', 'podcast-duo', 'flow-steps', 'dialogue-upgrade'] as const) {
      const proj = reelCardsToLessonProject(starter.cards, {
        title: starter.title,
        compositionId: comp,
        learningLanguage: lang,
        targetLang: 'learning',
      });
      const projDump = JSON.stringify(proj.elements);
      for (const leaked of [
        'Hoàn thành bài học',
        'exciting / prize',
        'be going to + V',
        'Quiz Ready',
        'Smart Upgrade',
        'Key Point',
        'Natural Use',
        'PODCAST STUDIO',
        '● ON MIC',
        'Từ vựng',
        'Ngữ pháp',
      ]) {
        assert.ok(
          !projDump.includes(leaked),
          `Starter project (${lang}, comp=${comp}, targetLang=learning) leaked "${leaked}"`,
        );
      }
    }
  }
});

test('batch prompt ZIP bundle includes AI instructions, manifest, and result filter ignores non-output docs', async () => {
  const zipName = buildBatchPromptZipName('creator');
  const bundle = buildBatchPromptZipBundle({
    subTab: 'creator',
    zipName,
    items: [
      {
        fileName: '01_N4_Cafe | Prompt.txt',
        topic: 'Ordering Coffee',
        durationMinutes: 2,
        learningLanguage: 'ja',
        level: 'N4',
        promptText: 'Prompt 1 content...',
      },
      {
        fileName: '02_N4_Station | Prompt.txt',
        topic: 'Train Station',
        durationMinutes: 3,
        learningLanguage: 'ja',
        level: 'N4',
        promptText: 'Prompt 2 content...',
      },
    ],
  });

  assert.ok(bundle['00_README_DROP_INTO_AI.txt'], 'Expected README for Web AI');
  assert.ok(bundle['00_BATCH_MANIFEST.json'], 'Expected JSON manifest');
  assert.ok(
    Object.keys(bundle).some((k) => k.startsWith('prompts/') && /Cafe/i.test(k) && k.endsWith('.txt')),
    `Expected prompts/* file for Cafe, got: ${Object.keys(bundle).join(', ')}`,
  );
  assert.match(bundle['00_README_DROP_INTO_AI.txt'], /results_/);

  const manifest = JSON.parse(bundle['00_BATCH_MANIFEST.json']);
  assert.equal(manifest.totalTasks, 2);
  assert.equal(manifest.tasks.length, 2);
  assert.ok(bundle[manifest.tasks[0].promptFile]);
  assert.match(manifest.tasks[0].expectedJsonFile, /\.json$/);
  assert.doesNotMatch(manifest.tasks[0].expectedJsonFile, /prompt\.json$/i);

  const rawZipBytes = buildZipArchive(bundle);
  const unpacked = await extractFilesFromZipArchive(rawZipBytes);
  assert.ok(unpacked['00_README_DROP_INTO_AI.txt']);
  assert.ok(unpacked['00_BATCH_MANIFEST.json']);

  const simulatedMixedUpload = [
    { name: '__MACOSX/._lesson1.json', type: 'application/json' },
    { name: '00_README_DROP_INTO_AI.txt', type: 'text/plain' },
    { name: '00_BATCH_MANIFEST.json', type: 'application/json' },
    { name: 'prompts/01_N4_Cafe.txt', type: 'text/plain' },
    { name: 'results/01_N4_Cafe.json', type: 'application/json' },
    { name: 'results/02_N4_Station.json', type: 'application/json' },
  ];
  const filtered = filterBatchResultUploadFiles(simulatedMixedUpload);
  assert.deepEqual(
    filtered.map((f) => f.name),
    ['results/01_N4_Cafe.json', 'results/02_N4_Station.json'],
  );
});

test('buildEnglishReelsWebAiPrompt handles empty sourceText by instructing AI to invent level-accurate lesson', () => {
  const prompt = buildEnglishReelsWebAiPrompt({
    sourceText: '',
    title: '',
    mode: 'auto',
    targetLang: 'Tiếng Việt',
    learningLanguage: 'ja',
    level: 'N4',
    includeQuiz: 'always',
  });
  assert.match(prompt, /N4/);
  assert.match(prompt, /NỘI DUNG GỐC ĐANG ĐỂ TRỐNG|AI TỰ SÁNG TẠO/i);
  assert.match(prompt, /"level": "N4"/);
  assert.match(prompt, /Đang để trống — AI tự sáng tạo/);
});

test('Từ Bài / Link silent-quiz workflow enforces 1s wait + 5s countdown + post-reveal explanation audio, verbatim copy vs short reading prompts, and batch alignment', () => {
  // 1. Prompt with pasted sourceText enforces verbatim copy + typo-fix only + 1s/5s silent quiz + 1-right/3-wrong/traps + unconstrained reference time (even when 0 passed)
  const pastedPrompt = buildEnglishReelsWebAiPrompt({
    sourceText: 'Q1. 昨日、駅で友達（　）会いました。\nA) が B) に C) を D) で',
    mode: 'auto',
    targetLang: 'Tiếng Việt',
    learningLanguage: 'ja',
    level: 'N4',
    durationMinutes: 0,
  });
  assert.match(pastedPrompt, /CHÉP NGUYÊN VĂN|CHỈ SỬA LỖI CHÍNH TẢ/i);
  assert.doesNotMatch(pastedPrompt, /TIME \(THỜI LƯỢNG\) KHÔNG QUAN TRỌNG/i);
  assert.match(pastedPrompt, /MỐC THỜI LƯỢNG THAM KHẢO \(10 phút/i);
  assert.match(pastedPrompt, /KHÔNG bị bó cứng bởi thời gian đó/i);
  assert.match(pastedPrompt, /"silentQuestion": true/);
  assert.match(pastedPrompt, /"questionWaitSec": 1/);
  assert.match(pastedPrompt, /3 đáp án còn lại sai/i);
  assert.match(pastedPrompt, /CHỈ NÓI LÀM NHỮNG DẠNG ĐỀ NÀO & MẤY CÂU/i);
  assert.match(pastedPrompt, /CHỈ NÓI HÔM NAY ĐÃ HỌC ĐƯỢC GÌ/i);

  // 2. Prompt with empty sourceText + random focus emphasizes short reading (1-3 sentences) + vocab/grammar/sentence-order MCQs
  const emptyPrompt = buildEnglishReelsWebAiPrompt({
    sourceText: '',
    mode: 'auto',
    quizFocus: 'random',
    targetLang: 'Tiếng Việt',
    learningLanguage: 'ja',
    level: 'N5',
    durationMinutes: 10,
  });
  assert.match(emptyPrompt, /BÀI ĐỌC NGẮN.*1–3 câu/is);
  assert.match(emptyPrompt, /Trắc nghiệm Từ vựng.*Trắc nghiệm Ngữ pháp.*Sắp xếp 4 từ/is);

  // 3. Parse AI JSON with silentQuestion and verify getQuizCardSpeechParts + reelCardsToLessonProject timeline
  const parsed = parseEnglishReelsAiJson(
    JSON.stringify({
      title: 'Chọn đúng trợ từ chỉ nơi gặp gỡ? | 初中級者向け (日本語 N4)',
      level: 'N4',
      learningLang: 'ja',
      mode: 'quiz',
      cards: [
        {
          type: 'intro',
          badge: 'BÀI TẬP · N4',
          title: 'Trắc nghiệm trợ từ N4',
          content: 'Hôm nay làm bài trắc nghiệm trợ từ & từ vựng N4.',
          ttsText: '',
          explanationSpeech: 'Hôm nay chúng ta làm bài trắc nghiệm trợ từ và từ vựng N4 trong bài.',
        },
        {
          type: 'quiz',
          badge: 'QUIZ #1',
          title: 'Trợ từ đi với 会います',
          content: '昨日、駅で友達（　）会いました。',
          options: ['が', 'に', 'を', 'で'],
          answerIndex: 1,
          silentQuestion: true,
          questionWaitSec: 1,
          thinkSec: 5,
          ttsText: '',
          ttsAnswerText: '',
          explanation: 'Chọn B (に). A sai vì が đánh dấu chủ ngữ; C (を) không đi với 会う; D (で) chỉ nơi hành động.',
          explanationSpeech:
            'Đáp án đúng là B, に vì động từ 会います gặp gỡ luôn đi với trợ từ に chỉ đối tượng hướng tới. Phương án A が sai vì が đánh dấu chủ ngữ chứ không dùng cho người mình gặp. Phương án C を sai vì 会う là tự động từ không nhận を. Phương án D で sai vì で dùng để chỉ địa điểm diễn ra hành động như 駅で, không gắn sau danh từ chỉ người được gặp. Chú ý rất nhiều bạn nhầm sang を theo thói quen tiếng Việt gặp ai.',
        },
      ],
    }),
    { targetLang: 'Tiếng Việt' },
  );
  assert.ok(parsed);
  const quizCard = parsed.cards[1];
  assert.equal(quizCard.type, 'quiz');
  assert.equal(quizCard.silentQuestion, true);
  assert.equal(quizCard.questionWaitSec, 1);
  assert.equal(quizCard.thinkSec, 5);
  assert.equal(quizCard.ttsText, '');
  assert.equal(quizCard.ttsAnswerText, undefined);

  const speechParts = getQuizCardSpeechParts(quizCard, 1);
  assert.equal(speechParts.questionSpeech, '');
  assert.equal(speechParts.answerSpeech, '');
  assert.equal(speechParts.questionWaitSec, 1);
  assert.equal(speechParts.thinkSec, 5);

  // 4. Batch TTS segments + duration mapping + cue alignment
  const batch = buildBatchTtsSegmentsForReelCards(parsed.cards, {
    learningLanguage: 'ja',
    enableDualTts: true,
  });
  assert.equal(batch.segments.length, 3); // intro-expl, quiz-q (silenceOnly), quiz-expl
  assert.equal(batch.segments[1]?.silenceOnly, true);
  assert.equal(batch.segments[1]?.text, '');
  assert.equal(batch.segments[1]?.pauseAfterSec, 6);
  assert.ok(batch.segments[2]?.id.endsWith('-expl'));

  const mappedTiming = mapBatchSynthesisDurations(
    batch.cardMapping,
    [4.0, 6.0, 14.0],
    [4.0, 0, 14.0],
    [0, 6.0, 0],
    batch.extraOutroIdx,
  );
  assert.equal(mappedTiming.timings[1]?.questionSec, 1);
  assert.equal(mappedTiming.timings[1]?.thinkSec, 5);
  assert.equal(mappedTiming.timings[1]?.answerSec, 14);
  assert.equal(mappedTiming.timings[1]?.totalSec, 20);
  // Speech windows contain intro + quiz explanation AFTER 6s silent wait+countdown
  assert.equal(mappedTiming.speechWindows.length, 2);
  assert.equal(mappedTiming.speechWindows[1]?.start, 10);
  assert.equal(mappedTiming.speechWindows[1]?.end, 24);

  const proj = reelCardsToLessonProject(parsed.cards, {
    title: parsed.title,
    targetLang: 'Tiếng Việt',
    learningLanguage: 'ja',
    cardDurationsSec: mappedTiming.durations,
    cardTimings: mappedTiming.timings,
  });

  // Ensure silent question does NOT emit question karaoke/plain subtitle box, DOES emit ask pill, 5 countdown meters, and answer karaoke
  const qKaraoke = proj.elements.find((e) => e.id.startsWith('reel-karaoke-q-'));
  const qPlain = proj.elements.find((e) => e.id.startsWith('reel-plain-q-'));
  const askPill = proj.elements.find((e) => e.id === 'reel-q-pill-ask-1');
  const countdownMeters = proj.elements.filter((e) => e.id.startsWith('reel-q-countdown-meter-1-'));
  const ansKaraoke = proj.elements.find((e) => e.id === 'reel-karaoke-a-1');
  assert.equal(qKaraoke, undefined);
  assert.equal(qPlain, undefined);
  assert.ok(askPill);
  assert.equal(askPill.endTime - askPill.startTime, 1);
  assert.equal(countdownMeters.length, 5);
  assert.equal(countdownMeters[0].startTime - askPill.startTime, 1);
  assert.equal(countdownMeters[4].endTime - countdownMeters[0].startTime, 5);
  assert.ok(ansKaraoke);
  assert.equal(ansKaraoke.startTime - askPill.startTime, 6);

  // Word-boundary mapping preserves explanation words on ansKaraoke's cue even though qIdx was silent
  const fakeDataCues: TranscriptCue[] = [
    { id: 's0', start: 0, end: 4, text: 'intro', words: [{ word: 'Hôm nay', start: 0, end: 0.5 }] },
    { id: 's1', start: 4, end: 4, text: '', words: [] },
    {
      id: 's2',
      start: 10,
      end: 24,
      text: 'Đáp án đúng là B',
      words: [
        { word: 'Đáp', start: 10, end: 10.4 },
        { word: 'án', start: 10.4, end: 10.8 },
      ],
    },
  ];
  const syncedCues = mapBatchWordBoundariesToProjectCues(proj.cues, batch.cardMapping, fakeDataCues);
  assert.equal(syncedCues.length, 3);
  assert.equal(syncedCues[1].words.length, 0);
  assert.equal(syncedCues[2].words[0]?.word, 'Đáp');

  // 5. Source-mode starter builder for Japanese N4 creates silent quiz starter lesson
  const jaSourceStarter = buildStarterLessonForLanguage('ja', 'Tiếng Việt', 'N4', {
    creationMode: 'source',
  });
  assert.equal(jaSourceStarter.mode, 'quiz');
  assert.equal(jaSourceStarter.cards[0]?.type, 'intro');
  assert.equal(jaSourceStarter.cards[0]?.ttsText, '');
  const jaQuizCards = jaSourceStarter.cards.filter((c) => c.type === 'quiz');
  assert.ok(jaQuizCards.length >= 1);
  for (const qc of jaQuizCards) {
    assert.equal(qc.silentQuestion, true);
    assert.equal(qc.questionWaitSec, 1);
    assert.equal(qc.thinkSec, 5);
    assert.equal(qc.ttsText, '');
    assert.ok((qc.explanationSpeech || '').length > 20);
  }
});

test('Từ Bài / Link quiz focus options, sentence-order prompt rule, 2-item stage strip, and non-overlapping 9:16 + 16:9 quiz layouts', () => {
  // 1. Focus options contain random + core quiz types and ZERO no-quiz options
  assert.ok(SOURCE_QUIZ_FOCUS_OPTIONS.some((o) => o.id === 'random'));
  assert.ok(SOURCE_QUIZ_FOCUS_OPTIONS.some((o) => o.id === 'sentence-order'));
  assert.ok(SOURCE_QUIZ_FOCUS_OPTIONS.some((o) => o.id === 'vocab-mcq'));
  assert.ok(SOURCE_QUIZ_FOCUS_OPTIONS.some((o) => o.id === 'grammar-mcq'));
  assert.equal(SOURCE_QUIZ_FOCUS_OPTIONS.length, 6);

  // 2. Sentence-ordering prompt explicitly instructs NOT explaining 3 wrong options and explains positions 1->2->3->4
  const orderPrompt = buildEnglishReelsWebAiPrompt({
    sourceText: '',
    mode: 'quiz',
    quizFocus: 'sentence-order',
    targetLang: 'Tiếng Việt',
    learningLanguage: 'ja',
    level: 'N4',
    durationMinutes: 10,
  });
  assert.match(orderPrompt, /KHÔNG giải thích tại sao 3 phương án kia sai|KHÔNG nói tại sao 3 phương án kia sai/i);
  assert.match(orderPrompt, /Vị trí 1.*Vị trí 2.*Vị trí 3.*Vị trí 4/i);

  // 3. Quiz starter & parsed project: 2-item reel-stage strip, no duplicate answer cards, large quiz-options layout
  const orderStarter = buildStarterLessonForLanguage('ja', 'Tiếng Việt', 'N4', {
    creationMode: 'source',
    quizFocus: 'sentence-order',
  });
  const quizCards = orderStarter.cards.filter((c) => c.type === 'quiz');
  assert.ok(quizCards.length >= 1);
  assert.equal(detectQuizCategoryLabel(quizCards[0], 'vi'), 'Sắp xếp câu');

  const proj = reelCardsToLessonProject(orderStarter.cards, {
    title: orderStarter.title,
    targetLang: 'Tiếng Việt',
    learningLanguage: 'ja',
    compositionId: 'story-scenes',
  });

  // Duplicate / redundant answer components are completely removed
  assert.equal(proj.elements.some((e) => e.id.startsWith('reel-q-ans-prop-')), false);
  assert.equal(proj.elements.some((e) => e.id.startsWith('reel-q-ask-prop-')), false);
  assert.equal(proj.elements.some((e) => e.id.startsWith('reel-qcard-post-')), false);

  const stageStrip = proj.elements.find((e) => e.id === 'reel-stage-1');
  assert.ok(stageStrip && stageStrip.props.kind === 'comparison-strip');
  assert.equal(stageStrip.props.singleRow, true);
  assert.equal(stageStrip.props.items.length, 2);
  assert.equal(stageStrip.props.items[0].label, 'Sắp xếp câu');
  assert.match(stageStrip.props.items[1].label, /^Câu 1 \/ \d+$/);

  const qCard = proj.elements.find((e) => e.id === 'reel-qcard-1');
  const qOpts = proj.elements.find((e) => e.id === 'reel-quiz-opts-1');
  assert.ok(qCard && qCard.props.kind === 'sentence-card');
  assert.ok(qOpts && qOpts.props.kind === 'comparison-strip');
  assert.equal(qOpts.props.layoutStyle, 'quiz-options');
  assert.equal(qCard.startTime, stageStrip.startTime);
  assert.equal(qCard.endTime, stageStrip.endTime);
  assert.equal(qOpts.startTime, stageStrip.startTime);
  assert.equal(qOpts.endTime, stageStrip.endTime);

  // 4. Verify zero overlaps across 9:16 (1080x1920) & 16:9 (1920x1080) during question & reveal timestamps
  //    for BOTH regular sentence-order/MCQ AND reading-quiz (with contextExcerpt)
  const readingStarter = buildStarterLessonForLanguage('ja', 'Tiếng Việt', 'N4', {
    creationMode: 'source',
    quizFocus: 'reading-quiz',
  });
  const compositions = ['story-scenes', 'cartoon-host'] as const;
  const aspects = [
    { ratio: '9:16' as const, w: 1080, h: 1920, label: '9:16' },
    { ratio: '16:9' as const, w: 1920, h: 1080, label: '16:9' },
  ] as const;

  for (const starterSample of [
    { name: 'sentence-order', cards: orderStarter.cards },
    { name: 'reading-quiz', cards: readingStarter.cards },
  ]) {
    for (const comp of compositions) {
      const compProj = reelCardsToLessonProject(starterSample.cards, {
        title: 'Chọn đúng trợ từ chỉ nơi gặp gỡ? | 初中級者向け (日本語 N4)',
        targetLang: 'Tiếng Việt',
        learningLanguage: 'ja',
        compositionId: comp,
      });
      const sampleStageStrip = compProj.elements.find((e) => e.id === 'reel-stage-1')!;
      const firstQuizStart = sampleStageStrip.startTime;
      const checkTimes = [firstQuizStart + 2.2, firstQuizStart + 7.5];

      for (const aspect of aspects) {
        for (const t of checkTimes) {
          const titleBox = resolveLessonTitleBox(compProj, aspect.ratio, t);
          const resolvedMap = resolveElementLayoutForAspect(
            compProj.elements,
            t,
            aspect.ratio,
            undefined,
            comp,
            titleBox,
          );

          // Ensure top stage strip clears wrapped lesson title box whenever their horizontal spans overlap
          if (titleBox) {
            const stripLayout = resolvedMap.get('reel-stage-1')!;
            const stripHalf = estimateElementHalfExtents(sampleStageStrip);
            const sScale = stripLayout.scale || 1;
            const stripLeft = stripLayout.x - stripHalf.halfW * sScale;
            const stripRight = stripLayout.x + stripHalf.halfW * sScale;
            const titleLeft = titleBox.x - titleBox.width / 2;
            const titleRight = titleBox.x + titleBox.width / 2;
            const horizOverlap = stripRight > titleLeft && stripLeft < titleRight;
            if (horizOverlap) {
              const stripTop = stripLayout.y - stripHalf.halfH * sScale;
              const titleBottom = titleBox.y + titleBox.height / 2;
              assert.ok(
                stripTop >= titleBottom - 4,
                `${starterSample.name} ${comp} ${aspect.label}: stage strip top (${stripTop}) overlapped title bottom (${titleBottom})`,
              );
            }
          }

          const overlaps = detectActiveStageOverlaps(compProj.elements, resolvedMap, t, titleBox);
          assert.equal(
            overlaps.length,
            0,
            `${starterSample.name} ${comp} ${aspect.label} @t=${t.toFixed(1)}s had overlaps: ${JSON.stringify(overlaps)}`,
          );
        }
      }
    }
  }
});

test('dense N1 reading quiz enlarges full-width components, drops redundant translation/pills/chrome, omits host when cramped, and keeps intro concise', () => {
  // 1. cardLeavesRoomForIllustration distinguishes compact vs dense cards
  assert.equal(cardLeavesRoomForIllustration({ type: 'intro', content: 'Hôm nay làm 5 câu Đọc hiểu.' }), true);
  assert.equal(cardLeavesRoomForIllustration({ type: 'outro', content: 'Tổng kết bài học.' }), true);
  assert.equal(
    cardLeavesRoomForIllustration({
      type: 'quiz',
      content: '正しい助詞はどれですか。',
      options: ['に', 'で', 'へ', 'を'],
    }),
    true,
  );
  assert.equal(
    cardLeavesRoomForIllustration({
      type: 'quiz',
      content: '筆者の主張として最も適切なものはどれか。',
      contextExcerpt:
        '在宅勤務は通勤時間の削減など多くの利点がある一方で、業務負担の偏りが見えにくくなる盲点がある。',
      options: [
        '通勤時間が削減される以上、負担の偏りを問題にする必要はない。',
        '各家庭の事情を各自で調整することこそ、最善の方法だ。',
        '在宅勤務の利点を活かしつつ負担の偏りを防ぐには、組織全体で業務配分を見直す必要がある。',
        '育児や介護を担う者は、在宅勤務を利用しない方がよい。',
      ],
    }),
    false,
  );

  // 2. Concise Intro & non-translated quiz rules in rule-based, starter & prompt builders
  const rb = buildReelCardsRuleBased(
    `在宅勤務の利点を活かしつつ負担の偏りを防ぐには、組織全体で業務配分を見直す必要がある。
Q1. 筆者の主張として最も適切なものはどれか。
A) 通勤時間が削減される以上、問題にする必要はない。
B) 各家庭の事情を各自で調整することこそ最善の方法だ。
C) 在宅勤務の利点を活かしつつ、組織全体で業務配分を見直す必要がある。
D) 在宅勤務を利用しないことで仕事と生活の均衡を保つべきだ。
Answer: C`,
    { mode: 'reading', targetLang: 'vi', learningLanguage: 'ja', silentQuiz: true },
  );
  const rbIntro = rb.cards.find((c) => c.type === 'intro')!;
  assert.ok(rbIntro);
  assert.match(rbIntro.content, /1 câu/);
  assert.doesNotMatch(rbIntro.content, /Tóm tắt/i);
  const rbQuiz = rb.cards.find((c) => c.type === 'quiz')!;
  assert.ok(rbQuiz);
  assert.equal(rbQuiz.translation, undefined);

  const starterReading = buildStarterLessonForLanguage('ja', 'Tiếng Việt', 'N1', {
    creationMode: 'source',
    quizFocus: 'reading-quiz',
  });
  const starterIntro = starterReading.cards.find((c) => c.type === 'intro')!;
  assert.equal(starterIntro.translation, undefined);
  assert.ok(starterIntro.content.length <= 90, `Intro too verbose: ${starterIntro.content}`);
  const starterQuiz = starterReading.cards.find((c) => c.type === 'quiz')!;
  assert.equal(starterQuiz.translation, undefined);

  const sourcePrompt = buildEnglishReelsWebAiPrompt({
    sourceText: 'Sample text',
    mode: 'reading',
    quizFocus: 'reading-quiz',
    targetLang: 'Tiếng Việt',
    learningLanguage: 'ja',
    level: 'N1',
  });
  assert.match(sourcePrompt, /KHÔNG giải thích chi tiết nội dung hay tóm tắt bài đọc/);
  assert.match(sourcePrompt, /CÂU HỎI QUIZ KHÔNG CẦN DỊCH/);

  // 3. Parse pasted AI N1 JSON (even if it contains spurious quiz translation) and build project with cartoon-host
  const pastedN1Json = JSON.stringify({
    title: '在宅勤務の盲点とは？負担の偏りを見抜けるか | 日本語上級者向け (N1)',
    cards: [
      {
        type: 'intro',
        badge: 'INTRO',
        title: 'Đọc hiểu N1',
        content: 'Hôm nay chúng ta sẽ cùng làm 1 câu Đọc hiểu.',
        explanationSpeech: 'Hôm nay chúng ta sẽ cùng làm 1 câu Đọc hiểu.',
      },
      {
        type: 'quiz',
        quizCategory: 'Đọc hiểu',
        badge: 'QUIZ',
        title: 'Câu 1',
        contextExcerpt:
          '在宅勤務は柔軟な働き方として導入される例が増えたが、業務が見えにくい環境では一部に負荷が偏りやすい。在宅勤務の利点を活かしつつ負担の偏りを防ぐには、個人の努力だけに頼らず、組織全体で業務配分を見直す仕組みが欠かせない。',
        content: '筆者の主張として最も適切なものはどれか。',
        translation: 'Which statement best captures the author’s main argument?',
        options: [
          '通勤時間が削減される以上、在宅勤務に伴う負担の偏りを問題にする必要はない。',
          '業務負荷の判断を各人の裁量に委ねることこそ、負担の偏りを解消する最も有効な方法だ。',
          '在宅勤務の利点を活かしつつ負担の偏りを防ぐには、組織全体で業務配分を見直す必要がある。',
          '育児や介護を担う者は、在宅勤務を利用しないことで仕事と生活の均衡を保つべきだ。',
        ],
        answerIndex: 2,
        silentQuestion: true,
        questionWaitSec: 1,
        explanationSpeech:
          'Đáp án đúng là C. Tác giả nhấn mạnh cần rà soát lại phân bổ công việc trong toàn tổ chức.',
      },
      {
        type: 'outro',
        badge: 'OUTRO',
        title: 'Tổng kết',
        content: 'Bạn vừa hoàn thành 1 câu Đọc hiểu N1!',
        explanationSpeech: 'Bạn vừa hoàn thành 1 câu Đọc hiểu N1!',
      },
    ],
  });

  const parsed = parseEnglishReelsAiJson(pastedN1Json);
  assert.ok(parsed);
  assert.equal(parsed.cards.length, 3);
  assert.equal(parsed.cards[1].translation, undefined, 'Quiz translation should be stripped');

  const proj = reelCardsToLessonProject(parsed.cards, {
    title: parsed.title,
    targetLang: 'English',
    learningLanguage: 'ja',
    compositionId: 'cartoon-host',
    aspectRatio: '9:16',
  });

  // Cartoon-host present on Intro & Outro, OMITTED during cramped Reading Quiz card
  const hostEls = proj.elements.filter(
    (e) => e.props.kind === 'illustration-prop' && e.props.variant === 'cartoon-host',
  );
  assert.equal(hostEls.length, 2, `Expected intro & outro host segments, got ${hostEls.length}`);
  const qCardEl = proj.elements.find((e) => e.id === 'reel-qcard-1')!;
  assert.ok(qCardEl);
  for (const h of hostEls) {
    const overlapsQuizTime = h.startTime < qCardEl.endTime - 0.05 && h.endTime > qCardEl.startTime + 0.05;
    assert.equal(overlapsQuizTime, false, `Cartoon host ${h.id} should not appear during dense reading quiz`);
  }

  // No ✓ CORRECT: C pill, no countdown-meter on dense reading quiz, no question subtext, no Correct Answer pill
  assert.equal(proj.elements.find((e) => e.id === 'reel-q-pill-ans-1'), undefined);
  assert.equal(
    proj.elements.filter((e) => e.id.startsWith('reel-q-countdown-meter-1-')).length,
    0,
  );
  assert.equal((qCardEl.props as { subtext?: string }).subtext, undefined);
  assert.ok(qCardEl.layout.width >= 960);

  const contextEl = proj.elements.find((e) => e.id === 'reel-q-context-1')!;
  assert.ok(contextEl);
  assert.ok(contextEl.layout.width >= 960);
  if (contextEl.props.kind === 'illustration-prop') {
    assert.equal(contextEl.props.data?.title || '', '');
    assert.equal(contextEl.props.data?.formula || '', '');
  }

  const optsEl = proj.elements.find((e) => e.id === 'reel-quiz-opts-1')!;
  assert.ok(optsEl);
  assert.ok(optsEl.layout.width >= 960);
  assert.ok(optsEl.layout.scale >= 0.9, `Expected uncramped scale >= 0.9, got ${optsEl.layout.scale}`);
  if (optsEl.props.kind === 'comparison-strip') {
    for (const item of optsEl.props.items) {
      assert.equal(item.sublabel, undefined, `Should not emit overlapping sublabel pill: ${item.sublabel}`);
    }
  }

  // Zero overlaps in both 9:16 and 16:9 across countdown & reveal
  const testTimes = [qCardEl.startTime + 2.2, qCardEl.endTime - 1.5];
  for (const ratio of ['9:16', '16:9'] as const) {
    for (const t of testTimes) {
      const titleBox = resolveLessonTitleBox(proj, ratio, t);
      const map = resolveElementLayoutForAspect(proj.elements, t, ratio, undefined, 'cartoon-host', titleBox);
      const overlaps = detectActiveStageOverlaps(proj.elements, map, t, titleBox);
      assert.equal(overlaps.length, 0, `${ratio} @t=${t.toFixed(1)}s had overlaps: ${JSON.stringify(overlaps)}`);
    }
  }
});

test('Outro defaults localize across all video languages while preserving custom Outro text', () => {
  const ja = getLocalizedOutroDefaults('ja');
  assert.match(ja.outroLine1, /ご視聴|ありがとう/);
  assert.equal(isDefaultOutroPair(ja.outroLine1, ja.outroLine2), true);

  const vi = getLocalizedOutroDefaults('vi');
  assert.match(vi.outroLine1, /Cảm ơn/);
  assert.equal(isDefaultOutroPair(vi.outroLine1, vi.outroLine2), true);

  const en = getLocalizedOutroDefaults('en');
  assert.equal(en.outroLine1, 'Thanks for watching!');
  assert.equal(isDefaultOutroPair(en.outroLine1, en.outroLine2), true);

  for (const lang of ['zh', 'ko', 'fr', 'es', 'de'] as const) {
    const loc = getLocalizedOutroDefaults(lang);
    assert.ok(loc.outroLine1.length > 0 && loc.outroLine2.length > 0, `Missing Outro text for ${lang}`);
    assert.equal(isDefaultOutroPair(loc.outroLine1, loc.outroLine2), true, `Expected ${lang} defaults recognized by isDefaultOutroPair`);
  }

  assert.equal(isDefaultOutroPair('My Custom Channel Outro', 'Subscribe now'), false);

  assert.equal(inferLangFromTextSample('Xin chào các bạn hôm nay chúng ta học'), 'vi');
  assert.equal(inferLangFromTextSample('今日はカフェで練習しましょう。'), 'ja');
  assert.equal(inferLangFromTextSample('今天我们一起来学习中文。'), 'zh');
  assert.equal(inferLangFromTextSample('오늘도 열심히 공부해요.'), 'ko');
  assert.equal(inferLangFromTextSample('Guten Tag, schöne Grüße!'), 'de');
  assert.equal(inferLangFromTextSample('¿Cómo estás hoy? ¡Gracias!'), 'es');
  assert.equal(inferLangFromTextSample("Aujourd'hui nous allons pratiquer."), 'fr');
  assert.equal(inferLangFromTextSample('Stop using basic phrases today.'), 'en');
});

test('All 7 visual & animation toolkits (including tw-* and sh-* catalog variants) are available across every tab and Batch prompt', () => {
  const variants = new Set(VECTOR_COMPONENT_CATALOG.map((c) => c.variant));
  for (const newVariant of [
    'tw-utility-card',
    'tw-metric-grid',
    'tw-gradient-pill',
    'sh-card-badge',
    'sh-tabs-compare',
    'sh-callout-alert',
  ] as const) {
    assert.ok(variants.has(newVariant), `VECTOR_COMPONENT_CATALOG missing ${newVariant}`);
  }
  assert.ok(getEffectiveVectorCatalog().some((c) => c.variant === 'tw-utility-card'));

  const cues: TranscriptCue[] = [
    { id: 'c1', start: 0, end: 3.5, text: 'Stop saying want water at restaurants.', words: [] },
    { id: 'c2', start: 3.5, end: 7, text: 'Say could I get some water instead.', words: [] },
  ];

  const prompts = [
    buildSceneGenerationPrompt(cues, { learningLanguage: 'en', level: 'B1' }),
    buildEnglishReelsWebAiPrompt({ sourceText: 'Practice natural phrasing.', mode: 'vocab', learningLanguage: 'en', targetLang: 'Tiếng Việt' }),
    buildAiCreatorWebAiPrompt({ topicHint: 'Natural requests', learningLanguage: 'en', level: 'B1', durationMinutes: 2, targetLang: 'Tiếng Việt' }),
    buildTranslationChallengePrompt({ topicHint: 'Polite dining', learningLanguage: 'en', level: 'B1', durationMinutes: 2, targetLang: 'Tiếng Việt' }),
    buildReadingWebAiPrompt({ mode: 'topic', topic: 'Morning habits', learningLanguage: 'en', level: 'B1', durationMinutes: 2 }),
    ...generateBatchPromptsForTopics({ subTab: 'studio', topics: ['Cafe ordering'], learningLanguage: 'en', level: 'B1', promptCount: 1 }).map((p) => p.promptText),
    ...generateBatchPromptsForTopics({ subTab: 'creator', topics: ['Cafe ordering'], learningLanguage: 'en', level: 'B1', promptCount: 1 }).map((p) => p.promptText),
    ...generateBatchPromptsForTopics({ subTab: 'translation', topics: ['Cafe ordering'], learningLanguage: 'en', level: 'B1', promptCount: 1 }).map((p) => p.promptText),
    ...generateBatchPromptsForTopics({ subTab: 'reading', topics: ['Cafe ordering'], learningLanguage: 'en', level: 'B1', promptCount: 1 }).map((p) => p.promptText),
  ];

  const requiredToolkits = [
    'Bootstrap 5',
    'Tailwind CSS 4',
    'shadcn/ui',
    'Modern CSS',
    'SVG',
    'Custom Primitives',
    'OOXML Animation',
  ];

  prompts.forEach((p, idx) => {
    for (const tk of requiredToolkits) {
      assert.ok(p.includes(tk), `Prompt #${idx} missing toolkit "${tk}"`);
    }
  });

  const zipBundle = buildBatchPromptZipBundle({
    subTab: 'studio',
    zipName: 'Studio_Test.zip',
    items: [{ fileName: '01_test.txt', topic: 'Test', promptText: prompts[0] }],
  });
  for (const tk of requiredToolkits) {
    assert.ok(zipBundle['00_BATCH_MANIFEST.json'].includes(tk), `Batch manifest missing toolkit "${tk}"`);
  }
});












