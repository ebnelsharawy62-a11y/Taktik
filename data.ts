// Game data model for تكتيك.
// Leagues/clubs/squads come from the build-time snapshot in ./leagues.json
// (2026-27 season). The structure is deliberately generic: adding another Arab
// league or a continental competition later is a data entry, not a rewrite.
import leaguesJson from "./leagues.json";

export type PosGroup = "GK" | "DF" | "MF" | "FW";

/**
 * A player's exact primary position, in football sequence:
 * GK, then the back line, wing-backs, holding/central/attacking midfield,
 * wide midfield, then RW / LW / ST up front.
 */
export type ExactPosition =
  | "GK"
  | "RB" | "RCB" | "CB" | "LCB" | "LB"
  | "RWB" | "LWB"
  | "CDM" | "CM" | "CAM"
  | "RM" | "LM"
  | "RW" | "LW" | "ST";

/** Formation slots may also use side-specific central roles. */
export type SlotPosition = ExactPosition
  | "RCDM" | "LCDM" | "RCM" | "LCM" | "RAM" | "LAM";

export const EXACT_POS_ORDER: ExactPosition[] = [
  "GK", "RB", "RCB", "CB", "LCB", "LB", "RWB", "LWB",
  "CDM", "CM", "CAM", "RM", "LM", "RW", "LW", "ST",
];

export const EXACT_POS_AR: Record<ExactPosition, string> = {
  GK: "حارس مرمى",
  RB: "ظهير أيمن", RCB: "قلب دفاع أيمن", CB: "قلب دفاع",
  LCB: "قلب دفاع أيسر", LB: "ظهير أيسر",
  RWB: "ظهير جناح أيمن", LWB: "ظهير جناح أيسر",
  CDM: "وسط ارتكاز", CM: "وسط مركزي", CAM: "صانع لعب",
  RM: "وسط أيمن", LM: "وسط أيسر",
  RW: "جناح أيمن", LW: "جناح أيسر", ST: "مهاجم صريح",
};

export const SLOT_POS_AR: Record<SlotPosition, string> = {
  ...EXACT_POS_AR,
  RCDM: "ارتكاز أيمن", LCDM: "ارتكاز أيسر",
  RCM: "وسط أيمن مركزي", LCM: "وسط أيسر مركزي",
  RAM: "جناح أيمن متقدم", LAM: "جناح أيسر متقدم",
};

export interface PlayerAttrs {
  pace: number;
  dri: number;
  shooting: number;
  passing: number;
  physical: number;
  defending: number;
  finishing: number;
  crossing: number;
  positioning: number;
  diving: number;
  reflexes: number;
}

export interface Player {
  name: string;
  pos: PosGroup;
  num: number | null;
  nat: string;
  rating: number;
  role: string;
  roleAr: string;
  /** Exact primary position (ST/RW/LW/RB/...). Optional only so academy
   *  players saved by older versions still load; see playerExactPos(). */
  exactPos?: ExactPosition;
  age: number | null;
  /** True when effectiveClubs filled an unknown age with a deterministic
   *  estimate (shown with ≈); most non-European squads publish no ages. */
  ageEstimated?: boolean;
  heightCm: number;
  heightEstimated: boolean;
  weightKg: number;
  weightEstimated: boolean;
  /** Estimated top speed (km/h) — no official per-player speed data exists. */
  speedKmh: number;
  attrs: PlayerAttrs;
  /** Live contract info attached by effectiveClubs (not in the data file). */
  contractExpiresYear?: number;
  /** Season wage in millions of the owning club's league currency. */
  wageM?: number;
  squadRole?: "star" | "starter" | "rotation" | "prospect";
  /** Rating dip while recovering from injury (0 when fully fit). */
  formDip?: number;
  /** Physical condition 0..100 attached by effectiveClubs: drops with
   *  minutes played, recovers with rest. Below 100 he does not perform
   *  at 100% and is more likely to get injured. */
  fitness?: number;
  /** Personal maximum rating from his original strength (effectiveClubs). */
  upgradeCap?: number;
  /** Paid coin upgrades bought for him so far (effectiveClubs). */
  upgrades?: number;
  /** Stable identity attached by effectiveClubs; display names alone are
   *  not unique when two same-named players share a squad. */
  playerKey?: string;
}

export const ATTR_AR: { key: keyof PlayerAttrs; label: string }[] = [
  { key: "pace", label: "السرعة" },
  { key: "dri", label: "المراوغة" },
  { key: "shooting", label: "التسديد" },
  { key: "passing", label: "التمرير" },
  { key: "physical", label: "القوة البدنية" },
  { key: "defending", label: "الدفاع" },
  { key: "finishing", label: "إنهاء الهجمات" },
  { key: "crossing", label: "العرضيات" },
  { key: "positioning", label: "التمركز" },
  { key: "diving", label: "الارتماء" },
  { key: "reflexes", label: "التصدي" },
];

export interface Club {
  id: string;
  nameAr: string;
  nameEn: string;
  short: string;
  color1: string;
  color2: string;
  tier: number;
  leagueId: string;
  /** Conference/zone inside split leagues (MLS east/west, Argentina A/B). */
  zone?: string;
  players: Player[];
}

/**
 * How a league's season is structured. Most leagues are a plain double
 * round-robin; the Americas keep their real systems: MLS conferences with
 * playoffs, Argentina's two zones (Apertura/Clausura) with playoffs, and
 * DR Congo's two groups. Sudan's expanded 33-club league plays one leg.
 */
export type LeagueFormat = "standard" | "zones" | "single";

