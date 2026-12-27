// Continental competitions for تكتيك, in their current real systems:
//
// - UEFA Champions League / Europa League: 36-team league phase, 8 matches
//   each; top 8 straight to the round of 16, 9th-24th into a two-legged
//   playoff, then two-legged knockouts and a single-match final.
// - UEFA Conference League: same, with a 6-match league phase.
// - CAF Champions League / Confederation Cup and Copa Libertadores:
//   16 teams in 4 groups, home and away (6 matches), top two into
//   two-legged quarter-finals (CAF final also two-legged).
// - AFC Champions League Elite / Sudamericana / CONCACAF Champions Cup:
//   16-team two-legged knockout.
// - FIFA Club World Cup: 32 teams, 8 groups of 4 (single round), top two
//   into single-leg knockouts — for the continental champions plus the
//   realistic confederation quotas (Europe 12, South America 6, Africa 4,
//   Asia 4, North America 4, Oceania + host 2).
// - League playoffs: MLS Cup, Argentina and DR Congo championship rounds.
//
// A run stores every fixture (yours and everyone else's), so tables,
// groups and the whole path stay visible, and the champion is known even
// after you go out. App.tsx owns playing/simulating the manager's match;
// this module owns fields, fixtures, tables and progression.
import { ALL_CLUBS, clubById, type Club } from "./data";
import {
  COUNTRIES, countryOf, leagueRounds,
  type CareerState, type ContFixture, type CountryCompetition, type CupRun,
} from "./career";

const shuffle = <T,>(arr: T[]): T[] => {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
};

function poisson(expected: number): number {
  let g = 0;
  let p = Math.exp(-expected);
  let cdf = p;
  const u = Math.random();
  while (u > cdf && g < 7) {
    g += 1;
    p *= expected / g;
    cdf += p;
  }
  return g;
}

/** Simulate one match score between two other clubs (draws allowed). */
export function simScore(home: Club, away: Club): { homeGoals: number; awayGoals: number } {
  const diff = (home.tier - away.tier) * 0.09;
  return {
    homeGoals: poisson(Math.max(0.25, 1.45 + diff)),
    awayGoals: poisson(Math.max(0.2, 1.1 - diff)),
  };
}

function simShootout(): { home: number; away: number } {
  let h = 0;
  let a = 0;
  for (let i = 0; i < 5; i += 1) {
    if (Math.random() < 0.74) h += 1;
    if (Math.random() < 0.74) a += 1;
  }
  while (h === a) {
    if (Math.random() < 0.74) h += 1;
    if (h !== a) break;
    if (Math.random() < 0.74) a += 1;
  }
  return { home: h, away: a };
}

// ------------------------------------------------------------------- fields
export function competitionOf(compId: string): CountryCompetition | null {
  for (const country of COUNTRIES) {
    const comp = country.competitions.find((c) => c.id === compId);
    if (comp) return comp;
  }
  return null;
}

export function fieldSize(compId: string): number {
  return compId === "ucl" || compId === "uel" || compId === "uecl" ? 36 : 16;
}

/** Top-division clubs of a confederation, strongest first. */
export function confederationClubs(conf: string): Club[] {
  const leagues = COUNTRIES
    .filter((c) => c.confederation === conf && !c.upperLeagueId)
    .map((c) => c.leagueId);
  return ALL_CLUBS
    .filter((c) => leagues.includes(c.leagueId))
    .sort((a, b) => b.tier - a.tier);
}

function leagueClubsByTier(leagueId: string, career: CareerState): Club[] {
  const members = career.divisionMembers?.[leagueId];
  const clubs = members && members.length >= 4
    ? members.map((id) => clubById(id)).filter((c): c is Club => c !== null)
    : ALL_CLUBS.filter((c) => c.leagueId === leagueId);
  return [...clubs].sort((a, b) => b.tier - a.tier);
}

/**
 * The field of a continental competition: each league's qualifying places
 * (by club strength, standing in for last season's table), the manager's
 * club guaranteed in, then filled to size from the confederation's next
 * strongest clubs below the higher competition's band.
 */
