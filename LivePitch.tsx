// 365-style live match tracker: a horizontal pitch with both teams as
// numbered dots and the ball moving touch to touch. The ball path for each
// minute comes from the engine (match.lastPlay), so goals end in the net,
// saves end at the keeper and corners at the flag.
import { useEffect, useRef, useState } from "react";
import { playerByName, type Club } from "./data";
import {
  slotPitchPos, swappedEnds,
  type BallTouch,
  type MatchState,
  type PlaySequence,
  type Side,
} from "./engine";

interface Pt { x: number; y: number }
interface Dot {
  key: string;
  side: Side;
  name: string;
  num: number | null;
  isGk: boolean;
  x: number;
  y: number;
}
interface Frame {
  ball: Pt;
  holder: { side: Side; player: string } | null;
  progress: number;
  dots: Dot[];
  trail: Pt[];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function shortName(name: string): string {
  const parts = name.split(" ");
  return parts.length > 1 ? (parts[parts.length - 1] as string) : name;
}

function rgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
function colorDistance(a: string, b: string): number {
  const [r1, g1, b1] = rgb(a);
  const [r2, g2, b2] = rgb(b);
  return Math.hypot(r1 - r2, g1 - g2, b1 - b2);
}
function isLight(hex: string): boolean {
  const [r, g, b] = rgb(hex);
  return (r * 299 + g * 587 + b * 114) / 1000 > 165;
}

/** Dot colors for both teams, avoiding a clash when both clubs wear red. */
function teamColors(home: Club, away: Club): Record<Side, string> {
  const homeColor = home.color1;
  let awayColor = away.color1;
  if (colorDistance(homeColor, awayColor) < 95) {
    awayColor = colorDistance(homeColor, away.color2) >= 95 ? away.color2 : "#f5c542";
    if (colorDistance(homeColor, awayColor) < 95) awayColor = "#38bdf8";
  }
  return { home: homeColor, away: awayColor };
}

function baseDots(match: MatchState): Dot[] {
  const secondHalf = swappedEnds(match);
  const dots: Dot[] = [];
  for (const side of ["home", "away"] as Side[]) {
    const team = side === "home" ? match.home : match.away;
    for (const slot of team.formation.slots) {
      const name = team.lineup[slot.key];
      if (!name) continue;
      const p = playerByName(team.club, name);
      const pos = slotPitchPos(side, slot, secondHalf);
      dots.push({
        key: `${side}-${slot.key}`, side, name,
        num: p?.num ?? null, isGk: slot.group === "GK", x: pos.x, y: pos.y,
      });
    }
  }
  return dots;
}

/** Ball position along a touch sequence at progress 0..1. */
function ballAt(
  from: Pt,
  touches: BallTouch[],
  progress: number,
): { ball: Pt; segment: number; segT: number } {
  const points: Pt[] = [from, ...touches.map((t) => ({ x: t.x, y: t.y }))];
  if (touches.length === 0) return { ball: from, segment: 0, segT: 1 };
  const weights = touches.map((t, i) => {
    const a = points[i] as Pt;
    const dist = Math.hypot(t.x - a.x, (t.y - a.y) * 0.65);
    // shots fly, passes roll with a short hold at the receiver's feet
    return t.kind === "pass" || t.kind === "center" ? dist + 5 : dist * 0.55 + 2.5;
  });
  const total = weights.reduce((a, b) => a + b, 0);
  let remaining = progress * total;
  for (let i = 0; i < touches.length; i += 1) {
    const w = weights[i] as number;
    const touch = touches[i] as BallTouch;
    if (remaining <= w || i === touches.length - 1) {
      const rawT = w > 0 ? clamp(remaining / w, 0, 1) : 1;
      // hold the ball at the player's feet, then play it
      const hold = touch.kind === "pass" ? (i === 0 ? 0.05 : 0.22) : 0.38;
      const t = clamp((rawT - hold) / (1 - hold), 0, 1);
      const eased = touch.kind === "pass" ? 1 - Math.pow(1 - t, 2) : t * t * (3 - 2 * t);
      const a = points[i] as Pt;
      return {
        ball: { x: lerp(a.x, touch.x, eased), y: lerp(a.y, touch.y, eased) },
        segment: i,
        segT: rawT,
      };
    }
    remaining -= w;
  }
  const last = touches[touches.length - 1] as BallTouch;
  return { ball: { x: last.x, y: last.y }, segment: touches.length - 1, segT: 1 };
}

export function LivePitch(props: {
  match: MatchState;
  playing: boolean;
  durationMs: number;
}) {
  const { match } = props;
  const propsRef = useRef(props);
  propsRef.current = props;

  const [frame, setFrame] = useState<Frame>(() => ({
    ball: { x: 50, y: 50 }, holder: null, progress: 0,
    dots: baseDots(match), trail: [],
  }));

  const seqRef = useRef<PlaySequence | null>(null);
  const fromBallRef = useRef<Pt>({ x: 50, y: 50 });
  const prevHolderRef = useRef<{ side: Side; player: string } | null>(null);
  const ballRef = useRef<Pt>({ x: 50, y: 50 });
  const seqStartRef = useRef(0);
  const frozenRef = useRef(0);
  const wasPlayingRef = useRef(false);
  const prevDurationRef = useRef(props.durationMs);
  const posRef = useRef(new Map<string, Pt>());
  const trailRef = useRef<Pt[]>([]);
  const lastNowRef = useRef(0);

  useEffect(() => {
    let raf = 0;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const tick = (now: number) => {
      raf = window.requestAnimationFrame(tick);
      const { match: m, playing, durationMs } = propsRef.current;
      const dt = lastNowRef.current ? Math.min(now - lastNowRef.current, 100) : 16;
      lastNowRef.current = now;
      const seq = m.lastPlay;

      if (seq !== seqRef.current) {
        const old = seqRef.current;
        const oldLast = old?.touches[old.touches.length - 1];
        prevHolderRef.current = oldLast
          ? { side: oldLast.side, player: oldLast.player }
          : null;
        seqRef.current = seq;
        fromBallRef.current = { ...ballRef.current };
        seqStartRef.current = now;
        frozenRef.current = 0;
        trailRef.current = [];
      }

      // keep progress steady when the speed changes mid-minute
      if (durationMs !== prevDurationRef.current) {
        const ratio = durationMs / prevDurationRef.current;
        if (playing) {
          const elapsed = now - seqStartRef.current;
          seqStartRef.current = now - elapsed * ratio;
        } else {
          frozenRef.current *= ratio;
        }
        prevDurationRef.current = durationMs;
      }

      let elapsed: number;
      if (playing) {
        if (!wasPlayingRef.current) seqStartRef.current = now - frozenRef.current;
        elapsed = now - seqStartRef.current;
        frozenRef.current = elapsed;
      } else {
        elapsed = frozenRef.current;
      }
      wasPlayingRef.current = playing;

      const finished = ["half","etHalf","etBreak","shootout","full"].includes(m.phase);
      const progress = reduced || finished ? 1 : clamp(elapsed / durationMs, 0, 1);
      const touches = seq?.touches ?? [];
      const { ball, segment, segT } = ballAt(fromBallRef.current, touches, progress);
      ballRef.current = ball;

      // who has the ball right now
      let holder: Frame["holder"] = null;
      if (touches.length > 0) {
        if (progress >= 1) {
          const last = touches[touches.length - 1] as BallTouch;
          holder = { side: last.side, player: last.player };
        } else if (segment === 0) {
          const first = touches[0] as BallTouch;
          // on a turnover the first touch is the interception, not the old holder
          holder = prevHolderRef.current && prevHolderRef.current.side === first.side
            ? prevHolderRef.current
            : { side: first.side, player: first.player };
        } else {
          const t = touches[segment - 1] as BallTouch;
          holder = { side: t.side, player: t.player };
        }
      }

      // trail of recent ball positions
      const trail = trailRef.current;
      const lastTrail = trail[trail.length - 1];
      if (!lastTrail || Math.hypot(ball.x - lastTrail.x, ball.y - lastTrail.y) > 1.1) {
        trail.push({ ...ball });
        if (trail.length > 13) trail.shift();
      }

      // player dots: formation shape shifted toward the ball
      const secondHalf = swappedEnds(m);
      const base = baseDots(m);
      const receiver = touches[segment];
      const targets = base.map((dot) => {
        const basePos = slotPitchPos(
          dot.side,
          (dot.side === "home" ? m.home : m.away).formation.slots.find(
            (s) => `${dot.side}-${s.key}` === dot.key,
          ) ?? { x: dot.y, y: dot.x },
          secondHalf,
        );
        const hasBall = seq?.side === dot.side;
        const shiftX = (ball.x - 50) * (dot.isGk ? 0.05 : hasBall ? 0.24 : 0.17);
        const shiftY = (ball.y - 50) * (dot.isGk ? 0.34 : 0.09);
        let tx = clamp(basePos.x + shiftX, 2.5, 97.5);
        let ty = clamp(basePos.y + shiftY, 4, 96);
        // the holder stands at the ball; the receiver moves to meet it
        if (holder && dot.side === holder.side && dot.name === holder.player && segment > 0) {
          const ht = touches[segment - 1] as BallTouch;
          tx = ht.x; ty = ht.y;
        } else if (
          receiver && dot.side === receiver.side && dot.name === receiver.player
          && receiver.kind === "pass"
        ) {
          tx = lerp(tx, receiver.x, clamp(segT * 1.4, 0, 1));
          ty = lerp(ty, receiver.y, clamp(segT * 1.4, 0, 1));
        }
        if (!reduced && !dot.isGk) {
          const phase = dot.key.split("").reduce((a, c) => a + c.charCodeAt(0), 0);
          tx += Math.sin(now / 650 + phase) * 0.55;
          ty += Math.cos(now / 780 + phase * 1.7) * 0.45;
        }
        return { dot, tx, ty };
      });
      // nearest defender closes the ball down
      if (holder) {
        let nearest: (typeof targets)[number] | null = null;
        let nearestDist = Infinity;
        for (const t of targets) {
          if (t.dot.side === holder.side || t.dot.isGk) continue;
          const d = Math.hypot(t.tx - ball.x, t.ty - ball.y);
          if (d < nearestDist) { nearestDist = d; nearest = t; }
        }
        if (nearest && nearestDist < 26) {
          nearest.tx = lerp(nearest.tx, ball.x, 0.38);
          nearest.ty = lerp(nearest.ty, ball.y, 0.38);
        }
      }

      const smooth = reduced ? 1 : 1 - Math.exp(-dt / 170);
      const dots = targets.map(({ dot, tx, ty }) => {
        const prevPos = posRef.current.get(dot.key) ?? { x: tx, y: ty };
        const x = lerp(prevPos.x, tx, smooth);
        const y = lerp(prevPos.y, ty, smooth);
        posRef.current.set(dot.key, { x, y });
        return { ...dot, x, y };
      });

      setFrame({ ball, holder, progress, dots, trail: [...trail] });
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, []);

  const secondHalf = swappedEnds(match);
  const leftTeam = secondHalf ? match.away : match.home;
  const rightTeam = secondHalf ? match.home : match.away;
  const colors = teamColors(match.home.club, match.away.club);
  const seq = match.lastPlay;
  const showOutcome =
    seq && frame.progress > 0.8
    && ["goal", "save", "post", "miss", "corner", "foul"].includes(seq.outcome);
  const possession = Math.round(match.possessionHome);
  const statusLabel =
    match.phase === "full" ? "انتهت المباراة"
    : match.phase === "half" ? "نهاية الشوط الأول"
    : match.phase === "etHalf" ? "تعادل! وقت إضافي"
    : match.phase === "etBreak" ? "نهاية الشوط الإضافي الأول"
    : match.phase === "extraFirst" ? "الشوط الإضافي الأول"
    : match.phase === "extraSecond" ? "الشوط الإضافي الثاني"
    : match.phase === "shootout" ? "ركلات الترجيح"
    : (seq?.label ?? "المباراة جارية");

  const sy = (y: number) => y * 0.64; // pitch y% → svg units (100×64)

  return (
    <section
      className="mt-3 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-3"
      aria-label="محاكي تحركات الكرة مباشرة"
    >
      <div className="flex items-center justify-between gap-2 px-1" dir="ltr">
        <span className="flex min-w-0 items-center gap-1.5 text-sm font-bold">
          <span aria-hidden className="h-3 w-3 shrink-0 rounded-full border border-white/60"
            style={{ background: colors[secondHalf ? "away" : "home"] }} />
          <span className="truncate">{leftTeam.club.nameAr}</span>
          <span className="text-xs font-normal text-[var(--dim)]">{leftTeam.formation.name}</span>
        </span>
        <span className="shrink-0 text-center text-sm font-bold text-[var(--accent)]" dir="rtl">
          {statusLabel}
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-sm font-bold">
          <span className="text-xs font-normal text-[var(--dim)]">{rightTeam.formation.name}</span>
          <span className="truncate">{rightTeam.club.nameAr}</span>
          <span aria-hidden className="h-3 w-3 shrink-0 rounded-full border border-white/60"
            style={{ background: colors[secondHalf ? "home" : "away"] }} />
        </span>
      </div>

      <div className="relative mt-2" dir="ltr">
        <svg
          viewBox="-2.5 -1 105 66"
          className="block w-full rounded-2xl"
          role="img"
          aria-label={`ملعب مباشر: ${statusLabel}${frame.holder?.player ? `، الكرة مع ${frame.holder.player}` : ""}`}
        >
          {/* grass stripes */}
          {Array.from({ length: 10 }, (_, i) => (
            <rect key={i} x={i * 10} y={0} width={10} height={64}
              fill={i % 2 === 0 ? "#0e3d22" : "#0b331d"} />
          ))}
          {/* markings */}
          <g fill="none" stroke="rgba(255,255,255,0.32)" strokeWidth={0.35}>
            <rect x={0} y={0} width={100} height={64} />
            <line x1={50} y1={0} x2={50} y2={64} />
            <circle cx={50} cy={32} r={8.65} />
            <rect x={0} y={13} width={15.7} height={38} />
            <rect x={84.3} y={13} width={15.7} height={38} />
            <rect x={0} y={23.4} width={5.2} height={17.2} />
            <rect x={94.8} y={23.4} width={5.2} height={17.2} />
          </g>
          <circle cx={50} cy={32} r={0.55} fill="rgba(255,255,255,0.5)" />
          <circle cx={10.5} cy={32} r={0.5} fill="rgba(255,255,255,0.5)" />
          <circle cx={89.5} cy={32} r={0.5} fill="rgba(255,255,255,0.5)" />
          {/* goals */}
          <g stroke="rgba(255,255,255,0.65)" strokeWidth={0.3} fill="rgba(255,255,255,0.08)">
            <rect x={-2.2} y={28.5} width={2.2} height={7} />
            <rect x={100} y={28.5} width={2.2} height={7} />
          </g>
          {/* ball trail */}
          {frame.trail.slice(1).map((p, i) => {
            const a = frame.trail[i] as Pt;
            return (
              <line key={i} x1={a.x} y1={sy(a.y)} x2={p.x} y2={sy(p.y)}
                stroke="#ffffff" strokeWidth={0.45} strokeLinecap="round"
                opacity={0.06 + (i / Math.max(frame.trail.length, 1)) * 0.3} />
            );
          })}
          {/* players */}
          {frame.dots.map((dot) => {
            const isHolder =
              frame.holder?.side === dot.side && frame.holder?.player === dot.name;
            const fill = colors[dot.side];
            return (
              <g key={dot.key}>
                {isHolder && (
                  <circle cx={dot.x} cy={sy(dot.y)} r={3.1} fill="none"
                    stroke="var(--gold)" strokeWidth={0.55} opacity={0.95} />
                )}
                <circle cx={dot.x} cy={sy(dot.y)} r={1.95} fill={fill}
                  stroke="rgba(255,255,255,0.85)" strokeWidth={0.32} />
                <text x={dot.x} y={sy(dot.y) + 0.78} textAnchor="middle"
                  fontSize={2.15} fontWeight={800}
                  fill={isLight(fill) ? "#111" : "#fff"}>
                  {dot.num ?? ""}
                </text>
                {isHolder && (
                  <g>
                    <rect
                      x={clamp(dot.x - (shortName(dot.name).length * 0.62 + 1.6), 0, 84)}
                      y={sy(dot.y) - 6.4}
                      width={shortName(dot.name).length * 1.24 + 3.2}
                      height={3.6} rx={1.1} fill="rgba(0,0,0,0.72)"
                    />
                    <text
                      x={clamp(dot.x, 8, 92)} y={sy(dot.y) - 3.75}
                      textAnchor="middle" fontSize={2.35} fontWeight={700} fill="#fff">
                      {shortName(dot.name)}
                    </text>
                  </g>
                )}
              </g>
            );
          })}
          {/* ball */}
          <ellipse cx={frame.ball.x} cy={sy(frame.ball.y) + 0.95} rx={1.05} ry={0.34}
            fill="rgba(0,0,0,0.4)" />
          <circle cx={frame.ball.x} cy={sy(frame.ball.y)} r={1.08}
            fill="#ffffff" stroke="#111827" strokeWidth={0.28} />
          <circle cx={frame.ball.x} cy={sy(frame.ball.y)} r={0.36} fill="#111827" />
        </svg>

        {showOutcome && seq && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span
              className={`font-display goal-flash rounded-2xl px-4 py-1.5 text-2xl font-extrabold ${
                seq.outcome === "goal"
                  ? seq.side === match.userSide
                    ? "bg-[var(--accent)] text-[var(--on-accent)]"
                    : "bg-[var(--danger)] text-white"
                  : "bg-black/70 text-white"
              }`}
              dir="rtl"
            >
              {seq.label}
            </span>
          </div>
        )}
      </div>

      <div className="mt-2 flex items-center justify-between gap-2 px-1 text-xs text-[var(--dim)]">
        <span className="min-w-0 flex-1 truncate">
          {frame.holder?.player && !["full","half","etHalf","etBreak","shootout"].includes(match.phase) ? (
            <>الكرة مع <bdi dir="ltr" className="font-bold text-[var(--text)]">{frame.holder.player}</bdi></>
          ) : (
            "محاكي تحركات الكرة"
          )}
        </span>
        <span className="shrink-0" dir="ltr">
          {match.home.club.short} {possession}% · {100 - possession}% {match.away.club.short}
        </span>
      </div>
      <div className="mt-1 flex h-1.5 overflow-hidden rounded-full bg-[var(--bg)]" dir="ltr" aria-hidden>
        <div className="transition-all duration-500"
          style={{ width: `${secondHalf ? 100 - possession : possession}%`, background: colors[secondHalf ? "away" : "home"] }} />
        <div className="transition-all duration-500"
          style={{ width: `${secondHalf ? possession : 100 - possession}%`, background: colors[secondHalf ? "home" : "away"] }} />
      </div>
    </section>
  );
}