export interface LeagueFormatInfo {
  format: LeagueFormat;
  zoneLabels?: Record<string, string>;
  /** Cross-zone rounds added on top of the in-zone double round-robin. */
  crossRounds?: number;
  /** Playoff qualifiers per zone (0/undefined = no playoffs). */
  playoffSpots?: number;
  playoffName?: string;
  /** Total league rounds when the plain formula does not apply. */
  rounds?: number;
  /** Round-robin legs for a standard league (Korea plays three). */
  legs?: number;
}

export const LEAGUE_FORMATS: Record<string, LeagueFormatInfo> = {
  usa: {
    format: "zones", crossRounds: 6, playoffSpots: 8, rounds: 36,
    zoneLabels: { east: "المؤتمر الشرقي", west: "المؤتمر الغربي" },
    playoffName: "ملحق كأس MLS",
  },
  argentina: {
    format: "zones", crossRounds: 4, playoffSpots: 8, rounds: 34,
    zoneLabels: { a: "المجموعة A", b: "المجموعة B" },
    playoffName: "ملحق لقب الأرجنتين",
  },
  "dr-congo": {
    format: "zones", crossRounds: 0, playoffSpots: 4, rounds: 30,
    zoneLabels: { a: "المجموعة A", b: "المجموعة B" },
    playoffName: "دور البطولة الكونغولي",
  },
  sudan: { format: "single", rounds: 33 },
  // K League 1: 12 clubs, triple round-robin = 33 rounds. Keeping the
  // legs here (not only in season.ts) makes simulated tables for other
  // leagues use the same 33-match format as a managed Korean season.
  "south-korea": { format: "standard", legs: 3, rounds: 33 },
};

export function leagueFormatInfo(leagueId: string): LeagueFormatInfo {
  return LEAGUE_FORMATS[leagueId] ?? { format: "standard" };
}

export interface League {
  id: string;
  nameAr: string;
  countryAr: string;
  season: string;
  clubs: Club[];
}

interface DataFile {
  season: string;
  source: string;
  leagues: League[];
}

const DATA = leaguesJson as DataFile;

export const SEASON = DATA.season;
export const DATA_SOURCE = DATA.source;
export const POS_AR: Record<PosGroup, string> = {
  GK: "حارس مرمى",
  DF: "دفاع",
  MF: "وسط",
  FW: "هجوم",
};

// ------------------------------------------------------- exact positions
/**
 * The bundled snapshot carries a coarse group (GK/DF/MF/FW) plus a sub-role
 * hint from Wikidata (st/wing/cb/fb/dm/cm/am...). Exact positions are
 * derived once at load from that hint + attributes + build (a tall finisher
 * is an ST, a fast crosser is a winger, a tall stopper is a CB, a fast
 * crossing defender is a full-back...), balanced per squad so every club
 * has cover in sequence: GK, RB/RCB/LCB/LB, CDM/CM/CAM, RM/LM, RW/LW/ST.
 * A small override table pins famous players to their real side/role.
 */
