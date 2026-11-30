import React from 'react';
import {AbsoluteFill, Easing, interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {C, F} from '../brand';
import {fadeIn, Particles, SunLogo} from './SunLogo';

export const REVEAL_FRAMES = 14;

const ease = Easing.bezier(0.22, 1, 0.36, 1);

export const Intro: React.FC<{title: string; date: string; frames: number}> = ({title, date, frames: D}) => {
	const frame = useCurrentFrame();
	const {fps} = useVideoConfig();
	const k = D / 180;
	const f = frame / k; // normalised to a 180-frame timeline
	const sp = (d: number, cfg = {damping: 13, stiffness: 110}) => spring({frame: frame - d * k, fps, config: cfg});

	const bg = fadeIn(f, 0, 18);
	const horizon = interpolate(f, [8, 38], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease});
	const rise = sp(18, {damping: 18, stiffness: 60});
	const rays = [0, 1, 2, 3, 4].map((i) => sp(42 + i * 5, {damping: 9, stiffness: 160}));
	const pulse = 0.55 + 0.25 * Math.sin(frame / 9);

	// phase 2: brand header tucks away, the note's title takes the stage
	const tuck = interpolate(f, [104, 124], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease});
	const brandScale = 1 - 0.58 * tuck;
	const brandX = -60 * tuck;
	const brandY = -150 * tuck;

	const word = "Col's Notes".split('');
	const titleWords = title.split(' ');

	// phase 3: sun bursts to fill the frame, then irises open onto the story
	const burst = interpolate(f, [150, 166], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.in(Easing.cubic)});
	const open = interpolate(frame, [D - REVEAL_FRAMES, D], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic)});
	const sunX = interpolate(tuck, [0, 1], [1480, 1560]);
	const sunY = interpolate(tuck, [0, 1], [560, 300]);

	return (
		<AbsoluteFill style={{overflow: 'hidden'}}>
			{open < 1 && (
				<svg width={1920} height={1080} style={{position: 'absolute', inset: 0, zIndex: 50}}>
					<defs>
						<mask id="iris">
							<rect width={1920} height={1080} fill="white" />
							<circle cx={960} cy={540} r={open * 1150} fill="black" />
						</mask>
					</defs>
					{burst > 0 && (
						<g mask="url(#iris)">
							<circle cx={sunX} cy={sunY} r={burst * 2300} fill={C.orange} />
							{open > 0 && <circle cx={960} cy={540} r={open * 1150 + 30} fill="none" stroke={C.cream} strokeWidth={24 * (1 - open)} />}
						</g>
					)}
				</svg>
			)}
			<AbsoluteFill style={{opacity: 1 - (open > 0 ? 1 : 0), background: `radial-gradient(ellipse at 75% 55%, ${C.tealLight} 0%, ${C.teal} 45%, ${C.tealDeep} 100%)`}}>
				<AbsoluteFill style={{background: '#000', opacity: 1 - bg}} />
				<Particles count={45} opacity={0.22 * bg} seed="intro" />

				<div style={{position: 'absolute', right: 120, top: 80, fontFamily: F.sans, fontWeight: 500, fontSize: 40, color: C.sage, opacity: fadeIn(f, 92, 18) * (1 - tuck)}}>
					A free note, every weekday morning.
				</div>

				<div style={{position: 'absolute', left: sunX - 360, top: sunY - 300, transform: `scale(${1 - 0.45 * tuck})`, transformOrigin: '360px 300px'}}>
					<SunLogo size={720} rise={rise} rays={rays} horizon={horizon} glow={pulse} spin={Math.sin(frame / 25) * 2} />
				</div>

				<div style={{position: 'absolute', left: 130, top: 190, transform: `translate(${brandX}px, ${brandY}px) scale(${brandScale})`, transformOrigin: '0 0'}}>
					<div
						style={{
							display: 'inline-block',
							background: C.orange,
							color: C.ink,
							fontFamily: F.sans,
							fontWeight: 800,
							fontSize: 40,
							padding: '14px 34px',
							borderRadius: 40,
							transform: `translateY(${(1 - sp(62)) * -40}px) scale(${sp(62)})`,
							marginLeft: 10,
						}}
					>
						Daily inspiration
					</div>
					<div style={{fontFamily: F.sans, fontWeight: 900, fontSize: 236, color: C.cream, letterSpacing: -6, lineHeight: 1.05, marginTop: 10, whiteSpace: 'pre'}}>
						{word.map((ch, i) => {
							const p = sp(46 + i * 3, {damping: 12, stiffness: 140});
							return (
								<span key={i} style={{display: 'inline-block', transform: `translateY(${(1 - p) * 90}px) rotate(${(1 - p) * -12}deg)`, opacity: Math.min(1, p * 1.4), filter: `blur(${(1 - Math.min(1, p)) * 12}px)`}}>
									{ch}
								</span>
							);
						})}
					</div>
					<div style={{fontFamily: F.sans, fontWeight: 600, fontSize: 70, color: C.orange, marginLeft: 10, clipPath: `inset(0 ${100 - fadeIn(f, 80, 22) * 100}% 0 0)`}}>
						A little inspiration to start your day
					</div>
					<div style={{fontFamily: F.serif, fontStyle: 'italic', fontSize: 58, color: C.cream, opacity: 0.88 * fadeIn(f, 94, 16), marginLeft: 10, marginTop: 18}}>
						Short and practical, in less than 3 minutes.
					</div>
				</div>

				{/* today's note title card */}
				<div style={{position: 'absolute', left: 150, top: 470, width: 1180}}>
					<div
						style={{
							display: 'inline-block',
							border: `4px solid ${C.orange}`,
							color: C.orange,
							fontFamily: F.sans,
							fontWeight: 700,
							fontSize: 40,
							padding: '10px 28px',
							borderRadius: 40,
							opacity: fadeIn(f, 116, 12),
							transform: `translateX(${(1 - fadeIn(f, 116, 12)) * -60}px)`,
						}}
					>
						{date}
					</div>
					<div style={{fontFamily: F.sans, fontWeight: 900, fontSize: 118, lineHeight: 1.04, color: C.cream, marginTop: 26, letterSpacing: -2}}>
						{titleWords.map((w, i) => {
							const p = sp(120 + i * 2.5, {damping: 11, stiffness: 150});
							return (
								<span key={i} style={{display: 'inline-block', marginRight: 28, transform: `translateY(${(1 - p) * 70}px) scale(${0.6 + 0.4 * p})`, opacity: Math.min(1, p * 1.5)}}>
									{w}
								</span>
							);
						})}
					</div>
				</div>
			</AbsoluteFill>
		</AbsoluteFill>
	);
};

