// Career meta-systems for تكتيك: manager profile, licenses, coins, popularity,
// contracts & objectives, club facilities, budgets, transfer market with
// negotiation, season calendar + transfer windows, countries & competitions,
// player development. Pure logic + state shape; App.tsx owns the UI and
// persistence (career JSON in the DB, like the season state).
import {
  ALL_CLUBS, EXACT_POS_AR, LEAGUES, clubById, leagueFormatInfo, leagueOf,
  type Club, type ExactPosition, type Player,
} from "./data";

// ------------------------------------------------------------------ licenses
export interface License {
  level: number; // 1..4
  name: string;
  desc: string;
  coinCost: number; // cost to buy THIS level (level 1 is the starting license)
  xpRequired: number;
}

export const LICENSES: License[] = [
  { level: 1, name: "رخصة C", desc: "بداية الطريق: أندية الدرجة الأولى الصغيرة والمتوسطة", coinCost: 0, xpRequired: 0 },
  { level: 2, name: "رخصة B", desc: "تفتح أندية الوسط والطموحة في مصر وإنجلترا", coinCost: 450, xpRequired: 200 },
  { level: 3, name: "رخصة A", desc: "تفتح أندية القمة المنافسة على البطولات", coinCost: 1200, xpRequired: 650 },
  { level: 4, name: "رخصة Pro", desc: "أعلى رخصة: أندية النخبة في أوروبا ومصر", coinCost: 2000, xpRequired: 1500 },
];

export function licenseByLevel(level: number): License {
  return LICENSES.find((l) => l.level === level) ?? (LICENSES[0] as License);
}

/** License a club demands from its manager, by club strength. */
export function requiredLicense(club: Club): number {
  if (club.tier >= 78) return 4; // نخبة: أرسنال، السيتي
  if (club.tier >= 75) return 3; // قمة: الأهلي، الزمالك، بيراميدز، ليفربول...
  if (club.tier >= 70) return 2;
  return 1;
}

/** Popularity a club expects; a sacking drops it and big doors close. */
export function requiredPopularity(club: Club): number {
  return Math.max(0, (club.tier - 71) * 5); // tier 80 -> 45, tier 75 -> 20
}

// ------------------------------------------------------------------ currency
export interface Currency {
  code: string; // shown after amounts
  /** Multiply a value in €M to get this league's currency millions. */
  fromEuroM: number;
}

export const LEAGUE_CURRENCY: Record<string, Currency> = {
  egypt: { code: "ج.م", fromEuroM: 52 },
  egypt2: { code: "ج.م", fromEuroM: 52 },
  egypt3: { code: "ج.م", fromEuroM: 52 },
  egypt4: { code: "ج.م", fromEuroM: 52 },
  england: { code: "£", fromEuroM: 0.85 },
  championship: { code: "£", fromEuroM: 0.85 },
  england3: { code: "£", fromEuroM: 0.85 },
  england4: { code: "£", fromEuroM: 0.85 },
  tunisia: { code: "د.ت", fromEuroM: 3.4 },
  algeria: { code: "د.ج", fromEuroM: 145 },
  morocco: { code: "د.م", fromEuroM: 10.8 },
  saudi: { code: "ر.س", fromEuroM: 4.1 },
  saudi2: { code: "ر.س", fromEuroM: 4.1 },
  spain: { code: "€", fromEuroM: 1 },
  spain2: { code: "€", fromEuroM: 1 },
  germany: { code: "€", fromEuroM: 1 },
  germany2: { code: "€", fromEuroM: 1 },
  france: { code: "€", fromEuroM: 1 },
  france2: { code: "€", fromEuroM: 1 },
  italy: { code: "€", fromEuroM: 1 },
  italy2: { code: "€", fromEuroM: 1 },
  netherlands: { code: "€", fromEuroM: 1 },
  portugal: { code: "€", fromEuroM: 1 },
  belgium: { code: "€", fromEuroM: 1 },
  turkey: { code: "₺", fromEuroM: 38 },
  czechia: { code: "Kč", fromEuroM: 25 },
  norway: { code: "kr", fromEuroM: 11.5 },
  greece: { code: "€", fromEuroM: 1 },
  "south-africa": { code: "R", fromEuroM: 19 },
  "dr-congo": { code: "$", fromEuroM: 1.08 },
  angola: { code: "Kz", fromEuroM: 980 },
  sudan: { code: "ج.س", fromEuroM: 640 },
  tanzania: { code: "TSh", fromEuroM: 2700 },
  nigeria: { code: "₦", fromEuroM: 1650 },
  ghana: { code: "₵", fromEuroM: 15 },
  zambia: { code: "K", fromEuroM: 27 },
  japan: { code: "¥", fromEuroM: 160 },
  "south-korea": { code: "₩", fromEuroM: 1450 },
  iran: { code: "تومان", fromEuroM: 70000 },
  uae: { code: "د.إ", fromEuroM: 4 },
  qatar: { code: "ر.ق", fromEuroM: 4 },
  usa: { code: "$", fromEuroM: 1.08 },
  brazil: { code: "R$", fromEuroM: 6.2 },
  argentina: { code: "$", fromEuroM: 1100 },
};

export function currencyOf(club: Club): Currency {
  return LEAGUE_CURRENCY[club.leagueId] ?? { code: "€", fromEuroM: 1 };
}

/**
 * Per-league transfer-market scale and money levels. A 75-rated player in
 * Egypt is not worth a European 75's fee; Saudi money is the exception.
 */
export interface LeagueEconomy {
  marketScale: number; // valuation vs a top-5 European league
  budgetK: number; // starting budget = (tier-55)^2 * budgetK (league currency M)
  facilityBase: number; // facility upgrade base cost (league currency M)
  incomeBase: number; // home matchday income base (league currency M)
  reputation: number; // 0..100, how attractive the league is to players
}

export const LEAGUE_ECONOMY: Record<string, LeagueEconomy> = {
  egypt: { marketScale: 0.12, budgetK: 1.5, facilityBase: 16, incomeBase: 2.55, reputation: 55 },
  egypt2: { marketScale: 0.06, budgetK: 0.5, facilityBase: 8, incomeBase: 0.65, reputation: 32 },
  egypt3: { marketScale: 0.04, budgetK: 0.35, facilityBase: 4, incomeBase: 0.455, reputation: 22 },
  egypt4: { marketScale: 0.06, budgetK: 0.22, facilityBase: 2, incomeBase: 0.286, reputation: 14 },
  england: { marketScale: 1, budgetK: 0.38, facilityBase: 6, incomeBase: 1.292, reputation: 100 },
  championship: { marketScale: 0.35, budgetK: 0.1, facilityBase: 1.8, incomeBase: 0.17, reputation: 68 },
  england3: { marketScale: 0.2, budgetK: 0.08, facilityBase: 1.44, incomeBase: 0.104, reputation: 52 },
  england4: { marketScale: 0.35, budgetK: 0.25, facilityBase: 1.26, incomeBase: 0.2, reputation: 40 },
  tunisia: { marketScale: 0.08, budgetK: 0.09, facilityBase: 1.2, incomeBase: 0.153, reputation: 48 },
  algeria: { marketScale: 0.07, budgetK: 2.7, facilityBase: 48.6, incomeBase: 4.59, reputation: 46 },
  morocco: { marketScale: 0.1, budgetK: 0.33, facilityBase: 5, incomeBase: 0.759, reputation: 52 },
  saudi: { marketScale: 0.8, budgetK: 1.1, facilityBase: 12, incomeBase: 2.53, reputation: 78 },
  saudi2: { marketScale: 0.3, budgetK: 0.5, facilityBase: 7, incomeBase: 0.65, reputation: 48 },
  spain: { marketScale: 0.95, budgetK: 0.42, facilityBase: 7, incomeBase: 1.428, reputation: 96 },
  spain2: { marketScale: 0.4, budgetK: 0.13, facilityBase: 2.34, incomeBase: 0.221, reputation: 70 },
  germany: { marketScale: 0.9, budgetK: 0.4, facilityBase: 6.5, incomeBase: 1.36, reputation: 92 },
  germany2: { marketScale: 0.38, budgetK: 0.14, facilityBase: 2.52, incomeBase: 0.238, reputation: 69 },
  france: { marketScale: 0.85, budgetK: 0.35, facilityBase: 6, incomeBase: 1.19, reputation: 88 },
  france2: { marketScale: 0.34, budgetK: 0.11, facilityBase: 1.98, incomeBase: 0.187, reputation: 66 },
  italy: { marketScale: 0.9, budgetK: 0.38, facilityBase: 6.5, incomeBase: 1.292, reputation: 90 },
  italy2: { marketScale: 0.38, budgetK: 0.16, facilityBase: 2.88, incomeBase: 0.272, reputation: 69 },
  netherlands: { marketScale: 0.55, budgetK: 0.16, facilityBase: 2.88, incomeBase: 0.368, reputation: 80 },
  portugal: { marketScale: 0.55, budgetK: 0.16, facilityBase: 2.88, incomeBase: 0.272, reputation: 80 },
  belgium: { marketScale: 0.45, budgetK: 0.14, facilityBase: 2.52, incomeBase: 0.322, reputation: 76 },
  turkey: { marketScale: 0.5, budgetK: 6.5, facilityBase: 110, incomeBase: 11.05, reputation: 78 },
  czechia: { marketScale: 0.3, budgetK: 2.5, facilityBase: 45, incomeBase: 4.25, reputation: 70 },
  norway: { marketScale: 0.32, budgetK: 1.2, facilityBase: 21.6, incomeBase: 2.04, reputation: 70 },
  greece: { marketScale: 0.38, budgetK: 0.1, facilityBase: 1.8, incomeBase: 0.17, reputation: 73 },
  "south-africa": { marketScale: 0.14, budgetK: 0.9, facilityBase: 16.2, incomeBase: 1.53, reputation: 52 },
  "dr-congo": { marketScale: 0.12, budgetK: 0.1, facilityBase: 1.6, incomeBase: 0.13, reputation: 44 },
  angola: { marketScale: 0.09, budgetK: 28, facilityBase: 990, incomeBase: 71.5, reputation: 40 },
  sudan: { marketScale: 0.08, budgetK: 18, facilityBase: 648, incomeBase: 46.8, reputation: 40 },
  tanzania: { marketScale: 0.09, budgetK: 72, facilityBase: 2610, incomeBase: 188.5, reputation: 42 },
  nigeria: { marketScale: 0.09, budgetK: 36, facilityBase: 1314, incomeBase: 94.9, reputation: 43 },
  ghana: { marketScale: 0.09, budgetK: 0.45, facilityBase: 15.3, incomeBase: 1.105, reputation: 42 },
  zambia: { marketScale: 0.08, budgetK: 0.75, facilityBase: 26.1, incomeBase: 1.885, reputation: 40 },
  japan: { marketScale: 0.4, budgetK: 20, facilityBase: 360, incomeBase: 34, reputation: 72 },
  "south-korea": { marketScale: 0.36, budgetK: 175, facilityBase: 3150, incomeBase: 297.5, reputation: 70 },
  iran: { marketScale: 0.2, budgetK: 6500, facilityBase: 151200, incomeBase: 14280, reputation: 62 },
  uae: { marketScale: 0.45, budgetK: 0.7, facilityBase: 12.6, incomeBase: 1.19, reputation: 66 },
  qatar: { marketScale: 0.5, budgetK: 1.4, facilityBase: 17, incomeBase: 2.38, reputation: 67 },
  usa: { marketScale: 0.55, budgetK: 0.17, facilityBase: 3.06, incomeBase: 0.289, reputation: 74 },
  brazil: { marketScale: 0.6, budgetK: 1.6, facilityBase: 26, incomeBase: 3.68, reputation: 82 },
  argentina: { marketScale: 0.45, budgetK: 140, facilityBase: 2520, incomeBase: 238, reputation: 78 },
};

export function economyOf(club: Club): LeagueEconomy {
  return LEAGUE_ECONOMY[club.leagueId]
    ?? { marketScale: 0.5, budgetK: 0.4, facilityBase: 5, incomeBase: 1, reputation: 60 };
}

/**
 * Round an amount stored in millions without erasing small-league money:
 * two decimals turned most fourth-division wages into exactly 0 and made
 * every fee jump in 0.1M steps. Keep 4 decimals below 0.1M (100 currency
 * units), 3 below 1M, and the old 2 above that.
 */
export function roundMoney(n: number): number {
  const abs = Math.abs(n);
  const places = abs < 0.1 ? 4 : abs < 1 ? 3 : 2;
  const factor = 10 ** places;
  return Math.round(n * factor) / factor;
}

