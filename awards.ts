// Ballon d'Or + best player per continent, computed from the season's
// actual numbers — never a random pick.
//
// How the stats are built for a finished season:
// - The manager's own league uses the real recorded table and scorer
//   stats from the season just played.
// - Every other top-flight league uses its deterministic simulated table
//   (the same one the game shows all season), and each club's goals /
//   assists are distributed among its squad by position, finishing /
//   passing attributes and rating (largest-remainder, so the totals add
//   up exactly to the club's goals for).
// Points = goals, assists, rating, league title / position and league
// strength, so a 35-goal champion in a top league beats a 35-goal
// striker in a weak one.
import { playerExactPos, type Club, type Player } from "./data";
import {
  COUNTRIES, countryOf, hash01, leagueRounds,
  type Continent, type ManagerAwardLine, type PlayerAwardLine,
  type SeasonAwardsSnapshot,
} from "./career";
import { simulatedTable } from "./season";

export interface ActualLeagueSeason {
  leagueId: string;
  rows: {
    clubId: string; position: number; gf: number; ga: number; played: number;
    points?: number; won?: number; drawn?: number; lost?: number;
  }[];
  goals: { name: string; clubId: string; goals: number }[];
}

/** The human manager's season, so he competes for best manager in the
 *  world on the same numbers as every AI coach. */
export interface UserManagerSeason {
  name: string;
  clubId: string;
  /** Cup/continental trophies won this season (labels for display). */
  trophies: string[];
  /** Award points those trophies are worth (cup 22, continental 50,
   *  Club World Cup 55 — set by the caller who knows the formats). */
  trophyBonus: number;
}

// AI coaches are game characters with stable names per club, picked
// deterministically so the same coach appears every season.
const MANAGER_NAMES: Record<Continent, { first: string[]; last: string[] }> = {
  europe: {
    first: ["Marco", "Hans", "Pierre", "Carlos", "Luca", "Stefan", "Anders", "Viktor", "Bruno", "Tomas", "Igor", "Mateo"],
    last: ["Rossi", "Weber", "Dubois", "Garcia", "Bianchi", "Fischer", "Larsen", "Novak", "Silva", "Horvat", "Petrov", "Kovac"],
  },
  africa: {
    first: ["Kwame", "Youssef", "Mamadou", "Sipho", "Omar", "Chidi", "Tarek", "Juma", "Amadou", "Karim", "Bongani", "Idrissa"],
    last: ["Mensah", "Benali", "Diallo", "Ndlovu", "Haddad", "Okafor", "Aziz", "Mwangi", "Traore", "Mansour", "Khumalo", "Sarr"],
  },
  asia: {
    first: ["Kenji", "Min-Jun", "Reza", "Hiro", "Jae-Sung", "Arash", "Sota", "Dae-Ho", "Farhad", "Yuki", "Seung-Woo", "Kaveh"],
    last: ["Tanaka", "Kim", "Karimi", "Nakamura", "Park", "Ahmadi", "Sato", "Choi", "Moradi", "Yamamoto", "Lee", "Rahimi"],
  },
  americas: {
    first: ["Diego", "Rafael", "Miguel", "Lucas", "Fernando", "Andre", "Gabriel", "Santiago", "Bruno", "Matias", "Ricardo", "Thiago"],
    last: ["Alvarez", "Costa", "Herrera", "Silva", "Rojas", "Mendes", "Pereira", "Vargas", "Cardoso", "Fernandez", "Oliveira", "Santos"],
  },
};

export function aiManagerName(clubId: string, continent: Continent): string {
  const pool = MANAGER_NAMES[continent];
  const first = pool.first[Math.floor(hash01(`mgr|${clubId}`) * pool.first.length)] ?? "Marco";
  const last = pool.last[Math.floor(hash01(`mgr2|${clubId}`) * pool.last.length)] ?? "Rossi";
  return `${first} ${last}`;
}

interface Candidate extends PlayerAwardLine { score: number }

/** Distribute `total` among players proportionally to weight (exact sum). */
function allocate<T extends { weight: number }>(items: T[], total: number): Map<T, number> {
  const out = new Map<T, number>();
  const weightSum = items.reduce((a, x) => a + x.weight, 0);
  if (weightSum <= 0 || total <= 0) {
    for (const x of items) out.set(x, 0);
    return out;
  }
  let assigned = 0;
  const remainders: { item: T; frac: number }[] = [];
  for (const item of items) {
    const exact = (item.weight / weightSum) * total;
    const base = Math.floor(exact);
    out.set(item, base);
    assigned += base;
    remainders.push({ item, frac: exact - base });
  }
  remainders.sort((a, b) => b.frac - a.frac);
  for (let i = 0; assigned < total && i < remainders.length; i += 1) {
    const item = (remainders[i] as { item: T }).item;
    out.set(item, (out.get(item) ?? 0) + 1);
    assigned += 1;
  }
  return out;
}

