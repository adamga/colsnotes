import React from 'react';
import {interpolate, random, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {C} from '../brand';

// Rays as in the site header: angles measured from the positive x-axis, counter-clockwise.
const RAY_ANGLES = [160, 122, 90, 58, 20];

export const SunLogo: React.FC<{
	size: number;
	rise?: number; // 0 = below horizon, 1 = fully risen
	rays?: number[]; // per-ray 0..1 grow progress
	horizon?: number; // 0..1 horizon line draw progress
	glow?: number;
	spin?: number; // degrees of gentle ray rotation
}> = ({size, rise = 1, rays = [1, 1, 1, 1, 1], horizon = 1, glow = 0.6, spin = 0}) => {
	const uid = React.useId().replace(/[^a-zA-Z0-9]/g, '');
	const cx = 150;
	const cy = 140;
	const r = 64;
	const sunY = cy + (1 - rise) * (r + 10);
	const halfLine = 135 * horizon;
	return (
		<svg width={size} height={size * 0.6} viewBox="0 0 300 180" style={{overflow: 'visible'}}>
			<defs>
				<clipPath id={`ah${uid}`}>
					<rect x={-200} y={-300} width={700} height={300 + cy} />
				</clipPath>
				<radialGradient id={`sg${uid}`}>
					<stop offset="0%" stopColor={C.orange} stopOpacity={0.55} />
					<stop offset="100%" stopColor={C.orange} stopOpacity={0} />
				</radialGradient>
			</defs>
			<circle cx={cx} cy={sunY} r={r * 2.3} fill={`url(#sg${uid})`} opacity={glow * rise} clipPath={`url(#ah${uid})`} />
			<g transform={`rotate(${spin} ${cx} ${cy})`}>
				{RAY_ANGLES.map((a, i) => {
					const p = rays[i] ?? 1;
					const rad = (a * Math.PI) / 180;
					const r0 = r + 26;
					const len = 34 * p;
					return p > 0.01 ? (
						<line
							key={i}
							x1={cx + Math.cos(rad) * r0}
							y1={cy - Math.sin(rad) * r0}
							x2={cx + Math.cos(rad) * (r0 + len)}
							y2={cy - Math.sin(rad) * (r0 + len)}
							stroke={C.orange}
							strokeWidth={9}
							strokeLinecap="round"
							opacity={Math.min(1, p * 1.5)}
						/>
					) : null;
				})}
			</g>
			<circle cx={cx} cy={sunY} r={r} fill={C.orange} clipPath={`url(#ah${uid})`} />
			{horizon > 0 && (
				<g>
					<line x1={cx - halfLine} y1={cy} x2={cx + halfLine} y2={cy} stroke={C.sage} strokeOpacity={0.7} strokeWidth={3} />
					<line x1={cx - halfLine} y1={cy} x2={cx - halfLine + 34 * horizon} y2={cy} stroke={C.orange} strokeWidth={8} strokeLinecap="round" />
					<line x1={cx + halfLine - 34 * horizon} y1={cy} x2={cx + halfLine} y2={cy} stroke={C.orange} strokeWidth={8} strokeLinecap="round" />
				</g>
			)}
		</svg>
	);
};

export const Particles: React.FC<{count?: number; color?: string; seed?: string; opacity?: number}> = ({
	count = 40,
	color = C.orange,
	seed = 'p',
	opacity = 0.25,
}) => {
	const frame = useCurrentFrame();
	return (
		<svg width={1920} height={1080} style={{position: 'absolute', inset: 0}}>
			{new Array(count).fill(0).map((_, i) => {
				const x = random(`${seed}x${i}`) * 1920;
				const speed = 0.4 + random(`${seed}s${i}`) * 1.2;
				const y = (((random(`${seed}y${i}`) * 1200 - frame * speed) % 1200) + 1200) % 1200 - 60;
				const r = 2 + random(`${seed}r${i}`) * 6;
				return (
					<circle
						key={i}
						cx={x + Math.sin(frame / 30 + i) * 12}
						cy={y}
						r={r}
						fill={color}
						opacity={opacity * (0.4 + 0.6 * Math.abs(Math.sin(frame / 40 + i)))}
					/>
				);
			})}
		</svg>
	);
};

export const useSpring = (delay: number, config = {damping: 14, stiffness: 120}) => {
	const frame = useCurrentFrame();
	const {fps} = useVideoConfig();
	return spring({frame: frame - delay, fps, config});
};

export const fadeIn = (frame: number, start: number, dur = 15) =>
	interpolate(frame, [start, start + dur], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});
