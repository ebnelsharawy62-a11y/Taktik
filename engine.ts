// Minute-by-minute match simulation engine for تكتيك.
// Pure logic, no React: create a match, step it one minute at a time,
// apply substitutions / tactic changes between minutes.
import {
  bestAssignment,
  bestSetPieceTaker,
  effectiveRating,
  formationById,
  playerByName,
  positionSuitability,
  resolveSetPieceRoles,
  setPieceScore,
  type Club,
  type Competition,
  type Formation,
  type Player,
  type SetPieceKind,
  type SetPieceRoles,
  type Slot,
  type SlotPosition,
  type Tactics,
} from "./data";

export type Side = "home" | "away";
export type Phase =
  | "first" | "half" | "second"
  | "etHalf" | "extraFirst" | "etBreak" | "extraSecond"
  | "shootout" | "full";

/** Phases where play is paused waiting for the manager to continue. */
export const PAUSED_PHASES: Phase[] = ["half", "etHalf", "etBreak"];

export function isKnockout(state: MatchState): boolean {
  return state.competition.id === "cup" || state.competition.id === "continental";
}

/** Substitution limit: five, plus a sixth in extra time (real rules). */
export function subsLimit(state: MatchState): number {
  return state.phase === "extraFirst" || state.phase === "extraSecond"
    || state.phase === "etBreak" || state.phase === "etHalf" ? 6 : 5;
}

export interface MatchEvent {
  minute: number;
  displayMinute: string;
  side: Side | "none";
  type:
    | "goal" | "chance" | "save" | "post" | "miss" | "penalty" | "card"
    | "red" | "sub" | "injury" | "corner" | "freekick" | "info" | "whistle" | "filler";
  text: string;
  player?: string;
  playerKey?: string;
  /** Set when the event is a fixed-taker set piece. */
  setPiece?: SetPieceKind;
}

export interface TeamStats {
  shots: number;
  onTarget: number;
  xg: number;
  corners: number;
  fouls: number;
  yellow: number;
  red: number;
}

export interface TeamState {
  club: Club;
  formation: Formation;
  tactics: Tactics;
  /** Captain + fixed set-piece takers chosen in tactics. */
  roles: SetPieceRoles;
  lineup: Record<string, string>; // slotKey -> player name ("" = empty/man down)
  bench: string[];
  subsUsed: number;
  goals: number;
  scorers: { name: string; playerKey?: string; minute: number; penalty: boolean }[];
  stats: TeamStats;
  sentOff: string[];
  booked: string[];
  /** Cards shown to this team in the current period (drives discipline
   *  damping so one half cannot turn into a card avalanche). */
  periodCards?: number;
  /** Minutes since this team's last card; teams visibly calm down
   *  immediately after the referee reaches for a pocket. */
  minutesSinceCard?: number;
  ratings: Record<string, number>;
  /** Minutes each player has spent on the pitch (drives fitness drain). */
  minutes: Record<string, number>;
  saves: number;
  /** Chance multiplier from stadium/facilities (1 = neutral). */
  boost: number;
  /** Injury probability multiplier from medical facilities (1 = neutral). */
  injuryFactor: number;
}

export interface MatchState {
  minute: number;
  phase: Phase;
  home: TeamState;
  away: TeamState;
  userSide: Side;
  /** Sides run by the AI coach (mentality shifts + substitutions).
   *  A played match: only the opponent. A simulated match: both, or
   *  the away side wins the coaching battle by default (balance test
   *  found away teams out-winning equal home teams in AI-vs-AI). */
  aiSides: Side[];
  competition: Competition;
  possessionHome: number; // smoothed %
  addedFirst: number;
  addedSecond: number;
  events: MatchEvent[];
  shootout: { home: number; away: number; winner: Side } | null;
  /** Live penalty shootout, stepped kick by kick. */
  shootoutState: {
    home: number; away: number;
    kicks: { side: Side; player: string; scored: boolean }[];
    turn: Side;
    homeTakers: string[]; awayTakers: string[];
    finished: boolean; winner: Side | null;
  } | null;
  addedExtraFirst: number;
  addedExtraSecond: number;
  /**
   * Second leg of a two-legged tie: the first-leg score from THIS match's
   * home/away clubs' perspective. Extra time only happens when the
   * AGGREGATE is level, like the real home-and-away system.
   * Null for single-leg ties.
   */
  aggregateFirstLeg: { home: number; away: number } | null;
  momentum: number; // -100 away .. +100 home, recent pressure
  /** Ball-movement sequence for the latest minute (365-style live tracker). */
  lastPlay: PlaySequence | null;
  ballSide: Side; // team currently in possession
}

// ------------------------------------------------------- ball movement (365)
// Pitch coordinates for the live tracker: x 0..100 left→right as drawn,
// y 0..100 top→bottom. Home attacks right in the first half; teams swap
// ends for the second half, like a real match.
export type TouchKind =
  | "pass" | "shot" | "goal" | "save" | "post" | "miss"
  | "corner" | "penalty" | "foul" | "center";

export interface BallTouch {
  side: Side;
  player: string;
  x: number;
  y: number;
  kind: TouchKind;
}

export interface PlaySequence {
  minute: number;
  side: Side | "none";
  outcome: TouchKind | "play";
  label: string;
  touches: BallTouch[];
}

/** Base pitch position of a formation slot for the live tracker. */
export function slotPitchPos(
  side: Side,
  slot: { x: number; y: number },
  secondHalf: boolean,
): { x: number; y: number } {
  // slot.y: 0 own goal → 100 opponent goal; slot.x: across the pitch.
  const homeAttacksRight = !secondHalf;
  const attacksRight = side === "home" ? homeAttacksRight : !homeAttacksRight;
  return attacksRight
    ? { x: slot.y, y: slot.x }
    : { x: 100 - slot.y, y: 100 - slot.x };
}

/** Teams swap ends every period, extra time included. */
export function swappedEnds(state: MatchState): boolean {
  return state.phase === "second" || state.phase === "extraSecond"
    || (state.phase === "full" && state.minute > 105)
    || (state.phase === "shootout" && state.minute > 105);
}

function attacksRight(state: MatchState, side: Side): boolean {
  const swapped = swappedEnds(state);
  return side === "home" ? !swapped : swapped;
}

const rnd = Math.random;
const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rnd() * arr.length)] as T;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function makeTeam(
  club: Club,
  formation: Formation,
  tactics: Tactics,
  lineup: Record<string, string>,
  bench: string[],
  boost = 1,
  injuryFactor = 1,
  roles?: Partial<SetPieceRoles> | null,
): TeamState {
  const ratings: Record<string, number> = {};
  for (const name of Object.values(lineup)) if (name) ratings[name] = 6.5;
  return {
    club, formation, tactics: { ...tactics },
    roles: resolveSetPieceRoles(club, lineup, roles),
    lineup: { ...lineup },
    bench: [...bench], subsUsed: 0, goals: 0, scorers: [],
    stats: { shots: 0, onTarget: 0, xg: 0, corners: 0, fouls: 0, yellow: 0, red: 0 },
    sentOff: [], booked: [], periodCards: 0, minutesSinceCard: 999,
    ratings, minutes: {}, saves: 0, boost, injuryFactor,
  };
}

export function createMatch(opts: {
  homeClub: Club; homeFormation: Formation; homeTactics: Tactics;
  homeLineup: Record<string, string>; homeBench: string[];
  awayClub: Club; awayFormation: Formation; awayTactics: Tactics;
  awayLineup: Record<string, string>; awayBench: string[];
  userSide: Side; competition: Competition;
  aiSides?: Side[];
  homeBoost?: number; awayBoost?: number;
  homeInjuryFactor?: number; awayInjuryFactor?: number;
  homeRoles?: Partial<SetPieceRoles> | null;
  awayRoles?: Partial<SetPieceRoles> | null;
  /** First-leg score, current home/away perspective (two-legged ties). */
  aggregateFirstLeg?: { home: number; away: number } | null;
}): MatchState {
  const state: MatchState = {
    minute: 0, phase: "first",
    home: makeTeam(opts.homeClub, opts.homeFormation, opts.homeTactics, opts.homeLineup, opts.homeBench, opts.homeBoost ?? 1, opts.homeInjuryFactor ?? 1, opts.homeRoles),
    away: makeTeam(opts.awayClub, opts.awayFormation, opts.awayTactics, opts.awayLineup, opts.awayBench, opts.awayBoost ?? 1, opts.awayInjuryFactor ?? 1, opts.awayRoles),
    userSide: opts.userSide,
    aiSides: opts.aiSides ?? [opts.userSide === "home" ? "away" : "home"],
    competition: opts.competition,
    possessionHome: 50, addedFirst: 1 + Math.floor(rnd() * 3),
    addedSecond: 2 + Math.floor(rnd() * 5),
    events: [], shootout: null, shootoutState: null,
    addedExtraFirst: 1 + Math.floor(rnd() * 2),
    addedExtraSecond: 1 + Math.floor(rnd() * 3),
    aggregateFirstLeg: opts.aggregateFirstLeg ?? null,
    momentum: 0,
    lastPlay: null, ballSide: "home",
  };
  state.lastPlay = kickoffSequence(state, "home");
  push(state, {
    minute: 0, displayMinute: "0'", side: "none", type: "whistle",
    text: `انطلقت المباراة! ${state.home.club.nameAr} يستضيف ${state.away.club.nameAr} في ${opts.competition.nameAr}.`,
  });
  return state;
}

