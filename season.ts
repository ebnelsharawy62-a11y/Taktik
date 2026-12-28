// Season / tournament mode for تكتيك.
// Generic by design: a season is configured per league (legs, yellow-card
// suspension limit), so adding another league's tournament later is a config
// entry + a menu button, not a rewrite. v1 ships the Egyptian league.
import {
  COMPETITIONS, FORMATIONS, LEAGUES, TACTIC_PRESETS, autoLineup, benchPlayers,
  bestAssignment, clubById, formationById, leagueFormatInfo,
  type Club, type Formation, type SetPieceRoles, type Tactics,
} from "./data";
import {
  PAUSED_PHASES, createMatch, startNextPeriod, stepMinute, stepShootoutKick,
  type MatchState,
} from "./engine";
import { derbyOf } from "./career";

export interface SeasonConfig {
  leagueId: string;
  legs: number; // 2 = home & away
  yellowLimit: number; // accumulated yellows that trigger a suspension
}

export const SEASON_CONFIGS: Record<string, SeasonConfig> = {
  egypt: { leagueId: "egypt", legs: 2, yellowLimit: 3 },
  england: { leagueId: "england", legs: 2, yellowLimit: 5 },
  // K League 1 plays a triple round-robin (33 rounds).
  "south-korea": { leagueId: "south-korea", legs: 3, yellowLimit: 4 },
};

/** Any league in the data file is playable: double round-robin by default. */
export function seasonConfig(leagueId: string): SeasonConfig {
  return SEASON_CONFIGS[leagueId] ?? { leagueId, legs: 2, yellowLimit: 4 };
}

/** Resolves a club id to its live squad (transfers/growth applied). */
export type ClubResolver = (id: string) => Club | null;

export interface FixtureScorer {
  name: string;
  /** Stable player identity when known; old saves may not carry it. */
  playerKey?: string;
  clubId: string;
  minute: number;
  penalty: boolean;
}

export interface SeasonFixture {
  round: number; // 1-based
  homeId: string;
  awayId: string;
  played: boolean;
  homeGoals: number;
  awayGoals: number;
  scorers: FixtureScorer[];
}

export interface PlayerSeasonStat {
  name: string;
  playerKey?: string;
  clubId: string;
  goals: number;
  yellows: number;
  reds: number;
  /** Yellows since the last accumulation suspension. */
  yellowStreak: number;
}

export interface Unavailable {
  reason: "suspension" | "injury";
  roundsLeft: number;
  note: string; // Arabic reason shown in the UI
  severity?: "minor" | "medium" | "serious" | "long";
}

export interface SeasonState {
  version: 1;
  leagueId: string;
  myClubId: string;
  createdAt: string;
  /** Next round to play (1-based). totalRounds + 1 = season finished. */
  currentRound: number;
  totalRounds: number;
  fixtures: SeasonFixture[];
  stats: Record<string, PlayerSeasonStat>; // `${clubId}|${playerKey ?? name}` (old saves: name)
  /** clubId -> player name -> why they miss the upcoming round(s). */
  unavailable: Record<string, Record<string, Unavailable>>;
  /** Split-league structure (MLS conferences, Argentina/DR Congo zones). */
  format?: "standard" | "zones" | "single";
  /** clubId -> zone id, for conference/zone tables and playoffs. */
  zones?: Record<string, string>;
}

export interface DisciplineEvent {
  clubId: string;
  player: string;
  playerKey?: string;
  kind: "yellow" | "red" | "injury";
  secondYellow?: boolean;
}

export interface FixtureResult {
  homeGoals: number;
  awayGoals: number;
  scorers: FixtureScorer[];
  discipline: DisciplineEvent[];
  /** Minutes played per player, for fitness drain. */
  minutes?: { clubId: string; name: string; minutes: number }[];
}