const EXACT_OVERRIDES: Record<string, ExactPosition> = {
  // الأهلي
  "al-ahly-sc|Mohamed Hany": "RB", "al-ahly-sc|Youssef Belammari": "LB",
  "al-ahly-sc|Ahmed Eid": "RB", "al-ahly-sc|Achraf Dari": "RCB",
  "al-ahly-sc|Yasser Ibrahim": "LCB", "al-ahly-sc|Marwan Attia": "CDM",
  "al-ahly-sc|Emam Ashour": "CAM", "al-ahly-sc|Zizo": "RW",
  "al-ahly-sc|Achraf Bencharki": "LW", "al-ahly-sc|Taher Mohamed": "LW",
  "al-ahly-sc|Monsef Bakrar": "ST", "al-ahly-sc|Soufiane Benjdida": "ST",
  "al-ahly-sc|Afsha": "CAM", "al-ahly-sc|Ahmed Nabil Koka": "CDM",
  "al-ahly-sc|Akram Tawfik": "CM", "al-ahly-sc|Omar Moawad": "RW",
  // أرسنال
  "arsenal-f-c|Bukayo Saka": "RW", "arsenal-f-c|Noni Madueke": "RW",
  "arsenal-f-c|Eberechi Eze": "LW", "arsenal-f-c|Martin Ødegaard": "CAM",
  "arsenal-f-c|Declan Rice": "CDM", "arsenal-f-c|Martín Zubimendi": "CDM",
  "arsenal-f-c|Mikel Merino": "CM", "arsenal-f-c|William Saliba": "RCB",
  "arsenal-f-c|Gabriel Magalhães": "LCB", "arsenal-f-c|Jurriën Timber": "RB",
  "arsenal-f-c|Riccardo Calafiori": "LB", "arsenal-f-c|Ben White": "RB",
  "arsenal-f-c|Piero Hincapié": "LCB", "arsenal-f-c|Myles Lewis-Skelly": "LB",
  "arsenal-f-c|Viktor Gyökeres": "ST", "arsenal-f-c|Kai Havertz": "ST",
  "arsenal-f-c|Christos Tzolis": "LW", "arsenal-f-c|Bruno Guimarães": "CM",
  // مانشستر سيتي / ليفربول
  "manchester-city-f-c|Erling Haaland": "ST", "manchester-city-f-c|Jérémy Doku": "LW",
  "manchester-city-f-c|Phil Foden": "CAM", "manchester-city-f-c|Rayan Cherki": "CAM",
  "manchester-city-f-c|Rúben Dias": "RCB", "manchester-city-f-c|Joško Gvardiol": "LCB",
  "manchester-city-f-c|Matheus Nunes": "RB", "manchester-city-f-c|Rayan Aït-Nouri": "LB",
  "manchester-city-f-c|Rico Lewis": "RB", "manchester-city-f-c|Antoine Semenyo": "RW",
  "liverpool-f-c|Alexander Isak": "ST", "liverpool-f-c|Hugo Ekitike": "ST",
  "liverpool-f-c|Cody Gakpo": "LW", "liverpool-f-c|Bradley Barcola": "LW",
  "liverpool-f-c|Federico Chiesa": "RW", "liverpool-f-c|Jeremie Frimpong": "RB",
  "liverpool-f-c|Conor Bradley": "RB", "liverpool-f-c|Kostas Tsimikas": "LB",
  "liverpool-f-c|Virgil van Dijk": "LCB", "liverpool-f-c|Ronald Araújo": "RCB",
  "liverpool-f-c|Ryan Gravenberch": "CDM", "liverpool-f-c|Alexis Mac Allister": "CM",
  "liverpool-f-c|Dominik Szoboszlai": "CAM", "liverpool-f-c|Florian Wirtz": "CAM",
  // ريال مدريد / برشلونة
  "real-madrid-cf|Kylian Mbappé": "ST", "real-madrid-cf|Vinícius Júnior": "LW",
  "real-madrid-cf|Rodrygo": "RW", "real-madrid-cf|Brahim Díaz": "RW",
  "real-madrid-cf|Jude Bellingham": "CAM", "real-madrid-cf|Federico Valverde": "CM",
  "real-madrid-cf|Aurélien Tchouaméni": "CDM", "real-madrid-cf|Eduardo Camavinga": "CDM",
  "real-madrid-cf|Arda Güler": "CAM", "real-madrid-cf|Trent Alexander-Arnold": "RB",
  "real-madrid-cf|Marc Cucurella": "LB", "real-madrid-cf|Álvaro Carreras": "LB",
  "real-madrid-cf|Éder Militão": "RCB", "real-madrid-cf|Dean Huijsen": "LCB",
  "real-madrid-cf|Ibrahima Konaté": "RCB", "real-madrid-cf|Endrick": "ST",
  "fc-barcelona|Lamine Yamal": "RW", "fc-barcelona|Raphinha": "LW",
  "fc-barcelona|Gabriel Jesus": "ST", "fc-barcelona|Pedri": "CM",
  "fc-barcelona|Frenkie de Jong": "CDM", "fc-barcelona|Dani Olmo": "CAM",
  "fc-barcelona|Fermín López": "CAM", "fc-barcelona|Jules Koundé": "RB",
  "fc-barcelona|Alejandro Balde": "LB", "fc-barcelona|João Cancelo": "RB",
  "fc-barcelona|Pau Cubarsí": "RCB", "fc-barcelona|Anthony Gordon (footballer)": "LW",
  // باريس / بايرن / دورتموند
  "paris-saint-germain-fc|Ousmane Dembélé": "ST",
  "paris-saint-germain-fc|Khvicha Kvaratskhelia": "LW",
  "paris-saint-germain-fc|Désiré Doué": "RW",
  "paris-saint-germain-fc|Achraf Hakimi": "RB",
  "paris-saint-germain-fc|Nuno Mendes (footballer, born 2002)": "LB",
  "paris-saint-germain-fc|Marquinhos": "RCB",
  "paris-saint-germain-fc|Willian Pacho": "LCB",
  "paris-saint-germain-fc|Vitinha": "CDM",
  "paris-saint-germain-fc|Fabián Ruiz": "CM",
  "paris-saint-germain-fc|João Neves": "CM",
  "fc-bayern-munich|Michael Olise": "RW", "fc-bayern-munich|Luis Díaz (footballer, born 1997)": "LW",
  "fc-bayern-munich|Jamal Musiala": "CAM", "fc-bayern-munich|Joshua Kimmich": "CDM",
  "fc-bayern-munich|Alphonso Davies": "LB", "fc-bayern-munich|Dayot Upamecano": "RCB",
  "fc-bayern-munich|Kim Min-jae (footballer)": "LCB",
  "borussia-dortmund|Serhou Guirassy": "ST", "borussia-dortmund|Julian Ryerson": "RB",
  "borussia-dortmund|Ramy Bensebaini": "LB", "borussia-dortmund|Nico Schlotterbeck": "LCB",
  // بيراميدز / الزمالك / الهلال
  "pyramids-fc|Mostafa Ziko": "RW", "pyramids-fc|Mostafa Fathi": "LW",
  "pyramids-fc|Mohamed Chibi": "RB", "pyramids-fc|Karim Hafez": "LB",
  "pyramids-fc|Mohanad Lasheen": "CDM", "pyramids-fc|Ali Gabr": "RCB",
  "zamalek-sc|Mahmoud Bentayg": "LB", "zamalek-sc|Omar Gaber": "RB",
  "zamalek-sc|Nasser Mansi": "ST", "zamalek-sc|Mahmoud Hamdy": "RCB",
  "al-hilal-sfc|Kalidou Koulibaly": "RCB", "al-hilal-sfc|Théo Hernandez": "LB",
  "al-hilal-sfc|Rúben Neves": "CDM", "al-hilal-sfc|Gabriel Martinelli": "LW",
};

type PosFamily = "GK" | "CB" | "FB" | "CDM" | "CM" | "CAM" | "WIDE" | "ST" | "WING";

