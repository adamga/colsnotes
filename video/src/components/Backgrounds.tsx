import React from 'react';
import {random, useCurrentFrame} from 'remotion';
import {C} from '../brand';

const W = 1920;
const H = 1080;

const Grad: React.FC<{id: string; stops: string[]; x2?: number; y2?: number}> = ({id, stops, x2 = 0, y2 = 1}) => (
	<linearGradient id={id} x1={0} y1={0} x2={x2} y2={y2}>
		{stops.map((s, i) => (
			<stop key={i} offset={`${(i / (stops.length - 1)) * 100}%`} stopColor={s} />
		))}
	</linearGradient>
);

const Cloud: React.FC<{x: number; y: number; s: number; o?: number; color?: string}> = ({x, y, s, o = 0.95, color = '#fff'}) => (
	<g transform={`translate(${x} ${y}) scale(${s})`} fill={color} opacity={o}>
		<ellipse cx={0} cy={0} rx={90} ry={42} />
		<circle cx={-45} cy={-18} r={40} />
		<circle cx={20} cy={-38} r={52} />
		<circle cx={70} cy={-10} r={36} />
	</g>
);

const Clouds: React.FC<{f: number; n?: number; color?: string; o?: number; seed?: string; maxY?: number}> = ({f, n = 5, color, o, seed = 'c', maxY = 380}) => (
	<g>
		{new Array(n).fill(0).map((_, i) => {
			const sp = 0.3 + random(seed + i) * 0.6;
			const x = ((random(seed + 'x' + i) * (W + 400) + f * sp) % (W + 400)) - 200;
			return <Cloud key={i} x={x} y={80 + random(seed + 'y' + i) * (maxY - 80)} s={0.7 + random(seed + 's' + i) * 0.9} color={color} o={o} />;
		})}
	</g>
);

const Stars: React.FC<{f: number; n?: number; seed?: string; maxY?: number}> = ({f, n = 90, seed = 's', maxY = 700}) => (
	<g>
		{new Array(n).fill(0).map((_, i) => {
			const tw = 0.4 + 0.6 * Math.abs(Math.sin(f / (12 + (i % 7) * 3) + i));
			return <circle key={i} cx={random(seed + i) * W} cy={random(seed + 'y' + i) * maxY} r={1 + random(seed + 'r' + i) * 2.6} fill="#fff" opacity={tw} />;
		})}
	</g>
);

const Hills: React.FC<{y: number; color: string; amp?: number; phase?: number; shift?: number}> = ({y, color, amp = 60, phase = 0, shift = 0}) => {
	const pts: string[] = [];
	for (let x = -40; x <= W + 40; x += 40) {
		pts.push(`${x},${y - amp * Math.sin((x + shift) / 300 + phase) - amp * 0.5 * Math.sin((x + shift) / 130 + phase * 2)}`);
	}
	return <polygon points={`-40,${H} ${pts.join(' ')} ${W + 40},${H}`} fill={color} />;
};

const Tree: React.FC<{x: number; y: number; s: number; f: number; c?: string}> = ({x, y, s, f, c = C.greenDark}) => (
	<g transform={`translate(${x} ${y}) scale(${s}) rotate(${Math.sin(f / 25 + x) * 2})`}>
		<rect x={-10} y={-90} width={20} height={90} fill="#7a5236" rx={6} />
		<circle cx={0} cy={-130} r={62} fill={c} />
		<circle cx={-40} cy={-100} r={42} fill={c} />
		<circle cx={42} cy={-104} r={44} fill={c} />
	</g>
);

const Window: React.FC<{x: number; y: number; w: number; h: number; sky: string; f: number; night?: boolean}> = ({x, y, w, h, sky, f, night}) => (
	<g>
		<rect x={x - 14} y={y - 14} width={w + 28} height={h + 28} rx={10} fill={C.cream} />
		<rect x={x} y={y} width={w} height={h} fill={sky} />
		<svg x={x} y={y} width={w} height={h}>
			{night ? <circle cx={w * 0.7} cy={h * 0.3} r={34} fill="#f6eecb" /> : <circle cx={w * 0.7} cy={h * 0.4} r={44} fill={C.orange} />}
			{!night && <Cloud x={((f * 0.6) % (w + 200)) - 100} y={h * 0.3} s={0.5} />}
		</svg>
		<rect x={x + w / 2 - 6} y={y} width={12} height={h} fill={C.cream} />
		<rect x={x} y={y + h / 2 - 6} width={w} height={12} fill={C.cream} />
	</g>
);