/** Format an amount stored in millions of the club's league currency. */
export function fmtMoney(millions: number, club: Club): string {
  const cur = currencyOf(club);
  const abs = Math.abs(millions);
  const sign = millions < 0 ? "-" : "";
  if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(2)} مليار ${cur.code}`;
  if (abs >= 10) return `${sign}${Math.round(abs)} مليون ${cur.code}`;
  if (abs >= 1) return `${sign}${abs.toFixed(1)} مليون ${cur.code}`;
  if (abs >= 0.1) return `${sign}${abs.toFixed(2)} مليون ${cur.code}`;
  if (abs > 0) return `${sign}${Math.max(1, Math.round(abs * 1000))} ألف ${cur.code}`;
  return `0 ${cur.code}`;
}

/** Market value in €M from rating, age and position (game valuation). */
export function marketValueEuroM(player: Player): number {
  let v = Math.exp((player.rating - 65) * 0.22);
  const age = player.age ?? 26;
  v *= age <= 21 ? 1.5 : age <= 23 ? 1.35 : age <= 27 ? 1.15
    : age <= 30 ? 0.9 : age <= 33 ? 0.55 : 0.3;
  if (player.pos === "FW") v *= 1.15;
  if (player.pos === "GK") v *= 0.7;
  return Math.min(180, Math.max(0.05, v));
}

/** Market value in millions of the owning club's league currency. */
export function marketValue(player: Player, ownerClub: Club): number {
  return marketValueEuroM(player) * economyOf(ownerClub).marketScale
    * currencyOf(ownerClub).fromEuroM;
}

/** Starting transfer/facilities budget (millions of league currency).
 *  The floor keeps fourth-division budgets meaningful next to local
 *  prices instead of collapsing to a flat 1M for every small club. */
export function initialBudget(club: Club): number {
  const eco = economyOf(club);
  return Math.max(
    Math.round(eco.incomeBase * 80) / 10,
    Math.round(Math.pow(Math.max(club.tier - 55, 2), 2) * eco.budgetK),
  );
}

// ---------------------------------------------------------------- facilities
export type FacilityId = "stadium" | "training" | "medical" | "academy";

export interface Facilities {
  stadium: number;
  training: number;
  medical: number;
  academy: number;
}

export const FACILITY_INFO: {
  id: FacilityId; name: string; icon: string; desc: (level: number) => string;
}[] = [
  {
    id: "stadium", name: "الملعب", icon: "🏟️",
    desc: (l) => `سعة وحضور وعائد تذاكر أعلى في مبارياتك على أرضك، وأفضلية جماهيرية بيتية (مستوى ${l})`,
  },
  {
    id: "training", name: "مركز التدريب وأسلوبه", icon: "🏋️",
    desc: (l) => `تطوير لاعبيك كل جولة: +${(l * 0.02).toFixed(2)} ريت تقريباً (الشباب أسرع)`,
  },
  {
    id: "medical", name: "المستشفى والمركز الطبي", icon: "🏥",
    desc: (l) => `احتمالية إصابة أقل بـ${l * 9}% وعودة أسرع من الإصابة`,
  },
  {
    id: "academy", name: "أكاديمية الناشئين", icon: "🌱",
    desc: (l) => `ناشئ واعد كل موسم وتطوير أسرع للاعبين تحت 22 سنة (مستوى ${l})`,
  },
];

export const FACILITY_MAX = 5;

export function initialFacilities(club: Club): Facilities {
  const base = club.tier >= 78 ? 4 : club.tier >= 74 ? 3 : club.tier >= 68 ? 2 : 1;
  return { stadium: base, training: base, medical: base, academy: Math.max(1, base - 1) };
}

/** Upgrade cost in millions of league currency. */
export function facilityUpgradeCost(club: Club, currentLevel: number): number {
  return Math.round(economyOf(club).facilityBase
    * Math.pow(currentLevel, 2) * (club.tier / 70) * 10) / 10;
}

/** Home-match income in millions of league currency. */
export function matchdayIncome(club: Club, facilities: Facilities): number {
  return economyOf(club).incomeBase * (club.tier / 70)
    * (0.6 + facilities.stadium * 0.22);
}

// ---------------------------------------------------------- club economy
export type ClubCompetitionKind = "league" | "cup" | "continental" | "cwc" | "playoffs" | "friendly";

export interface SponsorContract {
  id: string;
  nameAr: string;
  annualM: number;
  seasonsLeft: number;
  signedYear: number;
}

export interface ClubEconomyState {
  /** 1 = the fair local ticket price; the player can set 0.5..2.5. */
  ticketRatio: number;
  sponsor: SponsorContract | null;
  /** Official matches since the last sponsor installment. */
  sponsorMatches: number;
  /** Sponsor money already paid in the current season (cap = annualM). */
  sponsorPaidThisSeasonM: number;
  seasonYear: number;
  seasonIncome: {
    ticketsM: number;
    awayShareM: number;
    resultPrizeM: number;
    sponsorM: number;
    trophyPrizeM: number;
  };
}

export function defaultClubEconomy(seasonYear: number): ClubEconomyState {
  return {
    ticketRatio: 1,
    sponsor: null,
    sponsorMatches: 0,
    sponsorPaidThisSeasonM: 0,
    seasonYear,
    seasonIncome: {
      ticketsM: 0, awayShareM: 0, resultPrizeM: 0, sponsorM: 0, trophyPrizeM: 0,
    },
  };
}

/**
 * Small-division budgets sit far below their league income base, so the
 * new income lines (not gate receipts, which already existed) scale down
 * there instead of letting one season buy a whole squad.
 */
export function clubEconomyScale(club: Club): number {
  const eco = economyOf(club);
  return Math.max(0.45, Math.min(1,
    Math.sqrt(initialBudget(club) / Math.max(0.0001, eco.incomeBase * 60))));
}

export function clubEconomyOf(career: CareerState, club: Club): ClubEconomyState {
  const saved = career.clubEconomy?.[club.id];
  if (!saved) return defaultClubEconomy(career.seasonYear);
  const base = defaultClubEconomy(saved.seasonYear ?? career.seasonYear);
  return {
    ...base,
    ...saved,
    ticketRatio: Math.max(0.5, Math.min(2.5, saved.ticketRatio ?? 1)),
    sponsor: saved.sponsor ?? null,
    seasonIncome: { ...base.seasonIncome, ...(saved.seasonIncome ?? {}) },
  };
}

export function ensureClubEconomy(career: CareerState, club: Club): ClubEconomyState {
  career.clubEconomy = career.clubEconomy ?? {};
  const state = clubEconomyOf(career, club);
  if (state.seasonYear < career.seasonYear) {
    state.seasonYear = career.seasonYear;
    state.sponsorMatches = 0;
    state.sponsorPaidThisSeasonM = 0;
    state.seasonIncome = defaultClubEconomy(career.seasonYear).seasonIncome;
  }
  career.clubEconomy[club.id] = state;
  return state;
}

/** Plausible capacity from club size and the stadium facility level. */
export function stadiumCapacity(club: Club, facilities: Facilities): number {
  const base = 6000 * Math.exp(Math.max(-0.85, (club.tier - 58) / 13));
  const levelFactor = 0.75 + facilities.stadium * 0.3;
  return Math.round(Math.max(2500, Math.min(92000, base * levelFactor)) / 100) * 100;
}

export interface TicketQuote {
  capacity: number;
  attendance: number;
  attendanceRate: number;
  ticketPrice: number; // league currency units, not millions
  revenueM: number;
  fairTicketPrice: number;
}

/**
 * Gate receipts for one home match. The fair price is calibrated so the
 * old matchday income stays the anchor; raising the price lifts revenue
 * up to a point, then empty seats (and annoyed fans) win.
 */
export function ticketQuote(
  club: Club,
  facilities: Facilities,
  ticketRatio: number,
  opts: {
    popularity?: number;
    opponentTier?: number;
    competition?: ClubCompetitionKind;
    derby?: boolean;
    formPoints?: number; // points from the last five, 0..15
  } = {},
): TicketQuote {
  const ratio = Math.max(0.5, Math.min(2.5, ticketRatio));
  const capacity = stadiumCapacity(club, facilities);
  const compBoost = opts.competition === "cwc" ? 0.16
    : opts.competition === "continental" ? 0.12
    : opts.competition === "cup" || opts.competition === "playoffs" ? 0.07
    : opts.competition === "friendly" ? -0.18 : 0;
  const demand = Math.max(0.16, Math.min(1,
    0.84
    - 0.42 * (ratio - 1)
    + ((opts.popularity ?? 50) - 50) * 0.0016
    + ((opts.opponentTier ?? club.tier) - club.tier) * 0.006
    + ((opts.formPoints ?? 7) - 7) * 0.008
    + compBoost
    + (opts.derby ? 0.1 : 0),
  ));
  const attendance = Math.round(capacity * demand);
  // Anchor: at the fair price and a normal crowd the gate is close to
  // the pre-existing home-match income, slightly trimmed because wins,
  // sponsors and prizes now add separate income lines.
  const fairGateM = matchdayIncome(club, facilities) * 0.92;
  const fairTicketPrice = Math.max(1,
    (fairGateM * 1_000_000) / Math.max(1, capacity * 0.84));
  const ticketPrice = fairTicketPrice * ratio;
  const revenueM = roundMoney((attendance * ticketPrice) / 1_000_000);
  return {
    capacity,
    attendance,
    attendanceRate: demand,
    ticketPrice: Math.round(ticketPrice * 100) / 100,
    revenueM,
    fairTicketPrice: Math.round(fairTicketPrice * 100) / 100,
  };
}

function competitionFactor(kind: ClubCompetitionKind): number {
  return kind === "cwc" ? 3
    : kind === "continental" ? 2.2
    : kind === "playoffs" ? 1.6
    : kind === "cup" ? 1.35
    : kind === "friendly" ? 0.35 : 1;
}

/** Result prize for every match: a win pays clearly more than a draw/loss. */
export function matchResultPrizeM(
  club: Club,
  outcome: "W" | "D" | "L",
  kind: ClubCompetitionKind,
  opponentTier = club.tier,
  derby = false,
): number {
  const base = outcome === "W" ? 0.34 : outcome === "D" ? 0.13 : 0.05;
  const opponentFactor = Math.max(0.75, Math.min(1.35,
    1 + (opponentTier - club.tier) * 0.018));
  return roundMoney(economyOf(club).incomeBase * base * clubEconomyScale(club)
    * competitionFactor(kind) * opponentFactor * (derby ? 1.25 : 1));
}

/** Away share: broadcast/travel money, deliberately below home gate receipts. */
export function awayMatchShareM(
  club: Club,
  kind: ClubCompetitionKind,
  opponentTier = club.tier,
  derby = false,
): number {
  const opponentFactor = Math.max(0.8, Math.min(1.3,
    1 + (opponentTier - club.tier) * 0.014));
  return roundMoney(economyOf(club).incomeBase * 0.1 * clubEconomyScale(club)
    * competitionFactor(kind) * opponentFactor * (derby ? 1.2 : 1));
}

/** One-off prize money for lifting a trophy, scaled to the competition. */
export function trophyPrizeM(
  club: Club,
  kind: ClubCompetitionKind | "league",
): number {
  const factor = kind === "cwc" ? 35
    : kind === "continental" ? 20
    : kind === "playoffs" ? 10
    : kind === "league" ? 9
    : kind === "cup" ? 7 : 0;
  const clubFactor = Math.max(0.65, Math.min(1.25, club.tier / 70));
  return roundMoney(economyOf(club).incomeBase * factor * clubFactor
    * clubEconomyScale(club));
}

export interface SponsorOffer {
  id: string;
  nameAr: string;
  descAr: string;
  years: number;
  annualM: number;
  signingBonusM: number;
  lockedReason: string | null;
}

export function sponsorOffers(
  club: Club,
  popularity: number,
  trophyCount: number,
): SponsorOffer[] {
  const eco = economyOf(club);
  const clubFactor = (0.68 + club.tier / 100)
    * (0.85 + Math.max(0, Math.min(100, popularity)) / 333)
    * (1 + Math.min(0.18, trophyCount * 0.02));
  const make = (
    id: string, nameAr: string, descAr: string, years: number,
    factor: number, lockedReason: string | null,
  ): SponsorOffer => {
    const annualM = roundMoney(eco.incomeBase * factor * clubFactor
      * clubEconomyScale(club));
    return {
      id, nameAr, descAr, years, annualM,
      signingBonusM: roundMoney(annualM * 0.15),
      lockedReason,
    };
  };
  return [
    make("local", "راعٍ محلي", "إعلانات ملعب وقميص من شركات مدينتك، عقد قصير وآمن.", 1, 2.4, null),
    make("regional", "راعٍ إقليمي", "حملة إعلانية أوسع في بلدك وقارتك مقابل التزام موسمين.", 2, 3.6,
      eco.reputation >= 35 || club.tier >= 62 ? null
        : "محتاج سمعة دوري أو نادٍ أقوى عشان راعٍ إقليمي يقتنع."),
    make("global", "راعٍ عالمي", "صفقة إعلانية كبيرة لثلاثة مواسم للأندية المشهورة والبطلة.", 3, 5,
      eco.reputation >= 65 && (popularity >= 60 || trophyCount >= 2 || club.tier >= 75)
        ? null
        : "محتاج شعبية 60% أو بطولتين، وفي دوري قوي السمعة."),
  ];
}

export interface ClubMatchIncome {
  ticketsM: number;
  awayShareM: number;
  resultPrizeM: number;
  sponsorM: number;
  totalM: number;
  attendance: number | null;
  capacity: number | null;
  ticketPrice: number | null;
  popularityDelta: number;
}

/**
 * Book one match's money into the club budget and season ledger.
 * Home: gate receipts + result prize. Away: smaller broadcast/travel
 * share + result prize. Sponsor installments land every five official
 * matches, capped at the annual value.
 */
export function applyClubMatchIncome(
  career: CareerState,
  club: Club,
  args: {
    outcome: "W" | "D" | "L";
    wasHome: boolean;
    kind: ClubCompetitionKind;
    opponentTier?: number;
    derby?: boolean;
    formPoints?: number;
  },
): ClubMatchIncome {
  const state = ensureClubEconomy(career, club);
  const facilities = facilitiesOf(career, club);
  let ticketsM = 0;
  let awayShareM = 0;
  let attendance: number | null = null;
  let capacity: number | null = null;
  let ticketPrice: number | null = null;
  let popularityDelta = 0;
  if (args.wasHome) {
    const quote = ticketQuote(club, facilities, state.ticketRatio, {
      popularity: career.popularity,
      opponentTier: args.opponentTier,
      competition: args.kind,
      derby: args.derby,
      formPoints: args.formPoints,
    });
    ticketsM = quote.revenueM;
    attendance = quote.attendance;
    capacity = quote.capacity;
    ticketPrice = quote.ticketPrice;
    if (state.ticketRatio >= 2.2) popularityDelta = -0.3;
    else if (state.ticketRatio >= 1.8) popularityDelta = -0.15;
    else if (state.ticketRatio <= 0.75) popularityDelta = 0.05;
  } else {
    awayShareM = awayMatchShareM(club, args.kind, args.opponentTier, args.derby);
  }
  const resultPrizeM = matchResultPrizeM(
    club, args.outcome, args.kind, args.opponentTier, args.derby,
  );
  let sponsorM = 0;
  if (args.kind !== "friendly" && state.sponsor) {
    state.sponsorMatches += 1;
    if (state.sponsorMatches >= 5) {
      state.sponsorMatches = 0;
      const due = roundMoney(state.sponsor.annualM / 8);
      sponsorM = roundMoney(Math.max(0, Math.min(
        due,
        state.sponsor.annualM - state.sponsorPaidThisSeasonM,
      )));
      state.sponsorPaidThisSeasonM = roundMoney(
        state.sponsorPaidThisSeasonM + sponsorM,
      );
    }
  }
  const totalM = roundMoney(ticketsM + awayShareM + resultPrizeM + sponsorM);
  career.budgets[club.id] = roundMoney(budgetOf(career, club) + totalM);
  state.seasonIncome.ticketsM = roundMoney(state.seasonIncome.ticketsM + ticketsM);
  state.seasonIncome.awayShareM = roundMoney(state.seasonIncome.awayShareM + awayShareM);
  state.seasonIncome.resultPrizeM = roundMoney(state.seasonIncome.resultPrizeM + resultPrizeM);
  state.seasonIncome.sponsorM = roundMoney(state.seasonIncome.sponsorM + sponsorM);
  return {
    ticketsM, awayShareM, resultPrizeM, sponsorM, totalM,
    attendance, capacity, ticketPrice, popularityDelta,
  };
}

/** Book a trophy prize into the budget/ledger; returns the amount. */
export function applyTrophyPrize(
  career: CareerState,
  club: Club,
  kind: ClubCompetitionKind | "league",
): number {
  const amountM = trophyPrizeM(club, kind);
  if (amountM <= 0) return 0;
  const state = ensureClubEconomy(career, club);
  career.budgets[club.id] = roundMoney(budgetOf(career, club) + amountM);
  state.seasonIncome.trophyPrizeM = roundMoney(
    state.seasonIncome.trophyPrizeM + amountM,
  );
  return amountM;
}

/**
 * Sign (or extend in its final season) a sponsor deal. The signing
 * bonus lands immediately; the annual value then arrives in
 * installments during official matches.
 */
export function signSponsor(
  career: CareerState,
  club: Club,
  offer: SponsorOffer,
): { ok: boolean; message: string; signingBonusM: number } {
  if (offer.lockedReason) {
    return { ok: false, message: offer.lockedReason, signingBonusM: 0 };
  }
  const state = ensureClubEconomy(career, club);
  const current = state.sponsor;
  if (current && current.seasonsLeft > 1) {
    return {
      ok: false,
      message: `عندك عقد ${current.nameAr} لسه باقي له ${current.seasonsLeft} مواسم. التجديد أو التغيير في آخر موسم.`,
      signingBonusM: 0,
    };
  }
  const extending = Boolean(current);
  const signingBonusM = extending
    ? roundMoney(offer.annualM * 0.1)
    : offer.signingBonusM;
  state.sponsor = {
    id: offer.id,
    nameAr: offer.nameAr,
    annualM: offer.annualM,
    seasonsLeft: (current?.seasonsLeft ?? 0) + offer.years,
    signedYear: career.seasonYear,
  };
  career.budgets[club.id] = roundMoney(budgetOf(career, club) + signingBonusM);
  state.seasonIncome.sponsorM = roundMoney(
    state.seasonIncome.sponsorM + signingBonusM,
  );
  return {
    ok: true,
    signingBonusM,
    message: extending
      ? `جددت عقد الإعلانات مع ${offer.nameAr} لـ${offer.years} مواسم إضافية، ومكافأة التجديد ${fmtMoney(signingBonusM, club)} دخلت الميزانية.`
      : `وقعت عقد إعلانات مع ${offer.nameAr} لـ${offer.years} ${offer.years === 1 ? "موسم" : "مواسم"}، ومكافأة التوقيع ${fmtMoney(signingBonusM, club)} دخلت الميزانية.`,
  };
}

// ------------------------------------------------------------------ calendar
export interface SeasonCalendar {
  start: Date; // first round
  end: Date; // last round
  summerWindow: { from: Date; to: Date };
  winterWindow: { from: Date; to: Date };
}

/** Season runs mid-August to early May; rounds are weekly. */
export function seasonCalendar(seasonYear: number, totalRounds: number): SeasonCalendar {
  const start = new Date(seasonYear, 7, 15); // 15 Aug
  const end = new Date(start.getTime() + (totalRounds - 1) * 7 * 86400000);
  return {
    start,
    end,
    summerWindow: { from: new Date(seasonYear, 6, 1), to: new Date(seasonYear, 8, 1) },
    winterWindow: { from: new Date(seasonYear + 1, 0, 1), to: new Date(seasonYear + 1, 0, 31) },
  };
}

export function roundDate(seasonYear: number, round: number): Date {
  return new Date(seasonYear, 7, 15 + (round - 1) * 7);
}

export type WindowKind = "summer" | "winter" | null;

export function windowAt(date: Date, seasonYear: number, totalRounds: number): WindowKind {
  const cal = seasonCalendar(seasonYear, totalRounds);
  if (date >= cal.summerWindow.from && date <= cal.summerWindow.to) return "summer";
  if (date >= cal.winterWindow.from && date <= cal.winterWindow.to) return "winter";
  return null;
}

const MONTHS_AR = [
  "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
  "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر",
];

export function fmtDate(d: Date): string {
  return `${d.getDate()} ${MONTHS_AR[d.getMonth()]} ${d.getFullYear()}`;
}

// ------------------------------------------------------- countries & trophies
export type Continent = "africa" | "asia" | "europe" | "americas";

export const CONTINENTS: {
  id: Continent; nameAr: string; icon: string; desc: string;
}[] = [
  { id: "africa", nameAr: "أفريقيا", icon: "🌍",
    desc: "أقوى 12 دورياً أفريقياً ممتازاً، ومصر لحد الدرجة الرابعة، ودوري أبطال أفريقيا بالمجموعات ذهاباً وإياباً" },
  { id: "asia", nameAr: "آسيا", icon: "🌏",
    desc: "أقوى 5 دوريات آسيوية مع الدوري السعودي بدرجتيه، ودوري أبطال آسيا للنخبة" },
  { id: "europe", nameAr: "أوروبا", icon: "🏰",
    desc: "أقوى 12 دورياً أوروبياً، وإنجلترا لحد الدرجة الرابعة وإسبانيا وألمانيا وفرنسا وإيطاليا بدرجتين، ودوري الأبطال والدوري الأوروبي والمؤتمر بنظام مرحلة الدوري الحالي" },
  { id: "americas", nameAr: "الأمريكتان", icon: "🌎",
    desc: "الأمريكي بمؤتمراته وملحقه، والأرجنتيني بمجموعتيه، والبرازيلي ذهاباً وإياباً" },
];

/** How a continental competition is played. */
export type ContinentalFormat = "leaguePhase" | "groups" | "knockout";

export interface CountryCompetition {
  id: string;
  nameAr: string;
  kind: "league" | "cup" | "continental";
  desc: string;
  /** League positions (1-based, inclusive) that qualify, for continental. */
  qualifyFrom?: number;
  qualifyTo?: number;
  /** Continental system: league phase / groups / two-legged knockout. */
  format?: ContinentalFormat;
}

export interface Country {
  leagueId: string;
  nameAr: string;
  flag: string;
  confederation: Continent;
  competitions: CountryCompetition[];
  relegationFrom: number; // first relegation position
  /** Division below/above in the game, for promotion & relegation swaps. */
  lowerLeagueId?: string;
  upperLeagueId?: string;
  /** Clubs swapped between divisions each season. */
  swapSpots?: number;
}

const UCL_DESC = "النظام الحالي: مرحلة دوري من 36 فريقاً و8 مباريات لكل فريق، أول 8 لدور الـ16 مباشرة، ومن 9 إلى 24 ملحق ذهاب وإياب، ثم خروج مغلوب ذهاب وإياب حتى نهائي من مباراة واحدة.";
const UEL_DESC = "النظام الحالي: مرحلة دوري من 36 فريقاً و8 مباريات، أول 8 لدور الـ16، ومن 9 إلى 24 ملحق ذهاب وإياب، ثم أدوار إقصائية ذهاب وإياب ونهائي واحد.";
const UECL_DESC = "النظام الحالي: مرحلة دوري من 36 فريقاً و6 مباريات، أول 8 لدور الـ16، ومن 9 إلى 24 ملحق ذهاب وإياب، ثم أدوار إقصائية ذهاب وإياب ونهائي واحد.";
const CAF_CL_DESC = "النظام الحالي: 16 فريقاً في 4 مجموعات، ذهاب وإياب داخل المجموعة (6 مباريات)، أول وثاني كل مجموعة لربع النهائي، والأدوار الإقصائية ذهاب وإياب حتى النهائي.";
const CAF_CC_DESC = "16 فريقاً في 4 مجموعات ذهاباً وإياباً، أول وثاني كل مجموعة لربع النهائي، والأدوار الإقصائية ذهاب وإياب.";

const europeComps = (leagueName: string, cupId: string, cupName: string,
  clubs: number, rounds: number,
  spots: { ucl: number; uelFrom: number; uelTo: number; uecl: number },
): CountryCompetition[] => [
  { id: "league", nameAr: leagueName, kind: "league",
    desc: `${clubs} نادياً، ذهاب وإياب (${rounds} جولة). أول ${spots.ucl} مراكز لدوري أبطال أوروبا، و${spots.uelFrom === spots.uelTo ? `المركز ${spots.uelFrom}` : `المركزان ${spots.uelFrom} و${spots.uelTo}`} للدوري الأوروبي، والمركز ${spots.uecl} لدوري المؤتمر.` },
  { id: cupId, nameAr: cupName, kind: "cup", desc: "خروج المغلوب من مباراة واحدة حتى النهائي." },
  { id: "ucl", nameAr: "دوري أبطال أوروبا", kind: "continental", format: "leaguePhase",
    desc: `لأول ${spots.ucl} مراكز في الدوري في الموسم الماضي. ${UCL_DESC}`,
    qualifyFrom: 1, qualifyTo: spots.ucl },
  { id: "uel", nameAr: "الدوري الأوروبي", kind: "continental", format: "leaguePhase",
    desc: `${spots.uelFrom === spots.uelTo ? `لصاحب المركز ${spots.uelFrom}` : `لصاحبي المركزين ${spots.uelFrom} و${spots.uelTo}`} في الدوري. ${UEL_DESC}`,
    qualifyFrom: spots.uelFrom, qualifyTo: spots.uelTo },
  { id: "uecl", nameAr: "دوري المؤتمر الأوروبي", kind: "continental", format: "leaguePhase",
    desc: `لصاحب المركز ${spots.uecl} في الدوري. ${UECL_DESC}`,
    qualifyFrom: spots.uecl, qualifyTo: spots.uecl },
];

const africaComps = (leagueName: string, cupId: string, cupName: string,
  clubs: number, rounds: number, clSpots = 2,
): CountryCompetition[] => [
  { id: "league", nameAr: leagueName, kind: "league",
    desc: `${clubs} نادياً، ذهاب وإياب (${rounds} جولة). ${clSpots === 2 ? "الأول والثاني يتأهلان" : "البطل يتأهل"} لدوري أبطال أفريقيا، و${clSpots === 2 ? "الثالث" : "الثاني"} للكونفدرالية.` },
  { id: cupId, nameAr: cupName, kind: "cup", desc: "خروج المغلوب من مباراة واحدة حتى النهائي." },
  { id: "caf-cl", nameAr: "دوري أبطال أفريقيا", kind: "continental", format: "groups",
    desc: `${clSpots === 2 ? "لأول وثاني الدوري" : "لبطل الدوري"} في الموسم الماضي. ${CAF_CL_DESC}`,
    qualifyFrom: 1, qualifyTo: clSpots },
  { id: "caf-cc", nameAr: "كأس الكونفدرالية الأفريقية", kind: "continental", format: "groups",
    desc: `لصاحب المركز ${clSpots + 1} في الدوري. ${CAF_CC_DESC}`,
    qualifyFrom: clSpots + 1, qualifyTo: clSpots + 1 },
];

const asiaComps = (leagueName: string, cupId: string, cupName: string,
  clubs: number, rounds: number, afcSpots: number,
): CountryCompetition[] => [
  { id: "league", nameAr: leagueName, kind: "league",
    desc: `${clubs} نادياً، ذهاب وإياب (${rounds} جولة). أول ${afcSpots} مراكز يتأهلون لدوري أبطال آسيا للنخبة.` },
  { id: cupId, nameAr: cupName, kind: "cup", desc: "خروج المغلوب من مباراة واحدة حتى النهائي." },
  { id: "afc-cl", nameAr: "دوري أبطال آسيا للنخبة", kind: "continental", format: "knockout",
    desc: `لأول ${afcSpots} مراكز في الدوري في الموسم الماضي. 16 فريقاً من أقوى دوريات آسيا، أدوار إقصائية ذهاب وإياب حتى نهائي من مباراة واحدة.`,
    qualifyFrom: 1, qualifyTo: afcSpots },
];

const BIG5 = { ucl: 4, uelFrom: 5, uelTo: 6, uecl: 7 };

/** A lower division: league + domestic cup, promotion/relegation swaps. */
const lowerDivision = (args: {
  leagueId: string; nameAr: string; flag: string;
  confederation: Continent; leagueName: string; cupId: string;
  cupName: string; clubs: number; rounds: number;
  relegationFrom: number; upperLeagueId: string; lowerLeagueId?: string;
  swapSpots: number; note: string;
}): Country => ({
  leagueId: args.leagueId, nameAr: args.nameAr, flag: args.flag,
  confederation: args.confederation,
  relegationFrom: args.relegationFrom,
  upperLeagueId: args.upperLeagueId,
  lowerLeagueId: args.lowerLeagueId,
  swapSpots: args.swapSpots,
  competitions: [
    { id: "league", nameAr: args.leagueName, kind: "league",
      desc: `${args.clubs} نادياً، ذهاب وإياب (${args.rounds} جولة). ${args.note}` },
    { id: args.cupId, nameAr: args.cupName, kind: "cup",
      desc: "خروج المغلوب من مباراة واحدة حتى النهائي." },
  ],
});

export const COUNTRIES: Country[] = [
  // ---------------------------------------------------------- Africa (12)
  {
    leagueId: "egypt", nameAr: "مصر", flag: "🇪🇬", confederation: "africa",
    relegationFrom: 18, lowerLeagueId: "egypt2", swapSpots: 3,
    competitions: africaComps("الدوري المصري الممتاز", "egypt-cup", "كأس مصر", 20, 38),
  },
  {
    leagueId: "egypt2", nameAr: "مصر — الدرجة الثانية", flag: "🇪🇬", confederation: "africa",
    relegationFrom: 17, upperLeagueId: "egypt", lowerLeagueId: "egypt3", swapSpots: 3,
    competitions: [
      { id: "league", nameAr: "الدوري المصري الدرجة الثانية", kind: "league",
        desc: "ذهاب وإياب طوال الموسم. أول 3 مراكز يصعدون للدوري الممتاز، وآخر 3 يهبطون للدرجة الثالثة." },
      { id: "egypt-cup", nameAr: "كأس مصر", kind: "cup", desc: "خروج المغلوب من مباراة واحدة حتى النهائي." },
    ],
  },
  lowerDivision({
    leagueId: "egypt3", nameAr: "مصر — الدرجة الثالثة", flag: "🇪🇬",
    confederation: "africa", leagueName: "الدوري المصري الدرجة الثالثة (القسم الثاني ب)",
    cupId: "egypt-cup", cupName: "كأس مصر", clubs: 20, rounds: 38,
    relegationFrom: 18, upperLeagueId: "egypt2", lowerLeagueId: "egypt4",
    swapSpots: 3,
    note: "أقوى أندية القسم الثاني ب (56 نادياً في الواقع بمجموعات). أول 3 مراكز يصعدون للدرجة الثانية، وآخر 3 يهبطون للدرجة الرابعة. قوائم أندية صغيرة كتير غير منشورة رسمياً، فاتعملت بأسماء محلية مولّدة.",
  }),
  lowerDivision({
    leagueId: "egypt4", nameAr: "مصر — الدرجة الرابعة", flag: "🇪🇬",
    confederation: "africa", leagueName: "الدوري المصري الدرجة الرابعة (القسم الثالث)",
    cupId: "egypt-cup", cupName: "كأس مصر", clubs: 20, rounds: 38,
    relegationFrom: 19, upperLeagueId: "egypt3", swapSpots: 3,
    note: "أندية معروفة من القسم الثالث (167 نادياً في الواقع بمجموعات). أول 3 مراكز يصعدون للدرجة الثالثة. قوائم اللاعبين غير منشورة رسمياً لهذه الأندية، فاتعملت بأسماء محلية مولّدة.",
  }),
  {
    leagueId: "morocco", nameAr: "المغرب", flag: "🇲🇦", confederation: "africa",
    relegationFrom: 15,
    competitions: africaComps("الدوري المغربي", "morocco-cup", "كأس العرش", 16, 30),
  },
  {
    leagueId: "algeria", nameAr: "الجزائر", flag: "🇩🇿", confederation: "africa",
    relegationFrom: 15,
    competitions: africaComps("الدوري الجزائري", "algeria-cup", "كأس الجزائر", 16, 30),
  },
  {
    leagueId: "tunisia", nameAr: "تونس", flag: "🇹🇳", confederation: "africa",
    relegationFrom: 15,
    competitions: africaComps("الدوري التونسي", "tunisia-cup", "كأس تونس", 16, 30),
  },
  {
    leagueId: "south-africa", nameAr: "جنوب أفريقيا", flag: "🇿🇦", confederation: "africa",
    relegationFrom: 16,
    competitions: africaComps("الدوري الجنوب أفريقي", "south-africa-cup", "كأس جنوب أفريقيا", 16, 30),
  },
  {
    leagueId: "dr-congo", nameAr: "الكونغو الديمقراطية", flag: "🇨🇩", confederation: "africa",
    relegationFrom: 29,
    competitions: [
      { id: "league", nameAr: "الدوري الكونغولي", kind: "league",
        desc: "30 نادياً في مجموعتين (16+14) ذهاباً وإياباً داخل المجموعة، مع جولات إضافية للمجموعة الأصغر حتى يلعب الجميع 30 مباراة، وأول 4 من كل مجموعة لدور البطولة الإقصائي. بطل ووصيف المجموعتين لدوري أبطال أفريقيا." },
      { id: "dr-congo-cup", nameAr: "كأس الكونغو", kind: "cup", desc: "خروج المغلوب من مباراة واحدة حتى النهائي." },
      { id: "caf-cl", nameAr: "دوري أبطال أفريقيا", kind: "continental", format: "groups",
        desc: `لأول مركزين في الترتيب العام. ${CAF_CL_DESC}`, qualifyFrom: 1, qualifyTo: 2 },
      { id: "caf-cc", nameAr: "كأس الكونفدرالية الأفريقية", kind: "continental", format: "groups",
        desc: `لصاحب المركز الثالث. ${CAF_CC_DESC}`, qualifyFrom: 3, qualifyTo: 3 },
    ],
  },
  {
    leagueId: "angola", nameAr: "أنغولا", flag: "🇦🇴", confederation: "africa",
    relegationFrom: 14,
    competitions: africaComps("الدوري الأنغولي", "angola-cup", "كأس أنغولا", 16, 30, 1),
  },
  {
    leagueId: "sudan", nameAr: "السودان", flag: "🇸🇩", confederation: "africa",
    relegationFrom: 31,
    competitions: [
      { id: "league", nameAr: "الدوري السوداني", kind: "league",
        desc: "33 نادياً في دور واحد (33 جولة) بنظام الدوري الموسع الحالي. البطل لدوري أبطال أفريقيا والثاني للكونفدرالية." },
      { id: "sudan-cup", nameAr: "كأس السودان", kind: "cup", desc: "خروج المغلوب من مباراة واحدة حتى النهائي." },
      { id: "caf-cl", nameAr: "دوري أبطال أفريقيا", kind: "continental", format: "groups",
        desc: `لبطل الدوري. ${CAF_CL_DESC}`, qualifyFrom: 1, qualifyTo: 1 },
      { id: "caf-cc", nameAr: "كأس الكونفدرالية الأفريقية", kind: "continental", format: "groups",
        desc: `لصاحب المركز الثاني. ${CAF_CC_DESC}`, qualifyFrom: 2, qualifyTo: 2 },
    ],
  },
  {
    leagueId: "tanzania", nameAr: "تنزانيا", flag: "🇹🇿", confederation: "africa",
    relegationFrom: 15,
    competitions: africaComps("الدوري التنزاني", "tanzania-cup", "كأس تنزانيا", 16, 30, 1),
  },
  {
    leagueId: "nigeria", nameAr: "نيجيريا", flag: "🇳🇬", confederation: "africa",
    relegationFrom: 17,
    competitions: africaComps("الدوري النيجيري", "nigeria-cup", "كأس نيجيريا", 20, 38, 1),
  },
  {
    leagueId: "ghana", nameAr: "غانا", flag: "🇬🇭", confederation: "africa",
    relegationFrom: 16,
    competitions: africaComps("الدوري الغاني", "ghana-cup", "كأس غانا", 18, 34, 1),
  },
  {
    leagueId: "zambia", nameAr: "زامبيا", flag: "🇿🇲", confederation: "africa",
    relegationFrom: 16,
    competitions: africaComps("الدوري الزامبي", "zambia-cup", "كأس زامبيا", 18, 34, 1),
  },
  // ------------------------------------------------- Asia (top 5 + Saudi)
  {
    leagueId: "saudi", nameAr: "السعودية", flag: "🇸🇦", confederation: "asia",
    relegationFrom: 16, lowerLeagueId: "saudi2", swapSpots: 3,
    competitions: asiaComps("الدوري السعودي", "saudi-cup", "كأس خادم الحرمين الشريفين", 18, 34, 3),
  },
  lowerDivision({
    leagueId: "saudi2", nameAr: "السعودية — الدرجة الثانية", flag: "🇸🇦",
    confederation: "asia", leagueName: "الدوري السعودي الدرجة الثانية (دوري يلو)",
    cupId: "saudi-cup", cupName: "كأس خادم الحرمين الشريفين", clubs: 18, rounds: 34,
    relegationFrom: 16, upperLeagueId: "saudi", swapSpots: 3,
    note: "أول 3 مراكز يصعدون لدوري روشن، وآخر 3 يهبطون للدرجة الثالثة.",
  }),
  {
    leagueId: "japan", nameAr: "اليابان", flag: "🇯🇵", confederation: "asia",
    relegationFrom: 18,
    competitions: asiaComps("الدوري الياباني", "japan-cup", "كأس الإمبراطور", 20, 38, 3),
  },
  {
    leagueId: "south-korea", nameAr: "كوريا الجنوبية", flag: "🇰🇷", confederation: "asia",
    relegationFrom: 12,
    competitions: asiaComps("الدوري الكوري الجنوبي", "korea-cup", "كأس كوريا", 12, 33, 2),
  },
  {
    leagueId: "iran", nameAr: "إيران", flag: "🇮🇷", confederation: "asia",
    relegationFrom: 15,
    competitions: asiaComps("الدوري الإيراني", "iran-cup", "كأس حذفي", 16, 30, 2),
  },
  {
    leagueId: "uae", nameAr: "الإمارات", flag: "🇦🇪", confederation: "asia",
    relegationFrom: 13,
    competitions: asiaComps("الدوري الإماراتي", "uae-cup", "كأس رئيس الدولة", 14, 26, 2),
  },
  {
    leagueId: "qatar", nameAr: "قطر", flag: "🇶🇦", confederation: "asia",
    relegationFrom: 12,
    competitions: asiaComps("الدوري القطري", "qatar-cup", "كأس أمير قطر", 12, 22, 1),
  },
  // --------------------------------------------------------- Europe (12)
  {
    leagueId: "england", nameAr: "إنجلترا", flag: "🏴󠁧󠁢󠁥󠁮󠁧󠁿", confederation: "europe",
    relegationFrom: 18, lowerLeagueId: "championship", swapSpots: 3,
    competitions: europeComps("الدوري الإنجليزي الممتاز", "england-cup", "كأس الاتحاد الإنجليزي", 20, 38, BIG5),
  },
  {
    leagueId: "championship", nameAr: "إنجلترا — الدرجة الثانية", flag: "🏴󠁧󠁢󠁥󠁮󠁧󠁿", confederation: "europe",
    relegationFrom: 22, upperLeagueId: "england", lowerLeagueId: "england3", swapSpots: 3,
    competitions: [
      { id: "league", nameAr: "الدوري الإنجليزي الدرجة الثانية", kind: "league",
        desc: "24 نادياً، ذهاب وإياب (46 جولة). أول مركزين صعود مباشر للبريميرليج والثالث عبر ملحق الصعود، وآخر 3 يهبطون للدرجة الثالثة." },
      { id: "england-cup", nameAr: "كأس الاتحاد الإنجليزي", kind: "cup", desc: "خروج المغلوب من مباراة واحدة حتى النهائي في ويمبلي." },
    ],
  },
  lowerDivision({
    leagueId: "england3", nameAr: "إنجلترا — الدرجة الثالثة", flag: "🏴󠁧󠁢󠁥󠁮󠁧󠁿",
    confederation: "europe", leagueName: "الدوري الإنجليزي الدرجة الثالثة (League One)",
    cupId: "england-cup", cupName: "كأس الاتحاد الإنجليزي", clubs: 24, rounds: 46,
    relegationFrom: 21, upperLeagueId: "championship", lowerLeagueId: "england4",
    swapSpots: 3,
    note: "أول مركزين صعود مباشر للدرجة الثانية والثالث عبر ملحق الصعود، وآخر 4 يهبطون للدرجة الرابعة.",
  }),
  lowerDivision({
    leagueId: "england4", nameAr: "إنجلترا — الدرجة الرابعة", flag: "🏴󠁧󠁢󠁥󠁮󠁧󠁿",
    confederation: "europe", leagueName: "الدوري الإنجليزي الدرجة الرابعة (League Two)",
    cupId: "england-cup", cupName: "كأس الاتحاد الإنجليزي", clubs: 24, rounds: 46,
    relegationFrom: 23, upperLeagueId: "england3", swapSpots: 4,
    note: "أول 3 مراكز صعود مباشر للدرجة الثالثة والرابع عبر ملحق الصعود، وآخر مركزين يهبطون للدوري الوطني.",
  }),
  {
    leagueId: "spain", nameAr: "إسبانيا", flag: "🇪🇸", confederation: "europe",
    relegationFrom: 18, lowerLeagueId: "spain2", swapSpots: 3,
    competitions: europeComps("الدوري الإسباني", "spain-cup", "كأس ملك إسبانيا", 20, 38, BIG5),
  },
  lowerDivision({
    leagueId: "spain2", nameAr: "إسبانيا — الدرجة الثانية", flag: "🇪🇸",
    confederation: "europe", leagueName: "الدوري الإسباني الدرجة الثانية (LaLiga 2)",
    cupId: "spain-cup", cupName: "كأس ملك إسبانيا", clubs: 22, rounds: 42,
    relegationFrom: 19, upperLeagueId: "spain", swapSpots: 3,
    note: "أول مركزين صعود مباشر لليجا والثالث عبر ملحق الصعود، وآخر 4 يهبطون للدرجة الثالثة.",
  }),
  {
    leagueId: "italy", nameAr: "إيطاليا", flag: "🇮🇹", confederation: "europe",
    relegationFrom: 18, lowerLeagueId: "italy2", swapSpots: 3,
    competitions: europeComps("الدوري الإيطالي", "italy-cup", "كأس إيطاليا", 20, 38, BIG5),
  },
  lowerDivision({
    leagueId: "italy2", nameAr: "إيطاليا — الدرجة الثانية", flag: "🇮🇹",
    confederation: "europe", leagueName: "الدوري الإيطالي الدرجة الثانية (Serie B)",
    cupId: "italy-cup", cupName: "كأس إيطاليا", clubs: 20, rounds: 38,
    relegationFrom: 17, upperLeagueId: "italy", swapSpots: 3,
    note: "أول مركزين صعود مباشر للسيري آ والثالث عبر ملحق الصعود، وآخر 4 يهبطون للدرجة الثالثة.",
  }),
  {
    leagueId: "germany", nameAr: "ألمانيا", flag: "🇩🇪", confederation: "europe",
    relegationFrom: 16, lowerLeagueId: "germany2", swapSpots: 3,
    competitions: europeComps("الدوري الألماني", "germany-cup", "كأس ألمانيا", 18, 34, BIG5),
  },
  lowerDivision({
    leagueId: "germany2", nameAr: "ألمانيا — الدرجة الثانية", flag: "🇩🇪",
    confederation: "europe", leagueName: "الدوري الألماني الدرجة الثانية (2. Bundesliga)",
    cupId: "germany-cup", cupName: "كأس ألمانيا", clubs: 18, rounds: 34,
    relegationFrom: 16, upperLeagueId: "germany", swapSpots: 3,
    note: "أول مركزين صعود مباشر للبوندسليجا والثالث عبر ملحق الصعود والهبوط، وآخر 3 يهبطون للدرجة الثالثة.",
  }),
  {
    leagueId: "france", nameAr: "فرنسا", flag: "🇫🇷", confederation: "europe",
    relegationFrom: 16, lowerLeagueId: "france2", swapSpots: 3,
    competitions: europeComps("الدوري الفرنسي", "france-cup", "كأس فرنسا", 18, 34,
      { ucl: 3, uelFrom: 4, uelTo: 5, uecl: 6 }),
  },
  lowerDivision({
    leagueId: "france2", nameAr: "فرنسا — الدرجة الثانية", flag: "🇫🇷",
    confederation: "europe", leagueName: "الدوري الفرنسي الدرجة الثانية (Ligue 2)",
    cupId: "france-cup", cupName: "كأس فرنسا", clubs: 18, rounds: 34,
    relegationFrom: 16, upperLeagueId: "france", swapSpots: 3,
    note: "أول مركزين صعود مباشر لليج 1 والثالث عبر ملحق الصعود، وآخر 3 يهبطون للدرجة الثالثة.",
  }),
  {
    leagueId: "netherlands", nameAr: "هولندا", flag: "🇳🇱", confederation: "europe",
    relegationFrom: 17,
    competitions: europeComps("الدوري الهولندي", "netherlands-cup", "كأس هولندا", 18, 34,
      { ucl: 2, uelFrom: 3, uelTo: 4, uecl: 5 }),
  },
  {
    leagueId: "portugal", nameAr: "البرتغال", flag: "🇵🇹", confederation: "europe",
    relegationFrom: 17,
    competitions: europeComps("الدوري البرتغالي", "portugal-cup", "كأس البرتغال", 18, 34,
      { ucl: 2, uelFrom: 3, uelTo: 3, uecl: 4 }),
  },
  {
    leagueId: "belgium", nameAr: "بلجيكا", flag: "🇧🇪", confederation: "europe",
    relegationFrom: 15,
    competitions: europeComps("الدوري البلجيكي", "belgium-cup", "كأس بلجيكا", 16, 30,
      { ucl: 2, uelFrom: 3, uelTo: 3, uecl: 4 }),
  },
  {
    leagueId: "turkey", nameAr: "تركيا", flag: "🇹🇷", confederation: "europe",
    relegationFrom: 16,
    competitions: europeComps("الدوري التركي", "turkey-cup", "كأس تركيا", 18, 34,
      { ucl: 2, uelFrom: 3, uelTo: 3, uecl: 4 }),
  },
  {
    leagueId: "czechia", nameAr: "التشيك", flag: "🇨🇿", confederation: "europe",
    relegationFrom: 15,
    competitions: europeComps("الدوري التشيكي", "czechia-cup", "كأس التشيك", 16, 30,
      { ucl: 2, uelFrom: 3, uelTo: 3, uecl: 4 }),
  },
  {
    leagueId: "norway", nameAr: "النرويج", flag: "🇳🇴", confederation: "europe",
    relegationFrom: 15,
    competitions: europeComps("الدوري النرويجي", "norway-cup", "كأس النرويج", 16, 30,
      { ucl: 2, uelFrom: 3, uelTo: 3, uecl: 4 }),
  },
  {
    leagueId: "greece", nameAr: "اليونان", flag: "🇬🇷", confederation: "europe",
    relegationFrom: 13,
    competitions: europeComps("الدوري اليوناني", "greece-cup", "كأس اليونان", 14, 26,
      { ucl: 2, uelFrom: 3, uelTo: 3, uecl: 4 }),
  },
  // ------------------------------------------------------------ Americas
  {
    leagueId: "usa", nameAr: "أمريكا — MLS", flag: "🇺🇸", confederation: "americas",
    relegationFrom: 31,
    competitions: [
      { id: "league", nameAr: "الدوري الأمريكي MLS", kind: "league",
        desc: "30 نادياً في مؤتمرين شرقي وغربي (15+15)، ذهاب وإياب داخل المؤتمر و6 مباريات بين المؤتمرين (34 مباراة)، وأول 8 من كل مؤتمر لملحق كأس MLS الإقصائي. لا هبوط في MLS." },
      { id: "usa-cup", nameAr: "كأس أمريكا المفتوحة", kind: "cup", desc: "خروج المغلوب من مباراة واحدة حتى النهائي." },
      { id: "concacaf-cl", nameAr: "كأس أبطال الكونكاكاف", kind: "continental", format: "knockout",
        desc: "لأول 8 مراكز في الترتيب العام. 16 فريقاً، أدوار إقصائية ذهاب وإياب حتى نهائي من مباراة واحدة، وبطلها يتأهل لكأس العالم للأندية.",
        qualifyFrom: 1, qualifyTo: 8 },
    ],
  },
  {
    leagueId: "brazil", nameAr: "البرازيل", flag: "🇧🇷", confederation: "americas",
    relegationFrom: 17,
    competitions: [
      { id: "league", nameAr: "الدوري البرازيلي", kind: "league",
        desc: "20 نادياً، ذهاب وإياب (38 جولة) بنظام النقاط الحالي. أول 6 مراكز لكوبا ليبرتادوريس، ومن 7 إلى 12 لكوبا سودأمريكانا، وآخر 4 يهبطون." },
      { id: "brazil-cup", nameAr: "كأس البرازيل", kind: "cup", desc: "خروج المغلوب من مباراة واحدة حتى النهائي." },
      { id: "libertadores", nameAr: "كوبا ليبرتادوريس", kind: "continental", format: "groups",
        desc: "لأول 6 مراكز في الدوري. 16 فريقاً في 4 مجموعات ذهاباً وإياباً، أول وثاني كل مجموعة لربع النهائي، والأدوار الإقصائية ذهاب وإياب ونهائي واحد، وبطلها لكأس العالم للأندية.",
        qualifyFrom: 1, qualifyTo: 6 },
      { id: "sudamericana", nameAr: "كوبا سودأمريكانا", kind: "continental", format: "knockout",
        desc: "لأصحاب المراكز 7 إلى 12. 16 فريقاً، أدوار إقصائية ذهاب وإياب حتى نهائي من مباراة واحدة.",
        qualifyFrom: 7, qualifyTo: 12 },
    ],
  },
  {
    leagueId: "argentina", nameAr: "الأرجنتين", flag: "🇦🇷", confederation: "americas",
    relegationFrom: 29,
    competitions: [
      { id: "league", nameAr: "الدوري الأرجنتيني", kind: "league",
        desc: "30 نادياً في مجموعتين (15+15) بنظام أبرتورا وكلاوسورا: ذهاب وإياب داخل المجموعة ومباراتا كلاسيكو بين المجموعتين، وأول 8 من كل مجموعة لملحق اللقب الإقصائي. أول 6 في الترتيب العام لليبرتادوريس." },
      { id: "argentina-cup", nameAr: "كأس الأرجنتين", kind: "cup", desc: "خروج المغلوب من مباراة واحدة حتى النهائي." },
      { id: "libertadores", nameAr: "كوبا ليبرتادوريس", kind: "continental", format: "groups",
        desc: "لأول 6 مراكز في الترتيب العام. 16 فريقاً في 4 مجموعات ذهاباً وإياباً، أول وثاني كل مجموعة لربع النهائي، والأدوار الإقصائية ذهاب وإياب ونهائي واحد، وبطلها لكأس العالم للأندية.",
        qualifyFrom: 1, qualifyTo: 6 },
      { id: "sudamericana", nameAr: "كوبا سودأمريكانا", kind: "continental", format: "knockout",
        desc: "لأصحاب المراكز 7 إلى 12 في الترتيب العام. 16 فريقاً، أدوار إقصائية ذهاب وإياب حتى نهائي من مباراة واحدة.",
        qualifyFrom: 7, qualifyTo: 12 },
    ],
  },
];

export function countryOf(leagueId: string): Country | null {
  return COUNTRIES.find((c) => c.leagueId === leagueId) ?? null;
}

/**
 * Every division of the country a league belongs to, top flight first
 * (e.g. Egypt -> [egypt, egypt2, egypt3, egypt4]). The domestic cup is
 * ONE competition for the whole chain, never one cup per division.
 */
export function divisionChain(leagueId: string): Country[] {
  let top = countryOf(leagueId);
  if (!top) return [];
  while (top.upperLeagueId) {
    const upper = countryOf(top.upperLeagueId);
    if (!upper) break;
    top = upper;
  }
  const chain: Country[] = [top];
  let cursor = top;
  while (cursor.lowerLeagueId) {
    const lower = countryOf(cursor.lowerLeagueId);
    if (!lower) break;
    chain.push(lower);
    cursor = lower;
  }
  return chain;
}

/** 0 = top flight, 1 = second division, ... within the country's chain. */
export function divisionIndex(leagueId: string): number {
  const idx = divisionChain(leagueId).findIndex((c) => c.leagueId === leagueId);
  return idx >= 0 ? idx : 0;
}

// One unified domestic cup per country: lower divisions start in the
// preliminary rounds and the top flight only enters at the round of 32,
// exactly like the real Egypt Cup / FA Cup. Rewrite the cup description
// of every division in a multi-division country to say so.
for (const country of COUNTRIES) {
  if (country.upperLeagueId) continue; // roots only; chain covers the rest
  const chain = divisionChain(country.leagueId);
  if (chain.length < 2) continue;
  const cupName = country.competitions.find((c) => c.kind === "cup")?.nameAr;
  const divisionsAr = chain.length === 2 ? "الدرجتين"
    : chain.length === 3 ? "الدرجات الثلاث" : "الدرجات الأربع";
  const desc = `كأس موحدة واحدة لكل ${divisionsAr}: أندية الدرجات الأقل تبدأ من الأدوار التمهيدية وتلعب مع بعضها لحد ما يتأهل منها العدد اللي يكمل دور الـ32، وأندية الدرجة الأولى تدخل من دور الـ32. خروج المغلوب من مباراة واحدة حتى النهائي.`;
  for (const division of chain) {
    for (const comp of division.competitions) {
      if (comp.kind === "cup" && comp.nameAr === cupName) comp.desc = desc;
    }
  }
}

/** Continental competitions a league position qualifies for next season. */
export function qualificationsFor(leagueId: string, position: number): CountryCompetition[] {
  const country = countryOf(leagueId);
  if (!country) return [];
  return country.competitions.filter(
    (c) => c.kind === "continental"
      && c.qualifyFrom !== undefined && c.qualifyTo !== undefined
      && position >= c.qualifyFrom && position <= c.qualifyTo,
  );
}

// ------------------------------------------------------------------- contract
export type ObjectiveType = "position" | "points" | "goals" | "wins";

export interface Objective {
  id: string;
  type: ObjectiveType;
  target: number;
  label: string;
  rewardCoins: number;
}

export interface Contract {
  clubId: string;
  leagueId: string;
  seasonsTotal: number;
  seasonsLeft: number; // including the current season
  salaryCoins: number; // per season
  bonusCoins: number; // if objectives are met
  penaltyCoins: number; // deducted if objectives fail
  objectives: Objective[];
  signedYear: number;
  /** Season year whose end-of-season evaluation already ran. */
  evaluatedYear: number | null;
  status: "active" | "sacked" | "resigned" | "expired";
  /** Season year the last ACCEPTED extension was signed (one per season). */
  lastExtensionYear?: number | null;
  /** When the board last refused an extension, for the retry cooldown. */
  lastRefusal?: { year: number; round: number } | null;
}

export interface ContractOffer {
  clubId: string;
  salaryCoins: number;
  bonusCoins: number;
  penaltyCoins: number;
  objectives: Objective[];
}

/** The offer a club puts on the table, scaled by its ambition and your fame. */
export function contractOffer(club: Club, popularity: number): ContractOffer {
  const ambition = club.tier;
  // Floor: a fourth-division club still pays a real (small) salary —
  // the raw formula went negative below tier 52.
  const salary = Math.max(8, Math.round((ambition - 52) * 4 * (0.8 + popularity / 250)));
  // Objectives are calibrated to the club's strength *relative to its
  // own league* (long-term balance test): a tier-73 club in England is
  // mid-table, not a top-six side, and the weakest club in Egypt cannot
  // be asked for 36 points. Expected output comes from the tier gap to
  // the league average; targets sit a little below expectation so a
  // good season meets most of them and a poor one meets few.
  const leagueClubs = LEAGUES.find((l) => l.id === club.leagueId)?.clubs ?? [];
  const clubCount = leagueClubs.length || 20;
  const avgTier = leagueClubs.length > 0
    ? leagueClubs.reduce((a, c) => a + c.tier, 0) / leagueClubs.length
    : ambition;
  const diff = ambition - avgTier;
  const expectedPos = 1 + leagueClubs.filter((c) => c.tier > ambition).length;
  const positionTarget = Math.max(2, Math.min(clubCount - 1, expectedPos));
  const rounds = (clubCount % 2 === 0 ? clubCount - 1 : clubCount) * 2;
  const scale = rounds / 38;
  const pointsTarget = Math.max(12, Math.round((50 + diff * 5) * scale));
  // Scoring itself scales with absolute quality: fourth-division
  // strikers finish far worse against equally weak keepers in the
  // engine, so a flat 52-goal target there was unreachable.
  const scoringScale = Math.max(0.55, Math.min(1.05, (avgTier - 38) / 32));
  const goalsTarget = Math.max(12,
    Math.round((52 + diff * 4) * 0.98 * scoringScale * scale));
  const winsTarget = Math.max(3, Math.round((13 + diff * 1.6) * scale));
  const reward = Math.round(salary * 0.35);
  return {
    clubId: club.id,
    salaryCoins: salary,
    bonusCoins: Math.round(salary * 0.8),
    penaltyCoins: Math.round(salary * 0.5),
    objectives: [
      { id: "pos", type: "position", target: positionTarget, label: `إنهاء الدوري في أول ${positionTarget} مراكز`, rewardCoins: reward },
      { id: "pts", type: "points", target: pointsTarget, label: `جمع ${pointsTarget} نقطة على الأقل`, rewardCoins: reward },
      { id: "goals", type: "goals", target: goalsTarget, label: `تسجيل ${goalsTarget} هدفاً على الأقل`, rewardCoins: Math.round(reward * 0.7) },
      { id: "wins", type: "wins", target: winsTarget, label: `تحقيق ${winsTarget} فوزاً على الأقل`, rewardCoins: Math.round(reward * 0.7) },
    ],
  };
}

// ------------------------------------------------------- contract realism
/** Longest a manager contract can run, like real football (4-5 years max). */
export const MAX_CONTRACT_SEASONS = 5;
/** Extensions are only discussed in the last two seasons of a deal. */
export const RENEWAL_WINDOW_SEASONS = 2;
/** Salary raise per accepted extension. */
export const RENEWAL_RAISE = 0.1;
/** Rounds to wait after a refusal before asking again. */
export const RENEWAL_REFUSAL_COOLDOWN_ROUNDS = 10;

/** Highest salary a club will ever pay you, by its size and your fame. */
export function salaryCap(club: Club, popularity: number): number {
  return Math.round(contractOffer(club, popularity).salaryCoins * 1.8);
}

/**
 * Why the board won't even discuss an extension right now, or null when
 * asking is allowed. Keeps contracts realistic: no century-long deals.
 */
export function renewalBlockReason(
  contract: Contract, seasonYear: number, currentRound: number,
): string | null {
  if (contract.seasonsLeft > RENEWAL_WINDOW_SEASONS) {
    return `عقدك لسه طويل (باقي ${contract.seasonsLeft} مواسم). الإدارة بتتكلم في التجديد لما يبقى في العقد موسمين أو أقل، زي الواقع.`;
  }
  if (contract.lastExtensionYear === seasonYear) {
    return "لسه مجدد عقدك الموسم ده. الإدارة مش هتفتح ملف التجديد تاني قبل الموسم الجاي.";
  }
  const refusal = contract.lastRefusal;
  if (refusal && refusal.year === seasonYear
    && currentRound - refusal.round < RENEWAL_REFUSAL_COOLDOWN_ROUNDS) {
    return `الإدارة رفضت التجديد من قريب وطلبت تشوف نتائج الأول. ارجع اطلب بعد الجولة ${refusal.round + RENEWAL_REFUSAL_COOLDOWN_ROUNDS}.`;
  }
  return null;
}

/**
 * Repair an unrealistic saved contract (e.g. extended past 100 seasons with
 * a compounded salary) back to real-football terms. Returns a note when
 * something was corrected, null when the save was already realistic.
 */
export function normalizeContractTerms(career: CareerState): string | null {
  const contract = career.contract;
  if (!contract) return null;
  const club = clubById(contract.clubId);
  const notes: string[] = [];
  if (contract.seasonsLeft > MAX_CONTRACT_SEASONS) {
    const elapsed = Math.max(0, contract.seasonsTotal - contract.seasonsLeft);
    notes.push(`مدة العقد اتظبطت من ${contract.seasonsLeft} مواسم إلى ${MAX_CONTRACT_SEASONS} مواسم (أقصى مدة واقعية لعقد مدرب)`);
    contract.seasonsLeft = MAX_CONTRACT_SEASONS;
    contract.seasonsTotal = elapsed + MAX_CONTRACT_SEASONS;
  }
  if (club) {
    const cap = salaryCap(club, career.popularity);
    if (contract.salaryCoins > cap) {
      notes.push(`الراتب اتظبط من ${contract.salaryCoins} إلى ${cap} كوين للموسم (سقف رواتب ${club.nameAr} لمدرب بشعبيتك)`);
      contract.salaryCoins = cap;
      contract.bonusCoins = Math.min(contract.bonusCoins, Math.round(cap * 0.8));
      contract.penaltyCoins = Math.min(contract.penaltyCoins, Math.round(cap * 0.5));
    }
  }
  if (career.renewal && club && career.renewal.clubId === club.id) {
    const cap = salaryCap(club, career.popularity);
    if (career.renewal.salaryCoins > cap) career.renewal.salaryCoins = cap;
  }
  return notes.length > 0 ? notes.join("، و") + "." : null;
}

export interface SeasonOutcome {
  position: number;
  points: number;
  goalsFor: number;
  wins: number;
}

export function objectiveMet(obj: Objective, outcome: SeasonOutcome): boolean {
  switch (obj.type) {
    case "position": return outcome.position <= obj.target;
    case "points": return outcome.points >= obj.target;
    case "goals": return outcome.goalsFor >= obj.target;
    case "wins": return outcome.wins >= obj.target;
  }
}

// ----------------------------------------------------------------- cup runs
export interface CupResult {
  stage: number;
  /** Phase label for current-system continental runs. */
  label?: string;
  opponentId: string;
  venue: "home" | "away";
  homeGoals: number; // from the manager club's perspective
  awayGoals: number; // opponent goals
  shootout: string | null; // e.g. "4-2"
  won: boolean;
  round: number; // league round the tie was scheduled before
}

/** One knockout tie in a cup bracket (other clubs' ties included). */
export interface BracketTie {
  homeId: string;
  awayId: string;
  homeGoals: number;
  awayGoals: number;
  shootout: string | null; // "4-2" from the home side
  winnerId: string | null;
  played: boolean;
}

/** One fixture inside a league-phase / group / two-legged continental run. */
export interface ContFixture {
  /** Matchday number inside the competition (1-based, sequential). */
  md: number;
  /** Phase label shown in the calendar, e.g. "مرحلة الدوري · الجولة 3". */
  label: string;
  homeId: string;
  awayId: string;
  homeGoals: number;
  awayGoals: number;
  played: boolean;
  /** Group letter for group-stage fixtures. */
  group?: string;
  /** Knockout tie index + leg (1/2) for two-legged ties. */
  tie?: number;
  leg?: 1 | 2;
  /** Shootout score from the home side, when a decider needed one. */
  shootout?: string | null;
}

export interface CupRun {
  compId: string;
  nameAr: string;
  leagueId: string;
  kind: "cup" | "continental";
  stage: number; // 0 دور الـ16 .. 3 النهائي
  opponentId: string;
  venue: "home" | "away";
  /** League round before which this tie is played (midweek, unified calendar). */
  scheduledRound: number;
  status: "alive" | "won" | "out";
  seasonYear: number;
  results: CupResult[];
  /** Full bracket by stage, so the whole path is visible. A tie with
   *  awayId "" is a bye: the home club advanced without playing. */
  bracket?: BracketTie[][];
  /**
   * Unified domestic cup: labels of every stage from the first
   * preliminary round to the final (e.g. تمهيدي أول، تمهيدي ثانٍ،
   * دور الـ32، دور الـ16، ربع النهائي، نصف النهائي، النهائي).
   * Absent on legacy/continental runs, which use CUP_STAGES.
   */
  stageLabels?: string[];
  /** Clubs entering the cup at each stage (lower divisions first, the
   *  top flight at the round of 32). Index aligns with stageLabels. */
  entrantsByStage?: string[][];
  /** Pool size at each stage (carried winners + new entrants). */
  stagePoolSizes?: number[];
  /**
   * Competition system. Absent/"knockout" = the legacy single-leg bracket
   * (domestic cups). Continental competitions use leaguePhase (UCL/UEL/
   * UECL), groups (CAF CL/CC, Libertadores), knockout two-legged
   * (AFC, Sudamericana, CONCACAF), cwc (Club World Cup) and playoffs
   * (MLS Cup / Argentina / DR Congo championship round).
   */
  format?: ContinentalFormat | "cwc" | "playoffs";
  /** Manager club this run belongs to (survives club changes safely). */
  clubId?: string;
  /** Current phase label, e.g. "مرحلة الدوري · الجولة 5". */
  phase?: string;
  /** Whole field (club ids). */
  teams?: string[];
  /** Groups (club ids per group) for group formats. */
  groups?: string[][];
  /** Every fixture of the competition, manager's and everyone else's. */
  fixtures?: ContFixture[];
  championId?: string | null;
}

export const CUP_STAGES = ["دور الـ16", "ربع النهائي", "نصف النهائي", "النهائي"];

/** Label of a cup run's stage, unified-cup aware. */
export function cupStageLabel(run: CupRun, stage = run.stage): string {
  return run.stageLabels?.[stage] ?? CUP_STAGES[stage] ?? "الكأس";
}

/** Number of stages in a cup run (preliminaries included). */
export function cupStageCount(run: CupRun): number {
  return run.stageLabels?.length ?? CUP_STAGES.length;
}

/** League rounds before which each knockout stage is scheduled (midweek),
 *  so cup/continental ties live inside the same season calendar as the
 *  league, like the real fixture list. */
export const CUP_SCHEDULE: Record<"cup" | "continental", number[]> = {
  cup: [7, 15, 24, 34],
  continental: [5, 13, 21, 31],
};

/** League rounds in a league, respecting its real system. */
export function leagueRounds(leagueId: string): number {
  const special = leagueFormatInfo(leagueId).rounds;
  if (special) return special;
  if (leagueId === "south-korea") return 33; // triple round-robin
  const n = LEAGUES.find((l) => l.id === leagueId)?.clubs.length ?? 20;
  return (n % 2 === 0 ? n - 1 : n) * 2;
}

export function cupStageRound(
  kind: "cup" | "continental", stage: number, totalRounds = 38,
  stageCount = CUP_STAGES.length,
): number {
  // Unified domestic cup with preliminary rounds: prelims early in the
  // season, the round of 32 mid-season, final near the end. Anchors are
  // for a 38-round league and scale to shorter/longer ones.
  if (kind === "cup" && stageCount > CUP_STAGES.length) {
    const anchors: Record<number, number[]> = {
      5: [4, 12, 20, 28, 35], // دور الـ32 .. النهائي
      6: [3, 10, 17, 24, 30, 35],
      7: [3, 7, 12, 18, 24, 30, 35],
      8: [2, 5, 9, 14, 19, 25, 30, 35],
    };
    const list = anchors[stageCount]
      ?? Array.from({ length: stageCount }, (_, i) =>
        3 + Math.round((i * 32) / Math.max(1, stageCount - 1)));
    const base = list[Math.min(stage, list.length - 1)] ?? 35;
    return Math.max(2, Math.min(totalRounds, Math.round(base * totalRounds / 38)));
  }
  const base = CUP_SCHEDULE[kind][Math.min(stage, CUP_STAGES.length - 1)] ?? 34;
  // Scale the calendar to shorter leagues (30 rounds in North Africa, 46 in
  // the Championship) so the final always lands inside the season.
  return Math.max(2, Math.min(totalRounds, Math.round(base * totalRounds / 38)));
}

/** Simulate a knockout tie between two other clubs (bracket filler). */
export function simulateBracketTie(home: Club, away: Club): BracketTie {
  const goals = (expected: number) => {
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
  };
  const diff = (home.tier - away.tier) * 0.09;
  const homeGoals = goals(Math.max(0.25, 1.45 + diff));
  const awayGoals = goals(Math.max(0.2, 1.1 - diff));
  let shootout: string | null = null;
  let winnerId: string;
  if (homeGoals === awayGoals) {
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
    shootout = `${h}-${a}`;
    winnerId = h > a ? home.id : away.id;
  } else {
    winnerId = homeGoals > awayGoals ? home.id : away.id;
  }
  return {
    homeId: home.id, awayId: away.id, homeGoals, awayGoals,
    shootout, winnerId, played: true,
  };
}

/** Midweek date of a knockout tie: three days before its league round. */
export function cupDate(seasonYear: number, scheduledRound: number): Date {
  return new Date(roundDate(seasonYear, scheduledRound).getTime() - 3 * 86400000);
}

/**
 * Club World Cup window: a fixed summer tournament, played back-to-back
 * after the league season ends (like the real 14 June – 13 July slot),
 * never spread through the season calendar like the other cups.
 * Matchday 1-3 = groups, 4 = round of 16, 5 = QF, 6 = SF, 7 = final.
 */
export const CWC_STAGE_LABELS = [
  "دور المجموعات · الجولة 1", "دور المجموعات · الجولة 2",
  "دور المجموعات · الجولة 3", "دور الـ16", "ربع النهائي",
  "نصف النهائي", "النهائي",
];

export function cwcMatchDate(seasonYear: number, matchday: number): Date {
  const days: [number, number][] = [
    [5, 15], [5, 19], [5, 23], [5, 28], [6, 4], [6, 8], [6, 13],
  ];
  const [month, day] = days[Math.min(Math.max(matchday, 1), 7) - 1] as [number, number];
  return new Date(seasonYear + 1, month, day);
}

export function cwcWindowLabel(seasonYear: number): string {
  return `14 يونيو – 13 يوليو ${seasonYear + 1}`;
}

// ------------------------------------------------------------- notifications
export type NotificationKind =
  | "offer" | "injury" | "board" | "player" | "contract" | "cup" | "system";

export interface GameNotification {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  seasonYear: number;
  round: number | null;
  read: boolean;
}

export const NOTIFICATION_ICON: Record<NotificationKind, string> = {
  offer: "💼", injury: "🚑", board: "🏛️", player: "👕",
  contract: "✍️", cup: "🏆", system: "🔔",
};

/** Hard caps so the inbox/press never grow without bound. */
export const NOTIFICATION_CAP = 60;
export const PRESS_CAP = 50;

let notifSeq = 0;
export function addNotification(
  career: CareerState, kind: NotificationKind, title: string, body: string,
  round: number | null = null,
): void {
  notifSeq += 1;
  career.notifications = [
    {
      id: `${Date.now()}-${notifSeq}-${Math.floor(Math.random() * 1e6)}`,
      kind, title, body, seasonYear: career.seasonYear, round, read: false,
    },
    ...career.notifications,
  ].slice(0, NOTIFICATION_CAP);
}

// --------------------------------------------------------------------- press
export interface PressArticle {
  id: string;
  headline: string;
  body: string;
  source: string;
  seasonYear: number;
  round: number | null;
  kind: "match" | "board" | "transfer" | "cup" | "title" | "manager" | "fans";
  /** Seen in the press screen; read articles can be cleared in bulk. */
  read?: boolean;
}

export const PRESS_SOURCES = [
  "صحيفة الملعب", "الكورة اليوم", "أخبار الدوري", "راديو الجماهير", "مجلة التكتيك",
];

export function addPress(
  career: CareerState, headline: string, body: string,
  kind: PressArticle["kind"], round: number | null = null,
): void {
  notifSeq += 1;
  const source = PRESS_SOURCES[Math.floor(Math.random() * PRESS_SOURCES.length)] as string;
  career.press = [
    {
      id: `${Date.now()}-p${notifSeq}-${Math.floor(Math.random() * 1e6)}`,
      headline, body, source, seasonYear: career.seasonYear, round, kind, read: false,
    },
    ...career.press,
  ].slice(0, PRESS_CAP);
}

export interface PressConference {
  question: string;
  round: number;
  seasonYear: number;
  options: { text: string; popularity: number; morale: boolean; quote: string }[];
}

// ------------------------------------------------------------ coin shop sinks
export type StaffId = "assistant" | "analyst" | "scout" | "motivator";

export const STAFF_INFO: {
  id: StaffId; name: string; icon: string; desc: (level: number) => string;
}[] = [
  {
    id: "assistant", name: "مساعد مدرب خبير", icon: "🧠",
    desc: (l) => `فرص فريقك في المباريات +${(l * 0.7).toFixed(1)}% (مستوى ${l}/5)`,
  },
  {
    id: "analyst", name: "محلل فيديو وأداء", icon: "🎥",
    desc: (l) => `خبرة أكثر من كل مباراة (+${l * 2}) وقراءة أفضل للخصوم (مستوى ${l}/5)`,
  },
  {
    id: "scout", name: "رئيس كشافين", icon: "🔭",
    desc: (l) => `خصم ${l * 3}% على صفقات الشراء من التفاوض (مستوى ${l}/5)`,
  },
  {
    id: "motivator", name: "معد نفسي ومحفّز", icon: "🔥",
    desc: (l) => `شعبيتك بتنزل أقل بعد الخسارة وبتزيد أكثر بعد الفوز (مستوى ${l}/5)`,
  },
];

export const STAFF_MAX = 5;
export function staffCost(level: number): number {
  return 220 + level * 260; // 220, 480, 740, 1000, 1260
}

export interface Consumable {
  id: string; name: string; icon: string; cost: number; desc: string;
}

export const CONSUMABLES: Consumable[] = [
  {
    id: "camp", name: "معسكر إعدادي مغلق", icon: "⛺", cost: 260,
    desc: "تطوير فوري لكل لاعبي ناديك، والشباب بيستفيدوا أكثر. مرة واحدة كل موسم.",
  },
  {
    id: "morale", name: "جلسة تحفيز للفريق", icon: "📣", cost: 120,
    desc: "روح معنوية عالية: فرص فريقك +3% في أقرب 3 مباريات وشعبية +1.",
  },
  {
    id: "treatment", name: "علاج متقدم في الخارج", icon: "🩺", cost: 160,
    desc: "يقلل غياب كل مصاب وموقوف في فريقك جولة واحدة فوراً، ويلغي هبوط مستوى العائدين من الإصابة.",
  },
  {
    id: "course", name: "دورة تدريبية معتمدة", icon: "📚", cost: 300,
    desc: "+90 خبرة فوراً تقربك من الرخصة اللي بعدها. مرة واحدة كل موسم.",
  },
];

export interface Cosmetic {
  id: string; name: string; icon: string; cost: number; desc: string;
}

export const COSMETICS: Cosmetic[] = [
  { id: "suit", name: "بدلة المدرب الأنيقة", icon: "🤵", cost: 350, desc: "إطلالة على الخط تليق بمدرب كبير." },
  { id: "office", name: "مكتب فخم في النادي", icon: "🛋️", cost: 700, desc: "مكتب يبهر اللاعبين والصحافة عند توقيع العقود." },
  { id: "car", name: "سيارة المدرب الرياضية", icon: "🏎️", cost: 1400, desc: "توصل التمرين قبل الكل وبستايل." },
  { id: "statue", name: "تمثالك قدام الملعب", icon: "🗿", cost: 3000, desc: "الأساطير بس اللي ليهم تمثال. هدف بعيد يستاهل التجميع." },
];

/** Extra coin-store boosts: small capped effects with cooldowns. */
export type StoreBoostId =
  | "recovery" | "physio" | "fans" | "youth" | "scoutdeal" | "shield";

export interface StoreBoost {
  id: StoreBoostId; name: string; icon: string; cost: number; desc: string;
}

export const STORE_BOOSTS: StoreBoost[] = [
  {
    id: "recovery", name: "جلسة استشفاء شاملة", icon: "🧊", cost: 90,
    desc: "لياقة كل لاعبي ناديك +18 فوراً (لحد 100). مرة واحدة كل 4 جولات.",
  },
  {
    id: "physio", name: "علاج مكثف للاعب", icon: "🏥", cost: 110,
    desc: "اختر لاعباً مصاباً أو موقوفاً: غيابه يقل جولتين ويلغي هبوط مستواه عند العودة. مرة واحدة كل جولة.",
  },
  {
    id: "fans", name: "حملة جماهيرية", icon: "📣", cost: 180,
    desc: "لقاء مفتوح مع الجماهير: شعبيتك +4 فوراً. مرة واحدة كل موسم.",
  },
  {
    id: "youth", name: "تركيز على الناشئين", icon: "🌱", cost: 150,
    desc: "دفعة نمو للاعبي ناديك 21 سنة أو أقل. مرة واحدة كل موسم.",
  },
  {
    id: "scoutdeal", name: "تقرير كشاف خاص", icon: "🔭", cost: 220,
    desc: "خصم إضافي 5% على أول صفقة شراء تتمها (فوق خصم رئيس الكشافين)، ويُستهلك عند إتمام الصفقة. واحد محفوظ بس.",
  },
  {
    id: "shield", name: "درع الثقة", icon: "🛡️", cost: 600,
    desc: "يحميك من إقالة واحدة، سواء في منتصف الموسم أو نهايته، وبعدها يخلص. واحد محفوظ بس.",
  },
];

// ------------------------------------------------------------------- renewal
/** Board renewal offer waiting after a contract expired with good performance. */
export interface RenewalOffer {
  clubId: string;
  leagueId: string;
  salaryCoins: number;
  bonusCoins: number;
  penaltyCoins: number;
  objectives: Objective[];
  performanceNote: string;
  offeredYear: number;
}


// ---------------------------------------------------------- manager offers
/**
 * Poaching offers for the MANAGER himself: when his reputation
 * (popularity) and results are good, bigger clubs come for him during
 * the transfer windows (summer/winter) — never outside them. Accepting
 * means paying his current contract's release clause out of his own
 * coins, and he can negotiate salary + bonus with the new club first.
 */
export interface ManagerOffer {
  id: string;
  clubId: string;
  leagueId: string;
  window: "summer" | "winter";
  /** e.g. "summer-2027" / "winter-2026" (the season the window belongs to). */
  windowKey: string;
  seasonYear: number;
  round: number;
  salaryCoins: number; // per season, current terms on the table
  bonusCoins: number; // objectives bonus on the table
  penaltyCoins: number;
  seasons: number; // duration the club proposes
  /** Release clause of the CURRENT contract, deducted from the manager. */
  releaseClauseCoins: number;
  /** Why they want him (form / position / popularity), shown to the user. */
  reason: string;
  status: "pending" | "accepted" | "rejected" | "expired" | "withdrawn";
  negotiationRounds: number;
  lastAskSalary: number | null;
  lastAskBonus: number | null;
  clubMessage: string | null;
}

export function managerWindowKey(seasonYear: number, window: "summer" | "winter"): string {
  return `${window}-${seasonYear}`;
}

/** What leaving early costs the manager: 60% of the remaining contract. */
export function releaseClauseCoins(contract: Contract): number {
  return Math.round(contract.salaryCoins * Math.max(1, contract.seasonsLeft) * 0.6);
}

/**
 * How attractive the manager is to other clubs right now: reputation
 * (popularity) plus recent results, league position, last season's
 * finish/objectives, trophies and manager awards.
 */
export function managerAttractiveness(
  career: CareerState, position: number | null, clubCount: number,
): { score: number; formWins: number; reasons: string[] } {
  const reasons: string[] = [];
  let score = career.popularity * 0.8;
  if (career.popularity >= 60) reasons.push(`شعبيتك ${Math.round(career.popularity)}%`);
  const form = (career.recentForm ?? []).slice(-5);
  const formWins = form.filter((r) => r === "W").length;
  score += form.reduce((a, r) => a + (r === "W" ? 3 : r === "D" ? 1 : -2), 0);
  if (formWins >= 3) reasons.push(`${formWins} انتصارات في آخر ${form.length} مباريات`);
  if (position !== null && position > 0) {
    if (position <= 2) { score += 10; reasons.push(`مركزك ${position} في الدوري`); }
    else if (position <= 4) { score += 7; reasons.push(`مركزك ${position} في الدوري`); }
    else if (position <= Math.ceil(clubCount / 2)) score += 3;
    else if (position > clubCount - 3) score -= 8;
  }
  const last = career.lastSeasonPerformance;
  if (last && career.contract && last.clubId === career.contract.clubId) {
    if (last.position <= 2) { score += 6; reasons.push(`أنهيت الموسم الماضي في المركز ${last.position}`); }
    else if (last.position <= 4) { score += 4; reasons.push(`أنهيت الموسم الماضي في المركز ${last.position}`); }
    if (last.met >= 3) score += 5;
    else if (last.met >= 2) score += 3;
  }
  score += Math.min(6, (career.trophies?.length ?? 0) * 2);
  if ((career.trophies?.length ?? 0) > 0) {
    reasons.push(`عندك ${career.trophies.length} ${career.trophies.length === 1 ? "بطولة" : "بطولات"} في سجلك`);
  }
  score += Math.min(4, (career.awards?.length ?? 0));
  return { score: Math.round(score), formWins, reasons };
}

/** Pending offers die the moment their window closes. */
export function expireManagerOffers(
  career: CareerState, currentWindowKey: string | null,
): boolean {
  let changed = false;
  career.managerOffers = (career.managerOffers ?? []).map((o) => {
    if (o.status === "pending" && o.windowKey !== currentWindowKey) {
      changed = true;
      return { ...o, status: "expired" as const };
    }
    return o;
  });
  return changed;
}

export function pendingManagerOffers(career: CareerState): ManagerOffer[] {
  return (career.managerOffers ?? []).filter((o) => o.status === "pending");
}

/** Minimum attractiveness before bigger clubs start calling. */
export const MANAGER_OFFER_THRESHOLD = 52;
/** At most this many poaching offers arrive in one window. */
export const MANAGER_OFFERS_PER_WINDOW = 2;

/**
 * Roll for a poaching offer during an open transfer window. Mutates the
 * career (offer + notification + press) and returns the offer, or null
 * when nobody calls: reputation/results not good enough, already an
 * offer on the table, window quota used up, or the dice said no.
 */
export function maybeManagerOffer(
  career: CareerState,
  args: {
    window: "summer" | "winter" | null;
    round: number;
    position: number | null;
    clubCount: number;
    currentClub: Club;
    /** Season the offer belongs to (summer offers rolled at season start). */
    offerSeasonYear?: number;
    /** Only roll the first time this window is seen (app load / season start). */
    onlyFirstSight?: boolean;
  },
): ManagerOffer | null {
  const contract = career.contract;
  if (!args.window || !contract || contract.clubId !== args.currentClub.id) return null;
  const seasonYear = args.offerSeasonYear ?? career.seasonYear;
  const key = managerWindowKey(seasonYear, args.window);
  expireManagerOffers(career, key);
  if (pendingManagerOffers(career).length > 0) return null;
  const state = career.managerOfferWindow;
  const sameWindow = state?.key === key;
  if (args.onlyFirstSight && sameWindow) return null;
  if (sameWindow && (state?.generated ?? 0) >= MANAGER_OFFERS_PER_WINDOW) return null;
  // Just signed this summer: nobody poaches a manager in his first weeks.
  if (contract.signedYear === career.seasonYear && args.window === "summer"
    && args.round < 6 && !args.offerSeasonYear) return null;
  const { score, reasons } = managerAttractiveness(career, args.position, args.clubCount);
  if (score < MANAGER_OFFER_THRESHOLD) return null;
  const chance = Math.max(0.3, Math.min(0.9, 0.3 + (score - MANAGER_OFFER_THRESHOLD) * 0.03));
  career.managerOfferWindow = {
    key,
    generated: sameWindow ? (state?.generated ?? 0) : 0,
    attempts: (sameWindow ? (state?.attempts ?? 0) : 0) + 1,
    lastRound: args.round,
  };
  if (Math.random() > chance) return null;

  const current = args.currentClub;
  const currentRep = economyOf(current).reputation;
  const alreadyOffered = new Set(
    (career.managerOffers ?? [])
      .filter((o) => o.windowKey === key)
      .map((o) => o.clubId),
  );
  const pool = ALL_CLUBS.filter((club) => {
    if (club.id === current.id || alreadyOffered.has(club.id)) return false;
    if (club.tier < current.tier - 1 || club.tier > current.tier + 13) return false;
    if (requiredLicense(club) > career.license) return false;
    if (requiredPopularity(club) > career.popularity + 5) return false;
    const rep = economyOf(club).reputation;
    // A step up in club size, or a sideways move to a much bigger league.
    if (club.tier <= current.tier && rep < currentRep + 10) return false;
    if (rep < currentRep - 15 && club.tier < current.tier + 3) return false;
    return true;
  });
  if (pool.length === 0) return null;
  const weighted = pool
    .map((club) => ({
      club,
      weight: 1 + Math.max(0, club.tier - current.tier) * 1.2
        + Math.max(0, economyOf(club).reputation - currentRep) * 0.05
        + Math.random() * 2,
    }))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 24);
  const totalWeight = weighted.reduce((a, x) => a + x.weight, 0);
  let roll = Math.random() * totalWeight;
  let picked = (weighted[0] as { club: Club }).club;
  for (const entry of weighted) {
    roll -= entry.weight;
    if (roll <= 0) { picked = entry.club; break; }
  }

  const base = contractOffer(picked, career.popularity);
  const cap = salaryCap(picked, career.popularity);
  const premium = 1 + Math.max(0, score - 60) / 200;
  const salary = Math.max(8, Math.min(cap, Math.max(
    Math.round(base.salaryCoins * premium),
    Math.round(contract.salaryCoins * 1.15),
  )));
  const bonus = Math.round(salary * 0.8);
  const clause = releaseClauseCoins(contract);
  const reason = reasons.length > 0
    ? reasons.join(" · ")
    : `سمعتك ونتائجك مع ${current.nameAr} لفتت الأنظار`;
  const offer: ManagerOffer = {
    id: `mgr-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
    clubId: picked.id,
    leagueId: picked.leagueId,
    window: args.window,
    windowKey: key,
    seasonYear,
    round: args.round,
    salaryCoins: salary,
    bonusCoins: bonus,
    penaltyCoins: Math.round(salary * 0.5),
    seasons: picked.tier >= 75 ? 3 : 2,
    releaseClauseCoins: clause,
    reason,
    status: "pending",
    negotiationRounds: 0,
    lastAskSalary: null,
    lastAskBonus: null,
    clubMessage: null,
  };
  career.managerOffers = [offer, ...(career.managerOffers ?? [])].slice(0, 12);
  career.managerOfferWindow = {
    key,
    generated: (career.managerOfferWindow?.generated ?? 0) + 1,
    attempts: career.managerOfferWindow?.attempts ?? 1,
    lastRound: args.round,
  };
  const windowAr = args.window === "summer" ? "الصيفية" : "الشتوية";
  addNotification(career, "offer", `💼 ${picked.nameAr} عايزك مدرباً له!`,
    `في فترة الانتقالات ${windowAr}، ${picked.nameAr} (${leagueOf(picked)?.nameAr ?? ""}) تقدم بعرض رسمي لضمك: راتب ${salary} كوين للموسم ومكافأة مهام ${bonus} كوين، وعقد مقترح ${offer.seasons} مواسم. السبب: ${reason}. لو قبلت هيتخصم منك ${clause} كوين قيمة فسخ عقدك مع ${current.nameAr}، وتقدر تتفاوض معاهم على المرتب والمكافأة قبل ما تقرر. العرض ساري لحد ما فترة الانتقالات تقفل.`,
    args.round > 0 ? args.round : null);
  addPress(career, `${picked.nameAr} يطارد المدرب ${career.managerName}`,
    `كشفت مصادرنا أن ${picked.nameAr} فتح خطاً رسمياً مع المدرب ${career.managerName} خلال فترة الانتقالات ${windowAr}، بعدما لفتت نتائجه وسمعته مع ${current.nameAr} أنظار الكبار (${reason}). الكرة الآن في ملعب المدرب: يقبل ويدفع الشرط الجزائي، يتفاوض على شروط أفضل، أو يرفض ويكمل مشروعه.`,
    "manager", args.round > 0 ? args.round : null);
  pushLog(career, `عرض انتقال للمدرب: ${picked.nameAr} عارض راتب ${salary} كوين للموسم (فسخ عقدك الحالي ${clause} كوين).`);
  return offer;
}