export function continentalField(
  career: CareerState, compId: string, managerClub: Club,
): Club[] {
  const size = fieldSize(compId);
  const selected: Club[] = [];
  const seen = new Set<string>();
  const add = (club: Club | null | undefined) => {
    if (club && !seen.has(club.id) && selected.length < size) {
      seen.add(club.id);
      selected.push(club);
    }
  };
  for (const country of COUNTRIES) {
    const comp = country.competitions.find((c) => c.id === compId);
    if (!comp || comp.qualifyFrom === undefined || comp.qualifyTo === undefined) continue;
    const clubs = leagueClubsByTier(country.leagueId, career);
    for (const club of clubs.slice(comp.qualifyFrom - 1, comp.qualifyTo)) add(club);
  }
  if (!seen.has(managerClub.id)) {
    // The manager qualified by league position: he takes a slot.
    if (selected.length >= size) {
      const weakest = selected[selected.length - 1] as Club;
      seen.delete(weakest.id);
      selected.pop();
    }
    add(managerClub);
  }
  const conf = countryOf(managerClub.leagueId)?.confederation ?? "europe";
  const pool = confederationClubs(conf);
  // Lower competitions draw from below the higher one's band, so the
  // Europa League field is not just the Champions League field again.
  const skip = compId === "uel" ? 30 : compId === "uecl" ? 58
    : compId === "caf-cc" || compId === "sudamericana" ? 14 : 0;
  for (const club of pool.slice(skip)) {
    if (selected.length >= size) break;
    add(club);
  }
  for (const club of pool) {
    if (selected.length >= size) break;
    add(club);
  }
  return selected;
}

/** A simulated continental champion (weighted by club strength). */
export function simulatedChampion(
  conf: string, leagues?: string[],
): Club | null {
  const pool = (leagues
    ? ALL_CLUBS.filter((c) => leagues.includes(c.leagueId))
    : confederationClubs(conf)
  ).sort((a, b) => b.tier - a.tier).slice(0, 10);
  if (pool.length === 0) return null;
  const weights = pool.map((c) => Math.pow(Math.max(1, c.tier - 58), 2));
  let roll = Math.random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < pool.length; i += 1) {
    roll -= weights[i] as number;
    if (roll <= 0) return pool[i] as Club;
  }
  return pool[0] as Club;
}

/**
 * Club World Cup field, current 32-team system with realistic quotas:
 * Europe 12, South America 6, Africa 4, Asia 4, North America 4, plus
 * Oceania and host slots filled by the strongest remaining clubs.
 * Continental champions head each confederation's list.
 */
export function clubWorldCupField(
  managerClub: Club,
  champions: {
    europe?: string | null; africa?: string | null; asia?: string | null;
    southAmerica?: string | null; northAmerica?: string | null;
  },
): Club[] {
  const selected: Club[] = [];
  const seen = new Set<string>();
  const add = (club: Club | null | undefined) => {
    if (club && !seen.has(club.id) && selected.length < 32) {
      seen.add(club.id);
      selected.push(club);
    }
  };
  const quota = (championId: string | null | undefined, pool: Club[], n: number) => {
    const before = selected.length;
    add(championId ? clubById(championId) : null);
    for (const club of pool) {
      if (selected.length - before >= n) break;
      add(club);
    }
  };
  quota(champions.europe, confederationClubs("europe"), 12);
  quota(champions.southAmerica,
    ALL_CLUBS.filter((c) => c.leagueId === "brazil" || c.leagueId === "argentina")
      .sort((a, b) => b.tier - a.tier), 6);
  quota(champions.africa, confederationClubs("africa"), 4);
  quota(champions.asia, confederationClubs("asia"), 4);
  quota(champions.northAmerica,
    ALL_CLUBS.filter((c) => c.leagueId === "usa").sort((a, b) => b.tier - a.tier), 4);
  // Oceania + host slots: strongest clubs not already in.
  for (const club of [...ALL_CLUBS].sort((a, b) => b.tier - a.tier)) {
    if (selected.length >= 32) break;
    add(club);
  }
  // If the manager's club earned a place by strength it is already in;
  // a continental champion manager is in through his quota above.
  void managerClub;
  return selected;
}

// ---------------------------------------------------------------- scheduling
/** League round before which a continental matchday is played. */
function scheduledRoundFor(run: CupRun, md: number): number {
  const total = leagueRounds(run.leagueId);
  if (run.format === "cwc" || run.format === "playoffs") return total + 1;
  const scale = (base: number) =>
    Math.max(2, Math.min(total, Math.round(base * total / 38)));
  const bases: Record<string, number[]> = {
    // 8 league-phase MDs, playoff x2, R16 x2, QF x2, SF x2, final
    leaguePhase8: [3, 6, 9, 12, 15, 18, 21, 24, 26, 27, 29, 30, 32, 33, 35, 36, 38],
    leaguePhase6: [4, 8, 12, 16, 20, 24, 26, 27, 29, 30, 32, 33, 35, 36, 37, 38, 38],
    // 6 group MDs, QF x2, SF x2, final (x2 for CAF)
    groups: [3, 6, 10, 13, 17, 20, 25, 26, 30, 31, 34, 35],
    // R16 x2, QF x2, SF x2, final
    knockout: [6, 9, 15, 18, 24, 27, 33],
  };
  const key = run.format === "leaguePhase"
    ? (run.compId === "uecl" ? "leaguePhase6" : "leaguePhase8")
    : run.format === "groups" ? "groups" : "knockout";
  const list = bases[key] as number[];
  return scale(list[Math.min(md - 1, list.length - 1)] as number);
}

