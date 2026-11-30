export type Pose =
	| 'idle' | 'wave' | 'walk' | 'run' | 'jump' | 'cheer' | 'think' | 'shrug' | 'point' | 'type'
	| 'sit' | 'sleep' | 'dance' | 'facepalm' | 'hold-up' | 'sip' | 'celebrate' | 'sad';
export type Expression =
	| 'happy' | 'grin' | 'laugh' | 'shocked' | 'sad' | 'worried' | 'sleepy' | 'thinking'
	| 'determined' | 'love' | 'wink' | 'neutral' | 'grumpy' | 'starry';

export interface CastMember {
	name?: string;
	skin?: string;
	hair?: string;
	hairStyle?: string;
	shirt?: string;
	pants?: string;
	accessory?: string;
	build?: string;
}

export interface ActorState {
	at?: number;
	pose?: Pose;
	expression?: Expression;
	speech?: string | null;
	thought?: string | null;
	holding?: string | null;
}

export interface ActorCue extends ActorState {
	id: string;
	x: number;
	y?: number;
	scale?: number;
	facing?: 'left' | 'right';
	enter?: 'none' | 'left' | 'right' | 'pop' | 'drop' | 'fade';
	moveTo?: {x: number; y?: number; at?: number; dur?: number};
	until?: number;
	changes?: ActorState[];
}

export interface PropCue {
	emoji: string;
	x: number;
	y: number;
	size?: number;
	anim?: string;
	at?: number;
	count?: number;
	direction?: 'left' | 'right';
	until?: number;
}

export interface Graphic {
	type: string;
	x?: number;
	y?: number;
	at?: number;
	text?: string;
	from?: string;
	to?: string;
	items?: string[];
	notifications?: string[];
	label?: string;
	color?: string;
	size?: number;
	value?: number;
	values?: number[];
	tick?: boolean;
	until?: number;
}

export interface Kinetic {
	text: string;
	style?: string;
	position?: 'top' | 'center' | 'bottom';
	at?: number;
	color?: string;
}

export interface Scene {
	paragraphs?: number[];
	sentences?: number[];
	sentenceIndices: number[];
	background: {preset: string; time?: string};
	transition?: string;
	camera?: {zoom?: [number, number]; panX?: [number, number]};
	actors?: ActorCue[];
	props?: PropCue[];
	graphics?: Graphic[];
	kinetic?: Kinetic;
	beat?: string;
}

export interface Storyboard {
	noteId: string;
	title: string;
	date: string;
	logline?: string;
	captions?: boolean;
	cast: Record<string, CastMember>;
	scenes: Scene[];
}

export interface Timed {
	start: number;
	end: number;
	text: string;
	paragraph?: number;
}

export interface Timings {
	duration: number;
	paragraphs: Timed[];
	sentences: Timed[];
	cues: Timed[];
}

export interface VideoProps {
	fps: number;
	introSeconds: number;
	outroSeconds: number;
	tailSeconds: number;
	voiceFile: string;
	musicFile: string | null;
	storyboard: Storyboard;
	timings: Timings;
	[key: string]: unknown;
}
