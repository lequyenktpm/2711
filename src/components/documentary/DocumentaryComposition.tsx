import React from 'react';
import {
  AbsoluteFill,
  Audio,
  Freeze,
  Sequence,
  useCurrentFrame,
  useVideoConfig,
  Video,
} from 'remotion';
import {
  computeSyncedVideoSeekSec,
  DocumentaryAspectRatio,
  DocumentaryLanguage,
  DocumentaryScene,
  DocumentaryStoryboard,
  getSceneOverlays,
  getDocumentarySceneFrames,
  getDocumentaryVideoUrl,
  hasPowerPointVideo,
} from '../../engine/documentarySchema';
import {
  DocumentaryOutroSvg,
  DocumentaryPreviewTarget,
  DocumentarySceneSvg,
  DocumentaryWatermarkSvg,
  getArchivalPhotoFrameRect,
  getDocumentaryDimensions,
  isDenseDetailScene,
  useDocumentaryPreviewImage,
} from './DocumentarySvgTemplates';
import type { SubtitleDisplayConfig, WatermarkOutroConfig } from '../../engine/types';

export interface DocumentaryCompositionProps {
  storyboard: DocumentaryStoryboard;
  aspectRatio: DocumentaryAspectRatio;
  resolvedAssetsBySceneId: Record<string, string>;
  audioUrl?: string | null;
  showNarrationCaption?: boolean;
  captionConfig?: SubtitleDisplayConfig;
  watermarkOutro?: WatermarkOutroConfig;
  selectedTarget?: DocumentaryPreviewTarget | null;
  onSelectTarget?: (target: DocumentaryPreviewTarget) => void;
}

const SceneTransitionWrapper: React.FC<{
  scene: DocumentaryScene;
  durationInFrames: number;
  aspectRatio: DocumentaryAspectRatio;
  language?: DocumentaryLanguage;
  resolvedImageUrl?: string;
  showNarrationCaption: boolean;
  captionConfig?: SubtitleDisplayConfig;
  useDrawableFallback?: boolean;
  selectedTarget?: DocumentaryPreviewTarget | null;
  onSelectTarget?: (target: DocumentaryPreviewTarget) => void;
}> = ({
  scene,
  durationInFrames,
  aspectRatio,
  language,
  resolvedImageUrl,
  showNarrationCaption,
  captionConfig,
  useDrawableFallback,
  selectedTarget,
  onSelectTarget,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const videoUrl = getDocumentaryVideoUrl(scene);
  const readyImageUrl = useDocumentaryPreviewImage(resolvedImageUrl, useDrawableFallback);
  const [measuredDuration, setMeasuredDuration] = React.useState(0);
  const isPowerPoint = hasPowerPointVideo(scene);
  const { width, height } = getDocumentaryDimensions(aspectRatio);
  const isDense = isDenseDetailScene(scene);
  const overlayCount = isDense
    ? 0
    : getSceneOverlays(scene).filter(
        (ov) => typeof ov.x !== 'number' || typeof ov.y !== 'number',
      ).length;
  const frameRect = getArchivalPhotoFrameRect(aspectRatio, overlayCount, scene.layoutMode);
  const sync = computeSyncedVideoSeekSec(0, durationInFrames / fps, {
    clipDurationSec: measuredDuration || scene.videoClipEndSec || (scene.videoClipStartSec || 0) + scene.durationSec,
    clipStartSec: scene.videoClipStartSec,
    clipEndSec: scene.videoClipEndSec,
    syncMode: scene.videoSyncMode,
  });
  const mediaFrames = (sync.effectiveClipEnd - sync.effectiveClipStart) * fps;
  const isHolding = scene.videoSyncMode === 'hold-last-frame';
  const lastFrame = Math.max(0, Math.ceil(mediaFrames) - 1);
  const insetVideo = !isPowerPoint && scene.templateId === 'archival-photo';

  return (
    <AbsoluteFill style={{ backgroundColor: '#0B0E14' }}>
      {videoUrl && (
        <div style={insetVideo ? {
          position: 'absolute',
          left: `${(frameRect.padX / width) * 100}%`,
          top: `${(frameRect.frameY / height) * 100}%`,
          width: `${(frameRect.frameW / width) * 100}%`,
          height: `${(frameRect.frameH / height) * 100}%`,
          overflow: 'hidden',
          borderRadius: '8px',
        } : { position: 'absolute', inset: 0 }}>
          <Freeze frame={lastFrame} active={isHolding && frame > lastFrame && Boolean(measuredDuration || scene.videoClipEndSec)}>
            <Video
              src={videoUrl}
              muted
              onLoadedMetadata={(event) => setMeasuredDuration(event.currentTarget.duration)}
              trimBefore={sync.effectiveClipStart * fps}
              trimAfter={measuredDuration || scene.videoClipEndSec ? sync.effectiveClipEnd * fps : undefined}
              playbackRate={sync.playbackRate}
              loop={scene.videoSyncMode === 'loop'}
              style={{ width: '100%', height: '100%', objectFit: isPowerPoint || isDense ? 'contain' : 'cover' }}
            />
          </Freeze>
        </div>
      )}
      <AbsoluteFill style={{ zIndex: 2, pointerEvents: onSelectTarget ? 'auto' : 'none' }}>
        <DocumentarySceneSvg
          scene={scene}
          localFrame={frame}
          durationFrames={durationInFrames}
          fps={fps}
          aspectRatio={aspectRatio}
          language={language}
          resolvedImageUrl={readyImageUrl}
          useDrawableFallback={useDrawableFallback}
          hasVideoBackdrop={Boolean(videoUrl)}
          captionConfig={captionConfig}
          showNarrationCaption={showNarrationCaption}
          selectedTarget={selectedTarget}
          onSelectTarget={onSelectTarget}
        />
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const OutroSequenceView: React.FC<{
  config: WatermarkOutroConfig;
  aspectRatio: DocumentaryAspectRatio;
  durationInFrames: number;
  title?: string;
  language?: DocumentaryLanguage;
}> = ({ config, aspectRatio, durationInFrames, title, language }) => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ backgroundColor: '#0B0E14' }}>
      <DocumentaryOutroSvg
        config={config}
        aspectRatio={aspectRatio}
        localFrame={frame}
        durationFrames={durationInFrames}
        title={title}
        language={language}
      />
    </AbsoluteFill>
  );
};