const GROUP_LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];

/** Round-robin rounds (circle method) for a set of club ids. */
function rrRounds(idsIn: string[]): { homeId: string; awayId: string }[][] {
  const ids: (string | null)[] = [...idsIn];
  if (ids.length % 2 === 1) ids.push(null);
  const n = ids.length;
  const rounds: { homeId: string; awayId: string }[][] = [];
  let ring = [...ids];
  for (let r = 0; r < n - 1; r += 1) {
    const round: { homeId: string; awayId: string }[] = [];
    for (let i = 0; i < n / 2; i += 1) {
      const a = ring[i];
      const b = ring[n - 1 - i];
      if (!a || !b) continue;
      const homeFirst = (r + i) % 2 === 0;
      round.push(homeFirst ? { homeId: a, awayId: b } : { homeId: b, awayId: a });
    }
    rounds.push(round);
    ring = [ring[0] as string | null, ring[n - 1] as string | null, ...ring.slice(1, n - 1)];
  }
  return rounds;
}

function baseRun(args: {
  compId: string; nameAr: string; club: Club; seasonYear: number;
  format: CupRun["format"]; teams: Club[];
}): CupRun {
  return {
    compId: args.compId,
    nameAr: args.nameAr,
    leagueId: args.club.leagueId,
    kind: "continental",
    stage: 0,
    opponentId: "",
    venue: "home",
    scheduledRound: 2,
    status: "alive",
    seasonYear: args.seasonYear,
    results: [],
    format: args.format,
    clubId: args.club.id,
    phase: "",
    teams: args.teams.map((c) => c.id),
    fixtures: [],
    championId: null,
  };
}

/** Point the run at the manager's next fixture (opponent/venue/date). */
export function refreshNext(run: CupRun): ContFixture | null {
  const next = nextFixture(run);
  if (next && run.clubId) {
    run.opponentId = next.homeId === run.clubId ? next.awayId : next.homeId;
    run.venue = next.homeId === run.clubId ? "home" : "away";
    run.phase = next.label;
    run.scheduledRound = scheduledRoundFor(run, next.md);
    run.stage = next.label.includes("النهائي") ? 3
      : next.label.includes("نصف") ? 2
      : next.label.includes("ربع") ? 1 : 0;
  }
  return next;
}

export function nextFixture(run: CupRun): ContFixture | null {
  if (!run.clubId || run.status !== "alive") return null;
  const mine = (run.fixtures ?? [])
    .filter((f) => !f.played && (f.homeId === run.clubId || f.awayId === run.clubId))
    .sort((a, b) => a.md - b.md);
  return mine[0] ?? null;
}

/** Is the manager's next match a decider (extra time/shootout on a level
 *  aggregate), and what is the first-leg score if it is a second leg? */
export function nextMatchKind(run: CupRun): {
  decider: boolean;
  aggregateFirstLeg: { home: number; away: number } | null;
  label: string;
} {
  const next = nextFixture(run);
  if (!next || !run.clubId) {
    return { decider: true, aggregateFirstLeg: null, label: run.phase ?? "" };
  }
  if (next.tie === undefined) {
    // League-phase / group match: draws stand.
    return { decider: false, aggregateFirstLeg: null, label: next.label };
  }
  if (next.leg === 1) {
    return { decider: false, aggregateFirstLeg: null, label: next.label };
  }
  if (next.leg === 2) {
    const first = (run.fixtures ?? []).find(
      (f) => f.tie === next.tie && f.leg === 1 && f.md < next.md
        && ((f.homeId === next.homeId && f.awayId === next.awayId)
          || (f.homeId === next.awayId && f.awayId === next.homeId)),
    );
    const firstLeg = first
      ? {
          home: first.homeId === next.homeId ? first.homeGoals : first.awayGoals,
          away: first.homeId === next.homeId ? first.awayGoals : first.homeGoals,
        }
      : { home: 0, away: 0 };
    return { decider: true, aggregateFirstLeg: firstLeg, label: next.label };
  }
  // Single-leg knockout (playoffs, CWC knockouts, finals).
  return { decider: true, aggregateFirstLeg: null, label: next.label };
}

