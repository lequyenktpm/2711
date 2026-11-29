import React from 'react';
import {
  AbsoluteFill,
  Audio,
  interpolate,
  Sequence,
  useCurrentFrame,
  useVideoConfig,
  Video,
} from 'remotion';
import {
  DocumentaryAspectRatio,
  DocumentaryLanguage,
  DocumentaryScene,
  DocumentaryStoryboard,
  getSceneOverlays,
} from '../../engine/documentarySchema';
import {
  DocumentaryPreviewTarget,
  DocumentarySceneSvg,
  getArchivalPhotoFrameRect,
  getDocumentaryDimensions,
  isDenseDetailScene,
} from './DocumentarySvgTemplates';

export interface DocumentaryCompositionProps {
  storyboard: DocumentaryStoryboard;
  aspectRatio: DocumentaryAspectRatio;
  resolvedAssetsBySceneId: Record<string, string>;
  audioUrl?: string | null;
  showNarrationCaption?: boolean;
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
  selectedTarget?: DocumentaryPreviewTarget | null;
  onSelectTarget?: (target: DocumentaryPreviewTarget) => void;
}> = ({
  scene,
  durationInFrames,
  aspectRatio,
  language,
  resolvedImageUrl,
  showNarrationCaption,
  selectedTarget,
  onSelectTarget,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fadeFrames = Math.min(10, Math.floor(durationInFrames / 5));
  const hasVideo = Boolean(scene.videoUrl);
  const { width, height } = getDocumentaryDimensions(aspectRatio);
  const isDense = isDenseDetailScene(scene);
  const overlayCount = isDense
    ? 0
    : getSceneOverlays(scene).filter(
        (ov) => typeof ov.x !== 'number' || typeof ov.y !== 'number',
      ).length;
  const frameRect = getArchivalPhotoFrameRect(aspectRatio, overlayCount, scene.layoutMode);

  const opacity =
    fadeFrames > 1
      ? interpolate(
          frame,
          [0, fadeFrames, Math.max(fadeFrames + 1, durationInFrames - fadeFrames), durationInFrames],
          [0.96, 1, 1, 0.7],
          { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
        )
      : 1;

  return (
    <AbsoluteFill style={{ backgroundColor: '#0B0E14', opacity }}>
      {hasVideo && scene.videoUrl ? (
        scene.templateId === 'archival-photo' ? (
          <div
            style={{
              position: 'absolute',
              left: `${(frameRect.padX / width) * 100}%`,
              top: `${(frameRect.frameY / height) * 100}%`,
              width: `${(frameRect.frameW / width) * 100}%`,
              height: `${(frameRect.frameH / height) * 100}%`,
              overflow: 'hidden',
              borderRadius: '8px',
            }}
          >
            <Video
              src={scene.videoUrl}
              muted
              loop
              style={{
                width: '100%',
                height: '100%',
                objectFit: isDense ? 'contain' : 'cover',
              }}
            />
          </div>
        ) : (
          <Video
            src={scene.videoUrl}
            muted
            loop
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              objectFit: isDense ? 'contain' : 'cover',
            }}
          />
        )
      ) : null}
      <AbsoluteFill style={{ zIndex: 2, pointerEvents: onSelectTarget ? 'auto' : 'none' }}>
        <DocumentarySceneSvg
          scene={scene}
          localFrame={frame}
          durationFrames={durationInFrames}
          fps={fps}
          aspectRatio={aspectRatio}
          language={language}
          resolvedImageUrl={resolvedImageUrl}
          hasVideoBackdrop={hasVideo}
          showNarrationCaption={showNarrationCaption}
          selectedTarget={selectedTarget}
          onSelectTarget={onSelectTarget}
        />
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

export const DocumentaryComposition: React.FC<DocumentaryCompositionProps> = ({
  storyboard,
  aspectRatio,
  resolvedAssetsBySceneId,
  audioUrl,
  showNarrationCaption = true,
  selectedTarget,
  onSelectTarget,
}) => {
  const { fps } = useVideoConfig();

  let frameCursor = 0;
  const timedSequences = storyboard.scenes.map((scene) => {
    const durationInFrames = Math.max(15, Math.round(scene.durationSec * fps));
    const from = frameCursor;
    frameCursor += durationInFrames;
    return {
      scene,
      from,
      durationInFrames,
    };
  });

  return (
    <AbsoluteFill style={{ backgroundColor: '#0B0E14' }}>
      {audioUrl ? <Audio src={audioUrl} /> : null}
      {timedSequences.map(({ scene, from, durationInFrames }) => {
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
              scene={resolvedSceneForRender}
              durationInFrames={durationInFrames}
              aspectRatio={aspectRatio}
              language={storyboard.language}
              resolvedImageUrl={resolvedImageUrl}
              showNarrationCaption={showNarrationCaption}
              selectedTarget={selectedTarget}
              onSelectTarget={onSelectTarget}
            />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};

export function computeDocumentaryTotalFrames(
  storyboard: DocumentaryStoryboard,
  fps: number,
): number {
  const sum = storyboard.scenes.reduce(
    (acc, s) => acc + Math.max(15, Math.round(s.durationSec * fps)),
    0,
  );
  return Math.max(30, sum);
}