export interface ManagerNegotiationResult {
  verdict: "accepted" | "counter" | "withdrawn" | "invalid";
  message: string;
  salaryCoins: number;
  bonusCoins: number;
}

/**
 * Negotiate salary + bonus with the club that wants you. Reasonable
 * asks are accepted, ambitious ones get a counter-offer, and repeated
 * greed makes the club walk away (max 3 counter rounds).
 */
export function negotiateManagerOffer(
  career: CareerState, offerId: string, askSalary: number, askBonus: number,
): ManagerNegotiationResult {
  const offer = (career.managerOffers ?? []).find((o) => o.id === offerId);
  if (!offer || offer.status !== "pending") {
    return { verdict: "invalid", message: "العرض ده ما بقاش ساري.", salaryCoins: 0, bonusCoins: 0 };
  }
  const club = clubById(offer.clubId);
  if (!club) {
    return { verdict: "invalid", message: "العرض ده ما بقاش ساري.", salaryCoins: 0, bonusCoins: 0 };
  }
  const cap = salaryCap(club, career.popularity);
  const bonusCap = Math.round(cap * 0.9);
  const askS = Math.max(1, Math.round(askSalary));
  const askB = Math.max(0, Math.round(askBonus));
  offer.lastAskSalary = askS;
  offer.lastAskBonus = askB;

  if (askS <= offer.salaryCoins && askB <= offer.bonusCoins) {
    offer.clubMessage = `${club.nameAr} موافق على الشروط المعروضة زي ما هي. وقّع وامضي يا كابتن!`;
    return { verdict: "accepted", message: offer.clubMessage, salaryCoins: offer.salaryCoins, bonusCoins: offer.bonusCoins };
  }
  const totalAsk = askS + askB;
  const totalNow = offer.salaryCoins + offer.bonusCoins;
  if (askS <= cap && askB <= bonusCap && totalAsk <= totalNow * 1.35) {
    offer.salaryCoins = askS;
    offer.bonusCoins = askB;
    offer.penaltyCoins = Math.round(askS * 0.5);
    offer.clubMessage = `${club.nameAr} وافق على طلبك! راتب ${askS} كوين للموسم ومكافأة ${askB} كوين. دي الشروط النهائية على الترابيزة.`;
    pushLog(career, `تفاوض ناجح مع ${club.nameAr}: راتب ${askS} ومكافأة ${askB} كوين.`);
    return { verdict: "accepted", message: offer.clubMessage, salaryCoins: askS, bonusCoins: askB };
  }
  offer.negotiationRounds += 1;
  const greedy = askS > cap * 1.6 || askB > bonusCap * 1.6;
  if (offer.negotiationRounds > 3 || (greedy && offer.negotiationRounds >= 2)) {
    offer.status = "withdrawn";
    offer.clubMessage = `${club.nameAr} انسحب من التفاوض: طلباتك عدت سقف رواتبهم بكتير، فقرروا يدوروا على مدرب تاني.`;
    addNotification(career, "offer", `${club.nameAr} انسحب من عرضك`,
      `بعد ${offer.negotiationRounds} جولات تفاوض، ${club.nameAr} شاف إن طلباتك (راتب ${askS} ومكافأة ${askB}) فوق إمكانياته وانسحب. العرض اتقفل، وانت مكمل مع ناديك الحالي.`,
      offer.round > 0 ? offer.round : null);
    pushLog(career, `${club.nameAr} انسحب من التفاوض بعد طلبات عالية.`);
    return { verdict: "withdrawn", message: offer.clubMessage, salaryCoins: offer.salaryCoins, bonusCoins: offer.bonusCoins };
  }
  const counterSalary = Math.min(cap, Math.max(
    offer.salaryCoins + Math.max(1, Math.round(offer.salaryCoins * 0.04)),
    Math.round((offer.salaryCoins + Math.min(askS, Math.round(cap * 1.15))) / 2),
  ));
  const counterBonus = Math.min(bonusCap, Math.max(
    offer.bonusCoins + Math.max(1, Math.round(offer.bonusCoins * 0.04)),
    Math.round((offer.bonusCoins + Math.min(askB, Math.round(bonusCap * 1.15))) / 2),
  ));
  offer.salaryCoins = counterSalary;
  offer.bonusCoins = counterBonus;
  offer.penaltyCoins = Math.round(counterSalary * 0.5);
  offer.clubMessage = `${club.nameAr} رفع عرضه: راتب ${counterSalary} كوين للموسم ومكافأة ${counterBonus} كوين، وبيقول ده آخر كلام قريب من سقفهم (جولة تفاوض ${offer.negotiationRounds} من 3). تقبل، ولا تطلب تاني وتخاطر بانسحابهم؟`;
  return { verdict: "counter", message: offer.clubMessage, salaryCoins: counterSalary, bonusCoins: counterBonus };
}