// ------------------------------------------------------------------ creation
function shuffled<T>(arr: T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

/** Round-robin fixtures (circle method) for one set of clubs. */
function roundRobin(
  memberIds: string[], legs: number, roundOffset = 0,
): { fixtures: SeasonFixture[]; rounds: number } {
  const ids: (string | null)[] = shuffled(memberIds);
  if (ids.length % 2 === 1) ids.push(null); // bye
  const n = ids.length;
  const roundsPerLeg = n - 1;

  const firstLeg: SeasonFixture[] = [];
  let ring = [...ids];
  for (let r = 0; r < roundsPerLeg; r += 1) {
    for (let i = 0; i < n / 2; i += 1) {
      const a = ring[i];
      const b = ring[n - 1 - i];
      if (!a || !b) continue;
      // alternate venues so nobody gets a long run of home/away games
      const homeFirst = (r + i) % 2 === 0;
      firstLeg.push({
        round: roundOffset + r + 1,
        homeId: homeFirst ? a : b,
        awayId: homeFirst ? b : a,
        played: false, homeGoals: 0, awayGoals: 0, scorers: [],
      });
    }
    ring = [ring[0] as string | null, ring[n - 1] as string | null, ...ring.slice(1, n - 1)];
  }

  const fixtures = [...firstLeg];
  const byRound = new Map<number, SeasonFixture[]>();
  for (const f of firstLeg) {
    const list = byRound.get(f.round) ?? [];
    list.push(f);
    byRound.set(f.round, list);
  }
  for (let leg = 1; leg < legs; leg += 1) {
    // return leg in reverse round order, venues swapped
    for (let r = roundsPerLeg; r >= 1; r -= 1) {
      for (const f of byRound.get(roundOffset + r) ?? []) {
        fixtures.push({
          round: roundOffset + leg * roundsPerLeg + (roundsPerLeg - r + 1),
          homeId: leg % 2 === 1 ? f.awayId : f.homeId,
          awayId: leg % 2 === 1 ? f.homeId : f.awayId,
          played: false, homeGoals: 0, awayGoals: 0, scorers: [],
        });
      }
    }
  }
  return { fixtures, rounds: roundsPerLeg * legs };
}

/**
 * Create a league season in the league's real system: plain double
 * round-robin for most, conferences/zones with cross-zone rounds for
 * MLS/Argentina/DR Congo, one leg for Sudan's 33-club league.
 */
export function createSeason(
  leagueId: string, myClubId: string, clubIds?: string[],
): SeasonState | null {
  const league = LEAGUES.find((l) => l.id === leagueId);
  const config = seasonConfig(leagueId);
  const memberIds = clubIds && clubIds.length >= 4
    ? clubIds
    : league?.clubs.map((c) => c.id) ?? [];
  if (!league || !memberIds.includes(myClubId)) return null;
  const info = leagueFormatInfo(leagueId);

  if (info.format === "zones") {
    const zones: Record<string, string> = {};
    const byZone = new Map<string, string[]>();
    for (const id of memberIds) {
      const zone = clubById(id)?.zone ?? "a";
      zones[id] = zone;
      const list = byZone.get(zone) ?? [];
      list.push(id);
      byZone.set(zone, list);
    }
    const zoneIds = [...byZone.keys()].sort();
    if (zoneIds.length === 2) {
      const fixtures: SeasonFixture[] = [];
      let zoneRounds = 0;
      const zoneRrs = zoneIds.map((zone) => ({
        zone, rr: roundRobin(byZone.get(zone) ?? [], 2),
      }));
      zoneRounds = Math.max(...zoneRrs.map((z) => z.rr.rounds), 0);
      for (const { zone, rr } of zoneRrs) {
        fixtures.push(...rr.fixtures);
        // Unequal zones (DR Congo 16+14): the smaller zone plays extra
        // rounds from a third leg so every club finishes on the same
        // number of matches and the overall table/relegation compare
        // like with like. Extra fixtures sit in the final rounds,
        // alongside the larger zone's closing rounds.
        const missing = zoneRounds - rr.rounds;
        if (missing > 0) {
          const third = roundRobin(byZone.get(zone) ?? [], 3);
          const extra = third.fixtures.filter(
            (f) => f.round > rr.rounds && f.round <= rr.rounds + missing,
          );
          for (const f of extra) {
            fixtures.push({ ...f, round: zoneRounds - missing + (f.round - rr.rounds) });
          }
        }
      }
      // Cross-zone rounds (MLS inter-conference games, Argentina's
      // interzonal clásicos): everyone plays once per round.
      const cross = info.crossRounds ?? 0;
      const [za, zb] = zoneIds as [string, string];
      const aIds = shuffled(byZone.get(za) ?? []);
      const bIds = shuffled(byZone.get(zb) ?? []);
      const pairs = Math.min(aIds.length, bIds.length);
      for (let r = 0; r < cross; r += 1) {
        for (let i = 0; i < pairs; i += 1) {
          const a = aIds[i] as string;
          const b = bIds[(i + r * 3) % bIds.length] as string;
          const aHome = (r + i) % 2 === 0;
          fixtures.push({
            round: zoneRounds + r + 1,
            homeId: aHome ? a : b,
            awayId: aHome ? b : a,
            played: false, homeGoals: 0, awayGoals: 0, scorers: [],
          });
        }
      }
      fixtures.sort((x, y) => x.round - y.round);
      return {
        version: 1, leagueId, myClubId,
        createdAt: new Date().toISOString(),
        currentRound: 1,
        totalRounds: zoneRounds + cross,
        fixtures, stats: {}, unavailable: {},
        format: "zones", zones,
      };
    }
  }

  const legs = info.format === "single" ? 1 : info.legs ?? config.legs;
  const rr = roundRobin(memberIds, legs);
  rr.fixtures.sort((a, b) => a.round - b.round);
  return {
    version: 1,
    leagueId,
    myClubId,
    createdAt: new Date().toISOString(),
    currentRound: 1,
    totalRounds: rr.rounds,
    fixtures: rr.fixtures,
    stats: {},
    unavailable: {},
    format: info.format,
  };
}

/** Table rows for one conference/zone of a split league. */
export function zoneTable(season: SeasonState, zone: string): TableRow[] {
  return leagueTable(season).filter(
    (row) => (season.zones?.[row.club.id] ?? clubById(row.club.id)?.zone) === zone,
  );
}

export function seasonFinished(season: SeasonState): boolean {
  return season.currentRound > season.totalRounds;
}

export function roundFixtures(season: SeasonState, round: number): SeasonFixture[] {
  return season.fixtures.filter((f) => f.round === round);
}

export function myFixture(season: SeasonState, round = season.currentRound): SeasonFixture | null {
  return season.fixtures.find(
    (f) => f.round === round && (f.homeId === season.myClubId || f.awayId === season.myClubId),
  ) ?? null;
}

export function unavailableNames(season: SeasonState, clubId: string): Set<string> {
  return new Set(Object.keys(season.unavailable[clubId] ?? {}));
}

/** Replace unavailable / duplicate picks in a lineup with the best available. */
export function sanitizeLineup(
  club: Club,
  formation: Formation,
  lineup: Record<string, string>,
  unavailable: Set<string>,
): Record<string, string> {
  const used = new Set<string>();
  const out: Record<string, string> = {};
  // keep the manager's valid picks first
  for (const slot of formation.slots) {
    const name = lineup[slot.key];
    if (name && !unavailable.has(name) && !used.has(name)
      && club.players.some((p) => p.name === name)) {
      out[slot.key] = name;
      used.add(name);
    }
  }
  // Fill the gaps by exact-position fit (a missing RW is covered by the
  // best available winger, not just the best-rated spare man).
  const emptySlots = formation.slots.filter((slot) => !out[slot.key]);
  if (emptySlots.length > 0) {
    const available = club.players.filter(
      (p) => !unavailable.has(p.name) && !used.has(p.name),
    );
    Object.assign(out, bestAssignment(available, emptySlots));
  }
  return out;
}

// --------------------------------------------------------------------- table
export interface TableRow {
  club: Club;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  gf: number;
  ga: number;
  gd: number;
  points: number;
  form: ("W" | "D" | "L")[]; // oldest → newest, last 5
}

export function leagueTable(season: SeasonState): TableRow[] {
  // Rows come from the fixtures themselves, so promotion/relegation member
  // swaps and every league size work without special cases.
  const rows = new Map<string, TableRow>();
  for (const f of season.fixtures) {
    for (const id of [f.homeId, f.awayId]) {
      if (!rows.has(id)) {
        const club = clubById(id);
        if (!club) continue;
        rows.set(id, {
          club, played: 0, won: 0, drawn: 0, lost: 0,
          gf: 0, ga: 0, gd: 0, points: 0, form: [],
        });
      }
    }
  }
  const played = season.fixtures
    .filter((f) => f.played)
    .sort((a, b) => a.round - b.round);
  for (const f of played) {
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
      home.won += 1; home.points += 3; home.form.push("W");
      away.lost += 1; away.form.push("L");
    } else if (f.homeGoals < f.awayGoals) {
      away.won += 1; away.points += 3; away.form.push("W");
      home.lost += 1; home.form.push("L");
    } else {
      home.drawn += 1; away.drawn += 1;
      home.points += 1; away.points += 1;
      home.form.push("D"); away.form.push("D");
    }
  }
  const out = [...rows.values()];
  for (const row of out) {
    row.gd = row.gf - row.ga;
    row.form = row.form.slice(-5);
  }
  out.sort((a, b) =>
    b.points - a.points || b.gd - a.gd || b.gf - a.gf || b.won - a.won
    || a.club.nameAr.localeCompare(b.club.nameAr, "ar"));
  return out;
}

