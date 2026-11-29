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
  DocumentaryScene,
  DocumentaryStoryboard,
} from '../../engine/documentarySchema';
import {
  DocumentarySceneSvg,
  getArchivalPhotoFrameRect,
  getDocumentaryDimensions,
} from './DocumentarySvgTemplates';

export interface DocumentaryCompositionProps {
  storyboard: DocumentaryStoryboard;
  aspectRatio: DocumentaryAspectRatio;
  resolvedAssetsBySceneId: Record<string, string>;
  audioUrl?: string | null;
  showNarrationCaption?: boolean;
}

const SceneTransitionWrapper: React.FC<{
  scene: DocumentaryScene;
  durationInFrames: number;
  aspectRatio: DocumentaryAspectRatio;
  resolvedImageUrl?: string;
  showNarrationCaption: boolean;
}> = ({
  scene,
  durationInFrames,
  aspectRatio,
  resolvedImageUrl,
  showNarrationCaption,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fadeFrames = Math.min(10, Math.floor(durationInFrames / 5));
  const hasVideo = Boolean(scene.videoUrl);
  const { width, height } = getDocumentaryDimensions(aspectRatio);
  const frameRect = getArchivalPhotoFrameRect(aspectRatio);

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
                objectFit: 'cover',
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
              objectFit: 'cover',
            }}
          />
        )
      ) : null}
      <AbsoluteFill style={{ zIndex: 2, pointerEvents: 'none' }}>
        <DocumentarySceneSvg
          scene={scene}
          localFrame={frame}
          durationFrames={durationInFrames}
          fps={fps}
          aspectRatio={aspectRatio}
          resolvedImageUrl={resolvedImageUrl}
          hasVideoBackdrop={hasVideo}
          showNarrationCaption={showNarrationCaption}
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
      {timedSequences.map(({ scene, from, durationInFrames }) => (
        <Sequence key={scene.id} from={from} durationInFrames={durationInFrames}>
          <SceneTransitionWrapper
            scene={scene}
            durationInFrames={durationInFrames}
            aspectRatio={aspectRatio}
            resolvedImageUrl={
              resolvedAssetsBySceneId[scene.id] ||
              scene.archivalPhotoData?.imageUrl ||
              scene.documentZoomData?.imageUrl
            }
            showNarrationCaption={showNarrationCaption}
          />
        </Sequence>
      ))}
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
