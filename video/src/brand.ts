import {loadFont as loadGrotesk} from '@remotion/google-fonts/SchibstedGrotesk';
import {loadFont as loadSerif} from '@remotion/google-fonts/InstrumentSerif';
import {loadFont as loadEmoji} from '@remotion/google-fonts/NotoColorEmoji';

const grotesk = loadGrotesk('normal', {weights: ['500', '700', '800', '900'], subsets: ['latin']});
const serif = loadSerif('italic', {weights: ['400'], subsets: ['latin']});
const emoji = loadEmoji('normal', {weights: ['400']});

// Col's Notes site palette
export const C = {
	teal: '#1f3b3d',
	tealDeep: '#152a2c',
	tealLight: '#2d5154',
	orange: '#e9a23b',
	orangeDeep: '#d4862a',
	cream: '#f4f1e8',
	sage: '#a9bcb8',
	ink: '#1b2a2b',
	red: '#d9534f',
	sky: '#bfe3e0',
	green: '#7dbb7a',
	greenDark: '#4f9a58',
	pink: '#f2a7a0',
};

export const F = {
	sans: `${grotesk.fontFamily}, ${emoji.fontFamily}, sans-serif`,
	serif: `${serif.fontFamily}, Georgia, serif`,
	emoji: `${emoji.fontFamily}, 'Segoe UI Emoji', sans-serif`,
};

export const W = 1920;
export const H = 1080;