function push(state: MatchState, ev: MatchEvent): MatchEvent {
  state.events.push(ev);
  return ev;
}

function displayMinute(state: MatchState): string {
  const m = state.minute;
  if (state.phase === "first" && m > 45) return `45+${m - 45}'`;
  if (state.phase === "second" && m > 90) return `90+${m - 90}'`;
  if (state.phase === "extraFirst" && m > 105) return `105+${m - 105}'`;
  if (state.phase === "extraSecond" && m > 120) return `120+${m - 120}'`;
  return `${m}'`;
}

// ------------------------------------------------------------- team strength
interface Lines {
  gk: number; df: number; mf: number; fw: number; men: number;
  cross: number; // avg crossing of MF+FW (wide chances)
  mfPass: number; // avg passing of MF (build-up)
}

/**
 * Physical condition factor: at 100% fitness a player performs at his
 * full level; at 70% he is ~4.5% below it (roughly 3-4 rating points),
 * at 50% about 7.5% below. Tired legs are a real handicap, not a label.
 */
export function fitnessFactor(p: Player): number {
  const fit = Math.max(30, Math.min(100, p.fitness ?? 100));
  return 0.85 + 0.15 * (fit / 100);
}

/** Attribute-weighted strength of a player in a given line. */
function lineScore(p: Player, group: string): number {
  const a = p.attrs;
  switch (group) {
    case "GK": return a.diving * 0.35 + a.reflexes * 0.35 + a.positioning * 0.2 + a.physical * 0.1;
    case "DF": return a.defending * 0.4 + a.physical * 0.2 + a.positioning * 0.2 + a.pace * 0.1 + a.passing * 0.1;
    case "MF": return a.passing * 0.3 + a.dri * 0.2 + a.positioning * 0.2 + a.defending * 0.15 + a.pace * 0.15;
    default: return a.finishing * 0.25 + a.shooting * 0.2 + a.pace * 0.2 + a.dri * 0.15 + a.positioning * 0.1 + a.crossing * 0.1;
  }
}

function lines(team: TeamState): Lines {
  const sums: Record<string, { total: number; n: number }> = {
    GK: { total: 0, n: 0 }, DF: { total: 0, n: 0 }, MF: { total: 0, n: 0 }, FW: { total: 0, n: 0 },
  };
  let men = 0;
  let crossTotal = 0;
  let crossN = 0;
  let passTotal = 0;
  let passN = 0;
  for (const slot of team.formation.slots) {
    const name = team.lineup[slot.key];
    if (!name) continue;
    const p = playerByName(team.club, name);
    if (!p) continue;
    men += 1;
    // Exact-position fit: playing a man in his position keeps his full
    // strength, a near position costs a little, far from home costs a lot.
    const suit = positionSuitability(p, slot.code);
    const fit = fitnessFactor(p);
    const r = (lineScore(p, slot.group) - (100 - suit) * 0.22) * fit;
    const bucket = sums[slot.group] as { total: number; n: number };
    bucket.total += r;
    bucket.n += 1;
    if (["RW", "LW", "RM", "LM", "RWB", "LWB", "RB", "LB"].includes(slot.code)) {
      crossTotal += p.attrs.crossing * fit;
      crossN += 1;
    }
    if (["CDM", "RCDM", "LCDM", "CM", "RCM", "LCM", "CAM"].includes(slot.code)) {
      passTotal += p.attrs.passing * fit;
      passN += 1;
    }
  }
  const avg = (g: string, fallback: number) => {
    const b = sums[g] as { total: number; n: number };
    return b.n > 0 ? b.total / b.n : fallback;
  };
  return {
    gk: avg("GK", 60), df: avg("DF", 62), mf: avg("MF", 62), fw: avg("FW", 62), men,
    cross: crossN > 0 ? crossTotal / crossN : 62,
    mfPass: passN > 0 ? passTotal / passN : 62,
  };
}

function goalkeeper(team: TeamState): Player | null {
  const gkSlot = team.formation.slots.find((s) => s.code === "GK");
  const inGoal = gkSlot ? playerByName(team.club, team.lineup[gkSlot.key] ?? "") : null;
  return inGoal ?? onPitch(team).find((p) => p.pos === "GK") ?? null;
}

/** Players on the pitch with the exact slot each one is playing. */
export function onPitchEntries(team: TeamState): { player: Player; slot: Slot }[] {
  const out: { player: Player; slot: Slot }[] = [];
  for (const slot of team.formation.slots) {
    const name = team.lineup[slot.key];
    if (!name) continue;
    const player = playerByName(team.club, name);
    if (player) out.push({ player, slot });
  }
  return out;
}

/**
 * Who actually performs a set-piece job right now: the manager's fixed
 * choice while he is on the pitch, otherwise the best man out there
 * (the vice-captain / stand-in taker) until the fixed man comes on.
 */
export function rolePlayer(team: TeamState, kind: SetPieceKind): Player | null {
  const pitch = onPitch(team);
  const fixed = pitch.find((p) => p.name === team.roles[kind]);
  if (fixed) return fixed;
  return bestSetPieceTaker(pitch, kind);
}

/** The captain currently wearing the armband. */
export function captainOf(team: TeamState): Player | null {
  return rolePlayer(team, "captain");
}

export function teamOverall(team: TeamState): number {
  const l = lines(team);
  return Math.round((l.gk + l.df * 1.2 + l.mf * 1.2 + l.fw) / 4.4);
}

function onPitch(team: TeamState): Player[] {
  const out: Player[] = [];
  for (const name of Object.values(team.lineup)) {
    if (!name) continue;
    const p = playerByName(team.club, name);
    if (p) out.push(p);
  }
  return out;
}

/**
 * Pick a player on the pitch weighted by the exact slot he is playing
 * (ST/RW/LW/CDM/...), falling back to his position group when the weight
 * map is keyed by group. Out-of-position men are picked less: their
 * effective rating in the slot is lower.
 */
function weightedPlayer(
  team: TeamState,
  weights: Record<string, number>,
  attrScore?: (p: Player) => number,
  opts?: {
    qualityExponent?: number; repeatGoalPenalty?: number;
    weightFactor?: (p: Player) => number;
  },
): Player | null {
  const entries = onPitchEntries(team)
    .map(({ player, slot }) => ({
      p: player,
      base: weights[slot.code] ?? weights[slot.group] ?? 0,
      eff: effectiveRating(player, slot.code) * fitnessFactor(player),
    }))
    .filter((e) => e.base > 0);
  if (entries.length === 0) return null;
  let total = 0;
  const scored = entries.map(({ p, base, eff }) => {
    const quality = attrScore ? attrScore(p) * fitnessFactor(p) : eff;
    let w = base * Math.max(0.2, Math.pow(
      Math.max(0.05, (quality - 50) / 30), opts?.qualityExponent ?? 0.7));
    if (opts?.weightFactor) w *= Math.max(0.02, opts.weightFactor(p));
    if (opts?.repeatGoalPenalty) {
      // Defences key on a man who has already scored: repeat chances in
      // the same match spread to team-mates instead of feeding one
      // striker a hat-trick every other week (50+ goal seasons).
      const scored = team.scorers.filter((g) =>
        (g.playerKey && p.playerKey && g.playerKey === p.playerKey)
        || g.name === p.name).length;
      w *= Math.pow(opts.repeatGoalPenalty, scored);
    }
    total += w;
    return { p, w };
  });
  let roll = rnd() * total;
  for (const { p, w } of scored) {
    roll -= w;
    if (roll <= 0) return p;
  }
  return (scored[scored.length - 1] as { p: Player }).p;
}

function bumpRating(team: TeamState, name: string, delta: number) {
  team.ratings[name] = clamp((team.ratings[name] ?? 6.5) + delta, 3, 10);
}