export function myPosition(season: SeasonState): number {
  const table = leagueTable(season);
  const idx = table.findIndex((r) => r.club.id === season.myClubId);
  return idx >= 0 ? idx + 1 : table.length;
}

export function topScorers(season: SeasonState, limit = 15): PlayerSeasonStat[] {
  return Object.values(season.stats)
    .filter((s) => s.goals > 0)
    .sort((a, b) => b.goals - a.goals || a.yellows - b.yellows
      || a.name.localeCompare(b.name))
    .slice(0, limit);
}

// -------------------------------------------------------------- match results
/** Extract the result + discipline from a match the user just played/watched. */
export function resultFromMatch(match: MatchState): FixtureResult {
  const discipline: DisciplineEvent[] = [];
  for (const ev of match.events) {
    if (ev.side === "none" || !ev.player) continue;
    const clubId = ev.side === "home" ? match.home.club.id : match.away.club.id;
    if (ev.type === "card") {
      discipline.push({ clubId, player: ev.player, playerKey: ev.playerKey, kind: "yellow" });
    } else if (ev.type === "red") {
      discipline.push({
        clubId, player: ev.player, playerKey: ev.playerKey, kind: "red",
        secondYellow: ev.text.includes("ثانية"),
      });
    } else if (ev.type === "injury") {
      discipline.push({ clubId, player: ev.player, playerKey: ev.playerKey, kind: "injury" });
    }
  }
  return {
    homeGoals: match.home.goals,
    awayGoals: match.away.goals,
    scorers: [
      ...match.home.scorers.map((s) => ({ ...s, clubId: match.home.club.id })),
      ...match.away.scorers.map((s) => ({ ...s, clubId: match.away.club.id })),
    ],
    discipline,
    minutes: [
      ...Object.entries(match.home.minutes).map(([name, minutes]) => ({
        clubId: match.home.club.id, name, minutes,
      })),
      ...Object.entries(match.away.minutes).map(([name, minutes]) => ({
        clubId: match.away.club.id, name, minutes,
      })),
    ],
  };
}