function familyScores(p: Player): Partial<Record<PosFamily, number>> {
  const a = p.attrs;
  const h = p.heightCm;
  if (p.pos === "FW") {
    let st = a.finishing * 0.5 + a.shooting * 0.15 + a.positioning * 0.2
      + a.physical * 0.15 + (h - 182) * 0.7 + (a.finishing - a.crossing) * 0.4;
    let wing = a.pace * 0.3 + a.dri * 0.3 + a.crossing * 0.3 + a.shooting * 0.1
      + (182 - h) * 0.35 + (a.crossing - a.finishing) * 0.4;
    if (p.role === "st") st += 12;
    if (p.role === "wing") wing += 14;
    if (p.role === "am") { st += 5; wing += 4; }
    if (p.role === "mf" || p.role === "cm") wing += 6;
    return { ST: st, WING: wing };
  }
  if (p.pos === "DF") {
    let cb = a.defending * 0.45 + a.physical * 0.25 + a.positioning * 0.2
      + (h - 182) * 0.9 + (a.defending - a.crossing) * 0.3;
    let fb = a.pace * 0.3 + a.crossing * 0.3 + a.defending * 0.2 + a.dri * 0.2
      + (182 - h) * 0.4 + (a.crossing - a.defending) * 0.25;
    if (p.role === "cb") cb += 14;
    if (p.role === "fb") fb += 14;
    if (p.role === "dm") { fb += 7; cb += 2; }
    if (["mf", "st", "fw", "wing", "am", "cm"].includes(p.role)) fb += 11;
    return { CB: cb, FB: fb };
  }
  if (p.pos === "MF") {
    let cdm = a.defending * 0.4 + a.physical * 0.2 + a.passing * 0.2
      + a.positioning * 0.2 + (a.defending - a.shooting) * 0.3 + (h - 180) * 0.25;
    let cm = a.passing * 0.35 + a.dri * 0.2 + a.positioning * 0.2
      + a.defending * 0.1 + a.pace * 0.15;
    let cam = a.passing * 0.35 + a.dri * 0.3 + a.shooting * 0.2
      + a.positioning * 0.15 + (a.shooting - a.defending) * 0.3;
    let wide = a.pace * 0.3 + a.crossing * 0.35 + a.dri * 0.2 + a.passing * 0.15
      + (180 - h) * 0.3 + (a.crossing - a.passing) * 0.25;
    if (p.role === "dm") cdm += 14;
    if (p.role === "am") cam += 14;
    if (p.role === "cm") cm += 9;
    if (p.role === "wing" || p.role === "fb") wide += 13;
    if (p.role === "st" || p.role === "fw") cam += 12;
    if (p.role === "cb" || p.role === "df") cdm += 12;
    return { CDM: cdm, CM: cm, CAM: cam, WIDE: wide };
  }
  return { GK: 100 };
}

const FAMILY_QUOTA: Record<string, Partial<Record<PosFamily, number>>> = {
  FW: { ST: 0.4, WING: 0.6 },
  DF: { CB: 0.52, FB: 0.48 },
  MF: { CDM: 0.25, CM: 0.32, CAM: 0.2, WIDE: 0.23 },
};

/**
 * Side patterns inside a family, cycled by rating: the best winger is the
 * RW, the next the LW; centre-backs rotate RCB/LCB/CB (the middle man of
 * a back three); full-backs rotate RB/LB then the wing-back roles
 * RWB/LWB for the more attacking cover men.
 */
const SIDE_FAMILY: Partial<Record<PosFamily, ExactPosition[]>> = {
  WING: ["RW", "LW"],
  CB: ["RCB", "LCB", "CB"],
  FB: ["RB", "LB", "RWB", "LWB"],
  WIDE: ["RM", "LM"],
};

/** Assign an exact position to every player in one squad. */
function assignExactPositions(clubId: string, players: Player[]): Player[] {
  const exact = new Map<string, ExactPosition>();
  for (const group of ["GK", "DF", "MF", "FW"] as PosGroup[]) {
    const squad = players.filter((p) => p.pos === group);
    if (group === "GK") {
      for (const p of squad) exact.set(p.name, "GK");
      continue;
    }
    const quota = FAMILY_QUOTA[group] as Partial<Record<PosFamily, number>>;
    const caps = new Map<PosFamily, number>();
    for (const [fam, share] of Object.entries(quota)) {
      caps.set(fam as PosFamily, Math.max(1, Math.round(squad.length * (share ?? 0))));
    }
    let capTotal = [...caps.values()].reduce((a, b) => a + b, 0);
    while (capTotal > squad.length) {
      const fam = [...caps.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
      if (!fam) break;
      caps.set(fam, (caps.get(fam) ?? 1) - 1);
      capTotal -= 1;
    }
    while (capTotal < squad.length) {
      const fam = Object.entries(quota).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))[0]?.[0] as PosFamily;
      caps.set(fam, (caps.get(fam) ?? 0) + 1);
      capTotal += 1;
    }
    // Most confident assignments first (biggest margin between families),
    // so quota pressure only moves the genuinely ambiguous players.
    const familyOf = new Map<string, PosFamily>();
    const ranked = squad
      .map((p) => {
        const scores = familyScores(p);
        const sorted = Object.values(scores).sort((a, b) => b - a);
        return { p, scores, margin: (sorted[0] ?? 0) - (sorted[1] ?? 0) };
      })
      .sort((a, b) => b.margin - a.margin);
    for (const { p, scores } of ranked) {
      const override = EXACT_OVERRIDES[`${clubId}|${p.name}`];
      if (override) {
        exact.set(p.name, override);
        continue;
      }
      for (const [fam] of Object.entries(scores).sort((a, b) => b[1] - a[1])) {
        const f = fam as PosFamily;
        if ((caps.get(f) ?? 0) > 0) {
          familyOf.set(p.name, f);
          caps.set(f, (caps.get(f) ?? 0) - 1);
          break;
        }
      }
    }
    // Sides alternate by rating inside each side family: the best winger
    // is the RW, the next the LW, the best full-back the RB, and so on.
    for (const [fam, pattern] of Object.entries(SIDE_FAMILY)) {
      const members = squad
        .filter((p) => familyOf.get(p.name) === fam)
        .sort((a, b) => b.rating - a.rating);
      members.forEach((p, i) =>
        exact.set(p.name, pattern[i % pattern.length] as ExactPosition));
    }
    for (const p of squad) {
      if (exact.has(p.name)) continue;
      const fam = familyOf.get(p.name);
      exact.set(p.name, fam === "ST" ? "ST" : fam === "CDM" ? "CDM"
        : fam === "CAM" ? "CAM" : "CM");
    }
  }
  return players.map((p) => {
    const exactPos = exact.get(p.name) ?? "CM";
    return { ...p, exactPos, roleAr: EXACT_POS_AR[exactPos] };
  });
}