// ------------------------------------------------------------------ chances
function chanceProbability(state: MatchState, side: Side): number {
  const me = side === "home" ? state.home : state.away;
  const opp = side === "home" ? state.away : state.home;
  const my = lines(me);
  const op = lines(opp);
  const attack = my.fw * 0.65 + my.mf * 0.35;
  const defense = op.df * 0.7 + op.gk * 0.3;
  // 25-season test: leagues averaged 3.0-3.3 goals/match in season 1
  // and up to 4.0 once talent concentrated, with champions on 100+
  // points. A slightly lower base rate and a softer mismatch curve
  // keep dominant teams dominant without weekly blowouts.
  let p = 0.076 * state.competition.intensity;
  // Softer mismatch curve: dominant champions were taking 93-105 points
  // with frequent 6+ goal blowouts and 50+ goal top scorers in
  // mismatched leagues. A flatter curve plus a slightly higher base
  // keeps total goals realistic while trimming the extremes.
  p *= Math.exp((attack - defense) / 44);
  p *= 1 + 0.10 * me.tactics.mentality; // own mentality
  p *= 1 + 0.06 * opp.tactics.mentality; // space behind an attacking opponent
  p *= [0.88, 1, 1.15][me.tactics.tempo] as number;
  p *= [0.95, 1, 1.06][me.tactics.pressing] as number;
  // passing style vs opponent pressing / line
  if (me.tactics.passing === 0 && opp.tactics.pressing === 2) p *= 0.92;
  if (me.tactics.passing === 2 && opp.tactics.line === 2) p *= 1.1;
  if (me.tactics.passing === 2 && opp.tactics.line === 0) p *= 0.94;
  if (me.tactics.passing === 0 && opp.tactics.line === 0) p *= 0.95;
  // width vs back three/five, amplified by crossing quality
  const oppDf = opp.formation.slots.filter((s) => s.group === "DF").length;
  if (me.tactics.width === 2 && oppDf <= 3) p *= 1.06;
  if (me.tactics.width === 0 && oppDf >= 5) p *= 0.94;
  if (me.tactics.width === 2) p *= 1 + clamp(my.cross - 68, -10, 15) * 0.004;
  // short passing build-up depends on midfield passing quality
  if (me.tactics.passing === 0) p *= 1 + clamp(my.mfPass - 72, -10, 15) * 0.003;
  // fatigue: high press + high tempo fades late; extra time is heavier still
  if (state.minute > 68 && me.tactics.pressing === 2 && me.tactics.tempo === 2) p *= 0.86;
  if (state.minute > 90) p *= 0.9;
  // score state
  const diff = me.goals - opp.goals;
  if (state.minute > 60 && diff < 0) p *= 1.12;
  if (state.minute > 75 && diff > 0) p *= 0.9;
  // Game-state damping: a side already 2+ up eases off and the trailing
  // side pushes, which trims blowouts without flattening quality gaps.
  if (diff >= 3) p *= 0.72;
  else if (diff >= 2) p *= 0.82;
  else if (diff <= -2) p *= 1.07;
  // The opponent never rolls over: chasing the game late against the
  // manager they throw everything forward, and protecting a lead
  // against him they defend their box with real discipline.
  if (side !== state.userSide) {
    if (state.minute > 70 && diff < 0) p *= 1.10;
    if (state.minute > 82 && diff === 0) p *= 1.05;
  } else if (state.minute > 75 && diff > 0) {
    p *= 0.94; // sitting on a lead invites pressure; keep playing
  }
  // men down
  p *= Math.pow(0.78, 11 - my.men);
  p *= Math.pow(1.16, 11 - op.men);
  if (side === "home") p *= 1.09; // real home advantage, not a nudge
  p *= me.boost; // stadium / facilities edge
  const captain = captainOf(me);
  if (captain) {
    p *= 1 + clamp(setPieceScore(captain, "captain") - 78, -10, 12) * 0.0015;
  }
  return clamp(p, 0.006, 0.17);
}

const GOAL_LINES = [
  "جووول! {player} يسجل لـ{club} وسط فرحة جنونية!",
  "هدف! {player} يضع الكرة في الشباك، {club} يتقدم في النتيجة!",
  "جووول لـ{club}! {player} لا يرحم أمام المرمى!",
  "الكرة في الشباك! {player} يكتب اسمه على لوحة النتيجة لصالح {club}.",
];
const SAVE_LINES = [
  "تصدٍّ رائع! الحارس يبعد تسديدة {player} الخطيرة.",
  "{player} يسدد بقوة.. والحارس يتألق ويبعدها لركنية!",
  "فرصة محققة لـ{club} لكن الحارس يقف بالمرصاد أمام {player}.",
];
const MISS_LINES = [
  "{player} يهدر فرصة ذهبية! الكرة تمر بجوار القائم.",
  "تسديدة {player} تعلو العارضة بقليل.. {club} كان قريباً جداً.",
  "{player} ينفرد تقريباً لكنه يضع الكرة خارج المرمى!",
];
const POST_LINES = [
  "القائم ينقذ الموقف! تسديدة {player} ترتد من الخشبات!",
  "يا لها من فرصة! كرة {player} تصطدم بالعارضة وتخرج!",
];
const FILLER_HOME = [
  "{club} يدوّر الكرة بهدوء في وسط الملعب باحثاً عن ثغرة.",
  "ضغط من {club} في الثلث الأخير لكن الدفاع متماسك.",
  "اللعب محصور في وسط الملعب، صراع بدني قوي على كل كرة.",
  "{club} يحاول البناء من الخلف بتمريرات قصيرة.",
  "إيقاع المباراة يهدأ قليلاً مع حذر من الطرفين.",
  "جماهير {club} تدفع فريقها بصوت عالٍ من المدرجات.",
];

function fill(template: string, player: string, club: string): string {
  return template.replace("{player}", player).replace("{club}", club);
}

function resolveChance(state: MatchState, side: Side, out: MatchEvent[]) {
  const me = side === "home" ? state.home : state.away;
  const opp = side === "home" ? state.away : state.home;
  // who gets the chance: finishing + positioning (being in the right place)
  const shooter = weightedPlayer(me, {
    // Spread chances like real teams: the front line still leads, but
    // wide men, the No.10 and midfield runners share enough that a
    // league top scorer lands in the high-20s/low-30s, not 50+.
    ST: 20, RW: 20, LW: 20, CAM: 20, RM: 16, LM: 16, RCM: 14, LCM: 14,
    CM: 12, CDM: 7, RWB: 7, LWB: 7, RB: 5, LB: 5, CB: 7, RCB: 6, LCB: 6,
  }, (p) => p.attrs.finishing * 0.6 + p.attrs.positioning * 0.4,
  { qualityExponent: 0.35, repeatGoalPenalty: 0.68 });
  if (!shooter) return;
  const dm = displayMinute(state);
  me.stats.shots += 1;
  const quality = 0.05 + Math.pow(rnd(), 1.6) * 0.42;
  me.stats.xg += quality;
  state.momentum = clamp(state.momentum + (side === "home" ? 14 : -14), -100, 100);

  // penalty? The fixed penalty taker steps up, whoever won it.
  if (rnd() < 0.032) {
    me.stats.xg += 0.45;
    const taker = rolePlayer(me, "penalty") ?? shooter;
    out.push(push(state, {
      minute: state.minute, displayMinute: dm, side, type: "penalty",
      text: `ركلة جزاء لـ${me.club.nameAr}! الحكم يشير إلى نقطة الجزاء، و${taker.name} المنفذ الثابت يتقدم للتنفيذ.`,
      player: taker.name, setPiece: "penalty",
    }));
    const penGk = goalkeeper(opp);
    const penChance = clamp(
      0.76 + (setPieceScore(taker, "penalty") - 76) * 0.003
        - ((penGk?.attrs.reflexes ?? 72) - 76) * 0.002,
      0.6, 0.92,
    );
    if (rnd() < penChance) {
      scoreGoal(state, side, taker, true, out, { assist: null, setPiece: "penalty" });
    } else {
      me.stats.onTarget += 1;
      opp.saves += 1;
      bumpRating(me, taker.name, -0.5);
      if (penGk) bumpRating(opp, penGk.name, 0.6);
      out.push(push(state, {
        minute: state.minute, displayMinute: dm, side: side === "home" ? "away" : "home", type: "save",
        text: `الحارس يتصدى لركلة الجزاء! ${taker.name} يهدر فرصة التقدم من علامة الجزاء.`,
        player: taker.name, setPiece: "penalty",
      }));
    }
    return;
  }

  // finishing/shooting vs the goalkeeper's diving + reflexes, both
  // scaled by physical condition: tired legs finish worse.
  const gk = goalkeeper(opp);
  const gkScore = gk
    ? (gk.attrs.diving * 0.5 + gk.attrs.reflexes * 0.5) * fitnessFactor(gk) : 68;
  const shotScore = (shooter.attrs.finishing * 0.6 + shooter.attrs.shooting * 0.4)
    * fitnessFactor(shooter);
  const conversion = clamp(
    0.090 + quality * 0.38 + (shotScore - 74) * 0.0021 - (gkScore - 74) * 0.0024,
    0.04, 0.55,
  );
  const roll = rnd();
  if (roll < conversion) {
    scoreGoal(state, side, shooter, false, out);
    return;
  }
  const rest = rnd();
  const saveShare = clamp(0.48 + (gkScore - 72) * 0.006, 0.35, 0.65);
  if (rest < saveShare) {
    me.stats.onTarget += 1;
    opp.saves += 1;
    if (gk) bumpRating(opp, gk.name, 0.18);
    out.push(push(state, {
      minute: state.minute, displayMinute: dm, side, type: "save",
      text: fill(pick(SAVE_LINES), shooter.name, me.club.nameAr), player: shooter.name,
    }));
    if (rnd() < 0.45) resolveCorner(state, side, out);
  } else if (rest < 0.58) {
    out.push(push(state, {
      minute: state.minute, displayMinute: dm, side, type: "post",
      text: fill(pick(POST_LINES), shooter.name, me.club.nameAr), player: shooter.name,
    }));
  } else {
    out.push(push(state, {
      minute: state.minute, displayMinute: dm, side, type: "miss",
      text: fill(pick(MISS_LINES), shooter.name, me.club.nameAr), player: shooter.name,
    }));
  }
}