export const DocumentaryComposition: React.FC<DocumentaryCompositionProps> = ({
  storyboard,
  aspectRatio,
  resolvedAssetsBySceneId,
  audioUrl,
  showNarrationCaption = true,
  captionConfig,
  watermarkOutro,
  selectedTarget,
  onSelectTarget,
}) => {
  const { fps } = useVideoConfig();
  const currentFrame = useCurrentFrame();
  const effectiveWmOutro = watermarkOutro || storyboard.watermarkOutro;

  let frameCursor = 0;
  const timedSequences = storyboard.scenes.map((scene) => {
    const durationInFrames = getDocumentarySceneFrames(scene, fps);
    const from = frameCursor;
    frameCursor += durationInFrames;
    return {
      scene,
      from,
      durationInFrames,
    };
  });

  const outroFrames =
    effectiveWmOutro && Number(effectiveWmOutro.outroSeconds) > 0
      ? Math.max(15, Math.round(Number(effectiveWmOutro.outroSeconds) * fps))
      : 0;
  const outroFrom = frameCursor;

  return (
    <AbsoluteFill style={{ backgroundColor: '#0B0E14' }}>
      {audioUrl ? <Audio src={audioUrl} /> : null}
      {timedSequences.filter(({ from, durationInFrames }) => currentFrame >= from && currentFrame < from + durationInFrames).map(({ scene, from, durationInFrames }) => {
        const linkedAssetId =
          scene.assetId ||
          scene.archivalPhotoData?.assetId ||
          scene.documentZoomData?.assetId ||
          scene.customCompositionData?.assetId;
        const linkedAsset =
          linkedAssetId && Array.isArray(storyboard.assets)
            ? storyboard.assets.find((a) => a.id === linkedAssetId)
            : undefined;
        const resolvedSceneForRender =
          !scene.videoUrl && linkedAsset?.kind === 'video'
            ? { ...scene, videoUrl: linkedAsset.url }
            : scene;
        const resolvedImageUrl =
          resolvedAssetsBySceneId[scene.id] ||
          (linkedAsset && linkedAsset.kind !== 'video' ? linkedAsset.url : undefined) ||
          scene.archivalPhotoData?.imageUrl ||
          scene.documentZoomData?.imageUrl ||
          scene.customCompositionData?.imageUrl ||
          scene.imageUrl;
        return (
          <Sequence key={scene.id} from={from} durationInFrames={durationInFrames}>
            <SceneTransitionWrapper
              key={resolvedSceneForRender.videoUrl || scene.id}
              scene={resolvedSceneForRender}
              durationInFrames={durationInFrames}
              aspectRatio={aspectRatio}
              language={storyboard.language}
              resolvedImageUrl={resolvedImageUrl}
              showNarrationCaption={showNarrationCaption}
              captionConfig={captionConfig}
              useDrawableFallback={storyboard.visualFallbackRequired}
              selectedTarget={selectedTarget}
              onSelectTarget={onSelectTarget}
            />
          </Sequence>
        );
      })}
      {outroFrames > 0 && effectiveWmOutro && (
        <Sequence from={outroFrom} durationInFrames={outroFrames}>
          <OutroSequenceView
            config={effectiveWmOutro}
            aspectRatio={aspectRatio}
            durationInFrames={outroFrames}
            title={storyboard.title}
            language={storyboard.language}
          />
        </Sequence>
      )}
      {effectiveWmOutro?.watermarkEnabled && effectiveWmOutro.watermarkText?.trim() && (
        <AbsoluteFill style={{ zIndex: 25, pointerEvents: 'none' }}>
          <DocumentaryWatermarkSvg config={effectiveWmOutro} aspectRatio={aspectRatio} />
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
};

export function computeDocumentaryTotalFrames(
  storyboard: DocumentaryStoryboard,
  fps: number,
  watermarkOutroOverride?: WatermarkOutroConfig,
): number {
  const sum = storyboard.scenes.reduce(
    (acc, s) => acc + getDocumentarySceneFrames(s, fps),
    0,
  );
  const wm = watermarkOutroOverride || storyboard.watermarkOutro;
  const outroFrames =
    wm && Number(wm.outroSeconds) > 0 ? Math.max(15, Math.round(Number(wm.outroSeconds) * fps)) : 0;
  return Math.max(1, sum + outroFrames);
}