// -------------------------------------------------------------------- career
export interface IncomingOffer {
  id: string;
  playerKey: string;
  playerName: string;
  buyerClubId: string;
  amountM: number; // millions of MY club currency
  status: "pending" | "accepted" | "rejected";
  seasonYear: number;
}

export interface CareerCompletionSummary {
  managerName: string;
  completedSeasons: number;
  completedAtYear: number;
  trophies: { title: string; count: number; seasons: string[] }[];
  trophyCount: number;
  clubs: string[];
  managerAwards: { title: string; seasonLabel: string; clubName: string }[];
  record: { played: number; won: number; drawn: number; lost: number; gf: number; ga: number };
  winPct: number;
  coins: number;
  license: number;
  popularity: number;
  bestSeason: {
    seasonLabel: string; clubName: string; position: number | null;
    points: number | null; trophies: string[]; reason: string;
  } | null;
}

export interface CareerCompletion {
  completedSeasons: number;
  completedAtYear: number;
  /** Global completion number, once claimed from Supabase. */
  globalRank: number | null;
  celebrated: boolean;
  summary: CareerCompletionSummary;
}

export interface CareerState {
  version: 1;
  managerName: string;
  managerAge: number;
  /** Age is set once, then locked; it grows by one every season. */
  ageLocked: boolean;
  coins: number;
  xp: number;
  license: number;
  popularity: number; // 0..100
  lastDaily: string | null; // YYYY-MM-DD local
  dailyStreak: number;
  ownedFormations: string[];
  ownedPresets: string[];
  contract: Contract | null;
  facilities: Record<string, Facilities>;
  budgets: Record<string, number>;
  /** Stadium ticket price, sponsor deal and season income per club.
   *  Optional so old saves load with fair-price/no-sponsor defaults. */
  clubEconomy?: Record<string, ClubEconomyState>;
  /** playerKey (`${origClubId}|${name}`) -> current owner clubId. */
  ownerOf: Record<string, string>;
  /** playerKey -> rating growth points earned through training. */
  growth: Record<string, number>;
  /**
   * playerKey -> paid upgrades bought with coins from the player's stats
   * card. Each upgrade is +1 rating; the price starts at 5 coins and
   * doubles with every upgrade of the same player (5, 10, 20, 40...).
   */
  playerUpgrades: Record<string, number>;
  /** Academy products (full player objects) and their club. */
  youth: { key: string; clubId: string; player: Player; createdYear?: number }[];
  /** Explicit player contracts (renewals/signings), stored compactly as
   *  [clubId, expiresYear, wageM, role, signedYear]; the rest are derived. */
  playerContracts: Record<string, [string, number, number, SquadRole, number]>;
  /** Season year the player-contract system started in this save. */
  contractsEpochYear: number;
  /** Every transfer that ever happened, newest first (capped). */
  transferLog: TransferRecord[];
  /** Pre-contract free moves agreed for next season. */
  pendingFreeTransfers: PendingFreeTransfer[];
  /** Manager awards only (best manager of month/season). Player awards
   *  live in the press and in lastAwards, not in the manager profile. */
  awards: AwardRecord[];
  /** Ballon d'Or ranking for the season just finished, waiting for its
   *  late-October announcement next season. */
  pendingAwards: SeasonAwardsSnapshot | null;
  /** Most recently announced Ballon d'Or ranking (shown in the press). */
  lastAwards: SeasonAwardsSnapshot | null;
  /** Season year the Ballon d'Or was last announced in. */
  lastBallonYear: number | null;
  /** Volatile boards, kept per club so mood survives leaving and returning. */
  boards: Record<string, BoardState>;
  /** Rating dip while a player recovers from injury. */
  formDip: Record<string, { amount: number; untilYear: number; untilRound: number }>;
  /**
   * Physical condition per player (playerKey -> 0..100). Drops with
   * minutes played, recovers with rest; a tired player performs below
   * 100% and gets injured more easily, so rotation matters. Only
   * players below full fitness are stored.
   */
  fitness: Record<string, number>;
  /**
   * How long the manager has stuck with the same formation/tactics/core
   * XI. Opponents study a fixed setup: the longer it stays unchanged,
   * the harder they play against it, until he changes something.
   */
  tacticalFamiliarity: {
    formationId: string;
    tacticsKey: string;
    starters: string[];
    streak: number;
  } | null;
  /** Last results (newest last), for form-based opponent motivation. */
  recentForm: ("W" | "D" | "L")[];
  /**
   * Training days left before the next match (3 after every match).
   * Each day the manager picks a training style — or skips the day —
   * trading fitness recovery against readiness for the match.
   */
  trainingDaysLeft: number;
  /** Readiness boost (%) banked from training, spent on the next match. */
  trainingBoost: number;
  /**
   * Real-world daily tasks: progress counters for today's tasks,
   * reset after local midnight. Claimed task ids stay claimed.
   */
  dailyTasks: {
    dateKey: string;
    progress: Record<string, number>;
    claimed: string[];
    /** Current consecutive played-match wins today (for the streak task). */
    winStreak?: number;
  } | null;
  /** Mirror of the season round, for recovery-dip expiry. */
  currentRound: number;
  lastMonthlyAwardKey: string | null;
  lastSeasonPerformance: {
    clubId: string; seasonYear: number; position: number; met: number; total: number;
  } | null;
  offersIn: IncomingOffer[];
  record: { played: number; won: number; drawn: number; lost: number; gf: number; ga: number };
  trophies: { title: string; clubName: string; seasonLabel: string }[];
  coachingHistory: { clubName: string; leagueId: string; seasonLabel: string; note: string }[];
  /** Continental competition ids qualified for in the current season. */
  qualified: string[];
  /** Club that earned `qualified`; continental runs belong to that club,
   *  never to whichever club the manager coaches next. */
  qualifiedClubId?: string | null;
  cupRuns: CupRun[];
  seasonYear: number; // year the current/next season starts (Aug)
  log: string[];
  notifications: GameNotification[];
  press: PressArticle[];
  pressConference: PressConference | null;
  /** Board renewal offer after an expired contract with good performance. */
  renewal: RenewalOffer | null;
  /** Poaching offers from other clubs for the manager himself. */
  managerOffers: ManagerOffer[];
  /** Per-window quota/attempts so offers never spam. */
  managerOfferWindow: {
    key: string; generated: number; attempts: number; lastRound: number;
  } | null;
  staff: Record<StaffId, number>;
  /** Matches left with the morale-session boost. */
  moraleMatches: number;
  ownedCosmetics: string[];
  /** Season year the training camp / coaching course were last bought. */
  campYear: number | null;
  courseYear: number | null;
  /** Coin-store boosts state (cooldowns + one-shot protections).
   *  Optional so old saves load; defaults to {} on restore. */
  storeBoosts?: {
    /** `${seasonYear}-${round}` of last recovery session (4-round cooldown). */
    recoveryKey?: string;
    /** `${seasonYear}-${round}` of last intensive physio (once per round). */
    physioKey?: string;
    fanYear?: number | null;
    youthYear?: number | null;
    /** 5% off the next completed purchase, consumed on signing. */
    scoutDeal?: boolean;
    /** Saves the manager from one sacking, then consumed. */
    sackShield?: boolean;
  };
  /** Last league round a board check-in message was sent for. */
  lastBoardRound: number;
  /** Season year the league title was already celebrated early (clinched). */
  clinchedYear: number | null;
  /** leagueId -> club ids currently in that division (promotion/relegation). */
  divisionMembers: Record<string, string[]>;
  /** League seasons whose end-of-season evaluation has run. */
  completedSeasons: number;
  /** 30-season completion celebration + historical global rank. */
  completion: CareerCompletion | null;
}