// ------------------------------------------------------------------- tables
export interface ContTableRow {
  clubId: string;
  played: number; won: number; drawn: number; lost: number;
  gf: number; ga: number; gd: number; points: number;
}

/** League-phase table, or one group's table when `group` is given. */
export function runTable(run: CupRun, group?: string): ContTableRow[] {
  const ids = group !== undefined
    ? (run.groups?.[GROUP_LETTERS.indexOf(group)] ?? [])
    : (run.teams ?? []);
  const rows = new Map<string, ContTableRow>();
  for (const id of ids) {
    rows.set(id, {
      clubId: id, played: 0, won: 0, drawn: 0, lost: 0,
      gf: 0, ga: 0, gd: 0, points: 0,
    });
  }
  for (const f of run.fixtures ?? []) {
    if (!f.played || f.tie !== undefined) continue;
    if (group !== undefined && f.group !== group) continue;
    const home = rows.get(f.homeId);
    const away = rows.get(f.awayId);
    if (!home || !away) continue;
    home.played += 1;
    away.played += 1;
    home.gf += f.homeGoals;
    home.ga += f.awayGoals;
    away.gf += f.awayGoals;
    away.ga += f.homeGoals;
    if (f.homeGoals > f.awayGoals) {
      home.won += 1; home.points += 3; away.lost += 1;
    } else if (f.homeGoals < f.awayGoals) {
      away.won += 1; away.points += 3; home.lost += 1;
    } else {
      home.drawn += 1; away.drawn += 1;
      home.points += 1; away.points += 1;
    }
  }
  const out = [...rows.values()];
  for (const row of out) row.gd = row.gf - row.ga;
  const tierOf = (id: string) => clubById(id)?.tier ?? 0;
  out.sort((a, b) =>
    b.points - a.points || b.gd - a.gd || b.gf - a.gf || b.won - a.won
    || tierOf(b.clubId) - tierOf(a.clubId));
  return out;
}

// ------------------------------------------------------------------ creation
/** Create a continental run in the competition's current system. */
export function createContinentalRun(args: {
  comp: CountryCompetition; club: Club; career: CareerState;
}): CupRun {
  const { comp, club, career } = args;
  const format = comp.format ?? "knockout";
  const field = continentalField(career, comp.id, club);
  const run = baseRun({
    compId: comp.id, nameAr: comp.nameAr, club,
    seasonYear: career.seasonYear, format, teams: field,
  });
  const fixtures: ContFixture[] = [];

  if (format === "leaguePhase") {
    // Pots by strength, interleaved so the 8 opponents mix strong and
    // weaker sides like the real draw (4 home, 4 away).
    const sorted = [...field].sort((a, b) => b.tier - a.tier);
    const pots = [0, 1, 2, 3].map((p) => shuffle(sorted.slice(p * 9, p * 9 + 9)));
    const order: string[] = [];
    for (let i = 0; i < 9; i += 1) {
      for (const pot of pots) {
        const c = pot[i];
        if (c) order.push(c.id);
      }
    }
    const matchdays = comp.id === "uecl" ? 6 : 8;
    const rounds = rrRounds(order).slice(0, matchdays);
    rounds.forEach((round, r) => {
      for (const f of round) {
        fixtures.push({
          md: r + 1, label: `مرحلة الدوري · الجولة ${r + 1}`,
          homeId: f.homeId, awayId: f.awayId,
          homeGoals: 0, awayGoals: 0, played: false,
        });
      }
    });
  } else if (format === "groups") {
    const sorted = [...field].sort((a, b) => b.tier - a.tier);
    const groups: string[][] = [[], [], [], []];
    sorted.forEach((c, i) => {
      const row = Math.floor(i / 4);
      const col = row % 2 === 0 ? i % 4 : 3 - (i % 4);
      (groups[col] as string[]).push(c.id);
    });
    run.groups = groups;
    groups.forEach((group, gi) => {
      const letter = GROUP_LETTERS[gi] as string;
      const first = rrRounds(shuffle(group));
      const all = [...first, ...[...first].reverse().map(
        (round) => round.map((f) => ({ homeId: f.awayId, awayId: f.homeId })),
      )];
      all.forEach((round, r) => {
        for (const f of round) {
          fixtures.push({
            md: r + 1, label: `المجموعة ${letter} · الجولة ${r + 1}`,
            homeId: f.homeId, awayId: f.awayId,
            homeGoals: 0, awayGoals: 0, played: false, group: letter,
          });
        }
      });
    });
  } else {
    // Two-legged knockout from the round of 16, seeded by strength.
    const seeded = [...field].sort((a, b) => b.tier - a.tier);
    const pairs: [string, string][] = [];
    for (let i = 0; i < 8; i += 1) {
      pairs.push([(seeded[i] as Club).id, (seeded[15 - i] as Club).id]);
    }
    addKoRound(run, fixtures, "دور الـ16", pairs, 1, true);
  }

  run.fixtures = fixtures;
  refreshNext(run);
  return run;
}