/** The manager's own setup, so a simulated round still plays HIS team
 *  (formation, tactics, XI, set-piece roles) against a motivated rival. */
export interface ManagerSimSetup {
  formationId: string;
  tactics: Tactics;
  lineup: Record<string, string>;
  roles?: SetPieceRoles;
  /** Chance multiplier for the manager's team (staff/morale/stadium). */
  boost: number;
  /** Chance multiplier for whoever faces the manager (competitiveness,
   *  familiarity with a fixed setup, form-based motivation). */
  opponentBoost: number;
  injuryFactor: number;
}

/** Simulate a fixture instantly with the same engine (no watching). */
export function quickSimFixture(
  season: SeasonState, fixture: SeasonFixture, resolve: ClubResolver = clubById,
  manager?: ManagerSimSetup,
): FixtureResult {
  const home = resolve(fixture.homeId);
  const away = resolve(fixture.awayId);
  if (!home || !away) {
    return { homeGoals: 0, awayGoals: 0, scorers: [], discipline: [] };
  }
  const setup = (club: Club) => {
    const unavailable = unavailableNames(season, club.id);
    if (manager && club.id === season.myClubId) {
      const formation = formationById(manager.formationId);
      const lineup = sanitizeLineup(club, formation, manager.lineup, unavailable);
      const bench = benchPlayers(club, lineup)
        .filter((p) => !unavailable.has(p.name))
        .map((p) => p.name);
      return { formation, tactics: manager.tactics, lineup, bench };
    }
    const formation = formationById(
      (FORMATIONS[Math.floor(Math.random() * 5)] as Formation).id,
    );
    const preset = TACTIC_PRESETS[Math.floor(Math.random() * TACTIC_PRESETS.length)]
      ?? (TACTIC_PRESETS[0] as (typeof TACTIC_PRESETS)[number]);
    const lineup = sanitizeLineup(club, formation, autoLineup(club, formation), unavailable);
    const bench = benchPlayers(club, lineup)
      .filter((p) => !unavailable.has(p.name))
      .map((p) => p.name);
    return { formation, tactics: preset.tactics, lineup, bench };
  };
  const h = setup(home);
  const a = setup(away);
  const managerHome = manager !== undefined && home.id === season.myClubId;
  const managerAway = manager !== undefined && away.id === season.myClubId;
  const match = createMatch({
    homeClub: home, homeFormation: h.formation, homeTactics: h.tactics,
    homeLineup: h.lineup, homeBench: h.bench,
    awayClub: away, awayFormation: a.formation, awayTactics: a.tactics,
    awayLineup: a.lineup, awayBench: a.bench,
    userSide: managerAway ? "away" : "home",
    // Fully simulated fixture: both benches are AI-coached, otherwise
    // the away side wins the substitution/mentality battle by default.
    aiSides: ["home", "away"],
    homeBoost: managerHome ? manager.boost : managerAway ? manager.opponentBoost : 1,
    awayBoost: managerAway ? manager.boost : managerHome ? manager.opponentBoost : 1,
    homeInjuryFactor: managerHome ? manager.injuryFactor : 1,
    awayInjuryFactor: managerAway ? manager.injuryFactor : 1,
    homeRoles: managerHome ? manager.roles : undefined,
    awayRoles: managerAway ? manager.roles : undefined,
    competition: derbyOf(home.id, away.id)
      ? { ...(COMPETITIONS[0] as (typeof COMPETITIONS)[number]), intensity: 1.18 }
      : COMPETITIONS[0] as (typeof COMPETITIONS)[number],
  });
  let guard = 0;
  while (match.phase !== "full" && guard < 400) {
    if (PAUSED_PHASES.includes(match.phase)) startNextPeriod(match);
    else if (match.phase === "shootout") stepShootoutKick(match);
    else stepMinute(match);
    guard += 1;
  }
  return resultFromMatch(match);
}