/** A player's exact position, deriving one for legacy academy saves. */
export function playerExactPos(p: Player): ExactPosition {
  if (p.exactPos) return p.exactPos;
  if (p.pos === "GK") return "GK";
  if (p.role === "st") return "ST";
  if (p.role === "wing") return "RW";
  if (p.role === "cb") return "CB";
  if (p.role === "fb") return "RB";
  if (p.role === "dm") return "CDM";
  if (p.role === "am") return "CAM";
  return p.pos === "FW" ? "ST" : p.pos === "DF" ? "CB" : "CM";
}

/** "ST · مهاجم صريح" label used across the UI. */
export function positionLabel(p: Player): string {
  const code = playerExactPos(p);
  return `${code} · ${EXACT_POS_AR[code]}`;
}

/** Near positions a player can cover well (suitability 70+), best first. */
const NEAR_POSITIONS: Record<ExactPosition, Partial<Record<SlotPosition, number>>> = {
  GK: {},
  ST: { LW: 78, RW: 78, CAM: 72, RAM: 70, LAM: 70 },
  RW: { LW: 88, RM: 90, RAM: 88, CAM: 80, ST: 76, RWB: 68 },
  LW: { RW: 88, LM: 90, LAM: 88, CAM: 80, ST: 76, LWB: 68 },
  CAM: { CM: 88, RAM: 90, LAM: 90, RCM: 87, LCM: 87, RW: 82, LW: 82, ST: 74, CDM: 66 },
  CM: { RCM: 96, LCM: 96, CDM: 88, RCDM: 86, LCDM: 86, CAM: 86, RAM: 80, LAM: 80, RM: 76, LM: 76 },
  CDM: { RCDM: 96, LCDM: 96, CM: 90, RCM: 84, LCM: 84, CB: 78, RCB: 74, LCB: 74, CAM: 64 },
  RM: { RW: 86, LM: 86, RCM: 82, RAM: 84, CAM: 76, RB: 72, RWB: 76 },
  LM: { LW: 86, RM: 86, LCM: 82, LAM: 84, CAM: 76, LB: 72, LWB: 76 },
  RB: { RWB: 92, LB: 82, RM: 78, RCB: 76, CB: 72 },
  LB: { LWB: 92, RB: 82, LM: 78, LCB: 76, CB: 72 },
  RCB: { CB: 94, LCB: 90, RB: 80, CDM: 74, RCDM: 76 },
  LCB: { CB: 94, RCB: 90, LB: 80, CDM: 74, LCDM: 76 },
  CB: { RCB: 94, LCB: 94, CDM: 76, RCDM: 74, LCDM: 74 },
  RWB: { RB: 90, RM: 86, LWB: 80, RW: 74 },
  LWB: { LB: 90, LM: 86, RWB: 80, LW: 74 },
};

const SLOT_GROUP: Record<SlotPosition, PosGroup> = {
  GK: "GK", RB: "DF", RCB: "DF", CB: "DF", LCB: "DF", LB: "DF",
  RWB: "DF", LWB: "DF", CDM: "MF", RCDM: "MF", LCDM: "MF",
  CM: "MF", RCM: "MF", LCM: "MF", CAM: "MF", RAM: "MF", LAM: "MF",
  RM: "MF", LM: "MF", RW: "FW", LW: "FW", ST: "FW",
};
const GROUP_INDEX: Record<PosGroup, number> = { GK: 0, DF: 1, MF: 2, FW: 3 };

/**
 * How well a player fits a formation slot, 0..100. 100 = his exact
 * position; near positions stay high (RW at RM, ST at LW), playing him
 * far from home (ST at RB, anyone in goal) drops off a cliff.
 */
export function positionSuitability(p: Player, slot: SlotPosition): number {
  const exact = playerExactPos(p);
  if (exact === slot) return 100;
  const near = NEAR_POSITIONS[exact][slot];
  if (near !== undefined) return near;
  const mine = GROUP_INDEX[p.pos];
  const theirs = GROUP_INDEX[SLOT_GROUP[slot]];
  if (exact === "GK" || slot === "GK") return 18;
  const distance = Math.abs(mine - theirs);
  return distance === 0 ? 66 : distance === 1 ? 50 : 34;
}

/** Rating after the out-of-position penalty for a slot. */
export function effectiveRating(p: Player, slot: SlotPosition): number {
  const suit = positionSuitability(p, slot);
  return Math.round((p.rating - (100 - suit) * 0.18) * 10) / 10;
}