export function defaultCareer(): CareerState {
  return {
    version: 1,
    managerName: "زوز",
    managerAge: 30,
    ageLocked: false,
    coins: 250,
    xp: 0,
    license: 1,
    popularity: 50,
    lastDaily: null,
    dailyStreak: 0,
    ownedFormations: [],
    ownedPresets: [],
    contract: null,
    facilities: {},
    budgets: {},
    clubEconomy: {},
    ownerOf: {},
    growth: {},
    playerUpgrades: {},
    youth: [],
    offersIn: [],
    record: { played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0 },
    trophies: [],
    coachingHistory: [],
    qualified: [],
    qualifiedClubId: null,
    cupRuns: [],
    seasonYear: 2026,
    log: [],
    notifications: [],
    press: [],
    pressConference: null,
    renewal: null,
    managerOffers: [],
    managerOfferWindow: null,
    staff: { assistant: 0, analyst: 0, scout: 0, motivator: 0 },
    moraleMatches: 0,
    ownedCosmetics: [],
    campYear: null,
    courseYear: null,
    storeBoosts: {},
    lastBoardRound: 0,
    clinchedYear: null,
    divisionMembers: {},
    completedSeasons: 0,
    completion: null,
    playerContracts: {},
    contractsEpochYear: 2026,
    transferLog: [],
    pendingFreeTransfers: [],
    awards: [],
    pendingAwards: null,
    lastAwards: null,
    lastBallonYear: null,
    boards: {},
    formDip: {},
    fitness: {},
    tacticalFamiliarity: null,
    recentForm: [],
    trainingDaysLeft: 3,
    trainingBoost: 0,
    dailyTasks: null,
    currentRound: 1,
    lastMonthlyAwardKey: null,
    lastSeasonPerformance: null,
  };
}

/** Seasons needed to finish the game and earn a global completion number. */
export const CAREER_COMPLETION_SEASONS = 30;

/** A career that has completed 30 seasons is finished for good: it stays
 *  on the completion screen until the manager starts a brand-new career.
 *  The historical completion record alone does not lock a fresh career. */
export function isCareerCompleteLocked(career: CareerState): boolean {
  return (career.completedSeasons ?? 0) >= CAREER_COMPLETION_SEASONS;
}

/** Estimate completed seasons for saves from before the explicit counter:
 *  one evaluated-season history entry per finished league season. */
export function estimateCompletedSeasons(career: CareerState): number {
  const labels = new Set(
    (career.coachingHistory ?? [])
      .filter((h) => h.note.startsWith("المركز "))
      .map((h) => h.seasonLabel),
  );
  return Math.max(labels.size, Math.max(0, career.seasonYear - 2026 - 1));
}

export function buildCareerCompletionSummary(
  career: CareerState, completedSeasons: number,
): CareerCompletionSummary {
  const trophyGroups = new Map<string, string[]>();
  for (const t of career.trophies ?? []) {
    const list = trophyGroups.get(t.title) ?? [];
    list.push(t.seasonLabel);
    trophyGroups.set(t.title, list);
  }
  const evaluated = (career.coachingHistory ?? [])
    .filter((h) => h.note.startsWith("المركز "));
  let best: CareerCompletionSummary["bestSeason"] = null;
  let bestScore = -Infinity;
  for (const h of evaluated) {
    const posMatch = h.note.match(/المركز (\d+)/);
    const ptsMatch = h.note.match(/· (\d+) نقطة/);
    const position = posMatch ? Number(posMatch[1]) : null;
    const points = ptsMatch ? Number(ptsMatch[1]) : null;
    const seasonTrophies = (career.trophies ?? [])
      .filter((t) => t.seasonLabel === h.seasonLabel)
      .map((t) => t.title);
    const seasonAwards = (career.awards ?? [])
      .filter((a) => a.seasonLabel === h.seasonLabel && a.title.includes("مدرب"));
    const score = seasonTrophies.length * 100 + seasonAwards.length * 35
      + Math.max(0, 24 - (position ?? 24)) * 3 + (points ?? 0);
    if (score > bestScore) {
      bestScore = score;
      const reasons: string[] = [];
      if (seasonTrophies.length > 0) reasons.push(`حقق ${seasonTrophies.join(" و")}`);
      if (position !== null) reasons.push(`أنهى الدوري في المركز ${position}`);
      if (points !== null) reasons.push(`جمع ${points} نقطة`);
      if (seasonAwards.length > 0) reasons.push("وفاز بجائزة مدرب في الموسم نفسه");
      best = {
        seasonLabel: h.seasonLabel, clubName: h.clubName, position, points,
        trophies: seasonTrophies,
        reason: reasons.join("، ") || h.note,
      };
    }
  }
  const r = career.record;
  return {
    managerName: career.managerName,
    completedSeasons,
    completedAtYear: career.seasonYear,
    trophies: [...trophyGroups.entries()]
      .map(([title, seasons]) => ({ title, count: seasons.length, seasons }))
      .sort((a, b) => b.count - a.count),
    trophyCount: (career.trophies ?? []).length,
    clubs: [...new Set((career.coachingHistory ?? []).map((h) => h.clubName))],
    managerAwards: (career.awards ?? [])
      .filter((a) => a.title.includes("مدرب"))
      .slice(0, 10)
      .map((a) => ({ title: a.title, seasonLabel: a.seasonLabel, clubName: a.clubName })),
    record: { ...r },
    winPct: r.played > 0 ? Math.round((r.won / r.played) * 100) : 0,
    coins: career.coins,
    license: career.license,
    popularity: Math.round(career.popularity),
    bestSeason: best,
  };
}

/** Create/refresh the completion record once 30 seasons are evaluated.
 *  Returns true only when a new celebration should be shown. */
export function ensureCareerCompletion(career: CareerState): boolean {
  if (!isCareerCompleteLocked(career)) return false;
  // Keep an existing record as-is once it covers the completed seasons.
  // Older saves that played past 30 before the hard stop refresh their
  // summary once, while keeping the historical global rank.
  if (career.completion
    && career.completion.completedSeasons >= career.completedSeasons) return false;
  const previousRank = career.completion?.globalRank ?? null;
  career.completion = {
    completedSeasons: career.completedSeasons,
    completedAtYear: career.seasonYear,
    globalRank: previousRank,
    celebrated: false,
    summary: buildCareerCompletionSummary(career, career.completedSeasons),
  };
  return true;
}

// ------------------------------------------------------- player upgrades
/** First paid upgrade of a player costs this many coins... */
export const PLAYER_UPGRADE_BASE_COST = 5;
/** ...and the price doubles with every further upgrade of that player. */
export function playerUpgradeCost(upgradesSoFar: number): number {
  return PLAYER_UPGRADE_BASE_COST * 2 ** Math.max(0, upgradesSoFar);
}
/** Absolute ceiling on a player's overall rating, upgrades included. */
export const PLAYER_MAX_RATING = 99;
/**
 * A player's personal maximum rating, set by his original strength:
 * a ~70-rated player tops out at 85, mid-tier players land in between,
 * and only the very best stars (87 base) can ever reach 99 — so a whole
 * squad can never be upgraded to 99.
 */
export function playerMaxRating(baseRating: number): number {
  if (baseRating >= 87) return 99;
  if (baseRating === 86) return 97;
  if (baseRating >= 80) return baseRating + 10; // 80->90 ... 85->95
  return 85 + Math.floor((baseRating - 70) / 2); // 70->85, 75->87, 60->80
}

// ------------------------------------------------- training days & daily tasks
/** Training days between one match and the next. */
export const TRAINING_DAYS_PER_MATCH = 3;
/** Cap on the readiness boost training can bank for one match (%). */
export const TRAINING_BOOST_CAP = 9;

export type TrainingStyleId = "recovery" | "normal" | "intense" | "brutal";

export interface TrainingStyle {
  id: TrainingStyleId;
  name: string;
  icon: string;
  desc: string;
  /** Flat fitness change for the whole squad (can be negative). */
  fitnessFlat: number;
  /** Extra recovery proportional to how tired a player is. */
  recoveryRate: number;
  /** Readiness boost banked for the next match (%). */
  boost: number;
  /** Player growth points per day (scaled by the training facility). */
  growth: number;
  /** Chance a tired player picks up a knock in this session. */
  injuryRisk: number;
}

// Fitness equilibrium (balance test): with the base between-match
// recovery, three normal days hold an ever-present midfielder around
// 90%, recovery days restore him fully, and three brutal days in a row
// bury him — so the style choice is a real trade-off, not a formality.
export const TRAINING_STYLES: TrainingStyle[] = [
  {
    id: "recovery", name: "استشفاء", icon: "🧘",
    desc: "راحة وعلاج: اللياقة بترجع بقوة واللاعيبة بتفوق، بس الجاهزية للماتش بتزيد حاجة بسيطة.",
    fitnessFlat: 6, recoveryRate: 0.13, boost: 0.4, growth: 0.002, injuryRisk: 0,
  },
  {
    id: "normal", name: "عادي", icon: "🏃",
    desc: "تمرين متوسط متوازن: راحة معقولة وجاهزية كويسة من غير ما تجهد اللاعيبة.",
    fitnessFlat: 2.5, recoveryRate: 0.07, boost: 1.2, growth: 0.006, injuryRisk: 0,
  },
  {
    id: "intense", name: "مكثف", icon: "🔥",
    desc: "شغل تقيل لما اللياقة عالية: جاهزية وتطور أكبر، بس بياكل من لياقة اللاعيبة شوية.",
    fitnessFlat: -1.5, recoveryRate: 0.04, boost: 2.4, growth: 0.012, injuryRisk: 0.03,
  },
  {
    id: "brutal", name: "قاسي", icon: "💀",
    desc: "قبل الماتشات المهمة: اللاعيبة بتنزل متحمسة وبتلعب بشدة التمرين، بس اللياقة بتنزل وخطر الإصابة بيزيد على المجهدين.",
    fitnessFlat: -4, recoveryRate: 0.02, boost: 3.6, growth: 0.02, injuryRisk: 0.09,
  },
];

export function trainingStyle(id: TrainingStyleId): TrainingStyle {
  return TRAINING_STYLES.find((s) => s.id === id) ?? (TRAINING_STYLES[1] as TrainingStyle);
}

/** Local calendar-day key (same shape the daily login reward uses). */
export function localDateKey(date: Date = new Date()): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

export type DailyEvent =
  | "play" | "win" | "winStreak" | "goal" | "clean" | "train" | "hardTrain";

export interface DailyTask {
  id: string;
  event: DailyEvent;
  title: string;
  icon: string;
  target: number;
  reward: number;
}

/**
 * Daily tasks are deliberately big: finishing one takes a real session
 * (10 wins, 50 goals, 15-30 training days...), so rewards scale with the
 * effort — roughly what the same matches would pay in win coins — without
 * outpacing match income per game played. At most one task per event type
 * is picked per day (see dailyTasksFor), so tiers never double-pay.
 */
const DAILY_TASK_POOL: DailyTask[] = [
  { id: "play10", event: "play", title: "العب 10 مباريات بنفسك", icon: "⚽", target: 10, reward: 20 },
  { id: "win5", event: "win", title: "اكسب 5 مباريات", icon: "🏆", target: 5, reward: 15 },
  { id: "win10", event: "win", title: "اكسب 10 مباريات", icon: "👑", target: 10, reward: 30 },
  { id: "streak5", event: "winStreak", title: "اكسب 5 مباريات متتالية", icon: "🔥", target: 5, reward: 25 },
  { id: "goals25", event: "goal", title: "سجل 25 هدف", icon: "🎯", target: 25, reward: 20 },
  { id: "goals50", event: "goal", title: "سجل 50 هدف", icon: "💥", target: 50, reward: 40 },
  { id: "clean5", event: "clean", title: "اخرج بشباك نظيفة في 5 مباريات", icon: "🧤", target: 5, reward: 20 },
  { id: "train15", event: "train", title: "اعمل 15 يوم تدريب مع فريقك", icon: "🏋️", target: 15, reward: 15 },
  { id: "train30", event: "train", title: "اعمل 30 يوم تدريب مع فريقك", icon: "📅", target: 30, reward: 30 },
  { id: "hard10", event: "hardTrain", title: "درّب بأسلوب مكثف أو قاسي 10 أيام", icon: "💀", target: 10, reward: 20 },
];

/** Extra coins for finishing every (big) task of the day. */
export const DAILY_ALL_DONE_BONUS = 25;
export const DAILY_ALL_DONE_ID = "all-done";

/**
 * Today's four tasks: a deterministic pick that rotates every day, with at
 * most one task per event type so two tiers of the same counter (25 and 50
 * goals, 5 and 10 wins) never pay out together for the same effort.
 */
export function dailyTasksFor(dateKey: string): DailyTask[] {
  const pool = [...DAILY_TASK_POOL];
  const picked: DailyTask[] = [];
  let seed = dateKey;
  while (picked.length < 4 && pool.length > 0) {
    const idx = Math.floor(hash01(`daily|${seed}`) * pool.length) % pool.length;
    const [task] = pool.splice(idx, 1);
    if (task && !picked.some((p) => p.event === task.event)) picked.push(task);
    seed = `${seed}|${task?.id ?? ""}`;
  }
  return picked;
}

/** Today's task state, fresh (empty) when the stored day has passed. */
export function dailyTaskState(career: CareerState): {
  dateKey: string;
  tasks: DailyTask[];
  progress: Record<string, number>;
  claimed: string[];
} {
  const dateKey = localDateKey();
  const stored = career.dailyTasks?.dateKey === dateKey ? career.dailyTasks : null;
  return {
    dateKey,
    tasks: dailyTasksFor(dateKey),
    progress: stored?.progress ?? {},
    claimed: stored?.claimed ?? [],
  };
}

/** Count an event toward today's tasks (mutates the draft career). */
export function recordDailyProgress(
  career: CareerState, event: DailyEvent, amount: number,
): void {
  if (amount <= 0) return;
  const dateKey = localDateKey();
  if (!career.dailyTasks || career.dailyTasks.dateKey !== dateKey) {
    career.dailyTasks = { dateKey, progress: {}, claimed: [] };
  }
  career.dailyTasks.progress[event] =
    (career.dailyTasks.progress[event] ?? 0) + amount;
}

/**
 * Track today's consecutive-wins streak for the streak task. Progress keeps
 * the best streak reached today, so a later loss never un-finishes a task
 * the manager already earned but has not claimed yet.
 */
export function recordDailyWinStreak(career: CareerState, won: boolean): void {
  const dateKey = localDateKey();
  if (!career.dailyTasks || career.dailyTasks.dateKey !== dateKey) {
    career.dailyTasks = { dateKey, progress: {}, claimed: [] };
  }
  career.dailyTasks.winStreak = won
    ? (career.dailyTasks.winStreak ?? 0) + 1
    : 0;
  career.dailyTasks.progress.winStreak = Math.max(
    career.dailyTasks.progress.winStreak ?? 0,
    career.dailyTasks.winStreak,
  );
}

/**
 * Move to the next season: the whole world moves with you. Contracts that
 * ran out are renewed by AI clubs or the player walks for free (your own
 * players walk too if you did not renew them), veterans retire, free
 * agents find clubs, AI clubs trade, academies top squads back up, budgets
 * refresh and the board sets a new promise. Every move is written to
 * ownerOf + the transfer log, so it stays saved whatever club you coach.
 */
export function advanceSeasonYear(
  career: CareerState, managerClubId?: string | null,
): void {
  const oldYear = career.seasonYear;
  const newYear = oldYear + 1;
  const myClubId = managerClubId ?? career.contract?.clubId
    ?? career.renewal?.clubId ?? null;
  career.seasonYear = newYear;
  career.managerAge += 1;
  career.lastBoardRound = 0;
  career.pressConference = null;
  career.currentRound = 1;
  // A summer break restores everyone's legs, and opponents have to
  // re-study your setup from scratch in the new season.
  career.fitness = {};
  career.tacticalFamiliarity = null;
  career.recentForm = [];
  career.trainingDaysLeft = TRAINING_DAYS_PER_MATCH;
  career.trainingBoost = 0;
  processWorldTransition(career, oldYear, newYear, myClubId);
  // Sponsor years tick down and the income ledger resets only after the
  // budget refresh above has read last season's club revenue.
  for (const state of Object.values(career.clubEconomy ?? {})) {
    if (state.sponsor) {
      state.sponsor.seasonsLeft -= 1;
      if (state.sponsor.seasonsLeft <= 0) state.sponsor = null;
    }
    state.seasonYear = newYear;
    state.sponsorMatches = 0;
    state.sponsorPaidThisSeasonM = 0;
    state.seasonIncome = defaultClubEconomy(newYear).seasonIncome;
  }
}