/** Club World Cup run: 8 groups of 4, single round, then knockouts. */
export function createClubWorldCupRun(args: {
  club: Club; seasonYear: number; field: Club[];
}): CupRun {
  const run = baseRun({
    compId: "cwc", nameAr: "كأس العالم للأندية", club: args.club,
    seasonYear: args.seasonYear, format: "cwc", teams: args.field,
  });
  run.kind = "continental";
  const sorted = [...args.field].sort((a, b) => b.tier - a.tier);
  const groups: string[][] = Array.from({ length: 8 }, () => []);
  sorted.forEach((c, i) => {
    const row = Math.floor(i / 8);
    const col = row % 2 === 0 ? i % 8 : 7 - (i % 8);
    (groups[col] as string[]).push(c.id);
  });
  run.groups = groups;
  const fixtures: ContFixture[] = [];
  groups.forEach((group, gi) => {
    const letter = GROUP_LETTERS[gi] as string;
    rrRounds(shuffle(group)).forEach((round, r) => {
      for (const f of round) {
        fixtures.push({
          md: r + 1, label: `المجموعة ${letter} · الجولة ${r + 1}`,
          homeId: f.homeId, awayId: f.awayId,
          homeGoals: 0, awayGoals: 0, played: false, group: letter,
        });
      }
    });
  });
  run.fixtures = fixtures;
  if (!args.field.some((c) => c.id === args.club.id)) {
    // Not qualified: the tournament still happens and the champion is
    // known, but there is nothing for the manager to play.
    run.status = "out";
    simulateRest(run);
  } else {
    refreshNext(run);
  }
  return run;
}

/** League playoff run (MLS Cup / Argentina / DR Congo), single-leg. */
export function createPlayoffRun(args: {
  compId: string; nameAr: string; club: Club; seasonYear: number;
  pairs: [string, string][];
}): CupRun {
  const teams = args.pairs.flatMap(([a, b]) => [a, b])
    .map((id) => clubById(id)).filter((c): c is Club => c !== null);
  const run = baseRun({
    compId: args.compId, nameAr: args.nameAr, club: args.club,
    seasonYear: args.seasonYear, format: "playoffs", teams,
  });
  run.kind = "cup";
  const fixtures: ContFixture[] = [];
  const label = args.pairs.length >= 8 ? "دور الـ16"
    : args.pairs.length === 4 ? "ربع النهائي" : "نصف النهائي";
  addKoRound(run, fixtures, label, args.pairs, 1, false);
  run.fixtures = fixtures;
  if (!teams.some((c) => c.id === args.club.id)) {
    run.status = "out";
    simulateRest(run);
  } else {
    refreshNext(run);
  }
  return run;
}

/** Append a knockout round's fixtures (one or two legs) to the list. */
function addKoRound(
  run: CupRun, fixtures: ContFixture[], label: string,
  pairs: [string, string][], startMd: number, twoLegs: boolean,
): void {
  const base = Math.max(0, ...fixtures.map((f) => f.tie ?? 0));
  pairs.forEach(([a, b], i) => {
    const tie = base + i + 1;
    fixtures.push({
      md: startMd, label: twoLegs ? `${label} · الذهاب` : label,
      homeId: a, awayId: b, homeGoals: 0, awayGoals: 0,
      played: false, tie, leg: twoLegs ? 1 : undefined,
    });
    if (twoLegs) {
      fixtures.push({
        md: startMd + 1, label: `${label} · الإياب`,
        homeId: b, awayId: a, homeGoals: 0, awayGoals: 0,
        played: false, tie, leg: 2,
      });
    }
  });
  void run;
}