function statFor(
  season: SeasonState, clubId: string, name: string, playerKey?: string,
): PlayerSeasonStat {
  const key = `${clubId}|${playerKey ?? name}`;
  let stat = season.stats[key];
  if (!stat && playerKey) {
    // Migrate a pre-identity save entry (keyed by display name) onto the
    // stable key instead of splitting one player's season in two.
    const legacyKey = `${clubId}|${name}`;
    const legacy = season.stats[legacyKey];
    if (legacy && !legacy.playerKey) {
      legacy.playerKey = playerKey;
      season.stats[key] = legacy;
      delete season.stats[legacyKey];
      stat = legacy;
    }
  }
  if (!stat) {
    stat = { name, playerKey, clubId, goals: 0, yellows: 0, reds: 0, yellowStreak: 0 };
    season.stats[key] = stat;
  }
  stat.name = name;
  if (playerKey) stat.playerKey = playerKey;
  return stat;
}

/**
 * Complete the current round: the user's fixture takes `userResult` when
 * provided (they played it), every other fixture is quick-simulated.
 * Updates scorers, cards, suspensions and injuries, then advances the round.
 * Returns a new SeasonState (input untouched).
 */
export function applyRound(
  seasonIn: SeasonState,
  userResult: FixtureResult | null,
  opts?: {
    resolve?: ClubResolver; medicalLevel?: number;
    manager?: ManagerSimSetup;
    onManagerMinutes?: (
      minutes: { clubId: string; name: string; minutes: number }[],
    ) => void;
  },
): SeasonState {
  const season: SeasonState = JSON.parse(JSON.stringify(seasonIn)) as SeasonState;
  if (seasonFinished(season)) return season;
  const config = seasonConfig(season.leagueId);
  const fixtures = roundFixtures(season, season.currentRound);
  const mine = myFixture(season);
  const discipline: DisciplineEvent[] = [];

  for (const fixture of fixtures) {
    if (fixture.played) continue;
    const isMine = mine !== null
      && fixture.homeId === mine.homeId && fixture.awayId === mine.awayId;
    const result = isMine && userResult
      ? userResult
      : quickSimFixture(season, fixture, opts?.resolve ?? clubById,
        isMine ? opts?.manager : undefined);
    if (isMine && result.minutes) opts?.onManagerMinutes?.(result.minutes);
    fixture.played = true;
    fixture.homeGoals = result.homeGoals;
    fixture.awayGoals = result.awayGoals;
    fixture.scorers = result.scorers;
    for (const scorer of result.scorers) {
      statFor(season, scorer.clubId, scorer.name, scorer.playerKey).goals += 1;
    }
    discipline.push(...result.discipline);
  }

  // Players who sat out this round have served one round of their ban/layoff.
  for (const clubId of Object.keys(season.unavailable)) {
    const byPlayer = season.unavailable[clubId] as Record<string, Unavailable>;
    for (const name of Object.keys(byPlayer)) {
      const entry = byPlayer[name] as Unavailable;
      entry.roundsLeft -= 1;
      if (entry.roundsLeft <= 0) delete byPlayer[name];
    }
    if (Object.keys(byPlayer).length === 0) delete season.unavailable[clubId];
  }

  // Now apply this round's cards and injuries for the rounds ahead.
  const addUnavailable = (clubId: string, player: string, entry: Unavailable) => {
    const byPlayer = season.unavailable[clubId] ?? {};
    const existing = byPlayer[player];
    if (!existing || entry.roundsLeft > existing.roundsLeft) {
      byPlayer[player] = entry;
    }
    season.unavailable[clubId] = byPlayer;
  };
  for (const ev of discipline) {
    const stat = statFor(season, ev.clubId, ev.player, ev.playerKey);
    if (ev.kind === "yellow") {
      stat.yellows += 1;
      stat.yellowStreak += 1;
      if (stat.yellowStreak >= config.yellowLimit) {
        stat.yellowStreak = 0;
        addUnavailable(ev.clubId, ev.player, {
          reason: "suspension", roundsLeft: 1,
          note: `إيقاف لتراكم ${config.yellowLimit} إنذارات`,
        });
      }
    } else if (ev.kind === "red") {
      stat.reds += 1;
      if (ev.secondYellow) {
        stat.yellows += 1;
        stat.yellowStreak = 0;
      }
      addUnavailable(ev.clubId, ev.player, {
        reason: "suspension", roundsLeft: 1,
        note: ev.secondYellow ? "إيقاف بعد الطرد بإنذارين" : "إيقاف بعد الطرد المباشر",
      });
    } else {
      // Realistic injury spectrum: most are knocks, a few are season-
      // wreckers. Older players heal slower; a better hospital (the
      // manager's) shortens everything but the worst injuries.
      const medical = ev.clubId === season.myClubId ? (opts?.medicalLevel ?? 1) : 1;
      const club = (opts?.resolve ?? clubById)(ev.clubId);
      const age = club?.players.find((x) => x.name === ev.player)?.age ?? 27;
      const roll = Math.random();
      let severity: Unavailable["severity"];
      let base: number;
      let typeAr: string;
      if (roll < 0.52) {
        severity = "minor";
        base = 1 + Math.floor(Math.random() * 2); // 1-2 rounds
        typeAr = ["شد عضلي", "كدمة قوية", "إجهاد عضلي"][Math.floor(Math.random() * 3)] as string;
      } else if (roll < 0.82) {
        severity = "medium";
        base = 3 + Math.floor(Math.random() * 3); // 3-5 rounds
        typeAr = ["تمزق عضلي", "التواء في الكاحل", "إصابة في الفخذ"][Math.floor(Math.random() * 3)] as string;
      } else if (roll < 0.96) {
        severity = "serious";
        base = 6 + Math.floor(Math.random() * 5); // 6-10 rounds
        typeAr = ["إصابة في الركبة", "تمزق في أوتار الركبة", "كسر في مشط القدم"][Math.floor(Math.random() * 3)] as string;
      } else {
        severity = "long";
        base = 12 + Math.floor(Math.random() * 9); // 12-20 rounds
        typeAr = ["قطع في الرباط الصليبي", "كسر مضاعف", "إصابة خطيرة في الركبة"][Math.floor(Math.random() * 3)] as string;
      }
      if (age >= 33) base = Math.round(base * 1.3);
      else if (age >= 30) base = Math.round(base * 1.15);
      const healed = Math.max(1, Math.round(base * (1 - (medical - 1) * 0.07)));
      addUnavailable(ev.clubId, ev.player, {
        reason: "injury",
        roundsLeft: healed,
        severity,
        note: `إصابة: ${typeAr} · غياب ${healed} ${healed === 1 ? "جولة" : "جولات"}`,
      });
    }
  }

  season.currentRound += 1;
  return season;
}