function processWorldTransition(
  career: CareerState, oldYear: number, newYear: number,
  myClubId: string | null,
): void {
  // Snapshot before age-retirements are applied, so step 1 can record
  // and report them instead of players silently vanishing by age.
  const eff = effectiveClubs(career, { ageRetire: false });
  const squadCount = new Map<string, number>();
  for (const club of eff.byId.values()) squadCount.set(club.id, club.players.length);
  const effPlayerOf = new Map<string, Player>();
  for (const club of eff.byId.values()) {
    for (const player of club.players) {
      const key = eff.keyOf.get(`${club.id}|${player.name}`);
      if (key) effPlayerOf.set(key, player);
    }
  }
  const myDepartures: string[] = [];
  const myRetirements: string[] = [];
  const bigNews: string[] = [];
  // One entry list for the whole transition (ownerId kept in sync below)
  // instead of rebuilding 24k entries at every step.
  const entries = allPlayerEntries(career, { ageRetire: false });
  const entryByKey = new Map(entries.map((e) => [e.key, e]));

  // 1) Retirements: age catches everyone, goalkeepers last longest.
  for (const entry of entries) {
    if (entry.ownerId === FREE_OWNER || entry.ownerId === RETIRED_OWNER) continue;
    const player = effPlayerOf.get(entry.key);
    if (!player) continue;
    const age = estimatedBaseAge(entry.key, entry.base)
      + Math.max(0, newYear - entry.createdYear);
    const threshold = retirementAge(entry.key, entry.base.pos);
    const washedUp = age >= 36 && player.rating < 60
      && hash01(`ret2|${entry.key}|${newYear}`) < 0.4;
    if (age < threshold && !washedUp) continue;
    const club = eff.byId.get(entry.ownerId);
    career.ownerOf[entry.key] = RETIRED_OWNER;
    const retiredFrom = entry.ownerId;
    entry.ownerId = RETIRED_OWNER;
    if (career.playerContracts) delete career.playerContracts[entry.key];
    squadCount.set(retiredFrom, (squadCount.get(retiredFrom) ?? 1) - 1);
    recordTransfer(career, {
      playerKey: entry.key, playerName: entry.base.name,
      fromClubId: retiredFrom, toClubId: null, feeM: null,
      seasonYear: newYear, round: null, kind: "retired",
    });
    if (retiredFrom === myClubId) myRetirements.push(`${entry.base.name} (${age} سنة)`);
    else if (player.rating >= 76) {
      bigNews.push(`اعتزل ${entry.base.name} نجم ${club?.nameAr ?? ""} عن ${age} سنة`);
    }
  }

  // 2) Pre-contract free moves agreed last season take effect.
  for (const pending of [...(career.pendingFreeTransfers ?? [])]) {
    if (pending.effectiveYear > newYear) continue;
    if (career.ownerOf[pending.playerKey] === RETIRED_OWNER) {
      career.pendingFreeTransfers = career.pendingFreeTransfers
        .filter((x) => x.playerKey !== pending.playerKey);
      continue;
    }
    const from = career.ownerOf[pending.playerKey] ?? pending.fromClubId;
    movePlayer(career, {
      key: pending.playerKey, playerName: pending.playerName,
      fromClubId: from === FREE_OWNER ? null : from,
      toClubId: pending.toClubId, feeM: 0, kind: "precontract",
      terms: {
        wageM: pending.wageM, duration: pending.duration, role: pending.role,
      },
    });
    if (from !== FREE_OWNER) {
      squadCount.set(from, (squadCount.get(from) ?? 1) - 1);
    }
    squadCount.set(pending.toClubId, (squadCount.get(pending.toClubId) ?? 0) + 1);
    const pendingEntry = entryByKey.get(pending.playerKey);
    if (pendingEntry) pendingEntry.ownerId = pending.toClubId;
    if (pending.toClubId === myClubId) {
      addNotification(career, "offer", `وصل ${pending.playerName} مجاناً ✍️`,
        `الاتفاق المسبق اتنفذ: ${pending.playerName} انضم لفريقك في صفقة حرة بعد انتهاء عقده، بعقد ${pending.duration} مواسم.`, null);
      pushLog(career, `✍️ ${pending.playerName} انضم مجاناً باتفاق مسبق.`);
    }
  }

  // 3) Contracts that ran out: AI clubs renew most of theirs; anyone not
  //    renewed walks away for free. Your players are your responsibility.
  for (const entry of entries) {
    const ownerId = entry.ownerId;
    if (ownerId === FREE_OWNER || ownerId === RETIRED_OWNER) continue;
    const club = eff.byId.get(ownerId);
    const player = effPlayerOf.get(entry.key);
    if (!club || !player) continue;
    const contract = contractOf(career, entry.key, entry.base, club);
    if (contract.expiresYear > oldYear) continue;
    const age = player.age ?? 27;
    let renewChance = 0.965 + (player.rating - club.tier) * 0.008;
    if (age >= 34) renewChance -= 0.28;
    else if (age >= 32) renewChance -= 0.12;
    if (player.rating < club.tier - 6) renewChance -= 0.12;
    if (age <= 23) renewChance += 0.04;
    renewChance = Math.max(0.62, Math.min(0.99, renewChance));
    // Past the retirement window nobody gets a new deal, so a veteran
    // who dodged retirement cannot be renewed into his fifties.
    if (age > (player.pos === "GK" ? 43 : 41)) renewChance = 0;
    // Academy staff quietly renew your promising youngsters so a youth
    // project is not wiped out by one forgotten expiry.
    if (ownerId === myClubId && age <= 21 && player.rating >= club.tier - 12) {
      setPlayerContract(career, entry.key, club, {
        // Re-anchor to today's market wage: a prospect signed for
        // pennies and renewed at +10% forever never reaches a real
        // wage, so whole wage bills collapsed to a sixth of their
        // starting size within 25 seasons (25-season test).
        wageM: round2(Math.max(contract.wageM * 1.1, baseWageM(player, club))),
        duration: 3, role: contract.role,
      }, "renewal", contract.expiresYear);
      continue;
    }
    if (ownerId !== myClubId && Math.random() < renewChance) {
      const duration = age >= 34 ? 1 : age >= 31 ? 2 : 3 + Math.floor(Math.random() * 3);
      setPlayerContract(career, entry.key, club, {
        wageM: round2(Math.max(contract.wageM * 1.08, baseWageM(player, club))),
        duration, role: contract.role,
      }, "renewal", contract.expiresYear);
      continue;
    }
    movePlayer(career, {
      key: entry.key, playerName: entry.base.name,
      fromClubId: ownerId, toClubId: null, feeM: 0, kind: "expiry",
    });
    entry.ownerId = FREE_OWNER;
    squadCount.set(ownerId, (squadCount.get(ownerId) ?? 1) - 1);
    if (ownerId === myClubId) myDepartures.push(entry.base.name);
    else if (player.rating >= 78) {
      bigNews.push(`${entry.base.name} رحل عن ${club.nameAr} مجاناً بعد انتهاء عقده`);
    }
  }

  // 4) Free agents find new clubs (AI only; you sign yours yourself).
  //    Candidate clubs are pre-sorted once by squad thinness and scanned
  //    with an early exit, instead of filtering+sorting all 846 clubs for
  //    every free agent (that scan was the renewal lag).
  const freePool = entries
    .filter((e) => e.ownerId === FREE_OWNER)
    .map((e) => {
      const origClub = clubById(e.origClubId);
      return origClub
        ? { key: e.key, origClub, entry: e,
            player: effectivePlayer(career, e, origClub) }
        : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => b.player.rating - a.player.rating)
    .slice(0, 2400);
  const candidateClubs = [...eff.byId.values()]
    .filter((c) => c.id !== myClubId)
    .sort((a, b) => (squadCount.get(a.id) ?? 99) - (squadCount.get(b.id) ?? 99));
  const signedFreeKeys = new Set<string>();
  let aiSignings = 0;
  for (const free of freePool) {
    if (aiSignings >= 1400 || freePool.length - aiSignings <= 15) break;
    // Nobody signs a 46-year-old free agent: without an age cap the
    // long test fielded players aged 49-54 who had drifted unsigned
    // past their retirement age and then found a club.
    const freeAge = free.player.age ?? 27;
    if (freeAge > (free.player.pos === "GK" ? 42 : 40)) continue;
    if (Math.random() < 0.05) continue; // some stay free for you to grab
    // Match by level first, thinness second: scanning only the thinnest
    // squads meant good free agents were offered to tiny clubs, refused
    // the step down, and stayed free forever while squads shrank.
    const candidates: Club[] = [];
    for (const c of candidateClubs) {
      if ((squadCount.get(c.id) ?? 99) >= 30) continue;
      if (!buyerTargetsPlayer(c, free.player, free.origClub)) continue;
      if (!playerAcceptsMove(free.player, free.origClub, c).accept) continue;
      candidates.push(c);
      if (candidates.length >= 40) break;
    }
    candidates.sort((a, b) =>
      (Math.abs(a.tier - free.player.rating) + (squadCount.get(a.id) ?? 24) * 0.15)
      - (Math.abs(b.tier - free.player.rating) + (squadCount.get(b.id) ?? 24) * 0.15));
    const shortlist = candidates.slice(0, 6);
    const buyer = shortlist[Math.floor(Math.random() * shortlist.length)];
    if (!buyer) continue;
    const demand = playerDemand(free.player, buyer);
    movePlayer(career, {
      key: free.key, playerName: free.player.name,
      fromClubId: null, toClubId: buyer.id, feeM: 0, kind: "free",
      terms: {
        wageM: demand.wageM, role: demand.role,
        duration: Math.max(demand.minDuration, 2),
      },
    });
    free.entry.ownerId = buyer.id;
    signedFreeKeys.add(free.key);
    squadCount.set(buyer.id, (squadCount.get(buyer.id) ?? 0) + 1);
    aiSignings += 1;
    if (aiSignings % 60 === 0) {
      candidateClubs.sort(
        (a, b) => (squadCount.get(a.id) ?? 99) - (squadCount.get(b.id) ?? 99),
      );
    }
    if (free.player.rating >= 78) {
      bigNews.push(`${buyer.nameAr} خطف ${free.player.name} في صفقة حرة`);
    }
  }

  // 4b) Free agents nobody wants drift out of the game (retire / lower
  //     leagues abroad), so the pool stays believable.
  for (const free of freePool) {
    if (signedFreeKeys.has(free.key)) continue;
    const age = free.player.age ?? 27;
    const leaveChance = age >= 34 ? 0.8
      : age >= 31 ? 0.5
      : free.player.rating < 58 ? 0.45
      : 0.12;
    if (Math.random() < leaveChance) {
      career.ownerOf[free.key] = RETIRED_OWNER;
      free.entry.ownerId = RETIRED_OWNER;
      if (career.playerContracts) delete career.playerContracts[free.key];
    }
  }

  // 5) A summer of AI-to-AI trading, so the world keeps moving. Reuses
  //    the transition's club snapshot instead of rebuilding the world
  //    eight more times.
  for (let i = 0; i < 24; i += 1) {
    const rec = maybeAiTransfer(career, myClubId, null, eff);
    if (rec?.fromClubId && rec.toClubId) {
      squadCount.set(rec.fromClubId, (squadCount.get(rec.fromClubId) ?? 1) - 1);
      squadCount.set(rec.toClubId, (squadCount.get(rec.toClubId) ?? 0) + 1);
      const moved = entryByKey.get(rec.playerKey);
      if (moved) moved.ownerId = rec.toClubId;
    }
  }

  // 6) Academies top thin squads back up with a new generation.
  // Long-run balance (30-season test): outflow is roughly 1,300-1,600
  // players a summer (retirements + unwanted free agents), so the old
  // 1,300 cap with 22/23 targets let squads sink to ~20.5 and league
  // quality/wages decay. Inflow is now capped at 2,100, squads are
  // topped to 24 (25 in the manager's league), and the thinnest /
  // keeper-short squads worldwide are served first instead of the
  // manager's whole league eating the cap. Stored youth stay bounded
  // because retired/free-drifted youth records are pruned below.
  career.youth = career.youth.filter(
    (y) => career.ownerOf[y.key] !== RETIRED_OWNER,
  );
  const myLeagueId = myClubId ? eff.byId.get(myClubId)?.leagueId : null;
  const gkCount = new Map<string, number>();
  const namesAtClub = new Map<string, Set<string>>();
  for (const entry of entries) {
    if (entry.ownerId === FREE_OWNER || entry.ownerId === RETIRED_OWNER) continue;
    const names = namesAtClub.get(entry.ownerId) ?? new Set<string>();
    names.add(entry.base.name);
    namesAtClub.set(entry.ownerId, names);
    if (entry.base.pos === "GK") {
      gkCount.set(entry.ownerId, (gkCount.get(entry.ownerId) ?? 0) + 1);
    }
  }
  const academyClubs = [...eff.byId.values()].sort((a, b) => {
    const aMine = a.id === myClubId ? 0 : 1;
    const bMine = b.id === myClubId ? 0 : 1;
    const aGkShort = (gkCount.get(a.id) ?? 0) < 2 ? 0 : 1;
    const bGkShort = (gkCount.get(b.id) ?? 0) < 2 ? 0 : 1;
    return aMine - bMine || aGkShort - bGkShort
      || (squadCount.get(a.id) ?? 99) - (squadCount.get(b.id) ?? 99);
  });
  let youthAdded = 0;
  for (const club of academyClubs) {
    if (youthAdded >= 2100) break;
    let count = squadCount.get(club.id) ?? club.players.length;
    let added = 0;
    const inMyLeague = myLeagueId !== null && club.leagueId === myLeagueId;
    const target = inMyLeague ? 25 : 24;
    while (added < 10 && youthAdded < 2100
      && (count < target || (gkCount.get(club.id) ?? 0) < 2)) {
      const fac = facilitiesOf(career, club);
      const needGk = (gkCount.get(club.id) ?? 0) < 2;
      const prospect = academyProspect(
        club, fac.academy, newYear, needGk ? "GK" : undefined,
        namesAtClub.get(club.id),
      );
      career.youth.push(prospect);
      namesAtClub.get(club.id)?.add(prospect.player.name);
      setPlayerContract(career, prospect.key, club, {
        wageM: baseWageM(prospect.player, club), duration: 3, role: "prospect",
      }, "signing");
      if (prospect.player.pos === "GK") {
        gkCount.set(club.id, (gkCount.get(club.id) ?? 0) + 1);
      }
      count += 1;
      added += 1;
      youthAdded += 1;
    }
    squadCount.set(club.id, count);
  }

  // 7) Budgets refresh; your board injects by performance, wages go out.
  for (const clubId of Object.keys(career.budgets)) {
    if (clubId === myClubId) continue;
    const club = clubById(clubId);
    if (!club) continue;
    career.budgets[clubId] = Math.min(
      initialBudget(club) * 3,
      Math.max(career.budgets[clubId] as number, initialBudget(club) * 0.5),
    );
  }
  if (myClubId) {
    const myClub = eff.byId.get(myClubId) ?? clubById(myClubId);
    if (myClub && career.budgets[myClubId] !== undefined) {
      const perf = career.lastSeasonPerformance;
      const sameClub = perf && perf.clubId === myClubId && perf.seasonYear === oldYear;
      const metRatio = sameClub ? perf.met / Math.max(1, perf.total) : 0.4;
      const positionBonus = sameClub
        ? (perf.position <= 4 ? 0.5 : perf.position <= 8 ? 0.2 : 0) : 0.1;
      const wages = wageBillM(myClub);
      // The board covers the wage bill plus a transfer kitty scaled by
      // last season's performance; stingy presidents give less.
      const boardNow = ensureBoard(career, myClub);
      const personalityFactor = boardNow.personality === "stingy" ? 0.7
        : boardNow.personality === "ambitious" ? 1.25 : 1;
      // The kitty tapers when the club is already sitting on several
      // seasons of unspent money, so a long career's budget stays a
      // real constraint instead of ballooning past 8x its starting
      // size by season 25 (25-season test).
      // Smooth hoard taper + operating levy on idle cash: unspent
      // budgets used to grow ~4x in 15 seasons (30-season test) even
      // with the old step taper, because the kitty was always positive.
      // Now the kitty fades to zero near 2x the starting budget and
      // cash above 1.2x is partly absorbed by club running costs, so a
      // no-spend budget settles around 1.5-1.8x instead of ballooning,
      // while a manager who actually spends keeps getting topped up.
      const startBudget = initialBudget(myClub);
      const currentBudget = budgetOf(career, myClub);
      const hoardFactor = Math.max(0, Math.min(1,
        1 - currentBudget / (startBudget * 2)));
      const kitty = startBudget * 0.22
        * (0.7 + metRatio * 0.6 + positionBonus) * personalityFactor
        * hoardFactor;
      const operatingLevy = Math.max(0, currentBudget - startBudget * 1.2) * 0.2;
      // Match/ticket/sponsor/prize revenue now funds most of the wage
      // bill itself, so the board no longer pays wages in full on top
      // of that income (that double-count ballooned unspent budgets).
      const revenue = Object.values(
        clubEconomyOf(career, myClub).seasonIncome,
      ).reduce((a, b) => a + b, 0);
      const revenueOffset = Math.min(wages, revenue * 0.75);
      const injection = Math.round((wages - revenueOffset + kitty) * 10) / 10;
      career.budgets[myClubId] = round2(Math.max(0,
        currentBudget + injection - wages - operatingLevy,
      ));
      const board = ensureBoard(career, myClub);
      board.mood = Math.max(-60, Math.min(70,
        board.mood * 0.5 + (sameClub ? (metRatio - 0.5) * 40 : 5)));
      board.lastBudgetNote = `الإدارة ضخت ${fmtMoney(injection, myClub)} للموسم الجديد واتخصمت رواتب اللاعبين ${fmtMoney(wages, myClub)}، بعد ما دخل النادي من المباريات والتذاكر والإعلانات غطى ${fmtMoney(revenueOffset, myClub)} من الرواتب.`;
      addNotification(career, "board", `ميزانية الموسم الجديد في ${myClub.nameAr}`,
        `${board.lastBudgetNote} ميزانيتك دلوقتي ${fmtMoney(career.budgets[myClubId] as number, myClub)}.`, null);
      const promise = makeBoardPromise(career, myClub);
      addNotification(career, "board", "وعد من رئيس النادي 🤝", promise.text, null);
    }
  }

  // 8) Tell the manager what happened to his squad.
  if (myDepartures.length > 0) {
    addNotification(career, "player",
      `رحل ${myDepartures.length} من لاعبيك مجاناً`,
      `عقودهم انتهت ومتجددتش فمشيوا في صفقات حرة: ${myDepartures.join("، ")}. تقدر ترجع توقع معاهم من سوق اللاعبين الأحرار، والمرة الجاية جدد بدري من خانة عقود اللاعبين.`, null);
    pushLog(career, `رحل مجاناً لانتهاء عقودهم: ${myDepartures.join("، ")}.`);
    addPress(career, "خروج جماعي مجاني يثير غضب الجماهير",
      `رحل ${myDepartures.join(" و")} عن فريق ${career.managerName} في صفقات حرة بعد انتهاء عقودهم دون تجديد، في درس قاسٍ عن إدارة العقود.`,
      "transfer", null);
  }
  if (myRetirements.length > 0) {
    addNotification(career, "player", "اعتزالات في فريقك 👋",
      `علقوا الحذاء واعتزلوا: ${myRetirements.join("، ")}. الأكاديمية والسوق هيعوضوا الفراغ.`, null);
    pushLog(career, `اعتزل من فريقك: ${myRetirements.join("، ")}.`);
  }
  for (const news of bigNews.slice(0, 3)) {
    addPress(career, news,
      `${news}، في سوق صيفي مشتعل تتحرك فيه الأندية لإعادة بناء قوائمها قبل الموسم الجديد.`,
      "transfer", null);
  }
  career.formDip = Object.fromEntries(
    Object.entries(career.formDip ?? {}).filter(
      ([, dip]) => dip.untilYear >= newYear,
    ),
  );
  pruneCareerData(career);
}

/** Deterministic retirement age for a player (goalkeepers last longest). */
export function retirementAge(key: string, pos: Player["pos"]): number {
  return pos === "GK"
    ? 41 + hash01(`ret|${key}`) * 3
    : 37 + hash01(`ret|${key}`) * 3;
}

/**
 * Drop save data that no longer changes anything, so a long career's
 * JSON stays small enough to save fast (and to save at all): retired
 * players past their deterministic retirement age stay retired by age
 * alone (see allPlayerEntries), expired/free/retired contract overrides
 * and growth/dip records for departed players are dead weight, and
 * retired academy youth objects are removed with their owner records.
 * The manager's live squad, contracts and history are untouched.
 */
export function pruneCareerData(career: CareerState): void {
  // Repair saves from before youth keys were unique: two prospects who
  // shared a key were duplicated across squads; keep the first record.
  const seenYouth = new Set<string>();
  career.youth = career.youth.filter((y) => {
    if (seenYouth.has(y.key)) return false;
    seenYouth.add(y.key);
    return true;
  });
  // Academy products who ended up free agents and never found a club by
  // their mid-twenties drift out of the game (like other unwanted free
  // agents). Without this the stored youth list grew ~800 a season
  // forever and the save passed 4.8MB by season 25 (25-season test).
  career.youth = career.youth.filter((y) => {
    if (career.ownerOf[y.key] !== FREE_OWNER) return true;
    const age = estimatedBaseAge(y.key, y.player)
      + Math.max(0, career.seasonYear - (y.createdYear ?? career.seasonYear));
    if (age <= 25) return true;
    delete career.ownerOf[y.key];
    if (career.playerContracts) delete career.playerContracts[y.key];
    delete career.growth[y.key];
    if (career.playerUpgrades) delete career.playerUpgrades[y.key];
    return false;
  });
  const youthKeys = new Set(career.youth.map((y) => y.key));
  career.youth = career.youth.filter(
    (y) => career.ownerOf[y.key] !== RETIRED_OWNER,
  );
  const liveYouthKeys = new Set(career.youth.map((y) => y.key));
  for (const key of Object.keys(career.ownerOf)) {
    if (career.ownerOf[key] !== RETIRED_OWNER) continue;
    if (youthKeys.has(key) && !liveYouthKeys.has(key)) {
      delete career.ownerOf[key];
      if (career.playerContracts) delete career.playerContracts[key];
      delete career.growth[key];
      if (career.playerUpgrades) delete career.playerUpgrades[key];
      continue;
    }
    // Base-squad player: once past his deterministic retirement age he
    // stays out by age alone, so the owner record is redundant.
    const sep = key.indexOf("|");
    if (sep < 0) continue;
    const club = clubById(key.slice(0, sep));
    const base = club?.players.find((p) => p.name === key.slice(sep + 1));
    if (!base) continue;
    const age = estimatedBaseAge(key, base)
      + Math.max(0, career.seasonYear - 2026);
    if (age >= retirementAge(key, base.pos)) {
      delete career.ownerOf[key];
      if (career.playerContracts) delete career.playerContracts[key];
      delete career.growth[key];
      if (career.playerUpgrades) delete career.playerUpgrades[key];
    }
  }
  if (career.playerContracts) {
    for (const [key, stored] of Object.entries(career.playerContracts)) {
      const owner = career.ownerOf[key];
      if (owner === FREE_OWNER || owner === RETIRED_OWNER
        || stored[1] < career.seasonYear) {
        delete career.playerContracts[key];
      }
    }
  }
  for (const key of Object.keys(career.growth)) {
    const owner = career.ownerOf[key];
    if (owner === RETIRED_OWNER) delete career.growth[key];
  }
  if (career.playerUpgrades) {
    for (const key of Object.keys(career.playerUpgrades)) {
      if (career.ownerOf[key] === RETIRED_OWNER) {
        delete career.playerUpgrades[key];
      }
    }
  }
  career.formDip = Object.fromEntries(
    Object.entries(career.formDip ?? {}).filter(
      ([key, dip]) => dip.untilYear >= career.seasonYear
        && career.ownerOf[key] !== RETIRED_OWNER,
    ),
  );
  // Goalkeeper cover: a couple of bundled squads start with one keeper
  // (and long careers can thin out), so guarantee a generated second
  // keeper on load/transition instead of deleting or inventing real
  // players. Bloated 44-49-man squads are left untouched; academy
  // targets simply add nobody until they thin naturally.
  {
    const gkAt = new Map<string, number>();
    const namesAt = new Map<string, Set<string>>();
    for (const entry of allPlayerEntries(career)) {
      if (entry.ownerId === FREE_OWNER || entry.ownerId === RETIRED_OWNER) continue;
      const names = namesAt.get(entry.ownerId) ?? new Set<string>();
      names.add(entry.base.name);
      namesAt.set(entry.ownerId, names);
      if (entry.base.pos === "GK") {
        gkAt.set(entry.ownerId, (gkAt.get(entry.ownerId) ?? 0) + 1);
      }
    }
    for (const club of ALL_CLUBS) {
      if ((gkAt.get(club.id) ?? 0) >= 2) continue;
      const prospect = academyProspect(
        club, facilitiesOf(career, club).academy, career.seasonYear, "GK",
        namesAt.get(club.id),
      );
      career.youth.push(prospect);
      setPlayerContract(career, prospect.key, club, {
        wageM: baseWageM(prospect.player, club), duration: 3, role: "prospect",
      }, "signing");
    }
  }
  // Fitness: fully-rested and retired players need no record.
  career.fitness = Object.fromEntries(
    Object.entries(career.fitness ?? {}).filter(
      ([key, value]) => value < 99.5
        && career.ownerOf[key] !== RETIRED_OWNER
        && career.ownerOf[key] !== FREE_OWNER,
    ),
  );
}

/**
 * Compact save serialization: academy youth are stored as tuples
 * instead of full player objects (they were ~40% of a long career's
 * save). Loading accepts both the tuple form and the old object form,
 * so existing saves keep working untouched.
 */
type YouthTuple = [
  string, string, number, string, Player["pos"], number | null, string,
  number, string, string | null, number | null, number, number, number,
  number, number, number, number, number, number, number, number, number,
  number, number,
];

export function serializeCareer(career: CareerState): string {
  const youth: YouthTuple[] = career.youth.map((y) => {
    const p = y.player;
    return [
      y.key, y.clubId, y.createdYear ?? career.seasonYear, p.name, p.pos,
      p.num, p.nat, p.rating, p.role, p.exactPos ?? null, p.age,
      p.heightCm, p.weightKg, p.speedKmh,
      p.attrs.pace, p.attrs.dri, p.attrs.shooting, p.attrs.passing,
      p.attrs.physical, p.attrs.defending, p.attrs.finishing,
      p.attrs.crossing, p.attrs.positioning, p.attrs.diving,
      p.attrs.reflexes,
    ];
  });
  return JSON.stringify({ ...career, youth });
}

export function deserializeCareer(json: string): CareerState {
  const parsed = JSON.parse(json) as CareerState & {
    youth?: (CareerState["youth"][number] | YouthTuple)[];
  };
  const youth = (parsed.youth ?? []).map((y) => {
    if (!Array.isArray(y)) return y;
    const [key, clubId, createdYear, name, pos, num, nat, rating, role,
      exactPos, age, heightCm, weightKg, speedKmh, pace, dri, shooting,
      passing, physical, defending, finishing, crossing, positioning,
      diving, reflexes] = y;
    const player: Player = {
      name, pos, num, nat, rating, role,
      roleAr: exactPos
        ? EXACT_POS_AR[exactPos as ExactPosition] ?? role : role,
      exactPos: (exactPos as ExactPosition | null) ?? undefined,
      age, heightCm, heightEstimated: true, weightKg,
      weightEstimated: true, speedKmh,
      attrs: {
        pace, dri, shooting, passing, physical, defending, finishing,
        crossing, positioning, diving, reflexes,
      },
    };
    return { key, clubId, player, createdYear };
  });
  return { ...parsed, youth };
}

/**
 * One AI-to-AI transfer, if a realistic buyer/target pair shows up. The
 * manager's club is never raided here (incoming offers handle that), and
 * the move is recorded permanently like every other transfer.
 */
export function maybeAiTransfer(
  career: CareerState, managerClubId: string | null, round: number | null,
  prebuiltEff?: ReturnType<typeof effectiveClubs>,
): TransferRecord | null {
  const eff = prebuiltEff ?? effectiveClubs(career);
  const clubs = [...eff.byId.values()].filter((c) => c.id !== managerClubId);
  const buyer = clubs[Math.floor(Math.random() * clubs.length)];
  if (!buyer) return null;
  const targets: { player: Player; seller: Club; key: string }[] = [];
  for (const seller of clubs) {
    if (seller.id === buyer.id || seller.players.length <= 19) continue;
    // Cheap tier gate before scanning a whole squad player by player.
    if (seller.tier < buyer.tier - 24 || seller.tier > buyer.tier + 24) continue;
    for (const player of seller.players) {
      if (!buyerTargetsPlayer(buyer, player, seller)) continue;
      if (!playerAcceptsMove(player, seller, buyer).accept) continue;
      const key = eff.keyOf.get(`${seller.id}|${player.name}`);
      // With a reused snapshot, skip anyone who already moved this summer.
      if (key && (career.ownerOf[key] ?? seller.id) === seller.id) {
        targets.push({ player, seller, key });
      }
    }
  }
  if (targets.length === 0) return null;
  targets.sort((a, b) => b.player.rating - a.player.rating);
  const pick = targets[Math.floor(Math.random() * Math.min(12, targets.length))];
  if (!pick) return null;
  const feeSellerM = askingPrice(pick.player, pick.seller, career.seasonYear);
  const feeBuyerM = (feeSellerM / currencyOf(pick.seller).fromEuroM)
    * currencyOf(buyer).fromEuroM;
  if (budgetOf(career, buyer) < feeBuyerM) return null;
  career.budgets[buyer.id] = round2(budgetOf(career, buyer) - feeBuyerM);
  career.budgets[pick.seller.id] = round2(budgetOf(career, pick.seller) + feeSellerM);
  const demand = playerDemand(pick.player, buyer);
  movePlayer(career, {
    key: pick.key, playerName: pick.player.name,
    fromClubId: pick.seller.id, toClubId: buyer.id,
    feeM: round2(feeBuyerM), kind: "ai", round,
    terms: {
      wageM: demand.wageM, role: demand.role,
      duration: Math.max(demand.minDuration, 3),
    },
  });
  return career.transferLog[0] ?? null;
}

export function seasonLabel(year: number): string {
  return `${year}-${String(year + 1).slice(2)}`;
}

export function pushLog(career: CareerState, entry: string): void {
  career.log = [entry, ...career.log].slice(0, 40);
}

export function facilitiesOf(career: CareerState, club: Club): Facilities {
  return career.facilities[club.id] ?? initialFacilities(club);
}

export function budgetOf(career: CareerState, club: Club): number {
  return career.budgets[club.id] ?? initialBudget(club);
}

export function playerKey(origClubId: string, name: string): string {
  return `${origClubId}|${name}`;
}

// ------------------------------------------------------- player contracts
/** ownerOf sentinels: a player with no club, or retired for good. Every
 *  transfer writes ownerOf, so moves survive changing clubs and seasons. */
export const FREE_OWNER = "__free__";
export const RETIRED_OWNER = "__retired__";

export type SquadRole = "star" | "starter" | "rotation" | "prospect";

export const ROLE_AR: Record<SquadRole, string> = {
  star: "نجم الفريق", starter: "أساسي", rotation: "تناوب", prospect: "ناشئ واعد",
};

export const ROLE_RANK: Record<SquadRole, number> = {
  prospect: 0, rotation: 1, starter: 2, star: 3,
};

export interface PlayerContract {
  clubId: string;
  /** Last season year (Aug start) covered by the contract. */
  expiresYear: number;
  /** Season wage, millions of the club's league currency. */
  wageM: number;
  role: SquadRole;
  signedYear: number;
}

export interface TransferRecord {
  id: string;
  playerKey: string;
  playerName: string;
  fromClubId: string | null;
  toClubId: string | null;
  feeM: number | null; // millions, in the buying club's currency when set
  seasonYear: number;
  round: number | null;
  kind: "transfer" | "free" | "expiry" | "precontract" | "ai" | "retired";
}

export interface PendingFreeTransfer {
  playerKey: string;
  playerName: string;
  fromClubId: string;
  toClubId: string;
  effectiveYear: number;
  wageM: number;
  duration: number;
  role: SquadRole;
}

export interface AwardRecord {
  title: string;
  detail: string;
  clubName: string;
  seasonLabel: string;
}

/** One player in the Ballon d'Or / continent-best ranking, with the
 *  season stats his points came from. */
export interface PlayerAwardLine {
  name: string;
  clubId: string;
  clubName: string;
  leagueName: string;
  continent: Continent;
  goals: number;
  assists: number;
  matches: number;
  rating: number;
  champion: boolean;
  points: number;
}

/** One manager in the world best-manager top 5, with the season stats
 *  his points came from (position vs expectation, results, trophies). */
export interface ManagerAwardLine {
  name: string;
  clubId: string;
  clubName: string;
  leagueName: string;
  continent: Continent;
  /** True for the human manager, so the UI can highlight his row. */
  isUser: boolean;
  position: number;
  leaguePoints: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  champion: boolean;
  /** Cup/continental trophies won that season (known for the user). */
  trophies: string[];
  points: number;
}

/** Ballon d'Or top 5 + best player of each continent + best manager in
 *  the world top 5 for one season. Computed at season end, announced
 *  the following late October. `managers` is optional so snapshots
 *  saved before the award existed still load. */
export interface SeasonAwardsSnapshot {
  seasonYear: number;
  ballon: PlayerAwardLine[];
  continents: { continent: Continent; winner: PlayerAwardLine }[];
  managers?: ManagerAwardLine[];
}

export type BoardPersonality =
  | "ambitious" | "stingy" | "emotional" | "patient" | "volatile";

export const BOARD_PERSONALITY_AR: Record<BoardPersonality, string> = {
  ambitious: "طموح وبيضغط للبطولات",
  stingy: "حريص على الفلوس",
  emotional: "عاطفي وبيتأثر بالنتائج بسرعة",
  patient: "صبور وبيبني على المدى الطويل",
  volatile: "متقلب، مزاجه بيتغير من ماتش للتاني",
};

export interface BoardPromise {
  id: string;
  text: string;
  kind: "position" | "wins" | "derby";
  target: number;
  deadlineRound: number;
  rewardBudgetM: number;
  seasonYear: number;
  status: "active" | "met" | "failed";
}

export interface BoardState {
  clubId: string;
  personality: BoardPersonality;
  mood: number; // -100 furious .. +100 delighted
  promise: BoardPromise | null;
  lastBudgetNote: string;
  lastBudgetRound: number;
  warnedYear: number | null;
}

/** Deterministic 0..1 hash, so derived contracts/ages are stable per save. */
export function hash01(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

const round2 = roundMoney;

/**
 * A player's age in the snapshot season. 82% of the world's players
 * (most African/Asian/American squads) publish no age; treating them
 * all as 27 made ~5,000 of them retire in the same summer eight
 * seasons in (long-term balance test). Unknown ages get a stable
 * per-player estimate spread over 18-34 (keepers a little older), so
 * development, contracts and retirements spread across seasons like
 * real squads. The UI marks these with ≈.
 */
export function estimatedBaseAge(key: string, player: Player): number {
  if (player.age !== null) return player.age;
  const spread = Math.pow(hash01(`age|${key}`), 1.15);
  const age = 18 + Math.floor(spread * 16); // 18..33, mean ~25
  return player.pos === "GK" ? Math.min(36, age + 2) : age;
}

/** The role a player expects, from his level vs the club's. */
export function desiredRole(player: Player, club: Club): SquadRole {
  const age = player.age ?? 26;
  if (player.rating >= club.tier + 4) return "star";
  if (player.rating >= club.tier - 1) return "starter";
  if (age <= 21 && player.rating >= club.tier - 8) return "prospect";
  return "rotation";
}

/** A realistic season wage (millions of club currency) for this player. */
export function baseWageM(player: Player, club: Club): number {
  const age = player.age ?? 26;
  const ageFactor = age <= 21 ? 0.75 : age <= 24 ? 0.9
    : age <= 30 ? 1 : age <= 33 ? 0.9 : 0.75;
  const starFactor = player.rating >= club.tier + 5 ? 1.35
    : player.rating >= club.tier + 2 ? 1.15 : 1;
  // Wage value is rating-based with age normalised: marketValue already
  // discounts age hard for transfers, and applying a second age curve
  // here collapsed median wage bills to half within 15 seasons as the
  // original squads aged out (30-season test).
  const wageValue = marketValue({ ...player, age: 26 }, club);
  const wage = wageValue * 0.17 * ageFactor * starFactor;
  return round2(Math.max(economyOf(club).incomeBase * 0.015, wage));
}

/**
 * The contract every player starts with, derived deterministically from his
 * key so 6,500 contracts need no storage. Renewals/signings/transfers store
 * an explicit override in career.playerContracts. Expiry offsets spread
 * over the next five seasons: veterans run out sooner, youngsters later.
 */
export function derivedContract(
  career: CareerState, key: string, basePlayer: Player, club: Club,
): PlayerContract {
  const epoch = career.contractsEpochYear ?? 2026;
  const h = hash01(key);
  const age = estimatedBaseAge(key, basePlayer);
  const offset = age >= 35 ? (h < 0.55 ? 0 : 1)
    : age >= 32 ? (h < 0.3 ? 0 : h < 0.7 ? 1 : 2)
    : age <= 21 ? 2 + Math.floor(h * 4)
    : h < 0.12 ? 0 : h < 0.35 ? 1 : h < 0.58 ? 2 : h < 0.78 ? 3 : h < 0.92 ? 4 : 5;
  return {
    clubId: club.id,
    expiresYear: epoch + offset,
    wageM: round2(baseWageM(basePlayer, club) * (0.9 + h * 0.2)),
    role: desiredRole(basePlayer, club),
    signedYear: epoch,
  };
}

/** A player's live contract: stored override when present, else derived. */
export function contractOf(
  career: CareerState, key: string, basePlayer: Player, club: Club,
): PlayerContract {
  const stored = career.playerContracts?.[key];
  if (Array.isArray(stored) && stored[0] === club.id) {
    return {
      clubId: stored[0], expiresYear: stored[1],
      // Old saves could store a wage rounded to exactly 0 in small
      // leagues; re-anchor those to today's market wage on load.
      wageM: stored[2] > 0 ? stored[2] : baseWageM(basePlayer, club),
      role: stored[3], signedYear: stored[4],
    };
  }
  return derivedContract(career, key, basePlayer, club);
}

export interface PlayerTerms {
  wageM: number;
  duration: number; // seasons
  role: SquadRole;
}

/** What the player himself demands: wage, role and contract length. */
export function playerDemand(
  player: Player, club: Club,
  opts?: { renewal?: boolean; currentWageM?: number },
): { wageM: number; role: SquadRole; minDuration: number; maxDuration: number } {
  const age = player.age ?? 26;
  let wage = baseWageM(player, club);
  if (opts?.renewal) wage *= 1.12;
  if (opts?.currentWageM) wage = Math.max(wage, opts.currentWageM * 1.08);
  // A star stepping down wants paying for it; Saudi money softens demands.
  if (player.rating > club.tier + 4) wage *= 1.25;
  if (club.leagueId === "saudi" && age >= 28) wage *= 0.94;
  // Anchor to what he earns today: a developed star asks for a big raise,
  // not triple overnight; a declining veteran does not take a huge cut.
  if (opts?.currentWageM && opts.currentWageM > 0) {
    wage = Math.min(wage, opts.currentWageM * 1.6);
    wage = Math.max(wage, opts.currentWageM * 0.8);
  }
  return {
    wageM: round2(wage),
    role: desiredRole(player, club),
    minDuration: age >= 34 ? 1 : age >= 31 ? 2 : age <= 23 ? 3 : 2,
    maxDuration: age >= 35 ? 2 : age >= 33 ? 3 : 5,
  };
}

export interface TermsVerdict {
  verdict: "accept" | "counter" | "reject";
  counterWageM: number;
  message: string;
}

/**
 * The player (and his agent) judging your offer: wage, duration and the
 * role you promise him. He can accept, counter on money, or walk away.
 */
export function evaluatePlayerTerms(
  player: Player, club: Club, terms: PlayerTerms,
  opts?: { renewal?: boolean; currentWageM?: number },
): TermsVerdict {
  const demand = playerDemand(player, club, opts);
  const roleGap = ROLE_RANK[demand.role] - ROLE_RANK[terms.role];
  if (terms.duration > demand.maxDuration) {
    return {
      verdict: "counter", counterWageM: demand.wageM,
      message: `وكيل ${player.name} قال: «${player.age ?? ""} سنة ومدة ${terms.duration} مواسم كتير. أقصى مدة نقبلها ${demand.maxDuration} ${demand.maxDuration === 1 ? "موسم" : "مواسم"}، والراتب المطلوب ${fmtMoney(demand.wageM, club)} في الموسم».`,
    };
  }
  if (roleGap >= 2) {
    return {
      verdict: "reject", counterWageM: demand.wageM,
      message: `${player.name} رفض: هو شايف نفسه ${ROLE_AR[demand.role]} ومش هيقبل دور ${ROLE_AR[terms.role]}. ارفع الدور الموعود أو دور على غيره.`,
    };
  }
  const needed = round2(demand.wageM * (roleGap === 1 ? 1.18 : 1));
  if (terms.wageM >= needed && terms.duration >= demand.minDuration) {
    return {
      verdict: "accept", counterWageM: terms.wageM,
      message: `${player.name} وافق على الشروط: راتب ${fmtMoney(terms.wageM, club)} في الموسم، ${terms.duration} ${terms.duration === 1 ? "موسم" : "مواسم"}، ودور ${ROLE_AR[terms.role]}. ✍️`,
    };
  }
  if (terms.wageM >= needed * 0.82) {
    const bits: string[] = [];
    if (terms.wageM < needed) bits.push(`الراتب يبقى ${fmtMoney(needed, club)} في الموسم`);
    if (terms.duration < demand.minDuration) {
      bits.push(`المدة تبقى ${demand.minDuration} مواسم على الأقل عشان الاستقرار`);
    }
    if (roleGap === 1) bits.push(`أو ترفع دوره لـ${ROLE_AR[demand.role]}`);
    return {
      verdict: "counter", counterWageM: needed,
      message: `وكيل ${player.name} رد: «قريبين يا كابتن. ${bits.join("، ")} ونوقع على طول».`,
    };
  }
  return {
    verdict: "reject", counterWageM: needed,
    message: `${player.name} رفض العرض: راتب ${fmtMoney(terms.wageM, club)} بعيد عن طلبه ${fmtMoney(needed, club)} في الموسم. ارفع العرض بجدية أو سيبه.`,
  };
}

/** Store a signed contract. Renewals extend beyond the current expiry. */
export function setPlayerContract(
  career: CareerState, key: string, club: Club, terms: PlayerTerms,
  mode: "signing" | "renewal", currentExpiry?: number,
): PlayerContract {
  const expiresYear = mode === "renewal"
    ? Math.max(
        (currentExpiry ?? career.seasonYear) + terms.duration,
        career.seasonYear + terms.duration - 1,
      )
    : career.seasonYear + terms.duration - 1;
  const contract: PlayerContract = {
    clubId: club.id, expiresYear,
    wageM: round2(terms.wageM), role: terms.role,
    signedYear: career.seasonYear,
  };
  // In-place write: spreading the whole contracts map on every renewal
  // made the summer transition quadratic in world size (renewal lag).
  if (!career.playerContracts) career.playerContracts = {};
  career.playerContracts[key] = [contract.clubId, contract.expiresYear,
    contract.wageM, contract.role, contract.signedYear];
  return contract;
}

let transferSeq = 0;
export function recordTransfer(
  career: CareerState, rec: Omit<TransferRecord, "id">,
): void {
  transferSeq += 1;
  career.transferLog = [
    { ...rec, id: `${Date.now()}-t${transferSeq}-${Math.floor(Math.random() * 1e6)}` },
    ...(career.transferLog ?? []),
  ].slice(0, 250);
}

/**
 * Move a player between clubs (or to free agency / retirement), writing the
 * permanent ownerOf record, his new contract and the transfer log entry.
 * This is the single door every transfer in the game walks through, so a
 * move stays saved whatever club the manager coaches next.
 */
export function movePlayer(
  career: CareerState,
  args: {
    key: string; playerName: string;
    fromClubId: string | null; toClubId: string | null;
    feeM: number | null; kind: TransferRecord["kind"];
    round?: number | null; terms?: PlayerTerms;
  },
): void {
  career.ownerOf[args.key] = args.toClubId ?? FREE_OWNER;
  if (args.toClubId && args.terms) {
    const club = clubById(args.toClubId);
    if (club) setPlayerContract(career, args.key, club, args.terms, "signing");
  } else if (!args.toClubId && career.playerContracts) {
    delete career.playerContracts[args.key];
  }
  career.pendingFreeTransfers = (career.pendingFreeTransfers ?? [])
    .filter((p) => p.playerKey !== args.key);
  career.offersIn = career.offersIn.filter((o) => o.playerKey !== args.key);
  recordTransfer(career, {
    playerKey: args.key, playerName: args.playerName,
    fromClubId: args.fromClubId, toClubId: args.toClubId,
    feeM: args.feeM, seasonYear: career.seasonYear,
    round: args.round ?? null, kind: args.kind,
  });
}

// ------------------------------------------------------------------ derbies
const DERBY_PAIRS: [string, string, string][] = [
  ["al-ahly-sc", "zamalek-sc", "قمة الكرة المصرية"],
  ["al-ahly-sc", "pyramids-fc", "قمة مصرية مشتعلة"],
  ["zamalek-sc", "pyramids-fc", "قمة مصرية مشتعلة"],
  ["al-ahly-sc", "al-masry-sc", "مواجهة الأهلي والمصري المشحونة"],
  ["ismaily-sc", "al-masry-sc", "ديربي القناة"],
  ["ismaily-sc", "el-qanah-fc", "ديربي الإسماعيلية"],
  ["ghazl-el-mahalla-sc", "baladiyat-el-mahalla-sc", "ديربي المحلة"],
  ["al-ittihad-alexandria-club", "smouha-sc", "ديربي الإسكندرية"],
  ["arsenal-f-c", "tottenham-hotspur-f-c", "ديربي شمال لندن"],
  ["manchester-united-f-c", "manchester-city-f-c", "ديربي مانشستر"],
  ["liverpool-f-c", "everton-f-c", "ديربي ميرسيسايد"],
  ["liverpool-f-c", "manchester-united-f-c", "كلاسيكو إنجلترا"],
  ["chelsea-f-c", "arsenal-f-c", "ديربي لندن"],
  ["chelsea-f-c", "tottenham-hotspur-f-c", "ديربي لندن"],
  ["newcastle-united-f-c", "sunderland-a-f-c", "ديربي تاين وير"],
  ["leeds-united-f-c", "manchester-united-f-c", "عداوة ليدز ويونايتد التاريخية"],
  ["west-ham-united-f-c", "millwall-f-c", "ديربي شرق لندن الناري"],
  ["aston-villa-f-c", "birmingham-city-f-c", "ديربي برمنغهام"],
  ["sheffield-united-f-c", "leeds-united-f-c", "ديربي يوركشاير"],
  ["cardiff-city-f-c", "swansea-city-a-f-c", "ديربي جنوب ويلز"],
  ["esperance-sportive-de-tunis", "club-africain", "ديربي العاصمة التونسية"],
  ["etoile-sportive-du-sahel", "cs-sfaxien", "كلاسيكو تونس"],
  ["mc-alger", "usm-alger", "ديربي الجزائر العاصمة"],
  ["mc-alger", "cr-belouizdad", "ديربي الجزائر"],
  ["js-kabylie", "mc-alger", "كلاسيكو الجزائر"],
  ["wydad-ac", "raja-ca", "ديربي الدار البيضاء"],
  ["as-far-football-club", "fath-union-sport", "ديربي الرباط"],
  ["al-hilal-sfc", "al-nassr-fc", "ديربي الرياض"],
  ["al-ahli-saudi-fc", "al-ittihad-club-jeddah", "ديربي جدة"],
  ["fc-barcelona", "real-madrid-cf", "الكلاسيكو"],
  ["atletico-madrid", "real-madrid-cf", "ديربي مدريد"],
  ["real-betis", "sevilla-fc", "ديربي إشبيلية"],
  ["real-sociedad", "athletic-bilbao", "ديربي الباسك"],
  ["fc-bayern-munich", "borussia-dortmund", "كلاسيكر ألمانيا"],
  ["fc-schalke-04", "borussia-dortmund", "ديربي الرور"],
  ["paris-saint-germain-fc", "olympique-de-marseille", "كلاسيك فرنسا"],
  ["olympique-lyonnais", "olympique-de-marseille", "أولمبيكو فرنسا"],
  ["inter-milan", "ac-milan", "ديربي ميلانو"],
  ["as-roma", "ss-lazio", "ديربي روما"],
  ["juventus-fc", "inter-milan", "ديربي إيطاليا"],
  ["torino-fc", "juventus-fc", "ديربي تورينو"],
  ["ssc-napoli", "as-roma", "ديربي الشمس"],
  // New leagues' derbies (Africa / Asia / Europe / Americas)
  ["afc-ajax", "feyenoord", "كلاسيكر هولندا"],
  ["afc-ajax", "psv-eindhoven", "قمة هولندا"],
  ["s-l-benfica", "fc-porto", "كلاسيكو البرتغال"],
  ["s-l-benfica", "sporting-cp", "ديربي لشبونة"],
  ["club-brugge-kv", "rsc-anderlecht", "قمة بلجيكا"],
  ["galatasaray-s-k-football", "fenerbah-e-s-k-football", "ديربي إسطنبول الناري"],
  ["galatasaray-s-k-football", "be-ikta-j-k", "ديربي إسطنبول"],
  ["sk-slavia-prague", "ac-sparta-prague", "ديربي براغ"],
  ["olympiacos-f-c", "panathinaikos-f-c", "ديربي الغريمين الأبديين"],
  ["olympiacos-f-c", "aek-athens-f-c", "قمة اليونان"],
  ["mamelodi-sundowns-f-c", "orlando-pirates-f-c", "قمة جنوب أفريقيا"],
  ["orlando-pirates-f-c", "kaizer-chiefs-f-c", "ديربي سويتو"],
  ["tp-mazembe", "as-vita-club", "كلاسيكو الكونغو"],
  ["al-hilal-club-omdurman", "al-merrikh-sc", "ديربي أم درمان"],
  ["young-africans-s-c", "simba-s-c", "ديربي كارياكو"],
  ["asante-kotoko-s-c", "accra-hearts-of-oak-s-c", "كلاسيكو غانا"],
  ["persepolis-f-c", "esteghlal-f-c", "ديربي طهران"],
  ["al-ain-fc", "shabab-al-ahli-club", "قمة الإمارات"],
  ["al-sadd-sc", "al-duhail-sc", "قمة قطر"],
  ["gamba-osaka", "cerezo-osaka", "ديربي أوساكا"],
  ["fc-seoul", "jeonbuk-hyundai-motors", "قمة كوريا"],
  ["la-galaxy", "los-angeles-fc", "ديربي لوس أنجلوس"],
  ["cr-flamengo", "fluminense-fc", "ديربي فلا-فلو"],
  ["se-palmeiras", "sc-corinthians-paulista", "ديربي باوليستا"],
  ["club-atl-tico-river-plate", "boca-juniors", "سوبر كلاسيكو الأرجنتين"],
  ["racing-club-de-avellaneda", "club-atl-tico-independiente", "ديربي أفيانيدا"],
  ["san-lorenzo-de-almagro", "club-atl-tico-hurac-n", "ديربي بوينس آيرس"],
];

/** The derby name when these two clubs meet, else null. */
export function derbyOf(aId: string, bId: string): string | null {
  const hit = DERBY_PAIRS.find(
    ([a, b]) => (a === aId && b === bId) || (a === bId && b === aId),
  );
  return hit ? hit[2] : null;
}

// ------------------------------------------------------------ volatile board
const BOARD_PERSONALITIES: BoardPersonality[] = [
  "ambitious", "stingy", "emotional", "patient", "volatile",
];

/** The board of a club, created on first meeting and kept per club. */
export function ensureBoard(career: CareerState, club: Club): BoardState {
  career.boards = career.boards ?? {};
  let board = career.boards[club.id];
  if (!board) {
    const idx = Math.floor(hash01(`board|${club.id}`) * BOARD_PERSONALITIES.length);
    board = {
      clubId: club.id,
      personality: BOARD_PERSONALITIES[idx] as BoardPersonality,
      mood: 10,
      promise: null,
      lastBudgetNote: "",
      lastBudgetRound: 0,
      warnedYear: null,
    };
    career.boards[club.id] = board;
  }
  return board;
}

export function boardMoodLabel(mood: number): string {
  return mood >= 55 ? "مبسوط جداً منك 😍"
    : mood >= 25 ? "راضي عنك 🙂"
    : mood >= -10 ? "مستني يشوف أكتر 😐"
    : mood >= -40 ? "قلقان من النتائج 😟"
    : mood >= -70 ? "غاضب وبيضغط عليك 😡"
    : "على آخره.. منصبك في خطر 🚨";
}

/** A board promise for the season: hit the target, unlock extra budget. */
export function makeBoardPromise(
  career: CareerState, club: Club,
): BoardPromise {
  const board = ensureBoard(career, club);
  const reward = Math.round(initialBudget(club) * 0.12 * 10) / 10;
  const roll = Math.random();
  let promise: BoardPromise;
  if (roll < 0.45) {
    const target = club.tier >= 76 ? 3 : club.tier >= 71 ? 6 : 10;
    promise = {
      id: `${Date.now()}-bp`, kind: "position", target,
      deadlineRound: 20, rewardBudgetM: reward,
      seasonYear: career.seasonYear, status: "active",
      text: `رئيس النادي وعدك: «لو الفريق فضل في أول ${target} مراكز لحد الجولة 20، هضخ ${fmtMoney(reward, club)} زيادة في الميزانية».`,
    };
  } else if (roll < 0.8) {
    const target = club.tier >= 74 ? 12 : 9;
    promise = {
      id: `${Date.now()}-bp`, kind: "wins", target,
      deadlineRound: 24, rewardBudgetM: reward,
      seasonYear: career.seasonYear, status: "active",
      text: `رئيس النادي وعدك: «${target} فوز قبل الجولة 24 ويوصلك دعم إضافي ${fmtMoney(reward, club)} للصفقات».`,
    };
  } else {
    promise = {
      id: `${Date.now()}-bp`, kind: "derby", target: 1,
      deadlineRound: 38, rewardBudgetM: reward,
      seasonYear: career.seasonYear, status: "active",
      text: `رئيس النادي وعدك: «اكسب الديربي الموسم ده ولك مكافأة ميزانية ${fmtMoney(reward, club)}، دي مباراة الجمهور».`,
    };
  }
  board.promise = promise;
  return promise;
}

// ------------------------------------------------------- effective squads
/**
 * Age-curve development: youngsters grow toward their potential, veterans
 * decline (goalkeepers later). Derived from the snapshot age and how many
 * seasons have passed, so every player in the world ages together without
 * storing 6,500 growth records.
 */
export function developmentDelta(
  key: string, baseAge: number | null, pos: Player["pos"], seasonsElapsed: number,
): number {
  if (seasonsElapsed <= 0) return 0;
  const age = baseAge ?? 27;
  const peak = pos === "GK" ? 31 : 28;
  const potential = 3 + hash01(`pot|${key}`) * 5.5;
  const curve = (a: number) => a <= peak
    ? -potential * Math.pow((peak - a) / 12, 1.25)
    : -(pos === "GK" ? 0.12 : 0.22) * Math.pow(a - peak, 1.35);
  return Math.max(-13, Math.min(7.5, curve(age + seasonsElapsed) - curve(age)));
}

export interface PlayerEntry {
  key: string;
  base: Player;
  origClubId: string;
  ownerId: string;
  createdYear: number;
}

/** Every player who exists in the world, with his current owner. A base
 *  player past his deterministic retirement age counts as retired even
 *  without an owner record (pruneCareerData drops those records). */
export function allPlayerEntries(
  career: CareerState, opts?: { ageRetire?: boolean },
): PlayerEntry[] {
  const out: PlayerEntry[] = [];
  const elapsed = Math.max(0, career.seasonYear - 2026);
  const ageRetire = opts?.ageRetire !== false;
  for (const club of ALL_CLUBS) {
    for (const player of club.players) {
      const key = playerKey(club.id, player.name);
      let ownerId = career.ownerOf[key] ?? club.id;
      if (ageRetire && ownerId === club.id
        && estimatedBaseAge(key, player) + elapsed
          >= retirementAge(key, player.pos)) {
        ownerId = RETIRED_OWNER;
      }
      out.push({
        key, base: player, origClubId: club.id, ownerId, createdYear: 2026,
      });
    }
  }
  const seenKeys = new Set(out.map((e) => e.key));
  for (const y of career.youth) {
    // A duplicated youth key (old saves) must never field the same
    // player twice; the first record wins.
    if (seenKeys.has(y.key)) continue;
    seenKeys.add(y.key);
    out.push({
      key: y.key, base: y.player, origClubId: y.clubId,
      ownerId: career.ownerOf[y.key] ?? y.clubId,
      createdYear: y.createdYear ?? career.seasonYear,
    });
  }
  return out;
}

/**
 * The live version of one player: aged, developed/declined, training growth
 * and injury-recovery dip folded in, contract attached.
 */
export function effectivePlayer(
  career: CareerState, entry: PlayerEntry, ownerClub: Club,
): Player {
  const { key, base } = entry;
  const elapsed = Math.max(0, career.seasonYear - entry.createdYear);
  const dev = developmentDelta(key, estimatedBaseAge(key, base), base.pos, elapsed);
  const growth = career.growth[key] ?? 0;
  const upgrades = career.playerUpgrades?.[key] ?? 0;
  const dipRec = career.formDip?.[key];
  const dip = dipRec && (career.seasonYear < dipRec.untilYear
    || (career.seasonYear === dipRec.untilYear
      && (career.currentRound ?? 1) <= dipRec.untilRound))
    ? dipRec.amount : 0;
  // Personal ceiling from his original strength: development, training
  // and paid upgrades together can never push him past it.
  const cap = playerMaxRating(base.rating);
  const total = Math.min(dev + growth + upgrades - dip, cap - base.rating);
  const effAge = estimatedBaseAge(key, base) + elapsed;
  const contract = contractOf(career, key, base, ownerClub);
  const attrDelta = (k: string) => {
    let d = total * 0.8;
    if (k === "pace") {
      d = dev * (dev < 0 ? 1.25 : 0.9) + (growth + upgrades) * 0.8 - dip * 0.9;
      if (effAge !== null && effAge > 30) d -= (effAge - 30) * 0.35;
    }
    if (k === "positioning" && dev < 0) d = total * 0.35; // reading of the game lasts
    return Math.min(d, (cap - base.rating) * 0.8);
  };
  return {
    ...base,
    playerKey: key,
    age: effAge,
    ageEstimated: base.age === null,
    rating: Math.max(40, Math.min(cap, Math.round(base.rating + total))),
    upgradeCap: cap,
    upgrades,
    speedKmh: Math.round(Math.max(20,
      base.speedKmh
      + (effAge !== null && effAge <= 23 ? Math.min(0.6, elapsed * 0.15) : 0)
      - (effAge !== null && effAge > 29 ? (effAge - 29) * 0.22 : 0)
      - dip * 0.3) * 10) / 10,
    attrs: Object.fromEntries(
      Object.entries(base.attrs).map(([k, v]) => [
        k, Math.max(20, Math.min(99, Math.round(v + attrDelta(k)))),
      ]),
    ) as unknown as Player["attrs"],
    contractExpiresYear: contract.expiresYear,
    wageM: contract.wageM,
    squadRole: contract.role,
    formDip: dip,
    fitness: Math.max(30, Math.min(100, career.fitness?.[key] ?? 100)),
  };
}

/**
 * Build the live version of every club: transfers applied (ownerOf is the
 * permanent record), free agents and retired players removed, academy youth
 * added, aging/development/training/injury dips and contracts folded in.
 * Also returns a lookup from `${clubId}|${name}` to the stable playerKey.
 */
let effCache: {
  sig: string;
  result: { byId: Map<string, Club>; keyOf: Map<string, string> };
} | null = null;

/** Cheap fingerprint of everything effectiveClubs reads, so unrelated
 *  career updates (coins, notifications, press) reuse the built world
 *  instead of rebuilding 846 clubs / 23k players on every tap. */
function effectiveClubsSig(career: CareerState): string {
  let h1 = 2166136261;
  let h2 = 5381;
  const mix = (text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ code, 16777619);
      h2 = Math.imul(h2, 33) ^ code;
    }
  };
  const mixNum = (value: number) => {
    const n = Math.round(value * 1000);
    h1 = Math.imul(h1 ^ n, 16777619);
    h2 = Math.imul(h2, 33) ^ n;
  };
  mixNum(career.seasonYear);
  mixNum(career.currentRound ?? 1);
  mixNum(career.contractsEpochYear ?? 2026);
  for (const [k, v] of Object.entries(career.ownerOf)) { mix(k); mix(v); }
  for (const y of career.youth) { mix(y.key); mix(y.clubId); }
  for (const [k, v] of Object.entries(career.playerContracts ?? {})) {
    mix(k); mix(v[0]); mixNum(v[1]); mixNum(v[2]); mix(v[3]); mixNum(v[4]);
  }
  for (const [k, v] of Object.entries(career.growth)) { mix(k); mixNum(v); }
  for (const [k, v] of Object.entries(career.playerUpgrades ?? {})) {
    mix(k); mixNum(v);
  }
  for (const [k, v] of Object.entries(career.formDip ?? {})) {
    mix(k); mixNum(v.amount); mixNum(v.untilYear); mixNum(v.untilRound);
  }
  for (const [k, v] of Object.entries(career.fitness ?? {})) {
    mix(k); mixNum(Math.round(v));
  }
  for (const [k, v] of Object.entries(career.divisionMembers ?? {})) {
    mix(k);
    for (const id of v) mix(id);
  }
  return `${h1 >>> 0}-${h2 >>> 0}-${Object.keys(career.ownerOf).length}-${career.youth.length}`;
}

