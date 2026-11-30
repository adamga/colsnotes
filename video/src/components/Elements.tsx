import React from 'react';
import {interpolate, random, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {C, F} from '../brand';
import {Graphic, Kinetic, PropCue} from '../types';

const clamp = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;

/** Fades children out after until (fraction of the scene) so long scenes can have several beats. */
export const Until: React.FC<{until?: number; sceneFrames: number; children: React.ReactNode}> = ({until, sceneFrames, children}) => {
	const frame = useCurrentFrame();
	if (until === undefined || until >= 1) return <>{children}</>;
	const o = interpolate(frame, [until * sceneFrames, until * sceneFrames + 8], [1, 0], clamp);
	if (o <= 0) return null;
	return o >= 1 ? <>{children}</> : <div style={{opacity: o}}>{children}</div>;
};

export const Prop: React.FC<{p: PropCue; sceneFrames: number; i: number}> = ({p, sceneFrames, i}) => {
	const frame = useCurrentFrame();
	const {fps} = useVideoConfig();
	const start = (p.at ?? 0) * sceneFrames;
	const lf = frame - start;
	if (lf < 0) return null;
	const size = p.size ?? 140;
	const anim = p.anim ?? 'float';
	const pop = spring({frame: lf, fps, config: {damping: 10, stiffness: 150}});

	if (anim === 'rain') {
		const n = p.count ?? 14;
		return (
			<>
				{new Array(n).fill(0).map((_, k) => {
					const x = random(`r${i}${k}`) * 1920;
					const sp = 6 + random(`rs${i}${k}`) * 8;
					const y = ((random(`ry${i}${k}`) * 1300 + lf * sp) % 1300) - 150;
					return (
						<div key={k} style={{position: 'absolute', left: x, top: y, fontSize: size * (0.5 + random(`rz${i}${k}`) * 0.5), fontFamily: F.emoji, transform: `rotate(${lf * 3 + k * 40}deg)`, zIndex: 5}}>
							{p.emoji}
						</div>
					);
				})}
			</>
		);
	}

	let x = p.x * 1920;
	let y = p.y * 1080;
	let tf = '';
	switch (anim) {
		case 'bounce':
			y -= Math.abs(Math.sin(lf / 7)) * 40;
			tf = `scale(${pop}, ${pop * (1 + 0.06 * Math.cos(lf / 3.5))})`;
			break;
		case 'float':
			y += Math.sin(lf / 14 + i) * 16;
			tf = `scale(${pop}) rotate(${Math.sin(lf / 20 + i) * 6}deg)`;
			break;
		case 'spin':
			tf = `scale(${pop}) rotate(${lf * 6}deg)`;
			break;
		case 'pulse':
			tf = `scale(${pop * (1 + 0.1 * Math.sin(lf / 5))})`;
			break;
		case 'shake':
			x += (lf % 40 < 14 ? Math.sin(lf * 2.2) * 10 : 0);
			tf = `scale(${pop}) rotate(${lf % 40 < 14 ? Math.sin(lf * 2.2) * 8 : 0}deg)`;
			break;
		case 'wobble':
			tf = `scale(${pop}) rotate(${Math.sin(lf / 6) * 14}deg)`;
			break;
		case 'fall': {
			const s = spring({frame: lf, fps, config: {damping: 8, stiffness: 90}});
			y = -200 + (y + 200) * s;
			tf = `rotate(${(1 - s) * 90}deg)`;
			break;
		}
		case 'zoom':
			tf = `scale(${spring({frame: lf, fps, config: {damping: 6, stiffness: 120}})})`;
			break;
		case 'drive': {
			const fromLeft = (p.direction ?? 'right') === 'right';
			const prog = interpolate(lf, [0, Math.max(30, sceneFrames - start)], [0, 1], clamp);
			const from = fromLeft ? -300 : 2220;
			x = from + (x - from) * Math.min(1, prog * 2.2);
			if (prog > 0.6) x += (fromLeft ? 1 : -1) * (prog - 0.6) * 2600;
			y += Math.sin(lf * 0.8) * 3;
			tf = fromLeft ? 'scaleX(-1)' : '';
			break;
		}
		default:
			tf = `scale(${pop})`;
	}
	return (
		<div
			style={{
				position: 'absolute',
				left: x,
				top: y,
				transform: `translate(-50%, -50%) ${tf}`,
				fontSize: size,
				lineHeight: 1,
				fontFamily: F.emoji,
				filter: 'drop-shadow(0 10px 6px rgba(0,0,0,0.22))',
				zIndex: Math.round(p.y * 100) + 5,
			}}
		>
			{p.emoji}
		</div>
	);
};

const Box: React.FC<{g: Graphic; children: React.ReactNode; scale: number; rot?: number; z?: number}> = ({g, children, scale, rot = 0, z = 90}) => (
	<div style={{position: 'absolute', left: (g.x ?? 0.5) * 1920, top: (g.y ?? 0.35) * 1080, transform: `translate(-50%, -50%) scale(${scale * (g.size ?? 1)}) rotate(${rot}deg)`, zIndex: z}}>{children}</div>
);

export const GraphicView: React.FC<{g: Graphic; sceneFrames: number; i: number}> = ({g, sceneFrames, i}) => {
	const frame = useCurrentFrame();
	const {fps} = useVideoConfig();
	const start = (g.at ?? 0) * sceneFrames;
	const lf = frame - start;
	if (lf < 0) return null;
	const pop = spring({frame: lf, fps, config: {damping: 11, stiffness: 140}});
	const color = g.color ?? C.orange;

	switch (g.type) {
		case 'burst': {
			const pts = new Array(32).fill(0).map((_, k) => {
				const a = (k / 32) * Math.PI * 2;
				const r = k % 2 ? 150 : 200;
				return `${Math.cos(a) * r},${Math.sin(a) * r}`;
			});
			return (
				<Box g={g} scale={pop} rot={-8 + Math.sin(lf / 8) * 4}>
					<svg width={420} height={420} viewBox="-210 -210 420 420" style={{overflow: 'visible'}}>
						<polygon points={pts.join(' ')} fill={C.ink} transform="translate(8 10)" />
						<polygon points={pts.join(' ')} fill={color} stroke={C.ink} strokeWidth={8} transform={`rotate(${lf * 0.8})`} />
					</svg>
					<div style={{position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center', fontFamily: F.sans, fontWeight: 900, fontSize: 58, lineHeight: 1, color: C.ink, padding: 70}}>{g.text}</div>
				</Box>
			);
		}
		case 'stamp': {
			const s = interpolate(lf, [0, 8], [3, 1], clamp);
			const o = interpolate(lf, [0, 4], [0, 1], clamp);
			return (
				<Box g={g} scale={s} rot={-12}>
					<div style={{opacity: o, border: `12px solid ${g.color ?? C.red}`, color: g.color ?? C.red, fontFamily: F.sans, fontWeight: 900, fontSize: 96, padding: '10px 40px', borderRadius: 18, textTransform: 'uppercase', letterSpacing: 4, whiteSpace: 'nowrap', background: 'rgba(255,255,255,0.8)'}}>{g.text}</div>
				</Box>
			);
		}
		case 'priceTag':
			return (
				<Box g={g} scale={pop} rot={Math.sin(lf / 10) * 10}>
					<div style={{position: 'relative', background: color, color: C.ink, fontFamily: F.sans, fontWeight: 900, fontSize: 64, padding: '24px 50px 24px 80px', clipPath: 'polygon(14% 0, 100% 0, 100% 100%, 14% 100%, 0 50%)', whiteSpace: 'nowrap', border: `6px solid ${C.ink}`}}>
						<div style={{position: 'absolute', left: 32, top: '50%', width: 26, height: 26, marginTop: -13, borderRadius: 20, background: C.cream, border: `4px solid ${C.ink}`}} />
						{g.text}
					</div>
				</Box>
			);
		case 'countdown': {
			const flipAt = sceneFrames * 0.55 - start;
			let txt = g.from ?? '00:00';
			if (g.to && lf > flipAt) txt = g.to;
			else if (g.tick && /^\d+:\d\d$/.test(txt)) {
				const [m, s] = txt.split(':').map(Number);
				const left = Math.max(0, m * 60 + s - Math.floor(lf / fps));
				txt = `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`;
			}
			const blink = Math.floor(lf / 15) % 2 === 0;
			const urgent = g.to && lf > flipAt;
			return (
				<Box g={g} scale={pop * (urgent ? 1 + 0.05 * Math.sin(lf) : 1)}>
					<div style={{background: '#101718', border: `10px solid ${C.ink}`, borderRadius: 30, padding: '20px 50px', boxShadow: `0 0 ${urgent ? 80 : 30}px ${urgent ? C.red : color}`}}>
						<div style={{fontFamily: 'Consolas, monospace', fontWeight: 900, fontSize: 150, color: urgent ? C.red : color, letterSpacing: 6, textShadow: `0 0 24px ${urgent ? C.red : color}`}}>
							{txt.split(':').map((part, k, arr) => (
								<span key={k}>
									{part}
									{k < arr.length - 1 && <span style={{opacity: blink ? 1 : 0.2}}>:</span>}
								</span>
							))}
						</div>
					</div>
				</Box>
			);
		}
		case 'sign':
			return (
				<Box g={g} scale={pop} rot={Math.sin(lf / 16) * 3}>
					<div style={{display: 'flex', flexDirection: 'column', alignItems: 'center'}}>
						<div style={{background: C.cream, border: `8px solid ${C.ink}`, borderRadius: 18, padding: '22px 44px', fontFamily: F.sans, fontWeight: 900, fontSize: 60, color: C.teal, textAlign: 'center', maxWidth: 700, boxShadow: `0 12px 0 ${C.orange}`}}>{g.text}</div>
						<div style={{width: 22, height: 160, background: '#7a5236', border: `5px solid ${C.ink}`}} />
					</div>
				</Box>
			);
		case 'checklist':
			return (
				<Box g={g} scale={pop}>
					<div style={{background: '#fff', border: `8px solid ${C.ink}`, borderRadius: 24, padding: '30px 44px', fontFamily: F.sans, fontWeight: 800, fontSize: 48, color: C.ink, minWidth: 520, boxShadow: '0 14px 0 rgba(0,0,0,0.2)'}}>
						{(g.items ?? []).map((it, k) => {
							const t = spring({frame: lf - 12 - k * 14, fps, config: {damping: 10, stiffness: 160}});
							return (
								<div key={k} style={{display: 'flex', alignItems: 'center', gap: 22, margin: '10px 0', opacity: interpolate(lf - k * 14, [0, 8], [0, 1], clamp)}}>
									<div style={{width: 50, height: 50, borderRadius: 12, border: `6px solid ${C.teal}`, display: 'flex', alignItems: 'center', justifyContent: 'center', background: t > 0.5 ? C.orange : '#fff'}}>
										<span style={{transform: `scale(${t})`, fontSize: 40, color: C.ink, fontWeight: 900}}>✓</span>
									</div>
									<span style={{textDecoration: 'none'}}>{it}</span>
								</div>
							);
						})}
					</div>
				</Box>
			);
		case 'phone':
			return (
				<Box g={g} scale={pop} rot={Math.sin(lf / 18) * 2}>
					<div style={{width: 380, height: 680, background: C.ink, borderRadius: 54, padding: 18, boxShadow: '0 20px 0 rgba(0,0,0,0.25)'}}>
						<div style={{width: '100%', height: '100%', background: `linear-gradient(${C.tealLight}, ${C.teal})`, borderRadius: 40, padding: '60px 18px', overflow: 'hidden'}}>
							{(g.notifications ?? []).map((n, k) => {
								const s = spring({frame: lf - 10 - k * 16, fps, config: {damping: 12, stiffness: 140}});
								return (
									<div key={k} style={{background: 'rgba(255,255,255,0.95)', borderRadius: 22, padding: '16px 20px', marginBottom: 16, fontFamily: F.sans, fontWeight: 700, fontSize: 30, color: C.ink, transform: `translateY(${(1 - s) * -80}px)`, opacity: s}}>
										{n}
									</div>
								);
							})}
						</div>
					</div>
				</Box>
			);
		case 'calendar': {
			const flips = Math.floor(lf / 10) % 4;
			return (
				<Box g={g} scale={pop}>
					<div style={{width: 360, background: '#fff', borderRadius: 24, border: `8px solid ${C.ink}`, overflow: 'hidden', boxShadow: '0 14px 0 rgba(0,0,0,0.2)'}}>
						<div style={{background: C.red, height: 80}} />
						<div style={{fontFamily: F.sans, fontWeight: 900, fontSize: 72, color: C.ink, textAlign: 'center', padding: '30px 10px', transform: `rotateX(${lf < 40 ? (lf % 10) * 9 : 0}deg)`}}>{lf < 40 ? ['MON', 'TUE', 'WED', 'THU'][flips] : g.label}</div>
					</div>
				</Box>
			);
		}
		case 'meter': {
			const v = interpolate(lf, [10, 60], [g.value !== undefined ? 0 : 5, g.value ?? 100], clamp);
			return (
				<Box g={g} scale={pop}>
					<div style={{display: 'inline-block', fontFamily: F.sans, fontWeight: 800, fontSize: 44, color: C.cream, background: 'rgba(21,42,44,0.85)', borderRadius: 30, padding: '6px 26px', marginBottom: 12}}>{g.label}</div>
					<div style={{width: 640, height: 64, borderRadius: 40, border: `8px solid ${C.ink}`, background: '#fff', overflow: 'hidden'}}>
						<div style={{width: `${v}%`, height: '100%', background: `repeating-linear-gradient(45deg, ${color}, ${color} 20px, ${C.orangeDeep} 20px, ${C.orangeDeep} 40px)`, backgroundPosition: `${lf * 2}px 0`}} />
					</div>
				</Box>
			);
		}
		case 'clock':
			return (
				<Box g={g} scale={pop}>
					<svg width={300} height={300} viewBox="-150 -150 300 300">
						<circle r={130} fill="#fff" stroke={C.ink} strokeWidth={14} />
						{new Array(12).fill(0).map((_, k) => <line key={k} x1={0} y1={-110} x2={0} y2={-95} stroke={C.ink} strokeWidth={6} transform={`rotate(${k * 30})`} />)}
						<line x1={0} y1={0} x2={0} y2={-60} stroke={C.ink} strokeWidth={12} strokeLinecap="round" transform={`rotate(${lf * 3})`} />
						<line x1={0} y1={0} x2={0} y2={-95} stroke={C.red} strokeWidth={7} strokeLinecap="round" transform={`rotate(${lf * 36})`} />
						<circle r={10} fill={C.ink} />
					</svg>
				</Box>
			);
		case 'lightbulb': {
			const on = lf > 12;
			return (
				<Box g={g} scale={pop}>
					<svg width={300} height={360} viewBox="-150 -190 300 360" style={{overflow: 'visible'}}>
						{on && new Array(10).fill(0).map((_, k) => <line key={k} x1={0} y1={-140} x2={0} y2={-180 - 10 * Math.sin(lf / 4 + k)} stroke={C.orange} strokeWidth={10} strokeLinecap="round" transform={`rotate(${k * 36} 0 -40)`} />)}
						{on && <circle cx={0} cy={-40} r={150} fill={C.orange} opacity={0.25 + 0.1 * Math.sin(lf / 5)} />}
						<circle cx={0} cy={-40} r={90} fill={on ? '#ffe27a' : '#ddd'} stroke={C.ink} strokeWidth={10} />
						<rect x={-40} y={40} width={80} height={70} rx={12} fill="#9aa7ad" stroke={C.ink} strokeWidth={10} />
					</svg>
				</Box>
			);
		}
		case 'chart': {
			const vals = g.values ?? [30, 45, 60, 95];
			return (
				<Box g={g} scale={pop}>
					<div style={{background: '#fff', border: `8px solid ${C.ink}`, borderRadius: 24, padding: 30, width: 560}}>
						<div style={{display: 'flex', alignItems: 'flex-end', gap: 24, height: 280}}>
							{vals.map((v, k) => (
								<div key={k} style={{flex: 1, borderRadius: 12, background: k === vals.length - 1 ? C.orange : C.tealLight, height: `${interpolate(lf - k * 6, [6, 36], [0, v], clamp)}%`}} />
							))}
						</div>
						<div style={{fontFamily: F.sans, fontWeight: 800, fontSize: 40, color: C.ink, marginTop: 14, textAlign: 'center'}}>{g.label}</div>
					</div>
				</Box>
			);
		}
		case 'confetti':
		case 'hearts':
		case 'sparkles':
		case 'zzz': {
			const n = g.type === 'confetti' ? 90 : g.type === 'sparkles' ? 14 : 10;
			const cx = (g.x ?? 0.5) * 1920;
			const cy = (g.y ?? 0.4) * 1080;
			return (
				<div style={{position: 'absolute', inset: 0, zIndex: 300, pointerEvents: 'none'}}>
					{new Array(n).fill(0).map((_, k) => {
						const r = (s: string) => random(`${g.type}${i}${k}${s}`);
						if (g.type === 'confetti') {
							const x = r('x') * 1920 + Math.sin(lf / 10 + k) * 40;
							const y = -40 + lf * (6 + r('s') * 6) - r('d') * 300;
							return <div key={k} style={{position: 'absolute', left: x, top: y, width: 18, height: 30, background: [C.orange, C.red, C.cream, C.tealLight, '#7a5cc4', C.green][k % 6], transform: `rotate(${lf * (5 + r('r') * 10)}deg) rotateX(${lf * 9}deg)`}} />;
						}
						if (g.type === 'sparkles') {
							const tw = Math.abs(Math.sin(lf / 6 + k));
							return <div key={k} style={{position: 'absolute', left: cx + (r('x') - 0.5) * 500, top: cy + (r('y') - 0.5) * 400, fontSize: 40 + r('z') * 40, color: k % 2 ? C.orange : '#fff', transform: `scale(${tw}) rotate(${lf * 2}deg)`, fontFamily: F.sans}}>✦</div>;
						}
						const p = ((lf + k * (60 / n)) % 60) / 60;
						return (
							<div key={k} style={{position: 'absolute', left: cx + Math.sin(p * 6 + k) * 60 + (r('x') - 0.5) * 120, top: cy - p * 300, opacity: 1 - p, fontSize: 50 + p * 40, fontFamily: g.type === 'hearts' ? F.emoji : F.sans, fontWeight: 900, color: C.cream, textShadow: '0 4px 0 rgba(0,0,0,0.3)'}}>
								{g.type === 'hearts' ? '❤️' : 'Z'}
							</div>
						);
					})}
				</div>
			);
		}
		default:
			return null;
	}
};

export const KineticText: React.FC<{k: Kinetic; sceneFrames: number}> = ({k, sceneFrames}) => {
	const frame = useCurrentFrame();
	const {fps} = useVideoConfig();
	const lf = frame - (k.at ?? 0.08) * sceneFrames;
	if (lf < 0) return null;
	const pos = k.position ?? 'top';
	const top = pos === 'top' ? 150 : pos === 'center' ? 470 : 700;
	const style = k.style ?? 'pop';
	const color = k.color ?? C.cream;
	const words = k.text.split(' ');
	const base: React.CSSProperties = {fontFamily: F.sans, fontWeight: 900, fontSize: 88, color, letterSpacing: -1, lineHeight: 1.08, textShadow: `0 5px 0 ${C.ink}`};
	const backdrop: React.CSSProperties = style === 'highlight' ? {} : {background: 'rgba(21,42,44,0.82)', borderRadius: 30, padding: '14px 44px 22px', boxShadow: `0 10px 0 ${C.orange}`};
	const outAt = sceneFrames - (k.at ?? 0.08) * sceneFrames - 10;
	const out = interpolate(lf, [outAt, outAt + 10], [1, 0], clamp);
	let content: React.ReactNode;
	if (style === 'stamp') {
		const s = interpolate(lf, [0, 7], [2.6, 1], clamp);
		content = <div style={{...base, transform: `scale(${s}) rotate(-4deg) translateX(${lf < 14 ? Math.sin(lf * 3) * 6 : 0}px)`, opacity: interpolate(lf, [0, 3], [0, 1], clamp)}}>{k.text}</div>;
	} else if (style === 'typewriter') {
		const n = Math.floor(lf * 1.3);
		content = (
			<div style={base}>
				{k.text.slice(0, n)}
				<span style={{opacity: Math.floor(lf / 8) % 2 ? 1 : 0, color: C.orange}}>|</span>
			</div>
		);
	} else if (style === 'slide') {
		const s = spring({frame: lf, fps, config: {damping: 14, stiffness: 120}});
		content = <div style={{...base, transform: `translateX(${(1 - s) * -1400}px) skewX(${(1 - s) * -20}deg)`}}>{k.text}</div>;
	} else if (style === 'wave') {
		content = (
			<div style={base}>
				{k.text.split('').map((ch, i) => (
					<span key={i} style={{display: 'inline-block', whiteSpace: 'pre', transform: `translateY(${Math.sin(lf / 5 - i / 2) * 14}px)`, opacity: interpolate(lf - i, [0, 6], [0, 1], clamp)}}>{ch}</span>
				))}
			</div>
		);
	} else if (style === 'highlight') {
		const w = interpolate(lf, [6, 26], [0, 100], clamp);
		content = (
			<div style={{...base, position: 'relative', display: 'inline-block', padding: '0 20px', opacity: interpolate(lf, [0, 6], [0, 1], clamp)}}>
				<div style={{position: 'absolute', left: 0, top: '15%', height: '75%', width: `${w}%`, background: C.orange, borderRadius: 12, zIndex: -1, transform: 'skewX(-8deg)'}} />
				{k.text}
			</div>
		);
	} else {
		content = (
			<div style={base}>
				{words.map((w, i) => {
					const s = spring({frame: lf - i * 4, fps, config: {damping: 9, stiffness: 170}});
					return <span key={i} style={{display: 'inline-block', marginRight: 26, transform: `scale(${s}) rotate(${(1 - s) * 20}deg)`}}>{w}</span>;
				})}
			</div>
		);
	}
	return (
		<div style={{position: 'absolute', left: 0, right: 0, top, display: 'flex', justifyContent: 'center', textAlign: 'center', padding: '0 160px', zIndex: 400, opacity: out, isolation: 'isolate'}}>
			<div style={backdrop}>{content}</div>
		</div>
	);
};