/** Secondary positions worth showing on the player card. */
export function altPositions(p: Player): ExactPosition[] {
  const exact = playerExactPos(p);
  return (Object.entries(NEAR_POSITIONS[exact]) as [SlotPosition, number][])
    .filter(([code, suit]) => suit >= 80 && code in EXACT_POS_AR)
    .sort((a, b) => b[1] - a[1])
    .map(([code]) => code as ExactPosition)
    .slice(0, 3);
}

export const LEAGUES: League[] = DATA.leagues.map((league) => ({
  ...league,
  clubs: league.clubs.map((club) => ({
    ...club,
    players: assignExactPositions(club.id, club.players),
  })),
}));
export const ALL_CLUBS: Club[] = LEAGUES.flatMap((l) => l.clubs);

export function clubById(id: string | null | undefined): Club | null {
  if (!id) return null;
  return ALL_CLUBS.find((c) => c.id === id) ?? null;
}

export function leagueOf(club: Club): League | null {
  return LEAGUES.find((l) => l.id === club.leagueId) ?? null;
}

// ---------------------------------------------------------------- formations
export interface Slot {
  key: string;
  /** Exact position code of this slot (ST/RW/LW/RB/CDM/...). */
  code: SlotPosition;
  label: string; // Arabic label, derived from the code
  group: PosGroup;
  x: number; // 0..100 across the pitch (RTL page: x is visual left->right in pitch coords)
  y: number; // 0..100, 0 = own goal (bottom), 100 = opponent goal (top)
}

export interface Formation {
  id: string;
  name: string;
  desc: string;
  slots: Slot[];
  /** Coin price to unlock; absent = free from the start. */
  cost?: number;
}

function s(key: string, code: SlotPosition, group: PosGroup, x: number, y: number): Slot {
  return { key, code, label: SLOT_POS_AR[code], group, x, y };
}
const GK = s("gk", "GK", "GK", 50, 10);
const back4 = [
  s("lb", "LB", "DF", 14, 24), s("lcb", "LCB", "DF", 38, 18),
  s("rcb", "RCB", "DF", 62, 18), s("rb", "RB", "DF", 86, 24),
];
const back3 = [
  s("lcb", "LCB", "DF", 26, 18), s("cb", "CB", "DF", 50, 15),
  s("rcb", "RCB", "DF", 74, 18),
];
const front3 = [
  s("lw", "LW", "FW", 16, 72), s("st", "ST", "FW", 50, 80),
  s("rw", "RW", "FW", 84, 72),
];
const front2 = [
  s("lst", "ST", "FW", 36, 78), s("rst", "ST", "FW", 64, 78),
];

export const FORMATIONS: Formation[] = [
  {
    id: "433", name: "4-3-3", desc: "توازن وهجوم على الأطراف: LW وST وRW صريحين",
    slots: [GK, ...back4,
      s("lcm", "LCM", "MF", 30, 44), s("cm", "CDM", "MF", 50, 38), s("rcm", "RCM", "MF", 70, 44),
      ...front3],
  },
  {
    id: "442", name: "4-4-2", desc: "الكلاسيكية: خطان متوازيان ومهاجمان ST",
    slots: [GK, ...back4,
      s("lm", "LM", "MF", 14, 50), s("lcm", "LCM", "MF", 38, 44), s("rcm", "RCM", "MF", 62, 44), s("rm", "RM", "MF", 86, 50),
      ...front2],
  },
  {
    id: "4231", name: "4-2-3-1", desc: "ارتكاز مزدوج وصانع لعب CAM خلف الـST",
    slots: [GK, ...back4,
      s("ldm", "LCDM", "MF", 36, 38), s("rdm", "RCDM", "MF", 64, 38),
      s("lam", "LW", "MF", 16, 60), s("cam", "CAM", "MF", 50, 58), s("ram", "RW", "MF", 84, 60),
      s("st", "ST", "FW", 50, 80)],
  },
  {
    id: "352", name: "3-5-2", desc: "ثلاثة في الخلف وظهيرا جناح LWB وRWB وسيطرة على الوسط",
    slots: [GK, ...back3,
      s("lwb", "LWB", "MF", 10, 44), s("lcm", "LCM", "MF", 32, 42), s("cm", "CDM", "MF", 50, 36), s("rcm", "RCM", "MF", 68, 42), s("rwb", "RWB", "MF", 90, 44),
      ...front2],
  },
  {
    id: "343", name: "3-4-3", desc: "هجومية: LW وST وRW وضغط من الأمام", cost: 300,
    slots: [GK, ...back3,
      s("lm", "LM", "MF", 12, 46), s("lcm", "LCM", "MF", 38, 42), s("rcm", "RCM", "MF", 62, 42), s("rm", "RM", "MF", 88, 46),
      ...front3],
  },
  {
    id: "532", name: "5-3-2", desc: "حصن دفاعي بخمسة في الخلف ومرتدات بمهاجمين",
    slots: [GK,
      s("lwb", "LWB", "DF", 10, 28), s("lcb", "LCB", "DF", 30, 18), s("cb", "CB", "DF", 50, 15), s("rcb", "RCB", "DF", 70, 18), s("rwb", "RWB", "DF", 90, 28),
      s("lcm", "LCM", "MF", 30, 44), s("cm", "CDM", "MF", 50, 40), s("rcm", "RCM", "MF", 70, 44),
      ...front2],
  },
  {
    id: "4141", name: "4-1-4-1", desc: "ارتكاز CDM وحيد وخط وسط عريض متماسك", cost: 220,
    slots: [GK, ...back4,
      s("dm", "CDM", "MF", 50, 34),
      s("lm", "LM", "MF", 14, 54), s("lcm", "LCM", "MF", 38, 50), s("rcm", "RCM", "MF", 62, 50), s("rm", "RM", "MF", 86, 54),
      s("st", "ST", "FW", 50, 80)],
  },
  {
    id: "442d", name: "4-4-2 ماسة", desc: "ماسة في الوسط: CDM وCAM ومهاجمان", cost: 260,
    slots: [GK, ...back4,
      s("dm", "CDM", "MF", 50, 34), s("lcm", "LM", "MF", 28, 48), s("rcm", "RM", "MF", 72, 48), s("cam", "CAM", "MF", 50, 60),
      ...front2],
  },
];