function scoreGoal(
  state: MatchState, side: Side, shooter: Player, penalty: boolean,
  out: MatchEvent[],
  opts?: { detail?: string; assist?: Player | null; setPiece?: SetPieceKind },
) {
  const me = side === "home" ? state.home : state.away;
  const opp = side === "home" ? state.away : state.home;
  me.goals += 1;
  me.stats.onTarget += 1;
  me.scorers.push({ name: shooter.name, playerKey: shooter.playerKey, minute: state.minute, penalty });
  bumpRating(me, shooter.name, 1.1);
  let assistText = "";
  if (opts?.assist && opts.assist.name !== shooter.name) {
    bumpRating(me, opts.assist.name, 0.7);
    assistText = ` صناعة ${opts.assist.name}.`;
  } else if (!penalty && opts?.assist === undefined) {
    const assist = weightedPlayer(me, {
      RW: 34, LW: 34, CAM: 30, RM: 24, LM: 24, ST: 16, RCM: 14, LCM: 14,
      CM: 12, RWB: 14, LWB: 14, RB: 12, LB: 12, CDM: 6,
    }, (p) => p.attrs.passing * 0.6 + p.attrs.crossing * 0.4);
    if (assist && assist.name !== shooter.name && rnd() < 0.72) {
      bumpRating(me, assist.name, 0.7);
      assistText = ` صناعة ${assist.name}.`;
    }
  }
  for (const p of onPitch(opp)) {
    if (p.pos === "DF" || p.pos === "GK") bumpRating(opp, p.name, -0.12);
  }
  out.push(push(state, {
    minute: state.minute, displayMinute: displayMinute(state), side, type: "goal",
    text: `${fill(pick(GOAL_LINES), shooter.name, me.club.nameAr)}${penalty ? " من ركلة جزاء." : ""}${opts?.detail ?? ""}${assistText} النتيجة الآن: ${state.home.club.nameAr} ${state.home.goals} - ${state.away.goals} ${state.away.club.nameAr}.`,
    player: shooter.name, playerKey: shooter.playerKey, setPiece: opts?.setPiece,
  }));
}

/**
 * A corner taken by the fixed corner taker: his delivery quality and the
 * best aerial threat in the box decide whether it becomes a headed goal,
 * a save, or a clearance.
 */
function resolveCorner(state: MatchState, side: Side, out: MatchEvent[]) {
  const me = side === "home" ? state.home : state.away;
  const opp = side === "home" ? state.away : state.home;
  const taker = rolePlayer(me, "corners");
  me.stats.corners += 1;
  out.push(push(state, {
    minute: state.minute, displayMinute: displayMinute(state), side, type: "corner",
    text: taker
      ? `ركنية لـ${me.club.nameAr}.. ${taker.name} منفذ الركنيات يرفعها داخل المنطقة!`
      : `ركنية لـ${me.club.nameAr}.. الكرة تُرفع داخل المنطقة.`,
    player: taker?.name, setPiece: "corners",
  }));
  const targets = onPitchEntries(me)
    .filter(({ player }) => player.name !== taker?.name)
    .map(({ player, slot }) => ({
      player,
      w: ({ ST: 30, CB: 28, RCB: 28, LCB: 28, RW: 15, LW: 15, CDM: 13, CM: 11 } as Record<string, number>)[slot.code] ?? 5,
      aerial: player.attrs.physical * 0.45 + player.attrs.positioning * 0.3
        + player.attrs.finishing * 0.25 + Math.max(0, player.heightCm - 182) * 0.8,
    }));
  if (targets.length === 0) return;
  let total = 0;
  for (const t of targets) { t.w *= Math.max(0.25, (t.aerial - 50) / 30); total += t.w; }
  let roll = rnd() * total;
  let header = targets[targets.length - 1] as (typeof targets)[number];
  for (const t of targets) { roll -= t.w; if (roll <= 0) { header = t; break; } }
  const gk = goalkeeper(opp);
  const gkScore = gk ? gk.attrs.diving * 0.5 + gk.attrs.reflexes * 0.5 : 68;
  const delivery = taker ? setPieceScore(taker, "corners") : 70;
  const goalChance = clamp(
    0.038 + (delivery - 76) * 0.0016 + (header.aerial - 76) * 0.0012
      - (gkScore - 76) * 0.001,
    0.015, 0.11,
  );
  const outcome = rnd();
  if (outcome < goalChance) {
    me.stats.shots += 1;
    me.stats.xg += 0.09;
    scoreGoal(state, side, header.player, false, out, {
      detail: " برأسية من ركنية.", assist: taker, setPiece: "corners",
    });
  } else if (outcome < goalChance + 0.16) {
    me.stats.shots += 1;
    me.stats.onTarget += 1;
    me.stats.xg += 0.07;
    opp.saves += 1;
    if (gk) bumpRating(opp, gk.name, 0.22);
    out.push(push(state, {
      minute: state.minute, displayMinute: displayMinute(state), side, type: "save",
      text: `رأسية ${header.player.name} من ركنية ${taker?.name ?? ""}.. والحارس يبعدها بصعوبة!`,
      player: header.player.name, setPiece: "corners",
    }));
  } else if (outcome < goalChance + 0.24) {
    me.stats.shots += 1;
    me.stats.xg += 0.06;
    out.push(push(state, {
      minute: state.minute, displayMinute: displayMinute(state), side, type: "miss",
      text: `رأسية ${header.player.name} تعلو العارضة بعد ركنية ${taker?.name ?? ""}.`,
      player: header.player.name, setPiece: "corners",
    }));
  }
  // otherwise the defence clears the delivery: the corner event says it all
}

/**
 * A free kick for the fouled team, taken by the fixed near/far taker:
 * near kicks are direct shots around the box, far kicks are power or a
 * delivery, both scored by the taker's set-piece quality.
 */
function resolveFreeKick(state: MatchState, side: Side, out: MatchEvent[]) {
  const me = side === "home" ? state.home : state.away;
  const opp = side === "home" ? state.away : state.home;
  const near = rnd() < 0.42;
  const kind: SetPieceKind = near ? "freeKickNear" : "freeKickFar";
  const taker = rolePlayer(me, kind);
  if (!taker) return;
  const dm = displayMinute(state);
  out.push(push(state, {
    minute: state.minute, displayMinute: dm, side, type: "freekick",
    text: near
      ? `خطأ قريب من منطقة الجزاء لـ${me.club.nameAr}! ${taker.name} منفذ الأخطاء القريبة يضع الكرة ويستعد للتسديد.`
      : `خطأ بعيد لـ${me.club.nameAr}. ${taker.name} منفذ الأخطاء البعيدة يتقدم لتنفيذه.`,
    player: taker.name, setPiece: kind,
  }));
  me.stats.shots += 1;
  me.stats.xg += near ? 0.09 : 0.045;
  const gk = goalkeeper(opp);
  const gkScore = gk ? gk.attrs.diving * 0.5 + gk.attrs.reflexes * 0.5 : 68;
  const quality = setPieceScore(taker, kind);
  const goalChance = clamp(
    (near ? 0.07 : 0.034) + (quality - 76) * 0.0035 - (gkScore - 76) * 0.0015,
    0.012, 0.17,
  );
  const roll = rnd();
  if (roll < goalChance) {
    scoreGoal(state, side, taker, false, out, {
      detail: near ? " من خطأ قريب مباشر!" : " من خطأ بعيد صاروخي!",
      assist: null, setPiece: kind,
    });
    return;
  }
  const rest = rnd();
  if (rest < 0.42) {
    me.stats.onTarget += 1;
    opp.saves += 1;
    if (gk) bumpRating(opp, gk.name, 0.25);
    out.push(push(state, {
      minute: state.minute, displayMinute: dm, side, type: "save",
      text: `تسديدة ${taker.name} من الخطأ ${near ? "القريب" : "البعيد"}.. والحارس يطير ويبعدها!`,
      player: taker.name, setPiece: kind,
    }));
    if (rnd() < 0.35) resolveCorner(state, side, out);
  } else if (rest < 0.52) {
    out.push(push(state, {
      minute: state.minute, displayMinute: dm, side, type: "post",
      text: `يا لها من كرة! خطأ ${taker.name} ${near ? "القريب" : "البعيد"} يصطدم بالعارضة ويخرج!`,
      player: taker.name, setPiece: kind,
    }));
  } else {
    out.push(push(state, {
      minute: state.minute, displayMinute: dm, side, type: "miss",
      text: `خطأ ${taker.name} ${near ? "القريب" : "البعيد"} يمر فوق العارضة.`,
      player: taker.name, setPiece: kind,
    }));
  }
}

// --------------------------------------------------------------------- fouls
/**
 * How much a team has calmed down after cards. Real teams do not keep
 * fouling at the same rate after a booking spree: the booked men tackle
 * carefully, the captain talks, and after a red card the whole side
 * protects itself. Without this damping the old independent rolls could
 * produce six yellows and two reds in one half — wrestling, not football.
 */
function disciplineCalm(team: TeamState): number {
  const periodCards = team.periodCards ?? 0;
  const periodFactor = [1, 0.9, 0.72, 0.5, 0.32, 0.2][Math.min(periodCards, 5)] as number;
  const yellows = team.stats.yellow;
  const matchFactor = 1 / (1 + yellows * 0.07 + yellows * yellows * 0.035);
  const redFactor = team.stats.red === 0 ? 1 : team.stats.red === 1 ? 0.48 : 0.22;
  const since = team.minutesSinceCard ?? 999;
  const recentFactor = since <= 5 ? 0.62 : since <= 10 ? 0.78 : since <= 18 ? 0.9 : 1;
  return periodFactor * matchFactor * redFactor * recentFactor;
}