const Floor: React.FC<{y: number; color: string; line?: string}> = ({y, color, line}) => (
	<g>
		<rect x={0} y={y} width={W} height={H - y} fill={color} />
		{line && <rect x={0} y={y} width={W} height={10} fill={line} />}
	</g>
);

const Bunting: React.FC<{y: number; f: number}> = ({y, f}) => (
	<g>
		<path d={`M 0 ${y} Q ${W / 2} ${y + 70} ${W} ${y}`} stroke={C.ink} strokeWidth={3} fill="none" />
		{new Array(16).fill(0).map((_, i) => {
			const t = (i + 0.5) / 16;
			const x = t * W;
			const yy = y + 4 * 70 * t * (1 - t) * 0.5 * 2 / 2;
			const cols = [C.orange, C.red, C.cream, C.teal];
			return <polygon key={i} points={`${x - 26},${yy} ${x + 26},${yy} ${x},${yy + 56}`} fill={cols[i % 4]} transform={`rotate(${Math.sin(f / 12 + i) * 5} ${x} ${yy})`} />;
		})}
	</g>
);

export const Background: React.FC<{preset: string; time?: string}> = ({preset, time}) => {
	const f = useCurrentFrame();
	const id = `bg${preset.replace(/[^a-z]/g, '')}`;
	const night = time === 'night';
	switch (preset) {
		case 'sunrise': {
			const rise = Math.min(1, f / 90);
			return (
				<svg width={W} height={H}>
					<defs><Grad id={id} stops={['#2d5154', '#e9a23b', '#f7d9a0']} /></defs>
					<rect width={W} height={H} fill={`url(#${id})`} />
					<g transform={`rotate(${f * 0.15} 960 700)`} opacity={0.25}>
						{new Array(16).fill(0).map((_, i) => (
							<polygon key={i} points={`960,700 ${960 + Math.cos((i / 16) * Math.PI * 2) * 1600},${700 + Math.sin((i / 16) * Math.PI * 2) * 1600} ${960 + Math.cos(((i + 0.5) / 16) * Math.PI * 2) * 1600},${700 + Math.sin(((i + 0.5) / 16) * Math.PI * 2) * 1600}`} fill="#fff4d6" />
						))}
					</g>
					<circle cx={960} cy={760 - rise * 140} r={190} fill={C.orange} />
					<Clouds f={f} n={4} o={0.6} seed="sr" maxY={300} />
					<Hills y={760} color="#4f9a58" amp={40} />
					<Hills y={840} color="#2f6b4a" amp={30} phase={2} />
				</svg>
			);
		}
		case 'park':
			return (
				<svg width={W} height={H}>
					<defs><Grad id={id} stops={['#8fd3e8', '#d8f1f0']} /></defs>
					<rect width={W} height={H} fill={`url(#${id})`} />
					<circle cx={1650} cy={170} r={80} fill="#ffd45e" />
					<Clouds f={f} n={6} seed="pk" />
					<Hills y={640} color="#9fd08a" amp={50} />
					{[180, 520, 1420, 1760].map((x, i) => <Tree key={i} x={x} y={690 + (i % 2) * 20} s={1 + (i % 2) * 0.2} f={f} c={i % 2 ? '#4f9a58' : '#3f8a4c'} />)}
					<Hills y={760} color="#7dbb7a" amp={18} phase={1} />
					<path d={`M 700 ${H} Q 900 800 1000 760 Q 1100 730 1300 740`} stroke="#e9d8a6" strokeWidth={110} fill="none" opacity={0.8} />
				</svg>
			);
		case 'night-city':
			return (
				<svg width={W} height={H}>
					<defs><Grad id={id} stops={['#0b1630', '#1f3b5d', '#3a4f7a']} /></defs>
					<rect width={W} height={H} fill={`url(#${id})`} />
					<Stars f={f} maxY={520} />
					<circle cx={1580} cy={180} r={70} fill="#f6eecb" />
					<circle cx={1610} cy={165} r={70} fill="#1a2c4f" />
					{new Array(14).fill(0).map((_, i) => {
						const bx = i * 140 - 20;
						const bh = 280 + random('bh' + i) * 300;
						return (
							<g key={i}>
								<rect x={bx} y={780 - bh} width={130} height={bh} fill={i % 2 ? '#16233f' : '#1c2c4c'} />
								{new Array(Math.floor(bh / 60)).fill(0).map((__, r) =>
									[0, 1, 2].map((c) => {
										const on = random(`w${i}-${r}-${c}-${Math.floor(f / 45 + random('o' + i + r + c) * 5)}`) > 0.45;
										return <rect key={`${r}-${c}`} x={bx + 18 + c * 38} y={800 - bh + r * 60} width={22} height={30} fill={on ? '#ffd77a' : '#2a3a5c'} />;
									}),
								)}
							</g>
						);
					})}
					<Floor y={780} color="#2a2f3a" line="#3c4454" />
					{new Array(8).fill(0).map((_, i) => <rect key={i} x={((i * 280 - f * 6) % W + W) % W} y={900} width={120} height={10} fill="#e9a23b" opacity={0.7} />)}
				</svg>
			);
		case 'kitchen':
			return (
				<svg width={W} height={H}>
					<rect width={W} height={H} fill="#f3e3c3" />
					{new Array(24).fill(0).map((_, i) => new Array(5).fill(0).map((__, r) => <rect key={`${i}-${r}`} x={i * 82 + (r % 2) * 41} y={420 + r * 60} width={78} height={56} fill="#fff8ea" stroke="#e7d3ad" strokeWidth={2} />))}
					<Window x={1180} y={130} w={460} h={300} sky={night ? '#1f3b5d' : '#aee3ee'} f={f} night={night} />
					<rect x={120} y={80} width={820} height={220} rx={12} fill={C.teal} />
					{[0, 1, 2, 3].map((i) => <rect key={i} x={140 + i * 200} y={100} width={180} height={180} rx={10} fill={C.tealLight} />)}
					<g transform={`rotate(${Math.sin(f / 22) * 6} 960 0)`}>
						<line x1={960} y1={0} x2={960} y2={190} stroke={C.ink} strokeWidth={5} />
						<path d="M 900 250 Q 960 160 1020 250 Z" fill={C.orange} />
						<ellipse cx={960} cy={255} rx={30} ry={10} fill="#fff6c9" />
					</g>
					<Floor y={720} color={C.teal} line={C.cream} />
					<rect x={0} y={730} width={W} height={350} fill="#2a4a4d" />
					{[0, 1, 2, 3, 4, 5].map((i) => <rect key={i} x={40 + i * 320} y={780} width={280} height={250} rx={10} fill="#335b5f" />)}
				</svg>
			);
		case 'living-room':
			return (
				<svg width={W} height={H}>
					<rect width={W} height={H} fill="#f6e8d0" />
					{new Array(30).fill(0).map((_, i) => <rect key={i} x={i * 70} y={0} width={30} height={760} fill="#efd9b4" />)}
					<Window x={1300} y={150} w={420} h={360} sky={night ? '#1f3b5d' : '#aee3ee'} f={f} night={night} />
					<rect x={280} y={180} width={300} height={220} rx={10} fill={C.orange} stroke="#7a5236" strokeWidth={16} />
					<g transform="translate(430 290)"><circle r={60} fill={C.cream} /><circle cx={0} cy={10} r={30} fill={C.teal} /></g>
					<Floor y={760} color="#b7855a" line="#8c6440" />
					<ellipse cx={960} cy={900} rx={620} ry={90} fill={C.red} opacity={0.6} />
					<g transform="translate(80 520)">
						<line x1={60} y1={0} x2={60} y2={240} stroke={C.ink} strokeWidth={8} />
						<path d="M 0 0 L 120 0 L 95 -90 L 25 -90 Z" fill={C.orange} />
						<ellipse cx={60} cy={10} rx={110} ry={40} fill="#fff3c0" opacity={0.3 + 0.1 * Math.sin(f / 10)} />
					</g>
				</svg>
			);
		case 'office':
			return (
				<svg width={W} height={H}>
					<rect width={W} height={H} fill="#dfe8e6" />
					<rect y={0} width={W} height={90} fill="#c8d5d2" />
					<g transform="translate(960 230)">
						<circle r={110} fill="#fff" stroke={C.ink} strokeWidth={12} />
						<line x1={0} y1={0} x2={0} y2={-70} stroke={C.ink} strokeWidth={10} strokeLinecap="round" transform={`rotate(${f * 0.5})`} />
						<line x1={0} y1={0} x2={0} y2={-90} stroke={C.red} strokeWidth={6} strokeLinecap="round" transform={`rotate(${f * 6})`} />
					</g>
					<Window x={1420} y={140} w={360} h={300} sky="#aee3ee" f={f} />
					<g transform="translate(200 520)"><rect x={-40} y={60} width={80} height={110} rx={10} fill={C.orange} /><circle cx={-30} cy={20} r={50} fill={C.greenDark} /><circle cx={30} cy={0} r={55} fill={C.green} /><circle cx={0} cy={-40} r={45} fill={C.greenDark} /></g>
					<Floor y={760} color="#9aa9a6" line="#7b8b88" />
					{[480, 1180].map((x, i) => (
						<g key={i}>
							<rect x={x} y={640} width={420} height={24} fill="#7a5236" />
							<rect x={x + 20} y={664} width={20} height={130} fill="#5a3d2b" />
							<rect x={x + 380} y={664} width={20} height={130} fill="#5a3d2b" />
							<rect x={x + 110} y={480} width={200} height={140} rx={10} fill={C.ink} />
							<rect x={x + 122} y={492} width={176} height={116} rx={4} fill="#8fd3e8" opacity={0.6 + 0.3 * Math.sin(f / 8 + i)} />
							<rect x={x + 195} y={620} width={30} height={20} fill={C.ink} />
						</g>
					))}
				</svg>
			);
		case 'road': {
			const sp = f * 18;
			return (
				<svg width={W} height={H}>
					<defs><Grad id={id} stops={['#8fd3e8', '#f7d9a0']} /></defs>
					<rect width={W} height={H} fill={`url(#${id})`} />
					<Clouds f={f * 2} n={5} seed="rd" maxY={260} />
					<Hills y={560} color="#9fbfa0" amp={50} shift={sp * 0.1} />
					<Hills y={640} color="#7dbb7a" amp={30} shift={sp * 0.3} phase={2} />
					{new Array(7).fill(0).map((_, i) => <Tree key={i} x={(((i * 330 - sp * 0.6) % (W + 300)) + W + 300) % (W + 300) - 150} y={690} s={0.9} f={f} />)}
					<rect x={0} y={700} width={W} height={380} fill="#3d4448" />
					<rect x={0} y={700} width={W} height={12} fill="#e9d8a6" />
					{new Array(10).fill(0).map((_, i) => <rect key={i} x={(((i * 240 - sp) % (W + 240)) + W + 240) % (W + 240) - 120} y={880} width={130} height={16} rx={6} fill="#f4f1e8" />)}
				</svg>
			);
		}
		case 'space':
			return (
				<svg width={W} height={H}>
					<defs><radialGradient id={id} cx="30%" cy="30%"><stop offset="0%" stopColor="#2b2f6b" /><stop offset="100%" stopColor="#090b1f" /></radialGradient></defs>
					<rect width={W} height={H} fill={`url(#${id})`} />
					<g transform={`translate(${-f * 0.3} 0)`}><Stars f={f} n={140} maxY={H} seed="sp1" /></g>
					<g transform={`translate(${(-f * 0.8) % W} 0)`}><Stars f={f} n={40} maxY={H} seed="sp2" /><g transform={`translate(${W} 0)`}><Stars f={f} n={40} maxY={H} seed="sp2" /></g></g>
					<g transform={`translate(1500 300) rotate(-18)`}>
						<circle r={150} fill={C.orange} />
						<circle r={150} fill="url(#none)" />
						<ellipse rx={260} ry={46} fill="none" stroke={C.cream} strokeWidth={14} opacity={0.8} />
					</g>
					<circle cx={300} cy={850} r={260} fill="#3a4f7a" />
					<circle cx={240} cy={800} r={40} fill="#2d3f66" />
					<circle cx={380} cy={900} r={26} fill="#2d3f66" />
					{(f % 90) < 25 && <line x1={1200 - (f % 90) * 30} y1={120 + (f % 90) * 12} x2={1300 - (f % 90) * 30} y2={80 + (f % 90) * 12} stroke="#fff" strokeWidth={4} strokeLinecap="round" />}
				</svg>
			);
		case 'beach':
			return (
				<svg width={W} height={H}>
					<defs><Grad id={id} stops={['#7fcfe6', '#e6f6f4']} /></defs>
					<rect width={W} height={H} fill={`url(#${id})`} />
					<circle cx={1500} cy={220} r={95} fill="#ffd45e" />
					<Clouds f={f} n={4} seed="bc" maxY={260} />
					{[0, 1, 2].map((i) => {
						const pts: string[] = [];
						for (let x = -40; x <= W + 40; x += 30) pts.push(`${x},${560 + i * 50 + 12 * Math.sin(x / 90 + f / 12 + i)}`);
						return <polygon key={i} points={`-40,${H} ${pts.join(' ')} ${W + 40},${H}`} fill={['#2f8fb0', '#43a7c4', '#69c0d6'][i]} />;
					})}
					<path d={`M 0 ${740 + 8 * Math.sin(f / 15)} Q 960 ${700 + 8 * Math.sin(f / 15)} ${W} ${740 + 8 * Math.sin(f / 15)} L ${W} ${H} L 0 ${H} Z`} fill="#f2d9a0" />
					{[0, 1].map((i) => <path key={i} d="M -20 0 Q -10 -14 0 0 Q 10 -14 20 0" stroke={C.ink} strokeWidth={4} fill="none" transform={`translate(${(f * (2 + i) + i * 600) % W} ${200 + i * 80 + Math.sin(f / 10 + i) * 20})`} />)}
				</svg>
			);
		case 'stage':
			return (
				<svg width={W} height={H}>
					<rect width={W} height={H} fill="#1a1014" />
					{[0, 1].map((i) => {
						const a = Math.sin(f / 30 + i * 2) * 18;
						return <polygon key={i} points={`${600 + i * 720},-40 ${380 + i * 720},${900} ${980 + i * 720},${900}`} fill="#fff6c9" opacity={0.18} transform={`rotate(${a} ${600 + i * 720} -40)`} />;
					})}
					<Floor y={760} color="#6b3b22" line="#8c5434" />
					<ellipse cx={960} cy={820} rx={420} ry={60} fill="#fff6c9" opacity={0.22} />
					{[-1, 1].map((sd) => (
						<g key={sd}>
							{new Array(6).fill(0).map((_, i) => (
								<rect key={i} x={sd < 0 ? i * 48 - 20 : W - 300 + i * 48 + 20} y={0} width={56} height={H} rx={20} fill={i % 2 ? '#a3222b' : '#c0303a'} />
							))}
						</g>
					))}
					<rect x={0} y={0} width={W} height={90} fill="#8c1d25" />
					{new Array(20).fill(0).map((_, i) => <circle key={i} cx={i * 100 + 50} cy={90} r={30} fill="#8c1d25" />)}
				</svg>
			);
		case 'brand':
			return (
				<svg width={W} height={H}>
					<defs><radialGradient id={id} cx="50%" cy="60%"><stop offset="0%" stopColor={C.tealLight} /><stop offset="100%" stopColor={C.tealDeep} /></radialGradient></defs>
					<rect width={W} height={H} fill={`url(#${id})`} />
					{new Array(14).fill(0).map((_, i) => {
						const x = random('bx' + i) * W;
						const y = ((random('by' + i) * H - f * (0.5 + random('bs' + i))) % H + H) % H;
						const s = 20 + random('bz' + i) * 60;
						return i % 3 === 0 ? (
							<circle key={i} cx={x} cy={y} r={s / 2} fill={C.orange} opacity={0.18} />
						) : (
							<rect key={i} x={x} y={y} width={s} height={s} rx={s * 0.3} fill={i % 2 ? C.orange : C.cream} opacity={0.12} transform={`rotate(${f * (i % 2 ? 1 : -1)} ${x + s / 2} ${y + s / 2})`} />
						);
					})}
					<circle cx={960} cy={1080} r={260 + 10 * Math.sin(f / 15)} fill={C.orange} opacity={0.25} />
					<rect x={0} y={860} width={W} height={4} fill={C.sage} opacity={0.4} />
				</svg>
			);
		case 'abstract':
			return (
				<svg width={W} height={H}>
					<defs>
						<filter id={`${id}b`}><feGaussianBlur stdDeviation={70} /></filter>
					</defs>
					<rect width={W} height={H} fill={C.teal} />
					<g filter={`url(#${id}b)`}>
						{[C.orange, '#e56b5d', C.tealLight, '#f7d9a0', '#7a5cc4'].map((c, i) => (
							<circle key={i} cx={960 + Math.cos(f / 40 + i * 1.3) * 600} cy={540 + Math.sin(f / 33 + i * 2) * 320} r={300} fill={c} opacity={0.75} />
						))}
					</g>
				</svg>
			);
		case 'rain':
			return (
				<svg width={W} height={H}>
					<defs><Grad id={id} stops={['#5d6b73', '#9aa7ad']} /></defs>
					<rect width={W} height={H} fill={`url(#${id})`} />
					<Clouds f={f} n={7} color="#6e7b82" o={1} seed="rn" maxY={200} />
					{new Array(10).fill(0).map((_, i) => <rect key={i} x={i * 200} y={420 - random('rh' + i) * 200} width={180} height={400 + random('rh' + i) * 200} fill={i % 2 ? '#4f5b62' : '#57646b'} />)}
					<Floor y={780} color="#46525a" />
					{new Array(120).fill(0).map((_, i) => {
						const x = random('rx' + i) * (W + 200);
						const y = ((random('ry' + i) * H + f * 28) % (H + 100)) - 50;
						return <line key={i} x1={x} y1={y} x2={x - 10} y2={y + 34} stroke="#dfe8ec" strokeWidth={3} opacity={0.6} />;
					})}
					{new Array(5).fill(0).map((_, i) => {
						const p = ((f + i * 13) % 40) / 40;
						return <ellipse key={i} cx={200 + i * 380} cy={900 + (i % 2) * 60} rx={20 + p * 60} ry={(20 + p * 60) * 0.25} fill="none" stroke="#dfe8ec" strokeWidth={3} opacity={1 - p} />;
					})}
				</svg>
			);
		case 'shop':
			return (
				<svg width={W} height={H}>
					<rect width={W} height={H} fill="#fbeedd" />
					{[0, 1, 2].map((r) => (
						<g key={r}>
							<rect x={60} y={200 + r * 170} width={W - 120} height={18} fill="#7a5236" />
							{new Array(18).fill(0).map((_, i) => (
								<rect key={i} x={90 + i * 100} y={200 + r * 170 - 60 - random(`sh${r}${i}`) * 50} width={70} height={60 + random(`sh${r}${i}`) * 50} rx={8} fill={[C.orange, C.teal, C.red, '#7a5cc4', C.green][(i + r) % 5]} />
							))}
						</g>
					))}
					<g transform={`translate(960 90) rotate(${Math.sin(f / 15) * 3})`}>
						<rect x={-330} y={-60} width={660} height={120} rx={20} fill={C.red} />
						<text x={0} y={22} textAnchor="middle" fontSize={78} fontWeight={900} fill="#fff" fontFamily="sans-serif" opacity={(Math.floor(f / 12) % 2) ? 1 : 0.85}>MEGA SALE</text>
					</g>
					<Floor y={760} color="#e1cfb5" line="#c9b394" />
				</svg>
			);
		case 'dining':
			return (
				<svg width={W} height={H}>
					<rect width={W} height={H} fill="#f0dcc0" />
					{new Array(30).fill(0).map((_, i) => <circle key={i} cx={(i % 10) * 200 + 100} cy={Math.floor(i / 10) * 200 + 100} r={10} fill="#e4c9a2" />)}
					<Bunting y={60} f={f} />
					<Window x={1400} y={200} w={360} h={280} sky={night ? '#1f3b5d' : '#f7c98a'} f={f} night={night} />
					<Floor y={760} color="#8c6440" line="#6e4c30" />
					<rect x={260} y={640} width={1400} height={40} rx={10} fill="#7a5236" />
					<rect x={240} y={610} width={1440} height={40} rx={14} fill={C.cream} />
					{[520, 1400].map((x, i) => (
						<g key={i}>
							<rect x={x - 6} y={520} width={12} height={90} fill="#fff8e1" />
							<ellipse cx={x} cy={510 + Math.sin(f / 4 + i) * 2} rx={9} ry={18} fill={C.orange} />
						</g>
					))}
				</svg>
			);
		case 'bedroom':
			return (
				<svg width={W} height={H}>
					<rect width={W} height={H} fill={night ? '#3a4f7a' : '#e8e1f2'} />
					<Window x={760} y={140} w={400} h={320} sky={night ? '#0b1630' : '#f7d9a0'} f={f} night={night} />
					<Floor y={760} color={night ? '#2d3a5c' : '#c9b394'} />
					<g transform="translate(1250 620)">
						<rect x={0} y={-40} width={560} height={180} rx={20} fill={C.teal} />
						<rect x={0} y={-160} width={40} height={300} rx={14} fill="#7a5236" />
						<rect x={60} y={-80} width={150} height={60} rx={26} fill={C.cream} />
						<rect x={180} y={-70} width={380} height={110} rx={30} fill={C.orange} />
					</g>
					<g transform={`translate(300 640) rotate(${night ? 0 : Math.sin(f * 1.2) * 4})`}>
						<rect x={-80} y={0} width={160} height={120} fill="#7a5236" />
						<circle cx={0} cy={-40} r={50} fill={C.red} />
						<circle cx={0} cy={-40} r={38} fill="#fff" />
						<line x1={0} y1={-40} x2={0} y2={-68} stroke={C.ink} strokeWidth={5} />
						<line x1={0} y1={-40} x2={20} y2={-40} stroke={C.ink} strokeWidth={5} />
					</g>
				</svg>
			);
		case 'gym':
			return (
				<svg width={W} height={H}>
					<rect width={W} height={H} fill="#e6ecef" />
					{[0, 1, 2].map((i) => <rect key={i} x={0} y={120 + i * 60} width={W} height={26} fill={[C.orange, C.teal, C.red][i]} opacity={0.85} />)}
					<rect x={1180} y={330} width={620} height={380} rx={8} fill="#cfe4ea" stroke="#aab" strokeWidth={10} />
					<polygon points={`${1220 + ((f * 8) % 600)},340 ${1270 + ((f * 8) % 600)},340 ${1200 + ((f * 8) % 600)},700 ${1150 + ((f * 8) % 600)},700`} fill="#fff" opacity={0.4} />
					<Floor y={760} color="#46525a" line="#2f383e" />
					<g transform="translate(160 520)">
						<rect x={0} y={0} width={420} height={20} fill={C.ink} />
						<rect x={0} y={120} width={420} height={20} fill={C.ink} />
						{[0, 1, 2, 3].map((i) => (
							<g key={i} transform={`translate(${50 + i * 100} ${i % 2 ? 100 : -20})`}>
								<rect x={-40} y={0} width={80} height={14} fill="#555" />
								<rect x={-48} y={-14} width={16} height={42} rx={4} fill={C.ink} />
								<rect x={32} y={-14} width={16} height={42} rx={4} fill={C.ink} />
							</g>
						))}
					</g>
				</svg>
			);
		case 'cafe':
			return (
				<svg width={W} height={H}>
					<rect width={W} height={H} fill="#e9d3b5" />
					<rect x={0} y={0} width={W} height={760} fill="#d7b98f" opacity={0.4} />
					{new Array(7).fill(0).map((_, i) => (
						<g key={i} transform={`translate(${160 + i * 270} 0) rotate(${Math.sin(f / 30 + i) * 3})`}>
							<line x1={0} y1={0} x2={0} y2={150} stroke={C.ink} strokeWidth={3} />
							<circle cx={0} cy={170} r={22} fill="#ffe9a8" />
							<circle cx={0} cy={170} r={50} fill="#ffe9a8" opacity={0.25 + 0.08 * Math.sin(f / 6 + i)} />
						</g>
					))}
					<rect x={140} y={260} width={620} height={380} rx={14} fill="#26302f" stroke="#7a5236" strokeWidth={18} />
					<text x={450} y={350} textAnchor="middle" fontSize={64} fill={C.cream} fontFamily="cursive">Today</text>
					{['Flat white', 'Slow mornings', 'Toast'].map((t, i) => <text key={i} x={200} y={440 + i * 66} fontSize={42} fill={C.orange} fontFamily="cursive">{t}</text>)}
					<rect x={1100} y={420} width={500} height={260} rx={20} fill="#9aa7ad" />
					<rect x={1180} y={480} width={110} height={120} rx={10} fill={C.ink} />
					{[0, 1, 2].map((i) => {
						const p = ((f + i * 20) % 60) / 60;
						return <circle key={i} cx={1235 + Math.sin(p * 6 + i) * 18} cy={460 - p * 140} r={18 + p * 20} fill="#fff" opacity={0.6 * (1 - p)} />;
					})}
					<Floor y={760} color="#8c6440" line="#6e4c30" />
				</svg>
			);
		default:
			return <svg width={W} height={H}><rect width={W} height={H} fill={C.teal} /></svg>;
	}
};