export function formationById(id: string): Formation {
  return FORMATIONS.find((f) => f.id === id) ?? (FORMATIONS[0] as Formation);
}

// ------------------------------------------------------------------- tactics
export interface Tactics {
  mentality: number; // -2 دفاعي جداً .. +2 هجومي جداً
  pressing: number; // 0..2 منخفض/متوسط/عالي
  tempo: number; // 0..2
  passing: number; // 0 قصير, 1 متوازن, 2 مباشر/طويل
  line: number; // 0 منخفض, 1 متوسط, 2 عالي
  width: number; // 0 ضيق, 1 متوازن, 2 واسع
}

export const DEFAULT_TACTICS: Tactics = {
  mentality: 0, pressing: 1, tempo: 1, passing: 1, line: 1, width: 1,
};

// ------------------------------------------- captain & set-piece takers
export type SetPieceKind =
  | "captain" | "penalty" | "freeKickFar" | "freeKickNear" | "corners";

/**
 * The manager's fixed choices: captain, penalty taker, far free-kick
 * taker, near free-kick taker and corner taker. "" = let the game pick
 * the best man for the job. Names are player names in the current squad.
 */
export interface SetPieceRoles {
  captain: string;
  penalty: string;
  freeKickFar: string;
  freeKickNear: string;
  corners: string;
}

export const DEFAULT_SET_PIECE_ROLES: SetPieceRoles = {
  captain: "", penalty: "", freeKickFar: "", freeKickNear: "", corners: "",
};

export const SET_PIECE_INFO: {
  kind: SetPieceKind; label: string; icon: string; hint: string;
}[] = [
  { kind: "captain", label: "الكابتن", icon: "©️", hint: "قائد الفريق في الملعب: قيادته بترفع روح الفريق وتقلل البطاقات" },
  { kind: "penalty", label: "منفذ ركلات الجزاء", icon: "🎯", hint: "المنفذ الثابت لأي ركلة جزاء، وبيبدأ ركلات الترجيح" },
  { kind: "freeKickNear", label: "منفذ الأخطاء القريبة", icon: "🦵", hint: "الأخطاء القريبة من منطقة الجزاء: تسديد مباشر على المرمى" },
  { kind: "freeKickFar", label: "منفذ الأخطاء البعيدة", icon: "🚀", hint: "الأخطاء البعيدة: تسديد قوي أو رفع داخل المنطقة" },
  { kind: "corners", label: "منفذ الركنيات", icon: "🚩", hint: "بيرفع كل ركنية، وجودة عرضيته بتفرق في فرص الرأسيات" },
];

/** How good a player is at a set-piece job (also leadership for captain). */
export function setPieceScore(p: Player, kind: SetPieceKind): number {
  const a = p.attrs;
  switch (kind) {
    case "captain": {
      const ageBonus = Math.max(0, Math.min(p.age ?? 27, 34) - 24) * 0.45;
      return Math.round(p.rating * 0.5 + a.positioning * 0.3 + a.physical * 0.2 + ageBonus);
    }
    case "penalty":
      return Math.round(a.finishing * 0.55 + a.shooting * 0.3 + a.positioning * 0.15);
    case "freeKickNear":
      return Math.round(a.shooting * 0.45 + a.passing * 0.3 + a.dri * 0.25);
    case "freeKickFar":
      return Math.round(a.shooting * 0.55 + a.passing * 0.25 + a.crossing * 0.2);
    case "corners":
      return Math.round(a.crossing * 0.6 + a.passing * 0.4);
  }
}

/** Best man for a job among a pool (takers are outfielders; captain anyone). */
export function bestSetPieceTaker(
  players: Player[], kind: SetPieceKind,
): Player | null {
  const pool = kind === "captain" ? players : players.filter((p) => p.pos !== "GK");
  const candidates = pool.length > 0 ? pool : players;
  return [...candidates].sort(
    (a, b) => setPieceScore(b, kind) - setPieceScore(a, kind) || b.rating - a.rating,
  )[0] ?? null;
}

/** Auto-pick every role from the starting XI. */
export function autoSetPieceRoles(
  club: Club, lineup: Record<string, string>,
): SetPieceRoles {
  const xi = Object.values(lineup)
    .map((name) => playerByName(club, name))
    .filter((p): p is Player => p !== null);
  const pool = xi.length > 0 ? xi : club.players;
  return {
    captain: bestSetPieceTaker(pool, "captain")?.name ?? "",
    penalty: bestSetPieceTaker(pool, "penalty")?.name ?? "",
    freeKickFar: bestSetPieceTaker(pool, "freeKickFar")?.name ?? "",
    freeKickNear: bestSetPieceTaker(pool, "freeKickNear")?.name ?? "",
    corners: bestSetPieceTaker(pool, "corners")?.name ?? "",
  };
}

/**
 * Fill empty/invalid choices (player left the club, old save) with the
 * auto-pick, keeping every valid fixed choice exactly as the manager set it.
 */