/** A player's personal card risk: physical, poorly positioned or tired
 *  men mistime tackles; experienced, well-positioned men rarely do. */
function playerCardRisk(p: Player): number {
  const youth = (p.age ?? 27) < 23 ? 0.06 : (p.age ?? 27) > 31 ? -0.04 : 0;
  const tired = Math.max(0, 88 - (p.fitness ?? 100)) * 0.004;
  return clamp(
    1 + (p.attrs.physical - 72) * 0.008
      + (70 - p.attrs.positioning) * 0.007
      + (70 - p.attrs.defending) * 0.005
      + youth + tired,
    0.72, 1.38,
  );
}

function maybeFoul(state: MatchState, out: MatchEvent[]) {
  // Foul volume is realistic (~10 per team), but the card rate per foul
  // is damped below. The total also eases as cards accumulate.
  const matchCalm = 0.72 + 0.28
    * ((disciplineCalm(state.home) + disciplineCalm(state.away)) / 2);
  if (rnd() > 0.215 * state.competition.intensity * matchCalm) return;

  // Which team fouls is not a coin flip: the side defending more, pressing
  // harder and playing at a higher tempo fouls more; a side already in
  // card trouble fouls less. (The reported match had the 67%-possession
  // team somehow committing 9 of the half's 12 fouls.)
  const foulWeight = (side: Side): number => {
    const team = side === "home" ? state.home : state.away;
    const possession = side === "home" ? state.possessionHome : 100 - state.possessionHome;
    const defendingShare = Math.sqrt(clamp((100 - possession) / 50, 0.45, 1.65));
    const diff = team.goals - (side === "home" ? state.away : state.home).goals;
    const lateDesperation = state.minute > 70 && diff < 0 ? 1.08 : 1;
    return defendingShare
      * ([0.84, 1, 1.2][team.tactics.pressing] as number)
      * ([0.94, 1, 1.06][team.tactics.tempo] as number)
      * (1 + team.tactics.mentality * 0.025)
      * ([0.96, 1, 1.06][team.tactics.line] as number)
      * Math.sqrt(disciplineCalm(team))
      * lateDesperation;
  };
  const homeWeight = foulWeight("home");
  const side: Side = rnd() < homeWeight / (homeWeight + foulWeight("away"))
    ? "home" : "away";
  const me = side === "home" ? state.home : state.away;
  const fouler = weightedPlayer(me, {
    CDM: 30, RCDM: 22, LCDM: 22, RCM: 18, LCM: 18, CM: 16, CB: 14,
    RCB: 14, LCB: 14, RB: 12, LB: 12, RWB: 10, LWB: 10, RM: 10, LM: 10,
    CAM: 6, RW: 5, LW: 5, ST: 6,
  }, (p) => 58 + p.attrs.defending * 0.18 + p.attrs.physical * 0.12
    + p.attrs.positioning * 0.08 + playerCardRisk(p) * 8, {
    // A man already on a yellow tackles carefully and is often protected
    // by team-mates stepping in first: he is far less likely to be the
    // next fouler, which is what makes second yellows rare.
    weightFactor: (p) => (me.booked.includes(p.name) ? 0.5 : 1),
  });
  if (!fouler) return;
  me.stats.fouls += 1;
  const dm = displayMinute(state);
  // A strong captain keeps his team calmer: fewer cards from the same fouls.
  const captain = captainOf(me);
  const captainCalm = captain
    ? 1 - clamp(setPieceScore(captain, "captain") - 75, 0, 15) * 0.006
    : 1;
  // Referees let the game flow early; cards cluster later as legs tire
  // and tactical fouls matter more. This alone kills most first-half
  // card avalanches while keeping full-match totals realistic.
  const minuteFactor = state.phase === "first"
    ? state.minute < 15 ? 0.52 : state.minute < 30 ? 0.74 : 0.9
    : state.phase === "second"
      ? state.minute < 60 ? 1 : state.minute < 75 ? 1.08 : 1.16
      : 1.12;
  const pressingFactor = [0.92, 1, 1.12][me.tactics.pressing] as number;
  const already = me.booked.includes(fouler.name);
  const yellowChance = clamp(
    0.235 * Math.sqrt(state.competition.intensity) * minuteFactor
      * pressingFactor * playerCardRisk(fouler) * captainCalm
      * disciplineCalm(me)
      // Even when a booked man does foul, it takes a clearly bookable
      // offence to send him off; referees warn first.
      * (already ? 0.55 : 1),
    0, 0.4,
  );
  if (rnd() < yellowChance) {
    me.stats.yellow += 1;
    bumpRating(me, fouler.name, -0.3);
    if (already) {
      sendOff(state, side, fouler, out, `بطاقة صفراء ثانية ثم حمراء! ${fouler.name} يغادر الملعب و${me.club.nameAr} يكمل بعشرة لاعبين.`);
    } else {
      me.booked.push(fouler.name);
      me.periodCards = (me.periodCards ?? 0) + 1;
      me.minutesSinceCard = 0;
      out.push(push(state, {
        minute: state.minute, displayMinute: dm, side, type: "card",
        text: `بطاقة صفراء لـ${fouler.name} بعد تدخل قوي في وسط الملعب.`,
        player: fouler.name, playerKey: fouler.playerKey,
      }));
    }
  } else if (rnd() < clamp(
    0.0046 * Math.sqrt(state.competition.intensity) * pressingFactor
      * playerCardRisk(fouler)
      // A second red for the same team is an exceptional event, not the
      // next independent roll: after one dismissal everyone calms down.
      * (me.stats.red === 0 ? 1 : me.stats.red === 1 ? 0.32 : 0.12)
      * Math.sqrt(disciplineCalm(me)),
    0, 0.006,
  )) {
    sendOff(state, side, fouler, out, `بطاقة حمراء مباشرة! تدخل عنيف من ${fouler.name} والحكم لا يتردد. ${me.club.nameAr} بعشرة لاعبين.`);
  }
  // The fouled team gets a free kick in shooting range sometimes,
  // taken by its fixed near/far taker. The rate is scaled down with the
  // higher foul volume so set-piece goals stay where they were.
  if (rnd() < 0.135) {
    resolveFreeKick(state, side === "home" ? "away" : "home", out);
  }
}

function sendOff(state: MatchState, side: Side, player: Player, out: MatchEvent[], text: string) {
  const me = side === "home" ? state.home : state.away;
  me.stats.red += 1;
  me.periodCards = (me.periodCards ?? 0) + 1;
  me.minutesSinceCard = 0;
  me.sentOff.push(player.name);
  bumpRating(me, player.name, -1.4);
  for (const key of Object.keys(me.lineup)) {
    if (me.lineup[key] === player.name) me.lineup[key] = "";
  }
  out.push(push(state, {
    minute: state.minute, displayMinute: displayMinute(state), side, type: "red",
    text, player: player.name, playerKey: player.playerKey,
  }));
}

function maybeInjury(state: MatchState, out: MatchEvent[]) {
  const side: Side = rnd() < 0.5 ? "home" : "away";
  const me = side === "home" ? state.home : state.away;
  // A tired team breaks down: average fitness 70 roughly doubles the
  // injury risk versus a fully rested side, and the most exhausted
  // players are the ones who go down.
  const pitch = onPitch(me);
  const avgFit = pitch.length > 0
    ? pitch.reduce((a, p) => a + (p.fitness ?? 100), 0) / pitch.length
    : 100;
  const tiredFactor = 1 + Math.max(0, 92 - avgFit) / 22;
  if (rnd() > 0.0048 * me.injuryFactor * tiredFactor
    * (state.minute > 90 ? 1.7 : 1)) return;
  // Older legs break down more often; even the keeper is not immune.
  const hurt = weightedPlayer(
    me, { GK: 6, DF: 34, MF: 38, FW: 24 },
    (p) => p.rating + Math.max(0, (p.age ?? 27) - 30) * 3
      + Math.max(0, 95 - (p.fitness ?? 100)) * 1.6,
  );
  if (!hurt) return;
  const dm = displayMinute(state);
  out.push(push(state, {
    minute: state.minute, displayMinute: dm, side, type: "injury",
    text: `إصابة لـ${hurt.name}.. الطاقم الطبي يدخل الملعب واللاعب لا يستطيع الإكمال.`,
    player: hurt.name, playerKey: hurt.playerKey,
  }));
  const hurtSlot = slotOf(me, hurt.name);
  const replacement = bestBenchFor(me, hurtSlot?.code ?? "CM");
  if (replacement && me.subsUsed < subsLimit(state)) {
    applySub(state, side, hurt.name, replacement, out, true);
  } else {
    for (const key of Object.keys(me.lineup)) {
      if (me.lineup[key] === hurt.name) me.lineup[key] = "";
    }
  }
}

/** Best bench man for an exact slot, by effective rating in that position. */
function bestBenchFor(team: TeamState, slotCode: SlotPosition): string | null {
  const candidates = team.bench
    .map((name) => playerByName(team.club, name))
    .filter((p): p is Player => p !== null)
    .sort((a, b) => effectiveRating(b, slotCode) - effectiveRating(a, slotCode));
  return candidates[0]?.name ?? null;
}