const GOAL_POS_WEIGHT: Record<Player["pos"], number> = {
  FW: 1, MF: 0.3, DF: 0.07, GK: 0.002,
};
/** A lone striker takes a far bigger share of his team's goals than a
 *  winger or a midfielder with the same rating. */
const GOAL_EXACT_WEIGHT: Record<string, number> = {
  ST: 1.7, RW: 0.8, LW: 0.8, CAM: 0.55, RM: 0.35, LM: 0.35,
  CM: 0.22, CDM: 0.1, RB: 0.12, LB: 0.12, RWB: 0.14, LWB: 0.14,
  RCB: 0.07, CB: 0.07, LCB: 0.07, GK: 0.002,
};
const ASSIST_POS_WEIGHT: Record<Player["pos"], number> = {
  FW: 0.8, MF: 1, DF: 0.45, GK: 0.05,
};

export function computeSeasonAwards(
  seasonYear: number,
  clubsOfLeague: (leagueId: string) => Club[],
  actual?: ActualLeagueSeason | null,
  user?: UserManagerSeason | null,
): SeasonAwardsSnapshot {
  const candidates: Candidate[] = [];
  const managerCandidates: (ManagerAwardLine & { score: number })[] = [];
  const topFlight = COUNTRIES.filter((c) => !c.upperLeagueId);
  // The manager's own league always counts, even from a lower division,
  // so a promotion hero can still crack the world top 5 on merit.
  if (actual && !topFlight.some((c) => c.leagueId === actual.leagueId)) {
    const own = countryOf(actual.leagueId);
    if (own) topFlight.push(own);
  }

  for (const country of topFlight) {
    const clubs = clubsOfLeague(country.leagueId);
    if (clubs.length < 4) continue;
    const leagueName = country.competitions.find((c) => c.kind === "league")?.nameAr
      ?? country.nameAr;
    const avgTier = clubs.reduce((a, c) => a + c.tier, 0) / clubs.length;
    const leagueBonus = (avgTier - 68) * 0.8;
    // A goal in a stronger league is worth more Ballon points than a
    // goal in a weaker one, so 30 MLS goals do not beat 25 in England.
    const goalValue = 3 * Math.min(1.25, Math.max(0.45, 1 + (avgTier - 72) * 0.06));

    const isActual = actual?.leagueId === country.leagueId;
    const rows = isActual
      ? actual.rows
      : simulatedTable(clubs, leagueRounds(country.leagueId),
        `${seasonYear}|${country.leagueId}`)
        .map((r, i) => ({
          clubId: r.club.id, position: i + 1, gf: r.gf, ga: r.ga,
          played: r.played, points: r.points, won: r.won,
          drawn: r.drawn, lost: r.lost,
        }));
    const actualGoals = new Map<string, number>();
    if (isActual) {
      for (const g of actual.goals) actualGoals.set(`${g.clubId}|${g.name}`, g.goals);
    }

    for (const row of rows) {
      const club = clubs.find((c) => c.id === row.clubId);
      if (!club || club.players.length === 0) continue;
      // ---- best manager in the world: every coach judged on his
      // season — title, position against what his squad strength
      // promised, points per game, wins, goal difference, league
      // strength and (for the user) cup/continental trophies.
      {
        const played = Math.max(1, row.played);
        const wins = row.won ?? Math.round(row.played * 0.4);
        const draws = row.drawn ?? Math.round(row.played * 0.25);
        const losses = row.lost ?? Math.max(0, played - wins - draws);
        const leaguePoints = row.points ?? wins * 3 + draws;
        const expectedPos = 1 + clubs.filter((c) => c.tier > club.tier).length;
        const isUser = user !== null && user !== undefined
          && user.clubId === club.id;
        // League strength scales the whole score: a dominant champion
        // in a weak league (simulated tables produce 2.6 pts/game
        // there) must not outrank a Champions League winner.
        const strengthFactor = Math.max(0.55,
          Math.min(1.15, 0.55 + (avgTier - 55) * 0.03));
        const score = ((row.position === 1 ? 30 : 0)
          + Math.max(0, clubs.length + 1 - row.position) * 1.2
          + (leaguePoints / played) * 18
          + wins * 0.8
          + (row.gf - row.ga) * 0.15
          // Overperformance is capped: a small club finishing 4th is a
          // great story, but it does not outrank champions and trophy
          // winners unless the leap is truly exceptional.
          + Math.min(28, (expectedPos - row.position) * 4)
          + (isUser ? user.trophyBonus : 0)) * strengthFactor;
        managerCandidates.push({
          name: isUser ? user.name : aiManagerName(club.id, country.confederation),
          clubId: club.id,
          clubName: club.nameAr,
          leagueName,
          continent: country.confederation,
          isUser,
          position: row.position,
          leaguePoints,
          wins, draws, losses,
          goalsFor: row.gf,
          goalsAgainst: row.ga,
          champion: row.position === 1,
          trophies: isUser ? user.trophies : [],
          points: Math.round(score),
          score,
        });
      }
      const squad = club.players.map((player) => ({
        player,
        goalWeight: (GOAL_EXACT_WEIGHT[playerExactPos(player)]
          ?? GOAL_POS_WEIGHT[player.pos])
          * Math.pow(((player.attrs.finishing + player.attrs.shooting) / 2) / 70, 3)
          * Math.pow(player.rating / 75, 5),
        assistWeight: ASSIST_POS_WEIGHT[player.pos]
          * Math.pow(((player.attrs.passing + player.attrs.crossing) / 2) / 70, 3)
          * Math.pow(player.rating / 75, 3),
      }));
      const goalsAlloc = allocate(
        squad.map((s) => ({ ...s, weight: s.goalWeight })), row.gf,
      );
      const assistsAlloc = allocate(
        squad.map((s) => ({ ...s, weight: s.assistWeight })),
        Math.round(row.gf * 0.76),
      );
      const byRating = [...club.players].sort((a, b) => b.rating - a.rating);
      const rankOf = new Map(byRating.map((p, i) => [p.name, i]));

      for (const entry of squad) {
        const { player } = entry;
        const goals = isActual
          ? (actualGoals.get(`${club.id}|${player.name}`) ?? 0)
          : ([...goalsAlloc.entries()].find(([k]) => k.player === player)?.[1] ?? 0);
        const assists = [...assistsAlloc.entries()]
          .find(([k]) => k.player === player)?.[1] ?? 0;
        if (goals + assists < 6 && player.rating < 84) continue;
        const rank = rankOf.get(player.name) ?? 20;
        const share = rank < 11 ? 0.94 : rank < 16 ? 0.78 : rank < 21 ? 0.55 : 0.32;
        const matches = Math.max(1, Math.round(row.played * share));
        const champion = row.position === 1;
        const defensiveBonus = player.pos === "GK" || player.pos === "DF"
          ? Math.min(10, Math.max(0, 34 - row.ga) * 0.35)
          : 0;
        const score = goals * goalValue + assists * goalValue * 0.6
          + Math.max(0, player.rating - 62) * 0.9
          + (champion ? 18 : Math.max(0, 7 - row.position) * 2)
          + leagueBonus + defensiveBonus;
        candidates.push({
          name: player.name,
          clubId: club.id,
          clubName: club.nameAr,
          leagueName,
          continent: country.confederation,
          goals, assists, matches,
          rating: player.rating,
          champion,
          points: Math.round(score),
          score,
        });
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score || b.goals - a.goals
    || b.rating - a.rating || a.name.localeCompare(b.name));
  const strip = ({ score: _score, ...line }: Candidate): PlayerAwardLine => line;
  const continents: SeasonAwardsSnapshot["continents"] = [];
  for (const continent of ["africa", "asia", "europe", "americas"] as Continent[]) {
    const winner = candidates.find((c) => c.continent === continent);
    if (winner) continents.push({ continent, winner: strip(winner) });
  }
  managerCandidates.sort((a, b) => b.score - a.score
    || a.position - b.position || b.wins - a.wins
    || a.name.localeCompare(b.name));
  return {
    seasonYear,
    ballon: candidates.slice(0, 5).map(strip),
    continents,
    managers: managerCandidates.slice(0, 5)
      .map(({ score: _score, ...line }) => line),
  };
}

/** One Arabic stats line for press / notifications. */
export function awardLineText(line: PlayerAwardLine): string {
  return `${line.name} (${line.clubName}) — ${line.points} نقطة: `
    + `${line.goals} هدف و${line.assists} صناعة في ${line.matches} مباراة، `
    + `ريت ${line.rating}${line.champion ? "، وبطل الدوري 🏆" : ""} · ${line.leagueName}`;
}

/** One Arabic stats line for a manager-award row (press/notifications). */
export function managerAwardLineText(line: ManagerAwardLine): string {
  return `${line.name} (${line.clubName}) — ${line.points} نقطة: `
    + `المركز ${line.position} بـ${line.leaguePoints} نقطة `
    + `(${line.wins} فوز، ${line.draws} تعادل، ${line.losses} خسارة، `
    + `سجل ${line.goalsFor} واستقبل ${line.goalsAgainst})`
    + `${line.champion ? "، وبطل الدوري 🏆" : ""}`
    + `${line.trophies.length > 0 ? `، وبطل ${line.trophies.join(" و")}` : ""}`
    + ` · ${line.leagueName}`;
}