// ------------------------------------------------- other leagues' tables
function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A deterministic simulated table for a league you are not managing in:
 * same seed (season + league + rounds) always shows the same standings,
 * progressing as your own season advances.
 */
export function simulatedTable(
  clubs: Club[], roundsPlayed: number, seedKey: string,
): TableRow[] {
  const leagueId = clubs[0]?.leagueId ?? "";
  const info = leagueFormatInfo(leagueId);
  const byId = new Map(clubs.map((c) => [c.id, c]));
  const rows = new Map<string, TableRow>();
  for (const club of clubs) {
    rows.set(club.id, {
      club, played: 0, won: 0, drawn: 0, lost: 0,
      gf: 0, ga: 0, gd: 0, points: 0, form: [],
    });
  }
  const goals = (rand: () => number, expected: number) => {
    let g = 0;
    let p = Math.exp(-expected);
    let cdf = p;
    const u = rand();
    while (u > cdf && g < 7) {
      g += 1;
      p *= expected / g;
      cdf += p;
    }
    return g;
  };
  // Deterministic fixture list mirroring the league's real system:
  // conferences/zones play in-zone home & away plus cross-zone rounds.
  type Fx = { homeId: string; awayId: string };
  const rrRounds = (idsIn: string[], legs: number): Fx[][] => {
    const ids: (string | null)[] = [...idsIn];
    if (ids.length % 2 === 1) ids.push(null);
    const n = ids.length;
    const roundsPerLeg = n - 1;
    const firstLeg: Fx[][] = [];
    let ring = [...ids];
    for (let r = 0; r < roundsPerLeg; r += 1) {
      const round: Fx[] = [];
      for (let i = 0; i < n / 2; i += 1) {
        const a = ring[i];
        const b = ring[n - 1 - i];
        if (!a || !b) continue;
        const homeFirst = (r + i) % 2 === 0;
        round.push(homeFirst ? { homeId: a, awayId: b } : { homeId: b, awayId: a });
      }
      firstLeg.push(round);
      ring = [ring[0] as string | null, ring[n - 1] as string | null, ...ring.slice(1, n - 1)];
    }
    if (legs < 2) return firstLeg;
    const all = [...firstLeg];
    for (let leg = 1; leg < legs; leg += 1) {
      const legRounds = [...firstLeg].reverse().map((round) => round.map(
        (f) => leg % 2 === 1
          ? { homeId: f.awayId, awayId: f.homeId }
          : { homeId: f.homeId, awayId: f.awayId },
      ));
      all.push(...legRounds);
    }
    return all;
  };
  let allRounds: Fx[][];
  if (info.format === "zones") {
    const zoneIds = [...new Set(clubs.map((c) => c.zone ?? "a"))].sort();
    const perZone = zoneIds.map((z) => {
      const ids = clubs.filter((c) => (c.zone ?? "a") === z).map((c) => c.id);
      return { ids, rounds: rrRounds(ids, 2) };
    });
    const zoneRounds = Math.max(...perZone.map((z) => z.rounds.length), 0);
    // Same unequal-zone equalisation as createSeason (DR Congo 16+14):
    // smaller zone adds third-leg rounds at the end so played counts match.
    for (const z of perZone) {
      const missing = zoneRounds - z.rounds.length;
      if (missing > 0) {
        const third = rrRounds(z.ids, 3);
        const extra = third.slice(z.rounds.length, z.rounds.length + missing);
        while (z.rounds.length < zoneRounds - missing) z.rounds.push([]);
        z.rounds.push(...extra);
      }
    }
    allRounds = [];
    for (let r = 0; r < zoneRounds; r += 1) {
      allRounds.push(perZone.flatMap((z) => z.rounds[r] ?? []));
    }
    const [za, zb] = zoneIds as [string, string];
    const aIds = clubs.filter((c) => (c.zone ?? "a") === za).map((c) => c.id);
    const bIds = clubs.filter((c) => (c.zone ?? "a") === zb).map((c) => c.id);
    const pairs = Math.min(aIds.length, bIds.length);
    for (let r = 0; r < (info.crossRounds ?? 0); r += 1) {
      const round: Fx[] = [];
      for (let i = 0; i < pairs; i += 1) {
        const a = aIds[i] as string;
        const b = bIds[(i + r * 3) % bIds.length] as string;
        round.push((r + i) % 2 === 0
          ? { homeId: a, awayId: b } : { homeId: b, awayId: a });
      }
      allRounds.push(round);
    }
  } else {
    allRounds = rrRounds(clubs.map((c) => c.id), info.format === "single" ? 1 : info.legs ?? 2);
  }
  const played = Math.max(0, Math.min(roundsPlayed, allRounds.length));
  for (let r = 0; r < played; r += 1) {
    for (const f of allRounds[r] ?? []) {
      const home = byId.get(f.homeId);
      const away = byId.get(f.awayId);
      const homeRow = rows.get(f.homeId);
      const awayRow = rows.get(f.awayId);
      if (!home || !away || !homeRow || !awayRow) continue;
      const rand = mulberry32(hashSeed(`${seedKey}|${r + 1}|${f.homeId}|${f.awayId}`));
      const diff = (home.tier - away.tier) * 0.065;
      const hg = goals(rand, Math.max(0.25, 1.5 + diff));
      const ag = goals(rand, Math.max(0.2, 1.12 - diff));
      homeRow.played += 1;
      awayRow.played += 1;
      homeRow.gf += hg;
      homeRow.ga += ag;
      awayRow.gf += ag;
      awayRow.ga += hg;
      if (hg > ag) {
        homeRow.won += 1; homeRow.points += 3; homeRow.form.push("W");
        awayRow.lost += 1; awayRow.form.push("L");
      } else if (hg < ag) {
        awayRow.won += 1; awayRow.points += 3; awayRow.form.push("W");
        homeRow.lost += 1; homeRow.form.push("L");
      } else {
        homeRow.drawn += 1; awayRow.drawn += 1;
        homeRow.points += 1; awayRow.points += 1;
        homeRow.form.push("D"); awayRow.form.push("D");
      }
    }
  }
  const out = [...rows.values()];
  for (const row of out) {
    row.gd = row.gf - row.ga;
    row.form = row.form.slice(-5);
  }
  out.sort((a, b) =>
    b.points - a.points || b.gd - a.gd || b.gf - a.gf || b.won - a.won
    || a.club.nameAr.localeCompare(b.club.nameAr, "ar"));
  return out;
}
