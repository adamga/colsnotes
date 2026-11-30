// Bundles the Remotion project once, then renders either the final MP4 or QA stills.
//   node scripts/render.mjs --props <props.json> --public <dir> --out <file.mp4> [--draft]
//   node scripts/render.mjs --props <props.json> --public <dir> --stills <dir> --frames 10,200,400
import {bundle} from '@remotion/bundler';
import {renderMedia, renderStill, selectComposition} from '@remotion/renderer';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(
	process.argv.slice(2).reduce((acc, a, i, arr) => {
		if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]);
		return acc;
	}, []),
);
if (!args.props || !args.public) {
	console.error('usage: render.mjs --props file --public dir (--out file.mp4 | --stills dir --frames a,b,c) [--draft]');
	process.exit(2);
}
const inputProps = JSON.parse(fs.readFileSync(args.props, 'utf8'));

console.log('Bundling...');
const serveUrl = await bundle({entryPoint: path.join(here, '..', 'src', 'index.ts'), publicDir: path.resolve(args.public)});
const composition = await selectComposition({serveUrl, id: 'NoteVideo', inputProps});
console.log(`Composition: ${composition.durationInFrames} frames @ ${composition.fps}fps (${(composition.durationInFrames / composition.fps).toFixed(1)}s)`);

if (args.stills) {
	fs.mkdirSync(args.stills, {recursive: true});
	const frames = String(args.frames).split(',').map(Number).filter((n) => !Number.isNaN(n));
	for (const frame of frames) {
		const f = Math.min(frame, composition.durationInFrames - 1);
		const output = path.join(args.stills, `frame-${String(f).padStart(5, '0')}.png`);
		await renderStill({composition, serveUrl, inputProps, frame: f, output, scale: 0.5});
		console.log('still', output);
	}
} else {
	let last = -1;
	await renderMedia({
		composition,
		serveUrl,
		codec: 'h264',
		outputLocation: args.out,
		inputProps,
		crf: args.draft ? 28 : 18,
		scale: args.draft ? 0.5 : 1,
		audioCodec: 'aac',
		concurrency: Math.max(2, Math.floor(os.cpus().length * 0.75)),
		onProgress: ({progress}) => {
			const p = Math.floor(progress * 20);
			if (p !== last) {
				last = p;
				console.log(`render ${Math.round(progress * 100)}%`);
			}
		},
	});
	console.log('Wrote', args.out);
}