export const Outro: React.FC<{frames: number}> = ({frames: D}) => {
	const frame = useCurrentFrame();
	const {fps} = useVideoConfig();
	const sp = (d: number, cfg = {damping: 13, stiffness: 110}) => spring({frame: frame - d, fps, config: cfg});
	const wipe = interpolate(frame, [0, 18], [0, 1], {extrapolateRight: 'clamp', easing: ease});
	const fadeOut = interpolate(frame, [D - 22, D], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});
	const rays = [0, 1, 2, 3, 4].map((i) => sp(16 + i * 4, {damping: 9, stiffness: 160}));
	return (
		<AbsoluteFill style={{clipPath: `circle(${wipe * 120}% at 50% 100%)`}}>
			<AbsoluteFill style={{background: `radial-gradient(ellipse at 50% 60%, ${C.tealLight} 0%, ${C.teal} 50%, ${C.tealDeep} 100%)`}} />
			<Particles count={40} opacity={0.22} seed="outro" />
			<AbsoluteFill style={{alignItems: 'center', justifyContent: 'center', flexDirection: 'column'}}>
				<div style={{marginBottom: -40}}>
					<SunLogo size={520} rise={sp(4, {damping: 18, stiffness: 70})} rays={rays} glow={0.6 + 0.2 * Math.sin(frame / 8)} spin={Math.sin(frame / 20) * 3} />
				</div>
				<div style={{fontFamily: F.sans, fontWeight: 900, fontSize: 170, color: C.cream, letterSpacing: -4, transform: `scale(${sp(14)})`}}>Col's Notes</div>
				<div style={{fontFamily: F.sans, fontWeight: 600, fontSize: 58, color: C.orange, opacity: fadeIn(frame, 26)}}>A little inspiration to start your day</div>
				<div
					style={{
						marginTop: 34,
						background: C.orange,
						color: C.ink,
						fontFamily: F.sans,
						fontWeight: 800,
						fontSize: 38,
						padding: '12px 34px',
						borderRadius: 40,
						transform: `scale(${sp(40)})`,
					}}
				>
					A free note, every weekday morning.
				</div>
			</AbsoluteFill>
			<AbsoluteFill style={{background: '#000', opacity: fadeOut}} />
		</AbsoluteFill>
	);
};
