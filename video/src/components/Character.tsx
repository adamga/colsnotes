import React from 'react';
import {interpolate, random, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {C, F} from '../brand';
import {ActorCue, ActorState, CastMember, Expression, Pose} from '../types';

const BUILDS: Record<string, {tw: number; th: number; lh: number; hr: number}> = {
	regular: {tw: 150, th: 165, lh: 150, hr: 78},
	tall: {tw: 140, th: 190, lh: 185, hr: 76},
	short: {tw: 150, th: 140, lh: 115, hr: 78},
	round: {tw: 200, th: 170, lh: 130, hr: 82},
	kid: {tw: 115, th: 115, lh: 95, hr: 72},
};

const shade = (hex: string, amt: number) => {
	const n = parseInt(hex.replace('#', ''), 16);
	const r = Math.max(0, Math.min(255, ((n >> 16) & 255) + amt));
	const g = Math.max(0, Math.min(255, ((n >> 8) & 255) + amt));
	const b = Math.max(0, Math.min(255, (n & 255) + amt));
	return `rgb(${r},${g},${b})`;
};

interface Rig {
	bodyY: number;
	bodyRot: number;
	headRot: number;
	l: [number, number];
	r: [number, number];
	lLeg: number;
	rLeg: number;
	sit: boolean;
	squash: number;
	eyesClosed: boolean;
}

const rig = (pose: Pose, f: number, seed: number): Rig => {
	const s = Math.sin;
	const base: Rig = {bodyY: s(f / 14 + seed) * 2.5, bodyRot: 0, headRot: s(f / 40 + seed) * 2, l: [10, -8], r: [10, -8], lLeg: 0, rLeg: 0, sit: false, squash: 1, eyesClosed: false};
	switch (pose) {
		case 'wave':
			return {...base, r: [140, 20 + 28 * s(f * 0.38)], headRot: 6};
		case 'walk': {
			const w = f * 0.32;
			return {...base, bodyY: -Math.abs(s(w)) * 9, lLeg: 20 * s(w), rLeg: -20 * s(w), l: [12 + 14 * s(w), -20], r: [12 - 14 * s(w), -20]};
		}
		case 'run': {
			const w = f * 0.55;
			return {...base, bodyY: -Math.abs(s(w)) * 18, bodyRot: 6, lLeg: 36 * s(w), rLeg: -36 * s(w), l: [40 + 30 * s(w), -90], r: [40 - 30 * s(w), -90]};
		}
		case 'jump': {
			const p = (f % 26) / 26;
			const h = Math.max(0, s(Math.PI * p)) * 110;
			return {...base, bodyY: -h, squash: h < 8 ? 0.9 : 1.04, l: [h > 20 ? 150 : 40, 10], r: [h > 20 ? 150 : 40, 10], lLeg: h > 20 ? -12 : 0, rLeg: h > 20 ? 12 : 0};
		}
		case 'cheer':
		case 'celebrate': {
			const p = (f % 20) / 20;
			return {...base, bodyY: -Math.max(0, s(Math.PI * p)) * 30, l: [155 + 10 * s(f * 0.5), 12], r: [155 + 10 * s(f * 0.5 + 1.5), 12], headRot: 4 * s(f * 0.25)};
		}
		case 'think':
			return {...base, r: [32, -132], l: [18, -70], headRot: 8 + 2 * s(f / 20)};
		case 'shrug': {
			const p = Math.min(1, (f % 70) / 12);
			return {...base, bodyY: -6 * p, l: [45 * p + 10, 75 * p], r: [45 * p + 10, 75 * p], headRot: 7 * p};
		}
		case 'point':
			return {...base, r: [92, 4 + 3 * s(f * 0.2)], headRot: -4};
		case 'type':
			return {...base, l: [20, -78 + 8 * s(f * 1.3)], r: [20, -78 + 8 * s(f * 1.3 + 2)], headRot: 6};
		case 'sit':
			return {...base, sit: true, l: [18, -50], r: [18, -50]};
		case 'sleep':
			return {...base, sit: true, headRot: 16 + 2 * s(f / 18), eyesClosed: true, l: [8, -30], r: [8, -30], bodyY: 2 * s(f / 18)};
		case 'dance': {
			const w = f * 0.3;
			return {...base, bodyY: -Math.abs(s(w)) * 16, bodyRot: 8 * s(w), headRot: -6 * s(w), l: [130 + 25 * s(w), 40], r: [50 + 25 * s(w + 1), 60], lLeg: 10 * s(w), rLeg: -10 * s(w)};
		}
		case 'facepalm':
			return {...base, r: [24, -156], headRot: -10};
		case 'hold-up':
			return {...base, l: [165, -6], r: [165, -6], bodyY: -3 * Math.abs(s(f / 8))};
		case 'sip': {
			const lift = (Math.sin(f / 22) + 1) / 2;
			return {...base, r: [20 + 8 * lift, -100 - 42 * lift], headRot: 3};
		}
		case 'sad':
			return {...base, l: [4, 0], r: [4, 0], headRot: 12, bodyY: 5};
		default:
			return base;
	}
};

const Hair: React.FC<{style: string; color: string; r: number; layer: 'back' | 'front'; f: number}> = ({style, color, r, layer, f}) => {
	const cap = `M ${-r * 1.02} ${-r * 0.05} A ${r * 1.02} ${r * 1.02} 0 0 1 ${r * 1.02} ${-r * 0.05} Q ${r * 0.75} ${-r * 0.62} ${r * 0.1} ${-r * 0.58} Q ${-r * 0.35} ${-r * 0.3} ${-r * 0.8} ${-r * 0.45} Q ${-r * 0.95} ${-r * 0.3} ${-r * 1.02} ${-r * 0.05} Z`;
	if (layer === 'back') {
		if (style === 'long') return <rect x={-r * 1.1} y={-r * 0.9} width={r * 2.2} height={r * 2.05} rx={r * 0.9} fill={color} />;
		if (style === 'ponytail')
			return <ellipse cx={r * 1.05} cy={r * 0.35} rx={r * 0.32} ry={r * 0.75} fill={color} transform={`rotate(${-20 + 10 * Math.sin(f / 7)} ${r * 0.8} ${-r * 0.2})`} />;
		return null;
	}
	switch (style) {
		case 'bald':
			return <path d={`M ${-r} ${r * 0.05} q ${-r * 0.05} ${-r * 0.35} ${r * 0.18} ${-r * 0.45} M ${r} ${r * 0.05} q ${r * 0.05} ${-r * 0.35} ${-r * 0.18} ${-r * 0.45}`} stroke={color} strokeWidth={r * 0.16} strokeLinecap="round" fill="none" />;
		case 'curly':
			return (
				<g fill={color}>
					{new Array(11).fill(0).map((_, i) => {
						const a = Math.PI + (i / 10) * Math.PI;
						return <circle key={i} cx={Math.cos(a) * r * 0.92} cy={Math.sin(a) * r * 0.82 - r * 0.05} r={r * 0.3} />;
					})}
				</g>
			);
		case 'spiky':
			return <path d={`M ${-r} ${-r * 0.1} L ${-r * 0.95} ${-r * 0.95} L ${-r * 0.55} ${-r * 0.7} L ${-r * 0.35} ${-r * 1.3} L ${0} ${-r * 0.8} L ${r * 0.35} ${-r * 1.3} L ${r * 0.55} ${-r * 0.7} L ${r * 0.95} ${-r * 0.95} L ${r} ${-r * 0.1} Z`} fill={color} />;
		case 'bun':
			return (
				<g fill={color}>
					<circle cx={0} cy={-r * 1.12} r={r * 0.38} />
					<path d={cap} />
				</g>
			);
		case 'cap':
			return (
				<g>
					<path d={`M ${-r * 1.02} ${-r * 0.2} A ${r * 1.02} ${r * 1.0} 0 0 1 ${r * 1.02} ${-r * 0.2} Z`} fill={color} />
					<rect x={-r * 1.05} y={-r * 0.28} width={r * 2.1} height={r * 0.16} rx={r * 0.08} fill={shade(color, -40)} />
					<path d={`M ${r * 0.2} ${-r * 0.22} Q ${r * 1.0} ${-r * 0.35} ${r * 1.55} ${-r * 0.08} L ${r * 0.6} ${-r * 0.1} Z`} fill={shade(color, -25)} />
					<circle cx={0} cy={-r * 1.0} r={r * 0.08} fill={shade(color, -40)} />
				</g>
			);
		case 'beanie':
			return (
				<g>
					<path d={`M ${-r * 1.04} ${-r * 0.15} A ${r * 1.04} ${r * 1.1} 0 0 1 ${r * 1.04} ${-r * 0.15} Z`} fill={color} />
					<rect x={-r * 1.08} y={-r * 0.34} width={r * 2.16} height={r * 0.3} rx={r * 0.12} fill={shade(color, -35)} />
					<circle cx={0} cy={-r * 1.22} r={r * 0.2} fill={C.cream} />
				</g>
			);
		default:
			return <path d={cap} fill={color} />;
	}
};

const Eye: React.FC<{x: number; r: number; expr: Expression; blink: number; look: [number, number]; closed: boolean; right: boolean}> = ({x, r, expr, blink, look, closed, right}) => {
	const ex = x;
	const ey = -r * 0.06;
	const rx = r * 0.17;
	const ry = r * (expr === 'shocked' ? 0.26 : 0.21);
	if (closed || expr === 'laugh' || (expr === 'wink' && right)) {
		return <path d={`M ${ex - rx} ${ey + 2} Q ${ex} ${ey - ry * 0.9} ${ex + rx} ${ey + 2}`} stroke={C.ink} strokeWidth={r * 0.07} fill="none" strokeLinecap="round" />;
	}
	if (expr === 'love') {
		const s = r * 0.012;
		return <path transform={`translate(${ex} ${ey}) scale(${s * (1 + 0.1 * Math.sin(blink * 7))})`} d="M0 6 C -14 -6 -10 -18 0 -10 C 10 -18 14 -6 0 6 Z" fill={C.red} />;
	}
	if (expr === 'starry') {
		const pts = new Array(10).fill(0).map((_, i) => {
			const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
			const rr = i % 2 ? r * 0.08 : r * 0.2;
			return `${ex + Math.cos(a) * rr},${ey + Math.sin(a) * rr}`;
		});
		return <polygon points={pts.join(' ')} fill={C.orange} stroke={C.ink} strokeWidth={2} />;
	}
	const sy = Math.max(0.08, blink);
	return (
		<g transform={`translate(${ex} ${ey}) scale(1 ${sy})`}>
			<ellipse rx={rx} ry={ry} fill="#fff" />
			<circle cx={look[0] * rx * 0.45} cy={look[1] * ry * 0.4} r={r * (expr === 'shocked' ? 0.07 : 0.1)} fill={C.ink} />
			<circle cx={look[0] * rx * 0.45 + r * 0.035} cy={look[1] * ry * 0.4 - r * 0.04} r={r * 0.03} fill="#fff" />
			{expr === 'sleepy' && <rect x={-rx - 2} y={-ry - 2} width={rx * 2 + 4} height={ry * 1.05} fill="var(--skin)" />}
		</g>
	);
};

const Mouth: React.FC<{r: number; expr: Expression; talk: number}> = ({r, expr, talk}) => {
	const y = r * 0.42;
	const sw = r * 0.07;
	if (talk > 0) {
		return <ellipse cx={0} cy={y} rx={r * 0.18} ry={r * 0.06 + talk * r * 0.12} fill="#7a2a2a" />;
	}
	switch (expr) {
		case 'grin':
		case 'laugh':
		case 'love':
		case 'starry':
			return (
				<g>
					<path d={`M ${-r * 0.32} ${y - r * 0.05} Q 0 ${y + r * 0.5} ${r * 0.32} ${y - r * 0.05} Z`} fill="#7a2a2a" />
					<path d={`M ${-r * 0.26} ${y - r * 0.02} L ${r * 0.26} ${y - r * 0.02} L ${r * 0.2} ${y + r * 0.07} L ${-r * 0.2} ${y + r * 0.07} Z`} fill="#fff" />
					<ellipse cx={0} cy={y + r * 0.25} rx={r * 0.12} ry={r * 0.06} fill={C.pink} />
				</g>
			);
		case 'shocked':
			return <ellipse cx={0} cy={y + r * 0.05} rx={r * 0.12} ry={r * 0.17} fill="#7a2a2a" />;
		case 'sad':
		case 'grumpy':
			return <path d={`M ${-r * 0.22} ${y + r * 0.12} Q 0 ${y - r * 0.1} ${r * 0.22} ${y + r * 0.12}`} stroke={C.ink} strokeWidth={sw} fill="none" strokeLinecap="round" />;
		case 'worried':
			return <path d={`M ${-r * 0.24} ${y + r * 0.04} q ${r * 0.08} ${-r * 0.08} ${r * 0.16} 0 t ${r * 0.16} 0 t ${r * 0.16} 0`} stroke={C.ink} strokeWidth={sw} fill="none" strokeLinecap="round" />;
		case 'neutral':
		case 'sleepy':
			return <path d={`M ${-r * 0.16} ${y + r * 0.04} L ${r * 0.16} ${y + r * 0.04}`} stroke={C.ink} strokeWidth={sw} strokeLinecap="round" />;
		case 'thinking':
			return <path d={`M ${r * 0.0} ${y + r * 0.06} Q ${r * 0.14} ${y + r * 0.0} ${r * 0.26} ${y - r * 0.04}`} stroke={C.ink} strokeWidth={sw} fill="none" strokeLinecap="round" />;
		case 'determined':
		case 'wink':
			return <path d={`M ${-r * 0.2} ${y + r * 0.04} Q ${r * 0.05} ${y + r * 0.16} ${r * 0.24} ${y - r * 0.04}`} stroke={C.ink} strokeWidth={sw} fill="none" strokeLinecap="round" />;
		default:
			return <path d={`M ${-r * 0.25} ${y} Q 0 ${y + r * 0.26} ${r * 0.25} ${y}`} stroke={C.ink} strokeWidth={sw} fill="none" strokeLinecap="round" />;
	}
};

const browTilt: Partial<Record<Expression, number>> = {sad: -18, worried: -16, grumpy: 20, determined: 14, shocked: -6, thinking: 0};
const browLift: Partial<Record<Expression, number>> = {shocked: -0.16, happy: -0.04, grin: -0.06, laugh: -0.06, starry: -0.08, love: -0.06, sad: -0.02, worried: -0.04};

const Arm: React.FC<{side: 1 | -1; a: number; b: number; up: number; fore: number; shirt: string; skin: string; holding?: string | null}> = ({side, a, b, up, fore, shirt, skin, holding}) => {
	// side 1 = screen right (rotate negative to go outward), -1 = screen left
	const ra = -side * a;
	const rb = -side * b;
	return (
		<g transform={`rotate(${ra})`}>
			<line x1={0} y1={0} x2={0} y2={up} stroke={shirt} strokeWidth={30} strokeLinecap="round" />
			<g transform={`translate(0 ${up}) rotate(${rb})`}>
				<line x1={0} y1={0} x2={0} y2={fore} stroke={shade(shirt, -12)} strokeWidth={26} strokeLinecap="round" />
				<circle cx={0} cy={fore + 6} r={17} fill={skin} />
				{holding && (
					<text x={0} y={fore + 6} transform={`rotate(${-(ra + rb)} 0 ${fore + 6})`} fontSize={64} textAnchor="middle" dominantBaseline="central" style={{fontFamily: F.emoji}}>
						{holding}
					</text>
				)}
			</g>
		</g>
	);
};

export const Bubble: React.FC<{text: string; kind: 'speech' | 'thought'; progress: number; chars: number; flip?: boolean}> = ({text, kind, progress, chars, flip}) => {
	const shown = text.slice(0, Math.max(0, Math.floor(chars)));
	return (
		<div
			style={{
				position: 'absolute',
				left: '50%',
				bottom: '100%',
				transform: `translate(${flip ? -85 : -15}%, -10px) scale(${progress})`,
				transformOrigin: flip ? '85% 100%' : '15% 100%',
				background: kind === 'speech' ? '#fff' : 'rgba(255,255,255,0.95)',
				color: C.ink,
				fontFamily: F.sans,
				fontWeight: 800,
				fontSize: 38,
				lineHeight: 1.15,
				padding: '18px 26px',
				borderRadius: kind === 'speech' ? 28 : 60,
				border: `5px solid ${C.ink}`,
				boxShadow: '0 10px 0 rgba(0,0,0,0.18)',
				width: 'max-content',
				maxWidth: 460,
				textAlign: 'center',
				whiteSpace: 'normal',
			}}
		>
			<span>{shown}</span>
			<span style={{opacity: 0}}>{text.slice(shown.length)}</span>
			{kind === 'speech' ? (
				<svg width={50} height={40} style={{position: 'absolute', top: '100%', left: flip ? 'auto' : 40, right: flip ? 40 : 'auto', marginTop: -5, transform: flip ? 'scaleX(-1)' : undefined}}>
					<path d="M0 0 L44 0 L8 36 Z" fill="#fff" stroke={C.ink} strokeWidth={5} strokeLinejoin="round" />
					<rect x={3} y={-6} width={38} height={8} fill="#fff" />
				</svg>
			) : (
				<>
					<div style={{position: 'absolute', top: '108%', left: flip ? '78%' : '18%', width: 28, height: 28, borderRadius: 20, background: '#fff', border: `4px solid ${C.ink}`}} />
					<div style={{position: 'absolute', top: '138%', left: flip ? '84%' : '10%', width: 16, height: 16, borderRadius: 20, background: '#fff', border: `4px solid ${C.ink}`}} />
				</>
			)}
		</div>
	);
};

const stateAt = (cue: ActorCue, t: number): Required<Pick<ActorState, 'pose' | 'expression'>> & ActorState & {since: number} => {
	let st: ActorState & {since: number} = {pose: cue.pose ?? 'idle', expression: cue.expression ?? 'happy', speech: cue.speech, thought: cue.thought, holding: cue.holding, since: cue.at ?? 0};
	for (const ch of [...(cue.changes ?? [])].sort((a, b) => (a.at ?? 0) - (b.at ?? 0))) {
		if ((ch.at ?? 0) <= t) {
			const speechChanged = 'speech' in ch || 'thought' in ch;
			st = {
				...st,
				...Object.fromEntries(Object.entries(ch).filter(([, v]) => v !== undefined)),
				speech: 'speech' in ch ? ch.speech : speechChanged ? null : st.speech,
				thought: 'thought' in ch ? ch.thought : speechChanged ? null : st.thought,
				since: speechChanged ? ch.at ?? 0 : st.since,
			};
		}
	}
	return st as never;
};

export const Actor: React.FC<{cue: ActorCue; member: CastMember; sceneFrames: number; index: number; layer?: 'body' | 'bubble'}> = ({cue, member, sceneFrames, index, layer = 'body'}) => {
	const frame = useCurrentFrame();
	const {fps} = useVideoConfig();
	const t = frame / sceneFrames;
	const startF = (cue.at ?? 0) * sceneFrames;
	if (frame < startF) return null;
	const lf = frame - startF;
	const seed = random(cue.id + index) * 10;
	const st = stateAt(cue, t);

	const b = BUILDS[member.build ?? 'regular'] ?? BUILDS.regular;
	const skin = member.skin ?? '#f1c27d';
	const hair = member.hair ?? '#5a3d2b';
	const shirt = member.shirt ?? C.orange;
	const pants = member.pants ?? C.teal;
	const acc = member.accessory ?? 'none';

	// position, entrance and movement
	let x = cue.x;
	let y = cue.y ?? 0.8;
	let pose: Pose = st.pose;
	const enter = cue.enter ?? 'pop';
	const enterP = spring({frame: lf, fps, config: {damping: 13, stiffness: 120}});
	let scaleMul = 1;
	let opacity = 1;
	if (enter === 'left' || enter === 'right') {
		const p = interpolate(lf, [0, 24], [0, 1], {extrapolateRight: 'clamp'});
		const from = enter === 'left' ? -0.15 : 1.15;
		x = from + (x - from) * (1 - Math.pow(1 - p, 3));
		if (p < 1 && pose === 'idle') pose = 'walk';
	} else if (enter === 'pop') {
		scaleMul = enterP;
	} else if (enter === 'drop') {
		y = y - (1 - enterP) * 1.1;
	} else if (enter === 'fade') {
		opacity = interpolate(lf, [0, 15], [0, 1], {extrapolateRight: 'clamp'});
	}
	if (cue.moveTo) {
		const a0 = (cue.moveTo.at ?? 0.3) * sceneFrames;
		const d = Math.max(1, (cue.moveTo.dur ?? 0.4) * sceneFrames);
		const p = interpolate(frame, [a0, a0 + d], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});
		const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
		x = x + (cue.moveTo.x - x) * e;
		if (cue.moveTo.y !== undefined) y = y + (cue.moveTo.y - y) * e;
		if (p > 0 && p < 1 && pose !== 'run') pose = 'walk';
	}

	const R = rig(pose, lf, seed);
	const scale = (cue.scale ?? 1) * scaleMul;
	const facingLeft = cue.facing === 'left';
	const look: [number, number] = st.expression === 'thinking' ? [0.6, -0.8] : [facingLeft ? -0.6 : 0.6, 0.1];
	const blinkCycle = (lf + Math.floor(seed * 37)) % 110;
	const blink = blinkCycle < 5 ? Math.abs(blinkCycle - 2.5) / 2.5 : 1;

	const legH = R.sit ? b.lh * 0.45 : b.lh;
	const hipY = -legH + (R.sit ? 0 : 0);
	const torsoTop = hipY - b.th;
	const shoulderY = torsoTop + 22;
	const headCY = torsoTop - b.hr * 0.82;
	const up = b.th * 0.48 + 6;
	const fore = b.th * 0.42 + 6;

	const speechText = st.speech || st.thought;
	const sinceF = st.since * sceneFrames;
	const bubbleP = speechText ? spring({frame: frame - sinceF - 4, fps, config: {damping: 12, stiffness: 160}}) : 0;
	const chars = (frame - sinceF - 4) * 1.6;
	const talking = st.speech && chars < (st.speech?.length ?? 0) + 6 ? Math.abs(Math.sin(frame * 0.9)) : 0;

	const total = -headCY + b.hr + 40;
	if (layer === 'bubble' && !speechText) return null;
	return (
		<div
			style={{
				position: 'absolute',
				left: x * 1920,
				top: y * 1080,
				width: 0,
				height: 0,
				opacity,
				transform: `scale(${scale})`,
				transformOrigin: '0 0',
				zIndex: Math.round(y * 100) + 10,
			}}
		>
			{layer === 'body' && (<div style={{position: 'absolute', left: -170, top: -total, width: 340, height: total + 20, ['--skin' as never]: skin}}>
				<svg width={340} height={total + 20} viewBox={`-170 ${-total} 340 ${total + 20}`} style={{overflow: 'visible', transform: facingLeft ? 'scaleX(-1)' : undefined}}>
					<ellipse cx={0} cy={4} rx={b.tw * 0.6 * (1 + R.bodyY / 300)} ry={14} fill="rgba(0,0,0,0.18)" />
					{R.sit && (
						<g>
							<rect x={-b.tw * 0.62} y={hipY - b.th * 1.05} width={b.tw * 1.24} height={b.th * 1.05} rx={26} fill="#8c5a3c" />
							<rect x={-b.tw * 0.75} y={hipY - 8} width={b.tw * 1.5} height={30} rx={12} fill="#a86b45" />
							<rect x={-b.tw * 0.68} y={hipY + 18} width={18} height={-hipY - 18} fill="#6e4c30" />
							<rect x={b.tw * 0.68 - 18} y={hipY + 18} width={18} height={-hipY - 18} fill="#6e4c30" />
						</g>
					)}
					<g transform={`translate(0 ${R.bodyY}) rotate(${R.bodyRot} 0 ${hipY}) scale(1 ${R.squash})`}>
						{/* legs */}
						{[-1, 1].map((sd) => (
							<g key={sd} transform={`translate(${sd * b.tw * 0.2} ${hipY}) rotate(${sd < 0 ? R.lLeg : R.rLeg})`}>
								<rect x={-17} y={0} width={34} height={legH - 6} rx={14} fill={pants} />
								<ellipse cx={sd * 8} cy={legH - 6} rx={26} ry={13} fill={C.ink} />
							</g>
						))}
						{/* torso */}
						<rect x={-b.tw / 2} y={torsoTop} width={b.tw} height={b.th + 8} rx={b.tw * 0.36} fill={shirt} />
						<rect x={b.tw * 0.12} y={torsoTop + 10} width={b.tw * 0.36} height={b.th - 10} rx={b.tw * 0.18} fill={shade(shirt, -18)} opacity={0.5} />
						{acc === 'tie' && <path d={`M -10 ${torsoTop + 4} L 10 ${torsoTop + 4} L 14 ${torsoTop + 80} L 0 ${torsoTop + 98} L -14 ${torsoTop + 80} Z`} fill={C.red} />}
						{acc === 'apron' && <rect x={-b.tw * 0.36} y={torsoTop + 40} width={b.tw * 0.72} height={b.th + 30} rx={16} fill={C.cream} />}
						{/* arms */}
						<g transform={`translate(${-b.tw / 2 + 12} ${shoulderY})`}>
							<Arm side={-1} a={R.l[0]} b={R.l[1]} up={up} fore={fore} shirt={shirt} skin={skin} />
						</g>
						<g transform={`translate(${b.tw / 2 - 12} ${shoulderY})`}>
							<Arm side={1} a={R.r[0]} b={R.r[1]} up={up} fore={fore} shirt={shirt} skin={skin} holding={st.holding} />
						</g>
						{/* head */}
						<g transform={`translate(0 ${headCY}) rotate(${R.headRot} 0 ${b.hr * 0.9})`}>
							<Hair style={member.hairStyle ?? 'short'} color={hair} r={b.hr} layer="back" f={lf} />
							<rect x={-16} y={b.hr * 0.6} width={32} height={b.hr * 0.5} fill={shade(skin, -20)} />
							<circle cx={-b.hr * 0.98} cy={b.hr * 0.08} r={b.hr * 0.2} fill={shade(skin, -12)} />
							<circle cx={b.hr * 0.98} cy={b.hr * 0.08} r={b.hr * 0.2} fill={shade(skin, -12)} />
							<circle cx={0} cy={0} r={b.hr} fill={skin} />
							{acc === 'beard' && <path d={`M ${-b.hr * 0.9} ${b.hr * 0.05} Q ${-b.hr * 0.8} ${b.hr * 1.15} 0 ${b.hr * 1.12} Q ${b.hr * 0.8} ${b.hr * 1.15} ${b.hr * 0.9} ${b.hr * 0.05} Q ${b.hr * 0.5} ${b.hr * 0.55} 0 ${b.hr * 0.55} Q ${-b.hr * 0.5} ${b.hr * 0.55} ${-b.hr * 0.9} ${b.hr * 0.05} Z`} fill={hair} />}
							<circle cx={-b.hr * 0.55} cy={b.hr * 0.3} r={b.hr * 0.14} fill={C.pink} opacity={0.55} />
							<circle cx={b.hr * 0.55} cy={b.hr * 0.3} r={b.hr * 0.14} fill={C.pink} opacity={0.55} />
							<Eye x={-b.hr * 0.36} r={b.hr} expr={st.expression} blink={blink} look={look} closed={R.eyesClosed} right={false} />
							<Eye x={b.hr * 0.36} r={b.hr} expr={st.expression} blink={blink} look={look} closed={R.eyesClosed} right />
							{[-1, 1].map((sd) => (
								<line
									key={sd}
									x1={sd * b.hr * 0.2}
									x2={sd * b.hr * 0.52}
									y1={-b.hr * (0.34 - (browLift[st.expression] ?? 0))}
									y2={-b.hr * (0.34 - (browLift[st.expression] ?? 0))}
									transform={`rotate(${sd * (browTilt[st.expression] ?? -4)} ${sd * b.hr * 0.36} ${-b.hr * 0.34})`}
									stroke={shade(hair, -10)}
									strokeWidth={b.hr * 0.08}
									strokeLinecap="round"
								/>
							))}
							<ellipse cx={0} cy={b.hr * 0.18} rx={b.hr * 0.1} ry={b.hr * 0.08} fill={shade(skin, -28)} />
							{acc === 'moustache' && <path d={`M ${-b.hr * 0.3} ${b.hr * 0.34} Q 0 ${b.hr * 0.18} ${b.hr * 0.3} ${b.hr * 0.34} Q 0 ${b.hr * 0.28} ${-b.hr * 0.3} ${b.hr * 0.34} Z`} fill={hair} stroke={hair} strokeWidth={8} strokeLinejoin="round" />}
							<Mouth r={b.hr} expr={st.expression} talk={talking} />
							<Hair style={member.hairStyle ?? 'short'} color={hair} r={b.hr} layer="front" f={lf} />
							{acc === 'glasses' && (
								<g stroke={C.ink} strokeWidth={b.hr * 0.06} fill="rgba(255,255,255,0.15)">
									<circle cx={-b.hr * 0.36} cy={-b.hr * 0.06} r={b.hr * 0.26} />
									<circle cx={b.hr * 0.36} cy={-b.hr * 0.06} r={b.hr * 0.26} />
									<line x1={-b.hr * 0.1} y1={-b.hr * 0.08} x2={b.hr * 0.1} y2={-b.hr * 0.08} />
								</g>
							)}
							{acc === 'headphones' && (
								<g>
									<path d={`M ${-b.hr * 1.02} ${0} A ${b.hr * 1.05} ${b.hr * 1.1} 0 0 1 ${b.hr * 1.02} 0`} stroke={C.ink} strokeWidth={b.hr * 0.12} fill="none" />
									<rect x={-b.hr * 1.18} y={-b.hr * 0.2} width={b.hr * 0.32} height={b.hr * 0.5} rx={b.hr * 0.12} fill={C.orange} />
									<rect x={b.hr * 0.86} y={-b.hr * 0.2} width={b.hr * 0.32} height={b.hr * 0.5} rx={b.hr * 0.12} fill={C.orange} />
								</g>
							)}
						</g>
						{acc === 'scarf' && (
							<g>
								<rect x={-b.tw * 0.42} y={torsoTop - 12} width={b.tw * 0.84} height={34} rx={17} fill={C.red} />
								<rect x={b.tw * 0.08} y={torsoTop + 10} width={30} height={80} rx={12} fill={C.red} transform={`rotate(${6 * Math.sin(lf / 10)} ${b.tw * 0.15} ${torsoTop + 10})`} />
							</g>
						)}
					</g>
				</svg>
			</div>)}
			{layer === 'bubble' && speechText && (
				<div style={{position: 'absolute', left: 0, top: -total + 20, transform: `scale(${1 / Math.max(0.6, cue.scale ?? 1)})`, transformOrigin: '0 100%'}}>
					<Bubble text={speechText} kind={st.speech ? 'speech' : 'thought'} progress={bubbleP} chars={st.speech ? chars : 999} flip={x > 0.6} />
				</div>
			)}
		</div>
	);
};