// --------------------------------------------------------------- progression
export interface RunOutcome {
  coins: number;
  xp: number;
  popularity: number;
  notes: string[];
  /** Manager just won the whole competition. */
  champion: boolean;
  /** Manager was just eliminated. */
  eliminated: boolean;
  /** Phase the manager advanced into, when he did. */
  advancedTo: string | null;
}

function simulateFixture(f: ContFixture): void {
  const home = clubById(f.homeId);
  const away = clubById(f.awayId);
  if (!home || !away) {
    f.played = true;
    return;
  }
  const score = simScore(home, away);
  f.homeGoals = score.homeGoals;
  f.awayGoals = score.awayGoals;
  f.played = true;
}

/** Winner of a completed tie, or null while it is still open. */
function tieWinner(run: CupRun, tie: number): string | null {
  const legs = (run.fixtures ?? []).filter((f) => f.tie === tie);
  if (legs.length === 0 || legs.some((f) => !f.played)) return null;
  const [first] = legs as [ContFixture];
  if (legs.length === 1) {
    if (first.homeGoals !== first.awayGoals) {
      return first.homeGoals > first.awayGoals ? first.homeId : first.awayId;
    }
    if (first.shootout) {
      const [h, a] = first.shootout.split("-").map(Number);
      return (h ?? 0) > (a ?? 0) ? first.homeId : first.awayId;
    }
    return null;
  }
  const agg = new Map<string, number>();
  for (const leg of legs) {
    agg.set(leg.homeId, (agg.get(leg.homeId) ?? 0) + leg.homeGoals);
    agg.set(leg.awayId, (agg.get(leg.awayId) ?? 0) + leg.awayGoals);
  }
  const [aId, bId] = [first.homeId, first.awayId];
  const aGoals = agg.get(aId) ?? 0;
  const bGoals = agg.get(bId) ?? 0;
  if (aGoals !== bGoals) return aGoals > bGoals ? aId : bId;
  const decider = legs.find((f) => f.shootout);
  if (decider?.shootout) {
    const [h, a] = decider.shootout.split("-").map(Number);
    return (h ?? 0) > (a ?? 0) ? decider.homeId : decider.awayId;
  }
  return null;
}

/** Simulate every remaining fixture and build out the bracket to a champion. */
export function simulateRest(run: CupRun): void {
  let guard = 0;
  while (!run.championId && guard < 40) {
    guard += 1;
    const pending = (run.fixtures ?? []).filter((f) => !f.played);
    for (const f of pending) {
      simulateFixture(f);
      resolveSimulatedDecider(run, f);
    }
    if (!advanceBracket(run, true)) break;
  }
}

/** A simulated decider that ends level on aggregate goes to penalties. */
function resolveSimulatedDecider(run: CupRun, f: ContFixture): void {
  if (f.tie === undefined) return;
  const legs = (run.fixtures ?? []).filter((x) => x.tie === f.tie);
  const isDecider = legs.length === 1 || f.leg === 2;
  if (!isDecider || legs.some((x) => !x.played)) return;
  if (tieWinner(run, f.tie) !== null) return;
  const so = simShootout();
  f.shootout = `${so.home}-${so.away}`;
}

const KO_LABELS = ["دور الـ16", "ربع النهائي", "نصف النهائي", "النهائي"];

/** Next knockout label after `label`, by remaining team count. */
function koLabelFor(teamsLeft: number): string {
  return teamsLeft >= 16 ? "دور الـ16"
    : teamsLeft === 8 ? "ربع النهائي"
    : teamsLeft === 4 ? "نصف النهائي" : "النهائي";
}

function twoLegged(run: CupRun, label: string): boolean {
  if (run.format === "cwc" || run.format === "playoffs") return false;
  if (label === "النهائي") {
    // CAF finals are two-legged; UEFA/Libertadores/AFC finals are one match.
    return run.compId === "caf-cl" || run.compId === "caf-cc";
  }
  return true;
}

/**
 * After a matchday completes, build the next phase: league-phase table
 * into playoff/R16, groups into quarter-finals, knockout winners into
 * the next round, or crown the champion. Returns true when it built
 * something. `simulating` = manager already out, build everything.
 */