export function applySub(
  state: MatchState, side: Side, outName: string, inName: string,
  out?: MatchEvent[], forced = false,
): boolean {
  const me = side === "home" ? state.home : state.away;
  if (me.subsUsed >= subsLimit(state)) return false;
  const slotKey = Object.keys(me.lineup).find((k) => me.lineup[k] === outName);
  if (!slotKey || !me.bench.includes(inName)) return false;
  const captainOut = captainOf(me)?.name === outName;
  me.lineup[slotKey] = inName;
  me.bench = me.bench.filter((n) => n !== inName);
  me.subsUsed += 1;
  if (me.ratings[inName] === undefined) me.ratings[inName] = 6.5;
  const ev: MatchEvent = {
    minute: state.minute, displayMinute: displayMinute(state), side, type: "sub",
    text: `تبديل${forced ? " اضطراري" : ""} في ${me.club.nameAr}: ${inName} يدخل بدلاً من ${outName}.`,
    player: inName,
  };
  push(state, ev);
  out?.push(ev);
  if (captainOut) {
    const next = captainOf(me);
    if (next && next.name !== outName) {
      const armband: MatchEvent = {
        minute: state.minute, displayMinute: displayMinute(state), side, type: "info",
        text: `شارة الكابتن في ${me.club.nameAr} تنتقل إلى ${next.name}.`,
        player: next.name, setPiece: "captain",
      };
      push(state, armband);
      out?.push(armband);
    }
  }
  return true;
}

// --------------------------------------------------------------- opponent AI
function opponentAi(state: MatchState, out: MatchEvent[]) {
  for (const aiSide of state.aiSides) coachAi(state, aiSide, out);
}

function coachAi(state: MatchState, aiSide: Side, out: MatchEvent[]) {
  const ai = aiSide === "home" ? state.home : state.away;
  const user = aiSide === "home" ? state.away : state.home;
  const diff = ai.goals - user.goals;
  // mentality shifts: the opponent reacts early and keeps pushing,
  // so a lead against them is never safe until the whistle.
  if ((state.minute === 60 || state.minute === 76)
    && diff < 0 && ai.tactics.mentality < 2) {
    ai.tactics.mentality += 1;
    if (ai.tactics.pressing < 2) ai.tactics.pressing += 1;
    out.push(push(state, {
      minute: state.minute, displayMinute: displayMinute(state), side: aiSide, type: "info",
      text: `مدرب ${ai.club.nameAr} يدفع فريقه للأمام بحثاً عن التعادل.`,
    }));
  }
  if (state.minute === 68 && diff === 0 && ai.tactics.mentality < 1) {
    ai.tactics.mentality += 1; // a draw is not enough for them either
  }
  if (state.minute === 82 && diff > 0 && ai.tactics.mentality > -2) {
    ai.tactics.mentality -= 1;
    out.push(push(state, {
      minute: state.minute, displayMinute: displayMinute(state), side: aiSide, type: "info",
      text: `${ai.club.nameAr} يتراجع لحماية تقدمه في الدقائق الأخيرة.`,
    }));
  }
  // substitutions
  const subMinutes = diff < 0 ? [52, 62, 72, 81, 98, 112] : [60, 70, 80, 86, 100, 114];
  if (subMinutes.includes(state.minute) && ai.subsUsed < subsLimit(state)) {
    const pitch = onPitch(ai).filter((p) => p.pos !== "GK");
    if (pitch.length === 0) return;
    // Fresh legs with intent: the most exhausted / worst-performing
    // outfield player comes off for the best bench option.
    const tired = [...pitch].sort(
      (a, b) => ((ai.ratings[a.name] ?? 6.5) + (a.fitness ?? 100) / 25)
        - ((ai.ratings[b.name] ?? 6.5) + (b.fitness ?? 100) / 25),
    )[0] as Player;
    const tiredSlot = slotOf(ai, tired.name);
    const replacement = diff < 0 && state.minute >= 65
      ? bestBenchFor(ai, "ST") ?? bestBenchFor(ai, tiredSlot?.code ?? "CM")
      : bestBenchFor(ai, tiredSlot?.code ?? "CM");
    if (replacement) applySub(state, aiSide, tired.name, replacement, out);
  }
}

// ------------------------------------------------- ball sequence generation
function teamOf(state: MatchState, side: Side): TeamState {
  return side === "home" ? state.home : state.away;
}

function sideOfPlayer(state: MatchState, name: string | undefined): Side | null {
  if (!name) return null;
  if (Object.values(state.home.lineup).includes(name)) return "home";
  if (Object.values(state.away.lineup).includes(name)) return "away";
  return null;
}

function slotOf(team: TeamState, name: string) {
  return team.formation.slots.find((s) => team.lineup[s.key] === name) ?? null;
}

/** Pick a player to receive the ball at a given attacking progress (0 own goal → 100 opp goal). */
function touchPlayer(team: TeamState, progress: number, exclude?: string): Player | null {
  const weights: Record<string, number> =
    progress < 28 ? { GK: 14, CB: 30, RCB: 30, LCB: 30, RB: 26, LB: 26, CDM: 24, RWB: 14, LWB: 14 }
    : progress < 52 ? { CDM: 30, RCDM: 26, LCDM: 26, CM: 34, RCM: 30, LCM: 30, RB: 16, LB: 16, RM: 18, LM: 18, CAM: 16 }
    : progress < 76 ? { CAM: 34, RW: 30, LW: 30, RM: 24, LM: 24, RCM: 20, LCM: 20, CM: 18, ST: 20, RWB: 12, LWB: 12 }
    : { ST: 44, RW: 36, LW: 36, CAM: 28, RM: 16, LM: 16 };
  const p = weightedPlayer(team, weights);
  if (p && p.name !== exclude) return p;
  return weightedPlayer(team, { CM: 30, RCM: 26, LCM: 26, CAM: 24, RW: 20, LW: 20, ST: 20 }) ?? p;
}

function kickoffSequence(state: MatchState, side: Side): PlaySequence {
  const team = teamOf(state, side);
  const dir = attacksRight(state, side) ? 1 : -1;
  const striker = touchPlayer(team, 88);
  const mid = touchPlayer(team, 55, striker?.name);
  const back = touchPlayer(team, 34, mid?.name);
  const touches: BallTouch[] = [
    { side, player: striker?.name ?? "", x: 50, y: 50, kind: "center" },
    { side, player: mid?.name ?? "", x: 50 - dir * 7, y: 44 + rnd() * 12, kind: "pass" },
    { side, player: back?.name ?? "", x: 50 - dir * 17, y: 36 + rnd() * 28, kind: "pass" },
  ];
  state.ballSide = side;
  return { minute: state.minute, side, outcome: "center", label: "ركلة البداية", touches };
}

/**
 * Build the animated ball path for one simulated minute from the events the
 * engine just produced, so what the tracker shows is what actually happened:
 * a goal ends in the net, a save ends at the keeper, a corner at the flag.
 */
