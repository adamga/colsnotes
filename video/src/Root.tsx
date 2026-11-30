import React from 'react';
import {CalculateMetadataFunction, Composition} from 'remotion';
import {NoteVideo} from './NoteVideo';
import {VideoProps} from './types';

const calculateMetadata: CalculateMetadataFunction<VideoProps> = ({props}) => {
	const seconds = props.introSeconds + props.timings.duration + props.tailSeconds + props.outroSeconds;
	return {durationInFrames: Math.ceil(seconds * props.fps), fps: props.fps, props};
};

// Studio preview uses a tiny placeholder; real renders pass props from pipeline/notevid.py.
const placeholder: VideoProps = {
	fps: 30,
	introSeconds: 6,
	outroSeconds: 5,
	tailSeconds: 0.8,
	voiceFile: 'voiceover.wav',
	musicFile: null,
	storyboard: {
		noteId: '000000',
		title: 'A little inspiration',
		date: 'Monday, January 1, 2026',
		cast: {col: {name: 'Col', hairStyle: 'grey-short', hair: '#9aa0a6', accessory: 'glasses', shirt: '#e9a23b', pants: '#1f3b3d'}},
		scenes: [{sentenceIndices: [0], background: {preset: 'park'}, actors: [{id: 'col', x: 0.5, pose: 'wave', speech: 'Morning!'}]}],
	},
	timings: {duration: 4, paragraphs: [], sentences: [{start: 0, end: 4, text: 'Hello there.'}], cues: [{start: 0, end: 4, text: 'Hello there.'}]},
};

export const RemotionRoot: React.FC = () => (
	<Composition
		id="NoteVideo"
		component={NoteVideo}
		width={1920}
		height={1080}
		fps={30}
		durationInFrames={450}
		defaultProps={placeholder}
		calculateMetadata={calculateMetadata}
	/>
);