export function resolveSetPieceRoles(
  club: Club, lineup: Record<string, string>,
  roles: Partial<SetPieceRoles> | null | undefined,
): SetPieceRoles {
  const auto = autoSetPieceRoles(club, lineup);
  const keep = (name: string | undefined, fallback: string) =>
    name && playerByName(club, name) ? name : fallback;
  return {
    captain: keep(roles?.captain, auto.captain),
    penalty: keep(roles?.penalty, auto.penalty),
    freeKickFar: keep(roles?.freeKickFar, auto.freeKickFar),
    freeKickNear: keep(roles?.freeKickNear, auto.freeKickNear),
    corners: keep(roles?.corners, auto.corners),
  };
}

export interface TacticPreset {
  id: string;
  name: string;
  desc: string;
  formationId: string;
  tactics: Tactics;
  /** Coin price to unlock; absent = free from the start. */
  cost?: number;
}

export const TACTIC_PRESETS: TacticPreset[] = [
  { id: "balanced", name: "متوازن", desc: "لعب منظم بدون مخاطرة زائدة", formationId: "433",
    tactics: { mentality: 0, pressing: 1, tempo: 1, passing: 1, line: 1, width: 1 } },
  { id: "gegenpress", name: "ضغط عالي", desc: "خنق الخصم في ملعبه واسترجاع سريع للكرة", formationId: "433", cost: 380,
    tactics: { mentality: 2, pressing: 2, tempo: 2, passing: 0, line: 2, width: 1 } },
  { id: "tikitaka", name: "تيكي تاكا", desc: "استحواذ وتمرير قصير وصبر حتى الثغرة", formationId: "433", cost: 380,
    tactics: { mentality: 1, pressing: 1, tempo: 0, passing: 0, line: 2, width: 2 } },
  { id: "counter", name: "هجمات مرتدة", desc: "تراجع منظم وانطلاق خاطف عند قطع الكرة", formationId: "442",
    tactics: { mentality: -1, pressing: 0, tempo: 2, passing: 2, line: 0, width: 1 } },
  { id: "bus", name: "ركن الباص", desc: "دفاع صلب بخمسة في الخلف وحماية النتيجة", formationId: "532",
    tactics: { mentality: -2, pressing: 0, tempo: 0, passing: 2, line: 0, width: 0 } },
  { id: "wings", name: "لعب على الأطراف", desc: "عرض الملعب وعرضيات على المهاجمين", formationId: "352", cost: 260,
    tactics: { mentality: 1, pressing: 1, tempo: 1, passing: 1, line: 1, width: 2 } },
  { id: "direct", name: "كرات طويلة", desc: "تجاوز الوسط واللعب على المهاجم المحطة", formationId: "442",
    tactics: { mentality: 0, pressing: 1, tempo: 2, passing: 2, line: 1, width: 0 } },
  { id: "allout", name: "هجوم شامل", desc: "كل شيء للأمام.. مخاطرة قصوى", formationId: "343", cost: 500,
    tactics: { mentality: 2, pressing: 2, tempo: 2, passing: 1, line: 2, width: 2 } },
];

// --------------------------------------------------------------- competitions
export interface Competition {
  id: string;
  nameAr: string;
  desc: string;
  intensity: number; // multiplies chance/card rates a touch
}

export const COMPETITIONS: Competition[] = [
  { id: "league", nameAr: "مباراة دوري", desc: "ثلاث نقاط على المحك", intensity: 1 },
  { id: "cup", nameAr: "مباراة كأس", desc: "خروج المغلوب.. لا مجال للتعويض", intensity: 1.08 },
  { id: "continental", nameAr: "مباراة قارية", desc: "أجواء أوروبية/أفريقية مشتعلة", intensity: 1.12 },
  { id: "friendly", nameAr: "مباراة ودية", desc: "تجربة خطط بدون ضغط", intensity: 0.9 },
];

// ------------------------------------------------------------------- lineup
/**
 * Best XI for a formation: every slot/player pair is scored by the
 * player's effective rating in that exact position (rating minus the
 * out-of-position penalty), and the best pairs lock in first — so the
 * ST goes to the striker, RW/LW to the wingers, RB/LB to the full-backs.
 */
export function autoLineup(club: Club, formation: Formation): Record<string, string> {
  return bestAssignment(club.players, formation.slots);
}

/** Greedy best pairing of players to slots by effective rating. */
export function bestAssignment(
  players: Player[], slots: Slot[],
): Record<string, string> {
  const pairs: { slotKey: string; name: string; score: number }[] = [];
  for (const slot of slots) {
    for (const p of players) {
      const suit = positionSuitability(p, slot.code);
      pairs.push({
        slotKey: slot.key, name: p.name,
        score: effectiveRating(p, slot.code) + (suit === 100 ? 2 : 0),
      });
    }
  }
  pairs.sort((a, b) => b.score - a.score);
  const usedSlots = new Set<string>();
  const usedPlayers = new Set<string>();
  const lineup: Record<string, string> = {};
  for (const pair of pairs) {
    if (usedSlots.has(pair.slotKey) || usedPlayers.has(pair.name)) continue;
    lineup[pair.slotKey] = pair.name;
    usedSlots.add(pair.slotKey);
    usedPlayers.add(pair.name);
    if (usedSlots.size === slots.length) break;
  }
  return lineup;
}

export function playerByName(club: Club, name: string | undefined): Player | null {
  if (!name) return null;
  return club.players.find((p) => p.name === name) ?? null;
}

/** Bench = squad members not in the XI, best first (max 9 shown). */
export function benchPlayers(club: Club, lineup: Record<string, string>): Player[] {
  const inXi = new Set(Object.values(lineup));
  return club.players
    .filter((p) => !inXi.has(p.name))
    .sort((a, b) => b.rating - a.rating)
    .slice(0, 9);
}