function buildSequence(state: MatchState, out: MatchEvent[]): PlaySequence {
  const goal = out.find((e) => e.type === "goal");
  const post = out.find((e) => e.type === "post");
  const save = out.find((e) => e.type === "save");
  const miss = out.find((e) => e.type === "miss");
  const penalty = out.find((e) => e.type === "penalty");
  const corner = out.find((e) => e.type === "corner");
  const freeKick = out.find((e) => e.type === "freekick");
  const foulEv = out.find((e) => e.type === "card" || e.type === "red");
  const filler = out.find((e) => e.type === "filler");
  const shot = goal ?? post ?? save ?? miss;

  let side: Side;
  let outcome: PlaySequence["outcome"] = "play";
  let label: string;
  if (shot) {
    side = sideOfPlayer(state, shot.player) ?? (shot.side !== "none" ? shot.side : state.ballSide);
    outcome = goal ? "goal" : post ? "post" : save ? "save" : "miss";
    const club = teamOf(state, side).club.nameAr;
    label = goal
      ? shot.setPiece === "corners" ? `هدف من ركنية لـ${club}!`
        : shot.setPiece === "freeKickNear" ? `هدف من خطأ قريب لـ${club}!`
        : shot.setPiece === "freeKickFar" ? `هدف من خطأ بعيد لـ${club}!`
        : `هدف لـ${club}!`
      : post ? `كرة ${club} في القائم!`
      : save ? (penalty ? "تصدٍّ لركلة الجزاء!" : `تصدٍّ يحرم ${club}`)
      : `فرصة ضائعة من ${club}`;
  } else if (corner && corner.side !== "none") {
    side = corner.side;
    outcome = "corner";
    label = `ركنية لـ${teamOf(state, side).club.nameAr}`;
  } else if (foulEv && foulEv.side !== "none") {
    // possession goes to the fouled team
    side = foulEv.side === "home" ? "away" : "home";
    outcome = "foul";
    label = foulEv.type === "red"
      ? `بطاقة حمراء على ${teamOf(state, foulEv.side).club.nameAr}!`
      : `خطأ لصالح ${teamOf(state, side).club.nameAr}`;
  } else if (filler && filler.side !== "none") {
    side = filler.side;
    label = `استحواذ ${teamOf(state, side).club.nameAr}`;
  } else {
    // quiet minute: mostly keep possession, sometimes it turns over
    side = rnd() < 0.62 ? state.ballSide
      : rnd() * 100 < state.possessionHome ? "home" : "away";
    label = `استحواذ ${teamOf(state, side).club.nameAr}`;
  }

  const team = teamOf(state, side);
  const opp = teamOf(state, side === "home" ? "away" : "home");
  const dir = attacksRight(state, side) ? 1 : -1;
  const toX = (progress: number) => (dir > 0 ? progress : 100 - progress);
  const prev = state.lastPlay?.touches[state.lastPlay.touches.length - 1];
  const afterGoal = state.lastPlay?.outcome === "goal";
  const prevProgress = afterGoal ? 50 : prev ? (dir > 0 ? prev.x : 100 - prev.x) : 50;
  const turnedOver = side !== state.ballSide;

  // How far the move gets: shots reach the box, quiet play circulates.
  const endProgress = freeKick && shot
    ? (freeKick.setPiece === "freeKickNear" ? 83 : 71) + rnd() * 4
    : shot ? 86 + rnd() * 7
    : outcome === "corner" ? 96
    : outcome === "foul" ? 42 + rnd() * 26
    : 44 + rnd() * 30 + clamp((side === "home" ? state.momentum : -state.momentum) / 6, -6, 10);
  const startProgress = clamp(
    turnedOver ? prevProgress : Math.min(prevProgress, endProgress - 14),
    12, 78,
  );

  const shooterName = shot?.player;
  const shooterSlot = shooterName ? slotOf(team, shooterName) : null;
  const endY = shooterSlot
    ? clamp(slotPitchPos(side, shooterSlot, swappedEnds(state)).y + (rnd() - 0.5) * 18, 14, 86)
    : 24 + rnd() * 52;
  let y = afterGoal ? 50 : prev && !turnedOver ? prev.y : 30 + rnd() * 40;

  const touches: BallTouch[] = [];
  const passCount = shot ? 3 + Math.floor(rnd() * 3) : 4 + Math.floor(rnd() * 3);
  let lastPlayer = prev && !turnedOver ? prev.player : undefined;
  for (let i = 0; i < passCount; i += 1) {
    const t = passCount === 1 ? 1 : i / (passCount - 1);
    // progress with an occasional backward/sideways pass for realism
    let progress = startProgress + (endProgress - startProgress) * t;
    if (i > 0 && i < passCount - 1 && rnd() < 0.22) progress -= 5 + rnd() * 7;
    progress = clamp(progress, 8, 94);
    y = clamp(y + (endY - y) * 0.45 + (rnd() - 0.5) * 22, 7, 93);
    const isLast = i === passCount - 1;
    const receiver = isLast && shooterName
      ? playerByName(team.club, shooterName)
      : touchPlayer(team, progress, lastPlayer);
    touches.push({
      side,
      player: receiver?.name ?? "",
      x: toX(progress),
      y: isLast ? endY : y,
      kind: "pass",
    });
    lastPlayer = receiver?.name;
  }

  // Final action: send the ball where the event says it went.
  if (shot) {
    const goalY = 50 + (rnd() - 0.5) * 7;
    if (penalty) {
      // move the shooter touch onto the penalty spot first
      const last = touches[touches.length - 1];
      if (last) { last.x = toX(89.5); last.y = 50; last.kind = "penalty"; }
    }
    if (goal) {
      touches.push({ side, player: shooterName ?? "", x: toX(101.5), y: goalY, kind: "goal" });
    } else if (save) {
      const gk = goalkeeper(opp);
      touches.push({
        side: side === "home" ? "away" : "home",
        player: gk?.name ?? "",
        x: toX(97.6), y: clamp(goalY + (rnd() - 0.5) * 10, 38, 62), kind: "save",
      });
      if (corner && out.indexOf(corner) > out.indexOf(save)) {
        touches.push({
          side, player: corner.player ?? touchPlayer(team, 82)?.name ?? "",
          x: toX(99.2), y: rnd() < 0.5 ? 2.5 : 97.5, kind: "corner",
        });
        label = `ركنية لـ${team.club.nameAr}`;
      }
    } else if (post) {
      touches.push({
        side, player: shooterName ?? "",
        x: toX(100), y: rnd() < 0.5 ? 44.4 : 55.6, kind: "post",
      });
      touches.push({
        side, player: touchPlayer(team, 80)?.name ?? "",
        x: toX(88 + rnd() * 6), y: clamp(endY + (rnd() - 0.5) * 30, 10, 90), kind: "pass",
      });
    } else if (miss) {
      touches.push({
        side, player: shooterName ?? "",
        x: toX(100.5), y: rnd() < 0.5 ? 33 + rnd() * 6 : 61 + rnd() * 6, kind: "miss",
      });
    }
  } else if (outcome === "foul") {
    const last = touches[touches.length - 1];
    if (last) last.kind = "foul";
  } else if (outcome === "corner" && corner) {
    const last = touches[touches.length - 1];
    if (last) {
      last.player = corner.player ?? last.player;
      last.x = toX(99.2);
      last.y = rnd() < 0.5 ? 2.5 : 97.5;
      last.kind = "corner";
    }
  }

  state.ballSide = corner
    ? side
    : goal || save
      ? (side === "home" ? "away" : "home") // kickoff / keeper ball
      : side;
  return { minute: state.minute, side, outcome, label, touches };
}

// -------------------------------------------------------------------- stepping
export function stepMinute(state: MatchState): MatchEvent[] {
  const out: MatchEvent[] = [];
  if (state.phase === "full" || PAUSED_PHASES.includes(state.phase)
    || state.phase === "shootout") return out;
  state.minute += 1;
  const m = state.minute;
  // Everyone on the pitch clocks a minute: fitness drains with minutes.
  for (const team of [state.home, state.away]) {
    team.minutesSinceCard = (team.minutesSinceCard ?? 999) + 1;
    for (const name of Object.values(team.lineup)) {
      if (name) team.minutes[name] = (team.minutes[name] ?? 0) + 1;
    }
  }

  // possession drift
  const hl = lines(state.home);
  const al = lines(state.away);
  let target = 50 + (hl.mf - al.mf) * 0.85 + 2; // home edge
  target += [2.5, 0, -2.5][state.home.tactics.passing] as number;
  target -= [2.5, 0, -2.5][state.away.tactics.passing] as number;
  target += (state.home.tactics.pressing - state.away.tactics.pressing) * 1.6;
  target = clamp(target, 30, 70);
  state.possessionHome += (target - state.possessionHome) * 0.08 + (rnd() - 0.5) * 1.6;
  state.possessionHome = clamp(state.possessionHome, 25, 75);
  state.momentum *= 0.92;

  const homeChance = rnd() < chanceProbability(state, "home");
  const awayChance = rnd() < chanceProbability(state, "away");
  if (homeChance && awayChance) {
    if (rnd() < 0.5) resolveChance(state, "home", out);
    else resolveChance(state, "away", out);
  } else if (homeChance) resolveChance(state, "home", out);
  else if (awayChance) resolveChance(state, "away", out);

  maybeFoul(state, out);
  maybeInjury(state, out);
  opponentAi(state, out);

  if (out.length === 0 && rnd() < 0.34) {
    const side: Side = rnd() < state.possessionHome / 100 ? "home" : "away";
    const club = side === "home" ? state.home.club : state.away.club;
    out.push(push(state, {
      minute: m, displayMinute: displayMinute(state), side, type: "filler",
      text: fill(pick(FILLER_HOME), "", club.nameAr),
    }));
  }

  // Ball path for the live tracker, from this minute's events (before any
  // half/full transition flips the ends).
  state.lastPlay = buildSequence(state, out);

  if (state.phase === "first" && m >= 45 + state.addedFirst) {
    state.phase = "half";
    out.push(push(state, {
      minute: m, displayMinute: displayMinute(state), side: "none", type: "whistle",
      text: `نهاية الشوط الأول: ${state.home.club.nameAr} ${state.home.goals} - ${state.away.goals} ${state.away.club.nameAr}.`,
    }));
  } else if (state.phase === "second" && m >= 90 + state.addedSecond) {
    finishRegulation(state, out);
  } else if (state.phase === "extraFirst" && m >= 105 + state.addedExtraFirst) {
    state.phase = "etBreak";
    out.push(push(state, {
      minute: m, displayMinute: displayMinute(state), side: "none", type: "whistle",
      text: `نهاية الشوط الإضافي الأول: ${state.home.club.nameAr} ${state.home.goals} - ${state.away.goals} ${state.away.club.nameAr}. استراحة قصيرة وتبديل الملعب.`,
    }));
  } else if (state.phase === "extraSecond" && m >= 120 + state.addedExtraSecond) {
    finishExtraTime(state, out);
  }
  return out;
}

/** Start the next period from any paused phase (2nd half / extra time). */
export function startNextPeriod(state: MatchState): MatchEvent[] {
  state.home.periodCards = 0;
  state.away.periodCards = 0;
  if (state.phase === "half") {
    state.phase = "second";
    state.minute = 45;
    state.lastPlay = kickoffSequence(state, "away");
    return [push(state, {
      minute: 45, displayMinute: "46'", side: "none", type: "whistle",
      text: "انطلاق الشوط الثاني!",
    })];
  }
  if (state.phase === "etHalf") {
    state.phase = "extraFirst";
    state.minute = 90;
    state.lastPlay = kickoffSequence(state, "home");
    return [push(state, {
      minute: 90, displayMinute: "91'", side: "none", type: "whistle",
      text: "انطلاق الشوط الإضافي الأول! 15 دقيقة، وتبديل سادس متاح لكل فريق.",
    })];
  }
  if (state.phase === "etBreak") {
    state.phase = "extraSecond";
    state.minute = 105;
    state.lastPlay = kickoffSequence(state, "away");
    return [push(state, {
      minute: 105, displayMinute: "106'", side: "none", type: "whistle",
      text: "انطلاق الشوط الإضافي الثاني! إن استمر التعادل فالحسم بركلات الترجيح.",
    })];
  }
  return [];
}

