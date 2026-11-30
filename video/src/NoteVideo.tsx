import React from 'react';
import {AbsoluteFill, Audio, Easing, interpolate, Sequence, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import {C, F} from './brand';
import {Background} from './components/Backgrounds';
import {Actor} from './components/Character';
import {GraphicView, KineticText, Prop, Until} from './components/Elements';
import {Intro, Outro, REVEAL_FRAMES} from './components/Intro';
import {SunLogo} from './components/SunLogo';
import {Scene, Timings, VideoProps} from './types';

// @types/react 19.3 vs Remotion's prop typings disagree on a few DOM handlers; runtime is fine.
const Sound = Audio as unknown as React.FC<{src: string; volume?: number}>;

const T = 16; // scene entry transition length (frames)
const OUTRO_WIPE = 18;

const transitionStyle = (kind: string, p: number): React.CSSProperties => {
	const e = Easing.bezier(0.65, 0, 0.35, 1)(p);
	switch (kind) {
		case 'wipe':
			return {clipPath: `inset(0 0 0 ${(1 - e) * 100}%)`};
		case 'iris':
			return {clipPath: `circle(${e * 120}% at 50% 50%)`};
		case 'sunburst':
			return {clipPath: `circle(${e * 140}% at 50% 100%)`};
		case 'slide':
			return {transform: `translateX(${(1 - e) * 100}%)`};
		case 'push-up':
			return {transform: `translateY(${(1 - e) * 100}%)`};
		case 'zoom':
			return {transform: `scale(${1.4 - 0.4 * e})`, opacity: e};
		case 'spin':
			return {transform: `rotate(${(1 - e) * -90}deg) scale(${0.3 + 0.7 * e})`, opacity: Math.min(1, e * 2)};
		default:
			return {opacity: e};
	}
};

const SceneView: React.FC<{scene: Scene; cast: VideoProps['storyboard']['cast']; frames: number; entry: string | null}> = ({scene, cast, frames, entry}) => {
	const frame = useCurrentFrame();
	const zoom = scene.camera?.zoom ?? [1, 1.07];
	const pan = scene.camera?.panX ?? [0, 0];
	const p = Math.min(1, frame / frames);
	const z = zoom[0] + (zoom[1] - zoom[0]) * p;
	const px = pan[0] + (pan[1] - pan[0]) * p;
	const tp = entry ? Math.min(1, frame / T) : 1;
	const edge = entry === 'wipe' && tp < 1;
	return (
		<AbsoluteFill style={{overflow: 'hidden', ...(entry && tp < 1 ? transitionStyle(entry, tp) : {})}}>
			<AbsoluteFill style={{transform: `scale(${z}) translateX(${px}px)`, transformOrigin: '50% 60%'}}>
				<Background preset={scene.background.preset} time={scene.background.time} />
				{(scene.props ?? []).map((pr, i) => (
					<Until key={`p${i}`} until={pr.until} sceneFrames={frames}>
						<Prop p={pr} sceneFrames={frames} i={i} />
					</Until>
				))}
				{(scene.actors ?? []).map((a, i) =>
					cast[a.id] ? (
						<Until key={`a${i}`} until={a.until} sceneFrames={frames}>
							<Actor cue={a} member={cast[a.id]} sceneFrames={frames} index={i} />
						</Until>
					) : null,
				)}
				{(scene.graphics ?? []).map((g, i) => (
					<Until key={`g${i}`} until={g.until} sceneFrames={frames}>
						<GraphicView g={g} sceneFrames={frames} i={i} />
					</Until>
				))}
				<AbsoluteFill style={{zIndex: 450}}>
					{(scene.actors ?? []).map((a, i) =>
						cast[a.id] ? (
							<Until key={`b${i}`} until={a.until} sceneFrames={frames}>
								<Actor cue={a} member={cast[a.id]} sceneFrames={frames} index={i} layer="bubble" />
							</Until>
						) : null,
					)}
				</AbsoluteFill>
			</AbsoluteFill>
			{scene.kinetic && <KineticText k={scene.kinetic} sceneFrames={frames} />}
			{edge && <div style={{position: 'absolute', top: 0, bottom: 0, left: `${(1 - Easing.bezier(0.65, 0, 0.35, 1)(tp)) * 100}%`, width: 26, marginLeft: -13, background: C.orange, boxShadow: `0 0 40px ${C.orange}`}} />}
		</AbsoluteFill>
	);
};

const Captions: React.FC<{timings: Timings}> = ({timings}) => {
	const frame = useCurrentFrame();
	const {fps} = useVideoConfig();
	const t = frame / fps;
	const cue = timings.cues.find((c) => t >= c.start && t < c.end + 0.25);
	if (!cue) return null;
	const words = cue.text.split(' ');
	const prog = (t - cue.start) / Math.max(0.1, cue.end - cue.start);
	const fade = Math.min(interpolate(t, [cue.start, cue.start + 0.12], [0, 1], {extrapolateRight: 'clamp'}), interpolate(t, [cue.end + 0.1, cue.end + 0.25], [1, 0], {extrapolateLeft: 'clamp'}));
	const total = cue.text.length;
	let acc = 0;
	return (
		<div style={{position: 'absolute', left: 0, right: 0, bottom: 46, display: 'flex', justifyContent: 'center', zIndex: 900, opacity: fade}}>
			<div style={{maxWidth: 1560, background: 'rgba(21,42,44,0.86)', borderRadius: 26, padding: '16px 38px', fontFamily: F.sans, fontWeight: 700, fontSize: 50, lineHeight: 1.25, color: C.cream, textAlign: 'center', boxShadow: '0 10px 30px rgba(0,0,0,0.25)', borderBottom: `5px solid ${C.orange}`}}>
				{words.map((w, i) => {
					const startFrac = acc / total;
					acc += w.length + 1;
					const spoken = prog >= startFrac;
					return (
						<span key={i} style={{color: spoken ? C.cream : 'rgba(244,241,232,0.55)', transition: 'none'}}>
							{w}{i < words.length - 1 ? ' ' : ''}
						</span>
					);
				})}
			</div>
		</div>
	);
};

const Chrome: React.FC<{voiceFrames: number}> = ({voiceFrames}) => {
	const frame = useCurrentFrame();
	const appear = interpolate(frame, [0, 20], [0, 1], {extrapolateRight: 'clamp'});
	return (
		<>
			<div style={{position: 'absolute', top: 0, left: 0, height: 8, width: `${Math.min(1, frame / voiceFrames) * 100}%`, background: C.orange, zIndex: 950, boxShadow: `0 0 12px ${C.orange}`}} />
			<div style={{position: 'absolute', top: 30, left: 34, display: 'flex', alignItems: 'center', gap: 6, padding: '6px 24px 6px 8px', borderRadius: 40, background: 'rgba(21,42,44,0.78)', opacity: 0.92 * appear, transform: `translateY(${(1 - appear) * -30}px)`, zIndex: 950}}>
				<div style={{marginTop: -16}}>
					<SunLogo size={92} spin={Math.sin(frame / 30) * 4} glow={0.4} />
				</div>
				<div style={{fontFamily: F.sans, fontWeight: 900, fontSize: 34, color: C.cream, letterSpacing: -0.5}}>Col's Notes</div>
			</div>
		</>
	);
};

export const NoteVideo: React.FC<VideoProps> = (props) => {
	const {fps, introSeconds, tailSeconds, outroSeconds, timings, storyboard} = props;
	const I = Math.round(introSeconds * fps);
	const voiceFrames = Math.round(timings.duration * fps);
	const storyEnd = I + Math.round((timings.duration + tailSeconds) * fps);
	const scenes = storyboard.scenes;
	const starts = scenes.map((s, k) => (k === 0 ? I - REVEAL_FRAMES : I + Math.round(timings.sentences[s.sentenceIndices[0]].start * fps)));
	const showCaptions = storyboard.captions !== false;

	return (
		<AbsoluteFill style={{background: C.tealDeep}}>
			{scenes.map((s, k) => {
				const end = k < scenes.length - 1 ? starts[k + 1] + T : storyEnd + OUTRO_WIPE;
				return (
					<Sequence key={k} from={starts[k]} durationInFrames={end - starts[k]} layout="none">
						<AbsoluteFill style={{zIndex: k + 1}}>
							<SceneView scene={s} cast={storyboard.cast} frames={end - starts[k] - (k < scenes.length - 1 ? T : OUTRO_WIPE)} entry={k === 0 ? null : s.transition ?? 'fade'} />
						</AbsoluteFill>
					</Sequence>
				);
			})}
			<Sequence from={I} durationInFrames={storyEnd - I} layout="none">
				<AbsoluteFill style={{zIndex: 500}}>
					<Chrome voiceFrames={voiceFrames} />
					{showCaptions && <Captions timings={timings} />}
				</AbsoluteFill>
			</Sequence>
			<Sequence from={0} durationInFrames={I} layout="none">
				<AbsoluteFill style={{zIndex: 1000}}>
					<Intro title={storyboard.title} date={storyboard.date} frames={I} />
				</AbsoluteFill>
			</Sequence>
			<Sequence from={storyEnd} durationInFrames={Math.round(outroSeconds * fps)} layout="none">
				<AbsoluteFill style={{zIndex: 1000}}>
					<Outro frames={Math.round(outroSeconds * fps)} />
				</AbsoluteFill>
			</Sequence>
			<Sequence from={I}>
				<Sound src={staticFile(props.voiceFile)} />
			</Sequence>
			{props.musicFile && <Sound src={staticFile(props.musicFile)} volume={0.7} />}
		</AbsoluteFill>
	);
};