function advanceBracket(run: CupRun, simulating = false): boolean {
  const fixtures = run.fixtures ?? [];
  const maxMd = Math.max(0, ...fixtures.map((f) => f.md));
  const allPlayed = fixtures.every((f) => f.played);
  if (!allPlayed) return false;

  const koFixtures = fixtures.filter((f) => f.tie !== undefined);
  const hasKo = koFixtures.length > 0;

  if (!hasKo) {
    // First knockout phase from the league phase / groups.
    if (run.format === "leaguePhase") {
      const table = runTable(run);
      const top8 = table.slice(0, 8).map((r) => r.clubId);
      const playoff = table.slice(8, 24).map((r) => r.clubId);
      // Playoff: 9th v 24th, 10th v 23rd, ... like the real bracket.
      const pairs: [string, string][] = [];
      for (let i = 0; i < 8; i += 1) {
        pairs.push([playoff[i] as string, playoff[15 - i] as string]);
      }
      run.phase = "ملحق دور الـ16";
      // Stash the top 8 in groups[0] until the R16 draw is built.
      run.groups = [top8];
      addKoRound(run, fixtures, "ملحق دور الـ16", pairs, maxMd + 1, true);
      return true;
    }
    if (run.format === "groups" || run.format === "cwc") {
      const groups = run.groups ?? [];
      const winners: string[] = [];
      const runners: string[] = [];
      groups.forEach((_, gi) => {
        const table = runTable(run, GROUP_LETTERS[gi]);
        winners.push((table[0] as ContTableRow).clubId);
        runners.push((table[1] as ContTableRow).clubId);
      });
      const pairs: [string, string][] = [];
      if (groups.length === 8) {
        // CWC round of 16: 1A v 2B, 1B v 2A, 1C v 2D, ...
        for (let i = 0; i < 8; i += 2) {
          pairs.push([winners[i] as string, runners[i + 1] as string]);
          pairs.push([winners[i + 1] as string, runners[i] as string]);
        }
        addKoRound(run, fixtures, "دور الـ16", pairs, maxMd + 1, false);
      } else {
        pairs.push(
          [winners[0] as string, runners[1] as string],
          [winners[1] as string, runners[0] as string],
          [winners[2] as string, runners[3] as string],
          [winners[3] as string, runners[2] as string],
        );
        addKoRound(run, fixtures, "ربع النهائي", pairs, maxMd + 1, twoLegged(run, "ربع النهائي"));
      }
      return true;
    }
    return false;
  }

  // Knockout phase: collect winners of the latest round.
  const latestMd = Math.max(...koFixtures.map((f) => f.md));
  const latestLabel = (koFixtures.find((f) => f.md === latestMd) as ContFixture).label
    .replace(/ · (الذهاب|الإياب)$/, "");
  const roundTies = [...new Set(
    koFixtures.filter((f) => f.label.startsWith(latestLabel)).map((f) => f.tie as number),
  )];
  const winners = roundTies
    .map((tie) => tieWinner(run, tie))
    .filter((id): id is string => id !== null);
  if (winners.length !== roundTies.length) return false;

  if (latestLabel === "ملحق دور الـ16") {
    const top8 = run.groups?.[0] ?? [];
    // Seeded R16: 1st v lowest playoff winner, 2nd v next, ...
    const seededWinners = [...winners].reverse();
    const pairs: [string, string][] = top8.map((id, i) =>
      [id, seededWinners[i] as string] as [string, string]);
    run.groups = undefined;
    addKoRound(run, fixtures, "دور الـ16", pairs, maxMd + 1, true);
    return true;
  }
  if (winners.length === 1) {
    run.championId = winners[0] as string;
    return true;
  }
  const label = koLabelFor(winners.length);
  const pairs: [string, string][] = [];
  for (let i = 0; i + 1 < winners.length; i += 2) {
    pairs.push([winners[i] as string, winners[i + 1] as string]);
  }
  addKoRound(run, fixtures, label, pairs, maxMd + 1, twoLegged(run, label));
  void simulating;
  return true;
}

/** Is the manager still in the competition after the latest phase? */
function managerAlive(run: CupRun): boolean {
  if (!run.clubId) return false;
  if (run.championId) return run.championId === run.clubId;
  // Top-8 league-phase finishers wait for the playoff winners.
  if (run.groups?.[0]?.includes(run.clubId)) return true;
  return (run.fixtures ?? []).some(
    (f) => !f.played && (f.homeId === run.clubId || f.awayId === run.clubId),
  );
}

/**
 * Record the manager's match result, simulate the rest of the matchday,
 * advance the bracket, and report rewards/notes. `gf/ga` are from the
 * manager club's perspective; `shootoutWon` decides a level decider.
 */