export function startSecondHalf(state: MatchState): MatchEvent[] {
  return state.phase === "half" ? startNextPeriod(state) : [];
}

function ratingAdjustments(state: MatchState) {
  for (const [me, opp] of [[state.home, state.away], [state.away, state.home]] as const) {
    for (const p of onPitch(me)) {
      if (opp.goals === 0 && (p.pos === "DF" || p.pos === "GK")) bumpRating(me, p.name, 0.5);
    }
    const captain = captainOf(me);
    if (captain && me.goals > opp.goals) bumpRating(me, captain.name, 0.3);
    if (captain && opp.goals === 0) bumpRating(me, captain.name, 0.2);
  }
}

/** Aggregate score of a two-legged tie, first leg included. */
export function aggregateScore(state: MatchState): { home: number; away: number } {
  return {
    home: state.home.goals + (state.aggregateFirstLeg?.home ?? 0),
    away: state.away.goals + (state.aggregateFirstLeg?.away ?? 0),
  };
}

function finishRegulation(state: MatchState, out: MatchEvent[]) {
  // Knockout level after 90 minutes: extra time, like the real system.
  // In a second leg it is the AGGREGATE that must be level.
  const agg = aggregateScore(state);
  if (agg.home === agg.away && isKnockout(state)) {
    state.phase = "etHalf";
    out.push(push(state, {
      minute: state.minute, displayMinute: displayMinute(state), side: "none", type: "whistle",
      text: state.aggregateFirstLeg !== null
        ? `نهاية الوقت الأصلي ${state.home.goals} - ${state.away.goals}، ومجموع المباراتين متعادل ${agg.home} - ${agg.away}! الحسم يروح لشوطين إضافيين (15 + 15)، وإن استمر التعادل فركلات الترجيح.`
        : `نهاية الوقت الأصلي بالتعادل ${state.home.goals} - ${state.away.goals}! مباريات الكأس لا تنتهي بالتعادل: نروح لشوطين إضافيين (15 + 15)، وإن استمر التعادل فركلات الترجيح.`,
    }));
    return;
  }
  state.phase = "full";
  ratingAdjustments(state);
  out.push(push(state, {
    minute: state.minute, displayMinute: displayMinute(state), side: "none", type: "whistle",
    text: `صافرة النهاية! ${state.home.club.nameAr} ${state.home.goals} - ${state.away.goals} ${state.away.club.nameAr}.`,
  }));
}

function finishExtraTime(state: MatchState, out: MatchEvent[]) {
  const agg = aggregateScore(state);
  if (agg.home !== agg.away) {
    state.phase = "full";
    ratingAdjustments(state);
    const winner = agg.home > agg.away ? state.home : state.away;
    out.push(push(state, {
      minute: state.minute, displayMinute: displayMinute(state), side: "none", type: "whistle",
      text: state.aggregateFirstLeg !== null
        ? `صافرة نهاية الوقت الإضافي! ${winner.club.nameAr} يحسمها بمجموع المباراتين ${agg.home} - ${agg.away} ويتأهل!`
        : `صافرة نهاية الوقت الإضافي! ${winner.club.nameAr} يحسمها ${state.home.goals} - ${state.away.goals} ويتأهل!`,
    }));
    return;
  }
  // Still level after 120 minutes: penalty shootout, kick by kick.
  state.phase = "shootout";
  const takers = (team: TeamState) => {
    const fixed = rolePlayer(team, "penalty");
    const rest = onPitch(team)
      .filter((p) => p.name !== fixed?.name)
      .sort((x, y) => setPieceScore(y, "penalty") - setPieceScore(x, "penalty"));
    return [...(fixed ? [fixed] : []), ...rest].map((p) => p.name);
  };
  state.shootoutState = {
    home: 0, away: 0, kicks: [], turn: "home",
    homeTakers: takers(state.home), awayTakers: takers(state.away),
    finished: false, winner: null,
  };
  out.push(push(state, {
    minute: state.minute, displayMinute: "ركلات ترجيح", side: "none", type: "whistle",
    text: state.aggregateFirstLeg !== null
      ? `مجموع المباراتين متعادل ${agg.home} - ${agg.away} بعد 120 دقيقة من الإياب! الحسم الآن بركلات الترجيح، خمس ركلات لكل فريق.`
      : `التعادل ${state.home.goals} - ${state.away.goals} يصمد بعد 120 دقيقة! الحسم الآن بركلات الترجيح، خمس ركلات لكل فريق.`,
  }));
}

/**
 * Take the next shootout kick. Returns its event(s); the match phase
 * becomes "full" with `state.shootout` set once a winner is decided.
 */
export function stepShootoutKick(state: MatchState): MatchEvent[] {
  const out: MatchEvent[] = [];
  const so = state.shootoutState;
  if (state.phase !== "shootout" || !so || so.finished) return out;
  const side = so.turn;
  const team = side === "home" ? state.home : state.away;
  const opp = side === "home" ? state.away : state.home;
  const takers = side === "home" ? so.homeTakers : so.awayTakers;
  const taken = so.kicks.filter((k) => k.side === side).length;
  const name = takers[taken % Math.max(1, takers.length)] ?? "";
  const player = playerByName(team.club, name);
  const gk = goalkeeper(opp);
  const chance = clamp(
    0.74 + ((player?.attrs.finishing ?? 72) - 74) * 0.003
      - ((gk?.attrs.reflexes ?? 72) - 74) * 0.003,
    0.58, 0.9,
  );
  const scored = rnd() < chance;
  if (scored) {
    if (side === "home") so.home += 1; else so.away += 1;
    bumpRating(team, name, 0.4);
  } else {
    bumpRating(team, name, -0.5);
    if (gk) bumpRating(opp, gk.name, 0.6);
  }
  so.kicks.push({ side, player: name, scored });
  const kickNo = so.kicks.filter((k) => k.side === side).length;
  out.push(push(state, {
    minute: state.minute,
    displayMinute: kickNo <= 5 ? `ترجيح ${kickNo}` : "ترجيح حاسمة",
    side, type: scored ? "goal" : "miss",
    text: scored
      ? `${name} يسجل ركلة ${team.club.nameAr} بثقة! (${state.home.club.nameAr} ${so.home} - ${so.away} ${state.away.club.nameAr})`
      : `${name} يهدر! ${gk ? `الحارس ${gk.name} يتصدى` : "الكرة خارج المرمى"} وركلة ${team.club.nameAr} تضيع. (${state.home.club.nameAr} ${so.home} - ${so.away} ${state.away.club.nameAr})`,
    player: name,
  }));
  so.turn = side === "home" ? "away" : "home";

  const homeTaken = so.kicks.filter((k) => k.side === "home").length;
  const awayTaken = so.kicks.filter((k) => k.side === "away").length;
  let winner: Side | null = null;
  if (homeTaken <= 5 && awayTaken <= 5) {
    // decided early when the trailing side cannot catch up
    if (so.home > so.away + (5 - awayTaken)) winner = "home";
    else if (so.away > so.home + (5 - homeTaken)) winner = "away";
    else if (homeTaken === 5 && awayTaken === 5 && so.home !== so.away) {
      winner = so.home > so.away ? "home" : "away";
    }
  } else if (homeTaken === awayTaken && so.home !== so.away) {
    winner = so.home > so.away ? "home" : "away"; // sudden death pair complete
  }
  if (winner) {
    so.finished = true;
    so.winner = winner;
    state.shootout = { home: so.home, away: so.away, winner };
    state.phase = "full";
    ratingAdjustments(state);
    const winnerClub = winner === "home" ? state.home.club : state.away.club;
    out.push(push(state, {
      minute: state.minute, displayMinute: "النهاية", side: winner, type: "whistle",
      text: `${winnerClub.nameAr} يحسمها بركلات الترجيح (${state.home.club.nameAr} ${so.home} - ${so.away} ${state.away.club.nameAr}) ويتأهل!`,
    }));
  }
  return out;
}

export function setUserTactics(state: MatchState, tactics: Tactics) {
  const me = state.userSide === "home" ? state.home : state.away;
  me.tactics = { ...tactics };
}

/** Change captain / set-piece takers mid-match; applies from the next kick. */
export function setUserRoles(state: MatchState, roles: SetPieceRoles) {
  const me = state.userSide === "home" ? state.home : state.away;
  me.roles = resolveSetPieceRoles(me.club, me.lineup, roles);
}

export function setUserFormation(state: MatchState, formationId: string) {
  const me = state.userSide === "home" ? state.home : state.away;
  const next = formationById(formationId);
  // Remap the current XI onto the new slots by exact-position fit:
  // the ST stays up front, RW/LW stay wide, RB/LB stay at full-back.
  const lineup = bestAssignment(onPitch(me), next.slots);
  for (const slot of next.slots) {
    if (!lineup[slot.key]) lineup[slot.key] = "";
  }
  me.formation = next;
  me.lineup = lineup;
}