export function effectiveClubs(
  career: CareerState, opts?: { ageRetire?: boolean },
): {
  byId: Map<string, Club>;
  keyOf: Map<string, string>;
} {
  const ageRetire = opts?.ageRetire !== false;
  const sig = ageRetire ? effectiveClubsSig(career) : null;
  if (sig && effCache?.sig === sig) return effCache.result;
  const byId = new Map<string, Club>();
  const keyOf = new Map<string, string>();
  const leagueOfClub = new Map<string, string>();
  for (const [leagueId, ids] of Object.entries(career.divisionMembers ?? {})) {
    for (const id of ids) leagueOfClub.set(id, leagueId);
  }
  for (const club of ALL_CLUBS) {
    byId.set(club.id, {
      ...club, players: [],
      leagueId: leagueOfClub.get(club.id) ?? club.leagueId,
    });
  }
  for (const entry of allPlayerEntries(career, { ageRetire })) {
    const club = byId.get(entry.ownerId);
    if (!club) continue; // free agent or retired
    club.players.push(effectivePlayer(career, entry, club));
  }
  // Same display name twice in one squad (academy generations /
  // transfers): lineups and stats are name-keyed in places, so the
  // second man used to be unpickable and merged into the first man's
  // stats. Disambiguate deterministically by stable playerKey; the
  // first man keeps the plain name so existing lineups/saves still match.
  for (const club of byId.values()) {
    const byName = new Map<string, Player[]>();
    for (const player of club.players) {
      const list = byName.get(player.name) ?? [];
      list.push(player);
      byName.set(player.name, list);
    }
    for (const [name, list] of byName) {
      if (list.length < 2) continue;
      list.sort((a, b) => (a.playerKey ?? "").localeCompare(b.playerKey ?? ""));
      list.forEach((player, i) => {
        if (i > 0) player.name = `${name} (${i + 1})`;
      });
    }
    for (const player of club.players) {
      if (player.playerKey) keyOf.set(`${club.id}|${player.name}`, player.playerKey);
    }
  }
  const result = { byId, keyOf };
  if (sig) effCache = { sig, result };
  return result;
}