export function applyContinentalResult(
  run: CupRun, gf: number, ga: number, shootoutWon: boolean,
  shootoutScore: string | null,
): RunOutcome {
  const outcome: RunOutcome = {
    coins: 0, xp: 0, popularity: 0, notes: [],
    champion: false, eliminated: false, advancedTo: null,
  };
  const mine = nextFixture(run);
  if (!mine || !run.clubId) return outcome;
  const iAmHome = mine.homeId === run.clubId;
  mine.homeGoals = iAmHome ? gf : ga;
  mine.awayGoals = iAmHome ? ga : gf;
  mine.played = true;
  if (shootoutScore) {
    mine.shootout = iAmHome
      ? shootoutScore
      : shootoutScore.split("-").reverse().join("-");
  } else if (mine.tie !== undefined && (mine.leg === 2 || mine.leg === undefined)) {
    // Decider level on aggregate but no shootout recorded (quick-sim
    // safety): settle it by the reported winner.
    const winner = tieWinner(run, mine.tie);
    if (winner === null) {
      mine.shootout = iAmHome
        ? (shootoutWon ? "4-2" : "2-4")
        : (shootoutWon ? "2-4" : "4-2");
    }
  }
  run.results = [...(run.results ?? []), {
    stage: run.stage,
    label: mine.label,
    opponentId: iAmHome ? mine.awayId : mine.homeId,
    venue: iAmHome ? "home" : "away",
    homeGoals: gf, awayGoals: ga,
    shootout: shootoutScore,
    won: gf > ga || (gf === ga && shootoutWon),
    round: run.scheduledRound,
  }];

  // Everyone else in the same matchday plays too.
  for (const f of run.fixtures ?? []) {
    if (f.md === mine.md && !f.played) {
      simulateFixture(f);
      resolveSimulatedDecider(run, f);
    }
  }
  // Second legs of other ties whose first leg was this matchday's pair
  // are simulated when their matchday comes; but if the manager's tie is
  // decided and the round is otherwise complete, advance now.
  let guard = 0;
  while (guard < 10) {
    guard += 1;
    const before = (run.fixtures ?? []).length;
    const built = advanceBracket(run);
    if (!built) break;
    if ((run.fixtures ?? []).length === before && !run.championId) break;
    // If the manager is out of the newly built phase, finish the
    // tournament in the background so the champion is known.
    if (!managerAlive(run) && !run.championId) {
      simulateRest(run);
      break;
    }
    if (run.championId) break;
    // New phase built and manager is in it: stop, he plays next.
    if (nextFixture(run)) break;
    // Manager is waiting (top-8 league phase): the playoff round plays
    // out now and the round of 16 is drawn.
    if (managerAlive(run)) {
      for (const f of run.fixtures ?? []) {
        if (!f.played) {
          simulateFixture(f);
          resolveSimulatedDecider(run, f);
        }
      }
      continue;
    }
    break;
  }

  const wonMatch = gf > ga;
  const drewMatch = gf === ga;
  const isCwc = run.format === "cwc";
  if (run.championId === run.clubId) {
    run.status = "won";
    outcome.champion = true;
    outcome.coins = isCwc ? 350 : run.format === "playoffs" ? 140 : 200;
    outcome.xp = isCwc ? 300 : 180;
    outcome.popularity = isCwc ? 10 : 7;
  } else if (!managerAlive(run)) {
    run.status = "out";
    outcome.eliminated = true;
    if (!run.championId) simulateRest(run);
  } else {
    const next = refreshNext(run);
    outcome.advancedTo = next?.label ?? null;
    if (mine.tie !== undefined && mine.leg !== 1) {
      outcome.coins = 25;
      outcome.xp = 30;
      outcome.notes.push(`تأهلت إلى ${next?.label ?? "الدور التالي"} في ${run.nameAr} · +25 كوين`);
    } else if (wonMatch) {
      outcome.coins = isCwc ? 15 : 10;
      outcome.xp = 15;
    } else if (drewMatch && mine.tie === undefined) {
      outcome.coins = 4;
      outcome.xp = 6;
    }
  }
  if (run.status === "alive") refreshNext(run);
  return outcome;
}

/** Human label for where the manager stands in the run right now. */
export function runStatusLabel(run: CupRun): string {
  if (run.status === "won") return `بطل ${run.nameAr} هذا الموسم! 🏆`;
  if (run.status === "out") {
    const champ = run.championId ? clubById(run.championId) : null;
    return champ
      ? `خرجت من البطولة · البطل ${champ.nameAr}`
      : "خرجت من البطولة";
  }
  return run.phase ?? "";
}

export { KO_LABELS };