/** Players currently without a club, best first, ready to sign for free. */
let freeAgentCache: {
  sig: string;
  result: { key: string; player: Player; origClub: Club }[];
} | null = null;

export function freeAgentPlayers(career: CareerState): {
  key: string; player: Player; origClub: Club;
}[] {
  // Scanning all ~23k player entries on every career update while the
  // market is open was measurable lag; the world signature covers
  // everything that can change who is a free agent or his rating.
  const sig = effectiveClubsSig(career);
  if (freeAgentCache?.sig === sig) return [...freeAgentCache.result];
  const out: { key: string; player: Player; origClub: Club }[] = [];
  for (const entry of allPlayerEntries(career)) {
    if (entry.ownerId !== FREE_OWNER) continue;
    const origClub = clubById(entry.origClubId);
    if (!origClub) continue;
    out.push({
      key: entry.key, origClub,
      player: effectivePlayer(career, entry, origClub),
    });
  }
  out.sort((a, b) => b.player.rating - a.player.rating);
  freeAgentCache = { sig, result: out };
  return [...out];
}

/** Total season wage bill of an effective squad (club currency millions). */
export function wageBillM(club: Club): number {
  return round2(club.players.reduce((a, p) => a + (p.wageM ?? 0), 0));
}

/** Squad members whose contract runs out at the end of this season. */
export function expiringPlayers(club: Club, seasonYear: number): Player[] {
  return club.players
    .filter((p) => (p.contractExpiresYear ?? seasonYear + 9) <= seasonYear)
    .sort((a, b) => b.rating - a.rating);
}

/** A promising academy youngster for the new season. */
export function academyProspect(
  club: Club, academyLevel: number, year: number,
  forcePos?: Player["pos"], avoidNames?: Set<string>,
): { key: string; clubId: string; player: Player; createdYear: number } {
  // Wide name pools: lineups and season stats are keyed by player name
  // inside a club, so two same-named teenagers in one squad merge into
  // one scorer. 10x10 names made that common within a few generations
  // (25-season test); 36x36 makes it rare.
  const first = ["Karim", "Omar", "Youssef", "Adam", "Liam", "Noah", "Ziad", "Harry", "Seif", "Jack",
    "Amr", "Tarek", "Hassan", "Mahmoud", "Ali", "Mostafa", "Ahmed", "Mohamed", "Khaled", "Samir",
    "Oliver", "George", "Leo", "Arthur", "Charlie", "Freddie", "Archie", "Henry", "Alfie", "Theo",
    "Lucas", "Mason", "Ethan", "James", "Ben", "Ryan"];
  const last = ["Hassan", "Smith", "Ali", "Brown", "Ibrahim", "Taylor", "Mostafa", "Wilson", "Nasser", "Davies",
    "ElSayed", "Mansour", "Farouk", "Aziz", "Rashad", "Soliman", "Hamdy", "Fathy", "Gaber", "Lotfy",
    "Jones", "Williams", "Evans", "Thomas", "Roberts", "Walker", "Wright", "Thompson", "White", "Hughes",
    "Edwards", "Green", "Hall", "Wood", "Harris", "Martin"];
  let name = `${first[Math.floor(Math.random() * first.length)]} ${last[Math.floor(Math.random() * last.length)]}`;
  // Never generate a name already in the squad (stats/lineups merge).
  for (let tries = 0; tries < 24
    && avoidNames?.has(`${name} ${String(year).slice(2)}`); tries += 1) {
    name = `${first[Math.floor(Math.random() * first.length)]} ${last[Math.floor(Math.random() * last.length)]}`;
  }
  // ~1 in 8 prospects is a goalkeeper (forced when the club is short);
  // academies produced none before, so clubs slowly ran out of keepers.
  const pos = forcePos
    ?? ((["FW", "MF", "DF", "MF", "FW", "DF", "MF", "GK"] as const)[
      Math.floor(Math.random() * 8)
    ] as Player["pos"]);
  const exactPool: ExactPosition[] = pos === "GK"
    ? ["GK"]
    : pos === "FW"
      ? ["ST", "RW", "LW"]
      : pos === "MF"
        ? ["CDM", "CM", "CAM", "RM", "LM"]
        : ["RB", "RCB", "LCB", "LB"];
  const exactPos = exactPool[Math.floor(Math.random() * exactPool.length)] as ExactPosition;
  // Prospect strength scales with the club: a fourth-division academy
  // does not produce 73-rated teenagers, and an elite one produces
  // better than 61s (balance test). A rare wonderkid tail keeps the
  // world's elite alive across generations: capped at 79 with no tail,
  // players rated 85+ fell from 27 to 8 within 25 seasons and no new
  // stars ever replaced the originals (25-season test).
  const wonderkid = Math.random() < 0.02 ? 5 : 0;
  // +3 vs the old curve: academy generations peaked ~3-5 points below
  // the squads they replaced, so league quality decayed every decade
  // (30-season test). Prospects still start below club tier.
  const rating = Math.max(46, Math.min(86, Math.round(
    club.tier - 9 + academyLevel * 2.5 + Math.random() * 6 + wonderkid,
  )));
  const attr = (base: number) => Math.max(35, Math.min(92, Math.round(base + (Math.random() - 0.5) * 14)));
  const player: Player = {
    name: `${name} ${String(year).slice(2)}`,
    pos,
    num: 40 + Math.floor(Math.random() * 20),
    nat: club.leagueId === "egypt" ? "EGY" : "ENG",
    rating,
    role: exactPos.toLowerCase(),
    roleAr: EXACT_POS_AR[exactPos],
    exactPos,
    age: 17 + Math.floor(Math.random() * 3),
    heightCm: (pos === "GK" ? 184 : 172) + Math.floor(Math.random() * 14),
    heightEstimated: true,
    weightKg: 64 + Math.floor(Math.random() * 16),
    weightEstimated: true,
    speedKmh: Math.round(((pos === "GK" ? 26 : 30) + Math.random() * 5) * 10) / 10,
    // Attribute profile balanced across lines: the old profile made
    // every youth generation attack-heavy (FW line ~rating+1.8 vs DF
    // ~rating+0.8), so league goals crept from 3.0 to 4.0 a match as
    // academy players replaced the original squads (25-season test).
    attrs: {
      pace: attr(rating + (pos === "GK" ? -12 : 6)), dri: attr(rating + 2),
      shooting: attr(rating - 2),
      passing: attr(rating), physical: attr(rating - 2),
      defending: attr(pos === "DF" ? rating + 6 : rating - 14),
      finishing: attr(pos === "FW" ? rating + 2 : rating - 8),
      crossing: attr(rating - 2),
      positioning: attr(rating - 2),
      diving: pos === "GK" ? attr(rating + 3) : 30,
      reflexes: pos === "GK" ? attr(rating + 4) : 30,
    },
  };
  // The key must be unique per prospect, not just club+name+year: the
  // name pool is only 100 combinations, so same-summer collisions gave
  // two different teenagers one key and duplicated them across squads
  // (282 duplicated keys by season 25 in the long test).
  const unique = Math.floor(Math.random() * 0xffffffff).toString(36);
  return {
    key: `youth|${club.id}|${player.name}|${unique}`,
    clubId: club.id, player, createdYear: year,
  };
}

// ------------------------------------------------------ transfer realism
/**
 * Would `buyer` realistically chase this player? Elite clubs do not bid for
 * weak-league squad players (Arsenal will not sign from El Qanah), and tiny
 * clubs cannot attract or afford stars far above their level.
 */
export function buyerTargetsPlayer(buyer: Club, player: Player, seller: Club): boolean {
  const age = player.age ?? 26;
  // Player must be close to the buyer's level (young prospects get slack).
  const slack = age <= 21 ? 13 : age <= 23 ? 11 : 9;
  if (player.rating < buyer.tier - slack) return false;
  // Buyer must be able to plausibly pay/wages for a player this good.
  if (buyer.tier < player.rating - 15) return false;
  // Elite clubs rarely sign 34+ players unless still top class.
  if (buyer.tier >= 76 && age >= 34 && player.rating < buyer.tier - 3) return false;
  // A much weaker league's club does not poach from a top league.
  if (economyOf(buyer).reputation + 25 < economyOf(seller).reputation
    && player.rating >= seller.tier - 2) return false;
  return true;
}

/**
 * Would the player accept this move? Stars refuse a big step down unless
 * age (minutes at the end, development at the start) or Saudi money says
 * otherwise.
 */
export function playerAcceptsMove(
  player: Player, fromClub: Club, toClub: Club,
): { accept: boolean; reason: string } {
  const age = player.age ?? 26;
  const stepDown = fromClub.tier - toClub.tier;
  const saudiMoney = toClub.leagueId === "saudi" && toClub.tier >= 70;
  if (saudiMoney && age >= 27) {
    return { accept: true, reason: "العرض المالي السعودي مغري" };
  }
  if (player.rating > toClub.tier + 11 && age < 33) {
    return {
      accept: false,
      reason: `${player.name} رفض الانتقال: شايف إن مستواه أعلى بكتير من ${toClub.nameAr} وعايز نادياً ينافس على البطولات.`,
    };
  }
  if (stepDown >= 9 && player.rating > toClub.tier + 5 && age >= 21 && age <= 31) {
    return {
      accept: false,
      reason: `${player.name} رفض النزول من ${fromClub.nameAr} إلى ${toClub.nameAr}: خطوة كبيرة لورا في مسيرته وهو في عز عطائه.`,
    };
  }
  if (economyOf(toClub).reputation + 30 < economyOf(fromClub).reputation
    && age >= 22 && age <= 30 && player.rating >= fromClub.tier - 2) {
    return {
      accept: false,
      reason: `${player.name} رفض ترك دوري أقوى بكتير في سن النضج، ويفضل البقاء في ${fromClub.nameAr}.`,
    };
  }
  return { accept: true, reason: "" };
}

// ------------------------------------------------------------- negotiation
export interface NegotiationResult {
  verdict: "accept" | "counter" | "reject";
  counterM: number; // seller's counter in millions of seller currency
  message: string;
}

/**
 * The selling club's response to an offer (millions of the seller's league
 * currency). `askingM` is the club's private valuation for this negotiation.
 */
export function sellerResponse(
  offerM: number, askingM: number, seller: Club, playerName: string,
): NegotiationResult {
  if (offerM >= askingM) {
    return { verdict: "accept", counterM: offerM, message: `${seller.nameAr} وافق على بيع ${playerName}!` };
  }
  if (offerM >= askingM * 0.82) {
    const counter = roundMoney((offerM + askingM) / 2);
    return {
      verdict: "counter", counterM: counter,
      message: `${seller.nameAr} رفض العرض لكنه مستعد للبيع مقابل ${fmtMoney(counter, seller)}.`,
    };
  }
  return {
    verdict: "reject", counterM: askingM,
    message: `${seller.nameAr} رفض العرض تماماً واعتبره بعيداً عن قيمة ${playerName}. ارفع العرض وحاول تاني.`,
  };
}

/**
 * Private asking price: value scaled by how important the player is, and
 * discounted hard when his contract is running out (final year = the club
 * would rather sell cheap than lose him for free).
 */
export function askingPrice(player: Player, seller: Club, seasonYear?: number): number {
  const value = marketValue(player, seller);
  const squadAvg = seller.players.reduce((a, p) => a + p.rating, 0) / Math.max(1, seller.players.length);
  const importance = player.rating >= squadAvg + 6 ? 1.45
    : player.rating >= squadAvg + 3 ? 1.3
    : player.rating >= squadAvg ? 1.15
    : 0.95;
  const age = player.age ?? 26;
  const youthPremium = age <= 23 ? 1.2 : 1;
  let contractFactor = 1;
  if (seasonYear !== undefined && player.contractExpiresYear !== undefined) {
    const left = player.contractExpiresYear - seasonYear;
    contractFactor = left <= 0 ? 0.5 : left === 1 ? 0.78 : 1;
  }
  const raw = value * importance * youthPremium * contractFactor;
  // Keep small-league prices meaningful: rounding to 0.1M made
  // fourth-division players literally free (asking price 0.0).
  return Math.max(0.001, roundMoney(raw));
}

export { clubById, leagueOf, LEAGUES, ALL_CLUBS };

/** One AI club signing a free agent during a window, if a fit exists. */
export function maybeAiFreeSigning(
  career: CareerState, managerClubId: string | null, round: number | null,
): TransferRecord | null {
  const pool = freeAgentPlayers(career).slice(0, 15);
  if (pool.length === 0) return null;
  const eff = effectiveClubs(career);
  for (const free of pool) {
    const candidates = [...eff.byId.values()]
      .filter((c) => c.id !== managerClubId && c.players.length < 24
        && buyerTargetsPlayer(c, free.player, free.origClub)
        && playerAcceptsMove(free.player, free.origClub, c).accept)
      .sort((a, b) => Math.abs(a.tier - free.player.rating)
        - Math.abs(b.tier - free.player.rating))
      .slice(0, 5);
    const buyer = candidates[Math.floor(Math.random() * candidates.length)];
    if (!buyer) continue;
    const demand = playerDemand(free.player, buyer);
    movePlayer(career, {
      key: free.key, playerName: free.player.name,
      fromClubId: null, toClubId: buyer.id, feeM: 0, kind: "free", round,
      terms: {
        wageM: demand.wageM, role: demand.role,
        duration: Math.max(demand.minDuration, 2),
      },
    });
    return career.transferLog[0] ?? null;
  }
  return null;
}
