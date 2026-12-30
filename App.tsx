import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiResponse } from "./api";
import { SiteFooter } from "./pages";
import logoUrl from "./logo.webp";
import {
  ALL_CLUBS, ATTR_AR, COMPETITIONS, DEFAULT_SET_PIECE_ROLES, DEFAULT_TACTICS,
  EXACT_POS_AR, EXACT_POS_ORDER, FORMATIONS, LEAGUES, SEASON, SET_PIECE_INFO,
  TACTIC_PRESETS, altPositions, autoLineup, benchPlayers, bestAssignment,
  clubById, effectiveRating, formationById, leagueFormatInfo, leagueOf, playerByName,
  playerExactPos, positionLabel, positionSuitability, resolveSetPieceRoles,
  setPieceScore,
  type Club, type Formation, type Player, type SetPieceKind,
  type SetPieceRoles, type Tactics,
} from "./data";
import {
  PAUSED_PHASES, applySub, captainOf, createMatch, setUserFormation, setUserRoles, setUserTactics,
  startNextPeriod, stepMinute, stepShootoutKick, subsLimit, teamOverall,
  type MatchEvent, type MatchState, type Side
} from "./engine";
import { LivePitch } from "./LivePitch";
import { CareerCompletionModal } from "./completion";
import {
  applyRound, createSeason, leagueTable, myFixture, myPosition,
  resultFromMatch, roundFixtures, sanitizeLineup, seasonFinished,
  simulatedTable, topScorers, unavailableNames, zoneTable,
  type SeasonState,
} from "./season";
import {
  BOARD_PERSONALITY_AR, CONSUMABLES, CONTINENTS, COSMETICS, COUNTRIES, CUP_STAGES, STORE_BOOSTS,
  DAILY_ALL_DONE_BONUS, DAILY_ALL_DONE_ID, TRAINING_BOOST_CAP,
  TRAINING_DAYS_PER_MATCH, TRAINING_STYLES, dailyTaskState, localDateKey,
  recordDailyProgress, recordDailyWinStreak, trainingStyle,
  cupStageCount, cupStageLabel, divisionChain, divisionIndex,
  FACILITY_INFO, FACILITY_MAX, LICENSES, MAX_CONTRACT_SEASONS, NOTIFICATION_CAP, NOTIFICATION_ICON,
  PRESS_CAP, RENEWAL_RAISE, ROLE_AR, STAFF_INFO, STAFF_MAX,
  academyProspect, addNotification, addPress, advanceSeasonYear, applyClubMatchIncome,
  applyTrophyPrize, askingPrice, clubEconomyOf, ensureClubEconomy, signSponsor,
  sponsorOffers, stadiumCapacity, ticketQuote,
  baseWageM, boardMoodLabel, budgetOf, buyerTargetsPlayer, contractOffer,
  countryOf, cupDate, cupStageRound, currencyOf,
  CWC_STAGE_LABELS, cwcMatchDate, cwcWindowLabel, derbyOf,
  defaultCareer, effectiveClubs, ensureBoard, evaluatePlayerTerms,
  expiringPlayers, facilitiesOf, facilityUpgradeCost, fmtDate,
  fmtMoney, freeAgentPlayers, initialBudget, initialFacilities,
  licenseByLevel, makeBoardPromise, marketValue, maybeAiFreeSigning,
  maybeAiTransfer, movePlayer,
  deserializeCareer, ensureCareerCompletion, estimateCompletedSeasons, isCareerCompleteLocked,
  expireManagerOffers, leagueRounds, managerAttractiveness,
  managerWindowKey, maybeManagerOffer, negotiateManagerOffer,
  normalizeContractTerms, pendingManagerOffers,
  objectiveMet, playerAcceptsMove, playerDemand, playerUpgradeCost,
  PLAYER_MAX_RATING, pruneCareerData, pushLog,
  qualificationsFor, serializeCareer,
  recordTransfer, renewalBlockReason, requiredLicense, roundMoney,
  releaseClauseCoins, requiredPopularity, roundDate, salaryCap,
  seasonCalendar, seasonLabel,
  sellerResponse, setPlayerContract, simulateBracketTie, staffCost, wageBillM,
  windowAt,
  type BracketTie, type CareerState, type CupRun, type FacilityId,
  type IncomingOffer, type ManagerOffer, type PlayerTerms,
  type SeasonAwardsSnapshot, type SquadRole,
  type NotificationKind, type StaffId, type StoreBoostId, type TrainingStyleId
} from "./career";
import {
  aiManagerName, awardLineText, computeSeasonAwards,
  managerAwardLineText,
} from "./awards";
import {
  applyContinentalResult, clubWorldCupField, createClubWorldCupRun,
  createContinentalRun, createPlayoffRun, nextFixture, nextMatchKind,
  runStatusLabel, runTable, simulatedChampion,
} from "./continental";
import {
  isSoundMuted, onSoundMutedChange, playGoalAgainst, playGoalFor,
  playTrophy, playWhistle, setSoundMuted, unlockAudio,
} from "./sound";

/** Real milliseconds per simulated minute, by speed setting. */
const MINUTE_MS: Record<number, number> = { 1: 1250, 2: 625, 4: 300 };

type Screen = "home" | "friendly" | "setup" | "tactics" | "match" | "history" | "season" | "profile" | "store" | "countries" | "club" | "contract" | "notifications" | "press" | "tutorial";

/** This manager's registration state, as the server resolved it. */
type AccountInfo = ApiResponse<typeof api, "getState">["account"];

/** Full-screen celebration/alert shown the moment a big event happens. */
interface SplashItem {
  kind: "goal" | "penalty" | "yellow" | "red";
  /** True when the event belongs to the manager's team (goal sound). */
  mine: boolean;
  player: string;
  club: Club;
  minute: string;
  subtitle: string;
  homeName: string;
  awayName: string;
  homeGoals: number;
  awayGoals: number;
}

/** Full-screen trophy celebration (cup win / league title / early clinch). */
interface Celebration {
  title: string;
  subtitle: string;
  club: Club;
  coins: number;
  /** Trophy prize money added to the club budget (league currency M). */
  budgetPrizeM?: number;
}

const SPLASH_MS: Record<SplashItem["kind"], number> = {
  goal: 2800, penalty: 2200, yellow: 2200, red: 2600,
};

/** Pick the splash-worthy events out of one simulated minute, in order
 *  (a penalty splash plays before the goal splash that follows it). */
function splashesFromEvents(events: MatchEvent[], match: MatchState): SplashItem[] {
  const out: SplashItem[] = [];
  for (const ev of events) {
    if (ev.side === "none") continue;
    // shootout kicks are not match goals; they already play out in the ticker
    if (ev.displayMinute.includes("ترجيح")) continue;
    const club = ev.side === "home" ? match.home.club : match.away.club;
    const base = {
      mine: ev.side === match.userSide,
      player: ev.player ?? "", club, minute: ev.displayMinute,
      homeName: match.home.club.nameAr, awayName: match.away.club.nameAr,
      homeGoals: match.home.goals, awayGoals: match.away.goals,
    };
    if (ev.type === "goal") {
      out.push({ ...base, kind: "goal", subtitle: ev.text.includes("من ركلة جزاء") ? "من ركلة جزاء" : "" });
    } else if (ev.type === "penalty") {
      out.push({ ...base, kind: "penalty", subtitle: "" });
    } else if (ev.type === "card") {
      out.push({ ...base, kind: "yellow", subtitle: "" });
    } else if (ev.type === "red") {
      out.push({
        ...base, kind: "red",
        subtitle: ev.text.includes("ثانية") ? "إنذار ثانٍ.. طرد!" : "طرد مباشر!",
      });
    }
  }
  return out;
}

interface SavedSetup {
  myClubId: string;
  formationId: string;
  lineup: Record<string, string>;
  tactics: Tactics;
  setPieceRoles?: SetPieceRoles;
  presetId: string;
  opponentId: string;
  competitionId: string;
  venue: "home" | "away";
}

const MENTALITY_AR = ["دفاعي جداً", "دفاعي", "متوازن", "هجومي", "هجومي جداً"];
const LEVEL_AR = ["منخفض", "متوسط", "عالي"];
const PASSING_AR = ["قصير", "متوازن", "مباشر"];
const LINE_AR = ["منخفض", "متوسط", "عالي"];
const WIDTH_AR = ["ضيق", "متوازن", "واسع"];

export function App() {
  const queryClient = useQueryClient();
  const stateQuery = useQuery({ queryKey: ["state"], queryFn: () => api.getState({}) });

  const [screen, setScreen] = useState<Screen>("home");
  const [leagueTab, setLeagueTab] = useState<string>("egypt");
  const [myClubId, setMyClubId] = useState<string | null>(null);
  const [formationId, setFormationId] = useState("433");
  const [lineup, setLineup] = useState<Record<string, string>>({});
  const [tactics, setTactics] = useState<Tactics>(DEFAULT_TACTICS);
  const [setPieceRoles, setSetPieceRoles] = useState<SetPieceRoles>(DEFAULT_SET_PIECE_ROLES);
  const [presetId, setPresetId] = useState("balanced");
  const [opponentId, setOpponentId] = useState<string | null>(null);
  const [competitionId, setCompetitionId] = useState("league");
  const [venue, setVenue] = useState<"home" | "away">("home");
  const [pickerSlot, setPickerSlot] = useState<string | null>(null);
  const [season, setSeasonState] = useState<SeasonState | null>(null);
  const seasonRef = useRef<SeasonState | null>(null);
  const setSeason = (next: SeasonState | null) => {
    seasonRef.current = next;
    setSeasonState(next);
  };
  const [career, setCareer] = useState<CareerState>(() => defaultCareer());
  const careerRef = useRef(career);
  careerRef.current = career;
  const [contractClubId, setContractClubId] = useState<string | null>(null);
  const [managerOfferId, setManagerOfferId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [celebration, setCelebration] = useState<Celebration | null>(null);
  const [showCompletion, setShowCompletion] = useState(false);
  const [completionRankPending, setCompletionRankPending] = useState(false);
  const completionClaimRef = useRef(false);
  const [ballonSplash, setBallonSplash] = useState<SeasonAwardsSnapshot | null>(null);
  const cupMatchRef = useRef<string | null>(null);
  const seasonMatchRef = useRef(false);
  const seasonAppliedRef = useRef(false);
  /** True when the manager skipped straight to the result (no coins). */
  const skippedRef = useRef(false);
  /** Pre-match snapshot so a drawn/lost match can be replayed for
   *  5 coins with the old result fully rolled back. */
  const preMatchRef = useRef<{
    career: CareerState;
    season: SeasonState | null;
    overrides?: Parameters<typeof startMatch>[0];
  } | null>(null);
  /** Starting setup of the current match (familiarity tracking). */
  const matchSetupRef = useRef<{
    formationId: string; tactics: Tactics; starters: string[];
  } | null>(null);
  const lastHistoryIdRef = useRef<number | null>(null);
  const matchRecordTokenRef = useRef(0);
  const replayingRef = useRef(false);
  const restoredRef = useRef(false);
  // Debounced save queue: a long career's JSON is ~1.5MB, so coalesce
  // bursts of updates into one trailing write instead of sending the
  // whole save on every tap (a big part of the renewal lag).
  // Keep objects until the trailing flush: serializing a multi-MB
  // advanced career on every tap was a visible source of lag.
  const pendingCareerSaveRef = useRef<CareerState | null>(null);
  const pendingSeasonSaveRef = useRef<SeasonState | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  // Guests (not signed in with Google) play
  // session-only: their taps must never write into anyone's save.
  const canSaveRef = useRef(false);
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);
  const account: AccountInfo | null = stateQuery.data?.account ?? null;

  // Every screen starts at the top, like moving between app pages.
  useEffect(() => { document.querySelector("[data-app-scroll]")?.scrollTo({ top: 0 }); }, [screen]);

  // Daily tasks + login reward roll over at local midnight even while
  // the game stays open: re-render once a minute so the new day shows.
  const [, setMinuteTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setMinuteTick((t) => t + 1), 60000);
    return () => window.clearInterval(id);
  }, []);

  const eff = useMemo(() => effectiveClubs(career), [career]);
  const resolveClub = (id: string | null | undefined): Club | null =>
    (id ? eff.byId.get(id) ?? clubById(id) : null);
  const myClub = resolveClub(myClubId);
  const opponent = resolveClub(opponentId);
  const contractClub = career.contract ? resolveClub(career.contract.clubId) : null;
  const formation = formationById(formationId);
  // Hard stop: a career with 30 completed seasons is finished. The
  // completion screen is forced open and cannot be closed or bypassed;
  // only sharing or starting a brand-new career is possible. A fresh
  // career keeps the historical completion record without being locked.
  const careerLocked = isCareerCompleteLocked(career);

  const saveSetupMutation = useMutation({
    mutationFn: async (setupJson: string) =>
      canSaveRef.current ? await api.saveSetup({ setupJson }) : { ok: false },
    onError: () => {},
  });
  const deleteHistoryItemMutation = useMutation({
    mutationFn: async (id: number) => {
      if (!canSaveRef.current || id <= 0) return { ok: true };
      const result = await api.deleteHistoryItem({ id });
      if (!result.ok) throw new Error("delete history failed");
      return result;
    },
    retry: 2,
    onError: () => {},
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["state"] }),
  });
  const recordMutation = useMutation({
    mutationFn: async (args: Parameters<typeof api.recordMatch>[0] & {
      recordToken: number;
    }) => {
      const { recordToken: _recordToken, ...recordArgs } = args;
      return canSaveRef.current ? await api.recordMatch(recordArgs) : { id: 0 };
    },
    onSuccess: (data, variables) => {
      if (data.id <= 0) return;
      // The player may replay before this insert returns. In that case
      // the cancelled result must be deleted as soon as its id arrives,
      // not left in history or attached to the replayed match.
      if (variables.recordToken !== matchRecordTokenRef.current) {
        deleteHistoryItemMutation.mutate(data.id);
      } else {
        lastHistoryIdRef.current = data.id;
      }
    },
    onError: () => {},
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["state"] }),
  });
  const clearHistoryMutation = useMutation({
    mutationFn: async () =>
      canSaveRef.current ? await api.clearHistory({}) : { ok: false },
    onError: () => {},
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["state"] }),
  });
  const saveSeasonMutation = useMutation({
    mutationFn: async (seasonJson: string) =>
      canSaveRef.current ? await api.saveSeason({ seasonJson }) : { ok: false },
    onError: () => showNotice("⚠️ حصلت مشكلة في حفظ الموسم، تقدمك لسه موجود هنا وهيتحفظ مع أول حركة جاية."),
  });
  const saveCareerMutation = useMutation({
    mutationFn: async (careerJson: string) =>
      canSaveRef.current ? await api.saveCareer({ careerJson }) : { ok: false },
    onError: () => showNotice("⚠️ حصلت مشكلة في حفظ مسيرتك، تقدمك لسه موجود هنا وهيتحفظ مع أول حركة جاية."),
  });
  const clearSeasonMutation = useMutation({
    mutationFn: async () =>
      canSaveRef.current ? await api.clearSeason({}) : { ok: false },
    onError: () => {},
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["state"] }),
  });
  const saveUsernameMutation = useMutation({
    mutationFn: (args: Parameters<typeof api.saveUsername>[0]) =>
      api.saveUsername(args),
    onError: () => {},
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["state"] }),
  });
  const markTutorialSeenMutation = useMutation({
    mutationFn: () => api.markTutorialSeen({}),
    onError: () => {},
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["state"] }),
  });

  function flushPendingSaves() {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (pendingCareerSaveRef.current !== null) {
      saveCareerMutation.mutate(serializeCareer(pendingCareerSaveRef.current));
      pendingCareerSaveRef.current = null;
    }
    if (pendingSeasonSaveRef.current !== null) {
      saveSeasonMutation.mutate(JSON.stringify(pendingSeasonSaveRef.current));
      pendingSeasonSaveRef.current = null;
    }
  }

  function queueSave() {
    if (saveTimerRef.current !== null) return;
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      flushPendingSaves();
    }, 600);
  }

  // Never lose the trailing save when the app is backgrounded/closed.
  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === "hidden") flushPendingSaves();
    };
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", flushPendingSaves);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", flushPendingSaves);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function persistSeason(next: SeasonState) {
    setSeason(next);
    pendingSeasonSaveRef.current = next;
    queueSave();
  }

  function persistCareer(next: CareerState) {
    careerRef.current = next;
    setCareer(next);
    pendingCareerSaveRef.current = next;
    queueSave();
  }

  /** Mutate a draft copy of the career and persist it. */
  function updateCareer(mutator: (draft: CareerState) => void) {
    const draft = structuredClone(careerRef.current);
    mutator(draft);
    persistCareer(draft);
  }

  /** Redeem a gift code. The current career is saved first, then the
   *  Supabase RPC atomically records the redemption and adds the coins
   *  to the saved career, so the reward cannot be lost or doubled. */
  async function redeemGiftCode(code: string): Promise<{
    ok: boolean; message: string;
  }> {
    if (!canSaveRef.current) {
      return {
        ok: false,
        message: "سجل دخولك بجوجل الأول عشان تستبدل كود الهدية وتحفظ مكافأتك على حسابك.",
      };
    }
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pendingSeason = pendingSeasonSaveRef.current;
    pendingCareerSaveRef.current = null;
    pendingSeasonSaveRef.current = null;
    try {
      if (pendingSeason !== null) {
        await api.saveSeason({ seasonJson: JSON.stringify(pendingSeason) });
      }
      await api.saveCareer({
        careerJson: serializeCareer(careerRef.current),
      });
    } catch {
      return {
        ok: false,
        message: "مش قادرين نحفظ مسيرتك دلوقتي، فما استبدلناش الكود. جرب تاني بعد شوية.",
      };
    }
    const result = await api.redeemGiftCode({ code });
    if (result.status !== "ok" || !result.rewardAmount) {
      return { ok: false, message: result.message };
    }
    updateCareer((d) => {
      d.coins = result.coinsBalance ?? d.coins + result.rewardAmount!;
      pushLog(d, `استبدلت كود هدية وحصلت على ${result.rewardAmount} كوين.`);
    });
    flushPendingSaves();
    showNotice(result.message);
    return { ok: true, message: result.message };
  }

  interface NewUnavailable {
    name: string; note: string; clubId: string;
    roundsLeft: number; reason: "suspension" | "injury";
    severity?: "minor" | "medium" | "serious" | "long";
  }

  /** Players who became unavailable in a round, across every club. */
  function diffUnavailable(
    before: SeasonState["unavailable"], after: SeasonState["unavailable"],
  ): NewUnavailable[] {
    const out: NewUnavailable[] = [];
    for (const [clubId, byPlayer] of Object.entries(after)) {
      for (const [name, info] of Object.entries(byPlayer)) {
        if (!before[clubId]?.[name]) {
          out.push({
            name, note: info.note, clubId,
            roundsLeft: info.roundsLeft, reason: info.reason,
            severity: info.severity,
          });
        }
      }
    }
    return out;
  }

  /** Roll an injury like the season engine does (for cup matches). */
  function rollInjury(medicalLevel: number, age: number) {
    const roll = Math.random();
    let severity: NewUnavailable["severity"];
    let base: number;
    let typeAr: string;
    if (roll < 0.52) {
      severity = "minor"; base = 1 + Math.floor(Math.random() * 2);
      typeAr = "شد عضلي";
    } else if (roll < 0.82) {
      severity = "medium"; base = 3 + Math.floor(Math.random() * 3);
      typeAr = "تمزق عضلي";
    } else if (roll < 0.96) {
      severity = "serious"; base = 6 + Math.floor(Math.random() * 5);
      typeAr = "إصابة في الركبة";
    } else {
      severity = "long"; base = 12 + Math.floor(Math.random() * 9);
      typeAr = "قطع في الرباط الصليبي";
    }
    if (age >= 33) base = Math.round(base * 1.3);
    const roundsLeft = Math.max(1, Math.round(base * (1 - (medicalLevel - 1) * 0.07)));
    return {
      severity, roundsLeft,
      note: `إصابة: ${typeAr} · غياب ${roundsLeft} ${roundsLeft === 1 ? "جولة" : "جولات"}`,
    };
  }

  /**
   * Cup injuries carry into the league: add them to the season's
   * unavailable list and return them for notifications/recovery dips.
   */
  function applyCupInjuries(
    match: MatchState, myClubId: string, oppClubId: string,
  ): NewUnavailable[] {
    const currentSeason = seasonRef.current;
    if (!currentSeason || currentSeason.myClubId !== myClubId
      || seasonFinished(currentSeason)) return [];
    const injured = match.events.filter((e) => e.type === "injury" && e.player);
    if (injured.length === 0) return [];
    const next: SeasonState = JSON.parse(JSON.stringify(currentSeason)) as SeasonState;
    const out: NewUnavailable[] = [];
    for (const ev of injured) {
      const clubId = ev.side === match.userSide ? myClubId : oppClubId;
      const club = resolveClub(clubId);
      const player = club?.players.find((x) => x.name === ev.player);
      const medical = clubId === myClubId
        ? facilitiesOf(careerRef.current, club as Club).medical : 1;
      const rolled = rollInjury(medical, player?.age ?? 27);
      const byPlayer = next.unavailable[clubId] ?? {};
      const existing = byPlayer[ev.player as string];
      if (!existing || rolled.roundsLeft > existing.roundsLeft) {
        byPlayer[ev.player as string] = {
          reason: "injury", roundsLeft: rolled.roundsLeft,
          note: rolled.note, severity: rolled.severity,
        };
      }
      next.unavailable[clubId] = byPlayer;
      out.push({
        name: ev.player as string, note: rolled.note, clubId,
        roundsLeft: rolled.roundsLeft, reason: "injury",
        severity: rolled.severity,
      });
    }
    persistSeason(next);
    return out;
  }

  /** Club ids currently in a division (promotion/relegation aware). */
  function leagueClubIds(leagueId: string, state: CareerState = careerRef.current): string[] {
    const members = state.divisionMembers?.[leagueId];
    if (members && members.length >= 4) return members;
    return LEAGUES.find((l) => l.id === leagueId)?.clubs.map((c) => c.id) ?? [];
  }

  /** Effective clubs of a division, in data order. */
  function clubsOfLeague(leagueId: string): Club[] {
    return leagueClubIds(leagueId)
      .map((id) => resolveClub(id))
      .filter((c): c is Club => c !== null);
  }

  function createSeasonFor(club: Club) {
    return createSeason(club.leagueId, club.id, leagueClubIds(club.leagueId));
  }

  function showNotice(text: string) {
    setNotice(text);
    window.setTimeout(() => setNotice((n) => (n === text ? null : n)), 5200);
  }

  /** Let the UI paint a "working" notice before a heavy season
   *  transition runs, so renewal/signing never feels frozen. */
  function deferHeavy(label: string, fn: () => void) {
    showNotice(label);
    window.requestAnimationFrame(() => {
      window.setTimeout(fn, 30);
    });
  }

  /** Returns true (and forces the completion screen) when the active
   *  career has already completed 30 seasons, blocking season 31. */
  function blockIfCareerComplete(): boolean {
    if (!isCareerCompleteLocked(careerRef.current)) return false;
    updateCareer((d) => { ensureCareerCompletion(d); });
    setShowCompletion(true);
    setCelebration(null);
    setBallonSplash(null);
    return true;
  }

  const formationOwned = (f: Formation) =>
    !f.cost || career.ownedFormations.includes(f.id);
  const presetOwned = (presetId: string) => {
    const preset = TACTIC_PRESETS.find((x) => x.id === presetId);
    return !preset?.cost || career.ownedPresets.includes(presetId);
  };

  function buyFormation(f: Formation): boolean {
    if (formationOwned(f)) return true;
    if (career.coins < (f.cost ?? 0)) {
      showNotice(`محتاج ${f.cost} كوين لفتح خطة ${f.name}، معاك ${career.coins} بس. العب ماتشات وحقق مهام عشان تجمع كوين.`);
      return false;
    }
    updateCareer((d) => {
      d.coins -= f.cost ?? 0;
      d.ownedFormations.push(f.id);
      pushLog(d, `اشتريت خطة ${f.name} بـ${f.cost} كوين.`);
    });
    showNotice(`فتحت خطة ${f.name}! 🪙`);
    return true;
  }

  function buyPreset(presetId: string): boolean {
    const preset = TACTIC_PRESETS.find((x) => x.id === presetId);
    if (!preset) return false;
    if (presetOwned(presetId)) return true;
    if (career.coins < (preset.cost ?? 0)) {
      showNotice(`محتاج ${preset.cost} كوين لفتح تكتيك ${preset.name}، معاك ${career.coins} بس.`);
      return false;
    }
    updateCareer((d) => {
      d.coins -= preset.cost ?? 0;
      d.ownedPresets.push(preset.id);
      pushLog(d, `اشتريت تكتيك ${preset.name} بـ${preset.cost} كوين.`);
    });
    showNotice(`فتحت تكتيك ${preset.name}! 🪙`);
    return true;
  }

  // Restore saved setup once.
  useEffect(() => {
    if (restoredRef.current || !stateQuery.data) return;
    restoredRef.current = true;
    canSaveRef.current = stateQuery.data.account.canSave;
    let restoredCareer = defaultCareer();
    if (stateQuery.data.careerJson) {
      try {
        const parsed = deserializeCareer(stateQuery.data.careerJson);
        if (parsed.version === 1) {
          restoredCareer = { ...defaultCareer(), ...parsed };
          restoredCareer.staff = { ...defaultCareer().staff, ...(parsed.staff ?? {}) };
          restoredCareer.notifications = (parsed.notifications ?? [])
            .slice(0, NOTIFICATION_CAP);
          restoredCareer.press = (parsed.press ?? []).slice(0, PRESS_CAP);
          restoredCareer.divisionMembers = parsed.divisionMembers ?? {};
          restoredCareer.ownedCosmetics = parsed.ownedCosmetics ?? [];
          // Player contracts / world systems migration: contracts start
          // fresh from the current season so nobody walks out on load.
          const isNewWorld = parsed.playerContracts === undefined;
          restoredCareer.playerContracts = parsed.playerContracts ?? {};
          restoredCareer.contractsEpochYear = parsed.contractsEpochYear
            ?? restoredCareer.seasonYear;
          restoredCareer.transferLog = parsed.transferLog ?? [];
          restoredCareer.pendingFreeTransfers = parsed.pendingFreeTransfers ?? [];
          // Manager profile keeps manager awards only; older saves also
          // stored player awards (top scorer, best player...) — drop them.
          restoredCareer.awards = (parsed.awards ?? [])
            .filter((a) => a.title.includes("مدرب"));
          restoredCareer.pendingAwards = parsed.pendingAwards ?? null;
          restoredCareer.lastAwards = parsed.lastAwards ?? null;
          restoredCareer.lastBallonYear = parsed.lastBallonYear ?? null;
          restoredCareer.boards = parsed.boards ?? {};
          if (restoredCareer.contract) {
            const contractClub = clubById(restoredCareer.contract.clubId);
            if (contractClub) ensureBoard(restoredCareer, contractClub);
          }
          restoredCareer.formDip = parsed.formDip ?? {};
          restoredCareer.fitness = parsed.fitness ?? {};
          restoredCareer.storeBoosts = parsed.storeBoosts ?? {};
          restoredCareer.clubEconomy = parsed.clubEconomy ?? {};
          restoredCareer.playerUpgrades = parsed.playerUpgrades ?? {};
          restoredCareer.trainingDaysLeft = Math.max(0, Math.min(
            TRAINING_DAYS_PER_MATCH, parsed.trainingDaysLeft ?? TRAINING_DAYS_PER_MATCH));
          restoredCareer.trainingBoost = Math.max(0, Math.min(
            TRAINING_BOOST_CAP, parsed.trainingBoost ?? 0));
          restoredCareer.dailyTasks = parsed.dailyTasks ?? null;
          restoredCareer.tacticalFamiliarity = parsed.tacticalFamiliarity ?? null;
          restoredCareer.recentForm = parsed.recentForm ?? [];
          // Older low-division contracts could carry negative salary /
          // bonus / objective rewards (formula floor bug); clamp them
          // to small positive values so the board never "rewards" -3.
          if (restoredCareer.contract) {
            const ct = restoredCareer.contract;
            ct.salaryCoins = Math.max(8, ct.salaryCoins);
            ct.bonusCoins = Math.max(6, ct.bonusCoins);
            ct.penaltyCoins = Math.max(4, ct.penaltyCoins);
            ct.objectives = (ct.objectives ?? []).map((o) => ({
              ...o, rewardCoins: Math.max(2, o.rewardCoins),
            }));
          }
          if (restoredCareer.renewal) {
            const rn = restoredCareer.renewal;
            rn.salaryCoins = Math.max(8, rn.salaryCoins);
            rn.bonusCoins = Math.max(6, rn.bonusCoins);
            rn.penaltyCoins = Math.max(4, rn.penaltyCoins);
            rn.objectives = (rn.objectives ?? []).map((o) => ({
              ...o, rewardCoins: Math.max(2, o.rewardCoins),
            }));
          }
          restoredCareer.managerOffers = parsed.managerOffers ?? [];
          restoredCareer.managerOfferWindow = parsed.managerOfferWindow ?? null;
          restoredCareer.currentRound = parsed.currentRound ?? 1;
          restoredCareer.lastMonthlyAwardKey = parsed.lastMonthlyAwardKey ?? null;
          restoredCareer.lastSeasonPerformance = parsed.lastSeasonPerformance ?? null;
          restoredCareer.completedSeasons = parsed.completedSeasons
            ?? estimateCompletedSeasons(restoredCareer);
          restoredCareer.completion = parsed.completion ?? null;
          ensureCareerCompletion(restoredCareer);
          restoredCareer.youth = (parsed.youth ?? []).map((y) => ({
            ...y, createdYear: y.createdYear ?? restoredCareer.seasonYear,
          }));
          if (isNewWorld && restoredCareer.contract) {
            addNotification(restoredCareer, "system",
              "نظام عقود اللاعبين وصل 📝",
              "من النهاردة كل لاعب له عقد وراتب ودور وتاريخ انتهاء. اللي عقده يخلص ومتجددش هيمشي مجاناً، وكل انتقال في اللعبة بيتحفظ مهما غيرت النادي. راجع خانة عقود اللاعبين في إدارة النادي.",
              null);
          }
          // Migrate old cup runs into the unified calendar shape. A
          // domestic cup that has not started yet is dropped and
          // re-drawn as ONE unified cup for every division of the
          // country (preliminaries for the lower divisions, top flight
          // in at the round of 32); a cup already under way finishes
          // under its old bracket.
          restoredCareer.cupRuns = (parsed.cupRuns ?? [])
            .filter((run) => !(run.kind === "cup" && !run.stageLabels
              && (run.results ?? []).length === 0 && run.status === "alive"))
            .map((run) => {
            const kind = run.kind
              ?? (countryOf(run.leagueId)?.competitions.find((c) => c.id === run.compId)?.kind === "continental"
                ? "continental" : "cup");
            return {
              ...run, kind,
              // Club World Cup waits for its summer window (14 Jun–13 Jul).
              scheduledRound: run.format === "cwc"
                ? 999
                : run.scheduledRound ?? cupStageRound(kind, run.stage),
              venue: run.venue ?? "home",
              results: run.results ?? [],
            };
          });
          // Realism repair: a contract extended past any real-world length
          // (or salary) is pulled back to believable terms, once.
          const corrected = normalizeContractTerms(restoredCareer);
          if (corrected) {
            pushLog(restoredCareer, `الإدارة راجعت عقدك وظبطته على شروط واقعية: ${corrected}`);
            addNotification(restoredCareer, "contract",
              "عقدك اتظبط على شروط واقعية ✍️",
              `مراجعة من الإدارة: ${corrected} من هنا ورايح التجديد بيتم لما يبقى في العقد موسمين أو أقل، وأقصى مدة ${MAX_CONTRACT_SEASONS} مواسم.`,
              null);
          }
        }
      } catch {
        // ignore corrupt career save
      }
    }
    let restoredSeason: SeasonState | null = null;
    if (stateQuery.data.seasonJson) {
      try {
        const savedSeason = JSON.parse(stateQuery.data.seasonJson) as SeasonState;
        if (savedSeason.version === 1 && clubById(savedSeason.myClubId)
          && Array.isArray(savedSeason.fixtures)) {
          restoredSeason = savedSeason;
          setSeason(savedSeason);
        }
      } catch {
        // ignore corrupt season save
      }
    }
    pruneCareerData(restoredCareer);
    if (restoredCareer.qualified.length > 0
      && !restoredCareer.qualifiedClubId) {
      restoredCareer.qualifiedClubId = restoredCareer.contract?.clubId ?? null;
    }
    // Repair a contract/season club mismatch. This happened when a huge
    // career save was rejected at signing time: the season moved to the
    // new club but the contract (and its continental qualification)
    // stayed with the old one, so a fourth-division club inherited the
    // old club's Confederation Cup and the league looked restarted.
    // The saved setup club breaks the tie for which side is real.
    let setupClubId: string | null = null;
    try {
      setupClubId = stateQuery.data.setupJson
        ? (JSON.parse(stateQuery.data.setupJson) as SavedSetup).myClubId
        : null;
    } catch { /* ignore */ }
    if (restoredSeason && restoredCareer.contract
      && restoredCareer.contract.clubId !== restoredSeason.myClubId) {
      const seasonClub = clubById(restoredSeason.myClubId);
      const contractClub = clubById(restoredCareer.contract.clubId);
      if (seasonClub && contractClub && setupClubId === contractClub.id) {
        // Contract is real; the season save is the stale one. Rebuild
        // the contract club's season at the same round, never round 1.
        const eff = effectiveClubs(restoredCareer);
        const club = eff.byId.get(contractClub.id) ?? contractClub;
        let created = createSeason(
          club.leagueId, club.id, leagueClubIds(club.leagueId, restoredCareer),
        );
        if (created && !seasonFinished(restoredSeason)) {
          let guard = 0;
          while (created.currentRound < restoredSeason.currentRound
            && !seasonFinished(created) && guard < 60) {
            created = applyRound(created, null, {
              resolve: (id) => eff.byId.get(id) ?? clubById(id),
            });
            guard += 1;
          }
        }
        if (created) {
          restoredSeason = created;
          persistSeason(created);
          addNotification(restoredCareer, "system",
            "تم إصلاح حفظ الموسم 🔧",
            `لقينا تعارض بين عقدك مع ${contractClub.nameAr} والموسم المحفوظ، فظبطنا الموسم على ناديك الحالي من الجولة ${created.currentRound} من غير ما نرجعك لأول الموسم.`,
            null);
        }
      } else if (seasonClub && contractClub) {
        // Season is real (you already moved and played): attach the
        // contract to the season club and drop the old club's
        // qualification and cup runs from your calendar.
        const offer = contractOffer(seasonClub, restoredCareer.popularity);
        restoredCareer.contract = {
          clubId: seasonClub.id, leagueId: seasonClub.leagueId,
          seasonsTotal: 1, seasonsLeft: 1,
          salaryCoins: offer.salaryCoins, bonusCoins: offer.bonusCoins,
          penaltyCoins: offer.penaltyCoins, objectives: offer.objectives,
          signedYear: restoredCareer.seasonYear, evaluatedYear: null,
          status: "active",
        };
        restoredCareer.renewal = null;
        restoredCareer.qualified = [];
        restoredCareer.qualifiedClubId = null;
        restoredCareer.cupRuns = restoredCareer.cupRuns
          .filter((r) => r.clubId === seasonClub.id);
        restoredCareer.offersIn = [];
        if (!restoredCareer.facilities[seasonClub.id]) {
          restoredCareer.facilities[seasonClub.id]
            = initialFacilities(seasonClub);
        }
        if (restoredCareer.budgets[seasonClub.id] === undefined) {
          restoredCareer.budgets[seasonClub.id] = initialBudget(seasonClub);
        }
        ensureBoard(restoredCareer, seasonClub);
        pushLog(restoredCareer,
          `تم إصلاح الحفظ: عقدك بقى مع ${seasonClub.nameAr} والموسم مكمل من الجولة ${restoredSeason.currentRound}.`);
        addNotification(restoredCareer, "system",
          "تم إصلاح حفظ مسيرتك 🔧",
          `كان فيه تعارض: عقدك لسه باسم ${contractClub.nameAr} وبطولاته القارية ظهرت في جدول ${seasonClub.nameAr}. ظبطنا العقد على ${seasonClub.nameAr}، وشلنا بطولات ${contractClub.nameAr} القارية من جدولك، والموسم مكمل معاك من الجولة ${restoredSeason.currentRound} بنفس النتائج والترتيب.`,
          null);
      }
    }
    if (restoredSeason) {
      restoredCareer.currentRound = restoredSeason.currentRound;
    }
    // Legacy season without a contract: put the manager under contract with
    // that club so the career systems attach to the season in progress.
    if (restoredSeason && !restoredCareer.contract) {
      const club = clubById(restoredSeason.myClubId);
      if (club) {
        const offer = contractOffer(club, restoredCareer.popularity);
        restoredCareer.contract = {
          clubId: club.id, leagueId: club.leagueId,
          seasonsTotal: 1, seasonsLeft: 1,
          salaryCoins: offer.salaryCoins, bonusCoins: offer.bonusCoins,
          penaltyCoins: offer.penaltyCoins, objectives: offer.objectives,
          signedYear: restoredCareer.seasonYear, evaluatedYear: null,
          status: "active",
        };
        if (!restoredCareer.facilities[club.id]) {
          restoredCareer.facilities[club.id] = initialFacilities(club);
        }
        if (restoredCareer.budgets[club.id] === undefined) {
          restoredCareer.budgets[club.id] = initialBudget(club);
        }
        pushLog(restoredCareer, `وقعت عقداً مع ${club.nameAr} لموسم واحد.`);
      }
    }
    // Unified calendar: make sure the domestic cup (and any continental
    // competition qualified for) is scheduled inside the season.
    if (restoredSeason && restoredCareer.contract
      && restoredCareer.contract.clubId === restoredSeason.myClubId
      && !seasonFinished(restoredSeason)) {
      const club = clubById(restoredSeason.myClubId);
      if (club) scheduleCupRuns(restoredCareer, club, restoredSeason.currentRound);
    }
    // Manager poaching offers: expire any whose window has closed, and
    // if a window is open right now and his reputation/results earn it,
    // a bigger club may call (first sight of this window only, so
    // reloading the game can't farm offers).
    if (restoredCareer.contract) {
      const club = clubById(restoredCareer.contract.clubId);
      const date = !restoredSeason
        ? new Date(restoredCareer.seasonYear, 6, 20)
        : seasonFinished(restoredSeason)
          ? new Date(restoredCareer.seasonYear + 1, 5, 15)
          : new Date(roundDate(restoredCareer.seasonYear, restoredSeason.currentRound).getTime() - 3 * 86400000);
      const win = windowAt(date, restoredCareer.seasonYear, restoredSeason?.totalRounds ?? 38);
      expireManagerOffers(restoredCareer,
        win ? managerWindowKey(restoredCareer.seasonYear, win) : null);
      if (club && win && restoredSeason && !seasonFinished(restoredSeason)) {
        maybeManagerOffer(restoredCareer, {
          window: win,
          round: restoredSeason.currentRound,
          position: myPosition(restoredSeason),
          clubCount: leagueTable(restoredSeason).length,
          currentClub: club,
          onlyFirstSight: true,
        });
      }
    }
    persistCareer(restoredCareer);
    const raw = stateQuery.data.setupJson;
    if (!raw) return;
    try {
      const saved = JSON.parse(raw) as SavedSetup;
      const club = effectiveClubs(restoredCareer).byId.get(saved.myClubId)
        ?? clubById(saved.myClubId);
      if (!club) return;
      setMyClubId(club.id);
      setLeagueTab(club.leagueId);
      const f = formationById(saved.formationId);
      setFormationId(f.id);
      const validLineup: Record<string, string> = {};
      for (const slot of f.slots) {
        const name = saved.lineup[slot.key];
        validLineup[slot.key] =
          name && playerByName(club, name) ? name : (autoLineup(club, f)[slot.key] ?? "");
      }
      setLineup(validLineup);
      setTactics({ ...DEFAULT_TACTICS, ...saved.tactics });
      setSetPieceRoles(resolveSetPieceRoles(club, validLineup, saved.setPieceRoles));
      setPresetId(saved.presetId ?? "balanced");
      if (clubById(saved.opponentId) && saved.opponentId !== club.id) {
        setOpponentId(saved.opponentId);
      }
      setCompetitionId(saved.competitionId ?? "league");
      setVenue(saved.venue === "away" ? "away" : "home");
    } catch {
      // ignore corrupt save
    }
  }, [stateQuery.data]);

  function persistSetup(overrides: Partial<SavedSetup> = {}) {
    if (!myClubId) return;
    const setup: SavedSetup = {
      myClubId, formationId, lineup, tactics, setPieceRoles, presetId,
      opponentId: opponentId ?? "", competitionId, venue, ...overrides,
    };
    saveSetupMutation.mutate(JSON.stringify(setup));
  }

  // Lineup/tactics edits (tactics tab, setup, in-match) save themselves.
  useEffect(() => {
    if (!myClubId || !restoredRef.current) return;
    const id = window.setTimeout(() => persistSetup(), 700);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myClubId, formationId, lineup, tactics, presetId, setPieceRoles]);

  function chooseClub(baseClub: Club) {
    const club = resolveClub(baseClub.id) ?? baseClub;
    const f = formationById(formationId);
    const xi = autoLineup(club, f);
    const roles = resolveSetPieceRoles(club, xi, DEFAULT_SET_PIECE_ROLES);
    setMyClubId(club.id);
    setLineup(xi);
    setSetPieceRoles(roles);
    if (opponentId === club.id) setOpponentId(null);
    setScreen("setup");
    saveSetupMutation.mutate(JSON.stringify({
      myClubId: club.id, formationId, lineup: xi, tactics, setPieceRoles: roles, presetId,
      opponentId: opponentId === club.id ? "" : (opponentId ?? ""),
      competitionId, venue,
    } satisfies SavedSetup));
  }

  function pickFriendlyOpponent(baseClub: Club) {
    const club = resolveClub(baseClub.id) ?? baseClub;
    setOpponentId(club.id);
    persistSetup({ opponentId: club.id });
    setScreen("setup");
  }

  function changeFormation(id: string) {
    if (!myClub) return;
    const f = formationById(id);
    if (!buyFormation(f)) return;
    // Keep the current XI where possible, remapped by exact-position fit
    // (ST stays ST, RW/LW stay wide), then fill gaps from the squad.
    const current = Object.values(lineup)
      .map((n) => playerByName(myClub, n))
      .filter((p): p is Player => p !== null);
    const next = bestAssignment(current, f.slots);
    const emptySlots = f.slots.filter((slot) => !next[slot.key]);
    if (emptySlots.length > 0) {
      const used = new Set(Object.values(next));
      const spare = myClub.players.filter((p) => !used.has(p.name));
      Object.assign(next, bestAssignment(spare, emptySlots));
    }
    setFormationId(id);
    setLineup(next);
  }

  function applyPreset(presetIdNext: string) {
    const preset = TACTIC_PRESETS.find((p) => p.id === presetIdNext);
    if (!preset) return;
    if (!buyPreset(preset.id)) return;
    setPresetId(preset.id);
    setTactics(preset.tactics);
    if (preset.formationId !== formationId) {
      const f = formationById(preset.formationId);
      if (formationOwned(f)) changeFormation(preset.formationId);
      else showNotice(`تكتيك ${preset.name} اتفعل، لكن خطته ${f.name} لسه مقفولة (${f.cost} كوين).`);
    }
  }

  function assignPlayer(slotKey: string, playerName: string) {
    setLineup((prev) => {
      const next = { ...prev };
      const existingSlot = Object.keys(next).find((k) => next[k] === playerName);
      if (existingSlot && existingSlot !== slotKey) {
        next[existingSlot] = next[slotKey] ?? "";
      }
      next[slotKey] = playerName;
      return next;
    });
    setPickerSlot(null);
  }

  // ------------------------------------------------------------ match state
  const matchRef = useRef<MatchState | null>(null);
  const [, setMatchTick] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1); // 1 | 2 | 4
  const [showSubs, setShowSubs] = useState(false);
  const [showMatchTactics, setShowMatchTactics] = useState(false);
  const recordedRef = useRef(false);
  const match = matchRef.current;

  // Event splashes: queue big events, show each full-screen, then resume.
  const [splashQueue, setSplashQueueState] = useState<SplashItem[]>([]);
  const [splashShown, setSplashShown] = useState(false);
  const splashQueueRef = useRef<SplashItem[]>([]);
  const splashDelayRef = useRef<number | null>(null);
  const resumeAfterSplashRef = useRef(false);

  function setSplashQueue(queue: SplashItem[]) {
    splashQueueRef.current = queue;
    setSplashQueueState(queue);
  }
  function clearSplashes() {
    if (splashDelayRef.current !== null) {
      window.clearTimeout(splashDelayRef.current);
      splashDelayRef.current = null;
    }
    setSplashQueue([]);
    setSplashShown(false);
    resumeAfterSplashRef.current = false;
  }
  function finishSplashes() {
    setSplashShown(false);
    const m = matchRef.current;
    if (!m || PAUSED_PHASES.includes(m.phase) || m.phase === "full" || !resumeAfterSplashRef.current) {
      setPlaying(false);
    } else {
      setPlaying(true);
    }
    resumeAfterSplashRef.current = false;
  }
  function advanceSplash() {
    const next = splashQueueRef.current.slice(1);
    setSplashQueue(next);
    if (next.length === 0) finishSplashes();
  }
  function queueSplashes(items: SplashItem[], minuteMs: number) {
    if (items.length === 0) return;
    resumeAfterSplashRef.current = true;
    setSplashQueue([...splashQueueRef.current, ...items]);
    // Let the ball animation reach the net / the foul spot first.
    if (splashDelayRef.current === null && !splashShown) {
      splashDelayRef.current = window.setTimeout(() => {
        splashDelayRef.current = null;
        setSplashShown(true);
      }, Math.round(minuteMs * 0.8));
    }
  }

  // Auto-advance each splash after its moment on screen (+ a buzz on phones).
  const currentSplash = splashShown ? splashQueue[0] : undefined;
  useEffect(() => {
    if (!currentSplash) return;
    // Match sounds: whistle for cards/penalties, crowd joy or sadness
    // for goals depending on whose net it hit.
    if (currentSplash.kind === "goal") {
      if (currentSplash.mine) playGoalFor();
      else playGoalAgainst();
    } else {
      playWhistle(currentSplash.kind);
    }
    try {
      navigator.vibrate?.(
        currentSplash.kind === "goal" ? [70, 40, 130]
        : currentSplash.kind === "red" ? [160]
        : currentSplash.kind === "penalty" ? [60, 40, 60]
        : [50],
      );
    } catch { /* vibration is a bonus, never a blocker */ }
    const id = window.setTimeout(advanceSplash, SPLASH_MS[currentSplash.kind]);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSplash]);

  /** Chance multiplier from the assistant coach + morale session +
   *  readiness banked in the training days before this match. */
  function managerBoost(): number {
    const c = careerRef.current;
    return (1 + (c.staff?.assistant ?? 0) * 0.007)
      * (c.moraleMatches > 0 ? 1.03 : 1)
      * (1 + Math.min(TRAINING_BOOST_CAP, c.trainingBoost ?? 0) / 100);
  }

  /**
   * How hard whoever faces the manager plays. Base competitiveness is
   * always on; on top of it opponents study a fixed formation/tactics/
   * core XI (the longer it stays unchanged, the better they read it)
   * and raise their game against a manager on a winning streak. The
   * only way to reset the familiarity part is to actually change the
   * setup or rotate the team.
   */
  function opponentBoost(): number {
    const c = careerRef.current;
    const familiarity = Math.min(0.09, (c.tacticalFamiliarity?.streak ?? 0) * 0.018);
    let winStreak = 0;
    for (let i = (c.recentForm ?? []).length - 1; i >= 0; i -= 1) {
      if (c.recentForm[i] === "W") winStreak += 1;
      else break;
    }
    const formBoost = winStreak >= 2 ? Math.min(0.04, (winStreak - 1) * 0.015) : 0;
    return Math.min(1.20, 1.07 + familiarity + formBoost);
  }

  /** The opponent coach usually picks a plan that counters yours. */
  function counterPreset(userTactics: Tactics, oppTier: number, myTier: number) {
    const byId = (id: string) =>
      TACTIC_PRESETS.find((p) => p.id === id) as (typeof TACTIC_PRESETS)[number];
    let counter: (typeof TACTIC_PRESETS)[number];
    if (userTactics.mentality >= 1 && userTactics.line >= 1) {
      counter = byId(oppTier <= myTier - 6 ? "bus" : "counter");
    } else if (userTactics.passing === 0) {
      counter = byId("gegenpress"); // press the short passing
    } else if (userTactics.mentality <= -1) {
      counter = byId(userTactics.width === 0 ? "wings" : "tikitaka");
    } else if (userTactics.pressing === 2 && userTactics.tempo === 2) {
      counter = byId("direct"); // bypass the press
    } else if (userTactics.width === 0) {
      counter = byId("wings");
    } else {
      counter = byId(["gegenpress", "wings", "balanced"][Math.floor(Math.random() * 3)] as string);
    }
    return Math.random() < 0.72
      ? counter
      : TACTIC_PRESETS[Math.floor(Math.random() * TACTIC_PRESETS.length)] as (typeof TACTIC_PRESETS)[number];
  }

  function startMatch(overrides?: {
    opponentClub: Club;
    venue: "home" | "away";
    lineup: Record<string, string>;
    competitionName: string;
    seasonMatch: boolean;
    cupCompId?: string;
    knockout?: boolean;
    /** Decider match: level aggregate after 90' goes to extra time. */
    decider?: boolean;
    /** First-leg score (my club perspective handled by caller venue). */
    aggregateFirstLeg?: { home: number; away: number } | null;
    compKind?: "cup" | "continental";
  }) {
    if (blockIfCareerComplete()) return;
    const opp = overrides?.opponentClub ?? opponent;
    const matchVenue = overrides?.venue ?? venue;
    const myLineup = overrides?.lineup ?? lineup;
    if (!myClub || !opp) return;
    unlockAudio();
    persistSetup();
    const currentSeason = seasonRef.current;
    // Snapshot for the 5-coin replay button (draw/loss rollback).
    // seasonRef (not the render closure) is essential on a replay:
    // persistSeason has just restored the pre-match season in the same
    // tick, while `season` still points at the cancelled result. Using
    // the closure made the second replay restore the first result.
    preMatchRef.current = {
      career: structuredClone(careerRef.current),
      season: currentSeason ? structuredClone(currentSeason) : null,
      overrides,
    };
    matchRecordTokenRef.current += 1;
    matchSetupRef.current = {
      formationId, tactics: { ...tactics },
      starters: Object.values(myLineup).filter(Boolean),
    };
    skippedRef.current = false;
    lastHistoryIdRef.current = null;
    const oppPreset = counterPreset(tactics, opp.tier, myClub.tier);
    const oppFormation = formationById(
      Math.random() < 0.6
        ? oppPreset.formationId
        : ["433", "442", "4231", "352", "343"][Math.floor(Math.random() * 5)] as string,
    );
    // In a season, the opponent also misses suspended/injured players.
    const oppUnavailable = overrides?.seasonMatch && currentSeason
      ? unavailableNames(currentSeason, opp.id)
      : new Set<string>();
    const oppLineup = sanitizeLineup(
      opp, oppFormation, autoLineup(opp, oppFormation), oppUnavailable,
    );
    const baseCompetition = COMPETITIONS.find((c) => c.id === competitionId) ?? COMPETITIONS[0]!;
    const derbyName = derbyOf(myClub.id, opp.id);
    const isDecider = overrides?.decider ?? overrides?.knockout ?? false;
    const competition = overrides?.competitionName
      ? {
          ...baseCompetition,
          id: isDecider ? (overrides.compKind ?? "cup") : "league",
          intensity: (overrides.compKind === "continental" ? 1.12
            : overrides.compKind === "cup" || overrides.knockout ? 1.08
            : baseCompetition.intensity)
            * (derbyName ? 1.18 : 1),
          nameAr: derbyName
            ? `🔥 ${derbyName} · ${overrides.competitionName}`
            : overrides.competitionName,
        }
      : derbyName
        ? {
            ...baseCompetition, intensity: baseCompetition.intensity * 1.18,
            nameAr: `🔥 ${derbyName} · ${baseCompetition.nameAr}`,
          }
        : baseCompetition;
    const userSide: Side = matchVenue === "home" ? "home" : "away";
    const myUnavailable = overrides?.seasonMatch && currentSeason
      ? unavailableNames(currentSeason, myClub.id)
      : new Set<string>();
    const myBench = benchPlayers(myClub, myLineup)
      .filter((p) => !myUnavailable.has(p.name))
      .map((p) => p.name);
    const oppBench = benchPlayers(opp, oppLineup)
      .filter((p) => !oppUnavailable.has(p.name))
      .map((p) => p.name);
    matchRef.current = createMatch({
      homeClub: matchVenue === "home" ? myClub : opp,
      homeFormation: matchVenue === "home" ? formation : oppFormation,
      homeTactics: matchVenue === "home" ? tactics : oppPreset.tactics,
      homeLineup: matchVenue === "home" ? myLineup : oppLineup,
      homeBench: matchVenue === "home" ? myBench : oppBench,
      awayClub: matchVenue === "home" ? opp : myClub,
      awayFormation: matchVenue === "home" ? oppFormation : formation,
      awayTactics: matchVenue === "home" ? oppPreset.tactics : tactics,
      awayLineup: matchVenue === "home" ? oppLineup : myLineup,
      awayBench: matchVenue === "home" ? oppBench : myBench,
      userSide, competition,
      aggregateFirstLeg: overrides?.aggregateFirstLeg ?? null,
      homeRoles: matchVenue === "home"
        ? resolveSetPieceRoles(myClub, myLineup, setPieceRoles) : undefined,
      awayRoles: matchVenue === "away"
        ? resolveSetPieceRoles(myClub, myLineup, setPieceRoles) : undefined,
      // Facilities edge: a bigger stadium lifts home games, a better
      // hospital keeps the squad fit. Staff + morale lift the manager's
      // team home or away.
      homeBoost: (matchVenue === "home"
        ? 1 + (facilitiesOf(careerRef.current, myClub).stadium - 2) * 0.012
        : 1) * (matchVenue === "home" ? managerBoost() : opponentBoost())
        * (derbyName ? 1.025 : 1),
      awayBoost: matchVenue === "away" ? managerBoost() : opponentBoost(),
      homeInjuryFactor: matchVenue === "home"
        ? 1 - facilitiesOf(careerRef.current, myClub).medical * 0.09
        : 1,
      awayInjuryFactor: matchVenue === "away"
        ? 1 - facilitiesOf(careerRef.current, myClub).medical * 0.09
        : 1,
    });
    recordedRef.current = false;
    cupMatchRef.current = overrides?.cupCompId ?? null;
    seasonMatchRef.current = overrides?.seasonMatch ?? false;
    seasonAppliedRef.current = false;
    clearSplashes();
    setShowSubs(false);
    setShowMatchTactics(false);
    setScreen("match");
    setPlaying(true);
    setMatchTick((t) => t + 1);
  }

  useEffect(() => {
    if (!playing || screen !== "match") return;
    const ms = MINUTE_MS[speed] ?? 1250;
    const id = window.setInterval(() => {
      const m = matchRef.current;
      if (!m) return;
      // A splash is celebrating: hold the simulation until it finishes.
      if (splashQueueRef.current.length > 0) return;
      if (PAUSED_PHASES.includes(m.phase) || m.phase === "full") {
        setPlaying(false);
        return;
      }
      // Penalty shootout plays out kick by kick.
      const minuteEvents = m.phase === "shootout"
        ? stepShootoutKick(m)
        : stepMinute(m);
      setMatchTick((t) => t + 1);
      const splashes = splashesFromEvents(minuteEvents, m);
      if (splashes.length > 0) {
        queueSplashes(splashes, ms);
      } else {
        const phaseAfter: string = m.phase;
        if (PAUSED_PHASES.includes(phaseAfter as typeof m.phase) || phaseAfter === "full") {
          setPlaying(false);
        }
      }
    }, ms);
    return () => window.clearInterval(id);
  }, [playing, speed, screen]);

  // Record finished match once.
  useEffect(() => {
    const m = matchRef.current;
    if (!m || m.phase !== "full" || recordedRef.current || !myClub || !opponent) return;
    recordedRef.current = true;
    const mine = m.userSide === "home" ? m.home : m.away;
    const theirs = m.userSide === "home" ? m.away : m.home;
    const scorers = [
      ...mine.scorers.map((s) => `${s.name} ${s.minute}'${s.penalty ? " (جزاء)" : ""}`),
      ...theirs.scorers.map((s) => `${s.name} ${s.minute}'${s.penalty ? " (جزاء)" : ""} (${opponent.nameAr})`),
    ];
    recordMutation.mutate({
      recordToken: matchRecordTokenRef.current,
      myClubId: myClub.id,
      myClubName: myClub.nameAr,
      opponentName: opponent.nameAr,
      competition: m.competition.nameAr,
      myGoals: mine.goals,
      opponentGoals: theirs.goals,
      scorers,
    });
    // Season match: bank the result, simulate the rest of the round,
    // update table/scorers/suspensions and save the season.
    let nextSeason: SeasonState | null = null;
    let newUnavailable: NewUnavailable[] = [];
    const currentSeason = seasonRef.current;
    if (seasonMatchRef.current && currentSeason && !seasonAppliedRef.current) {
      seasonAppliedRef.current = true;
      const before = JSON.parse(JSON.stringify(currentSeason.unavailable)) as SeasonState["unavailable"];
      nextSeason = applyRound(currentSeason, resultFromMatch(m), {
        resolve: resolveClub,
        medicalLevel: facilitiesOf(careerRef.current, myClub).medical,
      });
      newUnavailable = diffUnavailable(before, nextSeason.unavailable);
      persistSeason(nextSeason);
    } else if (cupMatchRef.current) {
      newUnavailable = applyCupInjuries(m, myClub.id, opponent.id);
    }
    bankMatchCareer({
      gf: mine.goals, ga: theirs.goals,
      kind: seasonMatchRef.current ? "season" : cupMatchRef.current ? "cup" : "friendly",
      cupCompId: cupMatchRef.current,
      cupWon: m.shootout ? m.shootout.winner === m.userSide : mine.goals > theirs.goals,
      shootoutScore: m.shootout
        ? (m.userSide === "home"
          ? `${m.shootout.home}-${m.shootout.away}`
          : `${m.shootout.away}-${m.shootout.home}`)
        : null,
      wasHome: m.userSide === "home",
      opponentId: opponent.id,
      opponentName: opponent.nameAr,
      opponentTier: opponent.tier,
      competitionName: m.competition.nameAr,
      myScorers: mine.scorers.map((x) => x.name),
      newUnavailable,
      nextSeason,
      skipped: skippedRef.current,
      participants: [
        ...Object.entries(mine.minutes).map(([name, minutes]) => ({
          clubId: myClub.id, name, minutes,
        })),
        ...Object.entries(theirs.minutes).map(([name, minutes]) => ({
          clubId: opponent.id, name, minutes,
        })),
      ],
      setup: matchSetupRef.current,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [match?.phase, screen]);

  function skipToEnd() {
    const m = matchRef.current;
    if (!m) return;
    // Skipping to the result earns no coins.
    skippedRef.current = true;
    clearSplashes();
    setPlaying(false);
    let guard = 0;
    while (m.phase !== "full" && guard < 400) {
      if (PAUSED_PHASES.includes(m.phase)) startNextPeriod(m);
      else if (m.phase === "shootout") stepShootoutKick(m);
      else stepMinute(m);
      guard += 1;
    }
    setMatchTick((t) => t + 1);
  }

  /**
   * Replay a drawn/lost match for 5 coins: the old result is rolled
   * back completely (season round, cup progression, record, press,
   * fitness) from the pre-match snapshot, then the same fixture kicks
   * off again.
   */
  function replayMatch() {
    const snapshot = preMatchRef.current;
    const finished = matchRef.current;
    if (!snapshot || !finished || finished.phase !== "full" || replayingRef.current) return;
    const mine = finished.userSide === "home" ? finished.home : finished.away;
    const theirs = finished.userSide === "home" ? finished.away : finished.home;
    const userWon = finished.shootout
      ? finished.shootout.winner === finished.userSide
      : mine.goals > theirs.goals;
    if (userWon) return;
    // Charge against the pre-match balance: the draw coin (and any
    // daily-task coins) from the cancelled match are rolled back too,
    // so checking the post-match balance could drive coins negative.
    if (snapshot.career.coins < 5) {
      showNotice(`إعادة المباراة محتاجة 5 كوين قبل المباراة، كان معاك ${snapshot.career.coins} بس.`);
      return;
    }
    if (!myClub || !(snapshot.overrides?.opponentClub ?? opponent)) return;
    replayingRef.current = true;
    try {
      const restored = structuredClone(snapshot.career);
      restored.coins -= 5;
      pushLog(restored, "دفعت 5 كوين وأعدت المباراة بعد التعادل/الخسارة، والنتيجة القديمة اتلغت.");
      persistCareer(restored);
      if (snapshot.season) persistSeason(structuredClone(snapshot.season));
      if (lastHistoryIdRef.current !== null) {
        deleteHistoryItemMutation.mutate(lastHistoryIdRef.current);
        lastHistoryIdRef.current = null;
      }
      setCelebration(null);
      setBallonSplash(null);
      clearSplashes();
      showNotice("🔁 إعادة المباراة بـ5 كوين.. النتيجة القديمة اتلغت، العبها من الأول يا كابتن!");
      startMatch(snapshot.overrides);
    } finally {
      replayingRef.current = false;
    }
  }

  // ------------------------------------------------------------ season mode
  function syncSeasonClub(s: SeasonState) {
    const club = resolveClub(s.myClubId) ?? clubById(s.myClubId);
    if (!club) return;
    setMyClubId(club.id);
    setLeagueTab(club.leagueId);
    setLineup((prev) =>
      sanitizeLineup(club, formation, prev, unavailableNames(s, club.id)));
  }

  function enterSeason() {
    if (blockIfCareerComplete()) return;
    if (season) syncSeasonClub(season);
    setScreen("season");
  }

  function enterTactics() {
    if (season) syncSeasonClub(season);
    else if (!myClubId && contractClub) {
      setMyClubId(contractClub.id);
      setLineup(autoLineup(contractClub, formation));
    }
    setScreen("tactics");
  }


  /** Cup/continental match due in the unified calendar. In-season ties
   *  are due before their league round; post-season tournaments (Club
   *  World Cup, league playoffs) are due once the league has finished. */
  function dueCupRun(): CupRun | null {
    if (!season || !career.contract) return null;
    // A cup/continental tie is only yours when contract club, season
    // club and the run's club are the same club.
    if (career.contract.clubId !== season.myClubId) return null;
    const finished = seasonFinished(season);
    return career.cupRuns
      .filter((r) => r.status === "alive"
        && (r.clubId === undefined || r.clubId === career.contract?.clubId)
        && (finished
          ? r.scheduledRound > season.totalRounds
            || r.seasonYear === career.seasonYear
          : r.seasonYear === career.seasonYear
            && r.scheduledRound <= season.currentRound))
      .sort((a, b) => a.scheduledRound - b.scheduledRound)[0] ?? null;
  }

  function playSeasonMatch() {
    if (!season || !myClub || seasonFinished(season)) return;
    if (!career.contract || career.contract.clubId !== season.myClubId) {
      showNotice("أنت بدون نادٍ حالياً. وقع مع نادٍ جديد وهتكمل نفس الموسم من نفس الجولة وبنفس النتائج.");
      setScreen("countries");
      return;
    }
    const fixture = myFixture(season);
    if (!fixture) return;
    const isHome = fixture.homeId === season.myClubId;
    const opp = resolveClub(isHome ? fixture.awayId : fixture.homeId);
    if (!opp) return;
    const cleanLineup = sanitizeLineup(
      myClub, formation, lineup, unavailableNames(season, myClub.id),
    );
    setLineup(cleanLineup);
    setOpponentId(opp.id);
    setVenue(isHome ? "home" : "away");
    setCompetitionId("league");
    startMatch({
      opponentClub: opp,
      venue: isHome ? "home" : "away",
      lineup: cleanLineup,
      competitionName: `${leagueOf(myClub)?.nameAr ?? "الدوري"} · الجولة ${fixture.round} · ${fmtDate(roundDate(career.seasonYear, fixture.round))}`,
      seasonMatch: true,
    });
  }

  function simulateSeasonRound() {
    if (!season || seasonFinished(season) || !myClub) return;
    if (!career.contract || career.contract.clubId !== season.myClubId) {
      showNotice("أنت بدون نادٍ حالياً. وقع مع نادٍ جديد وهتكمل نفس الموسم من نفس الجولة.");
      setScreen("countries");
      return;
    }
    // A cup tie scheduled before this round is simulated first.
    const due = dueCupRun();
    if (due) {
      simulateCupMatch(due.compId);
      return;
    }
    const fixture = myFixture(season);
    const before = JSON.parse(JSON.stringify(season.unavailable)) as SeasonState["unavailable"];
    let simMinutes: { clubId: string; name: string; minutes: number }[] = [];
    const isHomeFixture = fixture?.homeId === season.myClubId;
    const next = applyRound(season, null, {
      resolve: resolveClub,
      medicalLevel: facilitiesOf(careerRef.current, myClub).medical,
      // Even simulated, it is YOUR team: your formation, tactics and XI
      // (fitness included) against a motivated opponent.
      manager: {
        formationId, tactics,
        lineup: sanitizeLineup(myClub, formation, lineup,
          unavailableNames(season, myClub.id)),
        roles: setPieceRoles,
        boost: managerBoost()
          * (isHomeFixture
            ? 1 + (facilitiesOf(careerRef.current, myClub).stadium - 2) * 0.012
            : 1),
        opponentBoost: opponentBoost(),
        injuryFactor: 1 - facilitiesOf(careerRef.current, myClub).medical * 0.09,
      },
      onManagerMinutes: (minutes) => { simMinutes = minutes; },
    });
    persistSeason(next);
    syncSeasonClub(next);
    const played = fixture
      ? next.fixtures.find((f) => f.round === fixture.round
          && f.homeId === fixture.homeId && f.awayId === fixture.awayId)
      : null;
    if (played && fixture) {
      const wasHome = fixture.homeId === season.myClubId;
      const opp = resolveClub(wasHome ? fixture.awayId : fixture.homeId);
      bankMatchCareer({
        gf: wasHome ? played.homeGoals : played.awayGoals,
        ga: wasHome ? played.awayGoals : played.homeGoals,
        kind: "season", cupCompId: null, cupWon: false,
        wasHome, nextSeason: next,
        opponentId: opp?.id ?? null,
        opponentName: opp?.nameAr ?? "",
        opponentTier: opp?.tier,
        competitionName: leagueOf(myClub)?.nameAr ?? "الدوري",
        myScorers: played.scorers
          .filter((x) => x.clubId === season.myClubId).map((x) => x.name),
        newUnavailable: diffUnavailable(before, next.unavailable),
        // Simulating without playing earns no coins.
        skipped: true,
        participants: simMinutes,
        setup: {
          formationId, tactics: { ...tactics },
          starters: Object.values(lineup).filter(Boolean),
        },
      });
    }
  }

  /** Quick-simulate a knockout tie (extra time + shootout included). */
  function simulateCupMatch(compId: string) {
    const run = career.cupRuns.find((r) => r.compId === compId && r.status === "alive");
    const club = contractClub;
    if (!run || !club) return;
    if (run.clubId && run.clubId !== club.id) return;
    if (season && season.myClubId !== club.id) return;
    const opp = resolveClub(run.opponentId);
    if (!opp) return;
    const unavailable = season && season.myClubId === club.id
      ? unavailableNames(season, club.id)
      : new Set<string>();
    const cleanLineup = sanitizeLineup(club, formation, lineup, unavailable);
    setMyClubId(club.id);
    setOpponentId(opp.id);
    setVenue(run.venue);
    // Run the same engine headlessly.
    const oppPreset = counterPreset(tactics, opp.tier, club.tier);
    const oppFormation = formationById(
      Math.random() < 0.6
        ? oppPreset.formationId
        : ["433", "442", "4231", "352", "343"][Math.floor(Math.random() * 5)] as string,
    );
    const oppLineup = sanitizeLineup(opp, oppFormation, autoLineup(opp, oppFormation), new Set());
    const cupDerby = derbyOf(club.id, opp.id);
    const matchKind = run.format && run.format !== "knockout"
      ? nextMatchKind(run)
      : { decider: true, aggregateFirstLeg: null, label: cupStageLabel(run) };
    const competition = {
      ...(COMPETITIONS.find((c) => c.id === (run.kind === "continental" ? "continental" : "cup"))
        ?? COMPETITIONS[1]!),
      // Group/league-phase matches and first legs can end in a draw;
      // only deciders go to extra time on a level aggregate.
      id: matchKind.decider ? (run.kind === "continental" ? "continental" : "cup") : "league",
      intensity: (run.kind === "continental" ? 1.12 : 1.08) * (cupDerby ? 1.18 : 1),
      nameAr: cupDerby
        ? `🔥 ${cupDerby} · ${run.nameAr} · ${matchKind.label}`
        : `${run.nameAr} · ${matchKind.label}`,
    };
    const m = createMatch({
      homeClub: run.venue === "home" ? club : opp,
      homeFormation: run.venue === "home" ? formation : oppFormation,
      homeTactics: run.venue === "home" ? tactics : oppPreset.tactics,
      homeLineup: run.venue === "home" ? cleanLineup : oppLineup,
      homeBench: benchPlayers(run.venue === "home" ? club : opp,
        run.venue === "home" ? cleanLineup : oppLineup).map((x) => x.name),
      awayClub: run.venue === "home" ? opp : club,
      awayFormation: run.venue === "home" ? oppFormation : formation,
      awayTactics: run.venue === "home" ? oppPreset.tactics : tactics,
      awayLineup: run.venue === "home" ? oppLineup : cleanLineup,
      awayBench: benchPlayers(run.venue === "home" ? opp : club,
        run.venue === "home" ? oppLineup : cleanLineup).map((x) => x.name),
      userSide: run.venue === "home" ? "home" : "away",
      homeRoles: run.venue === "home"
        ? resolveSetPieceRoles(club, cleanLineup, setPieceRoles) : undefined,
      awayRoles: run.venue === "away"
        ? resolveSetPieceRoles(club, cleanLineup, setPieceRoles) : undefined,
      competition,
      aggregateFirstLeg: matchKind.aggregateFirstLeg,
      homeBoost: run.venue === "home" ? managerBoost() : opponentBoost(),
      awayBoost: run.venue === "away" ? managerBoost() : opponentBoost(),
      homeInjuryFactor: run.venue === "home"
        ? 1 - facilitiesOf(careerRef.current, club).medical * 0.09 : 1,
      awayInjuryFactor: run.venue === "away"
        ? 1 - facilitiesOf(careerRef.current, club).medical * 0.09 : 1,
    });
    let guard = 0;
    while (m.phase !== "full" && guard < 400) {
      if (PAUSED_PHASES.includes(m.phase)) startNextPeriod(m);
      else if (m.phase === "shootout") stepShootoutKick(m);
      else stepMinute(m);
      guard += 1;
    }
    const mine = m.userSide === "home" ? m.home : m.away;
    const theirs = m.userSide === "home" ? m.away : m.home;
    recordMutation.mutate({
      recordToken: matchRecordTokenRef.current,
      myClubId: club.id, myClubName: club.nameAr, opponentName: opp.nameAr,
      competition: competition.nameAr,
      myGoals: mine.goals, opponentGoals: theirs.goals,
      scorers: mine.scorers.map((x) => `${x.name} ${x.minute}'`),
    });
    bankMatchCareer({
      gf: mine.goals, ga: theirs.goals, kind: "cup", cupCompId: compId,
      cupWon: m.shootout ? m.shootout.winner === m.userSide : mine.goals > theirs.goals,
      shootoutScore: m.shootout
        ? (m.userSide === "home"
          ? `${m.shootout.home}-${m.shootout.away}`
          : `${m.shootout.away}-${m.shootout.home}`)
        : null,
      wasHome: run.venue === "home", nextSeason: season,
      opponentId: opp.id,
      opponentName: opp.nameAr, opponentTier: opp.tier,
      competitionName: competition.nameAr,
      myScorers: mine.scorers.map((x) => x.name),
      newUnavailable: applyCupInjuries(m, club.id, opp.id),
      // Simulating without playing earns no coins.
      skipped: true,
      participants: [
        ...Object.entries(mine.minutes).map(([name, minutes]) => ({
          clubId: club.id, name, minutes,
        })),
        ...Object.entries(theirs.minutes).map(([name, minutes]) => ({
          clubId: opp.id, name, minutes,
        })),
      ],
      setup: {
        formationId, tactics: { ...tactics },
        starters: Object.values(cleanLineup).filter(Boolean),
      },
    });
  }

  // 30-season completion: the finished career stays locked on this
  // screen across refresh/sign-in until a new career starts. Claim the
  // global number once; the historical record does not lock a fresh
  // career (completedSeasons resets to 0 on restart).
  useEffect(() => {
    if (careerLocked) {
      if (!career.completion) {
        updateCareer((d) => { ensureCareerCompletion(d); });
        return;
      }
      setShowCompletion(true);
    }
    const completion = career.completion;
    if (!completion) return;
    if (completion.globalRank || completionClaimRef.current) return;
    // Claim when locked, or when viewing the historical certificate.
    if (!careerLocked && !showCompletion) return;
    completionClaimRef.current = true;
    setCompletionRankPending(true);
    void (async () => {
      try {
        if (canSaveRef.current) {
          await api.saveCareer({
            careerJson: serializeCareer(careerRef.current),
          });
        }
        const claimed = await api.claimCareerCompletion({
          completedSeasons: completion.completedSeasons,
          summary: completion.summary,
        });
        const rank = claimed.rank
          ?? (await api.getCareerCompletion()).rank;
        if (rank) {
          updateCareer((d) => {
            if (d.completion) d.completion.globalRank = rank;
          });
        }
      } catch {
        // Completion SQL not installed yet / guest: celebration still works.
      } finally {
        setCompletionRankPending(false);
        completionClaimRef.current = false;
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [careerLocked, career.completedSeasons, career.completion?.completedSeasons,
    career.completion?.globalRank, showCompletion]);

  function deleteSeason() {
    setSeason(null);
    clearSeasonMutation.mutate();
  }

  /** Wipe the whole career and start the game from zero. */
  function deleteCareer() {
    const fresh = defaultCareer();
    // Restarting wipes the career only: Google account, username and the
    // historical 30-season completion number/summary stay attached.
    if (careerRef.current.completion) {
      fresh.completion = { ...careerRef.current.completion, celebrated: true };
    }
    fresh.managerName = careerRef.current.managerName;
    setShowCompletion(false);
    persistCareer(fresh);
    setSeason(null);
    clearSeasonMutation.mutate();
    clearHistoryMutation.mutate();
    saveSetupMutation.mutate("{}");
    setMyClubId(null);
    setOpponentId(null);
    setContractClubId(null);
    setLineup({});
    setFormationId("433");
    setTactics(DEFAULT_TACTICS);
    setPresetId("balanced");
    setCompetitionId("league");
    setVenue("home");
    matchRef.current = null;
    preMatchRef.current = null;
    setCelebration(null);
    setBallonSplash(null);
    clearSplashes();
    setPlaying(false);
    setScreen("home");
    showNotice("🆕 اتمسحت المسيرة بالكامل واتصفرت اللعبة. ابدأ من جديد يا كابتن!");
  }

  // ---------------------------------------------------------- career logic
  /** Current in-game date: pre-season in July, else just before next round. */
  function careerDate(): Date {
    const year = careerRef.current.seasonYear;
    if (!season) return new Date(year, 6, 20);
    if (seasonFinished(season)) return new Date(year + 1, 5, 15);
    const d = roundDate(year, season.currentRound);
    return new Date(d.getTime() - 3 * 86400000);
  }

  function currentWindow(): "summer" | "winter" | null {
    return windowAt(careerDate(), careerRef.current.seasonYear, season?.totalRounds ?? 38);
  }

  function currentWindowKey(): string | null {
    const win = currentWindow();
    return win ? managerWindowKey(careerRef.current.seasonYear, win) : null;
  }

  /** Negotiate salary + bonus with a club that wants to poach you. */
  function negotiateWithClub(offerId: string, askSalary: number, askBonus: number) {
    const offer = pendingManagerOffers(careerRef.current)
      .find((o) => o.id === offerId);
    if (!offer) { showNotice("العرض ده ما بقاش ساري."); return; }
    if (offer.windowKey !== currentWindowKey()) {
      updateCareer((d) => expireManagerOffers(d, currentWindowKey()));
      setManagerOfferId(null);
      showNotice("فترة الانتقالات قفلت والعرض انتهى. العروض بتجيلك في فترات الانتقالات بس.");
      return;
    }
    let message = "";
    let withdrawn = false;
    updateCareer((d) => {
      const result = negotiateManagerOffer(d, offerId, askSalary, askBonus);
      message = result.message;
      withdrawn = result.verdict === "withdrawn";
    });
    if (withdrawn) setManagerOfferId(null);
    showNotice(message);
  }

  /** Accept a poaching offer: pay the release clause, sign negotiated terms. */
  function acceptManagerOffer(offerId: string, seasons: number) {
    const offer = pendingManagerOffers(careerRef.current)
      .find((o) => o.id === offerId);
    const contract = careerRef.current.contract;
    if (!offer || !contract) { showNotice("العرض ده ما بقاش ساري."); return; }
    if (offer.windowKey !== currentWindowKey()) {
      updateCareer((d) => expireManagerOffers(d, currentWindowKey()));
      setManagerOfferId(null);
      showNotice("فترة الانتقالات قفلت والعرض انتهى قبل ما توقع.");
      return;
    }
    const club = resolveClub(offer.clubId);
    if (!club) { showNotice("العرض ده ما بقاش ساري."); return; }
    const clause = releaseClauseCoins(contract);
    setManagerOfferId(null);
    deferHeavy(`⏳ جاري فسخ عقدك الحالي وخصم ${clause} كوين وتوقيع عقدك مع ${club.nameAr}...`,
      () => signContract(club, seasons, {
        salaryCoins: offer.salaryCoins,
        bonusCoins: offer.bonusCoins,
        offerId: offer.id,
        releaseClauseCoins: clause,
      }));
  }

  /** Reject a poaching offer and stay: loyalty earns a little popularity. */
  function rejectManagerOffer(offerId: string) {
    const offer = pendingManagerOffers(careerRef.current)
      .find((o) => o.id === offerId);
    if (!offer) return;
    const club = resolveClub(offer.clubId);
    const mine = contractClub;
    updateCareer((d) => {
      d.managerOffers = (d.managerOffers ?? []).map((o) =>
        o.id === offerId ? { ...o, status: "rejected" as const } : o);
      d.popularity = Math.min(100, d.popularity + 1);
      pushLog(d, `رفضت عرض ${club?.nameAr ?? "نادٍ آخر"} وكملت مع ${mine?.nameAr ?? "ناديك"}. شعبيتك زادت نقطة وفاء.`);
      addNotification(d, "board", `رفضت عرض ${club?.nameAr ?? ""} 💪`,
        `اخترت تكمل مشروعك مع ${mine?.nameAr ?? "ناديك"} ورفضت عرض ${club?.nameAr ?? "النادي الآخر"}. الجماهير والإدارة قدّروا وفاءك وشعبيتك زادت.`,
        offer.round > 0 ? offer.round : null);
      addPress(d, `${d.managerName} يرفض عرض ${club?.nameAr ?? ""} ويبقى مع ${mine?.nameAr ?? "ناديه"}`,
        `رفض المدرب ${d.managerName} عرضاً رسمياً من ${club?.nameAr ?? "أحد الكبار"} خلال فترة الانتقالات، مؤكداً استمراره مع ${mine?.nameAr ?? "ناديه الحالي"} حتى نهاية مشروعه.`,
        "manager", offer.round > 0 ? offer.round : null);
    });
    setManagerOfferId(null);
    showNotice(`رفضت عرض ${club?.nameAr ?? ""} وكملت مع ${mine?.nameAr ?? "ناديك"}. شعبيتك +1 وفاء 💪`);
  }

  /** Book a finished match into the manager career: record, coins, XP,
   *  popularity, player growth, stadium income, incoming transfer offers,
   *  cup progression, notifications and press coverage. */
  function bankMatchCareer(args: {
    gf: number; ga: number;
    kind: "season" | "cup" | "friendly";
    cupCompId: string | null; cupWon: boolean;
    shootoutScore?: string | null;
    wasHome: boolean; nextSeason: SeasonState | null;
    opponentId?: string | null;
    opponentName?: string;
    opponentTier?: number;
    competitionName?: string;
    myScorers?: string[];
    newUnavailable?: NewUnavailable[];
    /** Skipped/simulated without playing: no coins at all. */
    skipped?: boolean;
    /** Minutes played (both teams), for fitness drain. */
    participants?: { clubId: string; name: string; minutes: number }[];
    /** Starting formation/tactics/XI, for familiarity tracking. */
    setup?: { formationId: string; tactics: Tactics; starters: string[] } | null;
  }) {
    const club = myClub;
    if (!club) return;
    const won = args.gf > args.ga || (args.kind === "cup" && args.cupWon);
    const drew = args.gf === args.ga && !args.shootoutScore;
    const derbyName = args.opponentId ? derbyOf(club.id, args.opponentId) : null;
    const notes: string[] = [];
    const round = args.nextSeason
      ? Math.min(args.nextSeason.currentRound, args.nextSeason.totalRounds)
      : null;
    let pendingCelebration: Celebration | null = null;
    let pendingBallon: SeasonAwardsSnapshot | null = null;
    updateCareer((d) => {
      d.record.played += 1;
      if (won) d.record.won += 1;
      else if (drew) d.record.drawn += 1;
      else d.record.lost += 1;
      d.record.gf += args.gf;
      d.record.ga += args.ga;
      if (args.nextSeason) d.currentRound = args.nextSeason.currentRound;
      if (d.moraleMatches > 0 && args.kind !== "friendly") d.moraleMatches -= 1;
      if (args.kind !== "friendly") {
        // The training week starts over: 3 fresh days before the next
        // match, and the readiness banked for this one is spent.
        d.trainingDaysLeft = TRAINING_DAYS_PER_MATCH;
        d.trainingBoost = 0;
        // Daily tasks only count matches you actually played.
        if (!args.skipped) {
          recordDailyProgress(d, "play", 1);
          if (won) recordDailyProgress(d, "win", 1);
          recordDailyWinStreak(d, won);
          if (args.gf > 0) recordDailyProgress(d, "goal", args.gf);
          if (args.ga === 0) recordDailyProgress(d, "clean", 1);
        }
      }
      if (args.kind === "friendly") {
        d.xp += won ? 4 : 2;
        if (d.contract?.clubId === club.id) {
          const income = applyClubMatchIncome(d, club, {
            outcome: won ? "W" : drew ? "D" : "L",
            wasHome: args.wasHome,
            kind: "friendly",
            opponentTier: args.opponentTier,
            derby: Boolean(derbyName),
          });
          const detail = args.wasHome
            ? `تذاكر ${fmtMoney(income.ticketsM, club)} · حضور ${(income.attendance ?? 0).toLocaleString("ar-EG")}`
            : `حصة بث وسفر ${fmtMoney(income.awayShareM, club)}`;
          notes.push(`${args.wasHome ? "🏟️" : "✈️"} عائد الودية +${fmtMoney(income.totalM, club)} لميزانية النادي (${detail} · مكافأة نتيجة ${fmtMoney(income.resultPrizeM, club)})`);
        }
      } else {
        // Coins are deliberately scarce: a win pays 3, a draw 1, a loss
        // nothing — and skipping/simulating the match pays nothing at
        // all. Big money comes from objectives, trophies and salary.
        const coins = args.skipped ? 0 : won ? 3 : drew ? 1 : 0;
        let xp = (won ? 12 : drew ? 7 : 4) + (d.staff?.analyst ?? 0) * 2;
        const motivator = d.staff?.motivator ?? 0;
        let popDelta = won ? 0.5 + motivator * 0.1
          : drew ? 0.1
          : -Math.max(0.15, 0.5 - motivator * 0.08);
        if (derbyName) {
          // Derbies are worth more than three points to everyone.
          if (won) {
            xp += 10; popDelta += 4;
            d.moraleMatches = Math.max(d.moraleMatches, 2);
            notes.push(`🔥 كسبت ${derbyName}! شعبية +4 وروح الفريق في السما`);
          } else if (drew) {
            popDelta += 1;
            notes.push(`🔥 تعادل في ${derbyName}`);
          } else {
            popDelta -= 3;
            notes.push(`🔥 خسارة ${derbyName} وجعت الجمهور: شعبية -3`);
          }
        }
        d.coins += coins;
        d.xp += xp;
        d.popularity = Math.max(0, Math.min(100, d.popularity + popDelta));
        notes.push(args.skipped
          ? `تخطيت المباراة فمفيش كوين المرة دي · +${xp} خبرة`
          : `+${coins} كوين · +${xp} خبرة`);
        // Every official match pays the club: home gate receipts or an
        // away broadcast/travel share, plus a result prize (win > draw
        // > loss) and any sponsor installment that fell due.
        if (d.contract?.clubId === club.id) {
          const run = args.kind === "cup" && args.cupCompId
            ? d.cupRuns.find((r) => r.compId === args.cupCompId)
            : null;
          const compKind = args.kind === "season" ? "league" as const
            : run?.compId === "cwc" ? "cwc" as const
            : run?.format === "playoffs" ? "playoffs" as const
            : run?.kind === "continental" ? "continental" as const
            : "cup" as const;
          const formPoints = (d.recentForm ?? []).slice(-5)
            .reduce((a, r) => a + (r === "W" ? 3 : r === "D" ? 1 : 0), 0);
          const income = applyClubMatchIncome(d, club, {
            outcome: won ? "W" : drew ? "D" : "L",
            wasHome: args.wasHome,
            kind: compKind,
            opponentTier: args.opponentTier,
            derby: Boolean(derbyName),
            formPoints,
          });
          if (income.popularityDelta !== 0) {
            d.popularity = Math.max(0, Math.min(100,
              d.popularity + income.popularityDelta));
          }
          const prizeLabel = won ? "مكافأة الفوز" : drew ? "مكافأة التعادل" : "عائد النتيجة";
          const detail = args.wasHome
            ? `تذاكر ${fmtMoney(income.ticketsM, club)} · حضور ${(income.attendance ?? 0).toLocaleString("ar-EG")}/${(income.capacity ?? 0).toLocaleString("ar-EG")} · ${prizeLabel} ${fmtMoney(income.resultPrizeM, club)}`
            : `حصة بث وسفر ${fmtMoney(income.awayShareM, club)} · ${prizeLabel} ${fmtMoney(income.resultPrizeM, club)}`;
          notes.push(`${args.wasHome ? "🏟️" : "✈️"} عائد المباراة +${fmtMoney(income.totalM, club)} لميزانية النادي (${detail})`);
          pushLog(d, `عائد مباراة ${args.opponentName ?? ""}: +${fmtMoney(income.totalM, club)} (${detail}).`);
          if (income.sponsorM > 0) {
            notes.push(`📣 دفعة إعلانات +${fmtMoney(income.sponsorM, club)}`);
            addNotification(d, "board", "دفعة إعلانات النادي 📣",
              `وصلت دفعة من عقد الرعاية بقيمة ${fmtMoney(income.sponsorM, club)} ودخلت ميزانية ${club.nameAr}.`, round);
          }
          if (income.popularityDelta < 0) {
            notes.push("🎟️ سعر التذكرة العالي زعل الجمهور وقلل الحضور");
          }
        }
        // Form + setup familiarity: opponents raise their game against
        // a winning manager and study a setup that never changes.
        d.recentForm = [...(d.recentForm ?? []), won ? "W" : drew ? "D" : "L"]
          .slice(-8) as ("W" | "D" | "L")[];
        if (args.setup && args.setup.starters.length >= 8) {
          const tacticsKey = [
            args.setup.tactics.mentality, args.setup.tactics.pressing,
            args.setup.tactics.tempo, args.setup.tactics.passing,
            args.setup.tactics.line, args.setup.tactics.width,
          ].join(",");
          const prev = d.tacticalFamiliarity;
          const overlap = prev
            ? args.setup.starters.filter((n) => prev.starters.includes(n)).length
            : 0;
          const sameSetup = prev !== null && prev !== undefined
            && prev.formationId === args.setup.formationId
            && prev.tacticsKey === tacticsKey && overlap >= 9;
          d.tacticalFamiliarity = {
            formationId: args.setup.formationId, tacticsKey,
            starters: args.setup.starters,
            streak: sameSetup ? (prev?.streak ?? 0) + 1 : 0,
          };
          if (d.tacticalFamiliarity.streak === 3) {
            notes.push("⚠️ الخصوم حفظت تشكيلتك وأسلوبك وبقوا يلعبوا ضدك أصعب — غيّر الخطة أو دوّر اللاعبين");
            addNotification(d, "board", "الخصوم حفظت أسلوبك ⚠️",
              "نفس التشكيلة والخطة والتكتيك بقالهم كذا ماتش، ومدربين الخصوم بقوا قاريينك كويس وبيلعبوا ضدك بتركيز أكبر. غيّر حاجة في الخطة أو الأسلوب أو دوّر اللاعبين عشان ترجع تفاجئهم.",
              round);
          }
        }
        // ---- Physical condition: minutes drain, rest recovers ----
        // Everyone tracked recovers between matches; whoever played
        // drains by minutes, position, age and how hard the team
        // pressed. A tired player performs below 100% and breaks down
        // more easily, so the same XI every match stops working.
        const medical = facilitiesOf(d, club).medical;
        const myKeys = new Set(
          club.players
            .map((p) => eff.keyOf.get(`${club.id}|${p.name}`))
            .filter((k): k is string => Boolean(k)),
        );
        const fitness: Record<string, number> = { ...(d.fitness ?? {}) };
        for (const key of Object.keys(fitness)) {
          // Recovery is proportional: the more tired he is, the more
          // a rest week gives back, so an ever-present midfielder
          // settles in the mid-70s instead of collapsing — and one
          // rested match visibly restores him.
          const current = fitness[key] ?? 100;
          // Base rest between matches; the 3 training days on top are
          // where the manager really restores (or spends) fitness.
          const recovery = 3 + (100 - current) * 0.08
            + (myKeys.has(key) ? (medical - 1) * 1.2 : 0);
          fitness[key] = Math.min(100, current + recovery);
        }
        const drainFor = (
          clubId: string, name: string, minutes: number, hardTeam: boolean,
        ) => {
          const key = eff.keyOf.get(`${clubId}|${name}`);
          if (!key || minutes <= 0) return;
          const player = resolveClub(clubId)?.players.find((p) => p.name === name);
          const base = player?.pos === "GK" ? 6
            : player?.pos === "DF" ? 12.5
            : player?.pos === "MF" ? 15.5 : 14.5;
          const age = player?.age ?? 27;
          let drain = base * (minutes / 90)
            + (hardTeam ? 2 : 0)
            + (age >= 32 ? 2.5 : age <= 22 ? -1.5 : 0)
            + (args.kind === "cup" ? 1 : 0);
          drain = Math.max(1, drain);
          fitness[key] = Math.max(35, (fitness[key] ?? 100) - drain);
        };
        const myHard = (args.setup?.tactics.pressing ?? 1) === 2
          || (args.setup?.tactics.tempo ?? 1) === 2;
        for (const part of args.participants ?? []) {
          drainFor(part.clubId, part.name, part.minutes,
            part.clubId === club.id && myHard);
        }
        // The rest of the division played this round too: their best
        // XI drains the same way, so tired opponents are real as well.
        if (args.kind === "season" && args.nextSeason) {
          const playedIds = new Set([club.id, args.opponentId ?? ""]);
          for (const otherId of leagueClubIds(args.nextSeason.leagueId, d)) {
            if (playedIds.has(otherId)) continue;
            const other = resolveClub(otherId);
            if (!other) continue;
            const gk = [...other.players]
              .filter((p) => p.pos === "GK")
              .sort((a, b) => b.rating - a.rating)[0];
            const outfield = [...other.players]
              .filter((p) => p.pos !== "GK")
              .sort((a, b) => b.rating - a.rating)
              .slice(0, 10);
            for (const p of [...(gk ? [gk] : []), ...outfield]) {
              drainFor(otherId, p.name, 90, false);
            }
          }
          // Keep the save lean: only the current division (plus your
          // cup opponents already tracked) stays in the fitness map.
          if (Object.keys(fitness).length > 1100) {
            const keep = new Set<string>();
            for (const divId of leagueClubIds(args.nextSeason.leagueId, d)) {
              const divClub = resolveClub(divId);
              for (const p of divClub?.players ?? []) {
                const key = eff.keyOf.get(`${divId}|${p.name}`);
                if (key) keep.add(key);
              }
            }
            for (const key of Object.keys(fitness)) {
              if (!keep.has(key) && !myKeys.has(key)) delete fitness[key];
            }
          }
        }
        for (const key of Object.keys(fitness)) {
          if ((fitness[key] ?? 100) >= 99.5) delete fitness[key];
        }
        d.fitness = fitness;
        const starterFitness = (args.setup?.starters ?? [])
          .map((name) => {
            const key = eff.keyOf.get(`${club.id}|${name}`);
            return key ? fitness[key] ?? 100 : 100;
          });
        if (starterFitness.length >= 8) {
          const avg = Math.round(
            starterFitness.reduce((a, b) => a + b, 0) / starterFitness.length);
          const lowest = Math.round(Math.min(...starterFitness));
          if (avg < 80 || lowest < 62) {
            notes.push(`🔋 لاعيبتك مجهدة بدنياً (متوسط لياقة التشكيلة ${avg}% وأقل لاعب ${lowest}%) — دوّر التشكيلة وريّحهم عشان الأداء والإصابات`);
          }
        }
      }
      // Injuries: recovery form dip for every club's players (level drops
      // for a few rounds after they return, worse after long layoffs),
      // plus notifications for the manager's own casualties.
      for (const u of args.newUnavailable ?? []) {
        if (u.reason === "injury") {
          const key = eff.keyOf.get(`${u.clubId}|${u.name}`);
          if (key) {
            const amount = u.severity === "long" ? 4
              : u.severity === "serious" ? 3
              : u.severity === "medium" ? 2 : 1;
            const recovery = u.severity === "long" || u.severity === "serious" ? 3 : 2;
            const totalRounds = args.nextSeason?.totalRounds ?? 38;
            let untilRound = (args.nextSeason?.currentRound ?? d.currentRound ?? 1)
              + u.roundsLeft + recovery;
            let untilYear = d.seasonYear;
            if (untilRound > totalRounds) {
              untilYear += 1;
              untilRound -= totalRounds;
            }
            d.formDip = {
              ...(d.formDip ?? {}),
              [key]: { amount, untilYear, untilRound },
            };
          }
        }
        if (u.clubId === club.id) {
          addNotification(d, "injury",
            u.reason === "injury" ? `إصابة ${u.name}` : `غياب ${u.name}`,
            u.reason === "injury"
              ? `${u.name}: ${u.note}. وبعد ما يرجع مستواه هيبقى أقل شوية لفترة لحد ما يستعيد لياقته. راجع تشكيلتك وبدائلك.`
              : `${u.name} هيغيب عن المباراة القادمة (${u.note}). راجع تشكيلتك قبل الماتش الجاي.`,
            round);
        }
      }
      // Training/academy development for the contract club's squad.
      if (args.kind === "season" && d.contract?.clubId === club.id) {
        const fac = facilitiesOf(d, club);
        for (const player of club.players) {
          const key = eff.keyOf.get(`${club.id}|${player.name}`);
          if (!key) continue;
          const age = player.age ?? 26;
          const ageFactor = age <= 21 ? 1.6 : age <= 25 ? 1.2 : age <= 29 ? 0.8 : 0.3;
          let gain = (fac.training * 0.02
            + (age <= 22 ? fac.academy * 0.008 : 0)) * ageFactor;
          if (age <= 23 && Math.random() < 0.02 * fac.academy) gain += 0.3;
          // Veterans slowly decline even with good training.
          if (age >= 34) gain -= 0.014;
          else if (age >= 32) gain -= 0.007;
          d.growth[key] = Math.max(-3, Math.min(4.5, (d.growth[key] ?? 0) + gain));
        }
        // Incoming offers arrive while a window is open.
        const nextRound = args.nextSeason?.currentRound ?? 1;
        const date = new Date(roundDate(d.seasonYear, Math.min(nextRound, args.nextSeason?.totalRounds ?? 38)).getTime() - 3 * 86400000);
        const win = windowAt(date, d.seasonYear, args.nextSeason?.totalRounds ?? 38);
        const pending = d.offersIn.filter((o) => o.status === "pending").length;
        if (win && pending < 3 && Math.random() < 0.5) {
          const offer = makeIncomingOffer(d, club);
          if (offer) {
            d.offersIn.push(offer);
            const buyer = clubById(offer.buyerClubId);
            notes.push(`عرض جديد من ${buyer?.nameAr} لضم ${offer.playerName}`);
            pushLog(d, `عرض من ${buyer?.nameAr} لضم ${offer.playerName} مقابل ${fmtMoney(offer.amountM, club)}.`);
            addNotification(d, "offer", `عرض من ${buyer?.nameAr} لضم ${offer.playerName}`,
              `${buyer?.nameAr} عرض ${fmtMoney(offer.amountM, club)} لضم ${offer.playerName}. تقدر تقبل أو ترفض أو تطلب أكثر من خانة الانتقالات في إدارة النادي.`,
              round);
            addPress(d, `${buyer?.nameAr} يطارد ${offer.playerName}`,
              `كشفت مصادرنا أن ${buyer?.nameAr} تقدم بعرض رسمي لضم ${offer.playerName} من ${club.nameAr}، والكرة الآن في ملعب إدارة ${club.nameAr} ومدربها ${d.managerName}.`,
              "transfer", round);
          }
        }
        // Poaching offers for the manager himself: only while a
        // transfer window is open, and only when his reputation and
        // results are good enough to attract a bigger club.
        expireManagerOffers(d,
          win ? managerWindowKey(d.seasonYear, win) : null);
        if (win && args.nextSeason) {
          const table = leagueTable(args.nextSeason);
          const pos = table.findIndex((r) => r.club.id === club.id) + 1;
          const mgrOffer = maybeManagerOffer(d, {
            window: win,
            round: nextRound,
            position: pos > 0 ? pos : null,
            clubCount: table.length,
            currentClub: club,
          });
          if (mgrOffer) {
            const buyer = clubById(mgrOffer.clubId);
            notes.push(`💼 عرض انتقال ليك انت يا كابتن: ${buyer?.nameAr} عايزك مدرباً له براتب ${mgrOffer.salaryCoins} كوين للموسم!`);
          }
        }
        // Board check-in every ten rounds.
        if (args.nextSeason && [11, 21, 31].includes(args.nextSeason.currentRound)
          && d.lastBoardRound !== args.nextSeason.currentRound) {
          d.lastBoardRound = args.nextSeason.currentRound;
          const table = leagueTable(args.nextSeason);
          const pos = table.findIndex((r) => r.club.id === club.id) + 1;
          const row = table.find((r) => r.club.id === club.id);
          const metNow = d.contract.objectives.filter((o) => objectiveMet(o, {
            position: pos, points: row?.points ?? 0,
            goalsFor: row?.gf ?? 0, wins: row?.won ?? 0,
          })).length;
          const happy = metNow >= 2;
          addNotification(d, "board",
            happy ? `إدارة ${club.nameAr} راضية عنك` : `إدارة ${club.nameAr} قلقة`,
            happy
              ? `المركز ${pos} حتى الآن وأنت على طريق تحقيق ${metNow} من مهام الموسم. الإدارة مبسوطة وبتشجعك تكمل بنفس الروح.`
              : `المركز ${pos} حتى الآن والمهام المحققة ${metNow} بس. الإدارة مستنية تحسن واضح في الجولات الجاية.`,
            round);
          if (happy && d.contract.seasonsLeft <= 1) {
            addNotification(d, "contract", "الإدارة منفتحة على التجديد",
              `أداؤك مع ${club.nameAr} عاجب الإدارة، وعقدك في موسمه الأخير. تقدر تطلب التجديد من خانة العقد في إدارة النادي.`,
              round);
          }
        }
        // League clinched early? Celebrate the moment it is mathematical.
        if (args.nextSeason && !seasonFinished(args.nextSeason)
          && d.clinchedYear !== d.seasonYear) {
          const table = leagueTable(args.nextSeason);
          const mine = table[0];
          const second = table[1];
          if (mine && second && mine.club.id === club.id) {
            const remaining = args.nextSeason.totalRounds - (args.nextSeason.currentRound - 1);
            if (mine.points > second.points + remaining * 3) {
              d.clinchedYear = d.seasonYear;
              pendingCelebration = {
                title: "حسمت الدوري بدري يا كابتن! 🏆",
                subtitle: `${club.nameAr} بطل ${leagueOf(club)?.nameAr ?? "الدوري"} رسمياً قبل نهاية الموسم بـ${remaining} جولات. الجماهير بتحتفل في الشوارع!`,
                club, coins: 0,
              };
              addNotification(d, "board", "🏆 حسمت الدوري رسمياً!",
                `${club.nameAr} لا يمكن اللحاق به حسابياً. مبروك اللقب يا ${d.managerName}!`, round);
              addPress(d, `${club.nameAr} يحسم اللقب قبل النهاية!`,
                `حسم ${club.nameAr} بقيادة ${d.managerName} لقب ${leagueOf(club)?.nameAr ?? "الدوري"} قبل ${remaining} جولات من النهاية، في موسم سيبقى في ذاكرة الجماهير.`,
                "title", round);
            }
          }
        }
        // Occasional message from a player.
        if (Math.random() < 0.3) {
          const scorer = (args.myScorers ?? [])[0];
          if (won && scorer) {
            addNotification(d, "player", `رسالة من ${scorer}`,
              `«شكراً يا كابتن على الثقة. الهدف ده للفريق كله وهنكمل بنفس الروح.» — ${scorer}`, round);
          } else if (!won && !drew) {
            const captain = [...club.players].sort((a, b) => b.rating - a.rating)[0];
            if (captain) {
              addNotification(d, "player", `رسالة من قائد الفريق ${captain.name}`,
                `«الخسارة وجعتنا كلنا يا كابتن، بس الفريق واقف وراك. هنعوض في الماتش الجاي.» — ${captain.name}`, round);
            }
          } else {
            const young = club.players.filter((x) => (x.age ?? 99) <= 21)
              .sort((a, b) => b.rating - a.rating)[0];
            if (young) {
              addNotification(d, "player", `${young.name} يطلب فرصة أكبر`,
                `«أنا جاهز يا كابتن وبتمرن بجد. نفسي آخد دقايق أكثر وأثبت نفسي.» — ${young.name}`, round);
            }
          }
        }
      }
      if (args.kind === "cup" && d.contract?.clubId === club.id && args.nextSeason) {
        const nextRound = args.nextSeason.currentRound;
        const date = new Date(roundDate(d.seasonYear, Math.min(nextRound, args.nextSeason.totalRounds)).getTime() - 3 * 86400000);
        const win = windowAt(date, d.seasonYear, args.nextSeason.totalRounds);
        expireManagerOffers(d,
          win ? managerWindowKey(d.seasonYear, win) : null);
        if (win) {
          const table = leagueTable(args.nextSeason);
          const pos = table.findIndex((r) => r.club.id === club.id) + 1;
          const mgrOffer = maybeManagerOffer(d, {
            window: win, round: nextRound,
            position: pos > 0 ? pos : null,
            clubCount: table.length, currentClub: club,
          });
          if (mgrOffer) {
            notes.push(`💼 عرض انتقال ليك انت يا كابتن: ${clubById(mgrOffer.clubId)?.nameAr} عايزك مدرباً له براتب ${mgrOffer.salaryCoins} كوين للموسم!`);
          }
        }
      }
      // ---- Volatile board: mood, promises, budget swings, sack risk ----
      if (args.kind !== "friendly" && d.contract?.clubId === club.id) {
        const board = ensureBoard(d, club);
        const personalityFactor = board.personality === "emotional" ? 1.6
          : board.personality === "volatile" ? 1.4
          : board.personality === "patient" ? 0.55
          : board.personality === "ambitious" ? 1.15 : 0.9;
        const expectedWin = club.tier >= (args.opponentTier ?? club.tier) + 4;
        let moodDelta = won ? (expectedWin ? 3 : 6)
          : drew ? (expectedWin ? -3 : 1)
          : (expectedWin ? -9 : -5);
        if (derbyName) moodDelta += won ? 10 : drew ? 1 : -10;
        if (args.kind === "cup") moodDelta += won ? 3 : -3;
        board.mood = Math.max(-100, Math.min(100,
          board.mood + moodDelta * personalityFactor));
        // Promise evaluation.
        const promise = board.promise;
        if (promise && promise.status === "active"
          && promise.seasonYear === d.seasonYear && args.nextSeason) {
          const tableNow = leagueTable(args.nextSeason);
          const posNow = tableNow.findIndex((r) => r.club.id === club.id) + 1;
          const winsNow = tableNow.find((r) => r.club.id === club.id)?.won ?? 0;
          const metPromise = promise.kind === "position"
            ? args.nextSeason.currentRound > promise.deadlineRound
              && posNow <= promise.target
            : promise.kind === "wins"
              ? winsNow >= promise.target
              : Boolean(derbyName && won);
          const failedPromise = promise.kind !== "derby"
            && args.nextSeason.currentRound > promise.deadlineRound
            && !metPromise;
          if (metPromise) {
            promise.status = "met";
            d.budgets[club.id] = budgetOf(d, club) + promise.rewardBudgetM;
            board.mood = Math.min(100, board.mood + 12);
            notes.push(`🤝 وعد الرئيس اتحقق: +${fmtMoney(promise.rewardBudgetM, club)} للميزانية`);
            addNotification(d, "board", "رئيس النادي وفى بوعده 🤝",
              `حققت الشرط، والإدارة ضخت ${fmtMoney(promise.rewardBudgetM, club)} زيادة في ميزانية ${club.nameAr}.`, round);
            addPress(d, `إدارة ${club.nameAr} تدعم ${d.managerName} بميزانية إضافية`,
              `ضخت إدارة ${club.nameAr} مبلغاً إضافياً في ميزانية الفريق بعدما حقق المدرب ${d.managerName} الشرط المتفق عليه مع رئيس النادي.`,
              "board", round);
          } else if (failedPromise) {
            promise.status = "failed";
            board.mood = Math.max(-100, board.mood - 12);
            addNotification(d, "board", "وعد الرئيس راح عليك",
              `المهلة خلصت والشرط متحققش، فمفيش دعم إضافي. رئيس النادي محبط ومستني رد فعل في الملعب.`, round);
          }
        }
        // Budget swings on streaks.
        if (args.kind === "season" && args.nextSeason) {
          const myResults = args.nextSeason.fixtures
            .filter((f) => f.played
              && (f.homeId === club.id || f.awayId === club.id))
            .sort((a, b) => a.round - b.round)
            .map((f) => {
              const gf = f.homeId === club.id ? f.homeGoals : f.awayGoals;
              const ga = f.homeId === club.id ? f.awayGoals : f.homeGoals;
              return gf > ga ? "W" : gf === ga ? "D" : "L";
            });
          const last3 = myResults.slice(-3);
          const last4 = myResults.slice(-4);
          const cooldownOk = (round ?? 0) - board.lastBudgetRound >= 6;
          if (cooldownOk && last3.length === 3 && last3.every((r) => r === "W")
            && board.mood > 35) {
            const injection = Math.round(initialBudget(club) * 0.06 * 10) / 10;
            d.budgets[club.id] = budgetOf(d, club) + injection;
            board.lastBudgetRound = round ?? 0;
            board.lastBudgetNote = `سلسلة الانتصارات أقنعت الإدارة تضخ ${fmtMoney(injection, club)} زيادة.`;
            addNotification(d, "board", "الإدارة بتكافئ سلسلة الانتصارات 💰",
              board.lastBudgetNote, round);
            notes.push(`💰 دعم إضافي من الإدارة ${fmtMoney(injection, club)}`);
          } else if (cooldownOk && last4.length === 4
            && last4.filter((r) => r === "L").length >= 3 && board.mood < -25) {
            const cut = Math.round(budgetOf(d, club) * 0.05 * 10) / 10;
            if (cut > 0) {
              d.budgets[club.id] = budgetOf(d, club) - cut;
              board.lastBudgetRound = round ?? 0;
              board.lastBudgetNote = `الإدارة جمدت ${fmtMoney(cut, club)} من الميزانية لحد ما النتائج تتحسن.`;
              addNotification(d, "board", "الإدارة جمدت جزء من الميزانية 🧊",
                `${board.lastBudgetNote} رئيس النادي (${BOARD_PERSONALITY_AR[board.personality]}) صبره بيخلص.`, round);
            }
          }
          // Expiring-contract warnings while there is still time to act.
          const warnRound = [11, 21, 31].includes(args.nextSeason.currentRound)
            || args.nextSeason.currentRound === args.nextSeason.totalRounds - 3;
          if (warnRound) {
            const expiring = expiringPlayers(club, d.seasonYear);
            if (expiring.length > 0) {
              addNotification(d, "player",
                `⚠️ عقود ${expiring.length} لاعبين بتخلص الموسم ده`,
                `${expiring.slice(0, 6).map((x) => x.name).join("، ")}${expiring.length > 6 ? " وغيرهم" : ""} عقودهم بتنتهي بنهاية الموسم. جدد من خانة عقود اللاعبين في إدارة النادي، وإلا هيمشوا مجاناً.`,
                round);
            }
          }
          // Sack risk: a furious board plus a relegation fight ends it.
          const tableNow = leagueTable(args.nextSeason);
          const posNow = tableNow.findIndex((r) => r.club.id === club.id) + 1;
          const relegationFrom = countryOf(club.leagueId)?.relegationFrom ?? 99;
          if (board.mood <= -55 && board.warnedYear !== d.seasonYear) {
            board.warnedYear = d.seasonYear;
            addNotification(d, "board", "🚨 تحذير أخير من رئيس النادي",
              `رئيس ${club.nameAr} استدعاك وقالها صريحة: «النتائج دي مش مقبولة. حسّن الوضع بسرعة وإلا هنضطر نغير». مزاج الإدارة ${Math.round(board.mood)}.`,
              round);
            addPress(d, `مستقبل ${d.managerName} مع ${club.nameAr} على المحك`,
              `علمت مصادرنا أن إدارة ${club.nameAr} منحت مدربها ${d.managerName} مهلة أخيرة لتحسين النتائج، وسط غضب جماهيري متصاعد.`,
              "board", round);
          }
          if (board.mood <= -85 && board.personality !== "patient"
            && (round ?? 0) >= 15 && posNow >= relegationFrom - 2
            && d.contract && d.storeBoosts?.sackShield) {
            // درع الثقة: one saved sacking, board mood resets to -40.
            d.storeBoosts = { ...(d.storeBoosts ?? {}), sackShield: false };
            board.mood = -40;
            notes.push(`🛡️ درع الثقة حماك من الإقالة!`);
            pushLog(d, `إدارة ${club.nameAr} كانت هتقيلك، لكن درع الثقة حماك مرة واحدة ومزاج الإدارة اتحسن شوية.`);
            addNotification(d, "board", "🛡️ درع الثقة حماك من الإقالة",
              `رئيس ${club.nameAr} كان خلاص هيقيلك، لكن درع الثقة اداك فرصة أخيرة. حسّن النتائج بسرعة، الدرع خلص.`, round);
            addPress(d, `${club.nameAr} يتراجع عن إقالة ${d.managerName} في اللحظة الأخيرة`,
              `تراجعت إدارة ${club.nameAr} عن قرار إقالة مدربها ${d.managerName} ومنحته فرصة أخيرة لتحسين النتائج.`,
              "manager", round);
          } else if (board.mood <= -85 && board.personality !== "patient"
            && (round ?? 0) >= 15 && posNow >= relegationFrom - 2
            && d.contract) {
            d.coachingHistory.push({
              clubName: club.nameAr, leagueId: club.leagueId,
              seasonLabel: seasonLabel(d.seasonYear),
              note: `أُقيل في الجولة ${round} والفريق في المركز ${posNow}`,
            });
            d.contract = null;
            d.qualified = []; d.qualifiedClubId = null;
            d.cupRuns = [];
            d.offersIn = [];
            d.popularity = Math.max(0, d.popularity - 10);
            notes.push(`🚨 إدارة ${club.nameAr} أقالتك!`);
            pushLog(d, `إدارة ${club.nameAr} أقالتك في الجولة ${round} بعد سلسلة نتائج سيئة.`);
            addNotification(d, "board", `إدارة ${club.nameAr} أقالتك 🚨`,
              `صبر رئيس النادي خلص والفريق في المركز ${posNow}. الموسم مكمل بنفس النتائج، ووقع مع نادٍ جديد لتكمل من نفس الجولة.`, round);
            addPress(d, `${club.nameAr} يقيل ${d.managerName}`,
              `أقال ${club.nameAr} مدربه ${d.managerName} بعدما وصل الفريق للمركز ${posNow}، لينهي فترة متوترة مع الإدارة والجماهير.`,
              "manager", round);
          }
        }
      }
      // ---- Monthly awards (every four league rounds) ----
      if (args.kind === "season" && args.nextSeason) {
        const playedRound = args.nextSeason.currentRound - 1;
        const awardKey = `${d.seasonYear}-${playedRound}`;
        if (playedRound >= 4 && playedRound % 4 === 0
          && d.lastMonthlyAwardKey !== awardKey) {
          d.lastMonthlyAwardKey = awardKey;
          const windowFixtures = args.nextSeason.fixtures.filter(
            (f) => f.played && f.round > playedRound - 4 && f.round <= playedRound,
          );
          const points = new Map<string, number>();
          const goals = new Map<string, { name: string; clubId: string; goals: number }>();
          for (const f of windowFixtures) {
            const hp = f.homeGoals > f.awayGoals ? 3 : f.homeGoals === f.awayGoals ? 1 : 0;
            const ap = f.awayGoals > f.homeGoals ? 3 : f.homeGoals === f.awayGoals ? 1 : 0;
            points.set(f.homeId, (points.get(f.homeId) ?? 0) + hp);
            points.set(f.awayId, (points.get(f.awayId) ?? 0) + ap);
            for (const scorer of f.scorers) {
              const key = `${scorer.clubId}|${scorer.name}`;
              const rec = goals.get(key) ?? { name: scorer.name, clubId: scorer.clubId, goals: 0 };
              rec.goals += 1;
              goals.set(key, rec);
            }
          }
          const myPoints = points.get(club.id) ?? 0;
          const bestOther = Math.max(0, ...[...points.entries()]
            .filter(([id]) => id !== club.id).map(([, v]) => v));
          const monthLabel = `الجولات ${playedRound - 3}–${playedRound}`;
          if (myPoints >= 8 && myPoints >= bestOther) {
            d.coins += 40;
            d.xp += 30;
            d.popularity = Math.min(100, d.popularity + 3);
            d.awards = [{
              title: "أفضل مدرب في الشهر 🏅",
              detail: `${monthLabel} · ${myPoints} نقاط مع ${club.nameAr}`,
              clubName: club.nameAr, seasonLabel: seasonLabel(d.seasonYear),
            }, ...(d.awards ?? [])].slice(0, 60);
            notes.push("🏅 أفضل مدرب في الشهر! +40 كوين");
            addNotification(d, "board", "أفضل مدرب في الشهر 🏅",
              `جمعت ${myPoints} نقاط في ${monthLabel} وكسبت جائزة أفضل مدرب في الشهر و40 كوين.`, round);
            addPress(d, `${d.managerName} أفضل مدرب في الشهر`,
              `اختير ${d.managerName} مدرب ${club.nameAr} أفضل مدرب في الشهر بعدما جمع فريقه ${myPoints} نقاط في آخر أربع جولات.`,
              "manager", round);
          }
          const topScorerMonth = [...goals.values()]
            .sort((a, b) => b.goals - a.goals)[0];
          if (topScorerMonth && topScorerMonth.goals >= 3) {
            const scorerClub = clubById(topScorerMonth.clubId);
            addPress(d, `${topScorerMonth.name} أفضل لاعب في الشهر`,
              `توج ${topScorerMonth.name} لاعب ${scorerClub?.nameAr ?? ""} بجائزة أفضل لاعب في الشهر بعد تسجيله ${topScorerMonth.goals} أهداف في آخر أربع جولات.`,
              "match", round);
            if (topScorerMonth.clubId === club.id) {
              d.popularity = Math.min(100, d.popularity + 1);
              addNotification(d, "player", `⭐ ${topScorerMonth.name} أفضل لاعب في الشهر`,
                `لاعبك ${topScorerMonth.name} سجل ${topScorerMonth.goals} أهداف في آخر أربع جولات وخد جائزة أفضل لاعب في الشهر.`, round);
            }
          }
        }
        // ---- Ballon d'Or + best player per continent (late October) ----
        // Announced in its usual slot, at the end of October, and judged
        // on last season's actual stats (goals, assists, rating, titles).
        if (d.lastBallonYear !== d.seasonYear
          && roundDate(d.seasonYear, playedRound) >= new Date(d.seasonYear, 9, 28)) {
          const snapshot = d.pendingAwards?.seasonYear === d.seasonYear - 1
            ? d.pendingAwards
            : computeSeasonAwards(d.seasonYear - 1, (leagueId) =>
              leagueClubIds(leagueId, d)
                .map((id) => resolveClub(id))
                .filter((c): c is Club => c !== null));
          d.lastBallonYear = d.seasonYear;
          d.pendingAwards = null;
          d.lastAwards = snapshot;
          pendingBallon = snapshot;
          const winner = snapshot.ballon[0];
          const continentLines = snapshot.continents.map(({ continent, winner: w }) =>
            `أفضل لاعب في ${CONTINENTS.find((c) => c.id === continent)?.nameAr ?? continent}: ${awardLineText(w)}`);
          if (winner) {
            addPress(d, `🌟 ${winner.name} يفوز بالكرة الذهبية ${d.seasonYear}`,
              `في حفل الكرة الذهبية آخر أكتوبر، توج ${winner.name} لاعب ${winner.clubName} بالجائزة عن موسم ${seasonLabel(snapshot.seasonYear)}، بعدما جمع ${winner.points} نقطة من إحصائيات الموسم: ${winner.goals} هدف و${winner.assists} صناعة في ${winner.matches} مباراة وريت ${winner.rating}${winner.champion ? " ولقب الدوري" : ""}. `
              + `ترتيب التوب 5: ${snapshot.ballon.map((l, i) => `${i + 1}. ${awardLineText(l)}`).join(" · ")}. `
              + `جوائز القارات: ${continentLines.join(" · ")}.`,
              "title", round);
            addNotification(d, "player",
              `🌟 الكرة الذهبية ${d.seasonYear}: ${winner.name}`,
              `${winner.name} (${winner.clubName}) فاز بالبالون دور بـ${winner.points} نقطة عن موسم ${seasonLabel(snapshot.seasonYear)} (${winner.goals} هدف، ${winner.assists} صناعة). التوب 5 وأفضل لاعب في كل قارة موجودين في الصحافة.`,
              round);
            notes.push(`🌟 الكرة الذهبية: ${winner.name}`);
            if (winner.clubId === club.id) {
              d.coins += 60;
              d.popularity = Math.min(100, d.popularity + 4);
              notes.push("لاعبك فاز بالبالون دور! +60 كوين 🌟");
              addNotification(d, "player", `🌟 لاعبك ${winner.name} فاز بالكرة الذهبية!`,
                `إنجاز تاريخي لـ${club.nameAr} تحت قيادتك: ${winner.name} أفضل لاعب في العالم عن موسم ${seasonLabel(snapshot.seasonYear)}. مكافأة 60 كوين من الإدارة.`,
                round);
            } else if (snapshot.continents.some(({ winner: w }) => w.clubId === club.id)) {
              d.popularity = Math.min(100, d.popularity + 2);
              notes.push("لاعب من فريقك أفضل لاعب في قارته! 🌍");
            }
          }
          // ---- Best manager in the world (top 5, same ceremony) ----
          const managerTop = snapshot.managers ?? [];
          const managerWinner = managerTop[0];
          if (managerWinner) {
            addPress(d,
              `👑 ${managerWinner.name} أفضل مدرب في العالم ${d.seasonYear}`,
              `في نفس حفل الكرة الذهبية، توج ${managerWinner.name} مدرب ${managerWinner.clubName} بجائزة أفضل مدرب في العالم عن موسم ${seasonLabel(snapshot.seasonYear)} بـ${managerWinner.points} نقطة من إحصائيات الموسم: المركز ${managerWinner.position} في ${managerWinner.leagueName} بـ${managerWinner.leaguePoints} نقطة (${managerWinner.wins} فوز، ${managerWinner.draws} تعادل، ${managerWinner.losses} خسارة)${managerWinner.champion ? " ولقب الدوري" : ""}${managerWinner.trophies.length > 0 ? ` وبطولة ${managerWinner.trophies.join(" و")}` : ""}. `
              + `ترتيب التوب 5: ${managerTop.map((l, i) => `${i + 1}. ${managerAwardLineText(l)}`).join(" · ")}.`,
              "title", round);
            const myRank = managerTop.findIndex((l) => l.isUser);
            if (myRank === 0) {
              d.coins += 100;
              d.xp += 80;
              d.popularity = Math.min(100, d.popularity + 6);
              d.awards = [{
                title: "أفضل مدرب في العالم 👑",
                detail: `${d.managerName} · ${managerWinner.clubName} · ${managerWinner.points} نقطة · المركز ${managerWinner.position} بـ${managerWinner.leaguePoints} نقطة · +100 كوين`,
                clubName: managerWinner.clubName,
                seasonLabel: seasonLabel(snapshot.seasonYear),
              }, ...(d.awards ?? [])].slice(0, 60);
              notes.push("👑 أنت أفضل مدرب في العالم! +100 كوين");
              addNotification(d, "board",
                `👑 أنت أفضل مدرب في العالم ${d.seasonYear}!`,
                `توجت بجائزة أفضل مدرب في العالم عن موسم ${seasonLabel(snapshot.seasonYear)} مع ${managerWinner.clubName} بـ${managerWinner.points} نقطة، متفوقاً على مدربي أكبر أندية العالم. الجائزة اتحفظت في جوائزك بملف المدرب، ومكافأة 100 كوين من الإدارة.`,
                round);
            } else if (myRank > 0) {
              d.coins += 30;
              d.popularity = Math.min(100, d.popularity + 3);
              notes.push(`👑 أنت رقم ${myRank + 1} في أفضل مدربي العالم! +30 كوين`);
              addNotification(d, "board",
                `👑 أنت رقم ${myRank + 1} بين أفضل مدربي العالم`,
                `دخلت التوب 5 في جائزة أفضل مدرب في العالم عن موسم ${seasonLabel(snapshot.seasonYear)} في المركز ${myRank + 1} بـ${managerTop[myRank]?.points ?? 0} نقطة مع ${managerTop[myRank]?.clubName ?? club.nameAr}. الفائز: ${managerWinner.name} (${managerWinner.clubName}). مكافأة 30 كوين.`,
                round);
            } else {
              addNotification(d, "player",
                `👑 أفضل مدرب في العالم: ${managerWinner.name}`,
                `${managerWinner.name} (${managerWinner.clubName}) فاز بجائزة أفضل مدرب في العالم بـ${managerWinner.points} نقطة عن موسم ${seasonLabel(snapshot.seasonYear)}. التوب 5 موجود في الصحافة.`,
                round);
            }
          }
        }
        // ---- The world trades while windows are open ----
        const nextRound = args.nextSeason.currentRound;
        const date = new Date(roundDate(d.seasonYear,
          Math.min(nextRound, args.nextSeason.totalRounds)).getTime() - 3 * 86400000);
        const win = windowAt(date, d.seasonYear, args.nextSeason.totalRounds);
        if (win && d.contract) {
          if (Math.random() < 0.4) {
            const rec = maybeAiTransfer(d, club.id, round);
            if (rec) {
              const from = rec.fromClubId ? clubById(rec.fromClubId) : null;
              const to = rec.toClubId ? clubById(rec.toClubId) : null;
              if (from && to && (from.leagueId === club.leagueId
                || to.leagueId === club.leagueId)) {
                addPress(d, `${to.nameAr} يضم ${rec.playerName}`,
                  `أعلن ${to.nameAr} تعاقده مع ${rec.playerName} قادماً من ${from.nameAr}، في صفقة محفوظة في سجل انتقالات اللعبة.`,
                  "transfer", round);
              }
            }
          }
          if (Math.random() < 0.25) {
            maybeAiFreeSigning(d, club.id, round);
          }
        }
      }
      // Press coverage of the match itself.
      if (args.kind !== "friendly" && args.opponentName) {
        const score = `${args.gf} - ${args.ga}`;
        const comp = args.competitionName ?? "";
        if (derbyName && won) {
          addPress(d, `🔥 ${club.nameAr} يحسم ${derbyName} أمام ${args.opponentName} (${score})!`,
            `ليلة ما تتنسيش لجماهير ${club.nameAr}: فوز ${score} على الغريم ${args.opponentName} في ${derbyName}، و${d.managerName} بقى بطل المدرجات. الشعبية والروح المعنوية في أعلى مستوياتهم.`,
            "match", round);
        } else if (derbyName && !drew) {
          addPress(d, `🔥 ${args.opponentName} يحسم ${derbyName} وجماهير ${club.nameAr} غاضبة`,
            `خسر ${club.nameAr} ${derbyName} أمام ${args.opponentName} بنتيجة ${score}، وخرجت الجماهير غاضبة تطالب برد الاعتبار في لقاء الإياب.`,
            "match", round);
        } else if (won && args.gf - args.ga >= 3) {
          addPress(d, `${club.nameAr} يكتسح ${args.opponentName} بـ${score}!`,
            `قدم ${club.nameAr} عرضاً نارياً وفاز على ${args.opponentName} بنتيجة ${score} في ${comp}، ليؤكد أن فريق ${d.managerName} من أقوى فرق الموسم.`,
            args.kind === "cup" ? "cup" : "match", round);
        } else if (won) {
          addPress(d, `${club.nameAr} يحسمها أمام ${args.opponentName} (${score})`,
            `فاز ${club.nameAr} على ${args.opponentName} بنتيجة ${score} في ${comp}${args.shootoutScore ? ` بعد ركلات ترجيح ${args.shootoutScore}` : ""}، وخرجت الجماهير سعيدة بأداء الفريق.`,
            args.kind === "cup" ? "cup" : "match", round);
        } else if (drew) {
          addPress(d, `تعادل ${club.nameAr} و${args.opponentName} (${score})`,
            `انتهت مواجهة ${club.nameAr} و${args.opponentName} بالتعادل ${score} في ${comp}، في مباراة تقاسم فيها الفريقان السيطرة والفرص.`,
            "match", round);
        } else {
          addPress(d, `${club.nameAr} يسقط أمام ${args.opponentName} (${score})`,
            `خسر ${club.nameAr} أمام ${args.opponentName} بنتيجة ${score} في ${comp}، وسيكون على ${d.managerName} إعادة ترتيب الأوراق سريعاً قبل المواجهة القادمة.`,
            args.kind === "cup" ? "cup" : "match", round);
        }
        // A press conference after every match, like real football.
        d.pressConference = makePressConference(d, club, {
          won, drew, gf: args.gf, ga: args.ga,
          opponentName: args.opponentName,
          opponentTier: args.opponentTier ?? club.tier,
          competitionName: comp, kind: args.kind,
          wasHome: args.wasHome,
          scorer: (args.myScorers ?? [])[0] ?? null,
          seasonState: args.nextSeason,
          derbyName,
        });
        // The ultras have their say after every match too.
        const fans = fanReaction(club, {
          won, drew, gf: args.gf, ga: args.ga,
          opponentName: args.opponentName,
          opponentTier: args.opponentTier ?? club.tier,
          wasHome: args.wasHome, kind: args.kind, derbyName,
        });
        addPress(d, fans.headline, fans.body, "fans", round);
      }
      // Cup / continental progression (unified calendar).
      if (args.kind === "cup" && args.cupCompId) {
        const run = d.cupRuns.find((r) => r.compId === args.cupCompId && r.status === "alive");
        if (run && run.format) {
          // Current-system continental run: league phase / groups /
          // two-legged knockouts / Club World Cup / league playoffs.
          const outcome = applyContinentalResult(
            run, args.gf, args.ga, args.cupWon, args.shootoutScore ?? null,
          );
          // Skipping/simulating earns no coins, trophies included.
          if (args.skipped) {
            outcome.coins = 0;
            outcome.notes = outcome.notes.map((n) =>
              n.replace(/ · \+\d+ كوين/, ""));
          }
          d.coins += outcome.coins;
          d.xp += outcome.xp;
          d.popularity = Math.min(100, d.popularity + outcome.popularity);
          notes.push(...outcome.notes);
          if (outcome.champion) {
            const budgetPrizeM = applyTrophyPrize(d, club,
              run.compId === "cwc" ? "cwc"
                : run.format === "playoffs" ? "playoffs" : "continental");
            d.trophies.push({
              title: run.nameAr, clubName: club.nameAr,
              seasonLabel: seasonLabel(d.seasonYear),
            });
            pushLog(d, `🏆 بطل ${run.nameAr} مع ${club.nameAr}! جائزة البطولة ${fmtMoney(budgetPrizeM, club)} دخلت ميزانية النادي.${outcome.coins ? ` +${outcome.coins} كوين.` : ""}`);
            notes.push(`🏆 بطل ${run.nameAr}! جائزة مالية +${fmtMoney(budgetPrizeM, club)} للميزانية${outcome.coins ? ` · +${outcome.coins} كوين` : ""}`);
            pendingCelebration = {
              title: run.compId === "cwc"
                ? "بطل العالم للأندية! 🌍🏆"
                : `بطل ${run.nameAr}! 🏆`,
              subtitle: run.compId === "cwc"
                ? `${club.nameAr} على عرش العالم بقيادة ${d.managerName}! أبطال القارات كلهم سقطوا قدامك، والكأس العالمية في دولابك.`
                : `${club.nameAr} يرفع كأس ${run.nameAr} بقيادة ${d.managerName} بعد الفوز في النهائي على ${args.opponentName ?? "المنافس"}. ليلة ما تتنسيش!`,
              club, coins: outcome.coins, budgetPrizeM,
            };
            addNotification(d, "cup", `🏆 بطل ${run.nameAr}!`,
              run.compId === "cwc"
                ? `مبروك يا بطل العالم! ${club.nameAr} بطل كأس العالم للأندية، وجائزة البطولة ${fmtMoney(budgetPrizeM, club)} دخلت ميزانية النادي${outcome.coins ? ` وحصلت على ${outcome.coins} كوين مكافأة` : ""}.`
                : `مبروك! ${club.nameAr} بطل ${run.nameAr}، وجائزة البطولة ${fmtMoney(budgetPrizeM, club)} دخلت ميزانية النادي${outcome.coins ? ` وحصلت على ${outcome.coins} كوين مكافأة` : ""}، وبكده ضمنت مكانك في كأس العالم للأندية آخر الموسم.`,
              round);
            addPress(d, `${club.nameAr} بطل ${run.nameAr}!`,
              run.compId === "cwc"
                ? `توج ${club.nameAr} بقيادة المدرب ${d.managerName} بلقب كأس العالم للأندية بعد مشوار أسطوري أمام أبطال القارات، ليكتب اسمه بحروف من ذهب في تاريخ اللعبة.`
                : `رفع ${club.nameAr} كأس ${run.nameAr} بقيادة المدرب ${d.managerName}، وحجز مقعده بين أبطال القارات في كأس العالم للأندية.`,
              "title", round);
          } else if (outcome.eliminated) {
            const champion = run.championId ? clubById(run.championId) : null;
            pushLog(d, `خرجت من ${run.nameAr} (${run.phase ?? ""}).`);
            notes.push(`خرجت من ${run.nameAr}`);
            addNotification(d, "cup", `الخروج من ${run.nameAr}`,
              `${club.nameAr} ودّع ${run.nameAr} بعد مباراة ${args.opponentName ?? "المنافس"}.${champion ? ` البطولة كملت من غيرك والبطل في النهاية ${champion.nameAr} — شوف الجدول والطريق كله في خانة الكؤوس.` : ""}`,
              round);
          } else if (outcome.advancedTo) {
            const nextOpp = clubById(run.opponentId);
            addNotification(d, "cup", `${run.nameAr}: ${outcome.advancedTo}`,
              `هتواجه ${nextOpp?.nameAr ?? "منافساً جديداً"} ${run.venue === "home" ? "على ملعبك" : "خارج ملعبك"}${run.format === "cwc" || run.format === "playoffs" ? " في بطولة الصيف" : ` يوم ${fmtDate(cupDate(d.seasonYear, run.scheduledRound))}، قبل الجولة ${run.scheduledRound} من الدوري`}. المباراة موجودة في جدولك الموحد.`,
              round);
          }
        } else if (run) {
          run.results = [...(run.results ?? []), {
            stage: run.stage, opponentId: run.opponentId, venue: run.venue,
            homeGoals: args.gf, awayGoals: args.ga,
            shootout: args.shootoutScore ?? null,
            won: args.cupWon, round: run.scheduledRound,
          }];
          // Resolve the whole bracket stage: your tie plus every other
          // tie, so the cup path and opponents' results are visible.
          if (!run.bracket || !(run.bracket[run.stage] ?? []).length) {
            run.bracket = buildBracket(d, club, run.kind, run.compId, run.stage);
            const tie = managerTie(run, club.id);
            if (tie) {
              // Keep the opponent you actually just played.
              if (tie.homeId === club.id) tie.awayId = run.opponentId;
              else tie.homeId = run.opponentId;
            }
          }
          const stageTies = run.bracket[run.stage] ?? [];
          for (let i = 0; i < stageTies.length; i += 1) {
            const tie = stageTies[i] as BracketTie;
            if (tie.homeId === club.id || tie.awayId === club.id) {
              const iAmHome = tie.homeId === club.id;
              tie.homeGoals = iAmHome ? args.gf : args.ga;
              tie.awayGoals = iAmHome ? args.ga : args.gf;
              tie.shootout = args.shootoutScore
                ? (iAmHome ? args.shootoutScore
                  : args.shootoutScore.split("-").reverse().join("-"))
                : null;
              tie.winnerId = args.cupWon ? club.id : run.opponentId;
              tie.played = true;
            } else if (!tie.played) {
              const home = resolveClub(tie.homeId);
              const away = resolveClub(tie.awayId);
              if (home && away) stageTies[i] = simulateBracketTie(home, away);
            }
          }
          // Build the next stage from this stage's winners plus any
          // clubs entering there (in the unified cup the top flight
          // enters at the round of 32). If you went out, the rest of
          // the cup finishes in the background so the champion is known.
          const stageCount = cupStageCount(run);
          const buildNextStage = (fromStage: number): BracketTie[] => {
            const winners = (run.bracket?.[fromStage] ?? [])
              .map((t) => t.winnerId)
              .filter((id): id is string => id !== null);
            const nextStage = fromStage + 1;
            const entrants = run.entrantsByStage?.[nextStage] ?? [];
            const pool = [...winners, ...entrants];
            const carried = nextStage >= stageCount - 1
              ? 1
              : (run.stagePoolSizes?.[nextStage + 1] ?? pool.length / 2)
                - (run.entrantsByStage?.[nextStage + 1]?.length ?? 0);
            const ties = buildStageTies(pool, carried, club.id);
            if (run.bracket) run.bracket[nextStage] = ties;
            return ties;
          };
          if (run.stage < stageCount - 1) {
            buildNextStage(run.stage);
            if (!args.cupWon) {
              for (let s = run.stage + 1; s < stageCount; s += 1) {
                const ties = run.bracket[s] ?? [];
                for (let i = 0; i < ties.length; i += 1) {
                  const tie = ties[i] as BracketTie;
                  if (tie.played) continue;
                  const home = resolveClub(tie.homeId);
                  const away = resolveClub(tie.awayId);
                  if (home && away) ties[i] = simulateBracketTie(home, away);
                }
                if (s < stageCount - 1) buildNextStage(s);
              }
            }
          }
          if (!args.cupWon) {
            run.status = "out";
            pushLog(d, `خرجت من ${run.nameAr} في ${cupStageLabel(run)}.`);
            notes.push(`خرجت من ${run.nameAr}`);
            const championId = run.bracket?.[stageCount - 1]?.[0]?.winnerId;
            const champion = championId ? clubById(championId) : null;
            addNotification(d, "cup", `الخروج من ${run.nameAr}`,
              `${club.nameAr} ودّع ${run.nameAr} من ${cupStageLabel(run)} أمام ${args.opponentName ?? "المنافس"}.${champion ? ` البطولة كملت من غيرك والبطل في النهاية ${champion.nameAr} — شوف الطريق كله في خانة الكؤوس.` : " التركيز دلوقتي على الدوري."}`,
              round);
          } else if (run.stage >= stageCount - 1) {
            run.status = "won";
            const trophyCoins = args.skipped ? 0 : 120;
            const budgetPrizeM = applyTrophyPrize(d, club, "cup");
            d.coins += trophyCoins;
            d.xp += 100;
            d.popularity = Math.min(100, d.popularity + 6);
            d.trophies.push({
              title: run.nameAr, clubName: club.nameAr,
              seasonLabel: seasonLabel(d.seasonYear),
            });
            pushLog(d, `🏆 بطل ${run.nameAr} مع ${club.nameAr}! جائزة البطولة ${fmtMoney(budgetPrizeM, club)} دخلت ميزانية النادي.${trophyCoins ? ` +${trophyCoins} كوين.` : ""}`);
            notes.push(`🏆 بطل ${run.nameAr}! جائزة مالية +${fmtMoney(budgetPrizeM, club)} للميزانية${trophyCoins ? ` · +${trophyCoins} كوين` : ""}`);
            pendingCelebration = {
              title: `بطل ${run.nameAr}! 🏆`,
              subtitle: `${club.nameAr} يرفع الكأس بقيادة ${d.managerName} بعد الفوز في النهائي على ${args.opponentName ?? "المنافس"}${args.shootoutScore ? ` بركلات الترجيح ${args.shootoutScore}` : ""}. ليلة ما تتنسيش!`,
              club, coins: trophyCoins, budgetPrizeM,
            };
            addNotification(d, "cup", `🏆 بطل ${run.nameAr}!`,
              `مبروك! ${club.nameAr} بطل ${run.nameAr}، وجائزة البطولة ${fmtMoney(budgetPrizeM, club)} دخلت ميزانية النادي${trophyCoins ? ` وحصلت على ${trophyCoins} كوين مكافأة` : ""}.`, round);
            addPress(d, `${club.nameAr} بطل ${run.nameAr}!`,
              `رفع ${club.nameAr} كأس ${run.nameAr} بعد نهائي مثير أمام ${args.opponentName ?? "المنافس"}، ليضيف ${d.managerName} لقباً جديداً لسجله التدريبي.`,
              "title", round);
          } else {
            run.stage += 1;
            const nextTie = managerTie(run, club.id);
            if (nextTie) {
              run.opponentId = nextTie.homeId === club.id
                ? nextTie.awayId : nextTie.homeId;
              run.venue = nextTie.homeId === club.id ? "home" : "away";
            }
            run.scheduledRound = cupStageRound(
              run.kind, run.stage, leagueRounds(run.leagueId), stageCount,
            );
            const advanceCoins = args.skipped ? 0 : 5;
            d.coins += advanceCoins;
            notes.push(`تأهلت لـ${cupStageLabel(run)} في ${run.nameAr}${advanceCoins ? ` · +${advanceCoins} كوين` : ""}`);
            const nextOpp = clubById(run.opponentId);
            addNotification(d, "cup", `قرعة ${cupStageLabel(run)} في ${run.nameAr}`,
              `هتواجه ${nextOpp?.nameAr ?? "منافساً جديداً"} ${run.venue === "home" ? "على ملعبك" : "خارج ملعبك"} يوم ${fmtDate(cupDate(d.seasonYear, run.scheduledRound))}، قبل الجولة ${run.scheduledRound} من الدوري. المباراة موجودة في جدول مبارياتك الموحد.`,
              round);
          }
        }
      }
    });
    if (pendingCelebration) setCelebration(pendingCelebration);
    if (pendingBallon) { setBallonSplash(pendingBallon); playTrophy(); }
    if (notes.length > 0) showNotice(notes.join(" · "));
  }

  interface MatchContext {
    won: boolean; drew: boolean; gf: number; ga: number;
    opponentName: string; opponentTier: number;
    competitionName: string; kind: "season" | "cup" | "friendly";
    wasHome: boolean; scorer: string | null;
    seasonState: SeasonState | null;
    derbyName?: string | null;
  }

  const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)] as T;

  /**
   * Press conference after every match: a large, context-aware pool of
   * questions (result, margin, opponent strength, derby, cup, position,
   * scorer, clean sheet, home/away, form, tactics, rotation, youth,
   * board, fans, transfers) and manager replies drawn from three tone
   * pools, so neither the question nor the answers repeat themselves.
   */
  function makePressConference(
    d: CareerState, club: Club, ctx: MatchContext,
  ): CareerState["pressConference"] {
    const pos = ctx.seasonState && ctx.kind === "season"
      ? leagueTable(ctx.seasonState).findIndex((r) => r.club.id === club.id) + 1
      : null;
    const score = `${ctx.gf} - ${ctx.ga}`;
    const bigOpponent = ctx.opponentTier >= club.tier + 3;
    const weakOpponent = ctx.opponentTier <= club.tier - 5;
    const margin = ctx.gf - ctx.ga;
    const questions: string[] = [];
    if (ctx.derbyName && ctx.won) {
      questions.push(
        `كسبت ${ctx.derbyName} (${score})! الجماهير بتهتف باسمك، إحساسك إيه؟`,
        `حسمت الديربي أمام ${ctx.opponentName}. هل دي أهم مباراة في مسيرتك مع ${club.nameAr}؟`,
        `المدينة نامت على ألوان ${club.nameAr} الليلة. الديربي بيتلعب بالقلب ولا بالتكتيك؟`,
        `هل الفوز في ${ctx.derbyName} بيدي الفريق دفعة لموسم كامل ولا فرحة مؤقتة؟`,
        `${ctx.scorer ? `${ctx.scorer} بقى بطل الديربي. ` : ""}إزاي جهزت لاعيبتك نفسياً للماتش ده؟`,
      );
    } else if (ctx.derbyName && !ctx.drew) {
      questions.push(
        `خسرت ${ctx.derbyName} أمام ${ctx.opponentName} (${score}). الجماهير مش هتسامحك بسهولة، ردك إيه؟`,
        `الديربي ضاع منكم. هل اللاعبين ما كانوش قد ضغط الجمهور؟`,
        `هل خسارة الديربي ممكن تهز ثقة الإدارة فيك؟`,
        `إيه الرسالة اللي توجهها لجماهير ${club.nameAr} بعد ليلة زي دي؟`,
        `هل المشكلة كانت تكتيكية ولا اللاعبين دخلوا الماتش خايفين؟`,
      );
    } else if (ctx.derbyName && ctx.drew) {
      questions.push(
        `تعادل في ${ctx.derbyName} (${score}). مين الكسبان الحقيقي الليلة؟`,
        `الديربي خلص تعادل. راضي ولا حاسس إن الفوز كان قريب؟`,
        `هل التعادل في الديربي بيهدي الجماهير ولا بيزود الضغط؟`,
      );
    } else if (ctx.kind === "cup" && ctx.won) {
      questions.push(
        `تأهلتم على حساب ${ctx.opponentName} في ${ctx.competitionName}. الكأس هدف حقيقي ولا بطولة جانبية؟`,
        `عبور صعب أمام ${ctx.opponentName}. تقدر توصل لحد فين في الكأس؟`,
        `مباريات الكأس ما فيهاش تعويض. إزاي بيتغير تحضيرك ليها عن الدوري؟`,
        `هل هتدي فرصة للبدلاء والشباب في الأدوار الجاية ولا هتلعب بالأساسيين؟`,
        `الجماهير بدأت تحلم بالكأس بعد الفوز على ${ctx.opponentName}. الحلم واقعي؟`,
      );
    } else if (ctx.kind === "cup" && !ctx.won) {
      questions.push(
        `خروج من ${ctx.competitionName} أمام ${ctx.opponentName}. هل أهملت الكأس عشان الدوري؟`,
        `ودعتم الكأس بدري. الجماهير شايفة إن ده فشل، ردك؟`,
        `هل الخروج من الكأس هيخلي تركيزكم كله على الدوري ولا هيهز المعنويات؟`,
        `إيه اللي كان ناقص الفريق النهاردة قدام ${ctx.opponentName}؟`,
      );
    } else if (ctx.won && bigOpponent) {
      questions.push(
        `فوز كبير على ${ctx.opponentName} (${score})! هل ده إعلان رسمي إن ${club.nameAr} بقى من الكبار؟`,
        `أسقطتم ${ctx.opponentName} رغم فارق الإمكانيات. إيه سر التفوق التكتيكي النهاردة؟`,
        `الجماهير بتحلم دلوقتي بعد الفوز على ${ctx.opponentName}. تقدر توعدهم بإيه؟`,
        `هل الفوز على فريق بحجم ${ctx.opponentName} بيغير طموحات الموسم؟`,
        `إيه اللحظة اللي حسيت فيها إن الماتش بقى بتاعكم؟`,
        `هل ${ctx.opponentName} استهان بيكم ولا انتوا اللي كنتوا في يومكم؟`,
      );
    } else if (ctx.won && margin >= 3) {
      questions.push(
        `اكتساح ${score} أمام ${ctx.opponentName}. هل ده أفضل أداء لـ${club.nameAr} تحت قيادتك؟`,
        `أهداف كتير وشباك ${ctx.ga === 0 ? "نظيفة" : "اهتزت"} أمام ${ctx.opponentName}. إيه اللي اتغير في الفريق؟`,
        `بعد العرض الهجومي ده، هل هتثبت على نفس التشكيل والخطة؟`,
        `هل النتيجة الكبيرة دي ممكن تخلي اللاعبين يستهينوا بالماتش الجاي؟`,
        `${ctx.scorer ? `${ctx.scorer} تألق النهاردة. ` : ""}هل عندك نجم الفريق الأول ولا القوة في الجماعة؟`,
        `الجماهير طالبت بالمزيد من الأهداف. كنت عايز تكمل هجوم ولا تحافظ على اللاعبين؟`,
      );
    } else if (ctx.won) {
      questions.push(
        `فوز ${score} على ${ctx.opponentName}${pos ? ` والمركز ${pos} في الدوري` : ""}. راضي عن الأداء ولا النتيجة بس؟`,
        `${ctx.scorer ? `${ctx.scorer} حسمها لكم. ` : ""}هل الاعتماد على لحظات فردية مقلقك؟`,
        `ثلاث نقاط غالية أمام ${ctx.opponentName}. الفريق ده سقفه فين الموسم ده؟`,
        `كسبتم بصعوبة أمام ${ctx.opponentName}. إيه اللي محتاج يتصلح قبل الماتش الجاي؟`,
        ctx.ga === 0
          ? `شباك نظيفة وفوز على ${ctx.opponentName}. الدفاع بقى نقطة قوتكم؟`
          : `كسبتم بس استقبلتم ${ctx.ga} ${ctx.ga === 1 ? "هدف" : "أهداف"}. الدفاع لسه بيقلقك؟`,
        ctx.wasHome
          ? `الفوز على ملعبكم قدام الجماهير له طعم تاني. الملعب بقى حصن؟`
          : `فوز خارج الملعب على ${ctx.opponentName}. شخصية الفريق بره ملعبه اتغيرت؟`,
        `هل هتدور التشكيلة الماتش الجاي ولا هتثبت على اللي كسبوا؟`,
        `إيه أصعب لحظة في الماتش من وجهة نظرك على الخط؟`,
      );
    } else if (ctx.drew && ctx.gf === 0) {
      questions.push(
        `تعادل سلبي مع ${ctx.opponentName}. العقم الهجومي بقى مشكلة حقيقية؟`,
        `لا أهداف ولا فرص خطيرة تقريباً أمام ${ctx.opponentName}. الجماهير زهقت، ردك إيه؟`,
        `نقطة من ${ctx.opponentName} بلا أهداف. هتغير الخطة الهجومية؟`,
        `هل المشكلة في صناعة الفرص ولا في إنهائها قدام الجون؟`,
        `هل محتاج مهاجم جديد في فترة الانتقالات الجاية؟`,
        `الدفاع صلب والهجوم صامت. هتضحي بالتوازن عشان الأهداف؟`,
      );
    } else if (ctx.drew) {
      questions.push(
        `تعادل ${score} مع ${ctx.opponentName}. نقطة مكسب ولا نقطتين ضاعوا؟`,
        `تقدمتم و${ctx.opponentName} رجع في النتيجة. ليه الفريق ما بيحافظش على تقدمه؟`,
        `تعادل جديد${pos ? ` والمركز ${pos}` : ""}. هل ${club.nameAr} فريق تعادلات الموسم ده؟`,
        `إيه اللي كان ناقص عشان تقلبوا التعادل لفوز؟`,
        `هل التبديلات اتأخرت النهاردة؟`,
        ctx.wasHome
          ? `تعادل على ملعبكم. الجماهير خرجت محبطة، حاسس بيهم؟`
          : `نقطة من ملعب ${ctx.opponentName}. دي نتيجة إيجابية ولا لأ؟`,
      );
    } else if (!ctx.won && weakOpponent) {
      questions.push(
        `خسارة ${score} من ${ctx.opponentName} الأضعف على الورق! إزاي تفسر اللي حصل؟`,
        `الجماهير غاضبة بعد السقوط أمام ${ctx.opponentName}. هل اللاعبين استهانوا بالمنافس؟`,
        `هزيمة مهينة أمام ${ctx.opponentName}${ctx.wasHome ? " على ملعبكم" : ""}. من المسؤول؟`,
        `هل دي أسوأ مباراة ليك مع ${club.nameAr}؟`,
        `هل هتعاقب اللاعبين ولا هتحتويهم بعد الليلة دي؟`,
        `الماتشات اللي زي دي هي اللي بتضيع البطولات. متفق؟`,
      );
    } else if (!ctx.won && margin <= -3) {
      questions.push(
        `هزيمة ثقيلة ${score} أمام ${ctx.opponentName}. هل المنظومة الدفاعية انهارت؟`,
        `استقبلتم ${ctx.ga} أهداف من ${ctx.opponentName}. هتعمل تغييرات جذرية؟`,
        `بعد الفضيحة دي، هل لسه واثق إن اللاعبين وراك؟`,
        `هل فكرت تستقيل بعد ليلة زي دي؟`,
        `إيه أول حاجة هتعملها في التمرين الجاي؟`,
        `الجماهير طالبت برحيلك من المدرجات. سمعتها؟ وردك إيه؟`,
      );
    } else {
      questions.push(
        `خسارة ${score} أمام ${ctx.opponentName}${pos ? ` والمركز ${pos}` : ""}. هل منصبك في خطر؟`,
        `أداء باهت أمام ${ctx.opponentName}. إيه خطتك للخروج من النفق ده؟`,
        `النتائج بتتأرجح من ماتش للتاني. فين شخصية ${club.nameAr}؟`,
        `هل الإدارة لسه داعماك بعد خسارة ${ctx.opponentName}؟`,
        ctx.gf === 0
          ? `من غير ما تسجلوا ولا هدف. الهجوم محتاج إعادة بناء؟`
          : `سجلتم وخسرتم برضه. المشكلة دفاعية بحتة؟`,
        `هل الإرهاق البدني وتراكم الماتشات أثر على الفريق النهاردة؟`,
        `لو رجع بيك الوقت لبداية الماتش، هتغير إيه في التشكيلة؟`,
        `هل الخسارة دي هتخليك تغير الخطة والتكتيك من جذورهم؟`,
      );
    }
    // Situational questions that fit almost any match, mixed in so the
    // conference keeps surprising the manager.
    const situational = [
      `هل هتدور التشكيلة الفترة الجاية عشان الإرهاق البدني ولا هتثبت على الأساسيين؟`,
      `الشباب بيطلبوا فرصة أكبر. هنشوف وجوه جديدة قريب؟`,
      `هل الفريق محتاج تدعيمات في فترة الانتقالات الجاية؟ وفي أي مركز؟`,
      `علاقتك بالإدارة عاملة إيه اليومين دول؟`,
      `الجماهير بتطالبك بطموح أكبر. سقف ${club.nameAr} الحقيقي فين؟`,
      `هل الضغط الإعلامي بيأثر على قراراتك في التشكيلة؟`,
      `إيه تقييمك لموسمك لحد دلوقتي من عشرة؟`,
      `هل عندك لاعب لا يمس مهما كان مستواه؟`,
      `التكتيك ولا الروح: إيه الأهم في كورة النهاردة؟`,
      `هل بتتابع نتائج المنافسين وبتحسبها ولا مركز مع فريقك بس؟`,
      pos !== null && pos <= 3
        ? `المركز ${pos} دلوقتي. اللقب هدف معلن ولا لسه بدري على الكلام ده؟`
        : pos !== null && pos >= 14
          ? `المركز ${pos} قريب من منطقة الخطر. قلقان من الهبوط؟`
          : `المركز ${pos ?? "—"} في نص الجدول. ده مكان ${club.nameAr} الطبيعي؟`,
      `هل عقدك ومستقبلك مع ${club.nameAr} محسومين ولا فيه كلام؟`,
    ];
    const pool = [...questions, ...situational];
    // Never ask the exact same question twice in a row.
    const previous = d.pressConference?.question.replace("الصحافة بتسألك: ", "");
    const fresh = pool.filter((q) => q !== previous);
    const question = `الصحافة بتسألك: ${pick(fresh.length > 0 ? fresh : pool)}`;

    type ConfOption = NonNullable<CareerState["pressConference"]>["options"][number];
    const confident: ConfOption[] = [
      { text: "بثقة: «إحنا بنبني فريق بطل، والنتائج هتتكلم عننا»", popularity: 2, morale: true,
        quote: `قال ${d.managerName} بثقة: «إحنا بنبني فريق بطل في ${club.nameAr}، والنتائج هتتكلم عننا».` },
      { text: "بصراحة: «اللاعبين نفذوا الخطة بالحرف، والفضل ليهم»", popularity: 2, morale: true,
        quote: `أشاد ${d.managerName} بلاعبيه: «نفذوا الخطة بالحرف، والفضل كله ليهم».` },
      { text: "بتحمل المسؤولية: «الغلط غلطي، وأنا اللي هصلحه»", popularity: 2, morale: true,
        quote: `تحمل ${d.managerName} المسؤولية: «الغلط غلطي، وأنا اللي هصلحه».` },
      { text: "للجماهير: «جمهورنا هو اللاعب رقم 12، وكل اللي بنعمله عشانهم»", popularity: 3, morale: false,
        quote: `وجه ${d.managerName} رسالة للجماهير: «جمهورنا هو اللاعب رقم 12، وكل اللي بنعمله عشانهم».` },
      { text: "بطموح: «سقفنا أعلى من كده بكتير، ولسه ما شفتوش أفضل نسخة مننا»", popularity: 2, morale: true,
        quote: `رفع ${d.managerName} سقف الطموحات: «لسه ما شفتوش أفضل نسخة من ${club.nameAr}».` },
      { text: "بفخر: «الفريق ده عنده شخصية، وبيظهر وقت الشدة»", popularity: 2, morale: true,
        quote: `أكد ${d.managerName}: «فريق ${club.nameAr} عنده شخصية وبيظهر وقت الشدة».` },
      { text: "بوعد: «هنعوض الجماهير، والرد هيكون في الملعب»", popularity: 2, morale: true,
        quote: `وعد ${d.managerName} الجماهير: «الرد هيكون في الملعب، مش في الكلام».` },
      { text: "بإيمان: «أنا واثق في كل لاعب في أوضة اللبس دي»", popularity: 1, morale: true,
        quote: `دافع ${d.managerName} عن لاعبيه: «أنا واثق في كل لاعب في أوضة اللبس دي».` },
    ];
    const calm: ConfOption[] = [
      { text: "بهدوء: «بنشتغل ماتش بماتش ومش بنبص بعيد»", popularity: 1, morale: false,
        quote: `أكد ${d.managerName}: «بنشتغل ماتش بماتش في ${club.nameAr} ومش بنبص بعيد».` },
      { text: "بتواضع: «لسه بدري، والموسم طويل ومليان مفاجآت»", popularity: 1, morale: false,
        quote: `حذر ${d.managerName} من الفرحة المبكرة: «لسه بدري والموسم طويل».` },
      { text: "بدبلوماسية: «هنراجع الماتش بالفيديو ونتعلم منه»", popularity: 1, morale: false,
        quote: `قال ${d.managerName}: «هنراجع الماتش بالفيديو ونتعلم منه».` },
      { text: "بتركيز: «الماتش الجاي هو الأهم، وخلاص قفلنا الصفحة دي»", popularity: 1, morale: true,
        quote: `أكد ${d.managerName}: «الماتش الجاي هو الأهم، وقفلنا صفحة النهاردة».` },
      { text: "بواقعية: «الكورة مكسب وخسارة، المهم رد الفعل»", popularity: 1, morale: false,
        quote: `قال ${d.managerName} بواقعية: «الكورة مكسب وخسارة، المهم رد الفعل».` },
      { text: "بحكمة: «مش هنفرح زيادة ولا هننهار، التوازن هو السر»", popularity: 1, morale: false,
        quote: `دعا ${d.managerName} للتوازن: «مش هنفرح زيادة ولا هننهار».` },
      { text: "باختصار: «الأداء بيتحسن، والأرقام هتيجي مع الوقت»", popularity: 1, morale: false,
        quote: `لخص ${d.managerName} المشهد: «الأداء بيتحسن، والأرقام هتيجي مع الوقت».` },
      { text: "بهدوء تام: «هنصحح الأخطاء في التمرين، ده شغلنا»", popularity: 1, morale: true,
        quote: `قال ${d.managerName}: «هنصحح الأخطاء في التمرين، ده شغلنا».` },
    ];
    const bold: ConfOption[] = [
      { text: "بتحدي: «اللي مش عاجبه أداؤنا يستنى آخر الموسم»", popularity: -1, morale: true,
        quote: `تحدى ${d.managerName} منتقديه: «اللي مش عاجبه أداء ${club.nameAr} يستنى آخر الموسم».` },
      { text: "بغرور: «أنا عارف أنا بعمل إيه، والباقي يتفرج»", popularity: -2, morale: true,
        quote: `أثار ${d.managerName} الجدل: «أنا عارف أنا بعمل إيه، والباقي يتفرج».` },
      { text: "بحدة: «التحكيم والظروف كانوا ضدنا النهاردة»", popularity: -1, morale: false,
        quote: `اشتكى ${d.managerName}: «التحكيم والظروف كانوا ضدنا النهاردة».` },
      { text: "بسخرية: «الصحافة بتحب الدراما أكتر من الكورة»", popularity: -1, morale: true,
        quote: `سخر ${d.managerName} من الأسئلة: «الصحافة بتحب الدراما أكتر من الكورة».` },
      { text: "باستفزاز: «خلي المنافسين يقلقوا مننا، إحنا جايين»", popularity: -1, morale: true,
        quote: `استفز ${d.managerName} المنافسين: «خليهم يقلقوا مننا، إحنا جايين».` },
      { text: "بصراحة جارحة: «فيه لاعبين لازم يراجعوا نفسهم»", popularity: -2, morale: false,
        quote: `هاجم ${d.managerName} بعض لاعبيه علناً: «فيه لاعبين لازم يراجعوا نفسهم».` },
      { text: "بثقة زايدة: «الموسم ده بتاعنا، اكتبوها عندكم»", popularity: -1, morale: true,
        quote: `أعلن ${d.managerName} بثقة: «الموسم ده بتاعنا، اكتبوها عندكم».` },
      { text: "ببرود: «الكلام ما بيكسبش ماتشات، فمش هرد على كل سؤال»", popularity: -2, morale: false,
        quote: `أنهى ${d.managerName} المؤتمر ببرود: «الكلام ما بيكسبش ماتشات».` },
    ];
    return {
      question,
      round: ctx.seasonState?.currentRound ?? 1,
      seasonYear: d.seasonYear,
      options: [pick(confident), pick(calm), pick(bold)]
        .sort(() => Math.random() - 0.5),
    };
  }

  /** Ultras' chants and criticism, by result, margin and opponent. */
  function fanReaction(
    club: Club, ctx: Omit<MatchContext, "competitionName" | "scorer" | "seasonState">,
  ): { headline: string; body: string } {
    const score = `${ctx.gf} - ${ctx.ga}`;
    const bigOpponent = ctx.opponentTier >= club.tier + 3;
    const weakOpponent = ctx.opponentTier <= club.tier - 5;
    const margin = ctx.gf - ctx.ga;
    if (ctx.derbyName && ctx.won) {
      return pick([
        {
          headline: `🔥 ألتراس ${club.nameAr}: «الديربي بتاعنا.. والمدينة بتاعتنا!»`,
          body: `لم تنم جماهير ${club.nameAr} بعد حسم ${ctx.derbyName} أمام ${ctx.opponentName} (${score})، وهتفت طوال الليل: «الديربي بتاعنا.. والمدينة بتاعتنا!» ورفعت صورة المدرب في المدرجات.`,
        },
        {
          headline: `🔥 مدرجات ${club.nameAr} تحتفل بملك الديربي`,
          body: `تحولت شوارع المدينة لاحتفالات جماهير ${club.nameAr} بعد الفوز على الغريم ${ctx.opponentName}، وهتف الألتراس: «ملك الديربي.. ملك الديربي!»`,
        },
      ]);
    }
    if (ctx.derbyName && !ctx.drew) {
      return {
        headline: `🔥 غضب جماهير ${club.nameAr} بعد خسارة ${ctx.derbyName}`,
        body: `انفجرت جماهير ${club.nameAr} غضباً بعد الخسارة من الغريم ${ctx.opponentName} (${score})، وهتفت: «الديربي مش هزار.. عايزين رد اعتبار!» وطالبت الإدارة واللاعبين بالاعتذار.`,
      };
    }
    if (ctx.won && bigOpponent) {
      return pick([
        {
          headline: `مدرجات ${club.nameAr} تشتعل: «الكبار بيقعوا قدامنا!»`,
          body: `لم تتوقف هتافات جماهير ${club.nameAr} بعد إسقاط ${ctx.opponentName} (${score}): «إحنا ${club.nameAr}.. الكبار بيقعوا قدامنا!»، ورفع الألتراس لافتة: «الليلة دي للتاريخ».`,
        },
        {
          headline: `ألتراس ${club.nameAr}: «مفيش مستحيل مع المدرب ده»`,
          body: `احتفلت جماهير ${club.nameAr} حتى الفجر بعد الفوز على ${ctx.opponentName}، وهتفت باسم المدرب: «مفيش مستحيل.. مفيش مستحيل مع المدرب ده!»`,
        },
      ]);
    }
    if (ctx.won && margin >= 3) {
      return pick([
        {
          headline: `هتافات ${club.nameAr}: «أربعة.. خمسة.. عايزين أكتر!»`,
          body: `طالب جمهور ${club.nameAr} بالمزيد من الأهداف طوال اكتساح ${ctx.opponentName} (${score})، وتحولت المدرجات لمهرجان: «أربعة.. خمسة.. عايزين أكتر!»`,
        },
        {
          headline: `جماهير ${club.nameAr} ترقص بعد عرض ${score}`,
          body: `موجة مكسيكية وهتافات متواصلة في مدرجات ${club.nameAr} بعد العرض الكبير أمام ${ctx.opponentName}: «اللعب الحلو ده بتاعنا إحنا!»`,
        },
      ]);
    }
    if (ctx.won) {
      return pick([
        {
          headline: `جمهور ${club.nameAr} يهتف: «بالروح والدم.. الفوز لينا»`,
          body: `خرجت جماهير ${club.nameAr} سعيدة بعد الفوز على ${ctx.opponentName} (${score})، وهتفت: «بالروح والدم.. الفوز لينا!» رغم صعوبة المباراة.`,
        },
        {
          headline: `مدرجات ${club.nameAr} تشكر اللاعبين بعد فوز ${ctx.opponentName}`,
          body: `صفق جمهور ${club.nameAr} طويلاً للاعبين بعد حسم مواجهة ${ctx.opponentName} (${score}): «رجالة.. رجالة.. دايماً رجالة!»`,
        },
      ]);
    }
    if (ctx.drew && ctx.gf === 0) {
      return pick([
        {
          headline: `صفارات استهجان في مدرجات ${club.nameAr}: «عايزين كورة!»`,
          body: `أطلقت جماهير ${club.nameAr} صفارات الاستهجان بعد التعادل السلبي مع ${ctx.opponentName}، وهتف الألتراس: «عايزين كورة.. عايزين أهداف!»`,
        },
        {
          headline: `جمهور ${club.nameAr} ينام في المدرجات من الملل`,
          body: `سخرت جماهير ${club.nameAr} من الأداء الباهت أمام ${ctx.opponentName} ورفعت لافتة: «صحونا لما ييجي جول».`,
        },
      ]);
    }
    if (ctx.drew) {
      return pick([
        {
          headline: `انقسام في مدرجات ${club.nameAr} بعد تعادل ${ctx.opponentName}`,
          body: `بين راضٍ بنقطة وغاضب من ضياع الفوز، انقسم جمهور ${club.nameAr} بعد التعادل ${score} مع ${ctx.opponentName}، وهتف البعض: «كنا نقدر نكسب!»`,
        },
        {
          headline: `ألتراس ${club.nameAr}: «التعادل مش طموحنا»`,
          body: `رفع ألتراس ${club.nameAr} لافتة بعد التعادل مع ${ctx.opponentName}: «التعادل مش طموحنا.. عايزين الفوز وبس».`,
        },
      ]);
    }
    if (!ctx.won && weakOpponent) {
      return pick([
        {
          headline: `غضب عارم في مدرجات ${club.nameAr}: «عيب.. عيب!»`,
          body: `انفجرت جماهير ${club.nameAr} غضباً بعد الخسارة من ${ctx.opponentName} (${score})، وهتفت ضد اللاعبين: «عيب عليكم.. ده مش ${club.nameAr}!» وطالبت الإدارة بالتدخل.`,
        },
        {
          headline: `ألتراس ${club.nameAr} يهدد بمقاطعة المباريات`,
          body: `بعد السقوط المهين أمام ${ctx.opponentName}، أعلن ألتراس ${club.nameAr} غضبه: «اللي مش قد التيشيرت يمشي!»، ولوح بمقاطعة المباراة القادمة.`,
        },
      ]);
    }
    if (!ctx.won && margin <= -3) {
      return pick([
        {
          headline: `مدرجات ${club.nameAr} تخلو قبل النهاية: «فضيحة!»`,
          body: `غادرت جماهير ${club.nameAr} المدرجات قبل صافرة النهاية بعد الهزيمة الثقيلة من ${ctx.opponentName} (${score})، وسط هتافات: «فضيحة.. فضيحة!»`,
        },
        {
          headline: `جمهور ${club.nameAr} يطالب برحيل المدرب`,
          body: `بعد استقبال ${ctx.ga} أهداف من ${ctx.opponentName}، هتف جمهور ${club.nameAr} ضد المدرب: «امشي.. امشي!» في مشهد لم يتكرر كثيراً.`,
        },
      ]);
    }
    return pick([
      {
        headline: `حسرة في مدرجات ${club.nameAr} بعد خسارة ${ctx.opponentName}`,
        body: `خرجت جماهير ${club.nameAr} حزينة بعد الخسارة ${score} أمام ${ctx.opponentName}، لكنها هتفت للاعبين: «هنفضل وراكم.. بس عوضونا الماتش الجاي!»`,
      },
      {
        headline: `ألتراس ${club.nameAr}: «الخسارة وجعتنا.. والرد في الملعب»`,
        body: `رفع ألتراس ${club.nameAr} لافتة بعد خسارة ${ctx.opponentName}: «الخسارة وجعتنا، والرد يكون في الملعب مش في الكلام».`,
      },
    ]);
  }

  function makeIncomingOffer(d: CareerState, club: Club): IncomingOffer | null {
    const squadAvg = club.players.reduce((a, p) => a + p.rating, 0) / Math.max(1, club.players.length);
    const candidates = club.players.filter((p) => p.rating >= squadAvg - 2);
    const player = candidates[Math.floor(Math.random() * candidates.length)];
    if (!player) return null;
    const key = eff.keyOf.get(`${club.id}|${player.name}`);
    if (!key) return null;
    if (d.offersIn.some((o) => o.playerKey === key && o.status === "pending")) return null;
    // Realistic suitors only: a club near the player's level that he would
    // actually join. Arsenal do not bid for El Qanah squad players.
    const buyers = ALL_CLUBS
      .map((c) => resolveClub(c.id) ?? c)
      .filter((c) => c.id !== club.id
        && buyerTargetsPlayer(c, player, club)
        && playerAcceptsMove(player, club, c).accept)
      .sort((a, b) => Math.abs(a.tier - player.rating)
        - Math.abs(b.tier - player.rating))
      .slice(0, 14);
    const buyer = buyers[Math.floor(Math.random() * buyers.length)];
    if (!buyer) return null;
    const amountM = Math.round(marketValue(player, club) * (0.9 + Math.random() * 0.4) * 10) / 10;
    return {
      id: `${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
      playerKey: key, playerName: player.name, buyerClubId: buyer.id,
      amountM, status: "pending", seasonYear: d.seasonYear,
    };
  }

  /** Clubs that can appear in a knockout bracket with the manager's club. */
  function bracketPool(
    d: CareerState, club: Club, kind: "cup" | "continental", compId: string,
  ): Club[] {
    if (kind === "cup") {
      return leagueClubIds(club.leagueId, d)
        .map((id) => resolveClub(id))
        .filter((c): c is Club => c !== null && c.id !== club.id)
        .sort((a, b) => b.tier - a.tier);
    }
    const confederation = countryOf(club.leagueId)?.confederation;
    const leagues = COUNTRIES
      .filter((c) => c.confederation === confederation && !c.upperLeagueId)
      .map((c) => c.leagueId);
    const all = leagues.flatMap((leagueId) => leagueClubIds(leagueId, d))
      .map((id) => resolveClub(id))
      .filter((c): c is Club => c !== null && c.id !== club.id)
      .sort((a, b) => b.tier - a.tier);
    // Second-tier continental cups draw from just below the elite.
    const offset = compId === "uel" || compId === "caf-cc" ? 10
      : compId === "uecl" ? 22 : 0;
    return all.slice(offset, offset + 40);
  }

  /**
   * Build a full knockout bracket from `stage` onward: the manager's tie
   * plus every other tie, so the whole path to the final is visible.
   */
  function buildBracket(
    d: CareerState, club: Club, kind: "cup" | "continental",
    compId: string, stage: number,
  ): BracketTie[][] {
    const clubsNeeded = Math.pow(2, CUP_STAGES.length - stage);
    const pool = bracketPool(d, club, kind, compId);
    // Mix of strong and weaker draws, like a real cup draw.
    const shuffledPool = [...pool].sort(() => Math.random() - 0.5);
    const others = shuffledPool.slice(0, clubsNeeded - 1);
    const ids = [club.id, ...others.map((c) => c.id)]
      .sort(() => Math.random() - 0.5);
    const ties: BracketTie[] = [];
    for (let i = 0; i + 1 < ids.length; i += 2) {
      ties.push({
        homeId: ids[i] as string, awayId: ids[i + 1] as string,
        homeGoals: 0, awayGoals: 0, shootout: null,
        winnerId: null, played: false,
      });
    }
    const bracket: BracketTie[][] = CUP_STAGES.map(() => []);
    bracket[stage] = ties;
    return bracket;
  }

  function managerTie(run: CupRun, clubId: string): BracketTie | null {
    return (run.bracket?.[run.stage] ?? [])
      .find((t) => t.homeId === clubId || t.awayId === clubId) ?? null;
  }

  /**
   * Draw one cup stage: `pool` clubs compete for `carried` places in
   * the next stage. When the pool is bigger than twice the places,
   * some clubs get a bye (awayId "") and the rest play preliminary
   * ties. The manager's club always plays — never a bye.
   */
  function buildStageTies(
    pool: string[], carried: number, managerClubId: string,
  ): BracketTie[] {
    const tiesCount = Math.max(0, pool.length - carried);
    const byeCount = Math.max(0, pool.length - tiesCount * 2);
    const shuffled = [...pool].sort(() => Math.random() - 0.5);
    const byes: string[] = [];
    const playing: string[] = [];
    for (const id of shuffled) {
      if (byes.length < byeCount && id !== managerClubId) byes.push(id);
      else playing.push(id);
    }
    // If the manager was the only club left for a bye slot, swap.
    while (byes.length < byeCount && playing.length > 0) {
      const idx = playing.findIndex((id) => id !== managerClubId);
      if (idx < 0) break;
      byes.push(playing.splice(idx, 1)[0] as string);
    }
    const ties: BracketTie[] = [];
    for (let i = 0; i + 1 < playing.length; i += 2) {
      ties.push({
        homeId: playing[i] as string, awayId: playing[i + 1] as string,
        homeGoals: 0, awayGoals: 0, shootout: null,
        winnerId: null, played: false,
      });
    }
    for (const id of byes) {
      ties.push({
        homeId: id, awayId: "", homeGoals: 0, awayGoals: 0,
        shootout: null, winnerId: id, played: true,
      });
    }
    return ties.sort(() => Math.random() - 0.5);
  }

  interface UnifiedCupPlan {
    labels: string[];
    entrantsByStage: string[][];
    poolSizes: number[];
    managerEntryStage: number;
    divisions: number;
  }

  /**
   * ONE domestic cup for the whole country, however many divisions it
   * has. Lower divisions start in the preliminary rounds and play each
   * other until the survivors complete the round of 32, where the top
   * flight enters — like the real Egypt Cup (4 divisions) and FA Cup.
   * Single-division countries get preliminaries only when the field
   * needs trimming to a power of two.
   */
  function planUnifiedCup(d: CareerState, club: Club): UnifiedCupPlan {
    const chain = divisionChain(club.leagueId);
    const divisions = chain.map((c) =>
      leagueClubIds(c.leagueId, d).filter((id) => resolveClub(id) !== null));
    const knockoutLabels = (target: number): string[] =>
      target >= 32
        ? ["دور الـ32", "دور الـ16", "ربع النهائي", "نصف النهائي", "النهائي"]
        : target === 16 ? [...CUP_STAGES]
        : target === 8 ? ["ربع النهائي", "نصف النهائي", "النهائي"]
        : ["نصف النهائي", "النهائي"];
    const prelimLabels = (count: number): string[] =>
      count <= 0 ? []
      : count === 1 ? ["الدور التمهيدي"]
      : count === 2 ? ["الدور التمهيدي الأول", "الدور التمهيدي الأخير"]
      : ["الدور التمهيدي الأول", "الدور التمهيدي الثاني",
        "الدور التمهيدي الأخير"].slice(0, count);

    if (chain.length < 2) {
      const all = divisions[0] ?? [];
      const target = all.length >= 32 ? 32
        : all.length >= 16 ? 16 : all.length >= 8 ? 8 : 4;
      if (all.length <= target) {
        const labels = knockoutLabels(target);
        return {
          labels,
          entrantsByStage: labels.map((_, i) => (i === 0 ? all : [])),
          poolSizes: labels.map((_, i) => target / Math.pow(2, i)),
          managerEntryStage: 0, divisions: 1,
        };
      }
      const labels = [...prelimLabels(1), ...knockoutLabels(target)];
      return {
        labels,
        entrantsByStage: labels.map((_, i) => (i === 0 ? all : [])),
        poolSizes: [all.length,
          ...knockoutLabels(target).map((_, i) => target / Math.pow(2, i))],
        managerEntryStage: 0, divisions: 1,
      };
    }

    const top = divisions[0] ?? [];
    const survivors = Math.max(2, 32 - top.length);
    // Staggered entry: the lowest divisions first, the second division
    // a round later, the top flight at the round of 32.
    const lowerGroups: string[][] = chain.length >= 3
      ? [divisions.slice(2).flat(), divisions[1] ?? []]
      : [divisions[1] ?? []];
    const entrants: string[][] = [];
    const pools: number[] = [];
    let pool = (lowerGroups[0] ?? []).length;
    entrants.push(lowerGroups[0] ?? []);
    pools.push(pool);
    for (const group of lowerGroups.slice(1)) {
      pool = Math.ceil(pool / 2) + group.length;
      entrants.push(group);
      pools.push(pool);
    }
    // Preliminary rounds halve the field until one round can trim it
    // to exactly the survivors who complete the round of 32 (byes
    // cover the odd numbers, like the real draw).
    while (pool > survivors * 2) {
      pool = Math.ceil(pool / 2);
      entrants.push([]);
      pools.push(pool);
    }
    const prelimCount = pools.length;
    const labels = [...prelimLabels(prelimCount), ...knockoutLabels(32)];
    entrants.push(top);
    pools.push(32);
    for (let size = 16; size >= 2; size /= 2) {
      entrants.push([]);
      pools.push(size);
    }
    const divIdx = divisionIndex(club.leagueId);
    const managerEntryStage = divIdx === 0 ? prelimCount
      : chain.length >= 3 && divIdx === 1 ? 1 : 0;
    return {
      labels, entrantsByStage: entrants, poolSizes: pools,
      managerEntryStage, divisions: chain.length,
    };
  }

  /**
   * Schedule this season's knockout competitions inside the unified
   * calendar: domestic cup always, continental ones the club qualified
   * for. `fromRound` > 1 (joining mid-season) starts at the first stage
   * still ahead in the calendar.
   */
  function scheduleCupRuns(d: CareerState, club: Club, fromRound = 1) {
    const country = countryOf(club.leagueId);
    if (!country) return;
    const totalRounds = leagueRounds(club.leagueId);
    const comps = country.competitions.filter(
      (c) => c.kind === "cup"
        || (c.kind === "continental" && d.qualified.includes(c.id)
          // Continental qualification belongs to the club that earned
          // it; a lower-division club never inherits it by signing you.
          && d.qualifiedClubId === club.id),
    );
    for (const comp of comps) {
      const kind = comp.kind === "continental" ? "continental" : "cup";
      const existing = d.cupRuns.find(
        (r) => r.compId === comp.id && r.seasonYear === d.seasonYear,
      );
      if (existing) continue;
      if (kind === "continental" && comp.format) {
        // Current-system continental competition: league phase (UEFA),
        // groups home & away (CAF/Libertadores) or two-legged knockout.
        const run = createContinentalRun({ comp, club, career: d });
        d.cupRuns.push(run);
        const opp = clubById(run.opponentId);
        const systemText = comp.format === "leaguePhase"
          ? `مرحلة دوري من 36 فريقاً و${comp.id === "uecl" ? 6 : 8} مباريات: أول 8 لدور الـ16 مباشرة، ومن 9 إلى 24 ملحق ذهاب وإياب، ثم أدوار إقصائية ذهاب وإياب`
          : comp.format === "groups"
            ? "16 فريقاً في 4 مجموعات ذهاباً وإياباً، أول وثاني كل مجموعة لربع النهائي والأدوار الإقصائية ذهاب وإياب"
            : "16 فريقاً، أدوار إقصائية ذهاب وإياب حتى النهائي";
        addNotification(d, "cup", `قرعة ${comp.nameAr} ⭐`,
          `${club.nameAr} في ${comp.nameAr} بنظامها الحالي: ${systemText}. أول مباراة: ${run.phase} ضد ${opp?.nameAr ?? "منافس"} ${run.venue === "home" ? "على ملعبك" : "خارج ملعبك"} يوم ${fmtDate(cupDate(d.seasonYear, run.scheduledRound))}. الجدول والطريق كله في خانة الكؤوس وجدولك الموحد، وبطل البطولة يتأهل لكأس العالم للأندية آخر الموسم.`,
          fromRound);
        addPress(d, `قرعة ${comp.nameAr}: ${club.nameAr} يبدأ المشوار القاري`,
          `أسفرت قرعة ${comp.nameAr} عن مواجهة ${club.nameAr} بقيادة ${d.managerName} لفريق ${opp?.nameAr ?? "منافسه"} في ${run.phase}، وسط طموحات جماهيرية كبيرة بكتابة تاريخ قاري جديد.`,
          "cup", fromRound);
        continue;
      }
      // Domestic cup: ONE unified cup for every division of the
      // country. Lower divisions play the preliminary rounds; the top
      // flight enters at the round of 32.
      const plan = planUnifiedCup(d, club);
      const stageCount = plan.labels.length;
      let stage = plan.managerEntryStage;
      while (stage < stageCount - 1
        && cupStageRound(kind, stage, totalRounds, stageCount) < fromRound) {
        stage += 1;
      }
      if (cupStageRound(kind, stage, totalRounds, stageCount) < fromRound) continue;
      // Build the bracket up to the manager's first tie: earlier
      // stages (preliminaries he is not in, or rounds already past
      // when joining mid-season) are simulated so the draw is real.
      const bracket: BracketTie[][] = plan.labels.map(() => []);
      let carriedWinners: string[] = [];
      for (let sIdx = 0; sIdx <= stage; sIdx += 1) {
        const pool = [...carriedWinners, ...(plan.entrantsByStage[sIdx] ?? [])];
        const carried = sIdx >= stageCount - 1
          ? 1
          : (plan.poolSizes[sIdx + 1] ?? pool.length / 2)
            - (plan.entrantsByStage[sIdx + 1]?.length ?? 0);
        const ties = buildStageTies(pool, carried, club.id);
        bracket[sIdx] = ties;
        if (sIdx < stage) {
          for (let i = 0; i < ties.length; i += 1) {
            const tie = ties[i] as BracketTie;
            if (tie.played) continue;
            const home = resolveClub(tie.homeId);
            const away = resolveClub(tie.awayId);
            if (!home || !away) continue;
            const played = simulateBracketTie(home, away);
            // Joining mid-season: your club already came through the
            // rounds played before you arrived.
            if (tie.homeId === club.id || tie.awayId === club.id) {
              played.winnerId = club.id;
              if (played.homeGoals === played.awayGoals) {
                if (tie.homeId === club.id) played.homeGoals += 1;
                else played.awayGoals += 1;
                played.shootout = null;
              } else if ((tie.homeId === club.id)
                !== (played.homeGoals > played.awayGoals)) {
                const tmp = played.homeGoals;
                played.homeGoals = played.awayGoals;
                played.awayGoals = tmp;
                played.shootout = played.shootout
                  ? played.shootout.split("-").reverse().join("-") : null;
              }
            }
            ties[i] = played;
          }
          carriedWinners = ties
            .map((t) => t.winnerId)
            .filter((id): id is string => id !== null);
        }
      }
      const tie = (bracket[stage] ?? [])
        .find((t) => t.homeId === club.id || t.awayId === club.id);
      if (!tie || !tie.awayId || !tie.homeId) continue;
      const run: CupRun = {
        compId: comp.id, nameAr: comp.nameAr, leagueId: club.leagueId, kind,
        stage,
        opponentId: tie.homeId === club.id ? tie.awayId : tie.homeId,
        venue: tie.homeId === club.id ? "home" : "away",
        scheduledRound: cupStageRound(kind, stage, totalRounds, stageCount),
        status: "alive", seasonYear: d.seasonYear, results: [], bracket,
        stageLabels: plan.labels,
        entrantsByStage: plan.entrantsByStage,
        stagePoolSizes: plan.poolSizes,
        clubId: club.id,
      };
      d.cupRuns.push(run);
      const opp = clubById(run.opponentId);
      const divIdx = divisionIndex(club.leagueId);
      const systemText = plan.divisions < 2
        ? ""
        : divIdx === 0
          ? ` دي كأس موحدة لكل درجات الدولة: الدرجات الأقل لعبت الأدوار التمهيدية، وأندية الدرجة الأولى بتدخل من دور الـ32.`
          : ` دي كأس موحدة لكل درجات الدولة: بتبدأ من الأدوار التمهيدية مع فرق الدرجات الأقل، وهدفك توصل لدور الـ32 حيث بتدخل أندية الدرجة الأولى.`;
      addNotification(d, "cup", `قرعة ${comp.nameAr}`,
        `${club.nameAr} هيواجه ${opp?.nameAr ?? "منافساً"} في ${plan.labels[stage]} يوم ${fmtDate(cupDate(d.seasonYear, run.scheduledRound))} ${run.venue === "home" ? "على ملعبك" : "خارج ملعبك"}، قبل الجولة ${run.scheduledRound} من الدوري.${systemText} طريقك الكامل في البطولة ونتائج باقي المباريات موجودة في خانة الكؤوس.`,
        fromRound);
    }
  }

  /**
   * Post-season tournaments (Club World Cup, league playoffs) survive
   * into the new season if the manager starts it before playing them:
   * they become due immediately, like a summer tournament squeezed in
   * before the league kicks off.
   */
  function preservedPostSeasonRuns(d: CareerState, clubId: string): CupRun[] {
    return d.cupRuns
      .filter((r) => r.status === "alive" && r.clubId === clubId
        && (r.format === "cwc" || r.format === "playoffs"))
      .map((r) => ({ ...r, seasonYear: d.seasonYear,
        // CWC waits for its fixed summer window after the league ends.
        scheduledRound: r.format === "cwc" ? 999 : 1 }));
  }

  function playCupMatch(compId: string) {
    const run = career.cupRuns.find((r) => r.compId === compId && r.status === "alive");
    const club = contractClub;
    if (!run || !club) return;
    if (run.clubId && run.clubId !== club.id) return;
    if (season && season.myClubId !== club.id) return;
    const opp = resolveClub(run.opponentId);
    if (!opp) return;
    setMyClubId(club.id);
    setOpponentId(opp.id);
    const unavailable = season && season.myClubId === club.id
      && !seasonFinished(season)
      ? unavailableNames(season, club.id)
      : new Set<string>();
    const cleanLineup = sanitizeLineup(club, formation, lineup, unavailable);
    setLineup(cleanLineup);
    setVenue(run.venue);
    setCompetitionId(run.kind === "continental" ? "continental" : "cup");
    const kind = run.format && run.format !== "knockout"
      ? nextMatchKind(run)
      : { decider: true, aggregateFirstLeg: null, label: cupStageLabel(run) };
    const dateText = run.format === "cwc" || run.format === "playoffs"
      ? ` · صيف ${career.seasonYear + 1}`
      : ` · ${fmtDate(cupDate(career.seasonYear, run.scheduledRound))}`;
    startMatch({
      opponentClub: opp,
      venue: run.venue,
      lineup: cleanLineup,
      competitionName: `${run.nameAr} · ${kind.label}${dateText}`,
      seasonMatch: false,
      cupCompId: compId,
      knockout: true,
      decider: kind.decider,
      aggregateFirstLeg: kind.aggregateFirstLeg,
      compKind: run.kind,
    });
  }

  /**
   * Build a season for a league already at `targetRound`, with all earlier
   * rounds simulated, so joining another league mid-season keeps the same
   * point of the season instead of restarting it.
   */
  function seasonAtRound(leagueId: string, clubId: string, targetRound: number) {
    let created = createSeason(leagueId, clubId, leagueClubIds(leagueId));
    if (!created) return null;
    let guard = 0;
    while (created.currentRound < targetRound && !seasonFinished(created) && guard < 60) {
      created = applyRound(created, null, { resolve: resolveClub });
      guard += 1;
    }
    return created;
  }

  function signContract(
    baseClub: Club, seasons: number,
    negotiated?: {
      salaryCoins: number; bonusCoins: number;
      offerId: string; releaseClauseCoins: number;
    },
  ) {
    if (blockIfCareerComplete()) return;
    const club = resolveClub(baseClub.id) ?? baseClub;
    // Poached by another club during a transfer window: he pays his
    // current contract's release clause himself, then signs the terms
    // he negotiated (salary + bonus) with the new club.
    const poached = Boolean(negotiated && career.contract
      && career.contract.clubId !== club.id);
    const oldClub = poached && career.contract
      ? clubById(career.contract.clubId) : null;
    if (career.contract && career.contract.clubId !== club.id && !poached) {
      const current = clubById(career.contract.clubId);
      showNotice(`أنت مرتبط بعقد مع ${current?.nameAr ?? "ناديك الحالي"}. افسخ عقدك الأول من إدارة النادي، وبعدها هتكمل نفس الموسم مع ناديك الجديد من نفس الجولة.`);
      return;
    }
    if (career.license < requiredLicense(club)) {
      showNotice(`${club.nameAr} محتاج ${licenseByLevel(requiredLicense(club)).name} على الأقل.`);
      return;
    }
    if (career.popularity < requiredPopularity(club)) {
      showNotice(`شعبيتك ${Math.round(career.popularity)} أقل من اللي ${club.nameAr} طالبه (${requiredPopularity(club)}). حقق نتائج مع نادٍ أصغر الأول.`);
      return;
    }
    const offer = contractOffer(club, career.popularity);
    const baseSalary = negotiated?.salaryCoins ?? offer.salaryCoins;
    const baseBonus = negotiated?.bonusCoins ?? offer.bonusCoins;
    // Mid-season move: a season is already running and you are without a
    // club (resigned/sacked) or another club poached you in the window.
    // You join at the SAME round with the SAME results and table — the
    // season never restarts.
    const midSeason = Boolean(season && !seasonFinished(season)
      && (!career.contract || poached));
    const currentRound = season?.currentRound ?? 1;
    const totalRounds = season?.totalRounds ?? 38;
    const remainingShare = midSeason
      ? Math.max(0.15, (totalRounds - currentRound + 1) / totalRounds)
      : 1;
    const salary = Math.round(
      baseSalary * (1 + (seasons - 1) * 0.1) * remainingShare,
    );
    const objectives = offer.objectives.map((o) => o.type === "position" ? o : {
      ...o,
      target: Math.max(1, Math.round(o.target * remainingShare)),
      label: o.type === "points" ? `جمع ${Math.max(1, Math.round(o.target * remainingShare))} نقطة في باقي الموسم`
        : o.type === "goals" ? `تسجيل ${Math.max(1, Math.round(o.target * remainingShare))} هدفاً في باقي الموسم`
        : `تحقيق ${Math.max(1, Math.round(o.target * remainingShare))} فوزاً في باقي الموسم`,
    });
    const seasonOver = Boolean(season && seasonFinished(season));
    updateCareer((d) => {
      if (seasonOver) advanceSeasonYear(d, club.id); // world moves: contracts, retirements, transfers
      if (poached && negotiated && oldClub) {
        // The release clause comes out of the manager's own coins.
        d.coins -= negotiated.releaseClauseCoins;
        d.popularity = Math.max(0, d.popularity - 2);
        d.coachingHistory.push({
          clubName: oldClub.nameAr, leagueId: oldClub.leagueId,
          seasonLabel: seasonLabel(d.seasonYear),
          note: `انتقل إلى ${club.nameAr} في فترة الانتقالات بعد دفع ${negotiated.releaseClauseCoins} كوين قيمة فسخ العقد`,
        });
        pushLog(d, `دفعت ${negotiated.releaseClauseCoins} كوين قيمة فسخ عقدك مع ${oldClub.nameAr} وانتقلت إلى ${club.nameAr}.`);
      }
      d.managerOffers = (d.managerOffers ?? []).map((o) =>
        o.id === negotiated?.offerId
          ? { ...o, status: "accepted" as const }
          : o.status === "pending" ? { ...o, status: "expired" as const } : o);
      d.contract = {
        clubId: club.id, leagueId: club.leagueId,
        seasonsTotal: seasons, seasonsLeft: seasons,
        salaryCoins: Math.round(baseSalary * (1 + (seasons - 1) * 0.1)),
        bonusCoins: baseBonus,
        penaltyCoins: negotiated
          ? Math.round(baseSalary * 0.5) : offer.penaltyCoins,
        objectives,
        signedYear: d.seasonYear, evaluatedYear: null, status: "active",
      };
      d.coins += salary;
      if (!d.facilities[club.id]) d.facilities[club.id] = initialFacilities(club);
      if (d.budgets[club.id] === undefined) d.budgets[club.id] = initialBudget(club);
      d.renewal = null;
      d.offersIn = [];
      if (!midSeason) {
        d.qualified = []; d.qualifiedClubId = null;
        d.cupRuns = preservedPostSeasonRuns(d, club.id);
        const fac = facilitiesOf(d, club);
        const prospect = academyProspect(club, fac.academy, d.seasonYear);
        d.youth.push(prospect);
        setPlayerContract(d, prospect.key, club, {
          wageM: baseWageM(prospect.player, club), duration: 3, role: "prospect",
        }, "signing");
        const board = ensureBoard(d, club);
        if (!board.promise || board.promise.seasonYear !== d.seasonYear) {
          const promise = makeBoardPromise(d, club);
          addNotification(d, "board", "وعد من رئيس النادي 🤝", promise.text, null);
        }
        scheduleCupRuns(d, club, 1);
      } else {
        // New club's cup path from the next scheduled stage.
        d.qualified = []; d.qualifiedClubId = null;
        d.cupRuns = d.cupRuns.filter((r) => r.seasonYear !== d.seasonYear);
        scheduleCupRuns(d, club, currentRound);
      }
      pushLog(d, poached && oldClub
        ? `انتقلت من ${oldClub.nameAr} إلى ${club.nameAr} براتب ${baseSalary} كوين للموسم ومكافأة ${baseBonus} كوين بعد التفاوض، واتخصم منك ${negotiated?.releaseClauseCoins} كوين فسخ عقد.`
        : midSeason
          ? `انتقلت لتدريب ${club.nameAr} في منتصف الموسم (الجولة ${currentRound}) براتب ${salary} كوين عن باقي الموسم.`
          : `وقعت عقداً مع ${club.nameAr} لمدة ${seasons} ${seasons === 1 ? "موسم" : "مواسم"} براتب ${salary} كوين للموسم.`);
      addNotification(d, "contract", `وقعت مع ${club.nameAr}`,
        midSeason
          ? `بدأت مهمتك مع ${club.nameAr} من الجولة ${currentRound}، بنفس جدول ونتائج الموسم الحالي. مهام الإدارة محسوبة على باقي الموسم بس.`
          : `عقدك مع ${club.nameAr} لمدة ${seasons} ${seasons === 1 ? "موسم" : "مواسم"} وراتبك ${salary} كوين وصل حسابك.`,
        midSeason ? currentRound : null);
      addPress(d, `${club.nameAr} يعلن تعاقده مع ${d.managerName}`,
        poached && oldClub
          ? `حسم ${club.nameAr} صفقة المدرب ${d.managerName} في فترة الانتقالات بعد دفع الشرط الجزائي في عقده مع ${oldClub.nameAr}، ليبدأ مهمته الجديدة براتب ${baseSalary} كوين للموسم. جماهير ${oldClub.nameAr} بين الغضب والحسرة على رحيل مدربها الناجح.`
          : midSeason
            ? `أعلن ${club.nameAr} تعاقده مع المدرب ${d.managerName} في منتصف الموسم، على أن يقود الفريق من الجولة ${currentRound} في مهمة إنقاذ/منافسة حتى نهاية الموسم.`
            : `أعلن ${club.nameAr} تعاقده مع المدرب ${d.managerName} لمدة ${seasons} ${seasons === 1 ? "موسم" : "مواسم"}، وسط ترحيب جماهيري كبير.`,
        "manager", midSeason ? currentRound : null);
    });
    setMyClubId(club.id);
    setLeagueTab(club.leagueId);
    const xi = autoLineup(club, formation);
    setLineup(xi);
    // New club, new captain and takers: start from its best men.
    setSetPieceRoles(resolveSetPieceRoles(club, xi, DEFAULT_SET_PIECE_ROLES));
    if (midSeason && season) {
      if (season.leagueId === club.leagueId) {
        // Same league: adopt the running season exactly as it stands.
        const adopted = { ...season, myClubId: club.id };
        persistSeason(adopted);
        syncSeasonClub(adopted);
      } else {
        // Other league: same round, earlier results already simulated.
        const created = seasonAtRound(club.leagueId, club.id, currentRound);
        if (created) {
          persistSeason(created);
          syncSeasonClub(created);
        }
      }
      showNotice(poached && oldClub
        ? `انتقلت لـ${club.nameAr}! اتخصم منك ${negotiated?.releaseClauseCoins} كوين فسخ عقد ${oldClub.nameAr}، وراتبك الجديد ${baseSalary} كوين للموسم (وصل ${salary} عن باقي الموسم). الموسم مكمل من الجولة ${currentRound} بنفس النتائج.`
        : `انتقلت لـ${club.nameAr} في الجولة ${currentRound}! الموسم مكمل بنفس النتائج والترتيب، ومهامك محسوبة على باقي الموسم.`);
    } else {
      const created = createSeasonFor(club);
      if (created) persistSeason(created);
      showNotice(poached && oldClub
        ? `انتقلت لـ${club.nameAr}! اتخصم منك ${negotiated?.releaseClauseCoins} كوين فسخ عقد ${oldClub.nameAr}، وراتبك ${salary} كوين وصل.`
        : `وقعت مع ${club.nameAr}! الراتب ${salary} كوين وصل، وفترة الانتقالات الصيفية مفتوحة.`);
    }
    setScreen("season");
  }

  function resignContract() {
    const contract = career.contract;
    const club = contractClub;
    if (!contract || !club) return;
    const cost = Math.round(contract.salaryCoins * contract.seasonsLeft * 0.6);
    const round = season && !seasonFinished(season) ? season.currentRound : null;
    updateCareer((d) => {
      d.coins -= cost;
      d.popularity = Math.max(0, d.popularity - 5);
      d.coachingHistory.push({
        clubName: club.nameAr, leagueId: club.leagueId,
        seasonLabel: seasonLabel(d.seasonYear),
        note: round ? `استقال في الجولة ${round} قبل نهاية العقد` : "استقال قبل نهاية العقد",
      });
      d.contract = null;
      d.qualified = []; d.qualifiedClubId = null;
      d.cupRuns = [];
      d.offersIn = [];
      expireManagerOffers(d, null);
      pushLog(d, `فسخت عقدك مع ${club.nameAr} وخسرت ${cost} كوين شرطاً جزائياً.`);
      addPress(d, `${d.managerName} يرحل عن ${club.nameAr}`,
        `فسخ المدرب ${d.managerName} عقده مع ${club.nameAr}${round ? ` في الجولة ${round} من الموسم` : ""}، وبات حراً في اختيار وجهته القادمة التي سيكمل معها نفس الموسم.`,
        "manager", round);
    });
    // The season keeps running without you: fixtures, results and table
    // stay exactly as they are for whichever club you join next.
    showNotice(round
      ? `استقلت من ${club.nameAr} وخسرت ${cost} كوين. الموسم مكمل في الجولة ${round} بنفس النتائج — اختر ناديك الجديد وهتكمل من نفس النقطة.`
      : `استقلت من ${club.nameAr} وخسرت ${cost} كوين من قيمة العقد.`);
    setScreen("countries");
  }

  /** Ask the board to renew/extend the contract. Good performance = yes. */
  function requestRenewal(extraSeasons: number) {
    const contract = career.contract;
    const club = contractClub;
    if (!contract || !club || !season) return;
    // Realism gates: extensions only near the end of a deal, one accepted
    // extension per season, and a hard cap on total contract length.
    const blocked = renewalBlockReason(contract, career.seasonYear, season.currentRound);
    if (blocked) {
      showNotice(blocked);
      return;
    }
    if (contract.seasonsLeft + extraSeasons > MAX_CONTRACT_SEASONS) {
      showNotice(`أقصى مدة لعقد مدرب ${MAX_CONTRACT_SEASONS} مواسم. اطلب تمديداً أقصر.`);
      return;
    }
    const table = leagueTable(season);
    const pos = table.findIndex((r) => r.club.id === club.id) + 1;
    const row = table.find((r) => r.club.id === club.id);
    const metNow = contract.objectives.filter((o) => objectiveMet(o, {
      position: pos, points: row?.points ?? 0,
      goalsFor: row?.gf ?? 0, wins: row?.won ?? 0,
    })).length;
    const played = row?.played ?? 0;
    const goodPerformance = seasonFinished(season)
      ? metNow >= 2
      : played < 8
        ? pos <= 8
        : metNow >= 2 || pos <= Math.max(4, Math.ceil(club.tier / 10));
    if (!goodPerformance) {
      updateCareer((d) => {
        if (d.contract) {
          d.contract.lastRefusal = { year: d.seasonYear, round: season.currentRound };
        }
        addNotification(d, "board", `إدارة ${club.nameAr} رفضت التجديد حالياً`,
          `طلبت التجديد لكن الإدارة شايفة أن المركز ${pos} وتحقيق ${metNow} من المهام مش كفاية. حسّن النتائج وارجع اطلب بعد كام جولة.`,
          season.currentRound);
      });
      showNotice(`إدارة ${club.nameAr} رفضت التجديد دلوقتي: المركز ${pos} ومهام محققة ${metNow}. حسّن أداءك واطلب تاني بعد كام جولة.`);
      return;
    }
    const cap = salaryCap(club, career.popularity);
    const newSalary = Math.min(
      cap, Math.round(contract.salaryCoins * (1 + RENEWAL_RAISE)),
    );
    const raise = Math.max(0, newSalary - contract.salaryCoins);
    updateCareer((d) => {
      if (!d.contract) return;
      d.contract.seasonsLeft += extraSeasons;
      d.contract.seasonsTotal += extraSeasons;
      d.contract.salaryCoins = newSalary;
      d.contract.lastExtensionYear = d.seasonYear;
      d.contract.lastRefusal = null;
      pushLog(d, raise > 0
        ? `جددت عقدك مع ${club.nameAr} لـ${extraSeasons} ${extraSeasons === 1 ? "موسم إضافي" : "مواسم إضافية"} وراتبك زاد ${raise} كوين.`
        : `جددت عقدك مع ${club.nameAr} لـ${extraSeasons} ${extraSeasons === 1 ? "موسم إضافي" : "مواسم إضافية"} بنفس الراتب (وصلت سقف رواتب النادي).`);
      addNotification(d, "contract", `تجديد العقد مع ${club.nameAr} ✍️`,
        `الإدارة وافقت على طلبك: عقدك اتمدد ${extraSeasons} ${extraSeasons === 1 ? "موسم" : "مواسم"} وراتبك بقى ${d.contract.salaryCoins} كوين للموسم تقديراً لأدائك (المركز ${pos}).`,
        season.currentRound);
      addPress(d, `${club.nameAr} يجدد عقد ${d.managerName}`,
        `أعلن ${club.nameAr} تجديد عقد مدربه ${d.managerName} لـ${extraSeasons} ${extraSeasons === 1 ? "موسم إضافي" : "مواسم إضافية"} بعد النتائج الطيبة التي حققها مع الفريق.`,
        "manager", season.currentRound);
    });
    showNotice(raise > 0
      ? `الإدارة وافقت! عقدك مع ${club.nameAr} اتجدد ${extraSeasons} ${extraSeasons === 1 ? "موسم" : "مواسم"} وراتبك زاد ${raise} كوين. ✍️`
      : `الإدارة وافقت على التمديد ${extraSeasons} ${extraSeasons === 1 ? "موسم" : "مواسم"}، بس راتبك وصل سقف رواتب ${club.nameAr} ففضل زي ما هو. ✍️`);
  }

  /** Accept the board's renewal offer after the contract expired. */
  function acceptRenewal(seasons: number) {
    if (blockIfCareerComplete()) return;
    const renewal = career.renewal;
    if (!renewal) return;
    const club = resolveClub(renewal.clubId);
    if (!club) return;
    const salary = Math.min(
      salaryCap(club, career.popularity),
      Math.round(renewal.salaryCoins * (1 + (seasons - 1) * 0.1)),
    );
    updateCareer((d) => {
      advanceSeasonYear(d, club.id); // expiring players walk if not renewed
      d.contract = {
        clubId: club.id, leagueId: club.leagueId,
        seasonsTotal: seasons, seasonsLeft: seasons,
        salaryCoins: salary, bonusCoins: renewal.bonusCoins,
        penaltyCoins: renewal.penaltyCoins, objectives: renewal.objectives,
        signedYear: d.seasonYear, evaluatedYear: null, status: "active",
      };
      d.coins += salary;
      d.renewal = null;
      expireManagerOffers(d, null);
      d.cupRuns = preservedPostSeasonRuns(d, club.id);
      d.offersIn = [];
      const fac = facilitiesOf(d, club);
      const prospect = academyProspect(club, fac.academy, d.seasonYear);
      d.youth.push(prospect);
      setPlayerContract(d, prospect.key, club, {
        wageM: baseWageM(prospect.player, club), duration: 3, role: "prospect",
      }, "signing");
      scheduleCupRuns(d, club, 1);
      pushLog(d, `جددت عقدك مع ${club.nameAr} لـ${seasons} ${seasons === 1 ? "موسم" : "مواسم"} براتب ${salary} كوين.`);
      addNotification(d, "contract", `تجديد العقد مع ${club.nameAr} ✍️`,
        `مكمل مع ${club.nameAr}! راتب الموسم الجديد ${salary} كوين وصل، وعمرك بقى ${d.managerAge} سنة.`,
        null);
      addPress(d, `${d.managerName} يستمر مع ${club.nameAr}`,
        `جدد ${club.nameAr} عقد مدربه ${d.managerName} لـ${seasons} ${seasons === 1 ? "موسم" : "مواسم"} بعد موسم ناجح، ليستمر المشروع الذي بدأه مع الفريق.`,
        "manager", null);
    });
    setMyClubId(club.id);
    setLeagueTab(club.leagueId);
    setLineup(autoLineup(club, formation));
    const created = createSeasonFor(club);
    if (created) persistSeason(created);
    showNotice(`جددت مع ${club.nameAr}! موسم جديد وراتب ${salary} كوين وصل. ✍️`);
    setScreen("season");
  }

  function declineRenewal() {
    const renewal = career.renewal;
    if (!renewal) return;
    const club = resolveClub(renewal.clubId);
    updateCareer((d) => {
      d.renewal = null;
      d.qualified = []; d.qualifiedClubId = null;
      pushLog(d, `رفضت عرض تجديد ${club?.nameAr ?? "النادي"} وبقيت بدون نادٍ.`);
      addPress(d, `${d.managerName} يرفض تجديد عقده مع ${club?.nameAr ?? "ناديه"}`,
        `رفض المدرب ${d.managerName} عرض التجديد من ${club?.nameAr ?? "ناديه"} وبات حراً في اختيار وجهة جديدة للموسم القادم.`,
        "manager", null);
    });
    showNotice("رفضت التجديد. اختر ناديك الجديد من البلاد والبطولات.");
    setScreen("countries");
  }

  function startNextSeason() {
    if (blockIfCareerComplete()) return;
    const cwcAlive = careerRef.current.cupRuns.some(
      (r) => r.format === "cwc" && r.status === "alive" && r.clubId === careerRef.current.contract?.clubId);
    if (cwcAlive) {
      showNotice(`كأس العالم للأندية شغالة في فترة الصيف (${cwcWindowLabel(careerRef.current.seasonYear)}) وماتشاتها ورا بعض. خلصها الأول وبعدين ابدأ الموسم الجديد.`);
      setScreen("season");
      return;
    }
    const contract = career.contract;
    const club = contractClub;
    if (!contract || !club) return;
    const offer = contractOffer(club, career.popularity);
    let summerOfferClub: string | null = null;
    updateCareer((d) => {
      // Summer window: a good season + good reputation can bring a
      // poaching offer before the new season even kicks off.
      const lastPos = d.lastSeasonPerformance?.clubId === club.id
        ? d.lastSeasonPerformance.position : null;
      const mgrOffer = maybeManagerOffer(d, {
        window: "summer", round: 1,
        position: lastPos,
        clubCount: LEAGUES.find((l) => l.id === club.leagueId)?.clubs.length ?? 20,
        currentClub: club,
        offerSeasonYear: d.seasonYear + 1,
        onlyFirstSight: true,
      });
      if (mgrOffer) summerOfferClub = clubById(mgrOffer.clubId)?.nameAr ?? null;
      advanceSeasonYear(d, club.id); // contracts/retirements/transfers all move
      if (d.contract) {
        d.contract.objectives = offer.objectives;
        d.contract.evaluatedYear = null;
        d.coins += d.contract.salaryCoins;
      }
      d.cupRuns = preservedPostSeasonRuns(d, club.id);
      d.offersIn = [];
      const fac = facilitiesOf(d, club);
      const prospect = academyProspect(club, fac.academy, d.seasonYear);
      d.youth.push(prospect);
      setPlayerContract(d, prospect.key, club, {
        wageM: baseWageM(prospect.player, club), duration: 3, role: "prospect",
      }, "signing");
      scheduleCupRuns(d, club, 1);
      pushLog(d, `بدأ موسم ${seasonLabel(d.seasonYear)} مع ${club.nameAr} ووصل راتبك ${contract.salaryCoins} كوين. عمرك بقى ${d.managerAge} سنة.`);
      addNotification(d, "contract", `موسم جديد مع ${club.nameAr}`,
        `راتبك ${contract.salaryCoins} كوين وصل. عمرك دلوقتي ${d.managerAge} سنة، وجدول الموسم الموحد جاهز بالدوري والكأس${d.qualified.length > 0 ? " والبطولة القارية" : ""}.`,
        null);
    });
    setMyClubId(club.id);
    setLineup(autoLineup(club, formation));
    const created = createSeasonFor(club);
    if (created) persistSeason(created);
    showNotice(summerOfferClub
      ? `موسم جديد مع ${club.nameAr}! وفترة الانتقالات الصيفية جابت لك عرضاً: ${summerOfferClub} عايزك مدرباً له 💼 راجع العرض من الصفحة الرئيسية.`
      : `موسم جديد مع ${club.nameAr}! فترة الانتقالات الصيفية مفتوحة.`);
  }

  // End-of-season evaluation: objectives, bonus/penalty, sacking, trophies,
  // continental qualification, and a board renewal offer when the contract
  // expires after a good season. Runs once per season year.
  useEffect(() => {
    if (!season || !seasonFinished(season)) return;
    const d0 = careerRef.current;
    const contract = d0.contract;
    if (!contract || contract.clubId !== season.myClubId) return;
    if (contract.evaluatedYear === d0.seasonYear) return;
    const club = clubById(season.myClubId);
    if (!club) return;
    const table = leagueTable(season);
    const row = table.find((r) => r.club.id === season.myClubId);
    const position = myPosition(season);
    if (!row) return;
    const outcome = { position, points: row.points, goalsFor: row.gf, wins: row.won };
    const met = contract.objectives.filter((o) => objectiveMet(o, outcome));
    const rewards = met.reduce((a, o) => a + o.rewardCoins, 0);
    const country = countryOf(season.leagueId);
    const relegated = country ? position >= country.relegationFrom : false;
    const disastrous = met.length === 0 || (relegated && club.tier >= 70);
    const qualified = qualificationsFor(season.leagueId, position);
    const notes: string[] = [];
    let titleCelebration: Celebration | null = null;
    updateCareer((d) => {
      if (!d.contract) return;
      d.contract.evaluatedYear = d.seasonYear;
      d.coins += rewards;
      d.xp += met.length * 50;
      if (met.length >= 3) {
        d.coins += d.contract.bonusCoins;
        d.popularity = Math.min(100, d.popularity + 6);
        notes.push(`حققت ${met.length} من ${contract.objectives.length} مهام: مكافأة ${d.contract.bonusCoins + rewards} كوين`);
        pushLog(d, `إدارة ${club.nameAr} راضية: حققت ${met.length} مهام وحصلت على مكافأة ${d.contract.bonusCoins + rewards} كوين.`);
        addNotification(d, "board", `إدارة ${club.nameAr} مبسوطة منك`,
          `أنهيت الموسم في المركز ${position} وحققت ${met.length} من مهام الإدارة. مكافأتك ${d.contract.bonusCoins + rewards} كوين وصلت.`, null);
      } else if (met.length <= 1) {
        d.coins -= d.contract.penaltyCoins;
        d.popularity = Math.max(0, d.popularity - 6);
        notes.push(`حققت ${met.length} بس من المهام: خصم ${d.contract.penaltyCoins} كوين`);
        pushLog(d, `إدارة ${club.nameAr} غاضبة: خصمت ${d.contract.penaltyCoins} كوين لعدم تحقيق المهام.`);
        addNotification(d, "board", `إدارة ${club.nameAr} غاضبة`,
          `المركز ${position} وتحقيق ${met.length} بس من المهام مش مقبول عند الإدارة. اتخصم منك ${d.contract.penaltyCoins} كوين.`, null);
      } else {
        d.popularity = Math.min(100, d.popularity + 1);
        notes.push(`حققت ${met.length} من المهام: مكافآت ${rewards} كوين`);
        addNotification(d, "board", `تقييم إدارة ${club.nameAr} لموسمك`,
          `المركز ${position} وحققت ${met.length} من مهام الإدارة. مكافآتك ${rewards} كوين.`, null);
      }
      if (position === 1) {
        const budgetPrizeM = applyTrophyPrize(d, club, "league");
        d.coins += 180;
        d.xp += 200;
        d.popularity = Math.min(100, d.popularity + 8);
        d.trophies.push({
          title: LEAGUES.find((l) => l.id === season.leagueId)?.nameAr ?? "الدوري", clubName: club.nameAr,
          seasonLabel: seasonLabel(d.seasonYear),
        });
        notes.push(`🏆 بطل الدوري! جائزة مالية +${fmtMoney(budgetPrizeM, club)} للميزانية · +180 كوين`);
        pushLog(d, `🏆 بطل ${leagueOf(club)?.nameAr} مع ${club.nameAr}! جائزة الدوري ${fmtMoney(budgetPrizeM, club)} دخلت ميزانية النادي.`);
        titleCelebration = {
          title: `بطل ${leagueOf(club)?.nameAr ?? "الدوري"}! 🏆`,
          subtitle: `${club.nameAr} يرفع درع الدوري بقيادة ${d.managerName} بعد موسم كامل من الكفاح. الجماهير بتحتفل والكأس في دولابك!`,
          club, coins: 180, budgetPrizeM,
        };
        addPress(d, `${club.nameAr} بطل ${leagueOf(club)?.nameAr ?? "الدوري"}!`,
          `توج ${club.nameAr} بلقب ${leagueOf(club)?.nameAr ?? "الدوري"} لموسم ${seasonLabel(d.seasonYear)} بقيادة المدرب ${d.managerName}، بعدما أنهى الموسم في الصدارة بـ${row.points} نقطة.`,
          "title", null);
      }
      d.qualified = qualified.map((q) => q.id);
      d.qualifiedClubId = qualified.length > 0 ? club.id : null;
      if (qualified.length > 0) {
        notes.push(`تأهلت لـ${qualified.map((q) => q.nameAr).join(" و")}`);
        pushLog(d, `${club.nameAr} تأهل لـ${qualified.map((q) => q.nameAr).join(" و")} الموسم الجاي.`);
        addNotification(d, "cup", `تأهلت لـ${qualified.map((q) => q.nameAr).join(" و")}`,
          `مركزك ${position} في الدوري أهّلك للعب ${qualified.map((q) => q.nameAr).join(" و")} الموسم الجاي، ومبارياتها هتكون في جدولك الموحد.`, null);
      }
      d.coachingHistory.push({
        clubName: club.nameAr, leagueId: club.leagueId,
        seasonLabel: seasonLabel(d.seasonYear),
        note: `المركز ${position} · ${row.points} نقطة · حقق ${met.length}/${contract.objectives.length} مهام`,
      });
      d.completedSeasons = (d.completedSeasons ?? 0) + 1;
      // ---- Season awards + board memory for next season's budget ----
      d.lastSeasonPerformance = {
        clubId: club.id, seasonYear: d.seasonYear,
        position, met: met.length, total: contract.objectives.length,
      };
      {
        const board = ensureBoard(d, club);
        board.mood = Math.max(-100, Math.min(100,
          board.mood + (met.length >= 3 ? 25 : met.length <= 1 ? -25 : 5)
          + (position === 1 ? 20 : 0)));
      }
      {
        const scorersAll = topScorers(season, 30);
        const goldenBoot = scorersAll[0];
        const playerInfo = (stat: { name: string; clubId: string }) =>
          resolveClub(stat.clubId)?.players.find((x) => x.name === stat.name);
        const bestPlayer = [...scorersAll]
          .map((stat) => {
            const info = playerInfo(stat);
            const teamPos = table.findIndex((r) => r.club.id === stat.clubId) + 1;
            return {
              stat, info,
              score: stat.goals * 3 + (info?.rating ?? 65)
                + Math.max(0, 12 - teamPos),
            };
          })
          .sort((a, b) => b.score - a.score)[0];
        const youngPlayer = [...scorersAll]
          .map((stat) => ({ stat, info: playerInfo(stat) }))
          .filter((x) => (x.info?.age ?? 99) <= 21 && x.stat.goals >= 3)
          .sort((a, b) => b.stat.goals - a.stat.goals)[0];
        const awardLines: string[] = [];
        const pushAward = (title: string, detail: string, clubName: string) => {
          // Only manager awards are kept in the manager profile; player
          // awards are still announced below via awardLines.
          if (title.includes("مدرب")) {
            d.awards = [{
              title, detail, clubName, seasonLabel: seasonLabel(d.seasonYear),
            }, ...(d.awards ?? [])].slice(0, 60);
          }
          awardLines.push(`${title}: ${detail}`);
        };
        if (goldenBoot) {
          pushAward("هداف الدوري 👟",
            `${goldenBoot.name} · ${goldenBoot.goals} هدف`,
            clubById(goldenBoot.clubId)?.nameAr ?? "");
        }
        if (bestPlayer) {
          pushAward("أفضل لاعب في الموسم 🌟",
            `${bestPlayer.stat.name} · ${bestPlayer.stat.goals} هدف · ريت ${bestPlayer.info?.rating ?? "—"}`,
            clubById(bestPlayer.stat.clubId)?.nameAr ?? "");
        }
        if (youngPlayer) {
          pushAward("أفضل لاعب شاب 🌱",
            `${youngPlayer.stat.name} · ${youngPlayer.info?.age} سنة · ${youngPlayer.stat.goals} أهداف`,
            clubById(youngPlayer.stat.clubId)?.nameAr ?? "");
        }
        // Best manager of the season is scored across every coach in
        // the league — champion and trophy winners first. Finishing
        // 4th behind the champion does not win it (user feedback);
        // only a cup/continental title or a huge leap past a small
        // club's expected position can carry a non-champion there,
        // and the reason is printed with the award.
        const wonRuns = (d.cupRuns ?? []).filter((run) =>
          run.status === "won" && run.seasonYear === d.seasonYear
          && (run.clubId === undefined || run.clubId === club.id));
        const trophyBonusByClub = new Map<string, { bonus: number; labels: string[] }>();
        for (const run of d.cupRuns ?? []) {
          if (run.seasonYear !== d.seasonYear) continue;
          const champId = run.championId
            ?? run.bracket?.[run.bracket.length - 1]?.[0]?.winnerId
            ?? (run.status === "won" ? run.clubId ?? club.id : null);
          if (!champId) continue;
          const entry = trophyBonusByClub.get(champId)
            ?? { bonus: 0, labels: [] };
          entry.bonus += run.format === "cwc" ? 55
            : run.kind === "continental" ? 50 : 22;
          entry.labels.push(run.nameAr);
          trophyBonusByClub.set(champId, entry);
        }
        const managerScores = table.map((r, i) => {
          const pos = i + 1;
          const tier = resolveClub(r.club.id)?.tier ?? r.club.tier;
          const expectedPos = 1 + table.filter((x) =>
            (resolveClub(x.club.id)?.tier ?? x.club.tier) > tier).length;
          const trophies = trophyBonusByClub.get(r.club.id);
          const score = (pos === 1 ? 30 : 0)
            + Math.max(0, table.length + 1 - pos) * 1.2
            + (r.points / Math.max(1, r.played)) * 18
            + r.won * 0.8
            + (r.gf - r.ga) * 0.15
            + Math.min(28, (expectedPos - pos) * 4)
            + (trophies?.bonus ?? 0);
          const reasons: string[] = [];
          if (pos === 1) reasons.push("بطل الدوري");
          if (trophies && trophies.labels.length > 0) {
            reasons.push(`بطل ${trophies.labels.join(" و")}`);
          }
          if (expectedPos - pos >= 4) {
            reasons.push(
              `تجاوز التوقعات: كان متوقعاً المركز ${expectedPos} وأنهى ${pos}`);
          }
          if (reasons.length === 0) {
            reasons.push(`المركز ${pos} بـ${r.points} نقطة`);
          }
          return {
            clubId: r.club.id, clubName: r.club.nameAr, pos,
            points: r.points, score: Math.round(score),
            reason: reasons.join("، "),
            isUser: r.club.id === club.id,
          };
        }).sort((a, b) => b.score - a.score || a.pos - b.pos);
        const bestManager = managerScores[0];
        if (bestManager?.isUser) {
          d.coins += 80;
          d.xp += 60;
          d.popularity = Math.min(100, d.popularity + 4);
          pushAward("أفضل مدرب في الموسم 🏅",
            `${d.managerName} · ${bestManager.reason} مع ${club.nameAr} · ${bestManager.score} نقطة · +80 كوين`,
            club.nameAr);
          notes.push("🏅 أفضل مدرب في الموسم! +80 كوين");
        } else if (bestManager) {
          const winnerName = aiManagerName(
            bestManager.clubId, country?.confederation ?? "africa");
          awardLines.push(
            `أفضل مدرب في الموسم 🏅: ${winnerName} مدرب ${bestManager.clubName} — ${bestManager.reason} · ${bestManager.score} نقطة`);
        }
        // Ballon d'Or + continent-best + best manager in the world
        // top 5 for this season, judged on the season's stats;
        // announced next season in late October. Your league always
        // contributes its real table and scorer stats, whatever
        // division you are in, and your cup/continental trophies this
        // season count toward the manager award.
        d.pendingAwards = computeSeasonAwards(
          d.seasonYear,
          (leagueId) => leagueClubIds(leagueId, d)
            .map((id) => resolveClub(id))
            .filter((c): c is Club => c !== null),
          {
            leagueId: season.leagueId,
            rows: table.map((r, i) => ({
              clubId: r.club.id, position: i + 1,
              gf: r.gf, ga: r.ga, played: r.played,
              points: r.points, won: r.won, drawn: r.drawn, lost: r.lost,
            })),
            goals: Object.values(season.stats).map((st) => ({
              name: st.name, clubId: st.clubId, goals: st.goals,
            })),
          },
          {
            name: d.managerName,
            clubId: club.id,
            trophies: wonRuns.map((run) => run.nameAr),
            trophyBonus: wonRuns.reduce((a, run) => a
              + (run.format === "cwc" ? 55
                : run.kind === "continental" ? 50 : 22), 0),
          },
        );
        if (awardLines.length > 0) {
          addNotification(d, "board", "جوائز الموسم 🏅",
            awardLines.join(" · "), null);
          addPress(d, "جوائز الموسم: الهداف وأفضل لاعب وأفضل مدرب",
            `أسدل الستار على موسم ${seasonLabel(d.seasonYear)} بتوزيع الجوائز الفردية: ${awardLines.join("، ")}.`,
            "title", null);
        }
        const expiring = expiringPlayers(
          resolveClub(club.id) ?? club, d.seasonYear,
        );
        if (expiring.length > 0) {
          addNotification(d, "player",
            `⚠️ ${expiring.length} عقود بتخلص دلوقتي`,
            `${expiring.slice(0, 6).map((x) => x.name).join("، ")} عقودهم انتهت بنهاية الموسم. جدد لهم من خانة عقود اللاعبين قبل ما تبدأ الموسم الجاي، وإلا هيمشوا مجاناً.`,
            null);
        }
      }
      // Promotion & relegation across every division boundary in the
      // game (Egypt/England four tiers, Saudi/Spain/Germany/France/Italy
      // two): the manager's league uses its real table, every other
      // division a deterministic simulated table. Membership persists,
      // so a club you meet next season really came up or went down.
      {
        const boundaries = COUNTRIES
          .filter((c) => c.lowerLeagueId && countryOf(c.lowerLeagueId))
          .map((c) => ({
            upperId: c.leagueId,
            lowerId: c.lowerLeagueId as string,
            spots: countryOf(c.lowerLeagueId as string)?.swapSpots ?? c.swapSpots ?? 3,
          }));
        // The manager's own division chain, for news worth reporting.
        const chain = new Set<string>([season.leagueId]);
        let cursor: string | undefined = season.leagueId;
        while (cursor && countryOf(cursor)?.upperLeagueId) {
          cursor = countryOf(cursor)?.upperLeagueId;
          if (cursor) chain.add(cursor);
        }
        cursor = season.leagueId;
        while (cursor && countryOf(cursor)?.lowerLeagueId) {
          cursor = countryOf(cursor)?.lowerLeagueId;
          if (cursor) chain.add(cursor);
        }
        const tableOf = (leagueId: string) => leagueId === season.leagueId
          ? table
          : simulatedTable(
            leagueClubIds(leagueId, d)
              .map((id) => resolveClub(id))
              .filter((c): c is Club => c !== null),
            leagueRounds(leagueId),
            `${d.seasonYear}|${leagueId}`,
          );
        const moves = boundaries.map((b) => ({
          ...b,
          relegatedIds: tableOf(b.upperId).slice(-b.spots).map((r) => r.club.id),
          promotedIds: tableOf(b.lowerId).slice(0, b.spots).map((r) => r.club.id),
        }));
        d.divisionMembers = { ...(d.divisionMembers ?? {}) };
        for (const move of moves) {
          d.divisionMembers[move.upperId] = [
            ...leagueClubIds(move.upperId, d)
              .filter((id) => !move.relegatedIds.includes(id)),
            ...move.promotedIds,
          ];
          d.divisionMembers[move.lowerId] = [
            ...leagueClubIds(move.lowerId, d)
              .filter((id) => !move.promotedIds.includes(id)),
            ...move.relegatedIds,
          ];
        }
        const names = (ids: string[]) => ids
          .map((id) => clubById(id)?.nameAr ?? id).join("، ");
        let managerMoved = false;
        for (const move of moves) {
          if (!chain.has(move.upperId)) continue;
          const upperName = LEAGUES.find((l) => l.id === move.upperId)?.nameAr ?? "";
          const lowerName = LEAGUES.find((l) => l.id === move.lowerId)?.nameAr ?? "";
          pushLog(d, `صعد لـ${upperName}: ${names(move.promotedIds)}. وهبط لـ${lowerName}: ${names(move.relegatedIds)}.`);
          addPress(d, `الصعود والهبوط: ${names(move.promotedIds)} إلى ${upperName}`,
            `حسمت نهاية الموسم هوية الصاعدين إلى ${upperName} (${names(move.promotedIds)}) والهابطين إلى ${lowerName} (${names(move.relegatedIds)})، في ليلة درامية عاشتها الجماهير حتى الجولة الأخيرة.`,
            "board", null);
          if (move.promotedIds.includes(club.id)) {
            managerMoved = true;
            if (d.contract) d.contract.leagueId = move.upperId;
            notes.push(`🎉 صعدت بـ${club.nameAr} إلى ${upperName}!`);
            addNotification(d, "board", `🎉 صعود ${club.nameAr}!`,
              `مبروك يا ${d.managerName}! ${club.nameAr} صعد رسمياً إلى ${upperName}، والموسم الجاي هتلعب مع الكبار.`, null);
            d.popularity = Math.min(100, d.popularity + 5);
          } else if (move.relegatedIds.includes(club.id)) {
            managerMoved = true;
            if (d.contract) d.contract.leagueId = move.lowerId;
            d.qualified = []; d.qualifiedClubId = null;
            notes.push(`هبطت بـ${club.nameAr} إلى ${lowerName}`);
            addNotification(d, "board", `هبوط ${club.nameAr}`,
              `${club.nameAr} هبط إلى ${lowerName}. الموسم الجاي مهمتك الصعود من جديد، والإدارة مستنية رد فعل قوي.`, null);
          }
        }
        if (!managerMoved && relegated && !country?.lowerLeagueId) {
          notes.push(`أنهيت الموسم في مراكز الهبوط مع ${club.nameAr}`);
          addNotification(d, "board", `موسم صعب مع ${club.nameAr}`,
            `أنهيت الموسم في المركز ${position} داخل مراكز الهبوط. الإدارة غاضبة ومستنية تحسن جذري الموسم الجاي.`, null);
        }
      }
      // ---- Summer tournaments: league playoffs + Club World Cup ----
      if (!disastrous) {
        const formatInfo = leagueFormatInfo(season.leagueId);
        if (formatInfo.format === "zones" && formatInfo.playoffSpots
          && !d.cupRuns.some((r) => r.format === "playoffs"
            && r.seasonYear === d.seasonYear)) {
          const spots = formatInfo.playoffSpots;
          const zoneIds = [...new Set(Object.values(season.zones ?? {}))].sort();
          if (zoneIds.length === 2) {
            const [za, zb] = zoneIds as [string, string];
            const tableA = zoneTable(season, za).slice(0, spots);
            const tableB = zoneTable(season, zb).slice(0, spots);
            const pairs: [string, string][] = [];
            for (let i = 0; i < spots; i += 1) {
              pairs.push([
                (tableA[i] as (typeof tableA)[number]).club.id,
                (tableB[spots - 1 - i] as (typeof tableB)[number]).club.id,
              ]);
            }
            const playoffName = formatInfo.playoffName ?? "ملحق اللقب";
            const run = createPlayoffRun({
              compId: `${season.leagueId}-playoffs`, nameAr: playoffName,
              club, seasonYear: d.seasonYear, pairs,
            });
            d.cupRuns.push(run);
            if (run.status === "alive") {
              const opp = clubById(run.opponentId);
              notes.push(`تأهلت لـ${playoffName}!`);
              addNotification(d, "cup", `تأهلت لـ${playoffName} 🏆`,
                `${club.nameAr} ضمن مكانه في ${playoffName} بعد نهاية الدوري. أول مباراة ضد ${opp?.nameAr ?? "منافس"} ${run.venue === "home" ? "على ملعبك" : "خارج ملعبك"}، والبطولة إقصائية من مباراة واحدة حتى النهائي. بطولة الصيف من 14 يونيو لـ13 يوليو، ماتشاتها ورا بعض ومش مع جدول الموسم. العبها من صفحة الموسم وخلصها قبل بدء الموسم الجديد.`,
                null);
              addPress(d, `${club.nameAr} إلى ${playoffName}`,
                `حجز ${club.nameAr} بقيادة ${d.managerName} مقعده في ${playoffName}، وسيواجه ${opp?.nameAr ?? "منافسه"} في أولى مباريات الإقصائيات وسط أجواء جماهيرية نارية.`,
                "cup", null);
            } else {
              const champ = run.championId ? clubById(run.championId) : null;
              if (champ) {
                addPress(d, `${champ.nameAr} بطل ${playoffName}`,
                  `توج ${champ.nameAr} بلقب ${playoffName} بعد مشوار إقصائي مثير، بينما غاب ${club.nameAr} عن البطولة هذا الموسم.`,
                  "cup", null);
              }
            }
          }
        }
        if (!d.cupRuns.some((r) => r.compId === "cwc"
          && r.seasonYear === d.seasonYear)) {
          const championOf = (compId: string) =>
            d.cupRuns.find((r) => r.compId === compId
              && r.seasonYear === d.seasonYear)?.championId ?? null;
          const champions = {
            europe: championOf("ucl") ?? simulatedChampion("europe")?.id ?? null,
            africa: championOf("caf-cl") ?? simulatedChampion("africa")?.id ?? null,
            asia: championOf("afc-cl") ?? simulatedChampion("asia")?.id ?? null,
            southAmerica: championOf("libertadores")
              ?? simulatedChampion("americas", ["brazil", "argentina"])?.id ?? null,
            northAmerica: championOf("concacaf-cl")
              ?? simulatedChampion("americas", ["usa"])?.id ?? null,
          };
          const field = clubWorldCupField(club, champions);
          const run = createClubWorldCupRun({
            club, seasonYear: d.seasonYear, field,
          });
          d.cupRuns.push(run);
          const champNames = [
            ["أوروبا", champions.europe], ["أفريقيا", champions.africa],
            ["آسيا", champions.asia], ["أمريكا الجنوبية", champions.southAmerica],
            ["أمريكا الشمالية", champions.northAmerica],
          ].map(([label, id]) => `${label}: ${id ? clubById(id)?.nameAr ?? "" : ""}`)
            .join(" · ");
          if (run.status === "alive") {
            const opp = clubById(run.opponentId);
            const myGroup = (run.groups ?? []).findIndex(
              (g) => g.includes(club.id));
            notes.push("🌍 تأهلت لكأس العالم للأندية!");
            addNotification(d, "cup", "🌍 كأس العالم للأندية: أنت فيها!",
              `${club.nameAr} ضمن مقعده في كأس العالم للأندية بنظامها الحالي: 32 فريقاً في 8 مجموعات، أول وثاني كل مجموعة لدور الـ16. وقعت في المجموعة ${"ABCDEFGH"[myGroup] ?? ""} وأول مباراة ضد ${opp?.nameAr ?? "منافس"} ${run.venue === "home" ? "على ملعبك" : "خارج ملعبك"}. أبطال القارات: ${champNames}. العبها من صفحة الموسم قبل بدء الموسم الجديد.`,
              null);
            addPress(d, `${club.nameAr} بين أبطال العالم في كأس العالم للأندية 🌍`,
              `يشارك ${club.nameAr} بقيادة المدرب ${d.managerName} في كأس العالم للأندية بنظامها الجديد (32 فريقاً و8 مجموعات) إلى جانب أبطال القارات: ${champNames}. الجماهير تحلم بكتابة التاريخ.`,
              "title", null);
          } else {
            const champ = run.championId ? clubById(run.championId) : null;
            addNotification(d, "cup", "🌍 كأس العالم للأندية انتهت",
              `أقيمت كأس العالم للأندية بنظامها الحالي (32 فريقاً و8 مجموعات) بين أبطال القارات: ${champNames}.${champ ? ` البطل في النهاية ${champ.nameAr}.` : ""} اكسب بطولتك القارية أو ادخل مقاعد قارتك عشان تشارك الموسم الجاي.`,
              null);
            if (champ) {
              addPress(d, `${champ.nameAr} بطل العالم للأندية 🌍🏆`,
                `توج ${champ.nameAr} بلقب كأس العالم للأندية بعد بطولة نارية جمعت أبطال القارات (${champNames})، في غياب ${club.nameAr} عن النسخة الحالية.`,
                "title", null);
            }
          }
        }
      }
      d.contract.seasonsLeft -= 1;
      const shieldSavedSeason = disastrous && Boolean(d.storeBoosts?.sackShield);
      if (shieldSavedSeason) {
        d.storeBoosts = { ...(d.storeBoosts ?? {}), sackShield: false };
        d.popularity = Math.max(0, d.popularity - 6);
        notes.push(`🛡️ درع الثقة حماك من فسخ العقد بعد الموسم المخيب!`);
        pushLog(d, `إدارة ${club.nameAr} كانت هتفسخ عقدك بعد موسم مخيب، لكن درع الثقة حماك مرة واحدة.`);
        addNotification(d, "board", "🛡️ درع الثقة حماك من فسخ العقد",
          `بعد موسم مخيب (المركز ${position}) كانت الإدارة هتنهي التعاقد، لكن درع الثقة اداك فرصة أخيرة. الدرع خلص.`, null);
        addPress(d, `${club.nameAr} يمنح ${d.managerName} فرصة أخيرة`,
          `قررت إدارة ${club.nameAr} الإبقاء على مدربها ${d.managerName} رغم الموسم المخيب، على أن تتحسن النتائج سريعاً.`, "manager", null);
      }
      if (disastrous && !shieldSavedSeason) {
        d.popularity = Math.max(0, d.popularity - 12);
        notes.push(`إدارة ${club.nameAr} فسخت عقدك! شعبيتك نزلت`);
        pushLog(d, `إدارة ${club.nameAr} فسخت عقدك بعد موسم مخيب. شعبيتك تراجعت.`);
        addNotification(d, "board", `إدارة ${club.nameAr} فسخت عقدك`,
          `بعد موسم مخيب (المركز ${position}) قررت الإدارة إنهاء التعاقد. شعبيتك نزلت، واختر نادياً أصغر تبني فيه من جديد.`, null);
        addPress(d, `${club.nameAr} يقيل ${d.managerName}`,
          `أقال ${club.nameAr} مدربه ${d.managerName} بعد موسم مخيب أنهاه الفريق في المركز ${position}.`, "manager", null);
        d.contract = null;
        d.qualified = []; d.qualifiedClubId = null;
        d.renewal = null;
        expireManagerOffers(d, null);
      } else if (d.contract.seasonsLeft <= 0) {
        // Contract expired: good performance earns a renewal offer you can
        // accept to continue with the same club.
        const goodPerformance = met.length >= 2 || position === 1;
        if (goodPerformance) {
          const offer = contractOffer(club, d.popularity);
          d.renewal = {
            clubId: club.id, leagueId: club.leagueId,
            salaryCoins: Math.min(
              salaryCap(club, d.popularity),
              Math.round(d.contract.salaryCoins * (1 + RENEWAL_RAISE)),
            ),
            bonusCoins: offer.bonusCoins, penaltyCoins: offer.penaltyCoins,
            objectives: offer.objectives,
            performanceNote: `المركز ${position} · ${row.points} نقطة · حققت ${met.length} من ${contract.objectives.length} مهام`,
            offeredYear: d.seasonYear,
          };
          notes.push(`عقدك انتهى لكن أداؤك عجب الإدارة: ${club.nameAr} عارض عليك التجديد!`);
          pushLog(d, `انتهى عقدك مع ${club.nameAr} والإدارة عرضت التجديد تقديراً لأدائك.`);
          addNotification(d, "contract", `${club.nameAr} يعرض عليك التجديد ✍️`,
            `عقدك انتهى لكن أداؤك كان كويس (${d.renewal.performanceNote}). الإدارة عارضة تجديد براتب ${d.renewal.salaryCoins} كوين للموسم. اقبل وكمل مع نفس النادي أو ارفض واختر وجهة جديدة.`,
            null);
          addPress(d, `${club.nameAr} يعرض التجديد على ${d.managerName}`,
            `عرض ${club.nameAr} على مدربه ${d.managerName} تجديد عقده بعد موسم ناجح أنهاه الفريق في المركز ${position}، والقرار الآن بيد المدرب.`,
            "manager", null);
        } else {
          notes.push(`عقدك مع ${club.nameAr} انتهى والإدارة قررت عدم التجديد`);
          pushLog(d, `انتهى عقدك مع ${club.nameAr} دون عرض تجديد.`);
          addNotification(d, "contract", `انتهى عقدك مع ${club.nameAr}`,
            `أداؤك (المركز ${position}، ${met.length} مهام) ما أقنعش الإدارة بالتجديد. اختر ناديك الجديد وابدأ من جديد.`, null);
          d.renewal = null;
        }
        d.contract = null;
        expireManagerOffers(d, null);
      }
    });
    let completionCreated = false;
    updateCareer((d) => { completionCreated = ensureCareerCompletion(d); });
    if (completionCreated || isCareerCompleteLocked(careerRef.current)) {
      // Season 30 is the end: no season-31 transition, no other splash
      // in front of the locked completion screen.
      setShowCompletion(true);
      setCelebration(null);
      setBallonSplash(null);
    } else {
      if (titleCelebration) setCelebration(titleCelebration);
      if (notes.length > 0) showNotice(notes.join(" · "));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [season?.currentRound, screen]);

  function claimDaily() {
    const today = new Date();
    const todayKey = `${today.getFullYear()}-${today.getMonth() + 1}-${today.getDate()}`;
    if (career.lastDaily === todayKey) return;
    const yesterday = new Date(today.getTime() - 86400000);
    const yesterdayKey = `${yesterday.getFullYear()}-${yesterday.getMonth() + 1}-${yesterday.getDate()}`;
    const streak = career.lastDaily === yesterdayKey ? career.dailyStreak + 1 : 1;
    const reward = 15 + Math.min(streak, 7) * 5;
    updateCareer((d) => {
      d.lastDaily = todayKey;
      d.dailyStreak = streak;
      d.coins += reward;
      pushLog(d, `مكافأة تسجيل يومي: +${reward} كوين (سلسلة ${streak} يوم).`);
    });
    showNotice(`مكافأة التسجيل اليومي: +${reward} كوين 🪙 (سلسلة ${streak} يوم)`);
  }

  /**
   * Spend training days before the next match: pick a style for one
   * day (recovery / normal / intense / brutal), or skip days for plain
   * natural rest. Fitness, readiness boost and player growth move
   * immediately; hard sessions can knock out a tired player.
   */
  function applyTrainingDays(styleId: TrainingStyleId | "skip", days: number) {
    const club = contractClub;
    if (!club) {
      showNotice("لازم تكون مدرب نادٍ الأول عشان تدرب فريقك.");
      return;
    }
    const daysLeft = career.trainingDaysLeft ?? TRAINING_DAYS_PER_MATCH;
    const actual = Math.min(days, daysLeft);
    if (actual <= 0) return;
    const style = styleId === "skip" ? null : trainingStyle(styleId);
    const fac = facilitiesOf(career, club);
    let knock: string | null = null;
    let avgAfter = 0;
    updateCareer((d) => {
      const fitness: Record<string, number> = { ...(d.fitness ?? {}) };
      for (let day = 0; day < actual; day += 1) {
        for (const player of club.players) {
          const key = eff.keyOf.get(`${club.id}|${player.name}`);
          if (!key) continue;
          const current = fitness[key] ?? 100;
          const next = style
            ? current + style.fitnessFlat + (100 - current) * style.recoveryRate
            : current + 2 + (100 - current) * 0.05;
          const clamped = Math.max(35, Math.min(100, next));
          if (clamped >= 99.5) delete fitness[key];
          else fitness[key] = clamped;
          if (style && style.growth > 0) {
            const age = player.age ?? 26;
            const ageFactor = age <= 23 ? 1.4 : age <= 29 ? 1 : 0.4;
            d.growth[key] = Math.max(-3, Math.min(4.5,
              (d.growth[key] ?? 0)
              + style.growth * (0.7 + fac.training * 0.15) * ageFactor));
          }
        }
        if (style) {
          recordDailyProgress(d, "train", 1);
          if (style.id === "intense" || style.id === "brutal") {
            recordDailyProgress(d, "hardTrain", 1);
          }
          // Hard sessions break tired legs: a player under 70% fitness
          // can pick up a knock and miss the next match.
          if (style.injuryRisk > 0 && !knock
            && Math.random() < style.injuryRisk) {
            const tired = club.players.filter((p) => {
              const key = eff.keyOf.get(`${club.id}|${p.name}`);
              return key !== undefined && (fitness[key] ?? 100) < 70;
            });
            const victim = tired[Math.floor(Math.random() * tired.length)];
            if (victim) knock = victim.name;
          }
        }
      }
      d.fitness = fitness;
      d.trainingDaysLeft = daysLeft - actual;
      if (style) {
        d.trainingBoost = Math.min(TRAINING_BOOST_CAP,
          (d.trainingBoost ?? 0) + style.boost * actual);
      }
      const values = club.players.map((p) => {
        const key = eff.keyOf.get(`${club.id}|${p.name}`);
        return key ? fitness[key] ?? 100 : 100;
      });
      avgAfter = Math.round(values.reduce((a, b) => a + b, 0) / values.length);
      pushLog(d, style
        ? `يوم تدريب بأسلوب «${style.name}»${actual > 1 ? ` ×${actual}` : ""}: متوسط لياقة الفريق ${avgAfter}% وجاهزية الماتش +${Math.round((d.trainingBoost ?? 0) * 10) / 10}%.`
        : `تخطيت ${actual === 1 ? "يوم تدريب" : `${actual} أيام تدريب`} للراحة: متوسط لياقة الفريق ${avgAfter}%.`);
      if (knock) {
        addNotification(d, "injury", `إصابة في التدريب: ${knock}`,
          `${knock} حس بشد عضلي في حصة التدريب القاسية وهيغيب عن المباراة القادمة. راجع تشكيلتك وبدائلك، وخلي بالك من اللاعيبة المجهدة في التدريب القاسي.`,
          season?.currentRound ?? null);
      }
    });
    if (knock && season && season.myClubId === club.id
      && !seasonFinished(season)) {
      const next: SeasonState = JSON.parse(JSON.stringify(season)) as SeasonState;
      next.unavailable[club.id] = {
        ...(next.unavailable[club.id] ?? {}),
        [knock]: {
          reason: "injury", roundsLeft: 1, severity: "minor",
          note: "شد عضلي من التدريب",
        },
      };
      persistSeason(next);
    }
    const remaining = daysLeft - actual;
    showNotice(knock
      ? `⚠️ ${knock} اتصاب في التدريب وهيغيب عن الماتش الجاي! متوسط لياقة الفريق ${avgAfter}%`
      : style
        ? `${style.icon} تدريب «${style.name}»${actual > 1 ? ` ×${actual} أيام` : ""} تم: متوسط اللياقة ${avgAfter}%${remaining > 0 ? ` · باقي ${remaining} ${remaining === 1 ? "يوم" : "أيام"} قبل الماتش` : " · فريقك جاهز للماتش ✅"}`
        : `⏭️ تخطيت ${actual === 1 ? "يوم" : `${actual} أيام`}: متوسط اللياقة ${avgAfter}%${remaining > 0 ? ` · باقي ${remaining} ${remaining === 1 ? "يوم" : "أيام"}` : " · فريقك جاهز للماتش ✅"}`);
  }

  /** Claim a finished daily task's coins (or the all-done bonus). */
  function claimDailyTask(taskId: string) {
    const state = dailyTaskState(career);
    if (state.claimed.includes(taskId)) return;
    let reward = 0;
    let title = "";
    if (taskId === DAILY_ALL_DONE_ID) {
      const allDone = state.tasks.every(
        (t) => (state.progress[t.event] ?? 0) >= t.target);
      if (!allDone) return;
      reward = DAILY_ALL_DONE_BONUS;
      title = "مكافأة إنجاز مهام اليوم كلها";
    } else {
      const task = state.tasks.find((t) => t.id === taskId);
      if (!task || (state.progress[task.event] ?? 0) < task.target) return;
      reward = task.reward;
      title = task.title;
    }
    updateCareer((d) => {
      const dateKey = localDateKey();
      if (!d.dailyTasks || d.dailyTasks.dateKey !== dateKey) {
        d.dailyTasks = { dateKey, progress: {}, claimed: [] };
      }
      if (d.dailyTasks.claimed.includes(taskId)) return;
      d.dailyTasks.claimed.push(taskId);
      d.coins += reward;
      pushLog(d, `مهمة يومية: ${title} · +${reward} كوين.`);
    });
    showNotice(`📋 مهمة يومية خلصت: ${title} · +${reward} كوين 🪙`);
  }

  function buyLicense() {
    const next = LICENSES.find((l) => l.level === career.license + 1);
    if (!next) return;
    if (career.xp < next.xpRequired) {
      showNotice(`${next.name} محتاجة ${next.xpRequired} خبرة، معاك ${career.xp}. العب وحقق مهام عشان تزود خبرتك.`);
      return;
    }
    if (career.coins < next.coinCost) {
      showNotice(`${next.name} تمنها ${next.coinCost} كوين، معاك ${career.coins}.`);
      return;
    }
    updateCareer((d) => {
      d.coins -= next.coinCost;
      d.license = next.level;
      d.popularity = Math.min(100, d.popularity + 3);
      pushLog(d, `حصلت على ${next.name}! أندية أكبر بقت متاحة.`);
    });
    showNotice(`مبروك! حصلت على ${next.name} 🎓`);
  }

  // ---------------------------------------------------------- coin shop
  function buyStaff(id: StaffId) {
    const level = career.staff?.[id] ?? 0;
    const info = STAFF_INFO.find((x) => x.id === id);
    if (!info || level >= STAFF_MAX) return;
    const cost = staffCost(level);
    if (career.coins < cost) {
      showNotice(`${info.name} مستوى ${level + 1} تمنه ${cost} كوين، معاك ${career.coins}. الكوين بتتجمع من الفوز والمهام والبطولات.`);
      return;
    }
    updateCareer((d) => {
      d.coins -= cost;
      d.staff = { ...d.staff, [id]: level + 1 };
      pushLog(d, `طورت طاقمك: ${info.name} بقى مستوى ${level + 1} مقابل ${cost} كوين.`);
      addNotification(d, "system", `${info.icon} ${info.name} مستوى ${level + 1}`,
        info.desc(level + 1), null);
    });
    showNotice(`${info.icon} ${info.name} بقى مستوى ${level + 1}!`);
  }

  function buyConsumable(id: string) {
    const item = CONSUMABLES.find((x) => x.id === id);
    if (!item) return;
    if (career.coins < item.cost) {
      showNotice(`${item.name} تمنه ${item.cost} كوين، معاك ${career.coins}.`);
      return;
    }
    if (id === "camp" && career.campYear === career.seasonYear) {
      showNotice("عملت معسكر إعدادي الموسم ده خلاص. المعسكر الجاي الموسم اللي جاي.");
      return;
    }
    if (id === "course" && career.courseYear === career.seasonYear) {
      showNotice("خدت دورة تدريبية الموسم ده خلاص.");
      return;
    }
    if ((id === "camp" || id === "treatment") && !contractClub) {
      showNotice("لازم تكون مدرب نادٍ الأول عشان تستفيد من ده.");
      return;
    }
    const club = contractClub;
    updateCareer((d) => {
      d.coins -= item.cost;
      if (id === "camp" && club) {
        d.campYear = d.seasonYear;
        for (const player of club.players) {
          const key = eff.keyOf.get(`${club.id}|${player.name}`);
          if (!key) continue;
          const gain = (player.age ?? 26) <= 22 ? 0.55 : 0.3;
          d.growth[key] = Math.min(4.5, (d.growth[key] ?? 0) + gain);
        }
        pushLog(d, `عملت معسكراً إعدادياً لفريق ${club.nameAr} مقابل ${item.cost} كوين ولاعبوك اتطوروا.`);
        addPress(d, `${club.nameAr} في معسكر مغلق بقيادة ${d.managerName}`,
          `دخل ${club.nameAr} معسكراً إعدادياً مغلقاً بقيادة ${d.managerName} لرفع جاهزية الفريق، وسط أجواء من التركيز والحماس.`,
          "manager", season?.currentRound ?? null);
      } else if (id === "morale") {
        d.moraleMatches = 3;
        d.popularity = Math.min(100, d.popularity + 1);
        pushLog(d, `عملت جلسة تحفيز للفريق مقابل ${item.cost} كوين. الروح المعنوية عالية لأقرب 3 مباريات.`);
      } else if (id === "course") {
        d.courseYear = d.seasonYear;
        d.xp += 90;
        pushLog(d, `خدت دورة تدريبية معتمدة مقابل ${item.cost} كوين: +90 خبرة.`);
      } else if (id === "treatment" && club) {
        // Advanced treatment also wipes the recovery form dip.
        for (const player of club.players) {
          const key = eff.keyOf.get(`${club.id}|${player.name}`);
          if (key && d.formDip) delete d.formDip[key];
        }
        pushLog(d, `علاج متقدم لفريق ${club.nameAr} مقابل ${item.cost} كوين: غياب أقل ومستوى يرجع بسرعة.`);
      }
      // treatment season-state edit handled below
    });
    if (id === "treatment" && season && club && season.myClubId === club.id) {
      const next: SeasonState = JSON.parse(JSON.stringify(season)) as SeasonState;
      const byPlayer = next.unavailable[club.id] ?? {};
      let healed = 0;
      for (const name of Object.keys(byPlayer)) {
        const entry = byPlayer[name] as { roundsLeft: number };
        entry.roundsLeft -= 1;
        healed += 1;
        if (entry.roundsLeft <= 0) delete byPlayer[name];
      }
      if (Object.keys(byPlayer).length === 0) delete next.unavailable[club.id];
      else next.unavailable[club.id] = byPlayer;
      persistSeason(next);
      showNotice(healed > 0
        ? `🩺 العلاج المتقدم قلّل غياب ${healed} من لاعبيك جولة واحدة!`
        : "🩺 مفيش غيابات حالياً، لكن العلاج اتحجز واتخصم تمنه.");
      return;
    }
    showNotice(`${item.icon} ${item.name} تم! -${item.cost} كوين`);
  }

  function buyCosmetic(id: string) {
    const item = COSMETICS.find((x) => x.id === id);
    if (!item || career.ownedCosmetics.includes(id)) return;
    if (career.coins < item.cost) {
      showNotice(`${item.name} تمنه ${item.cost} كوين، معاك ${career.coins}. ده هدف تجميع طويل المدى!`);
      return;
    }
    updateCareer((d) => {
      d.coins -= item.cost;
      d.ownedCosmetics.push(id);
      pushLog(d, `اشتريت ${item.name} بـ${item.cost} كوين.`);
      addPress(d, `${d.managerName} يخطف الأضواء خارج الملعب`,
        `لفت المدرب ${d.managerName} الأنظار بعد شرائه ${item.name}، في إشارة لنجاح مسيرته التدريبية داخل الملعب وخارجه.`,
        "manager", season?.currentRound ?? null);
    });
    showNotice(`${item.icon} بقيت صاحب ${item.name}!`);
  }


  /** New coin-store boosts: small, capped effects with cooldowns so
   *  coins help without buying wins. State lives in career.storeBoosts
   *  (optional field, old saves migrate by defaulting to {}). */
  function buyStoreBoost(id: StoreBoostId, playerName?: string) {
    const item = STORE_BOOSTS.find((x) => x.id === id);
    if (!item) return;
    const boosts = career.storeBoosts ?? {};
    const club = contractClub;
    const round = season?.currentRound ?? career.currentRound ?? 1;
    if (career.coins < item.cost) {
      showNotice(`${item.name} تمنه ${item.cost} كوين، معاك ${career.coins}.`);
      return;
    }
    if ((id === "recovery" || id === "physio" || id === "youth") && !club) {
      showNotice("لازم تكون مدرب نادٍ الأول عشان تستفيد من ده.");
      return;
    }
    if (id === "recovery" && boosts.recoveryKey) {
      const [y, r] = boosts.recoveryKey.split("-").map(Number);
      if (y === career.seasonYear && round - (r ?? 0) < 4) {
        showNotice(`جلسة الاستشفاء متاحة مرة كل 4 جولات. فاضل ${4 - (round - (r ?? 0))} جولات.`);
        return;
      }
    }
    if (id === "physio") {
      if (boosts.physioKey === `${career.seasonYear}-${round}`) {
        showNotice("العلاج المكثف متاح مرة واحدة كل جولة.");
        return;
      }
      const entry = club && season && season.myClubId === club.id && playerName
        ? season.unavailable[club.id]?.[playerName] : undefined;
      if (!entry) {
        showNotice("اختار لاعباً مصاباً أو موقوفاً من القائمة الأول.");
        return;
      }
    }
    if (id === "fans" && boosts.fanYear === career.seasonYear) {
      showNotice("عملت حملة جماهيرية الموسم ده خلاص. الحملة الجاية الموسم اللي جاي.");
      return;
    }
    if (id === "fans" && career.popularity >= 100) {
      showNotice("شعبيتك 100% أصلاً يا كابتن، الحملة مش هتزود حاجة.");
      return;
    }
    if (id === "youth" && boosts.youthYear === career.seasonYear) {
      showNotice("ركزت على الناشئين الموسم ده خلاص. المرة الجاية الموسم اللي جاي.");
      return;
    }
    if (id === "scoutdeal" && boosts.scoutDeal) {
      showNotice("عندك تقرير كشاف خاص محفوظ أصلاً، هيتخصم من أول صفقة شراء جاية.");
      return;
    }
    if (id === "shield" && boosts.sackShield) {
      showNotice("عندك درع ثقة محفوظ أصلاً، هيحميك من أول إقالة.");
      return;
    }
    let detail = "";
    updateCareer((d) => {
      d.coins -= item.cost;
      d.storeBoosts = { ...(d.storeBoosts ?? {}) };
      if (id === "recovery" && club) {
        d.storeBoosts.recoveryKey = `${d.seasonYear}-${round}`;
        const fitness: Record<string, number> = { ...(d.fitness ?? {}) };
        let helped = 0;
        for (const player of club.players) {
          const key = eff.keyOf.get(`${club.id}|${player.name}`);
          if (!key) continue;
          const current = fitness[key] ?? 100;
          if (current >= 99.5) continue;
          helped += 1;
          const next = Math.min(100, current + 18);
          if (next >= 99.5) delete fitness[key];
          else fitness[key] = next;
        }
        d.fitness = fitness;
        detail = helped > 0
          ? `لياقة ${helped} من لاعبيك زادت 18 نقطة (لحد 100).`
          : "فريقك كان في لياقة كاملة أصلاً.";
        pushLog(d, `جلسة استشفاء شاملة لفريق ${club.nameAr} مقابل ${item.cost} كوين.`);
      } else if (id === "physio" && club && playerName) {
        d.storeBoosts.physioKey = `${d.seasonYear}-${round}`;
        const key = eff.keyOf.get(`${club.id}|${playerName}`);
        if (key && d.formDip) delete d.formDip[key];
        pushLog(d, `علاج مكثف لـ${playerName} مقابل ${item.cost} كوين: غيابه قل جولتين.`);
      } else if (id === "fans") {
        d.storeBoosts.fanYear = d.seasonYear;
        d.popularity = Math.min(100, d.popularity + 4);
        detail = `شعبيتك بقت ${Math.round(d.popularity)}%.`;
        pushLog(d, `حملة جماهيرية مقابل ${item.cost} كوين: الشعبية +4.`);
        addPress(d, `${d.managerName} يفتح أبواب التدريب للجماهير`,
          `نظم ${d.managerName} لقاءً مفتوحاً مع جماهير فريقه، في خطوة لاقت ترحيباً واسعاً ورفعت شعبيته.`,
          "fans", season?.currentRound ?? null);
      } else if (id === "youth" && club) {
        d.storeBoosts.youthYear = d.seasonYear;
        let helped = 0;
        for (const player of club.players) {
          if ((player.age ?? 26) > 21) continue;
          const key = eff.keyOf.get(`${club.id}|${player.name}`);
          if (!key) continue;
          helped += 1;
          d.growth[key] = Math.min(4.5, (d.growth[key] ?? 0) + 0.35);
        }
        detail = helped > 0
          ? `${helped} من ناشئيك (21 سنة أو أقل) خدوا دفعة نمو.`
          : "مفيش لاعبين 21 سنة أو أقل في فريقك حالياً.";
        pushLog(d, `تركيز على الناشئين في ${club.nameAr} مقابل ${item.cost} كوين.`);
      } else if (id === "scoutdeal") {
        d.storeBoosts.scoutDeal = true;
        detail = "خصم إضافي 5% هيتطبق على أول صفقة شراء تتمها.";
        pushLog(d, `اشتريت تقرير كشاف خاص بـ${item.cost} كوين: خصم 5% على أول صفقة شراء.`);
      } else if (id === "shield") {
        d.storeBoosts.sackShield = true;
        detail = "هيحميك من أول إقالة، وبعدها يخلص.";
        pushLog(d, `اشتريت درع الثقة بـ${item.cost} كوين: حماية من إقالة واحدة.`);
      }
    });
    if (id === "physio" && club && playerName && season && season.myClubId === club.id) {
      const next: SeasonState = JSON.parse(JSON.stringify(season)) as SeasonState;
      const byPlayer = next.unavailable[club.id] ?? {};
      const entry = byPlayer[playerName];
      if (entry) {
        entry.roundsLeft -= 2;
        if (entry.roundsLeft <= 0) delete byPlayer[playerName];
        if (Object.keys(byPlayer).length === 0) delete next.unavailable[club.id];
        else next.unavailable[club.id] = byPlayer;
        persistSeason(next);
        detail = entry.roundsLeft <= 0
          ? `${playerName} بقى جاهز من المباراة الجاية!`
          : `غياب ${playerName} بقى ${entry.roundsLeft} ${entry.roundsLeft === 1 ? "جولة" : "جولات"} بس.`;
      }
    }
    showNotice(`${item.icon} ${item.name} تم! -${item.cost} كوين${detail ? ` · ${detail}` : ""}`);
  }

  /**
   * Paid player upgrade from his stats card: +1 rating (attributes rise
   * with it), first upgrade 5 coins, doubling per upgrade of the same
   * player, never past his personal maximum (from his original strength).
   */
  function upgradePlayer(club: Club, player: Player) {
    const key = eff.keyOf.get(`${club.id}|${player.name}`);
    if (!key) {
      showNotice("مش قادر أوصل لبيانات اللاعب ده دلوقتي، جرّب تاني.");
      return;
    }
    const cap = player.upgradeCap ?? PLAYER_MAX_RATING;
    if (player.rating >= cap) {
      showNotice(`🏆 ${player.name} وصل للحد الأقصى لقوته (${cap}) ومش هيزيد عن كده.`);
      return;
    }
    const count = career.playerUpgrades?.[key] ?? 0;
    const cost = playerUpgradeCost(count);
    if (career.coins < cost) {
      showNotice(`ترقية ${player.name} محتاجة ${cost} كوين، معاك ${career.coins} بس. العب ماتشات وحقق مهام عشان تجمع كوين.`);
      return;
    }
    updateCareer((d) => {
      d.coins -= cost;
      d.playerUpgrades = { ...(d.playerUpgrades ?? {}), [key]: count + 1 };
      pushLog(d, `رقّيت ${player.name} مقابل ${cost} كوين: قوته بقت ${player.rating + 1} (الحد الأقصى ${cap}).`);
    });
    showNotice(`⬆️ ${player.name} اترقى! قوته ${player.rating} ← ${player.rating + 1} (الحد الأقصى ${cap}) مقابل ${cost} كوين. الترقية الجاية بـ${cost * 2} كوين.`);
  }

  function answerPressConference(optionIndex: number) {
    const conf = career.pressConference;
    const option = conf?.options[optionIndex];
    if (!conf || !option) return;
    updateCareer((d) => {
      d.pressConference = null;
      d.popularity = Math.max(0, Math.min(100, d.popularity + option.popularity));
      if (option.morale) d.moraleMatches = Math.max(d.moraleMatches, 2);
      addPress(d, `تصريحات ${d.managerName} تشعل الصحافة`, option.quote,
        "manager", conf.round);
    });
    showNotice(option.popularity >= 0
      ? `تصريحاتك عجبت الجماهير: شعبية +${option.popularity}${option.morale ? " وروح الفريق ارتفعت" : ""}.`
      : "تصريحاتك عملت ضجة: شعبية -1 لكن روح الفريق ارتفعت.");
  }

  function markNotificationsRead() {
    updateCareer((d) => {
      d.notifications = d.notifications.map((n) => ({ ...n, read: true }));
    });
  }

  function clearReadNotifications() {
    updateCareer((d) => {
      d.notifications = d.notifications.filter((n) => !n.read);
    });
    showNotice("اتمسحت الإشعارات المقروءة كلها. 🧹");
  }

  function markPressRead() {
    if (!careerRef.current.press.some((a) => !a.read)) return;
    updateCareer((d) => {
      d.press = d.press.map((a) => ({ ...a, read: true }));
    });
  }

  function clearReadPress() {
    updateCareer((d) => {
      d.press = d.press.filter((a) => !a.read);
    });
    showNotice("اتمسحت الأخبار المقروءة كلها. 🧹");
  }

  const history = stateQuery.data?.history ?? [];

  /** Claim the unique username (and optionally set the manager display
   *  name). Returns the server verdict so the form can show errors. */
  async function registerUsername(
    username: string, managerName: string, tutorialSeen: boolean,
  ) {
    const result = await saveUsernameMutation.mutateAsync({
      username, tutorialSeen,
    });
    if (result.ok) {
      const name = managerName.trim();
      if (name && name !== careerRef.current.managerName) {
        updateCareer((d) => { d.managerName = name.slice(0, 30); });
      }
      showNotice(`🎉 أهلاً بيك يا @${result.username}! حسابك اتسجل وبياناتك هتتحفظ على حسابك بس.`);
    }
    return result;
  }

  const showOnboarding = account !== null && !onboardingDismissed
    && account.status !== "registered";

  // Trophy celebration sound the moment the cup splash appears.
  const celebrationKey = celebration
    ? `${celebration.title}|${celebration.club.id}` : null;
  useEffect(() => {
    if (celebrationKey) playTrophy();
  }, [celebrationKey]);

  return (
    <div data-app-scroll className="h-dvh-safe overflow-y-auto bg-[var(--bg)] text-[var(--text)]" dir="rtl">
      {showOnboarding && account && (
        <OnboardingScreen
          account={account}
          managerName={career.managerName}
          hasCareer={Boolean(career.contract) || season !== null
            || history.length > 0}
          onRegister={registerUsername}
          onPlayAsGuest={() => setOnboardingDismissed(true)}
        />
      )}
      {!showOnboarding && screen === "tutorial" && (
        <TutorialScreen
          onBack={() => setScreen("home")}
          onFinish={() => {
            if (account?.status === "registered" && !account.tutorialSeen) {
              markTutorialSeenMutation.mutate();
            }
            setScreen("home");
          }}
          finishLabel="تمام، يلا نلعب ⚽"
        />
      )}
      {!showOnboarding && screen === "home" && (
        <HomeScreen
          myClub={myClub}
          historyCount={history.length}
          seasonSummary={
            season
              ? seasonFinished(season)
                ? `موسم ${clubById(season.myClubId)?.nameAr ?? ""} انتهى · مركزك ${myPosition(season)}`
                : `${clubById(season.myClubId)?.nameAr ?? ""} · الجولة ${season.currentRound} من ${season.totalRounds} · مركزك ${myPosition(season)}`
              : null
          }
          season={season}
          career={career}
          contractClub={contractClub}
          dailyAvailable={career.lastDaily !== localDateKey()}
          onClaimDaily={claimDaily}
          onClaimDailyTask={claimDailyTask}
          onFriendly={() => setScreen("friendly")}
          onContinue={() => setScreen("setup")}
          onHistory={() => setScreen("history")}
          onSeason={enterSeason}
          onCountries={() => setScreen("countries")}
          onProfile={() => setScreen("profile")}
          onClub={() => setScreen("club")}
          onNotifications={() => setScreen("notifications")}
          onPress={() => setScreen("press")}
          onStore={() => setScreen("store")}
          username={account?.username ?? null}
          onTutorial={() => setScreen("tutorial")}
          onAcceptRenewal={(n) => deferHeavy("⏳ جاري تجديد العقد وتجهيز الموسم الجديد...", () => acceptRenewal(n))}
          onDeclineRenewal={declineRenewal}
          onOpenManagerOffer={setManagerOfferId}
          resolveClub={resolveClub}
        />
      )}
      {screen === "friendly" && (
        <FriendlyScreen
          leagueTab={leagueTab}
          setLeagueTab={setLeagueTab}
          myClub={myClub}
          opponentId={opponentId}
          career={career}
          onBack={() => setScreen("home")}
          onChooseMine={chooseClub}
          onChooseOpponent={pickFriendlyOpponent}
        />
      )}
      {screen === "setup" && myClub && (
        <SetupScreen
          myClub={myClub}
          formation={formation}
          lineup={lineup}
          tactics={tactics}
          setPieceRoles={setPieceRoles}
          onSetPieceRoles={(roles) => {
            setSetPieceRoles(roles);
            persistSetup({ setPieceRoles: roles });
          }}
          presetId={presetId}
          opponent={opponent}
          competitionId={competitionId}
          venue={venue}
          onBack={() => setScreen("friendly")}
          onFormation={changeFormation}
          onPreset={applyPreset}
          onTactics={(t) => { setTactics(t); setPresetId("custom"); }}
          onSlotTap={setPickerSlot}
          onAutoXi={() => setLineup(autoLineup(myClub, formation))}
          onOpponent={(c) => setOpponentId(c.id)}
          onCompetition={setCompetitionId}
          onVenue={setVenue}
          onStart={() => startMatch()}
          career={career}
          onUpgradePlayer={(player) => { if (myClub) upgradePlayer(myClub, player); }}
        />
      )}
      {screen === "match" && match && myClub && opponent && (
        <MatchScreen
          match={match}
          playing={playing}
          speed={speed}
          showSubs={showSubs}
          showTactics={showMatchTactics}
          onTogglePlay={() => {
            if (PAUSED_PHASES.includes(match.phase)) {
              startNextPeriod(match);
              setMatchTick((t) => t + 1);
              setPlaying(true);
            } else {
              // Pausing during a splash's lead-in cancels the auto-resume.
              if (splashQueueRef.current.length > 0) resumeAfterSplashRef.current = false;
              setPlaying((p) => !p);
            }
          }}
          onSpeed={setSpeed}
          onSkip={skipToEnd}
          onToggleSubs={() => { setShowSubs((v) => !v); setShowMatchTactics(false); setPlaying(false); }}
          onToggleTactics={() => { setShowMatchTactics((v) => !v); setShowSubs(false); setPlaying(false); }}
          onSub={(outName, inName) => {
            applySub(match, match.userSide, outName, inName);
            setMatchTick((t) => t + 1);
          }}
          onMatchTactics={(t) => {
            setTactics(t);
            setUserTactics(match, t);
            setMatchTick((v) => v + 1);
          }}
          onMatchRoles={(roles) => {
            setSetPieceRoles(roles);
            setUserRoles(match, roles);
            persistSetup({ setPieceRoles: roles });
            setMatchTick((v) => v + 1);
          }}
          onMatchFormation={(fid) => {
            setFormationId(fid);
            setUserFormation(match, fid);
            const me = match.userSide === "home" ? match.home : match.away;
            setLineup({ ...me.lineup });
            setMatchTick((v) => v + 1);
          }}
          onRematch={() => startMatch()}
          onSetup={() => { clearSplashes(); setPlaying(false); setScreen("setup"); }}
          onHome={() => { clearSplashes(); setPlaying(false); setScreen("home"); }}
          ownedFormations={career.ownedFormations}
          splash={currentSplash ?? null}
          onDismissSplash={advanceSplash}
          seasonMode={seasonMatchRef.current}
          cupMode={cupMatchRef.current !== null}
          coins={career.coins}
          onReplayMatch={replayMatch}
          onSeasonReturn={() => {
            clearSplashes();
            setPlaying(false);
            if (season) syncSeasonClub(season);
            setScreen("season");
          }}
        />
      )}
      {screen === "tactics" && (
        <TacticsScreen
          myClub={myClub}
          formation={formation}
          lineup={lineup}
          tactics={tactics}
          setPieceRoles={setPieceRoles}
          onSetPieceRoles={(roles) => {
            setSetPieceRoles(roles);
            persistSetup({ setPieceRoles: roles });
          }}
          presetId={presetId}
          career={career}
          nextMatchLabel={(() => {
            if (!season || seasonFinished(season)) return null;
            const fixture = myFixture(season);
            if (!fixture) return null;
            const opp = resolveClub(
              fixture.homeId === season.myClubId ? fixture.awayId : fixture.homeId);
            return opp
              ? `المباراة القادمة: ${opp.nameAr} · الجولة ${fixture.round} · ${fixture.homeId === season.myClubId ? "على ملعبك" : "خارج ملعبك"}`
              : null;
          })()}
          onFormation={changeFormation}
          onPreset={applyPreset}
          onTactics={(t) => { setTactics(t); setPresetId("custom"); }}
          onSlotTap={setPickerSlot}
          onAutoXi={() => {
            if (!myClub) return;
            const unavailable = season && season.myClubId === myClub.id
              ? unavailableNames(season, myClub.id)
              : new Set<string>();
            setLineup(sanitizeLineup(myClub, formation, autoLineup(myClub, formation), unavailable));
          }}
          onFriendly={() => setScreen("friendly")}
          onCountries={() => setScreen("countries")}
          onSeason={enterSeason}
          onUpgradePlayer={(player) => { if (myClub) upgradePlayer(myClub, player); }}
        />
      )}
      {screen === "season" && (
        <SeasonScreen
          season={season}
          myClub={myClub}
          career={career}
          resolveClub={resolveClub}
          clubsOfLeague={clubsOfLeague}
          onBack={() => setScreen("home")}
          onCountries={() => setScreen("countries")}
          onClub={() => setScreen("club")}
          onNextSeason={() => deferHeavy("⏳ جاري تجهيز الموسم الجديد...", startNextSeason)}
          onPlayCup={playCupMatch}
          onSimulateCup={simulateCupMatch}
          dueCup={dueCupRun()}
          onRequestRenewal={requestRenewal}
          onAcceptRenewal={(n) => deferHeavy("⏳ جاري تجديد العقد وتجهيز الموسم الجديد...", () => acceptRenewal(n))}
          onDeclineRenewal={declineRenewal}
          onNotifications={() => setScreen("notifications")}
          onPress={() => setScreen("press")}
          onStartSeason={(club) => { setContractClubId(club.id); setScreen("contract"); }}
          onPlayMatch={playSeasonMatch}
          onSimulateRound={simulateSeasonRound}
          onDeleteSeason={deleteSeason}
          onTactics={enterTactics}
          onOpenManagerOffer={setManagerOfferId}
          onTrain={(styleId) => applyTrainingDays(styleId, 1)}
          onSkipTraining={(days) => applyTrainingDays("skip", days)}
          onUpgradePlayer={upgradePlayer}
        />
      )}
      {screen === "countries" && (
        <CountriesScreen
          career={career}
          contractClub={contractClub}
          season={season}
          clubsOfLeague={clubsOfLeague}
          onBack={() => setScreen("home")}
          onPickClub={(club) => { setContractClubId(club.id); setScreen("contract"); }}
          onSeason={enterSeason}
          onClub={() => setScreen("club")}
        />
      )}
      {screen === "contract" && contractClubId && resolveClub(contractClubId) && (
        <ContractScreen
          club={resolveClub(contractClubId) as Club}
          career={career}
          onBack={() => setScreen("countries")}
          onSign={(seasons) => deferHeavy("⏳ جاري توقيع العقد وتجهيز فريقك...", () => signContract(resolveClub(contractClubId) as Club, seasons))}
        />
      )}
      {screen === "store" && (
        <StoreScreen
          career={career}
          club={contractClub ?? myClub}
          season={season}
          onBack={() => setScreen("home")}
          onBuyLicense={buyLicense}
          onBuyFormation={(f) => { buyFormation(f); }}
          onBuyPreset={(id) => { buyPreset(id); }}
          onBuyStaff={buyStaff}
          onBuyConsumable={buyConsumable}
          onBuyCosmetic={buyCosmetic}
          onBuyBoost={buyStoreBoost}
          onUpgradePlayer={upgradePlayer}
        />
      )}
      {screen === "profile" && (
        <ProfileScreen
          career={career}
          contractClub={contractClub}
          onBack={() => setScreen("home")}
          onSaveIdentity={(name, age) => updateCareer((d) => {
            d.managerName = name;
            if (!d.ageLocked) {
              d.managerAge = age;
              d.ageLocked = true;
              addNotification(d, "system", "تم تثبيت عمرك",
                `عمرك اتثبت عند ${age} سنة وهيزيد سنة مع كل موسم جديد، ومش هيتغير يدوياً تاني.`, null);
            }
          })}
          onDeleteCareer={deleteCareer}
          onShowCompletion={() => setShowCompletion(true)}
          account={account}
          onTutorial={() => setScreen("tutorial")}
          onSaveUsername={(username) =>
            registerUsername(username, careerRef.current.managerName, true)}
          onRedeemGiftCode={redeemGiftCode}
        />
      )}
      {screen === "club" && contractClub && (
        <ClubScreen
          career={career}
          club={contractClub}
          season={season}
          eff={eff}
          resolveClub={resolveClub}
          window={currentWindow()}
          date={careerDate()}
          onBack={() => setScreen("home")}
          onSeason={enterSeason}
          onResign={resignContract}
          onRequestRenewal={requestRenewal}
          onOpenManagerOffer={setManagerOfferId}
          updateCareer={updateCareer}
          showNotice={showNotice}
          onSquadChanged={() => {
            const club = resolveClub(contractClub.id);
            if (club) {
              setLineup((prev) => sanitizeLineup(club, formation, prev, new Set()));
            }
          }}
        />
      )}
      {screen === "history" && (
        <HistoryScreen
          history={history}
          loading={stateQuery.isPending}
          onBack={() => setScreen("home")}
          onClear={() => clearHistoryMutation.mutate()}
        />
      )}
      {screen === "notifications" && (
        <NotificationsScreen
          career={career}
          onBack={() => setScreen("home")}
          onMarkAllRead={markNotificationsRead}
          onClearRead={clearReadNotifications}
          onOpenOffers={() => setScreen(contractClub ? "club" : "countries")}
          onOpenSeason={enterSeason}
        />
      )}
      {screen === "press" && (
        <PressScreen
          career={career}
          onBack={() => setScreen("home")}
          onAnswerConference={answerPressConference}
          onMarkRead={markPressRead}
          onClearRead={clearReadPress}
        />
      )}
      {!showOnboarding && screen !== "match" && (
        <SiteFooter />
      )}
      {!showOnboarding && screen !== "match" && (
        <BottomNav
          screen={screen}
          onHome={() => setScreen("home")}
          onSeason={enterSeason}
          onTactics={enterTactics}
          onClub={() => setScreen(contractClub ? "club" : "countries")}
          onCountries={() => setScreen("countries")}
          onProfile={() => setScreen("profile")}
        />
      )}
      {ballonSplash && (
        <BallonSplash awards={ballonSplash} onDismiss={() => setBallonSplash(null)} />
      )}
      {(careerLocked || showCompletion) && career.completion && (
        <CareerCompletionModal
          completion={career.completion}
          rankPending={completionRankPending}
          locked={careerLocked}
          showNotice={showNotice}
          onClose={() => {
            // Only reachable for the historical certificate during a
            // later career; a locked career has no close button at all.
            if (careerLocked) return;
            setShowCompletion(false);
          }}
          onRestart={deleteCareer}
        />
      )}
      {celebration && (
        <CelebrationSplash
          celebration={celebration}
          managerName={career.managerName}
          onDismiss={() => setCelebration(null)}
        />
      )}
      {pickerSlot && myClub && (
        <PlayerPicker
          club={myClub}
          formation={formation}
          slotKey={pickerSlot}
          lineup={lineup}
          unavailable={
            (screen === "tactics" || screen === "season") && season && season.myClubId === myClub.id
              ? season.unavailable[myClub.id] ?? {}
              : {}
          }
          onPick={(name) => assignPlayer(pickerSlot, name)}
          onClose={() => setPickerSlot(null)}
        />
      )}
      {managerOfferId && (() => {
        const offer = pendingManagerOffers(career)
          .find((o) => o.id === managerOfferId);
        const club = offer ? resolveClub(offer.clubId) : null;
        if (!offer || !club || !contractClub || !career.contract) return null;
        const share = season && !seasonFinished(season)
          ? Math.max(0.15, (season.totalRounds - season.currentRound + 1) / season.totalRounds)
          : 1;
        return (
          <ManagerOfferModal
            offer={offer}
            club={club}
            currentClub={contractClub}
            coins={career.coins}
            currentSalary={career.contract.salaryCoins}
            clause={releaseClauseCoins(career.contract)}
            remainingShare={share}
            onNegotiate={(askS, askB) => negotiateWithClub(offer.id, askS, askB)}
            onAccept={(n) => acceptManagerOffer(offer.id, n)}
            onReject={() => rejectManagerOffer(offer.id)}
            onClose={() => setManagerOfferId(null)}
          />
        );
      })()}
      {notice && (
        <button
          type="button"
          onClick={() => setNotice(null)}
          aria-label={`إشعار: ${notice}. دوس للإغلاق`}
          className="ticker-in fixed inset-x-4 bottom-safe-offset-20 z-[60] mx-auto max-w-xl rounded-2xl border border-[var(--gold)] bg-[var(--surface2)] px-4 py-3 text-right font-bold shadow-2xl"
        >
          {notice}
        </button>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ pieces
export function Shield({ club, size = 44 }: { club: Club; size?: number }) {
  const textColor = isLight(club.color1) ? "#111" : "#fff";
  return (
    <div
      aria-hidden
      className="font-display flex shrink-0 items-center justify-center font-bold"
      style={{
        width: size, height: size * 1.08,
        background: `linear-gradient(160deg, ${club.color1} 55%, ${club.color2} 55%)`,
        color: textColor,
        clipPath: "polygon(50% 0%, 100% 12%, 100% 62%, 50% 100%, 0% 62%, 0% 12%)",
        fontSize: size * 0.26,
        textShadow: "0 1px 2px rgba(0,0,0,.45)",
      }}
    >
      <span style={{ transform: "translateY(-8%)" }}>{club.short}</span>
    </div>
  );
}

function isLight(hex: string): boolean {
  const h = hex.replace("#", "");
  if (h.length < 6) return false;
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 170;
}

function Stars({ tier }: { tier: number }) {
  const n = tier >= 79 ? 5 : tier >= 75 ? 4 : tier >= 70 ? 3 : tier >= 65 ? 2 : 1;
  return (
    <span aria-label={`قوة الفريق ${tier}`} className="text-[var(--gold)] text-xs tracking-tight">
      {"★".repeat(n)}<span className="text-[var(--dim)]">{"★".repeat(5 - n)}</span>
    </span>
  );
}


// ------------------------------------------------------- manager offers UI
/** Pending poaching offers for the manager, shown wherever he decides. */
function ManagerOfferCards(props: {
  career: CareerState;
  resolveClub: (id: string | null | undefined) => Club | null;
  onOpen: (offerId: string) => void;
}) {
  const offers = pendingManagerOffers(props.career);
  if (offers.length === 0) return null;
  return (
    <>
      {offers.map((offer) => {
        const club = props.resolveClub(offer.clubId);
        if (!club) return null;
        const clause = props.career.contract
          ? releaseClauseCoins(props.career.contract)
          : offer.releaseClauseCoins;
        return (
          <section key={offer.id}
            className="mt-3 rounded-3xl border-2 border-[var(--gold)] bg-[var(--surface)] p-4 shadow-[0_14px_36px_rgba(0,0,0,.45)]"
            aria-label={`عرض انتقال من ${club.nameAr} لتدريبه`}>
            <div className="flex items-center gap-3">
              <Shield club={club} size={46} />
              <div className="min-w-0 flex-1">
                <div className="font-display text-lg font-extrabold leading-tight">
                  💼 {club.nameAr} عايزك مدرباً له!
                </div>
                <p className="text-sm text-[var(--dim)]">
                  {leagueOf(club)?.nameAr} · عرض في فترة الانتقالات {offer.window === "summer" ? "الصيفية" : "الشتوية"} · {offer.reason}
                </p>
              </div>
              <Stars tier={club.tier} />
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 text-center text-sm">
              <div className="rounded-2xl bg-[var(--bg)] px-2 py-2">
                <div className="font-display font-extrabold text-[var(--gold)]">{offer.salaryCoins} 🪙</div>
                <div className="text-xs text-[var(--dim)]">راتب / موسم</div>
              </div>
              <div className="rounded-2xl bg-[var(--bg)] px-2 py-2">
                <div className="font-display font-extrabold text-[var(--gold)]">{offer.bonusCoins} 🪙</div>
                <div className="text-xs text-[var(--dim)]">مكافأة المهام</div>
              </div>
              <div className="rounded-2xl bg-[var(--bg)] px-2 py-2">
                <div className="font-display font-extrabold text-[#f87171]">-{clause} 🪙</div>
                <div className="text-xs text-[var(--dim)]">فسخ عقدك الحالي</div>
              </div>
            </div>
            <p className="mt-2 text-xs text-[var(--dim)]">
              العقد المقترح {offer.seasons} مواسم. تقدر تتفاوض على المرتب والمكافأة قبل ما تقرر،
              والعرض ساري لحد ما فترة الانتقالات تقفل بس.
            </p>
            <button type="button" onClick={() => props.onOpen(offer.id)}
              aria-label={`افتح عرض ${club.nameAr} وتفاوض على المرتب والمكافأة`}
              className="font-display mt-3 w-full rounded-xl bg-[var(--gold)] py-3 font-extrabold text-black">
              افتح العرض وتفاوض 💼
            </button>
          </section>
        );
      })}
    </>
  );
}

/** Negotiate salary + bonus, then accept (paying the clause) or reject. */
function ManagerOfferModal(props: {
  offer: ManagerOffer;
  club: Club;
  currentClub: Club;
  coins: number;
  currentSalary: number;
  clause: number;
  remainingShare: number;
  onNegotiate: (askSalary: number, askBonus: number) => void;
  onAccept: (seasons: number) => void;
  onReject: () => void;
  onClose: () => void;
}) {
  const { offer, club } = props;
  const [askSalary, setAskSalary] = useState(offer.salaryCoins);
  const [askBonus, setAskBonus] = useState(offer.bonusCoins);
  const [seasons, setSeasons] = useState(offer.seasons);
  const [confirm, setConfirm] = useState<"accept" | "reject" | null>(null);
  // After a counter-offer the table terms move; asks follow them.
  useEffect(() => {
    setAskSalary(offer.salaryCoins);
    setAskBonus(offer.bonusCoins);
    setConfirm(null);
  }, [offer.salaryCoins, offer.bonusCoins, offer.negotiationRounds]);

  const paidNow = Math.round(
    offer.salaryCoins * (1 + (seasons - 1) * 0.1) * props.remainingShare);
  const net = paidNow - props.clause;
  const asksChanged = askSalary !== offer.salaryCoins || askBonus !== offer.bonusCoins;
  const countersLeft = Math.max(0, 3 - offer.negotiationRounds);

  const stepper = (
    label: string, value: number, setValue: (n: number) => void,
    min: number, max: number, current: number,
  ) => (
    <div className="rounded-2xl bg-[var(--bg)] p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="font-bold">{label}</span>
        <span className="text-sm text-[var(--dim)]">
          المعروض: <b className="text-[var(--gold)]">{current} 🪙</b>
        </span>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <button type="button" aria-label={`قلل ${label}`}
          onClick={() => setValue(Math.max(min, value - Math.max(1, Math.round(current * 0.05))))}
          className="h-10 w-10 shrink-0 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-xl font-extrabold">−</button>
        <input type="range" min={min} max={max} step={1} value={value}
          aria-label={`${label} اللي بتطلبه بالكوين`}
          onChange={(e) => setValue(Number(e.target.value))}
          className="min-w-0 flex-1 accent-[#f5c542]" />
        <button type="button" aria-label={`زوّد ${label}`}
          onClick={() => setValue(Math.min(max, value + Math.max(1, Math.round(current * 0.05))))}
          className="h-10 w-10 shrink-0 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-xl font-extrabold">+</button>
        <span className="font-display w-20 shrink-0 text-center font-extrabold text-[var(--gold)]">
          {value} 🪙
        </span>
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-[70] overflow-y-auto bg-black/75 p-3 pb-safe-offset-4"
      role="dialog" aria-modal="true" aria-label={`عرض ${club.nameAr} لتدريبه والتفاوض عليه`}>
      <div className="mx-auto my-4 w-full max-w-xl rounded-[26px] border border-[var(--gold)] bg-[var(--surface)] p-4 text-[var(--text)] shadow-2xl">
        <div className="flex items-start gap-3">
          <Shield club={club} size={52} />
          <div className="min-w-0 flex-1">
            <h3 className="font-display text-2xl font-extrabold leading-tight">
              💼 {club.nameAr} عايزك مدرباً له
            </h3>
            <p className="text-sm text-[var(--dim)]">
              {leagueOf(club)?.nameAr} · فترة الانتقالات {offer.window === "summer" ? "الصيفية" : "الشتوية"} · {offer.reason}
            </p>
          </div>
          <button type="button" onClick={props.onClose} aria-label="اقفل العرض من غير قرار"
            className="shrink-0 rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 font-bold">
            ✕
          </button>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2 text-center text-sm">
          <div className="rounded-2xl bg-[var(--bg)] px-2 py-2.5">
            <div className="text-xs text-[var(--dim)]">راتبك الحالي مع {props.currentClub.nameAr}</div>
            <div className="font-display text-lg font-extrabold">{props.currentSalary} 🪙 / موسم</div>
          </div>
          <div className="rounded-2xl bg-[var(--bg)] px-2 py-2.5">
            <div className="text-xs text-[var(--dim)]">فسخ عقدك الحالي (يتخصم منك)</div>
            <div className="font-display text-lg font-extrabold text-[#f87171]">-{props.clause} 🪙</div>
          </div>
        </div>

        {offer.clubMessage && (
          <p className="mt-3 rounded-2xl border border-[var(--gold)]/60 bg-[var(--bg)] px-3 py-2.5 text-sm font-bold">
            🗣️ {offer.clubMessage}
          </p>
        )}

        <h4 className="font-display mt-4 font-extrabold">اتفق على شروطك: المرتب والمكافأة</h4>
        <p className="text-xs text-[var(--dim)]">
          حرّك طلبك وابعت التفاوض: طلب معقول هيتقبل، وطلب عالي هيجيلك عرض مضاد.
          باقي {countersLeft} جولات تفاوض، والطمع الزيادة ممكن يخليهم ينسحبوا.
        </p>
        <div className="mt-2 space-y-2">
          {stepper("المرتب / موسم", askSalary, setAskSalary,
            offer.salaryCoins, Math.round(offer.salaryCoins * 1.8), offer.salaryCoins)}
          {stepper("مكافأة تحقيق المهام", askBonus, setAskBonus,
            offer.bonusCoins, Math.round(Math.max(1, offer.bonusCoins) * 1.8), offer.bonusCoins)}
        </div>
        <button type="button" disabled={!asksChanged}
          onClick={() => props.onNegotiate(askSalary, askBonus)}
          aria-label={`ابعت طلب التفاوض: مرتب ${askSalary} كوين ومكافأة ${askBonus} كوين`}
          className="font-display mt-3 w-full rounded-xl border border-[var(--gold)] bg-[var(--bg)] py-3 font-extrabold text-[var(--gold)] disabled:opacity-40">
          {asksChanged
            ? `ابعت التفاوض: مرتب ${askSalary} ومكافأة ${askBonus} 🪙`
            : "زوّد طلبك الأول عشان تتفاوض"}
        </button>

        <h4 className="font-display mt-4 font-extrabold">مدة العقد مع {club.nameAr}</h4>
        <div className="mt-2 grid grid-cols-4 gap-2">
          {[1, 2, 3, 4].map((n) => (
            <button key={n} type="button" onClick={() => setSeasons(n)}
              aria-label={`عقد لمدة ${n} ${n === 1 ? "موسم" : "مواسم"}`}
              aria-pressed={seasons === n}
              className={`rounded-xl py-2.5 font-bold ${seasons === n
                ? "bg-[var(--gold)] text-black"
                : "border border-[var(--border)] bg-[var(--bg)]"}`}>
              {n === 1 ? "موسم" : n === 2 ? "موسمين" : `${n} مواسم`}
            </button>
          ))}
        </div>
        <p className="mt-2 rounded-2xl bg-[var(--bg)] px-3 py-2.5 text-sm">
          لو وقعت دلوقتي: يتخصم منك <b className="text-[#f87171]">{props.clause} 🪙</b> فسخ عقد {props.currentClub.nameAr}،
          ويوصلك <b className="text-[var(--gold)]">{paidNow} 🪙</b> راتب{props.remainingShare < 1 ? " باقي الموسم" : " الموسم"}،
          يعني صافي <b className={net >= 0 ? "text-[#4ade80]" : "text-[#f87171]"}>
            {net >= 0 ? "+" : ""}{net} 🪙</b> ورصيدك يبقى {props.coins + net} 🪙.
          {props.coins + net < 0 && " رصيدك هيبقى بالسالب، فكر كويس قبل ما توقع."}
        </p>

        {confirm === "accept" ? (
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={() => props.onAccept(seasons)}
              className="font-display flex-1 rounded-xl bg-[var(--gold)] py-3 font-extrabold text-black">
              أيوه، ادفع {props.clause} ووقّع مع {club.nameAr}
            </button>
            <button type="button" onClick={() => setConfirm(null)}
              className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 py-3 font-bold">
              استنى
            </button>
          </div>
        ) : confirm === "reject" ? (
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={props.onReject}
              className="font-display flex-1 rounded-xl bg-[var(--danger)] py-3 font-extrabold text-white">
              أيوه، ارفض وكمل مع {props.currentClub.nameAr}
            </button>
            <button type="button" onClick={() => setConfirm(null)}
              className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 py-3 font-bold">
              استنى
            </button>
          </div>
        ) : (
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setConfirm("accept")}
              aria-label={`اقبل عرض ${club.nameAr} وادفع ${props.clause} كوين فسخ عقد`}
              className="font-display rounded-xl bg-[var(--gold)] py-3 font-extrabold text-black">
              اقبل ووقّع ✍️
            </button>
            <button type="button" onClick={() => setConfirm("reject")}
              aria-label={`ارفض عرض ${club.nameAr} وكمل مع ${props.currentClub.nameAr}`}
              className="rounded-xl border border-[var(--danger)] bg-[var(--bg)] py-3 font-bold text-[#f87171]">
              ارفض العرض
            </button>
          </div>
        )}
        <p className="mt-2 text-center text-xs text-[var(--dim)]">
          العرض ساري لحد ما فترة الانتقالات تقفل، وبعدها بينتهي تلقائياً.
        </p>
      </div>
    </div>
  );
}

// -------------------------------------------------------------------- home
function HomeScreen(props: {
  myClub: Club | null;
  historyCount: number;
  seasonSummary: string | null;
  season: SeasonState | null;
  career: CareerState;
  contractClub: Club | null;
  dailyAvailable: boolean;
  onClaimDaily: () => void;
  onClaimDailyTask: (taskId: string) => void;
  onFriendly: () => void;
  onContinue: () => void;
  onHistory: () => void;
  onSeason: () => void;
  onCountries: () => void;
  onProfile: () => void;
  onClub: () => void;
  onNotifications: () => void;
  onPress: () => void;
  onStore: () => void;
  username: string | null;
  onTutorial: () => void;
  onAcceptRenewal: (seasons: number) => void;
  onDeclineRenewal: () => void;
  onOpenManagerOffer: (offerId: string) => void;
  resolveClub: (id: string | null | undefined) => Club | null;
}) {
  const unread = props.career.notifications.filter((n) => !n.read).length;
  const pressUnread = props.career.press.filter((a) => !a.read).length;
  const renewalClub = props.career.renewal
    ? props.resolveClub(props.career.renewal.clubId) : null;
  const displayClub = props.contractClub ?? props.myClub;
  const season = props.season;
  const finished = season ? seasonFinished(season) : false;
  const myRow = season
    ? leagueTable(season).find((r) => r.club.id === season.myClubId)
    : undefined;
  const position = season ? myPosition(season) : null;
  const fixture = season && !finished ? myFixture(season) : null;
  const nextOpp = fixture && season
    ? props.resolveClub(
        fixture.homeId === season.myClubId ? fixture.awayId : fixture.homeId)
    : null;
  const nextVenue = fixture && season
    ? (fixture.homeId === season.myClubId ? "على ملعبك" : "خارج ملعبك")
    : null;
  const derby = season && nextOpp ? derbyOf(season.myClubId, nextOpp.id) : null;
  const leagueName = displayClub
    ? LEAGUES.find((l) => l.id === displayClub.leagueId)?.nameAr ?? null
    : null;

  return (
    <div className="bg-[#050e20] text-[#eef3ff]">
      <main className="mx-auto max-w-3xl px-4 pb-44 pt-4">
        {/* ---- Hero: stadium at night, navy & gold ---- */}
        <section
          aria-label="ناديك والموسم"
          className="relative overflow-hidden rounded-[28px] border border-[#f5c542]/35 shadow-[0_18px_45px_rgba(0,0,0,.5)]"
          style={{
            background:
              "linear-gradient(180deg,#0c2450 0%,#081a3a 52%,#06122a 100%)",
          }}
        >
          {/* floodlights + crowd + pitch (decorative) */}
          <div aria-hidden className="pointer-events-none absolute inset-0">
            <div className="absolute -top-16 right-2 h-44 w-44 rounded-full opacity-70"
              style={{ background: "radial-gradient(circle,rgba(255,236,170,.55) 0%,rgba(255,236,170,0) 65%)" }} />
            <div className="absolute -top-16 left-2 h-44 w-44 rounded-full opacity-70"
              style={{ background: "radial-gradient(circle,rgba(255,236,170,.55) 0%,rgba(255,236,170,0) 65%)" }} />
            <div className="absolute inset-x-0 top-10 h-24 opacity-25"
              style={{
                backgroundImage:
                  "radial-gradient(rgba(190,210,255,.9) 1.1px,transparent 1.6px)",
                backgroundSize: "9px 7px",
                maskImage: "linear-gradient(180deg,transparent,#000 35%,transparent)",
                WebkitMaskImage:
                  "linear-gradient(180deg,transparent,#000 35%,transparent)",
              }} />
            <div className="absolute inset-x-3 bottom-0 h-24"
              style={{
                clipPath: "polygon(9% 0,91% 0,100% 100%,0 100%)",
                background:
                  "repeating-linear-gradient(90deg,#14532d 0 34px,#1a6b3c 34px 68px)",
              }} />
            <div className="absolute inset-x-0 bottom-0 h-24"
              style={{
                background:
                  "linear-gradient(180deg,rgba(6,18,42,.92) 0%,rgba(6,18,42,.25) 45%,rgba(6,18,42,.55) 100%)",
              }} />
            <div className="absolute bottom-3 left-1/2 h-16 w-16 -translate-x-1/2 rounded-full border-2 border-white/35" />
            <div className="absolute bottom-0 left-1/2 h-24 w-0.5 -translate-x-1/2 bg-white/25" />
          </div>

          <div className="relative px-4 pb-5 pt-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex gap-2">
                <button type="button" onClick={props.onNotifications}
                  aria-label={`الإشعارات${unread > 0 ? `، ${unread} غير مقروءة` : ""}`}
                  className="relative flex h-11 w-11 items-center justify-center rounded-full border border-white/25 bg-white/10 text-xl backdrop-blur">
                  <span aria-hidden>🔔</span>
                  {unread > 0 && (
                    <span aria-hidden className="font-display absolute -left-1 -top-1 min-w-5 rounded-full bg-[#ef4444] px-1 py-0.5 text-[11px] font-extrabold leading-none text-white">
                      {unread}
                    </span>
                  )}
                </button>
                <button type="button" onClick={props.onPress}
                  aria-label={`الصحافة: أخبار ومؤتمرات الموسم${pressUnread > 0 ? `، ${pressUnread} خبر غير مقروء` : ""}${props.career.pressConference ? "، وفي مؤتمر صحفي مستنيك" : ""}`}
                  className="relative flex h-11 w-11 items-center justify-center rounded-full border border-white/25 bg-white/10 text-xl backdrop-blur">
                  <span aria-hidden>📰</span>
                  {(pressUnread > 0 || props.career.pressConference) && (
                    <span aria-hidden className="font-display absolute -left-1 -top-1 min-w-5 rounded-full bg-[#f5c542] px-1 py-0.5 text-[11px] font-extrabold leading-none text-black">
                      {props.career.pressConference ? "!" : pressUnread}
                    </span>
                  )}
                </button>
                <button type="button" onClick={props.onStore}
                  aria-label="المتجر: الرخص وكل مشتريات الكوين"
                  className="relative flex h-11 w-11 items-center justify-center rounded-full border border-[#f5c542]/60 bg-[#f5c542]/20 text-xl backdrop-blur">
                  <span aria-hidden>🛒</span>
                </button>
                <SoundToggle />
              </div>
              <button type="button" onClick={props.onProfile}
                aria-label={`رصيدك ${props.career.coins} كوين، افتح ملف المدرب`}
                className="font-display flex items-center gap-1.5 rounded-full border border-[#f5c542]/50 bg-[#f5c542]/15 px-3.5 py-2 font-extrabold text-[#ffd968]">
                <span aria-hidden>🪙</span> {props.career.coins}
              </button>
            </div>

            <div className="mt-3 text-center">
              <img
                src={logoUrl}
                alt="لوجو تكتيك: مدرب يشير إلى لوحة تكتيك ذهبية"
                width={800}
                height={800}
                className="mx-auto w-44 rounded-[26px] border border-[#f5c542]/50 shadow-[0_16px_38px_rgba(0,0,0,.6)] sm:w-52"
              />
              <div className="mt-3 flex items-center justify-center gap-2.5">
                {displayClub && (
                  <span className="shrink-0 drop-shadow-[0_6px_12px_rgba(0,0,0,.55)]">
                    <Shield club={displayClub} size={42} />
                  </span>
                )}
                <h1 className="font-display text-3xl font-extrabold leading-tight">
                  {displayClub ? displayClub.nameAr : "اختر ناديك وابدأ المسيرة"}
                </h1>
              </div>
              <p className="mt-1 text-sm font-semibold text-[#b9cbe9]">
                {displayClub
                  ? `${leagueName ?? ""} · موسم ${seasonLabel(props.career.seasonYear)}`
                  : `${LEAGUES.length} دورياً في 4 قارات: أفريقيا وآسيا وأوروبا والأمريكتين · قوائم موسم ${SEASON} · وبطولات قارية وكأس عالم للأندية بأنظمتها الحالية`}
              </p>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5 text-[12px] font-bold">
                <span className="rounded-full bg-white/10 px-2.5 py-1">
                  🧑‍🏫 {props.career.managerName}
                </span>
                {props.username && (
                  <span className="rounded-full bg-[#f5c542]/20 px-2.5 py-1 text-[#ffd968]" dir="ltr">
                    @{props.username}
                  </span>
                )}
                <span className="rounded-full bg-white/10 px-2.5 py-1">
                  {licenseByLevel(props.career.license).name}
                </span>
                <span className="rounded-full bg-white/10 px-2.5 py-1">
                  الشعبية {Math.round(props.career.popularity)}%
                </span>
                <span className="rounded-full bg-white/10 px-2.5 py-1">
                  الخبرة {props.career.xp}
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* ---- alerts ---- */}
        {props.career.renewal && renewalClub && (
          <section className="mt-3 rounded-3xl border border-[#f5c542] bg-[#0d2145] p-4"
            aria-label="عرض تجديد العقد">
            <div className="flex items-center gap-3">
              <Shield club={renewalClub} size={44} />
              <div className="min-w-0 flex-1">
                <div className="font-display text-lg font-extrabold">
                  ✍️ {renewalClub.nameAr} يعرض عليك التجديد!
                </div>
                <p className="text-sm text-[#9db4d8]">
                  عقدك انتهى لكن أداؤك عجب الإدارة ({props.career.renewal.performanceNote}).
                  العرض: راتب {props.career.renewal.salaryCoins} كوين للموسم.
                </p>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-4 gap-2">
              {[1, 2, 3].map((n) => (
                <button key={n} type="button" onClick={() => props.onAcceptRenewal(n)}
                  aria-label={`تجديد العقد مع ${renewalClub.nameAr} لمدة ${n} ${n === 1 ? "موسم" : "مواسم"}`}
                  className="rounded-xl bg-[#f5c542] py-2.5 font-bold text-black">
                  جدد {n === 1 ? "موسم" : n === 2 ? "موسمين" : "3 مواسم"}
                </button>
              ))}
              <button type="button" onClick={props.onDeclineRenewal}
                className="rounded-xl border border-white/20 bg-[#081a3a] py-2.5 font-bold">
                ارفض
              </button>
            </div>
          </section>
        )}

        <ManagerOfferCards career={props.career} resolveClub={props.resolveClub}
          onOpen={props.onOpenManagerOffer} />

        {props.contractClub && (() => {
          const expiring = expiringPlayers(props.contractClub, props.career.seasonYear);
          if (expiring.length === 0) return null;
          return (
            <button type="button" onClick={props.onClub}
              aria-label={`عقود ${expiring.length} لاعبين بتنتهي الموسم ده، افتح عقود اللاعبين للتجديد`}
              className="mt-3 flex w-full items-center gap-3 rounded-2xl border border-[#ef4444]/70 bg-[#0d2145] p-3 text-right">
              <span aria-hidden className="text-2xl">📝</span>
              <span className="flex-1">
                <span className="block font-bold">
                  عقود {expiring.length} من لاعبيك بتخلص الموسم ده!
                </span>
                <span className="block text-sm text-[#9db4d8]">
                  {expiring.slice(0, 4).map((x) => x.name).join("، ")}
                  {expiring.length > 4 ? " وغيرهم" : ""} · جدد لهم وإلا هيمشوا مجاناً
                </span>
              </span>
              <span className="font-display font-extrabold text-[#f87171]">جدد ←</span>
            </button>
          );
        })()}

        {props.dailyAvailable && (
          <button
            type="button"
            onClick={props.onClaimDaily}
            className="mt-3 flex w-full items-center gap-3 rounded-2xl border border-[#f5c542]/60 bg-[#0d2145] p-3 text-right"
          >
            <span aria-hidden className="text-2xl">🪙</span>
            <span className="flex-1">
              <span className="block font-bold">مكافأة التسجيل اليومي جاهزة!</span>
              <span className="block text-sm text-[#9db4d8]">
                دوس واستلم كوين، وكل يوم ورا بعض يزود المكافأة
                {props.career.dailyStreak > 0 ? ` · سلسلتك ${props.career.dailyStreak} يوم` : ""}
              </span>
            </span>
            <span className="font-display font-extrabold text-[#f5c542]">استلم</span>
          </button>
        )}

        {/* ---- daily tasks: fresh every day after midnight ---- */}
        {(() => {
          const daily = dailyTaskState(props.career);
          const doneCount = daily.tasks.filter(
            (t) => (daily.progress[t.event] ?? 0) >= t.target).length;
          const allDone = doneCount === daily.tasks.length;
          const claimable = daily.tasks
            .filter((t) => (daily.progress[t.event] ?? 0) >= t.target
              && !daily.claimed.includes(t.id))
            .reduce((sum, t) => sum + t.reward, 0)
            + (allDone && !daily.claimed.includes(DAILY_ALL_DONE_ID)
              ? DAILY_ALL_DONE_BONUS : 0);
          return (
            <section className="mt-3 rounded-3xl border border-[#f5c542]/40 bg-[#0d2145] p-4"
              aria-label="مهام اليوم">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-lg font-extrabold">📋 مهام اليوم</h2>
                <span className="text-xs font-bold text-[#9db4d8]">
                  {doneCount} من {daily.tasks.length} خلصت · تتجدد بعد منتصف الليل
                </span>
              </div>
              {claimable > 0 && (
                <p className="mt-1 text-sm font-bold text-[#ffd968]">
                  🪙 عندك {claimable} كوين جاهزة للاستلام من مهام النهاردة
                </p>
              )}
              <ul className="mt-3 space-y-2">
                {daily.tasks.map((task) => {
                  const progress = Math.min(
                    daily.progress[task.event] ?? 0, task.target);
                  const done = progress >= task.target;
                  const claimed = daily.claimed.includes(task.id);
                  return (
                    <li key={task.id}
                      className="flex items-center gap-3 rounded-2xl bg-[#081a3a] px-3 py-2.5">
                      <span aria-hidden className="text-xl">{task.icon}</span>
                      <span className="min-w-0 flex-1">
                        <span className={`block font-bold leading-tight ${claimed ? "text-[#9db4d8] line-through" : ""}`}>
                          {task.title}
                        </span>
                        <span className="mt-1 flex items-center gap-2">
                          <span className="h-1.5 w-24 overflow-hidden rounded-full bg-white/10" aria-hidden>
                            <span className="block h-full bg-[#f5c542]"
                              style={{ width: `${(progress / task.target) * 100}%` }} />
                          </span>
                          <span className="text-xs font-bold text-[#9db4d8]">
                            {progress} / {task.target} · +{task.reward} كوين
                          </span>
                        </span>
                      </span>
                      {claimed ? (
                        <span className="font-display shrink-0 font-extrabold text-[#4ade80]">✅ استلمت</span>
                      ) : done ? (
                        <button type="button"
                          onClick={() => props.onClaimDailyTask(task.id)}
                          aria-label={`استلم ${task.reward} كوين عن مهمة: ${task.title}`}
                          className="font-display shrink-0 rounded-xl bg-[#f5c542] px-3.5 py-2 font-extrabold text-black">
                          استلم 🪙
                        </button>
                      ) : (
                        <span className="shrink-0 text-sm font-bold text-[#9db4d8]">لسه…</span>
                      )}
                    </li>
                  );
                })}
                <li className="flex items-center gap-3 rounded-2xl border border-dashed border-[#f5c542]/50 px-3 py-2.5">
                  <span aria-hidden className="text-xl">🎁</span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-bold leading-tight">
                      خلص مهام اليوم كلها
                    </span>
                    <span className="text-xs font-bold text-[#9db4d8]">
                      مكافأة إضافية +{DAILY_ALL_DONE_BONUS} كوين
                    </span>
                  </span>
                  {daily.claimed.includes(DAILY_ALL_DONE_ID) ? (
                    <span className="font-display shrink-0 font-extrabold text-[#4ade80]">✅ استلمت</span>
                  ) : allDone ? (
                    <button type="button"
                      onClick={() => props.onClaimDailyTask(DAILY_ALL_DONE_ID)}
                      aria-label={`استلم مكافأة إنجاز مهام اليوم كلها ${DAILY_ALL_DONE_BONUS} كوين`}
                      className="font-display shrink-0 rounded-xl bg-[#f5c542] px-3.5 py-2 font-extrabold text-black">
                      استلم 🪙
                    </button>
                  ) : (
                    <span className="shrink-0 text-sm font-bold text-[#9db4d8]">
                      {doneCount} / {daily.tasks.length}
                    </span>
                  )}
                </li>
              </ul>
            </section>
          );
        })()}

        {/* ---- stat cards ---- */}
        <div className="mt-4 grid grid-cols-2 gap-2.5">
          <HomeStatCard
            icon="💰" label="الميزانية"
            value={displayClub
              ? fmtMoney(budgetOf(props.career, displayClub), displayClub)
              : `${props.career.coins} كوين`}
            sub={displayClub ? "للصفقات والمنشآت" : "رصيدك الحالي"}
            ariaLabel={displayClub
              ? `ميزانية ${displayClub.nameAr} ${fmtMoney(budgetOf(props.career, displayClub), displayClub)}، افتح إدارة النادي`
              : "رصيد الكوين، اختر بلداً ونادياً لبدء المسيرة"}
            onClick={props.contractClub ? props.onClub : props.onCountries}
          />
          <HomeStatCard
            icon="💪" label="قوة الفريق"
            value={displayClub ? String(displayClub.tier) : "—"}
            sub={displayClub ? undefined : "اختر نادياً لعرض قوته"}
            starsTier={displayClub?.tier}
            ariaLabel={displayClub
              ? `قوة فريق ${displayClub.nameAr} ${displayClub.tier}، افتح إدارة النادي`
              : "قوة الفريق، اختر نادياً أولاً"}
            onClick={props.contractClub ? props.onClub : props.onCountries}
          />
          <HomeStatCard
            icon="🏆" label="مركز الدوري"
            value={position !== null ? `#${position}` : "—"}
            sub={season
              ? finished
                ? `مركزك النهائي · ${myRow?.points ?? 0} نقطة`
                : `الجولة ${season.currentRound} من ${season.totalRounds} · ${myRow?.points ?? 0} نقطة`
              : "ابدأ مسيرتك لعرض مركزك"}
            ariaLabel={season
              ? `مركزك في الدوري ${position}، افتح صفحة الموسم`
              : "مركز الدوري، ابدأ مسيرتك التدريبية"}
            onClick={props.onSeason}
          />
          <HomeStatCard
            icon="⚔️" label="المنافس الجاي"
            value={nextOpp ? nextOpp.nameAr : finished ? "الموسم انتهى" : "—"}
            sub={nextOpp
              ? `${derby ? `${derby} · ` : ""}${nextVenue} · الجولة ${fixture?.round}`
              : finished
                ? "ابدأ موسماً جديداً"
                : "وقع عقداً وابدأ الموسم"}
            ariaLabel={nextOpp
              ? `المنافس الجاي ${nextOpp.nameAr} ${nextVenue}، افتح صفحة الموسم`
              : "المنافس الجاي، افتح صفحة المسيرة"}
            onClick={props.onSeason}
          />
        </div>

        {/* ---- big play button ---- */}
        <button
          type="button"
          onClick={props.onSeason}
          aria-label={season && !finished
            ? `العب مباراة الجولة ${season.currentRound}`
            : props.seasonSummary
              ? "أكمل مسيرتك في الدوري"
              : "ابدأ مسيرتك التدريبية"}
          className="mt-4 w-full rounded-3xl px-5 py-4 text-[#231a02] shadow-[0_12px_32px_rgba(245,197,66,.35)]"
          style={{ background: "linear-gradient(180deg,#ffd968 0%,#f5c542 55%,#dd9f26 100%)" }}
        >
          <span className="font-display block text-2xl font-extrabold leading-tight">
            ⚽ {season && !finished
              ? `العب مباراة الجولة ${season.currentRound}`
              : finished
                ? "الموسم انتهى — ابدأ موسم جديد"
                : "ابدأ مسيرتك التدريبية"}
          </span>
          <span className="mt-0.5 block text-sm font-bold opacity-80">
            {props.seasonSummary
              ?? "وقّع عقداً مع نادٍ، حقق مهامه، طوّر منشآته ولاعبيه، ونافس على البطولات"}
          </span>
        </button>

        {props.myClub && (
          <button
            type="button"
            onClick={props.onContinue}
            className="mt-2.5 flex w-full items-center gap-3 rounded-2xl border border-white/20 bg-[#0d2145] p-3 text-right"
          >
            <Shield club={props.myClub} size={40} />
            <span className="flex-1">
              <span className="block font-bold">مباراة ودية مع {props.myClub.nameAr}</span>
              <span className="block text-sm text-[#9db4d8]">تشكيلتك وخطتك محفوظة كما تركتها</span>
            </span>
            <span className="font-display font-extrabold text-[#f5c542]">العب ←</span>
          </button>
        )}

        <button
          type="button"
          onClick={props.onTutorial}
          aria-label="شرح اللعبة للاعب الجديد: افتح دليل البداية خطوة بخطوة"
          className="mt-2.5 flex w-full items-center gap-3 rounded-2xl border border-[#f5c542]/50 bg-[#0d2145] p-3 text-right"
        >
          <span aria-hidden className="text-2xl">📖</span>
          <span className="flex-1">
            <span className="block font-bold">شرح اللعبة للاعب الجديد</span>
            <span className="block text-sm text-[#9db4d8]">
              العقد والتكتيك والتدريب والانتقالات والكوين — في دقايق
            </span>
          </span>
          <span className="font-display font-extrabold text-[#f5c542]">ابدأ ←</span>
        </button>

        {/* ---- small tiles: friendlies + history (not in the bottom nav) ---- */}
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button type="button" onClick={props.onFriendly}
            aria-label="مباريات ودية: افتح صفحة اختيار النادي اللي هتلاعبه"
            className="flex items-center gap-2.5 rounded-2xl border border-[#f5c542]/40 bg-[#0d2145] p-3 text-right">
            <span aria-hidden className="text-[22px] leading-none">🤝</span>
            <span className="min-w-0">
              <span className="block text-[15px] font-extrabold leading-tight">مباريات ودية</span>
              <span className="block text-[11px] font-semibold text-[#9db4d8]">اختر المنافس والعب للتجربة</span>
            </span>
          </button>
          <button type="button" onClick={props.onHistory}
            aria-label={`سجل المباريات${props.historyCount > 0 ? `، ${props.historyCount} مباراة` : ""}`}
            className="relative flex items-center gap-2.5 rounded-2xl border border-white/12 bg-[#0d2145] p-3 text-right">
            <span aria-hidden className="text-[22px] leading-none">📜</span>
            <span className="min-w-0">
              <span className="block text-[15px] font-extrabold leading-tight">السجل</span>
              <span className="block text-[11px] font-semibold text-[#9db4d8]">نتائج مبارياتك اللي فاتت</span>
            </span>
            {props.historyCount > 0 && (
              <span aria-hidden className="font-display absolute left-2 top-2 rounded-full bg-[#f5c542] px-1.5 py-0.5 text-[10px] font-extrabold leading-none text-black">
                {props.historyCount}
              </span>
            )}
          </button>
        </div>
      </main>
    </div>
  );
}

function HomeStatCard(props: {
  icon: string;
  label: string;
  value: string;
  sub?: string;
  starsTier?: number;
  ariaLabel: string;
  onClick: () => void;
}) {
  return (
    <button type="button" onClick={props.onClick} aria-label={props.ariaLabel}
      className="rounded-3xl border border-[#f5c542]/20 bg-[#0d2145] p-3.5 text-right shadow-[0_8px_20px_rgba(0,0,0,.35)]">
      <span className="flex items-center gap-1.5 text-[12px] font-bold text-[#9db4d8]">
        <span aria-hidden>{props.icon}</span> {props.label}
      </span>
      <span className="font-display mt-1 block truncate text-[22px] font-extrabold leading-tight text-[#ffd968]">
        {props.value}
      </span>
      {props.starsTier !== undefined && (
        <span className="block"><Stars tier={props.starsTier} /></span>
      )}
      {props.sub && (
        <span className="mt-0.5 block truncate text-[12px] font-semibold text-[#9db4d8]">
          {props.sub}
        </span>
      )}
    </button>
  );
}

function HomeNavItem(props: {
  icon: string;
  label: string;
  ariaLabel: string;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" onClick={props.onClick} aria-label={props.ariaLabel}
      aria-current={props.active ? "page" : undefined}
      className={`rounded-2xl px-1 py-1.5 text-center ${
        props.active ? "text-[#ffd968]" : "text-[#9db4d8]"
      }`}>
      <span aria-hidden className="block text-[20px] leading-none">{props.icon}</span>
      <span className={`mt-1 block text-[11px] ${props.active ? "font-extrabold" : "font-semibold"}`}>
        {props.label}
      </span>
      {props.active && (
        <span aria-hidden className="mx-auto mt-1 block h-1 w-6 rounded-full bg-[#f5c542]" />
      )}
    </button>
  );
}


/** Mute / unmute match sounds (whistle, crowd, trophy fanfare). */
function SoundToggle({ compact = false }: { compact?: boolean }) {
  const [muted, setMuted] = useState(isSoundMuted);
  useEffect(() => onSoundMutedChange(setMuted), []);
  return (
    <button
      type="button"
      onClick={() => setSoundMuted(!muted)}
      aria-label={muted ? "تشغيل صوت المباراة" : "كتم صوت المباراة"}
      aria-pressed={muted}
      className={compact
        ? "rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-3 font-bold"
        : "flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/25 bg-white/10 text-xl backdrop-blur"}
    >
      <span aria-hidden>{muted ? "🔇" : "🔊"}</span>
    </button>
  );
}

/** Fixed bottom navigation shown on every screen (except a live match),
 *  so the manager can always move between the main sections. */
function BottomNav(props: {
  screen: Screen;
  onHome: () => void;
  onSeason: () => void;
  onTactics: () => void;
  onClub: () => void;
  onCountries: () => void;
  onProfile: () => void;
}) {
  const active =
    props.screen === "home" ? "home"
    : props.screen === "season" ? "season"
    : props.screen === "tactics" || props.screen === "setup" ? "tactics"
    : props.screen === "club" ? "club"
    : props.screen === "countries" || props.screen === "contract" ? "countries"
    : props.screen === "profile" ? "profile"
    : null;
  return (
    <nav aria-label="التنقل الرئيسي"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-[#f5c542]/25 bg-[#071631]/95 backdrop-blur">
      <div className="pb-safe mx-auto grid max-w-3xl grid-cols-6 px-1 pt-1.5">
        <HomeNavItem icon="🏠" label="الرئيسية" active={active === "home"}
          ariaLabel="الصفحة الرئيسية" onClick={props.onHome} />
        <HomeNavItem icon="🏆" label="الموسم" active={active === "season"}
          ariaLabel="مسيرتك وبطولة الدوري" onClick={props.onSeason} />
        <HomeNavItem icon="🎯" label="التكتيك" active={active === "tactics"}
          ariaLabel="التكتيك: التشكيلة وخطة وأسلوب اللعب" onClick={props.onTactics} />
        <HomeNavItem icon="🏟️" label="النادي" active={active === "club"}
          ariaLabel="إدارة النادي" onClick={props.onClub} />
        <HomeNavItem icon="🌍" label="البلاد" active={active === "countries"}
          ariaLabel="البلاد والبطولات" onClick={props.onCountries} />
        <HomeNavItem icon="🧑‍🏫" label="المدرب" active={active === "profile"}
          ariaLabel="ملف المدرب" onClick={props.onProfile} />
      </div>
    </nav>
  );
}

/** Friendly matches page: pick your club and the opponent you will play,
 *  away from the home screen. */
/**
 * League picker grouped by continent: Africa's top 12, Asia's top 5 plus
 * Saudi, Europe's top 12, and the Americas — exactly how the leagues are
 * organised in the game now.
 */
function ContinentLeaguePicker(props: {
  leagueId: string;
  onPick: (leagueId: string) => void;
  label: string;
  /**
   * Season-table mode: only the manager's league is shown at first;
   * the other leagues appear only after pressing a continent.
   */
  collapsedByDefault?: boolean;
  managerLeagueId?: string;
}) {
  const [continent, setContinent] = useState<string | null>(
    props.collapsedByDefault
      ? null
      : countryOf(props.leagueId)?.confederation ?? "africa",
  );
  const countries = continent
    ? COUNTRIES.filter((c) => c.confederation === continent)
    : [];
  const activeContinent = CONTINENTS.find((c) => c.id === continent);
  const shownLeague = LEAGUES.find((l) => l.id === props.leagueId);
  const shownCountry = countryOf(props.leagueId);
  return (
    <div>
      {props.collapsedByDefault && (
        <div className="mb-2 flex items-center gap-2">
          <span className="rounded-xl bg-[var(--accent)] px-3 py-2 text-sm font-extrabold text-[var(--on-accent)]">
            {shownCountry?.flag} {shownLeague?.nameAr}
            {props.managerLeagueId === props.leagueId ? " · دوريك" : ""}
          </span>
          {props.managerLeagueId && props.managerLeagueId !== props.leagueId && (
            <button type="button"
              onClick={() => { props.onPick(props.managerLeagueId as string); setContinent(null); }}
              className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold">
              ارجع لدوريك
            </button>
          )}
          <span className="text-xs text-[var(--dim)]">
            دوس على قارة عشان تشوف دورياتها
          </span>
        </div>
      )}
      <div className="grid grid-cols-4 gap-1.5" role="tablist" aria-label="اختيار القارة">
        {CONTINENTS.map((c) => (
          <button key={c.id} type="button" role="tab"
            aria-selected={continent === c.id}
            aria-expanded={props.collapsedByDefault ? continent === c.id : undefined}
            aria-label={props.collapsedByDefault
              ? `${continent === c.id ? "إخفاء" : "عرض"} دوريات ${c.nameAr}`
              : c.nameAr}
            onClick={() => setContinent(
              props.collapsedByDefault && continent === c.id ? null : c.id,
            )}
            className={`rounded-xl px-1 py-2.5 text-sm font-extrabold ${
              continent === c.id
                ? "bg-[var(--accent)] text-[var(--on-accent)]"
                : "border border-[var(--border)] bg-[var(--surface)]"
            }`}>
            {c.icon} {c.nameAr}
          </button>
        ))}
      </div>
      {continent && activeContinent && (
        <p className="mt-1.5 text-xs text-[var(--dim)]">{activeContinent.desc}</p>
      )}
      {continent && (
        <div className="mt-2 grid grid-cols-3 gap-2" role="tablist" aria-label={props.label}>
          {countries.map((c) => {
            const league = LEAGUES.find((l) => l.id === c.leagueId);
            return (
              <button key={c.leagueId} type="button" role="tab"
                aria-selected={props.leagueId === c.leagueId}
                onClick={() => {
                  props.onPick(c.leagueId);
                  if (props.collapsedByDefault) setContinent(null);
                }}
                className={`rounded-xl px-2 py-2 text-[13px] font-bold ${
                  props.leagueId === c.leagueId
                    ? "bg-[var(--accent)] text-[var(--on-accent)]"
                    : "border border-[var(--border)] bg-[var(--surface)] text-[#c9d8f2]"
                }`}>
                {c.flag} {league?.nameAr ?? c.nameAr}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function FriendlyScreen(props: {
  leagueTab: string;
  setLeagueTab: (id: string) => void;
  myClub: Club | null;
  opponentId: string | null;
  career: CareerState;
  onBack: () => void;
  onChooseMine: (club: Club) => void;
  onChooseOpponent: (club: Club) => void;
}) {
  const [mode, setMode] = useState<"mine" | "opp">(props.myClub ? "opp" : "mine");
  const league = LEAGUES.find((l) => l.id === props.leagueTab) ?? LEAGUES[0]!;
  return (
    <main className="mx-auto max-w-3xl px-4 pb-28">
      <header className="flex items-center gap-3 pt-6">
        <button type="button" onClick={props.onBack} aria-label="رجوع للرئيسية"
          className="shrink-0 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1">
          → رجوع
        </button>
        <div>
          <h2 className="font-display text-2xl font-bold leading-tight">🤝 مباريات ودية</h2>
          <p className="text-sm text-[var(--dim)]">
            {mode === "opp" && props.myClub
              ? `ناديك ${props.myClub.nameAr} · اختر النادي اللي هتلاعبه`
              : "اختر النادي اللي هتدربه في الودية"}
          </p>
        </div>
      </header>

      {props.myClub && (
        <div className="mt-4 grid grid-cols-2 gap-2" role="tablist" aria-label="اختيار ناديك أو المنافس">
          <button type="button" role="tab" aria-selected={mode === "opp"}
            onClick={() => setMode("opp")}
            className={`rounded-xl py-2.5 font-bold ${mode === "opp"
              ? "bg-[var(--accent)] text-[var(--on-accent)]"
              : "border border-[var(--border)] bg-[var(--surface)]"}`}>
            ⚔️ اختر المنافس
          </button>
          <button type="button" role="tab" aria-selected={mode === "mine"}
            onClick={() => setMode("mine")}
            className={`rounded-xl py-2.5 font-bold ${mode === "mine"
              ? "bg-[var(--accent)] text-[var(--on-accent)]"
              : "border border-[var(--border)] bg-[var(--surface)]"}`}>
            🏟️ غيّر ناديك
          </button>
        </div>
      )}

      <div className="mt-4">
        <ContinentLeaguePicker
          leagueId={props.leagueTab}
          onPick={props.setLeagueTab}
          label="اختيار الدوري"
        />
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {league.clubs.map((club) => {
          const isMine = props.myClub?.id === club.id;
          const selected = mode === "mine" ? isMine : props.opponentId === club.id;
          const disabled = mode === "opp" && isMine;
          return (
            <button
              key={club.id}
              type="button"
              disabled={disabled}
              onClick={() => (mode === "mine" ? props.onChooseMine(club) : props.onChooseOpponent(club))}
              aria-label={disabled
                ? `${club.nameAr} هو ناديك`
                : mode === "mine"
                  ? `تدريب ${club.nameAr} في مباراة ودية`
                  : `اللعب ضد ${club.nameAr} في مباراة ودية`}
              className={`flex items-center gap-2 rounded-2xl border p-3 text-right transition-colors disabled:opacity-50 ${
                selected
                  ? "border-[var(--accent)] bg-[var(--surface2)]"
                  : "border-[var(--border)] bg-[var(--surface)]"
              }`}
            >
              <Shield club={club} size={38} />
              <span className="min-w-0">
                <span className="block text-[15px] font-bold leading-tight">{club.nameAr}</span>
                <Stars tier={club.tier} />
                <span className="block text-[11px] text-[var(--dim)]">
                  {isMine
                    ? "ناديك الحالي"
                    : props.career.license >= requiredLicense(club)
                      ? `رخصة ${licenseByLevel(requiredLicense(club)).name.replace("رخصة ", "")} ✓`
                      : `محتاج ${licenseByLevel(requiredLicense(club)).name} 🔒`}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      <p className="mt-6 text-center text-xs text-[var(--dim)]">
        الوديات للتجربة بدون عقد. المسيرة الرسمية من خانة البلاد والبطولات،
        وكل نادٍ له رخصة تدريب مطلوبة حسب قوته.
      </p>
    </main>
  );
}

/** Physical condition badge: 100% fresh, dropping with minutes played
 *  and recovering with rest. Below ~80% performance and injury risk
 *  both suffer, so it is shown wherever the manager picks players. */
function FitnessBadge({ player, compact = false }: { player: Player; compact?: boolean }) {
  const fit = Math.round(player.fitness ?? 100);
  const cls = fit >= 90 ? "text-emerald-300"
    : fit >= 78 ? "text-[var(--gold)]" : "text-[var(--danger)]";
  return (
    <span className={`font-bold ${cls}`}
      aria-label={`اللياقة البدنية ${fit}%`}>
      🔋{fit}%{compact ? "" : fit < 78 ? " مجهد" : fit < 90 ? " تعبان شوية" : ""}
    </span>
  );
}

function PlayerCard({ player, club, coins, onUpgrade }: {
  player: Player;
  club?: Club;
  coins?: number;
  onUpgrade?: (player: Player) => void;
}) {
  const attrs = ATTR_AR.filter((a) =>
    player.pos === "GK"
      ? ["diving", "reflexes", "positioning", "physical", "passing", "pace"].includes(a.key)
      : a.key !== "diving" && a.key !== "reflexes",
  );
  return (
    <div className="rounded-b-2xl border border-t-0 border-[var(--border)] bg-[var(--bg)] px-3 py-3">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-[var(--dim)]">
        <span>المركز الأساسي: <b className="text-[var(--gold)]">{positionLabel(player)}</b></span>
        {altPositions(player).length > 0 && (
          <span>يقدر يلعب كمان: <b className="text-[var(--text)]">
            {altPositions(player).map((code) => `${code} ${EXACT_POS_AR[code]}`).join(" · ")}
          </b></span>
        )}
        <span>العمر: <b className="text-[var(--text)]">{player.age ? `${player.ageEstimated ? "≈" : ""}${player.age}` : "—"}</b></span>
        <span>الطول: <b className="text-[var(--text)]">{player.heightEstimated ? "≈" : ""}{player.heightCm} سم</b></span>
        <span>الوزن: <b className="text-[var(--text)]">{player.weightEstimated ? "≈" : ""}{player.weightKg} كجم</b></span>
        <span>السرعة القصوى: <b className="text-[var(--text)]">≈{player.speedKmh} كم/س</b> (تقديرية)</span>
        {club && (
          <span>القيمة السوقية: <b className="text-[var(--gold)]">{fmtMoney(marketValue(player, club), club)}</b></span>
        )}
        {player.contractExpiresYear !== undefined && (
          <span>العقد: <b className="text-[var(--text)]">
            حتى نهاية موسم {seasonLabel(player.contractExpiresYear)}
            {player.squadRole ? ` · ${ROLE_AR[player.squadRole]}` : ""}
          </b></span>
        )}
        {club && player.wageM !== undefined && (
          <span>الراتب: <b className="text-[var(--text)]">{fmtMoney(player.wageM, club)} / موسم</b></span>
        )}
        {(player.formDip ?? 0) > 0 && (
          <span className="font-bold text-[var(--danger)]">
            🚑 عائد من إصابة: مستواه أقل {player.formDip} ريت لحد ما يستعيد لياقته
          </span>
        )}
        <span>
          اللياقة البدنية: <FitnessBadge player={player} />
          <span className="text-[var(--dim)]">
            {" "}(بتقل مع دقائق اللعب وبتزيد مع الراحة، وكل ما قلت أداؤه
            بيقل عن 100% واحتمال إصابته بيزيد)
          </span>
        </span>
      </div>
      <div className="mt-3 grid grid-cols-1 gap-x-5 gap-y-1.5 sm:grid-cols-2">
        {attrs.map((a) => {
          const v = player.attrs[a.key];
          return (
            <div key={a.key} className="flex items-center gap-2 text-sm">
              <span className="w-24 shrink-0 text-[var(--dim)]">{a.label}</span>
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--surface2)]" aria-hidden>
                <div
                  className={`h-full rounded-full ${v >= 80 ? "bg-[var(--accent)]" : v >= 70 ? "bg-[#7dd3fc]" : "bg-[var(--dim)]"}`}
                  style={{ width: `${v}%` }}
                />
              </div>
              <span className="font-display w-7 text-left font-extrabold">{v}</span>
            </div>
          );
        })}
      </div>
      {onUpgrade && club && (() => {
        const cap = player.upgradeCap ?? PLAYER_MAX_RATING;
        const count = player.upgrades ?? 0;
        const cost = playerUpgradeCost(count);
        const atCap = player.rating >= cap;
        return (
          <div className="mt-3 rounded-2xl border border-[var(--gold)]/50 bg-[var(--surface)] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-display font-extrabold text-[var(--gold)]">⬆️ ترقية اللاعب</span>
              <span className="text-sm font-bold">
                القوة {player.rating} <span className="text-[var(--dim)]">/ الحد الأقصى {cap}</span>
              </span>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--surface2)]" aria-hidden>
              <div className="h-full rounded-full bg-[var(--gold)]"
                style={{ width: `${Math.min(100, (player.rating / cap) * 100)}%` }} />
            </div>
            <p className="mt-2 text-xs text-[var(--dim)]">
              كل ترقية بتزود قوته +1 وصفاته معاها. أول ترقية بـ5 كوين
              وبتتضاعف مع كل مرة لنفس اللاعب (5 ← 10 ← 20...). الحد
              الأقصى حسب قوته الأصلية، فمش كل الفريق هيوصل 99.
              {count > 0 ? ` رقّيته ${count} ${count === 1 ? "مرة" : "مرات"} لحد دلوقتي.` : ""}
              {coins !== undefined ? ` معاك ${coins} كوين.` : ""}
            </p>
            <button
              type="button"
              disabled={atCap}
              onClick={() => onUpgrade(player)}
              aria-label={atCap
                ? `${player.name} وصل للحد الأقصى لقوته ${cap}`
                : `ترقية ${player.name}: قوته من ${player.rating} لـ${player.rating + 1} مقابل ${cost} كوين، والحد الأقصى ${cap}`}
              className="font-display mt-2.5 w-full rounded-xl bg-[var(--accent)] py-2.5 font-extrabold text-[var(--on-accent)] disabled:opacity-50"
            >
              {atCap
                ? `🏆 وصل للحد الأقصى (${cap})`
                : `⬆️ رقّي قوته لـ${player.rating + 1} بـ${cost} كوين`}
            </button>
          </div>
        );
      })()}
      <p className="mt-2 text-[11px] text-[var(--dim)]">
        العمر والطول والوزن من ويكي بيانات حيثما توفرت، وعلامة ≈ تعني قيمة تقديرية. الريت العام محسوب من الصفات بوزن يختلف حسب المركز.
      </p>
    </div>
  );
}

function SquadList({ club, lineup, coins, onUpgradePlayer }: {
  club: Club;
  lineup: Record<string, string>;
  coins?: number;
  onUpgradePlayer?: (player: Player) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const inXi = new Set(Object.values(lineup));
  return (
    <div>
      {EXACT_POS_ORDER.map((code) => {
        const members = club.players
          .filter((p) => playerExactPos(p) === code)
          .sort((a, b) => b.rating - a.rating);
        if (members.length === 0) return null;
        return (
          <div key={code} className="mb-2">
            <div className="mb-1 text-sm font-bold text-[var(--dim)]">
              <span className="font-display text-[var(--gold)]" dir="ltr">{code}</span>
              {" · "}{EXACT_POS_AR[code]} ({members.length})
            </div>
            <div className="space-y-1">
              {members.map((p) => (
                <div key={p.name}>
                  <button
                    type="button"
                    onClick={() => setOpen(open === p.name ? null : p.name)}
                    aria-expanded={open === p.name}
                    aria-label={`بطاقة ${p.name}، ${positionLabel(p)}`}
                    className={`flex w-full items-center gap-2 border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-right ${
                      open === p.name ? "rounded-t-2xl" : "rounded-2xl"
                    }`}
                  >
                    <span className="font-display w-8 text-center font-extrabold text-[var(--gold)]">{p.num ?? "–"}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-bold">
                        <span className="font-display text-[var(--gold)]" dir="ltr">{code}</span>
                        {" "}<bdi dir="ltr">{p.name}</bdi>
                      </span>
                      <span className="block text-xs text-[var(--dim)]">
                        {EXACT_POS_AR[code]}{p.age ? ` · ${p.age} سنة` : ""} · ≈{p.speedKmh} كم/س{inXi.has(p.name) ? " · أساسي" : ""}
                        {p.contractExpiresYear !== undefined
                          ? ` · عقد حتى ${seasonLabel(p.contractExpiresYear)}` : ""}
                        {(p.formDip ?? 0) > 0 ? " · 🚑 عائد من إصابة" : ""}
                        {" · "}<FitnessBadge player={p} compact />
                      </span>
                    </span>
                    {(p.upgrades ?? 0) > 0 && (
                      <span className="shrink-0 rounded-full bg-[var(--gold)]/20 px-1.5 py-0.5 text-[11px] font-extrabold text-[var(--gold)]"
                        aria-label={`اترقى ${p.upgrades} مرات`}>
                        ⬆️×{p.upgrades}
                      </span>
                    )}
                    <span className="font-display text-lg font-extrabold">{p.rating}</span>
                    <span aria-hidden className="text-[var(--dim)]">{open === p.name ? "▴" : "▾"}</span>
                  </button>
                  {open === p.name && <PlayerCard player={p} club={club} coins={coins} onUpgrade={onUpgradePlayer} />}
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Captain + fixed set-piece takers picker, shared by the tactics screen,
 * the season team prep and the in-match tactics panel. Options are the
 * squad sorted by how good each man is at that job, XI first.
 */
function SetPieceRolesPanel(props: {
  club: Club;
  lineup: Record<string, string>;
  roles: SetPieceRoles;
  onChange: (roles: SetPieceRoles) => void;
  bare?: boolean;
}) {
  const resolved = resolveSetPieceRoles(props.club, props.lineup, props.roles);
  const inXi = new Set(Object.values(props.lineup));
  const optionsFor = (kind: SetPieceKind) => {
    const pool = kind === "captain"
      ? props.club.players
      : props.club.players.filter((p) => p.pos !== "GK");
    const byScore = (a: Player, b: Player) =>
      setPieceScore(b, kind) - setPieceScore(a, kind) || b.rating - a.rating;
    return {
      xi: pool.filter((p) => inXi.has(p.name)).sort(byScore),
      bench: pool.filter((p) => !inXi.has(p.name)).sort(byScore),
    };
  };
  return (
    <div className={props.bare
      ? "space-y-3"
      : "mt-4 space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"}>
      <div>
        <h4 className="font-display text-base font-extrabold text-[var(--gold)]">
          الكابتن والكرات الثابتة
        </h4>
        <p className="mt-0.5 text-xs text-[var(--dim)]">
          اختر المنفذ الثابت لكل كرة. لو خرج من الملعب أو اتصاب، أفضل لاعب
          موجود بينفذ مكانه لحد ما يرجع أو ينزل بديلاً.
        </p>
      </div>
      {SET_PIECE_INFO.map((info) => {
        const { xi, bench } = optionsFor(info.kind);
        const chosen = props.club.players.find((p) => p.name === resolved[info.kind]);
        return (
          <div key={info.kind}>
            <label
              htmlFor={`setpiece-${info.kind}`}
              className="mb-1 flex items-center justify-between gap-2 text-sm font-bold"
            >
              <span>{info.icon} {info.label}</span>
              {chosen && (
                <span className="text-xs font-normal text-[var(--dim)]">
                  {positionLabel(chosen)} · جودة التنفيذ {setPieceScore(chosen, info.kind)}
                  {inXi.has(chosen.name) ? "" : " · على الدكة"}
                </span>
              )}
            </label>
            <select
              id={`setpiece-${info.kind}`}
              aria-label={info.label}
              value={resolved[info.kind]}
              onChange={(e) => props.onChange({ ...resolved, [info.kind]: e.target.value })}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 font-bold text-[var(--text)]"
            >
              <optgroup label="الأساسيون">
                {xi.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name} · {playerExactPos(p)} · تنفيذ {setPieceScore(p, info.kind)}
                  </option>
                ))}
              </optgroup>
              {bench.length > 0 && (
                <optgroup label="البدلاء وباقي القائمة">
                  {bench.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.name} · {playerExactPos(p)} · تنفيذ {setPieceScore(p, info.kind)}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            <p className="mt-0.5 text-[11px] text-[var(--dim)]">{info.hint}</p>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Lineup + tactics controls: formation, pitch, bench, squad list,
 * playing style presets and sliders, captain & set-piece takers.
 * Shared by the friendly setup screen and the tactics tab.
 */
function TacticsPanel(props: {
  myClub: Club;
  formation: Formation;
  lineup: Record<string, string>;
  tactics: Tactics;
  setPieceRoles: SetPieceRoles;
  onSetPieceRoles: (roles: SetPieceRoles) => void;
  presetId: string;
  onFormation: (id: string) => void;
  onPreset: (id: string) => void;
  onTactics: (t: Tactics) => void;
  onSlotTap: (slotKey: string) => void;
  onAutoXi: () => void;
  career: CareerState;
  onUpgradePlayer?: (player: Player) => void;
}) {
  const { myClub, formation, lineup } = props;
  const bench = benchPlayers(myClub, lineup);
  return (
    <>
      <SectionTitle>الخطة</SectionTitle>
      <div className="flex flex-wrap gap-2">
        {FORMATIONS.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => props.onFormation(f.id)}
            aria-pressed={formation.id === f.id}
            className={`rounded-full px-3 py-1.5 font-bold ${
              formation.id === f.id
                ? "bg-[var(--accent)] text-[var(--on-accent)]"
                : "border border-[var(--border)] bg-[var(--surface)]"
            }`}
          >
            {f.name}
            {f.cost && !props.career.ownedFormations.includes(f.id) ? ` 🔒 ${f.cost}🪙` : ""}
          </button>
        ))}
      </div>
      <p className="mt-2 text-sm text-[var(--dim)]">{formation.desc} · دوس على أي لاعب في الملعب لتغييره · معاك {props.career.coins} كوين</p>

      <Pitch club={myClub} formation={formation} lineup={lineup} onSlotTap={props.onSlotTap}
        captainName={resolveSetPieceRoles(myClub, lineup, props.setPieceRoles).captain} />

      <div className="mt-3 flex gap-2">
        <button type="button" onClick={props.onAutoXi}
          className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] py-2 font-bold">
          أفضل تشكيلة تلقائياً
        </button>
      </div>

      <SectionTitle>قائمة البدلاء</SectionTitle>
      <div className="flex flex-wrap gap-1.5">
        {bench.map((p) => (
          <span key={p.name} className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-sm">
            <span className="font-display font-extrabold text-[var(--gold)]" dir="ltr">{playerExactPos(p)}</span>
            {" "}<bdi dir="ltr">{p.name}</bdi> · {p.rating}
          </span>
        ))}
      </div>

      <SectionTitle>قائمة الفريق وصفات اللاعبين</SectionTitle>
      <p className="mb-2 text-sm text-[var(--dim)]">دوس على أي لاعب لعرض عمره ووزنه وسرعته وصفاته، وترقيته بالكوين (+1 قوة، أول مرة بـ5 وبتتضاعف).</p>
      <SquadList club={myClub} lineup={lineup} coins={props.career.coins}
        onUpgradePlayer={props.onUpgradePlayer} />

      <SectionTitle>أسلوب اللعب</SectionTitle>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {TACTIC_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => props.onPreset(preset.id)}
            aria-pressed={props.presetId === preset.id}
            className={`rounded-2xl border p-3 text-right ${
              props.presetId === preset.id
                ? "border-[var(--accent)] bg-[var(--surface2)]"
                : "border-[var(--border)] bg-[var(--surface)]"
            }`}
          >
            <span className="block font-bold">
              {preset.name}
              {preset.cost && !props.career.ownedPresets.includes(preset.id)
                ? ` 🔒 ${preset.cost}🪙` : ""}
            </span>
            <span className="mt-0.5 block text-xs text-[var(--dim)]">{preset.desc}</span>
          </button>
        ))}
      </div>

      <div className="mt-4 space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <Segmented label="العقلية" options={MENTALITY_AR} value={props.tactics.mentality + 2}
          onChange={(i) => props.onTactics({ ...props.tactics, mentality: i - 2 })} />
        <Segmented label="الضغط" options={LEVEL_AR} value={props.tactics.pressing}
          onChange={(i) => props.onTactics({ ...props.tactics, pressing: i })} />
        <Segmented label="إيقاع اللعب" options={LEVEL_AR} value={props.tactics.tempo}
          onChange={(i) => props.onTactics({ ...props.tactics, tempo: i })} />
        <Segmented label="أسلوب التمرير" options={PASSING_AR} value={props.tactics.passing}
          onChange={(i) => props.onTactics({ ...props.tactics, passing: i })} />
        <Segmented label="خط الدفاع" options={LINE_AR} value={props.tactics.line}
          onChange={(i) => props.onTactics({ ...props.tactics, line: i })} />
        <Segmented label="عرض الملعب" options={WIDTH_AR} value={props.tactics.width}
          onChange={(i) => props.onTactics({ ...props.tactics, width: i })} />
      </div>

      <SetPieceRolesPanel
        club={myClub}
        lineup={lineup}
        roles={props.setPieceRoles}
        onChange={props.onSetPieceRoles}
      />

    </>
  );
}

// ------------------------------------------------------------------- setup
function SetupScreen(props: {
  myClub: Club;
  formation: Formation;
  lineup: Record<string, string>;
  tactics: Tactics;
  setPieceRoles: SetPieceRoles;
  onSetPieceRoles: (roles: SetPieceRoles) => void;
  presetId: string;
  opponent: Club | null;
  competitionId: string;
  venue: "home" | "away";
  onBack: () => void;
  onFormation: (id: string) => void;
  onPreset: (id: string) => void;
  onTactics: (t: Tactics) => void;
  onSlotTap: (slotKey: string) => void;
  onAutoXi: () => void;
  onOpponent: (club: Club) => void;
  onCompetition: (id: string) => void;
  onVenue: (v: "home" | "away") => void;
  onStart: () => void;
  career: CareerState;
  onUpgradePlayer?: (player: Player) => void;
}) {
  const { myClub, formation, lineup } = props;
  const [oppLeague, setOppLeague] = useState(myClub.leagueId);
  const xiPlayers = formation.slots
    .map((s) => playerByName(myClub, lineup[s.key]))
    .filter((p): p is Player => p !== null);
  const xiOverall = xiPlayers.length
    ? Math.round(xiPlayers.reduce((a, p) => a + p.rating, 0) / xiPlayers.length)
    : 0;
  const xiFitness = xiPlayers.length
    ? Math.round(xiPlayers.reduce((a, pl) => a + (pl.fitness ?? 100), 0) / xiPlayers.length)
    : 100;
  const tiredStarters = xiPlayers.filter((pl) => (pl.fitness ?? 100) < 75);
  const familiarityStreak = props.career.tacticalFamiliarity?.streak ?? 0;
  const oppLeagueData = LEAGUES.find((l) => l.id === oppLeague) ?? LEAGUES[0]!;

  return (
    <main className="mx-auto max-w-3xl px-4 pb-48">
      <header className="flex items-center gap-3 pt-6">
        <button type="button" onClick={props.onBack} aria-label="رجوع لاختيار النادي"
          className="shrink-0 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1">
          → رجوع
        </button>
        <Shield club={myClub} size={42} />
        <div>
          <h2 className="font-display text-2xl font-bold leading-tight">{myClub.nameAr}</h2>
          <p className="text-sm text-[var(--dim)]">
            {leagueOf(myClub)?.nameAr} · قوة التشكيلة {xiOverall}
          </p>
        </div>
      </header>

      {(xiFitness < 84 || tiredStarters.length > 0) && (
        <p className="mt-3 rounded-2xl border border-[var(--danger)] bg-[var(--surface)] p-3 text-sm font-bold"
          role="alert">
          🔋 تشكيلتك مجهدة بدنياً (متوسط اللياقة {xiFitness}%
          {tiredStarters.length > 0
            ? `، و${tiredStarters.map((pl) => pl.name).join("، ")} تحت 75%`
            : ""}).
          اللاعب التعبان أداؤه بيقل عن 100% واحتمال إصابته بيزيد — دوّر
          التشكيلة وريّحهم ماتش.
        </p>
      )}
      {familiarityStreak >= 3 && (
        <p className="mt-3 rounded-2xl border border-[var(--gold)] bg-[var(--surface)] p-3 text-sm font-bold"
          role="alert">
          ⚠️ الخصوم حفظت تشكيلتك وأسلوبك من كتر الثبات عليهم وبقوا
          يلعبوا ضدك أصعب. غيّر الخطة أو التكتيك أو دوّر كذا لاعب عشان
          ترجع تفاجئهم.
        </p>
      )}
      <TacticsPanel
        myClub={myClub}
        formation={formation}
        lineup={lineup}
        tactics={props.tactics}
        setPieceRoles={props.setPieceRoles}
        onSetPieceRoles={props.onSetPieceRoles}
        presetId={props.presetId}
        onFormation={props.onFormation}
        onPreset={props.onPreset}
        onTactics={props.onTactics}
        onSlotTap={props.onSlotTap}
        onAutoXi={props.onAutoXi}
        career={props.career}
        onUpgradePlayer={props.onUpgradePlayer}
      />

      <SectionTitle>الخصم والبطولة</SectionTitle>
      <div className="flex flex-wrap gap-2">
        {COMPETITIONS.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => props.onCompetition(c.id)}
            aria-pressed={props.competitionId === c.id}
            className={`rounded-full px-3 py-1.5 font-bold ${
              props.competitionId === c.id
                ? "bg-[var(--gold)] text-black"
                : "border border-[var(--border)] bg-[var(--surface)]"
            }`}
          >
            {c.nameAr}
          </button>
        ))}
      </div>
      <p className="mt-1.5 text-sm text-[var(--dim)]">
        {COMPETITIONS.find((c) => c.id === props.competitionId)?.desc}
        {(props.competitionId === "cup" || props.competitionId === "continental")
          ? " · التعادل يُحسم بركلات الترجيح" : ""}
      </p>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" onClick={() => props.onVenue("home")} aria-pressed={props.venue === "home"}
          className={`rounded-xl py-2 font-bold ${props.venue === "home" ? "bg-[var(--accent)] text-[var(--on-accent)]" : "border border-[var(--border)] bg-[var(--surface)]"}`}>
          على ملعبنا
        </button>
        <button type="button" onClick={() => props.onVenue("away")} aria-pressed={props.venue === "away"}
          className={`rounded-xl py-2 font-bold ${props.venue === "away" ? "bg-[var(--accent)] text-[var(--on-accent)]" : "border border-[var(--border)] bg-[var(--surface)]"}`}>
          خارج ملعبنا
        </button>
      </div>

      <div className="mt-4">
        <ContinentLeaguePicker
          leagueId={oppLeague}
          onPick={setOppLeague}
          label="دوري الخصم"
        />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {oppLeagueData.clubs
          .filter((c) => c.id !== myClub.id)
          .map((club) => (
            <button
              key={club.id}
              type="button"
              onClick={() => props.onOpponent(club)}
              aria-label={`اختيار ${club.nameAr} خصماً`}
              aria-pressed={props.opponent?.id === club.id}
              className={`flex items-center gap-2 rounded-2xl border p-2.5 text-right ${
                props.opponent?.id === club.id
                  ? "border-[var(--gold)] bg-[var(--surface2)]"
                  : "border-[var(--border)] bg-[var(--surface)]"
              }`}
            >
              <Shield club={club} size={32} />
              <span className="min-w-0">
                <span className="block text-sm font-bold leading-tight">{club.nameAr}</span>
                <Stars tier={club.tier} />
              </span>
            </button>
          ))}
      </div>
      <button
        type="button"
        className="mt-3 w-full rounded-xl border border-dashed border-[var(--border)] py-2 font-bold text-[var(--dim)]"
        onClick={() => {
          const pool = ALL_CLUBS.filter((c) => c.id !== myClub.id);
          const random = pool[Math.floor(Math.random() * pool.length)] as Club;
          setOppLeague(random.leagueId);
          props.onOpponent(random);
        }}
      >
        خصم عشوائي
      </button>

      {props.opponent && derbyOf(myClub.id, props.opponent.id) && (
        <p className="mt-4 rounded-2xl border border-[var(--danger)] bg-[var(--surface)] p-3 text-center font-bold">
          🔥 دي مباراة {derbyOf(myClub.id, props.opponent.id)}!
          ضغط جمهور وصحافة، فرص وبطاقات أكثر، والفوز بيرفع شعبيتك وروح فريقك جامد،
          والخسارة بتوجع أكثر من أي ماتش.
        </p>
      )}
      <div className="fixed inset-x-0 bottom-safe-offset-20 z-20 bg-gradient-to-t from-[var(--bg)] via-[var(--bg)] to-transparent px-4 pt-6">
        <div className="mx-auto max-w-3xl pb-3">
          <button
            type="button"
            disabled={!props.opponent}
            onClick={props.onStart}
            className="font-display w-full rounded-2xl bg-[var(--accent)] py-3.5 text-xl font-extrabold text-[var(--on-accent)] disabled:opacity-40"
          >
            {props.opponent
              ? `ابدأ المباراة ضد ${props.opponent.nameAr}`
              : "اختر الخصم أولاً"}
          </button>
        </div>
      </div>
    </main>
  );
}


/** Tactics tab: full control of the lineup and playing style for the
 *  next match, away from the season screen. Changes save automatically. */
function TacticsScreen(props: {
  myClub: Club | null;
  formation: Formation;
  lineup: Record<string, string>;
  tactics: Tactics;
  setPieceRoles: SetPieceRoles;
  onSetPieceRoles: (roles: SetPieceRoles) => void;
  presetId: string;
  career: CareerState;
  nextMatchLabel: string | null;
  onFormation: (id: string) => void;
  onPreset: (id: string) => void;
  onTactics: (t: Tactics) => void;
  onSlotTap: (slotKey: string) => void;
  onAutoXi: () => void;
  onFriendly: () => void;
  onCountries: () => void;
  onSeason: () => void;
  onUpgradePlayer?: (player: Player) => void;
}) {
  if (!props.myClub) {
    return (
      <main className="mx-auto max-w-3xl px-4 pb-28">
        <header className="pt-6">
          <h2 className="font-display text-2xl font-bold">🎯 التكتيك</h2>
          <p className="mt-1 text-sm text-[var(--dim)]">
            هنا تتحكم في التشكيلة وخطة اللعب وأسلوبه والكابتن ومنفذي
            الكرات الثابتة. اختر نادياً أولاً عشان تجهز تكتيكه.
          </p>
        </header>
        <button type="button" onClick={props.onCountries}
          className="font-display mt-4 w-full rounded-2xl bg-[var(--accent)] py-3.5 text-lg font-extrabold text-[var(--on-accent)]">
          🌍 اختر البلد والنادي ووقع العقد
        </button>
        <button type="button" onClick={props.onFriendly}
          className="mt-2 w-full rounded-2xl border border-[var(--border)] bg-[var(--surface)] py-3 font-bold">
          🤝 أو اختر نادياً لمباراة ودية
        </button>
      </main>
    );
  }
  const myClub = props.myClub;
  const xiPlayers = props.formation.slots
    .map((slot) => playerByName(myClub, props.lineup[slot.key]))
    .filter((pl): pl is Player => pl !== null);
  const xiOverall = xiPlayers.length
    ? Math.round(xiPlayers.reduce((a, pl) => a + pl.rating, 0) / xiPlayers.length)
    : 0;
  const xiFitness = xiPlayers.length
    ? Math.round(xiPlayers.reduce((a, pl) => a + (pl.fitness ?? 100), 0) / xiPlayers.length)
    : 100;
  const tiredStarters = xiPlayers.filter((pl) => (pl.fitness ?? 100) < 75);
  const familiarityStreak = props.career.tacticalFamiliarity?.streak ?? 0;
  return (
    <main className="mx-auto max-w-3xl px-4 pb-28">
      <header className="flex items-center gap-3 pt-6">
        <Shield club={myClub} size={42} />
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-2xl font-bold leading-tight">🎯 تكتيك {myClub.nameAr}</h2>
          <p className="text-sm text-[var(--dim)]">
            {leagueOf(myClub)?.nameAr} · قوة التشكيلة {xiOverall} · متوسط
            اللياقة البدنية {xiFitness}% · أي تغيير بيتحفظ تلقائياً
          </p>
        </div>
        <SoundToggle />
      </header>
      {props.nextMatchLabel && (
        <button type="button" onClick={props.onSeason}
          aria-label={`${props.nextMatchLabel}، افتح صفحة الموسم`}
          className="mt-3 flex w-full items-center gap-2 rounded-2xl border border-[var(--gold)]/60 bg-[var(--surface)] p-3 text-right">
          <span aria-hidden className="text-xl">⚔️</span>
          <span className="flex-1 font-bold">{props.nextMatchLabel}</span>
          <span className="font-display font-extrabold text-[var(--gold)]">الموسم ←</span>
        </button>
      )}
      {(xiFitness < 84 || tiredStarters.length > 0) && (
        <p className="mt-3 rounded-2xl border border-[var(--danger)] bg-[var(--surface)] p-3 text-sm font-bold"
          role="alert">
          🔋 تشكيلتك مجهدة بدنياً (متوسط اللياقة {xiFitness}%
          {tiredStarters.length > 0
            ? `، و${tiredStarters.map((pl) => pl.name).join("، ")} تحت 75%`
            : ""}).
          اللاعب التعبان أداؤه بيقل عن 100% واحتمال إصابته بيزيد — دوّر
          التشكيلة وريّحهم ماتش.
        </p>
      )}
      {familiarityStreak >= 3 && (
        <p className="mt-3 rounded-2xl border border-[var(--gold)] bg-[var(--surface)] p-3 text-sm font-bold"
          role="alert">
          ⚠️ الخصوم حفظت تشكيلتك وأسلوبك من كتر الثبات عليهم وبقوا
          يلعبوا ضدك أصعب. غيّر الخطة أو التكتيك أو دوّر كذا لاعب عشان
          ترجع تفاجئهم.
        </p>
      )}
      <TacticsPanel
        myClub={myClub}
        formation={props.formation}
        lineup={props.lineup}
        tactics={props.tactics}
        setPieceRoles={props.setPieceRoles}
        onSetPieceRoles={props.onSetPieceRoles}
        presetId={props.presetId}
        onFormation={props.onFormation}
        onPreset={props.onPreset}
        onTactics={props.onTactics}
        onSlotTap={props.onSlotTap}
        onAutoXi={props.onAutoXi}
        career={props.career}
        onUpgradePlayer={props.onUpgradePlayer}
      />
    </main>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <h3 className="font-display mt-7 mb-3 text-lg font-bold text-[var(--accent)]">{children}</h3>;
}

function Segmented(props: {
  label: string;
  options: string[];
  value: number;
  onChange: (index: number) => void;
}) {
  return (
    <div>
      <div className="mb-1.5 text-sm font-bold">{props.label}</div>
      <div className="flex overflow-hidden rounded-xl border border-[var(--border)]">
        {props.options.map((opt, i) => (
          <button
            key={opt}
            type="button"
            aria-pressed={props.value === i}
            aria-label={`${props.label}: ${opt}`}
            onClick={() => props.onChange(i)}
            className={`flex-1 px-1 py-1.5 text-sm font-bold ${
              props.value === i
                ? "bg-[var(--accent)] text-[var(--on-accent)]"
                : "bg-[var(--bg)] text-[var(--dim)]"
            }`}
          >
            {opt}
          </button>
        ))}
      </div>
    </div>
  );
}

// -------------------------------------------------------------------- pitch
function Pitch(props: {
  club: Club;
  formation: Formation;
  lineup: Record<string, string>;
  onSlotTap?: (slotKey: string) => void;
  captainName?: string;
}) {
  const { club, formation, lineup } = props;
  return (
    <div
      className="relative mt-3 w-full overflow-hidden rounded-2xl border border-[var(--border)]"
      style={{
        aspectRatio: "4 / 5",
        background:
          "repeating-linear-gradient(0deg, #0e3d22 0 12.5%, #0c3520 12.5% 25%)",
      }}
      aria-label={`ملعب خطة ${formation.name}`}
    >
      {/* pitch markings */}
      <div className="absolute inset-3 rounded-sm border-2 border-white/25" aria-hidden />
      <div className="absolute left-3 right-3 top-1/2 h-0.5 bg-white/25" aria-hidden />
      <div className="absolute left-1/2 top-1/2 h-24 w-24 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white/25" aria-hidden />
      <div className="absolute bottom-3 left-1/2 h-[13%] w-[52%] -translate-x-1/2 border-2 border-b-0 border-white/25" aria-hidden />
      <div className="absolute left-1/2 top-3 h-[13%] w-[52%] -translate-x-1/2 border-2 border-t-0 border-white/25" aria-hidden />
      {formation.slots.map((slot) => {
        const player = playerByName(club, lineup[slot.key]);
        const suit = player ? positionSuitability(player, slot.code) : 0;
        const isCaptain = player !== null && player.name === props.captainName;
        return (
          <button
            key={slot.key}
            type="button"
            disabled={!props.onSlotTap}
            onClick={() => props.onSlotTap?.(slot.key)}
            aria-label={player
              ? `${slot.code} ${slot.label}: ${player.name}، مركزه الأساسي ${positionLabel(player)}، ملاءمته للمركز ${suit}%، لياقته البدنية ${Math.round(player.fitness ?? 100)}%${isCaptain ? "، الكابتن" : ""}${props.onSlotTap ? "، دوس للتغيير" : ""}`
              : `${slot.code} ${slot.label}: فارغ`}
            className="absolute flex w-[19%] -translate-x-1/2 translate-y-1/2 flex-col items-center"
            style={{ left: `${slot.x}%`, bottom: `${slot.y}%` }}
          >
            <span className="relative">
              <span
                className="font-display flex h-9 w-9 items-center justify-center rounded-full border-2 text-sm font-extrabold shadow"
                style={{
                  background: club.color1,
                  borderColor: suit < 80 ? "var(--gold)" : "#ffffffcc",
                  color: isLight(club.color1) ? "#111" : "#fff",
                }}
              >
                {player?.num ?? "–"}
              </span>
              {isCaptain && (
                <span
                  aria-hidden
                  className="font-display absolute -left-2 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-[var(--gold)] text-[10px] font-extrabold text-black"
                >
                  C
                </span>
              )}
            </span>
            <span className="mt-0.5 max-w-full truncate rounded bg-black/55 px-1 text-[10px] font-bold leading-4 text-white">
              <bdi dir="ltr">{player ? shortName(player.name) : slot.label}</bdi>
            </span>
            <span
              className="font-display text-[10px] font-extrabold leading-4"
              dir="ltr"
              style={{
                color: suit >= 90 ? "#7ee2a8" : suit >= 75 ? "var(--gold)" : "#fca5a5",
                textShadow: "0 1px 3px rgba(0,0,0,0.8)",
              }}
            >
              {slot.code}{player ? ` · ${player.rating}` : ""}
              {player && (player.fitness ?? 100) < 90
                ? ` · 🔋${Math.round(player.fitness ?? 100)}%` : ""}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function shortName(name: string): string {
  const parts = name.split(" ");
  return parts.length > 1 ? (parts[parts.length - 1] as string) : name;
}

// ------------------------------------------------------------- player picker
function PlayerPicker(props: {
  club: Club;
  formation: Formation;
  slotKey: string;
  lineup: Record<string, string>;
  unavailable?: Record<string, { note: string; roundsLeft: number }>;
  onPick: (name: string) => void;
  onClose: () => void;
}) {
  const slot = props.formation.slots.find((s) => s.key === props.slotKey);
  const inXi = new Set(Object.values(props.lineup));
  // Everyone ranked by how well he actually plays this exact position:
  // effective rating = rating minus the out-of-position penalty.
  const ranked = slot
    ? [...props.club.players].sort((a, b) => {
        const aOut = props.unavailable?.[a.name] ? 1 : 0;
        const bOut = props.unavailable?.[b.name] ? 1 : 0;
        return aOut - bOut
          || effectiveRating(b, slot.code) - effectiveRating(a, slot.code);
      })
    : props.club.players;
  return (
    <div className="fixed inset-0 z-40 flex items-end bg-black/70" role="dialog" aria-modal="true"
      aria-label={`اختيار لاعب لمركز ${slot ? `${slot.code} ${slot.label}` : ""}`}>
      <div className="max-h-[82vh] w-full overflow-y-auto rounded-t-3xl bg-[var(--surface)] p-4 pb-safe">
        <div className="mb-1 flex items-center justify-between">
          <h3 className="font-display text-lg font-bold">
            اختر <span className="text-[var(--gold)]" dir="ltr">{slot?.code}</span>
            {" · "}{slot?.label}
          </h3>
          <button type="button" onClick={props.onClose} aria-label="إغلاق"
            className="rounded-full border border-[var(--border)] px-3 py-1 font-bold">✕</button>
        </div>
        <p className="mb-3 text-xs text-[var(--dim)]">
          مرتبين بالأداء الفعلي في المركز ده: الريت بعد خصم اللعب بره المركز،
          والملاءمة 100% تعني ده مركزه الأساسي.
        </p>
        <div className="space-y-1.5">
          {ranked.map((p) => {
            const suit = slot ? positionSuitability(p, slot.code) : 100;
            const eff = slot ? effectiveRating(p, slot.code) : p.rating;
            return (
              <button
                key={p.name}
                type="button"
                disabled={Boolean(props.unavailable?.[p.name])}
                onClick={() => props.onPick(p.name)}
                aria-label={
                  props.unavailable?.[p.name]
                    ? `${p.name} غير متاح: ${props.unavailable[p.name]?.note}`
                    : `اختيار ${p.name}، مركزه ${positionLabel(p)}، ملاءمته ${suit}%، أداؤه الفعلي ${eff}`
                }
                className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2 text-right disabled:opacity-45 ${
                  props.lineup[props.slotKey] === p.name
                    ? "border-[var(--accent)] bg-[var(--surface2)]"
                    : "border-[var(--border)] bg-[var(--bg)]"
                }`}
              >
                <span className="font-display w-8 text-center font-extrabold text-[var(--gold)]">
                  {p.num ?? "–"}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold">
                    <span className="font-display text-[var(--gold)]" dir="ltr">{playerExactPos(p)}</span>
                    {" "}<bdi dir="ltr">{p.name}</bdi>
                  </span>
                  <span className="block text-xs text-[var(--dim)]">
                    {EXACT_POS_AR[playerExactPos(p)]}{p.age ? ` · ${p.age} سنة` : ""}
                    {" · "}سرعة ≈{p.speedKmh} كم/س
                    {inXi.has(p.name) && props.lineup[props.slotKey] !== p.name ? " · في التشكيلة" : ""}
                    {" · "}<FitnessBadge player={p} compact />
                  </span>
                </span>
                {props.unavailable?.[p.name] ? (
                  <span className="rounded-full bg-[var(--danger)] px-2 py-0.5 text-xs font-bold text-white">
                    {props.unavailable[p.name]?.note}
                  </span>
                ) : (
                  <span
                    className="shrink-0 rounded-full px-2 py-0.5 text-xs font-extrabold"
                    style={{
                      background: suit >= 90 ? "#14532d" : suit >= 75 ? "#713f12" : "#7f1d1d",
                      color: suit >= 90 ? "#7ee2a8" : suit >= 75 ? "var(--gold)" : "#fca5a5",
                    }}
                  >
                    ملاءمة {suit}%
                  </span>
                )}
                <span className="shrink-0 text-left">
                  <span className="font-display block font-extrabold leading-4">{eff}</span>
                  <span className="block text-[10px] text-[var(--dim)]">ريت {p.rating}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------- match
function MatchScreen(props: {
  match: MatchState;
  playing: boolean;
  speed: number;
  showSubs: boolean;
  showTactics: boolean;
  onTogglePlay: () => void;
  onSpeed: (s: number) => void;
  onSkip: () => void;
  onToggleSubs: () => void;
  onToggleTactics: () => void;
  onSub: (outName: string, inName: string) => void;
  onMatchTactics: (t: Tactics) => void;
  onMatchRoles: (roles: SetPieceRoles) => void;
  onMatchFormation: (formationId: string) => void;
  ownedFormations: string[];
  onRematch: () => void;
  onSetup: () => void;
  onHome: () => void;
  splash?: SplashItem | null;
  onDismissSplash?: () => void;
  seasonMode?: boolean;
  cupMode?: boolean;
  onSeasonReturn?: () => void;
  coins?: number;
  onReplayMatch?: () => void;
}) {
  const { match } = props;
  const me = match.userSide === "home" ? match.home : match.away;
  const [subOut, setSubOut] = useState<string | null>(null);
  const eventsNewestFirst = useMemo(() => [...match.events].reverse(), [match.events.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const lastGoalMinute = match.events.filter((e) => e.type === "goal").length;
  const clockLabel =
    match.phase === "full" ? "انتهت"
    : match.phase === "half" ? "استراحة"
    : match.phase === "etHalf" ? "وقت إضافي"
    : match.phase === "etBreak" ? "استراحة إضافية"
    : match.phase === "shootout" ? "ركلات ترجيح"
    : match.phase === "first" && match.minute > 45 ? `45+${match.minute - 45}'`
    : match.phase === "second" && match.minute > 90 ? `90+${match.minute - 90}'`
    : match.phase === "extraFirst" && match.minute > 105 ? `105+${match.minute - 105}'`
    : match.phase === "extraSecond" && match.minute > 120 ? `120+${match.minute - 120}'`
    : `${match.minute}'`;
  const pausedLabel =
    match.phase === "half" ? "ابدأ الشوط الثاني"
    : match.phase === "etHalf" ? "ابدأ الوقت الإضافي (شوطين × 15)"
    : match.phase === "etBreak" ? "ابدأ الشوط الإضافي الثاني"
    : null;
  const userWon =
    match.shootout
      ? match.shootout.winner === match.userSide
      : me.goals > (match.userSide === "home" ? match.away : match.home).goals;
  const drew = !match.shootout && match.home.goals === match.away.goals;

  return (
    <main className="mx-auto max-w-3xl px-4 pb-28">
      {/* scoreboard */}
      <section className="mt-5 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4"
        aria-label="لوحة النتيجة">
        <div className="text-center text-sm font-bold text-[var(--gold)]">
          {match.competition.nameAr}
          {match.shootout ? ` · ركلات ترجيح: ${match.home.club.nameAr} ${match.shootout.home} - ${match.shootout.away} ${match.away.club.nameAr}` : ""}
        </div>
        <div className="mt-2 flex items-center justify-between gap-2">
          <TeamBadge club={match.home.club} align="start" />
          <div className="text-center">
            {/* RTL layout: home badge is on the right, away on the left,
                so the left number must be the away team's goals. */}
            <div key={lastGoalMinute} className="font-display goal-flash text-5xl font-extrabold" dir="ltr">
              {match.away.goals} - {match.home.goals}
            </div>
            <div className="font-display mt-1 inline-block rounded-full bg-[var(--bg)] px-3 py-0.5 font-bold text-[var(--accent)]">
              {clockLabel}
            </div>
          </div>
          <TeamBadge club={match.away.club} align="end" />
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-[var(--dim)]">
          <ScorerList team={match.home} />
          <ScorerList team={match.away} alignEnd />
        </div>
        {/* momentum */}
        <div className="mt-3" aria-label="زخم المباراة">
          <div className="flex justify-between text-[11px] text-[var(--dim)]">
            <span>زخم {match.home.club.nameAr}</span>
            <span>زخم {match.away.club.nameAr}</span>
          </div>
          <div className="relative mt-1 h-2 overflow-hidden rounded-full bg-[var(--bg)]" dir="ltr">
            <div
              className="absolute top-0 h-full bg-[var(--accent)] transition-all duration-500"
              style={{
                left: match.momentum >= 0 ? "50%" : `${50 + match.momentum / 2}%`,
                width: `${Math.abs(match.momentum) / 2}%`,
              }}
            />
            <div className="absolute left-1/2 top-0 h-full w-0.5 bg-white/40" />
          </div>
        </div>
      </section>

      {/* 365-style ball movement tracker, with the event banner gliding
          over it right-to-left at pitch size (goal / card / penalty). */}
      <div className="relative">
        <LivePitch
          match={match}
          playing={props.playing}
          durationMs={MINUTE_MS[props.speed] ?? 1250}
        />
        {props.splash && (
          <EventBanner
            key={`${props.splash.kind}-${props.splash.minute}-${props.splash.player}`}
            item={props.splash}
            onDismiss={props.onDismissSplash ?? (() => {})}
          />
        )}
      </div>

      {(match.phase === "shootout" || match.shootout) && match.shootoutState && (
        <section className="mt-3 rounded-3xl border border-[var(--gold)] bg-[var(--surface)] p-4"
          aria-label="ركلات الترجيح">
          <div className="font-display text-center text-xl font-extrabold text-[var(--gold)]">
            🎯 ركلات الترجيح
          </div>
          <div className="mt-1 text-center text-sm text-[var(--dim)]">
            {match.home.club.nameAr} {match.shootoutState.home} - {match.shootoutState.away} {match.away.club.nameAr}
            {match.phase === "shootout"
              ? ` · الركلة القادمة: ${(match.shootoutState.turn === "home" ? match.home : match.away).club.nameAr}`
              : ""}
          </div>
          {(["home", "away"] as const).map((side) => {
            const team = side === "home" ? match.home : match.away;
            const kicks = match.shootoutState!.kicks.filter((k) => k.side === side);
            return (
              <div key={side} className="mt-2.5 flex items-center gap-2">
                <span className="w-28 shrink-0 truncate text-sm font-bold">{team.club.nameAr}</span>
                <span className="flex flex-wrap gap-1.5" aria-label={`ركلات ${team.club.nameAr}: ${kicks.map((k) => k.scored ? "سجل" : "أهدر").join("، ")}`}>
                  {Array.from({ length: Math.max(5, kicks.length) }, (_, i) => {
                    const kick = kicks[i];
                    return (
                      <span key={i} aria-hidden
                        className={`flex h-7 w-7 items-center justify-center rounded-full text-sm font-extrabold ${
                          !kick ? "border border-dashed border-[var(--border)] text-[var(--dim)]"
                          : kick.scored ? "bg-[var(--accent)] text-[var(--on-accent)]"
                          : "bg-[var(--danger)] text-white"
                        }`}>
                        {!kick ? i + 1 : kick.scored ? "✓" : "✗"}
                      </span>
                    );
                  })}
                </span>
                <span className="min-w-0 flex-1 truncate text-xs text-[var(--dim)]">
                  {kicks.length > 0 && (
                    <bdi dir="ltr">{kicks[kicks.length - 1]?.player}</bdi>
                  )}
                </span>
              </div>
            );
          })}
        </section>
      )}

      {/* controls */}
      {match.phase !== "full" ? (
        <section className="mt-3 flex flex-wrap items-center gap-2" aria-label="التحكم في المحاكاة">
          <button type="button" onClick={props.onTogglePlay}
            className="font-display flex-1 rounded-2xl bg-[var(--accent)] py-3 text-lg font-extrabold text-[var(--on-accent)]">
            {pausedLabel ?? (props.playing
              ? "إيقاف مؤقت"
              : match.phase === "shootout" ? "ابدأ ركلات الترجيح" : "استئناف")}
          </button>
          {[1, 2, 4].map((s) => (
            <button key={s} type="button" onClick={() => props.onSpeed(s)}
              aria-label={`سرعة المحاكاة ${s}×`} aria-pressed={props.speed === s}
              className={`rounded-xl px-3 py-3 font-bold ${props.speed === s ? "bg-[var(--gold)] text-black" : "border border-[var(--border)] bg-[var(--surface)]"}`}>
              {s}×
            </button>
          ))}
          <button type="button" onClick={props.onSkip}
            aria-label="تخطي للنتيجة مباشرة، بدون كوين"
            className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-3 font-bold">
            للنتيجة ⏭
          </button>
          <SoundToggle compact />
        </section>
      ) : (
        <section className="mt-3 rounded-3xl border border-[var(--gold)] bg-[var(--surface)] p-4 text-center"
          aria-label="نتيجة المباراة">
          <div className="font-display text-2xl font-extrabold">
            {drew ? "تعادل!" : userWon ? "فوز مستحق يا كابتن!" : "خسارة.. الماتش الجاي تعويض"}
          </div>
          <p className="mt-1 text-sm text-[var(--dim)]">
            {match.home.club.nameAr} {match.home.goals} - {match.away.goals} {match.away.club.nameAr}
            {match.shootout ? ` (ترجيح: ${match.home.club.nameAr} ${match.shootout.home} - ${match.shootout.away} ${match.away.club.nameAr})` : ""}
            {match.minute > 90 && !match.shootout ? " (بعد الوقت الإضافي)" : ""}
          </p>
          {props.seasonMode || props.cupMode ? (
            <>
              <p className="mt-1 text-sm text-[var(--dim)]">
                {props.cupMode
                  ? "تم تسجيل النتيجة وتحديث مشوارك في البطولة وجدولك الموحد."
                  : "تم تسجيل النتيجة ومحاكاة باقي مباريات الجولة وتحديث الترتيب."}
              </p>
              {!userWon && props.onReplayMatch && (
                <>
                  <button type="button" onClick={props.onReplayMatch}
                    disabled={(props.coins ?? 0) < 5}
                    aria-label={(props.coins ?? 0) < 5
                      ? `إعادة المباراة محتاجة 5 كوين، معاك ${props.coins ?? 0} بس`
                      : "إعادة المباراة بـ5 كوين، النتيجة دي هتتلغي وتلعبها من الأول"}
                    className="font-display mt-3 w-full rounded-xl border border-[var(--gold)] py-3 text-lg font-extrabold text-[var(--gold)] disabled:opacity-40">
                    🔁 إعادة المباراة بـ5 كوين
                  </button>
                  <p className="mt-1 text-xs text-[var(--dim)]">
                    {(props.coins ?? 0) < 5
                      ? `معاك ${props.coins ?? 0} كوين بس، إعادة المباراة محتاجة 5.`
                      : "النتيجة دي هتتلغي خالص وتلعب المباراة من الأول بنفس التشكيلة."}
                  </p>
                </>
              )}
              <button type="button" onClick={props.onSeasonReturn}
                className="font-display mt-3 w-full rounded-xl bg-[var(--gold)] py-3 text-lg font-extrabold text-black">
                عودة لبطولة الدوري
              </button>
            </>
          ) : (
            <div className="mt-3 grid grid-cols-3 gap-2">
              <button type="button" onClick={props.onRematch}
                className="rounded-xl bg-[var(--accent)] py-2.5 font-bold text-[var(--on-accent)]">
                إعادة المباراة
              </button>
              <button type="button" onClick={props.onSetup}
                className="rounded-xl border border-[var(--border)] bg-[var(--bg)] py-2.5 font-bold">
                تعديل الخطة
              </button>
              <button type="button" onClick={props.onHome}
                className="rounded-xl border border-[var(--border)] bg-[var(--bg)] py-2.5 font-bold">
                تغيير النادي
              </button>
            </div>
          )}
        </section>
      )}

      {match.phase !== "full" && (
        <div className="mt-2 grid grid-cols-2 gap-2">
          <button type="button" onClick={props.onToggleSubs} aria-pressed={props.showSubs}
            className={`rounded-xl py-2.5 font-bold ${props.showSubs ? "bg-[var(--surface2)] text-[var(--accent)] border border-[var(--accent)]" : "border border-[var(--border)] bg-[var(--surface)]"}`}>
            تبديلات ({me.subsUsed}/{subsLimit(match)})
          </button>
          <button type="button" onClick={props.onToggleTactics} aria-pressed={props.showTactics}
            className={`rounded-xl py-2.5 font-bold ${props.showTactics ? "bg-[var(--surface2)] text-[var(--accent)] border border-[var(--accent)]" : "border border-[var(--border)] bg-[var(--surface)]"}`}>
            تغيير التكتيك
          </button>
        </div>
      )}

      {props.showSubs && match.phase !== "full" && (
        <section className="mt-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"
          aria-label="إجراء تبديل">
          {me.subsUsed >= subsLimit(match) ? (
            <p className="font-bold">استنفدت تبديلاتك ({subsLimit(match)}).</p>
          ) : (
            <>
              <div className="mb-2 text-sm font-bold">
                {subOut ? `من يدخل بدلاً من ${subOut}؟` : "اختر اللاعب الخارج أولاً"}
              </div>
              {!subOut ? (
                <div className="space-y-1.5">
                  {me.formation.slots.map((slot) => {
                    const name = me.lineup[slot.key];
                    if (!name) return null;
                    const p = playerByName(me.club, name);
                    return (
                      <button key={slot.key} type="button" onClick={() => setSubOut(name)}
                        aria-label={`إخراج ${name}`}
                        className="flex w-full items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-right">
                        <span className="font-display text-xs font-extrabold text-[var(--gold)]" dir="ltr">{slot.code}</span>
                        <span className="flex-1 font-bold">
                          <bdi dir="ltr">{name}</bdi>
                          {captainOf(me)?.name === name ? " ©️" : ""}
                        </span>
                        <span className="text-sm text-[var(--gold)]">{(me.ratings[name] ?? 6.5).toFixed(1)}</span>
                        {p && <span className="text-xs text-[var(--dim)]">{p.rating}</span>}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="space-y-1.5">
                  {me.bench.map((name) => {
                    const p = playerByName(me.club, name);
                    if (!p) return null;
                    return (
                      <button key={name} type="button"
                        onClick={() => { props.onSub(subOut, name); setSubOut(null); }}
                        aria-label={`إدخال ${name}`}
                        className="flex w-full items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-right">
                        <span className="font-display text-xs font-extrabold text-[var(--gold)]" dir="ltr">{playerExactPos(p)}</span>
                        <span className="flex-1 font-bold"><bdi dir="ltr">{name}</bdi></span>
                        {(() => {
                          const outSlot = me.formation.slots.find((s) => me.lineup[s.key] === subOut);
                          return outSlot ? (
                            <span className="text-xs text-[var(--dim)]">
                              ملاءمة {positionSuitability(p, outSlot.code)}% · فعلي {effectiveRating(p, outSlot.code)}
                            </span>
                          ) : null;
                        })()}
                        <span className="font-display font-extrabold">{p.rating}</span>
                      </button>
                    );
                  })}
                  <button type="button" onClick={() => setSubOut(null)}
                    className="w-full rounded-xl border border-dashed border-[var(--border)] py-2 font-bold text-[var(--dim)]">
                    إلغاء
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {props.showTactics && match.phase !== "full" && (
        <section className="mt-2 space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"
          aria-label="تغيير التكتيك أثناء المباراة">
          <div>
            <div className="mb-1.5 text-sm font-bold">الخطة</div>
            <div className="flex flex-wrap gap-1.5">
              {FORMATIONS.map((f) => {
                const locked = Boolean(f.cost) && !props.ownedFormations.includes(f.id);
                return (
                  <button key={f.id} type="button" disabled={locked}
                    onClick={() => props.onMatchFormation(f.id)}
                    aria-pressed={me.formation.id === f.id}
                    aria-label={locked ? `خطة ${f.name} مقفولة، اشتريها بالكوين من المتجر` : `خطة ${f.name}`}
                    className={`rounded-full px-3 py-1 text-sm font-bold disabled:opacity-45 ${me.formation.id === f.id ? "bg-[var(--accent)] text-[var(--on-accent)]" : "border border-[var(--border)] bg-[var(--bg)]"}`}>
                    {f.name}{locked ? " 🔒" : ""}
                  </button>
                );
              })}
            </div>
          </div>
          <Segmented label="العقلية" options={MENTALITY_AR} value={me.tactics.mentality + 2}
            onChange={(i) => props.onMatchTactics({ ...me.tactics, mentality: i - 2 })} />
          <Segmented label="الضغط" options={LEVEL_AR} value={me.tactics.pressing}
            onChange={(i) => props.onMatchTactics({ ...me.tactics, pressing: i })} />
          <Segmented label="إيقاع اللعب" options={LEVEL_AR} value={me.tactics.tempo}
            onChange={(i) => props.onMatchTactics({ ...me.tactics, tempo: i })} />
          <Segmented label="أسلوب التمرير" options={PASSING_AR} value={me.tactics.passing}
            onChange={(i) => props.onMatchTactics({ ...me.tactics, passing: i })} />
          <Segmented label="خط الدفاع" options={LINE_AR} value={me.tactics.line}
            onChange={(i) => props.onMatchTactics({ ...me.tactics, line: i })} />
          <SetPieceRolesPanel
            bare
            club={me.club}
            lineup={me.lineup}
            roles={me.roles}
            onChange={props.onMatchRoles}
          />
        </section>
      )}

      {/* live stats */}
      <section className="mt-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"
        aria-label="إحصائيات المباراة">
        <StatBar label="الاستحواذ"
          home={Math.round(match.possessionHome)} away={100 - Math.round(match.possessionHome)}
          suffix="%" />
        <StatBar label="التسديدات" home={match.home.stats.shots} away={match.away.stats.shots} />
        <StatBar label="على المرمى" home={match.home.stats.onTarget} away={match.away.stats.onTarget} />
        <StatBar label="الأهداف المتوقعة xG"
          home={Number(match.home.stats.xg.toFixed(2))} away={Number(match.away.stats.xg.toFixed(2))} />
        <StatBar label="الركنيات" home={match.home.stats.corners} away={match.away.stats.corners} />
        <StatBar label="الأخطاء" home={match.home.stats.fouls} away={match.away.stats.fouls} />
        <StatBar label="البطاقات الصفراء" home={match.home.stats.yellow} away={match.away.stats.yellow} />
        {(match.home.stats.red > 0 || match.away.stats.red > 0) && (
          <StatBar label="البطاقات الحمراء" home={match.home.stats.red} away={match.away.stats.red} />
        )}
        <div className="mt-2 flex justify-between text-xs text-[var(--dim)]">
          <span>قوة {match.home.club.nameAr}: {teamOverall(match.home)} · {match.home.formation.name}</span>
          <span>قوة {match.away.club.nameAr}: {teamOverall(match.away)} · {match.away.formation.name}</span>
        </div>
      </section>

      {/* events ticker */}
      <section className="mt-3" aria-label="أحداث المباراة بالدقيقة">
        <h3 className="font-display mb-2 text-lg font-bold text-[var(--accent)]">أحداث المباراة</h3>
        <ol className="space-y-1.5">
          {eventsNewestFirst.map((ev, i) => (
            <EventRow key={`${match.events.length - i}-${ev.minute}-${ev.type}`} ev={ev} match={match} fresh={i === 0} />
          ))}
        </ol>
      </section>

      {match.phase === "full" && (
        <section className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"
          aria-label="تقييمات لاعبيك">
          <h3 className="font-display mb-2 font-bold">تقييمات لاعبي {me.club.nameAr}</h3>
          <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
            {Object.entries(me.ratings)
              .sort((a, b) => b[1] - a[1])
              .map(([name, rating]) => (
                <div key={name} className="flex items-center justify-between rounded-lg bg-[var(--bg)] px-3 py-1.5">
                  <span className="font-bold"><bdi dir="ltr">{name}</bdi></span>
                  <span className={`font-display font-extrabold ${rating >= 7.5 ? "text-[var(--accent)]" : rating < 6 ? "text-[var(--danger)]" : "text-[var(--gold)]"}`}>
                    {rating.toFixed(1)}
                  </span>
                </div>
              ))}
          </div>
        </section>
      )}
    </main>
  );
}

function TeamBadge({ club, align }: { club: Club; align: "start" | "end" }) {
  return (
    <div className={`flex w-[30%] flex-col ${align === "end" ? "items-end text-left" : "items-start text-right"}`}>
      <Shield club={club} size={52} />
      <div className="font-display mt-1 font-bold leading-tight">{club.nameAr}</div>
    </div>
  );
}

function ScorerList({ team, alignEnd }: { team: MatchState["home"]; alignEnd?: boolean }) {
  if (team.scorers.length === 0) return <div />;
  return (
    <div className={alignEnd ? "text-left" : ""}>
      {team.scorers.map((s, i) => (
        <div key={i}>
          ⚽ <bdi dir="ltr">{s.name}</bdi> {s.minute}'{s.penalty ? " (جزاء)" : ""}
        </div>
      ))}
    </div>
  );
}

function StatBar(props: { label: string; home: number; away: number; suffix?: string }) {
  const total = props.home + props.away;
  const homePct = total > 0 ? (props.home / total) * 100 : 50;
  return (
    <div className="mb-2">
      <div className="flex items-center justify-between text-sm">
        <span className="font-display w-12 font-extrabold">{props.home}{props.suffix ?? ""}</span>
        <span className="text-[var(--dim)]">{props.label}</span>
        <span className="font-display w-12 text-left font-extrabold">{props.away}{props.suffix ?? ""}</span>
      </div>
      {/* RTL: home value sits on the right, so the home segment starts right too */}
      <div className="mt-1 flex h-1.5 overflow-hidden rounded-full bg-[var(--bg)]" aria-hidden>
        <div className="bg-[var(--accent)] transition-all duration-500" style={{ width: `${homePct}%` }} />
        <div className="bg-[var(--gold)] transition-all duration-500" style={{ width: `${100 - homePct}%` }} />
      </div>
    </div>
  );
}

const EVENT_ICON: Record<MatchEvent["type"], string> = {
  goal: "⚽", chance: "🎯", save: "🧤", post: "🥅", miss: "💨", penalty: "🎯",
  card: "🟨", red: "🟥", sub: "🔁", injury: "🚑", corner: "🚩", freekick: "🦵",
  info: "📣", whistle: "🏁", filler: "•",
};

function EventRow({ ev, match, fresh }: { ev: MatchEvent; match: MatchState; fresh: boolean }) {
  const isUser = ev.side === match.userSide;
  const highlight = ev.type === "goal" || ev.type === "red" || ev.type === "whistle";
  return (
    <li
      className={`${fresh ? "ticker-in " : ""}flex items-start gap-2.5 rounded-xl border px-3 py-2 ${
        ev.type === "goal"
          ? isUser
            ? "border-[var(--accent)] bg-[var(--surface2)]"
            : "border-[var(--danger)] bg-[var(--surface)]"
          : highlight
            ? "border-[var(--gold)] bg-[var(--surface)]"
            : "border-[var(--border)] bg-[var(--surface)]"
      } ${ev.type === "filler" ? "opacity-70" : ""}`}
    >
      <span className="font-display mt-0.5 shrink-0 rounded-md bg-[var(--bg)] px-1.5 py-0.5 text-xs font-extrabold text-[var(--gold)]">
        {ev.displayMinute}
      </span>
      <span aria-hidden>{EVENT_ICON[ev.type]}</span>
      <span className={ev.type === "goal" ? "font-extrabold" : ""}>{ev.text}</span>
    </li>
  );
}

// ------------------------------------------------------- unified schedule
interface ScheduleEntry {
  key: string;
  sortKey: number; // round * 10 + (cup ties come before the league round)
  date: Date;
  compLabel: string;
  kind: "league" | "cup" | "continental";
  homeId: string;
  awayId: string | null; // null = opponent not drawn yet
  played: boolean;
  homeGoals: number;
  awayGoals: number;
  shootout: string | null;
  scorersText: string;
  isNext: boolean;
  scoreKnown: boolean;
}

/**
 * The manager club's whole season in one chronological list: league rounds,
 * domestic cup ties and continental ties interleaved by date, exactly like
 * a real fixture list. Future cup stages appear as placeholders.
 */
function buildSchedule(
  season: SeasonState, career: CareerState,
): ScheduleEntry[] {
  const entries: ScheduleEntry[] = [];
  const leagueName = LEAGUES.find((l) => l.id === season.leagueId)?.nameAr ?? "الدوري";
  for (const f of season.fixtures) {
    if (f.homeId !== season.myClubId && f.awayId !== season.myClubId) continue;
    entries.push({
      key: `league-${f.round}`,
      sortKey: f.round * 10,
      date: roundDate(career.seasonYear, f.round),
      compLabel: `${leagueName} · الجولة ${f.round}`,
      kind: "league",
      homeId: f.homeId, awayId: f.awayId,
      played: f.played, homeGoals: f.homeGoals, awayGoals: f.awayGoals,
      shootout: null,
      scorersText: f.scorers.map((x) => `${x.name} ${x.minute}'`).join(" · "),
      isNext: !f.played && f.round === season.currentRound
        && !career.cupRuns.some((r) => r.status === "alive"
          && r.seasonYear === career.seasonYear
          && r.scheduledRound <= season.currentRound),
      scoreKnown: true,
    });
  }
  for (const run of career.cupRuns) {
    if (run.seasonYear !== career.seasonYear) continue;
    // Only this club's cup/continental runs belong in its schedule.
    if (run.clubId && run.clubId !== season.myClubId) continue;
    // The Club World Cup is a fixed summer tournament played back-to-back
    // in its own window; it never appears in the season fixture list.
    if (run.format === "cwc") continue;
    const summer = run.format === "playoffs";
    const summerDate = (offset: number) =>
      new Date(career.seasonYear + 1, 5, 12 + offset);
    (run.results ?? []).forEach((result, ri) => {
      const myGoals = result.venue === "home" ? result.homeGoals : result.awayGoals;
      const oppGoals = result.venue === "home" ? result.awayGoals : result.homeGoals;
      entries.push({
        key: `${run.compId}-result-${ri}`,
        sortKey: (summer ? season.totalRounds + 2 : result.round) * 10 - 5 + ri / 100,
        date: summer ? summerDate(ri * 4) : cupDate(career.seasonYear, result.round),
        compLabel: `${run.nameAr} · ${result.label ?? cupStageLabel(run, result.stage)}`,
        kind: run.kind,
        homeId: result.venue === "home" ? season.myClubId : result.opponentId,
        awayId: result.venue === "home" ? result.opponentId : season.myClubId,
        played: true,
        homeGoals: result.venue === "home" ? result.homeGoals : result.awayGoals,
        awayGoals: result.venue === "home" ? result.awayGoals : result.homeGoals,
        shootout: result.shootout
          ? (result.venue === "home" ? result.shootout
            : result.shootout.split("-").reverse().join("-"))
          : null,
        scorersText: run.format
          ? (result.won ? "فوز ✓" : myGoals === oppGoals && !result.shootout
            ? "تعادل" : "خسارة")
          : (result.won ? "تأهلت ✓" : "خرجت من البطولة"),
        isNext: false,
        scoreKnown: true,
      });
    });
    if (run.status !== "alive" && (run.results ?? []).length === 0) {
      entries.push({
        key: `${run.compId}-legacy`,
        sortKey: cupStageRound(run.kind, run.stage, season.totalRounds) * 10 - 5,
        date: cupDate(career.seasonYear, cupStageRound(run.kind, run.stage, season.totalRounds)),
        compLabel: `${run.nameAr} · ${cupStageLabel(run)}`,
        kind: run.kind,
        homeId: season.myClubId, awayId: run.opponentId,
        played: true, homeGoals: 0, awayGoals: 0, shootout: null,
        scorersText: run.status === "won" ? "🏆 بطل البطولة هذا الموسم" : "خرجت من البطولة",
        isNext: false,
        scoreKnown: false,
      });
    }
    if (run.status === "alive") {
      entries.push({
        key: `${run.compId}-next`,
        sortKey: (summer ? season.totalRounds + 2 : run.scheduledRound) * 10 - 5
          + (run.results?.length ?? 0) / 100,
        date: summer
          ? summerDate((run.results?.length ?? 0) * 4)
          : cupDate(career.seasonYear, run.scheduledRound),
        compLabel: `${run.nameAr} · ${run.format ? run.phase ?? "" : cupStageLabel(run)}`,
        kind: run.kind,
        homeId: run.venue === "home" ? season.myClubId : run.opponentId,
        awayId: run.venue === "home" ? run.opponentId : season.myClubId,
        played: false, homeGoals: 0, awayGoals: 0, shootout: null,
        scorersText: run.venue === "home" ? "على ملعبك" : "خارج ملعبك",
        isNext: run.scheduledRound <= season.currentRound,
        scoreKnown: true,
      });
      // Later phases of a current-system run are already in the calendar.
      if (run.format) {
        const futureLabels = run.format === "leaguePhase"
          ? ["مرحلة الدوري", "ملحق دور الـ16", "دور الـ16", "ربع النهائي", "نصف النهائي", "النهائي"]
          : run.format === "groups"
            ? ["دور المجموعات", "ربع النهائي", "نصف النهائي", "النهائي"]
            : ["ربع النهائي", "نصف النهائي", "النهائي"];
        const currentPhase = run.phase ?? "";
        const startIdx = futureLabels.findIndex((l) => currentPhase.startsWith(l));
        futureLabels.slice(startIdx + 1).forEach((label, i) => {
          entries.push({
            key: `${run.compId}-future-${label}`,
            sortKey: (summer ? season.totalRounds + 3 + i : season.totalRounds - 4 + i) * 10 - 5,
            date: summer
              ? summerDate(16 + i * 4)
              : cupDate(career.seasonYear, season.totalRounds - 4 + i),
            compLabel: `${run.nameAr} · ${label}`,
            kind: run.kind,
            homeId: season.myClubId, awayId: null,
            played: false, homeGoals: 0, awayGoals: 0, shootout: null,
            scorersText: "المنافس يتحدد بعد التأهل",
            isNext: false,
            scoreKnown: true,
          });
        });
        continue;
      }
      // Later stages are already in the calendar, opponent TBD.
      for (let stage = run.stage + 1; stage < cupStageCount(run); stage += 1) {
        const round = cupStageRound(
          run.kind, stage, season.totalRounds, cupStageCount(run));
        entries.push({
          key: `${run.compId}-future-${stage}`,
          sortKey: round * 10 - 5,
          date: cupDate(career.seasonYear, round),
          compLabel: `${run.nameAr} · ${cupStageLabel(run, stage)}`,
          kind: run.kind,
          homeId: season.myClubId, awayId: null,
          played: false, homeGoals: 0, awayGoals: 0, shootout: null,
          scorersText: "المنافس يتحدد بعد التأهل",
          isNext: false,
          scoreKnown: true,
        });
      }
    }
  }
  return entries.sort((a, b) => a.sortKey - b.sortKey);
}

// ------------------------------------------------------------------ season

/**
 * TV-broadcast standings (style «ج»): slanted gold title bar with the league
 * name, navy striped rows, colored zone strips on the side (gold = title /
 * top continental / promotion, blue = second tournament, red = relegation),
 * played/won/drawn/lost/goal-difference/points columns, last-five form dots,
 * and the manager's team picked out with a gold gradient. Used by every
 * standings table in the game (league, zones, continental groups/league phase).
 */
type StandingsZoneKind = "gold" | "blue" | "red" | null;

const STANDINGS_ZONE_COLOR: Record<Exclude<StandingsZoneKind, null>, string> = {
  gold: "#f5c542",
  blue: "#38bdf8",
  red: "#ef4444",
};

const STANDINGS_GRID =
  "1.55rem minmax(0,1fr) 1.5rem 1.5rem 1.85rem 1.85rem 1.85rem 2.05rem";

function StandingsShell(props: {
  title: string;
  subtitle?: string;
  legend?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      className="mt-3 overflow-hidden rounded-2xl border border-[#2a4a82] bg-[#0a1c3d] shadow-[0_10px_30px_rgba(0,0,0,0.35)]"
      aria-label={`جدول ترتيب ${props.title}`}>
      {/* Slanted gold broadcast title bar */}
      <div className="flex items-stretch bg-[#071633]">
        <div
          className="font-display flex items-center py-1.5 ps-3 pe-9 text-[15px] font-extrabold leading-tight text-[#231a02]"
          style={{
            background:
              "linear-gradient(120deg,#ffd968 0%,#f5c542 55%,#dd9f26 100%)",
            clipPath: "polygon(18px 0,100% 0,100% 100%,0 100%)",
          }}>
          {props.title}
        </div>
        {props.subtitle && (
          <div className="flex min-w-0 flex-1 items-center justify-end px-3 py-1.5 text-left text-[11px] font-bold text-[var(--dim)]">
            {props.subtitle}
          </div>
        )}
      </div>
      <div
        className="grid items-center gap-x-1 border-b-2 border-[var(--accent)]/50 bg-[#0d2145] px-2 py-1.5 text-center text-[10px] font-extrabold text-[#c9d8f2]"
        style={{ gridTemplateColumns: STANDINGS_GRID }}>
        <span>#</span>
        <span className="text-right">الفريق</span>
        <span>لعب</span><span>فوز</span><span>تعادل</span><span>خسارة</span>
        <span>فارق</span>
        <span className="text-[var(--gold)]">نقاط</span>
      </div>
      {props.children}
      {props.legend}
    </section>
  );
}

function StandingsRow(props: {
  pos: number;
  club: Club | null;
  name?: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  gd: number;
  points: number;
  form?: ("W" | "D" | "L")[];
  zoneKind: StandingsZoneKind;
  zoneTitle?: string;
  /** Draw a colored divider under this row (end of a zone band). */
  zoneEnd?: boolean;
  highlight?: boolean;
  striped?: boolean;
}) {
  const zoneColor = props.zoneKind
    ? STANDINGS_ZONE_COLOR[props.zoneKind]
    : undefined;
  return (
    <div
      title={props.zoneTitle}
      style={{
        gridTemplateColumns: STANDINGS_GRID,
        ...(props.highlight
          ? {
              backgroundImage:
                "linear-gradient(to left,rgba(245,197,66,0.32),rgba(245,197,66,0.07) 75%)",
            }
          : {}),
        ...(props.zoneEnd && zoneColor
          ? { borderBottom: `2px solid ${zoneColor}99` }
          : {}),
      }}
      className={`relative grid items-center gap-x-1 px-2 py-[7px] text-center text-[13px] ${
        props.highlight
          ? "font-extrabold text-white"
          : props.striped
            ? "bg-[#0d2145]"
            : "bg-[#0a1c3d]"
      }`}>
      {/* Colored zone strip on the side */}
      {zoneColor && (
        <span
          aria-hidden
          className="absolute inset-y-0 start-0 w-[5px]"
          style={{ background: zoneColor }}
        />
      )}
      <span
        className="font-display text-[15px] font-extrabold"
        style={{
          color: zoneColor ?? (props.pos === 1 ? "#ffd968" : "#9db4d8"),
        }}>
        {props.pos}
      </span>
      <span className="flex min-w-0 items-center gap-1.5 text-right">
        {props.club && <Shield club={props.club} size={21} />}
        <span className="min-w-0 flex-1">
          <span
            className={`block leading-tight ${
              props.highlight ? "text-[var(--gold)]" : "font-bold"
            }`}>
            {props.club?.nameAr ?? props.name}
            {props.highlight && (
              <span className="ms-1.5 inline-block rounded-full bg-[var(--accent)] px-1.5 py-px align-middle text-[9px] font-extrabold text-[var(--on-accent)]">
                فريقك
              </span>
            )}
          </span>
          {props.form && props.form.length > 0 && (
            <span
              className="mt-1 flex gap-[3px]"
              aria-label={`آخر نتائج: ${props.form
                .map((r) => (r === "W" ? "فوز" : r === "D" ? "تعادل" : "خسارة"))
                .join("، ")}`}>
              {props.form.map((r, j) => (
                <span
                  key={j}
                  aria-hidden
                  className="h-2 w-2 rounded-full ring-1 ring-black/30"
                  style={{
                    background:
                      r === "W" ? "#f5c542" : r === "D" ? "#7d94bd" : "#ef4444",
                  }}
                />
              ))}
            </span>
          )}
        </span>
      </span>
      <span className="text-[#c9d8f2]">{props.played}</span>
      <span className="text-[#c9d8f2]">{props.won}</span>
      <span className="text-[#c9d8f2]">{props.drawn}</span>
      <span className="text-[#c9d8f2]">{props.lost}</span>
      <span className="text-[#c9d8f2]">
        {props.gd > 0 ? `+${props.gd}` : props.gd}
      </span>
      <span
        className={`font-display rounded-md py-0.5 text-base font-extrabold ${
          props.highlight
            ? "bg-[var(--accent)] text-[var(--on-accent)]"
            : "bg-white/[0.06] text-[var(--gold)]"
        }`}>
        {props.points}
      </span>
    </div>
  );
}

function StandingsLegendItem(props: {
  kind: Exclude<StandingsZoneKind, null>;
  children: ReactNode;
}) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        aria-hidden
        className="h-3.5 w-[5px] shrink-0 rounded-full"
        style={{ background: STANDINGS_ZONE_COLOR[props.kind] }}
      />
      <span>{props.children}</span>
    </span>
  );
}

/** League standings table with qualification / promotion / relegation zones. */
function LeagueTableView(props: {
  rows: ReturnType<typeof leagueTable>;
  leagueId: string;
  highlightClubId?: string | null;
  title?: string;
  subtitle?: string;
}) {
  const country = countryOf(props.leagueId);
  const league = LEAGUES.find((l) => l.id === props.leagueId);
  const total = props.rows.length;
  const formatInfo = leagueFormatInfo(props.leagueId);
  const leagueClubCount = league?.clubs.length ?? total;
  // A conference/zone table: positions are inside the zone, so continental
  // and relegation bands (which use overall positions) do not apply; the
  // playoff spots do.
  const zoneView = formatInfo.format === "zones" && total < leagueClubCount;
  const continental = (country?.competitions ?? []).filter(
    (c) => c.kind === "continental",
  );
  // The first continental competition is the top one (gold strip); any other
  // continental tournament gets the blue strip.
  const topContinentalId = continental[0]?.id;

  const zoneOf = (pos: number) =>
    zoneView
      ? undefined
      : continental.find(
          (c) =>
            c.qualifyFrom !== undefined && c.qualifyTo !== undefined
            && pos >= c.qualifyFrom && pos <= c.qualifyTo,
        );
  const kindOf = (pos: number): StandingsZoneKind => {
    if (zoneView) {
      return formatInfo.playoffSpots !== undefined
        && pos <= formatInfo.playoffSpots
        ? "gold"
        : null;
    }
    if (country && pos >= country.relegationFrom) return "red";
    if (country?.upperLeagueId && country.swapSpots && pos <= country.swapSpots) {
      return "gold";
    }
    const zone = zoneOf(pos);
    if (zone) return zone.id === topContinentalId ? "gold" : "blue";
    return null;
  };
  const kinds = props.rows.map((_, i) => kindOf(i + 1));

  const legend = zoneView && formatInfo.playoffSpots ? (
    <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-[#24406e] bg-[#071633] px-3 py-2 text-[11px] text-[var(--dim)]">
      <StandingsLegendItem kind="gold">
        <b className="text-[var(--gold)]">1-{formatInfo.playoffSpots}</b>{" "}
        {formatInfo.playoffName ?? "ملحق اللقب"}
      </StandingsLegendItem>
    </div>
  ) : country && !zoneView ? (
    <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-[#24406e] bg-[#071633] px-3 py-2 text-[11px] text-[var(--dim)]">
      {country.upperLeagueId && country.swapSpots && (
        <StandingsLegendItem kind="gold">
          <b className="text-[var(--gold)]">1-{country.swapSpots}</b> صعود
        </StandingsLegendItem>
      )}
      {continental.map((c) => (
        <StandingsLegendItem
          key={c.id}
          kind={c.id === topContinentalId ? "gold" : "blue"}>
          <b
            style={{
              color:
                STANDINGS_ZONE_COLOR[
                  c.id === topContinentalId ? "gold" : "blue"
                ],
            }}>
            {c.qualifyFrom === c.qualifyTo
              ? c.qualifyFrom
              : `${c.qualifyFrom}-${c.qualifyTo}`}
          </b>{" "}
          {c.nameAr}
        </StandingsLegendItem>
      ))}
      {country.relegationFrom <= total && (
        <StandingsLegendItem kind="red">
          <b className="text-[var(--danger)]">
            {country.relegationFrom}-{total}
          </b>{" "}
          هبوط
        </StandingsLegendItem>
      )}
    </div>
  ) : undefined;

  return (
    <StandingsShell
      title={props.title ?? league?.nameAr ?? "الترتيب"}
      subtitle={props.subtitle ?? `${total} فريق`}
      legend={legend}>
      {props.rows.map((row, i) => {
        const pos = i + 1;
        const zone = zoneOf(pos);
        const kind = kinds[i] ?? null;
        const promoting =
          !zoneView
          && Boolean(
            country?.upperLeagueId && country.swapSpots
            && pos <= country.swapSpots,
          );
        const relegating =
          !zoneView && country ? pos >= country.relegationFrom : false;
        return (
          <StandingsRow
            key={row.club.id}
            pos={pos}
            club={row.club}
            played={row.played}
            won={row.won}
            drawn={row.drawn}
            lost={row.lost}
            gd={row.gd}
            points={row.points}
            form={row.form}
            zoneKind={kind}
            zoneEnd={kind !== null && kinds[i + 1] !== kind}
            highlight={row.club.id === props.highlightClubId}
            striped={i % 2 === 1}
            zoneTitle={
              zone
                ? `مركز مؤهل لـ${zone.nameAr}`
                : kind === "gold" && zoneView
                  ? `مركز مؤهل لـ${formatInfo.playoffName ?? "الملحق"}`
                  : promoting
                    ? "مركز صعود"
                    : relegating
                      ? "مركز هبوط"
                      : undefined
            }
          />
        );
      })}
    </StandingsShell>
  );
}

/** Extension request buttons, gated by the realistic contract rules. */
function RenewalControls(props: {
  contract: NonNullable<CareerState["contract"]>;
  seasonYear: number;
  currentRound: number;
  onRequestRenewal: (seasons: number) => void;
  solid?: boolean;
}) {
  const blocked = renewalBlockReason(
    props.contract, props.seasonYear, props.currentRound,
  );
  if (blocked) {
    return (
      <p className="mt-2 rounded-xl border border-dashed border-[var(--border)] px-3 py-2 text-sm text-[var(--dim)]">
        {blocked}
      </p>
    );
  }
  return (
    <div className="mt-2 grid grid-cols-3 gap-2">
      {[1, 2, 3].map((n) => {
        const tooLong = props.contract.seasonsLeft + n > MAX_CONTRACT_SEASONS;
        return (
          <button key={n} type="button" disabled={tooLong}
            onClick={() => props.onRequestRenewal(n)}
            aria-label={tooLong
              ? `تمديد ${n} مواسم يتجاوز أقصى مدة عقد (${MAX_CONTRACT_SEASONS} مواسم)`
              : `طلب تجديد العقد ${n} ${n === 1 ? "موسم إضافي" : "مواسم إضافية"}`}
            className={props.solid
              ? "rounded-xl bg-[var(--gold)] py-2.5 font-bold text-black disabled:opacity-35"
              : "rounded-xl border border-[var(--gold)] py-2 text-sm font-bold text-[var(--gold)] disabled:opacity-35"}>
            اطلب +{n === 1 ? "موسم" : n === 2 ? "موسمين" : "3 مواسم"}
          </button>
        );
      })}
    </div>
  );
}

function SeasonScreen(props: {
  season: SeasonState | null;
  myClub: Club | null;
  career: CareerState;
  resolveClub: (id: string | null | undefined) => Club | null;
  clubsOfLeague: (leagueId: string) => Club[];
  onBack: () => void;
  onCountries: () => void;
  onClub: () => void;
  onNextSeason: () => void;
  onPlayCup: (compId: string) => void;
  onSimulateCup: (compId: string) => void;
  dueCup: CupRun | null;
  onRequestRenewal: (seasons: number) => void;
  onAcceptRenewal: (seasons: number) => void;
  onDeclineRenewal: () => void;
  onNotifications: () => void;
  onPress: () => void;
  onStartSeason: (club: Club) => void;
  onPlayMatch: () => void;
  onSimulateRound: () => void;
  onDeleteSeason: () => void;
  onTactics: () => void;
  onOpenManagerOffer: (offerId: string) => void;
  onTrain: (styleId: TrainingStyleId) => void;
  onSkipTraining: (days: number) => void;
  onUpgradePlayer: (club: Club, player: Player) => void;
}) {
  const { season } = props;
  const [tab, setTab] = useState<"table" | "fixtures" | "scorers" | "team">("table");
  const [tableLeagueId, setTableLeagueId] = useState<string | null>(null);
  const [fixtureRound, setFixtureRound] = useState(1);
  const [myOnly, setMyOnly] = useState(true);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const currentRound = season?.currentRound ?? 1;
  useEffect(() => {
    // Land on the round that just finished (or round 1 at the start).
    setFixtureRound(currentRound > 1 ? currentRound - 1 : 1);
    setConfirmDelete(false);
  }, [currentRound]);

  if (!season) {
    return (
      <main className="mx-auto max-w-3xl px-4 pb-28">
        <header className="flex items-center gap-3 pt-6">
          <button type="button" onClick={props.onBack} aria-label="رجوع"
            className="shrink-0 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1">
            → رجوع
          </button>
          <h2 className="font-display text-2xl font-bold">مسيرتك التدريبية</h2>
        </header>
        <p className="mt-3 text-[var(--dim)]">
          اختر بلداً ونادياً ووقع عقدك: موسم كامل ذهاب وإياب بتواريخ
          حقيقية، فترات انتقالات صيفية وشتوية، مهام من الإدارة بمكافآت وخصومات،
          ومنشآت تطور لاعبيك. تقدمك بيتحفظ تلقائياً وتقدر تكمل في أي وقت.
        </p>
        <button type="button" onClick={props.onCountries}
          className="font-display mt-4 w-full rounded-2xl bg-[var(--accent)] py-3.5 text-lg font-extrabold text-[var(--on-accent)]">
          🌍 اختر البلد والنادي ووقع العقد
        </button>
        <h3 className="font-display mt-6 mb-3 text-lg font-bold text-[var(--accent)]">
          أو اختر نادياً مصرياً مباشرة
        </h3>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {props.clubsOfLeague("egypt").map((club) => (
            <button
              key={club.id}
              type="button"
              onClick={() => props.onStartSeason(club)}
              aria-label={`التفاوض على عقد مع ${club.nameAr}`}
              className="flex items-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 text-right"
            >
              <Shield club={club} size={38} />
              <span className="min-w-0">
                <span className="block text-[15px] font-bold leading-tight">{club.nameAr}</span>
                <Stars tier={club.tier} />
              </span>
            </button>
          ))}
        </div>
      </main>
    );
  }

  const club = props.resolveClub(season.myClubId) ?? props.myClub;
  const leagueName = LEAGUES.find((l) => l.id === season.leagueId)?.nameAr ?? "الدوري";
  const country = countryOf(season.leagueId);
  const cal = seasonCalendar(props.career.seasonYear, season.totalRounds);
  const contract = props.career.contract;
  const table = leagueTable(season);
  const myRow = table.find((r) => r.club.id === season.myClubId);
  const position = myPosition(season);
  const finished = seasonFinished(season);
  const fixture = finished ? null : myFixture(season);
  const fixtureHome = fixture ? clubById(fixture.homeId) : null;
  const fixtureAway = fixture ? clubById(fixture.awayId) : null;
  const myUnavailable = season.unavailable[season.myClubId] ?? {};
  const unavailableList = Object.entries(myUnavailable);
  const scorers = topScorers(season, 15);
  const teamRows = (club?.players ?? [])
    .map((player) => {
      const s = season.stats[`${season.myClubId}|${player.name}`];
      return {
        player,
        goals: s?.goals ?? 0,
        yellows: s?.yellows ?? 0,
        reds: s?.reds ?? 0,
      };
    })
    .sort((a, b) => b.goals - a.goals || b.player.rating - a.player.rating);
  const shownFixtures = roundFixtures(season, fixtureRound);
  const schedule = buildSchedule(season, props.career);
  const champion = finished ? table[0] : undefined;

  return (
    <main className="mx-auto max-w-3xl px-4 pb-28">
      <header className="flex items-center gap-3 pt-6">
        <button type="button" onClick={props.onBack} aria-label="رجوع للرئيسية"
          className="shrink-0 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1">
          → رجوع
        </button>
        {club && <Shield club={club} size={42} />}
        <div className="min-w-0">
          <h2 className="font-display text-2xl font-bold leading-tight">{leagueName}</h2>
          <p className="text-sm text-[var(--dim)]">
            {club?.nameAr} · المركز {position} · {myRow?.points ?? 0} نقطة
            {finished ? " · انتهى الموسم" : ` · الجولة ${season.currentRound} من ${season.totalRounds}`}
          </p>
          <p className="text-xs text-[var(--dim)]">
            موسم {seasonLabel(props.career.seasonYear)} · من {fmtDate(cal.start)} إلى {fmtDate(cal.end)}
            {contract ? ` · عقدك: باقي ${contract.seasonsLeft} ${contract.seasonsLeft === 1 ? "موسم" : "مواسم"}` : ""}
          </p>
        </div>
      </header>

      <div className="mt-3 h-2 overflow-hidden rounded-full bg-[var(--surface)]" aria-hidden>
        <div className="h-full bg-[var(--gold)] transition-all"
          style={{ width: `${Math.min(100, ((season.currentRound - 1) / season.totalRounds) * 100)}%` }} />
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" onClick={props.onNotifications}
          aria-label="الإشعارات"
          className="relative rounded-xl border border-[var(--border)] bg-[var(--surface)] py-2 font-bold">
          🔔 الإشعارات
          {props.career.notifications.some((n) => !n.read) && (
            <span aria-hidden className="font-display absolute left-2.5 top-1.5 rounded-full bg-[var(--danger)] px-1.5 text-[11px] font-extrabold text-white">
              {props.career.notifications.filter((n) => !n.read).length}
            </span>
          )}
        </button>
        <button type="button" onClick={props.onPress}
          aria-label="الصحافة"
          className="relative rounded-xl border border-[var(--border)] bg-[var(--surface)] py-2 font-bold">
          📰 الصحافة
          {props.career.pressConference && (
            <span aria-hidden className="absolute left-2.5 top-1.5 rounded-full bg-[var(--gold)] px-1.5 text-[11px] font-extrabold text-black">
              مؤتمر!
            </span>
          )}
        </button>
      </div>

      <ManagerOfferCards career={props.career} resolveClub={props.resolveClub}
        onOpen={props.onOpenManagerOffer} />

      {!finished && !contract && (
        <section className="mt-4 rounded-3xl border border-[var(--gold)] bg-[var(--surface)] p-4"
          aria-label="أنت بدون نادٍ في منتصف الموسم">
          <div className="font-display text-lg font-extrabold">أنت بدون نادٍ.. والموسم مكمل!</div>
          <p className="mt-1 text-sm text-[var(--dim)]">
            الموسم وصل للجولة {season.currentRound} والنتائج والترتيب زي ما هما.
            وقع مع نادٍ جديد وهتكمل معاه نفس الموسم من نفس الجولة، مش من الأول.
          </p>
          <button type="button" onClick={props.onCountries}
            className="font-display mt-3 w-full rounded-xl bg-[var(--gold)] py-3 font-extrabold text-black">
            اختر ناديك الجديد وكمل الموسم
          </button>
        </section>
      )}

      {finished && champion && (
        <section className="mt-4 rounded-3xl border border-[var(--gold)] bg-[var(--surface)] p-5 text-center"
          aria-label="بطل الدوري">
          <div className="text-4xl" aria-hidden>🏆</div>
          <div className="font-display mt-1 text-2xl font-extrabold">
            {champion.club.id === season.myClubId
              ? "مبروك يا كابتن! أنت بطل الدوري!"
              : `بطل الدوري: ${champion.club.nameAr}`}
          </div>
          <p className="mt-1 text-sm text-[var(--dim)]">
            {club?.nameAr} أنهى الموسم في المركز {position} بـ{myRow?.points ?? 0} نقطة
            {scorers[0] ? ` · هداف الدوري: ${scorers[0].name} (${scorers[0].goals} هدف)` : ""}
          </p>
          {contract ? (
            <>
              <button type="button" onClick={props.onNextSeason}
                disabled={props.dueCup?.format === "cwc"}
                className="font-display mt-3 w-full rounded-xl bg-[var(--gold)] px-5 py-3 font-extrabold text-black disabled:opacity-40">
                {props.dueCup?.format === "cwc"
                  ? `خلص كأس العالم للأندية الأول (${cwcWindowLabel(props.career.seasonYear)})`
                  : `ابدأ موسم ${seasonLabel(props.career.seasonYear + 1)} مع ${club?.nameAr}`}
              </button>
            </>
          ) : props.career.renewal ? (
            <div className="mt-3 rounded-2xl border border-[var(--gold)] bg-[var(--bg)] p-3">
              <div className="font-display font-extrabold">
                ✍️ عقدك انتهى، لكن {club?.nameAr} عارض عليك التجديد!
              </div>
              <p className="mt-1 text-sm text-[var(--dim)]">
                أداؤك كان كويس ({props.career.renewal.performanceNote}).
                العرض: راتب {props.career.renewal.salaryCoins} كوين للموسم.
                جدد وكمل مع نفس النادي أو ارفض واختر وجهة جديدة.
              </p>
              <div className="mt-3 grid grid-cols-4 gap-2">
                {[1, 2, 3].map((n) => (
                  <button key={n} type="button" onClick={() => props.onAcceptRenewal(n)}
                    aria-label={`تجديد العقد لمدة ${n} ${n === 1 ? "موسم" : "مواسم"}`}
                    className="rounded-xl bg-[var(--gold)] py-2.5 font-bold text-black">
                    جدد {n === 1 ? "موسم" : n === 2 ? "موسمين" : "3 مواسم"}
                  </button>
                ))}
                <button type="button" onClick={props.onDeclineRenewal}
                  className="rounded-xl border border-[var(--border)] bg-[var(--surface)] py-2.5 font-bold">
                  ارفض
                </button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={props.onCountries}
              className="font-display mt-3 w-full rounded-xl bg-[var(--gold)] px-5 py-3 font-extrabold text-black">
              اختر ناديك الجديد ووقع عقداً
            </button>
          )}
          {props.career.awards.filter(
            (a) => a.seasonLabel === seasonLabel(props.career.seasonYear),
          ).length > 0 && (
            <div className="mt-3 rounded-2xl bg-[var(--bg)] p-3 text-right">
              <div className="font-display font-extrabold">🏅 جوائزك كمدرب هذا الموسم</div>
              <ul className="mt-1 space-y-1 text-sm">
                {props.career.awards
                  .filter((a) => a.seasonLabel === seasonLabel(props.career.seasonYear))
                  .slice(0, 6)
                  .map((a, i) => (
                    <li key={i}><b>{a.title}</b> · {a.detail}</li>
                  ))}
              </ul>
            </div>
          )}
          {club && expiringPlayers(club, props.career.seasonYear).length > 0 && (
            <div className="mt-3 rounded-2xl border border-[var(--danger)] bg-[var(--bg)] p-3">
              <p className="font-bold">
                📝 عقود {expiringPlayers(club, props.career.seasonYear).length} لاعبين انتهت بنهاية الموسم
              </p>
              <p className="mt-1 text-sm text-[var(--dim)]">
                {expiringPlayers(club, props.career.seasonYear).slice(0, 5)
                  .map((x) => x.name).join("، ")}
                {" "}· جدد لهم من إدارة النادي قبل بدء الموسم الجاي، وإلا هيمشوا مجاناً.
              </p>
              <button type="button" onClick={props.onClub}
                className="mt-2 w-full rounded-xl bg-[var(--danger)] py-2.5 font-bold text-white">
                افتح عقود اللاعبين وجدد
              </button>
            </div>
          )}
          {props.career.qualified.length > 0 && contract && props.career.qualifiedClubId === season.myClubId && (
            <p className="mt-2 text-sm font-bold text-[var(--accent)]">
              الموسم الجاي هتلعب: {props.career.qualified
                .map((id) => country?.competitions.find((c) => c.id === id)?.nameAr ?? id)
                .join(" و")} 🏆
            </p>
          )}
        </section>
      )}

      {contract && club && (props.dueCup || fixture) && (() => {
        const daysLeft = Math.max(0, Math.min(TRAINING_DAYS_PER_MATCH,
          props.career.trainingDaysLeft ?? TRAINING_DAYS_PER_MATCH));
        const boost = Math.round((props.career.trainingBoost ?? 0) * 10) / 10;
        const fitnessValues = club.players.map((p) => p.fitness ?? 100);
        const avgFitness = fitnessValues.length > 0
          ? Math.round(fitnessValues.reduce((a, b) => a + b, 0) / fitnessValues.length)
          : 100;
        const tiredCount = fitnessValues.filter((v) => v < 70).length;
        return (
          <section className="mt-4 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4"
            aria-label="أيام التدريب قبل المباراة القادمة">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-lg font-extrabold">
                🏋️ أيام التدريب قبل الماتش
              </h3>
              <div className="flex items-center gap-1.5" aria-label={`باقي ${daysLeft} من ${TRAINING_DAYS_PER_MATCH} أيام تدريب`}>
                {Array.from({ length: TRAINING_DAYS_PER_MATCH }, (_, i) => (
                  <span key={i} aria-hidden
                    className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-extrabold ${
                      i < TRAINING_DAYS_PER_MATCH - daysLeft
                        ? "bg-[var(--accent)] text-[var(--on-accent)]"
                        : "border border-[var(--border)] text-[var(--dim)]"}`}>
                    {i < TRAINING_DAYS_PER_MATCH - daysLeft ? "✓" : i + 1}
                  </span>
                ))}
              </div>
            </div>
            <p className="mt-1 text-sm text-[var(--dim)]">
              بين كل ماتش والتاني {TRAINING_DAYS_PER_MATCH} أيام: اختر أسلوب تدريب كل يوم،
              أو تخطى يوم بيوم أو الأيام كلها مع بعض.
              {" "}متوسط لياقة فريقك <b className="text-[var(--text)]">🔋 {avgFitness}%</b>
              {tiredCount > 0 ? ` · ${tiredCount} لاعبين مجهدين تحت 70%` : ""}
              {boost > 0 ? <> · جاهزية الماتش <b className="text-[var(--gold)]">+{boost}%</b></> : ""}
            </p>
            {daysLeft > 0 ? (
              <>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  {TRAINING_STYLES.map((style) => (
                    <button key={style.id} type="button"
                      onClick={() => props.onTrain(style.id)}
                      aria-label={`يوم تدريب بأسلوب ${style.name}: ${style.desc}`}
                      className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-3 text-right">
                      <span className="font-display block text-base font-extrabold">
                        <span aria-hidden>{style.icon}</span> {style.name}
                      </span>
                      <span className="mt-0.5 block text-xs leading-snug text-[var(--dim)]">
                        {style.desc}
                      </span>
                      <span className="mt-1.5 block text-xs font-bold text-[var(--gold)]">
                        {style.fitnessFlat >= 0
                          ? `🔋 لياقة +${style.fitnessFlat} وأكتر للمجهدين`
                          : `🔋 لياقة ${style.fitnessFlat}`}
                        {" · "}جاهزية +{style.boost}%
                      </span>
                    </button>
                  ))}
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => props.onSkipTraining(1)}
                    aria-label="تخطي يوم تدريب واحد للراحة الطبيعية"
                    className="rounded-xl border border-dashed border-[var(--border)] py-2.5 font-bold text-[var(--dim)]">
                    ⏭️ تخطي اليوم
                  </button>
                  <button type="button" onClick={() => props.onSkipTraining(daysLeft)}
                    disabled={daysLeft <= 1}
                    aria-label={`تخطي أيام التدريب كلها (${daysLeft} أيام) للراحة الطبيعية`}
                    className="rounded-xl border border-dashed border-[var(--border)] py-2.5 font-bold text-[var(--dim)] disabled:opacity-40">
                    ⏩ تخطي الأيام كلها ({daysLeft})
                  </button>
                </div>
              </>
            ) : (
              <p className="mt-2 rounded-xl bg-[var(--bg)] px-3 py-2 text-center font-bold">
                ✅ خلصت أيام التدريب — فريقك جاهز للماتش
                {boost > 0 ? ` بجهزية +${boost}%` : ""} ومتوسط لياقة {avgFitness}%
              </p>
            )}
          </section>
        );
      })()}

      {props.dueCup && club && (() => {
        const run = props.dueCup;
        const opp = props.resolveClub(run.opponentId);
        if (!opp) return null;
        const homeClub = run.venue === "home" ? club : opp;
        const awayClub = run.venue === "home" ? opp : club;
        const kind = run.format ? nextMatchKind(run) : null;
        const summer = run.format === "cwc" || run.format === "playoffs";
        return (
          <section className="mt-4 rounded-3xl border border-[var(--gold)] bg-[var(--surface)] p-4"
            aria-label="مباراة الكأس القادمة في جدولك">
            <div className="text-center text-sm font-bold text-[var(--gold)]">
              {run.compId === "cwc" ? "🌍" : "🏆"} {run.nameAr} · {kind?.label ?? cupStageLabel(run)}
              {run.format === "cwc"
                ? ` · ${fmtDate(cwcMatchDate(props.career.seasonYear, nextFixture(run)?.md ?? 1))} · بطولة الصيف ${cwcWindowLabel(props.career.seasonYear)}`
                : summer
                  ? ` · صيف ${props.career.seasonYear + 1}`
                  : ` · ${fmtDate(cupDate(props.career.seasonYear, run.scheduledRound))}`}
              {" · "}{run.venue === "home" ? "على ملعبك" : "خارج ملعبك"}
            </div>
            <div className="mt-3 flex items-center justify-between gap-2">
              <TeamBadge club={homeClub} align="start" />
              <div className="font-display text-2xl font-extrabold text-[var(--dim)]">ضد</div>
              <TeamBadge club={awayClub} align="end" />
            </div>
            {kind?.aggregateFirstLeg && (
              <p className="mt-2 text-center font-bold text-[var(--gold)]">
                نتيجة الذهاب: {homeClub.nameAr} {kind.aggregateFirstLeg.home}
                {" - "}{kind.aggregateFirstLeg.away} {awayClub.nameAr}
                {" · "}المجموع هو اللي بيحسم التأهل
              </p>
            )}
            <p className="mt-2 text-center text-sm text-[var(--dim)]">
              {kind && !kind.decider
                ? "مباراة يمكن تنتهي بالتعادل: النقاط والمجموع بيفرقوا في مشوارك بالبطولة."
                : "مباراة حاسمة: التعادل في المجموع يروح لوقت إضافي (15+15) ثم ركلات ترجيح."}
              {run.format === "cwc"
                ? ` بطولة محددة الوقت في الصيف (${cwcWindowLabel(props.career.seasonYear)}): ماتشاتها ورا بعض لحد النهائي، ومش متوزعة مع جدول الموسم. خلصها الأول وبعدين ابدأ الموسم الجديد.`
                : summer
                  ? " بطولة الصيف بعد نهاية الدوري — العبها قبل بدء الموسم الجديد."
                  : finished
                  ? " آخر مباريات الموسم قبل بدء الموسم الجديد."
                  : ` تتلعب قبل مباراة الجولة ${season.currentRound} في الدوري.`}
            </p>
            <button type="button" onClick={() => props.onPlayCup(run.compId)}
              className="font-display mt-3 w-full rounded-2xl bg-[var(--gold)] py-3.5 text-xl font-extrabold text-black">
              العب مباراة {run.nameAr}
            </button>
            <button type="button" onClick={() => props.onSimulateCup(run.compId)}
              className="mt-2 w-full rounded-xl border border-dashed border-[var(--border)] py-2 font-bold text-[var(--dim)]">
              حاكي مباراة الكأس بدون لعب (بدون كوين)
            </button>
          </section>
        );
      })()}

      {(() => {
        const cwc = props.career.cupRuns.find(
          (r) => r.compId === "cwc" && r.seasonYear === props.career.seasonYear && r.clubId === season.myClubId);
        if (!cwc) return null;
        const champion = cwc.championId ? props.resolveClub(cwc.championId) : null;
        return (
          <section className="mt-4 rounded-3xl border border-[var(--gold)]/70 bg-[var(--surface)] p-4"
            aria-label="كأس العالم للأندية: فترة البطولة الصيفية">
            <div className="font-display text-lg font-extrabold">
              🌍 كأس العالم للأندية · {cwcWindowLabel(props.career.seasonYear)}
            </div>
            <p className="mt-1 text-sm text-[var(--dim)]">
              بطولة صيفية بوقت محدد بعد نهاية الدوري: تبدأ وتخلص وماتشاتها
              ورا بعض في فترة البطولة، مش متوزعة مع جدول الموسم زي باقي البطولات.
              {cwc.status === "won"
                ? " وأنت بطلها يا كابتن! 🏆"
                : cwc.status === "out"
                  ? champion
                    ? ` البطل: ${champion.nameAr}.`
                    : " خرجت من البطولة هذا الصيف."
                  : " ماتشاتك الجاية فيها تحت، ورا بعض لحد النهائي."}
            </p>
            <ol className="mt-2 grid grid-cols-2 gap-1.5 text-[13px] sm:grid-cols-4">
              {CWC_STAGE_LABELS.map((label, i) => (
                <li key={label} className="rounded-xl bg-[var(--bg)] px-2.5 py-1.5">
                  <span className="block font-bold">{label}</span>
                  <span className="text-[var(--dim)]">
                    {fmtDate(cwcMatchDate(props.career.seasonYear, i + 1))}
                  </span>
                </li>
              ))}
            </ol>
            {(cwc.results ?? []).length > 0 && (
              <ul className="mt-2 space-y-1 text-sm">
                {(cwc.results ?? []).map((result, ri) => {
                  const opp = props.resolveClub(result.opponentId);
                  return (
                    <li key={ri} className="flex items-center gap-2 rounded-xl bg-[var(--bg)] px-3 py-1.5">
                      <span className="font-bold">{result.label ?? ""}</span>
                      <span className="flex-1 truncate">
                        ضد {opp?.nameAr ?? ""} · {result.venue === "home" ? "على ملعبك" : "خارج ملعبك"}
                      </span>
                      <span className="font-display font-extrabold">
                        {result.homeGoals} - {result.awayGoals}
                        {result.shootout ? ` (ترجيح ${result.shootout})` : ""}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })()}

      {!finished && fixture && fixtureHome && fixtureAway && (
        <section className="mt-4 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4"
          aria-label="مباراتك القادمة">
          <div className="text-center text-sm font-bold text-[var(--gold)]">
            الجولة {fixture.round} · {fmtDate(roundDate(props.career.seasonYear, fixture.round))}
            {" · "}{fixture.homeId === season.myClubId ? "على ملعبك" : "خارج ملعبك"}
          </div>
          <div className="mt-3 flex items-center justify-between gap-2">
            <TeamBadge club={fixtureHome} align="start" />
            <div className="font-display text-2xl font-extrabold text-[var(--dim)]">ضد</div>
            <TeamBadge club={fixtureAway} align="end" />
          </div>
          {derbyOf(fixtureHome.id, fixtureAway.id) && (
            <p className="mt-3 rounded-xl border border-[var(--danger)] bg-[var(--bg)] px-3 py-2 text-center font-bold">
              🔥 {derbyOf(fixtureHome.id, fixtureAway.id)}!
              الجمهور والصحافة والإدارة مركزين معاك: الفوز شعبية وروح، والخسارة غضب ووجع.
            </p>
          )}
          {unavailableList.length > 0 && (
            <div className="mt-3 rounded-xl bg-[var(--bg)] px-3 py-2 text-sm">
              <span className="font-bold text-[var(--danger)]">غيابات فريقك: </span>
              {unavailableList.map(([name, info], i) => (
                <span key={name}>
                  <bdi dir="ltr" className="font-bold">{name}</bdi>
                  {" "}({info.note}{info.roundsLeft > 1 ? ` · يعود بعد ${info.roundsLeft} جولات` : ""})
                  {i < unavailableList.length - 1 ? " · " : ""}
                </span>
              ))}
            </div>
          )}
          <button type="button" onClick={props.onPlayMatch}
            disabled={Boolean(props.dueCup) || !contract}
            className="font-display mt-3 w-full rounded-2xl bg-[var(--accent)] py-3.5 text-xl font-extrabold text-[var(--on-accent)] disabled:opacity-40">
            {props.dueCup
              ? `العب مباراة الكأس الأول، بعدين الجولة ${fixture.round}`
              : !contract
                ? "وقع مع نادٍ جديد لتكمل الموسم"
                : `العب مباراة الجولة ${fixture.round}`}
          </button>
          <button type="button" onClick={props.onSimulateRound}
            disabled={!contract}
            className="mt-2 w-full rounded-xl border border-dashed border-[var(--border)] py-2 font-bold text-[var(--dim)] disabled:opacity-40">
            {props.dueCup ? "حاكي مباراة الكأس بدون لعب (بدون كوين)" : "حاكي الجولة كلها بدون لعب (بدون كوين)"}
          </button>
        </section>
      )}

      {(() => {
        const lastFive = season.fixtures
          .filter((f) => f.played
            && (f.homeId === season.myClubId || f.awayId === season.myClubId))
          .sort((a, b) => b.round - a.round)
          .slice(0, 5);
        return (
          <section className="mt-4 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4"
            aria-label="نتائج آخر خمس مباريات">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display font-bold">نتائج آخر خمس ماتشات</h3>
              <button type="button" onClick={props.onTactics}
                aria-label="افتح خانة التكتيك لتجهيز التشكيلة وخطة اللعب"
                className="rounded-full border border-[var(--accent)] px-3 py-1 text-sm font-bold text-[var(--accent)]">
                🎯 التشكيلة والتكتيك
              </button>
            </div>
            {lastFive.length === 0 ? (
              <p className="mt-2 text-sm text-[var(--dim)]">
                لسه ما لعبتش ماتشات في الدوري. أول نتيجة هتظهر هنا.
              </p>
            ) : (
              <ol className="mt-2 space-y-1.5">
                {lastFive.map((f) => {
                  const home = clubById(f.homeId);
                  const away = clubById(f.awayId);
                  const mineHome = f.homeId === season.myClubId;
                  const gf = mineHome ? f.homeGoals : f.awayGoals;
                  const ga = mineHome ? f.awayGoals : f.homeGoals;
                  const result = gf > ga ? "فوز" : gf < ga ? "خسارة" : "تعادل";
                  return (
                    <li key={`${f.round}-${f.homeId}-${f.awayId}`}
                      className="flex items-center gap-2 rounded-xl bg-[var(--bg)] px-3 py-2">
                      <span aria-hidden className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-extrabold ${
                        result === "فوز" ? "bg-[var(--accent)] text-[var(--on-accent)]"
                        : result === "خسارة" ? "bg-[var(--danger)] text-white"
                        : "bg-[var(--surface2)] text-[var(--dim)]"}`}>
                        {result === "فوز" ? "ف" : result === "خسارة" ? "خ" : "ت"}
                      </span>
                      <span className="min-w-0 flex-1 truncate font-bold">
                        {home?.nameAr} {f.homeGoals} - {f.awayGoals} {away?.nameAr}
                      </span>
                      <span className="shrink-0 text-xs text-[var(--dim)]">
                        {result} · الجولة {f.round}
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        );
      })()}

      {contract && club && (
        <section className="mt-4 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4"
          aria-label="عقدك ومهام الإدارة">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display font-bold">مهام الإدارة هذا الموسم</h3>
            <button type="button" onClick={props.onClub}
              className="rounded-full border border-[var(--accent)] px-3 py-1 text-sm font-bold text-[var(--accent)]">
              إدارة النادي والانتقالات
            </button>
          </div>
          <ul className="mt-2 space-y-1 text-sm">
            {contract.objectives.map((obj) => {
              const current = obj.type === "position" ? position
                : obj.type === "points" ? (myRow?.points ?? 0)
                : obj.type === "goals" ? (myRow?.gf ?? 0)
                : (myRow?.won ?? 0);
              const metNow = objectiveMet(obj, {
                position, points: myRow?.points ?? 0,
                goalsFor: myRow?.gf ?? 0, wins: myRow?.won ?? 0,
              });
              return (
                <li key={obj.id} className="flex items-center justify-between gap-2">
                  <span>{metNow ? "✅" : "🎯"} {obj.label}</span>
                  <span className="text-[var(--dim)]">
                    حالياً {current} · مكافأة {obj.rewardCoins}🪙
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-xs text-[var(--dim)]">
            تحقيق 3 مهام أو أكثر: مكافأة إضافية {contract.bonusCoins} كوين.
            تحقيق مهمة واحدة أو أقل: خصم {contract.penaltyCoins} كوين،
            والموسم الكارثي ممكن يفسخ عقدك وينزل شعبيتك.
          </p>
          <div className="mt-3 rounded-2xl bg-[var(--bg)] p-3">
            <div className="text-sm font-bold">
              ✍️ طلب تجديد العقد
              <span className="font-normal text-[var(--dim)]">
                {" "}· باقي في عقدك {contract.seasonsLeft} {contract.seasonsLeft === 1 ? "موسم" : "مواسم"}
              </span>
            </div>
            <p className="mt-1 text-xs text-[var(--dim)]">
              لو أداؤك كويس مع النادي الإدارة هتوافق على التمديد وترفع راتبك 10%.
              التجديد بيتناقش لما يبقى في العقد موسمين أو أقل، وأقصى مدة عقد {MAX_CONTRACT_SEASONS} مواسم زي الواقع.
            </p>
            <RenewalControls contract={contract} seasonYear={props.career.seasonYear}
              currentRound={season.currentRound}
              onRequestRenewal={props.onRequestRenewal} />
          </div>
        </section>
      )}

      {!finished && club && country && (
        <CupCard
          career={props.career}
          country={country}
          club={club}
          onPlayCup={props.onPlayCup}
          resolveClub={props.resolveClub}
        />
      )}

      <div className="mt-7 grid grid-cols-4 gap-1.5" role="tablist" aria-label="أقسام البطولة">
        {([
          ["table", "الترتيب"], ["fixtures", "المباريات"],
          ["scorers", "الهدافون"], ["team", "فريقي"],
        ] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`rounded-xl px-2 py-2 font-bold ${
              tab === id
                ? "bg-[var(--accent)] text-[var(--on-accent)]"
                : "border border-[var(--border)] bg-[var(--surface)]"
            }`}>
            {label}
          </button>
        ))}
      </div>

      {tab === "table" && (() => {
        const shownLeagueId = tableLeagueId ?? season.leagueId;
        const isMine = shownLeagueId === season.leagueId;
        const roundsPlayed = Math.round(
          ((season.currentRound - 1) / season.totalRounds)
          * leagueRounds(shownLeagueId),
        );
        const rows = isMine
          ? table
          : simulatedTable(
            props.clubsOfLeague(shownLeagueId), roundsPlayed,
            `${props.career.seasonYear}|${shownLeagueId}`,
          );
        const formatInfo = leagueFormatInfo(shownLeagueId);
        const zoneIds = formatInfo.format === "zones"
          ? Object.keys(formatInfo.zoneLabels ?? {})
          : [];
        return (
          <>
            <div className="mt-3">
              <ContinentLeaguePicker
                leagueId={shownLeagueId}
                onPick={setTableLeagueId}
                label="اختيار الدوري لعرض ترتيبه"
                collapsedByDefault
                managerLeagueId={season.leagueId}
              />
            </div>
            {!isMine && (
              <p className="mt-2 text-xs text-[var(--dim)]">
                ترتيب {LEAGUES.find((l) => l.id === shownLeagueId)?.nameAr} بعد
                {" "}{roundsPlayed} جولة، ماشي بالتوازي مع موسمك.
              </p>
            )}
            {zoneIds.length > 0 ? (
              <>
                {zoneIds.map((zone) => (
                  <LeagueTableView
                    key={zone}
                    title={formatInfo.zoneLabels?.[zone] ?? zone}
                    subtitle={formatInfo.playoffSpots
                      ? `أول ${formatInfo.playoffSpots} إلى ${formatInfo.playoffName ?? "الملحق"}`
                      : undefined}
                    rows={isMine
                      ? zoneTable(season, zone)
                      : rows.filter((r) => r.club.zone === zone)}
                    leagueId={shownLeagueId}
                    highlightClubId={season.myClubId} />
                ))}
                <LeagueTableView rows={rows} leagueId={shownLeagueId}
                  title="الترتيب العام"
                  highlightClubId={season.myClubId} />
              </>
            ) : (
              <LeagueTableView rows={rows} leagueId={shownLeagueId}
                highlightClubId={season.myClubId} />
            )}
          </>
        );
      })()}

      {tab === "fixtures" && (
        <section className="mt-3" aria-label="جدول مباريات الموسم الموحد">
          <div className="grid grid-cols-2 gap-2" role="tablist" aria-label="نوع الجدول">
            <button type="button" role="tab" aria-selected={myOnly}
              onClick={() => setMyOnly(true)}
              className={`rounded-xl px-3 py-2.5 font-bold ${
                myOnly
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "border border-[var(--border)] bg-[var(--surface)]"
              }`}>
              🗓️ جدول فريقي الموحد
            </button>
            <button type="button" role="tab" aria-selected={!myOnly}
              onClick={() => setMyOnly(false)}
              className={`rounded-xl px-3 py-2.5 font-bold ${
                !myOnly
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "border border-[var(--border)] bg-[var(--surface)]"
              }`}>
              جولات الدوري
            </button>
          </div>
          {myOnly ? (
            <>
              <p className="mt-2 text-sm text-[var(--dim)]">
                كل مباريات {club?.nameAr} في الموسم بالترتيب: الدوري والكأس
                {props.career.cupRuns.some((r) => r.kind === "continental") ? " والبطولة القارية" : ""}
                {" "}في جدول واحد بتواريخها، زي جدول المباريات الحقيقي.
              </p>
              <ol className="mt-3 space-y-1.5">
                {schedule.map((entry) => {
                  const home = clubById(entry.homeId);
                  const away = entry.awayId ? clubById(entry.awayId) : null;
                  if (!home) return null;
                  return (
                    <li key={entry.key}
                      className={`rounded-xl border px-3 py-2 ${
                        entry.isNext
                          ? "border-[var(--gold)] bg-[var(--surface2)]"
                          : entry.kind !== "league"
                            ? "border-[var(--gold)]/60 bg-[var(--surface)]"
                            : "border-[var(--border)] bg-[var(--surface)]"
                      } ${entry.played ? "opacity-85" : ""}`}>
                      <div className="flex items-center gap-2 text-[11px] font-bold">
                        <span className={`rounded-md px-1.5 py-0.5 ${
                          entry.kind === "league"
                            ? "bg-[var(--bg)] text-[var(--accent)]"
                            : "bg-[var(--gold)] text-black"
                        }`}>
                          {entry.kind === "league" ? "🏟️" : entry.kind === "cup" ? "🏆" : "⭐"} {entry.compLabel}
                        </span>
                        <span className="text-[var(--dim)]">{fmtDate(entry.date)}</span>
                        {entry.isNext && (
                          <span className="rounded-md bg-[var(--accent)] px-1.5 py-0.5 text-[var(--on-accent)]">
                            المباراة القادمة
                          </span>
                        )}
                      </div>
                      <div className="mt-1.5 flex items-center gap-2">
                        <span className="flex min-w-0 flex-1 items-center gap-1.5">
                          <Shield club={home} size={22} />
                          <span className="truncate font-bold">{home.nameAr}</span>
                        </span>
                        {entry.played && !entry.scoreKnown ? (
                          <span className="shrink-0 text-lg" aria-label="انتهت البطولة">🏆</span>
                        ) : entry.played ? (
                          <span className="font-display shrink-0 text-lg font-extrabold">
                            {entry.homeGoals} - {entry.awayGoals}
                            {entry.shootout ? (
                              <span className="block text-center text-[10px] font-bold text-[var(--gold)]">
                                ترجيح {entry.shootout}
                              </span>
                            ) : null}
                          </span>
                        ) : (
                          <span className="shrink-0 text-sm text-[var(--dim)]">ضد</span>
                        )}
                        <span className="flex min-w-0 flex-1 items-center justify-end gap-1.5">
                          <span className="truncate font-bold">
                            {away ? away.nameAr : "يتحدد لاحقاً"}
                          </span>
                          {away && <Shield club={away} size={22} />}
                        </span>
                      </div>
                      {entry.scorersText && (
                        <div className="mt-1 text-xs text-[var(--dim)]">
                          {entry.played && entry.kind === "league" ? "⚽ " : ""}
                          <bdi>{entry.scorersText}</bdi>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            </>
          ) : (
            <>
              <div className="mt-3 flex items-center gap-2">
                <button type="button" disabled={fixtureRound <= 1}
                  onClick={() => setFixtureRound((r) => Math.max(1, r - 1))}
                  aria-label="الجولة السابقة"
                  className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-bold disabled:opacity-40">
                  →
                </button>
                <div className="font-display flex-1 text-center text-lg font-bold">
                  الجولة {fixtureRound} · {fmtDate(roundDate(props.career.seasonYear, fixtureRound))}
                </div>
                <button type="button" disabled={fixtureRound >= season.totalRounds}
                  onClick={() => setFixtureRound((r) => Math.min(season.totalRounds, r + 1))}
                  aria-label="الجولة التالية"
                  className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-bold disabled:opacity-40">
                  ←
                </button>
              </div>
              <ol className="mt-3 space-y-1.5">
                {shownFixtures.map((f, i) => {
                  const home = clubById(f.homeId);
                  const away = clubById(f.awayId);
                  if (!home || !away) return null;
                  const isMine = f.homeId === season.myClubId || f.awayId === season.myClubId;
                  return (
                    <li key={`${f.round}-${f.homeId}-${i}`}
                      className={`rounded-xl border px-3 py-2 ${
                        isMine
                          ? "border-[var(--accent)] bg-[var(--surface2)]"
                          : "border-[var(--border)] bg-[var(--surface)]"
                      }`}>
                      <div className="flex items-center gap-2">
                        <span className="flex min-w-0 flex-1 items-center gap-1.5">
                          <Shield club={home} size={22} />
                          <span className="truncate font-bold">{home.nameAr}</span>
                        </span>
                        {f.played ? (
                          <span className="font-display shrink-0 text-lg font-extrabold">
                            {f.homeGoals} - {f.awayGoals}
                          </span>
                        ) : (
                          <span className="shrink-0 text-sm text-[var(--dim)]">ضد</span>
                        )}
                        <span className="flex min-w-0 flex-1 items-center justify-end gap-1.5">
                          <span className="truncate font-bold">{away.nameAr}</span>
                          <Shield club={away} size={22} />
                        </span>
                      </div>
                      {f.played && f.scorers.length > 0 && (
                        <div className="mt-1 text-xs text-[var(--dim)]">
                          {f.scorers.map((sc, j) => (
                            <span key={j}>
                              ⚽ <bdi dir="ltr">{sc.name}</bdi> {sc.minute}'{sc.penalty ? " (جزاء)" : ""}
                              {j < f.scorers.length - 1 ? " · " : ""}
                            </span>
                          ))}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            </>
          )}
        </section>
      )}

      {tab === "scorers" && (
        <section className="mt-3 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)]"
          aria-label="هدافو الدوري">
          {scorers.length === 0 ? (
            <p className="p-5 text-center text-[var(--dim)]">
              لسه مفيش أهداف. العب أول جولة وابدأ سباق الهدافين!
            </p>
          ) : (
            scorers.map((s, i) => {
              const scorerClub = clubById(s.clubId);
              return (
                <div key={`${s.clubId}|${s.name}`}
                  className={`flex items-center gap-2.5 px-3 py-2 ${
                    s.clubId === season.myClubId ? "bg-[var(--surface2)]" : i % 2 === 1 ? "bg-[var(--bg)]/50" : ""
                  }`}>
                  <span className={`font-display w-7 text-center font-extrabold ${i === 0 ? "text-[var(--gold)]" : "text-[var(--dim)]"}`}>
                    {i + 1}
                  </span>
                  {scorerClub && <Shield club={scorerClub} size={24} />}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold"><bdi dir="ltr">{s.name}</bdi></span>
                    <span className="block text-xs text-[var(--dim)]">{scorerClub?.nameAr}</span>
                  </span>
                  <span className="font-display text-xl font-extrabold">{s.goals}</span>
                  <span className="text-xs text-[var(--dim)]">هدف</span>
                </div>
              );
            })
          )}
        </section>
      )}

      {tab === "team" && (
        <section className="mt-3" aria-label="إحصائيات فريقي في الموسم">
          {unavailableList.length > 0 && (
            <div className="mb-3 rounded-2xl border border-[var(--danger)] bg-[var(--surface)] p-3">
              <div className="font-bold text-[var(--danger)]">غيابات الجولة القادمة</div>
              {unavailableList.map(([name, info]) => (
                <div key={name} className="mt-1 text-sm">
                  <bdi dir="ltr" className="font-bold">{name}</bdi> · {info.note}
                  {info.roundsLeft > 1 ? ` · يعود بعد ${info.roundsLeft} جولات` : " · يعود الجولة اللي بعدها"}
                </div>
              ))}
            </div>
          )}
          <p className="mb-2 text-sm text-[var(--dim)]">
            رقّي أي لاعب من فريقك: كل ترقية +1 قوة، أول مرة بـ5 كوين
            وبتتضاعف مع كل مرة لنفس اللاعب. لكل لاعب حد أقصى حسب قوته
            الأصلية (اللي في حدود 70 آخره 85، والنجوم بس يوصلوا 99).
            معاك {props.career.coins} كوين.
          </p>
          <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
            <div className="grid grid-cols-[minmax(0,1fr)_2.6rem_2.6rem_2.6rem_4.6rem] border-b border-[var(--border)] px-3 py-2 text-center text-[11px] font-bold text-[var(--dim)]">
              <span className="text-right">اللاعب · القوة/الحد</span><span>أهداف</span><span>إنذارات</span><span>طرد</span><span>ترقية</span>
            </div>
            {teamRows.length === 0 ? (
              <p className="p-5 text-center text-[var(--dim)]">
                لسه مفيش إحصائيات لفريقك في الموسم.
              </p>
            ) : (
              teamRows.map((row, i) => {
                const pl = row.player;
                const cap = pl.upgradeCap ?? PLAYER_MAX_RATING;
                const cost = playerUpgradeCost(pl.upgrades ?? 0);
                const atCap = pl.rating >= cap;
                return (
                  <div key={pl.name}
                    className={`grid grid-cols-[minmax(0,1fr)_2.6rem_2.6rem_2.6rem_4.6rem] items-center px-3 py-1.5 text-center text-sm ${i % 2 === 1 ? "bg-[var(--bg)]/50" : ""}`}>
                    <span className="min-w-0 text-right">
                      <span className="block truncate font-bold"><bdi dir="ltr">{pl.name}</bdi></span>
                      <span className="block text-[11px] text-[var(--dim)]">
                        قوة {pl.rating}/{cap}
                        {(pl.upgrades ?? 0) > 0 ? ` · ⬆️×${pl.upgrades}` : ""}
                      </span>
                    </span>
                    <span className="font-display font-extrabold">{row.goals}</span>
                    <span>{row.yellows > 0 ? `🟨 ${row.yellows}` : "—"}</span>
                    <span>{row.reds > 0 ? `🟥 ${row.reds}` : "—"}</span>
                    <button
                      type="button"
                      disabled={atCap || !club}
                      onClick={() => { if (club) props.onUpgradePlayer(club, pl); }}
                      aria-label={atCap
                        ? `${pl.name} وصل للحد الأقصى لقوته ${cap}`
                        : `ترقية ${pl.name}: قوته من ${pl.rating} لـ${pl.rating + 1} مقابل ${cost} كوين، والحد الأقصى ${cap}`}
                      className="rounded-lg bg-[var(--accent)] px-1 py-1.5 text-xs font-extrabold text-[var(--on-accent)] disabled:opacity-50"
                    >
                      {atCap ? "🏆 MAX" : `⬆️ ${cost}🪙`}
                    </button>
                  </div>
                );
              })
            )}
          </div>
          <p className="mt-2 text-xs text-[var(--dim)]">
            تراكم 3 إنذارات = إيقاف مباراة. الطرد = إيقاف مباراة. الإصابة = غياب جولة أو جولتين.
          </p>
        </section>
      )}

      {!finished && !contract && (
        <div className="mt-8">
          {confirmDelete ? (
            <div className="flex gap-2">
              <button type="button" onClick={props.onDeleteSeason}
                className="flex-1 rounded-xl bg-[var(--danger)] py-2.5 font-bold text-white">
                أيوه، احذف الموسم
              </button>
              <button type="button" onClick={() => setConfirmDelete(false)}
                className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] py-2.5 font-bold">
                لا، كمّل الموسم
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirmDelete(true)}
              className="w-full rounded-xl border border-dashed border-[var(--danger)] py-2 font-bold text-[var(--danger)]">
              حذف الموسم والبدء من جديد
            </button>
          )}
        </div>
      )}
    </main>
  );
}

// ------------------------------------------------------------ event banner
/** Goal / penalty / yellow / red banner: not full-screen any more — it
 *  glides in from the right, rests over the pitch card at pitch size,
 *  then slips out to the left. Tap to move on; otherwise it advances
 *  on its own (sounds and vibration are handled by the splash queue). */
function EventBanner(props: { item: SplashItem; onDismiss: () => void }) {
  const { item } = props;
  const confettiColors = ["var(--gold)", "var(--accent)", item.club.color1, "#ffffff"];
  const accent =
    item.kind === "goal" ? "var(--accent)"
    : item.kind === "penalty" ? "var(--gold)"
    : item.kind === "yellow" ? "#fde047"
    : "#f87171";
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 top-3 z-20 overflow-hidden rounded-3xl">
      <button
        type="button"
        onClick={props.onDismiss}
        aria-label={
          item.kind === "goal" ? `جوووووول! ${item.player} سجل لـ${item.club.nameAr}. دوس للمتابعة`
          : item.kind === "penalty" ? `ركلة جزاااااء لصالح ${item.club.nameAr}. دوس للمتابعة`
          : item.kind === "yellow" ? `كارت أصفر لـ${item.player}. دوس للمتابعة`
          : `كارت أحمررر لـ${item.player}. دوس للمتابعة`
        }
        className="banner-slide pointer-events-auto flex h-full w-full cursor-pointer flex-col items-center justify-center px-5 text-center"
        style={{
          animationDuration: `${SPLASH_MS[item.kind]}ms`,
          background:
            item.kind === "goal"
              ? `radial-gradient(ellipse at 50% 38%, ${item.club.color1}66 0%, transparent 62%), linear-gradient(180deg, rgba(4,21,10,0.94), rgba(3,14,7,0.96))`
              : item.kind === "red"
                ? "radial-gradient(ellipse at 50% 38%, rgba(239,68,68,0.32) 0%, transparent 62%), linear-gradient(180deg, rgba(20,5,5,0.94), rgba(12,3,3,0.96))"
                : item.kind === "yellow"
                  ? "radial-gradient(ellipse at 50% 38%, rgba(245,197,66,0.26) 0%, transparent 62%), linear-gradient(180deg, rgba(18,15,3,0.94), rgba(12,10,2,0.96))"
                  : "radial-gradient(ellipse at 50% 38%, rgba(245,197,66,0.34) 0%, transparent 62%), linear-gradient(180deg, rgba(6,18,10,0.94), rgba(3,12,6,0.96))",
          boxShadow: `inset 0 0 0 2px ${accent}55, inset 0 -28px 44px rgba(0,0,0,0.45)`,
        }}
      >
        {item.kind === "goal" && (
          <span aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
            {Array.from({ length: 26 }, (_, i) => (
              <span
                key={i}
                className="confetti-piece absolute top-0 block"
                style={{
                  left: `${(i * 37 + 11) % 100}%`,
                  width: i % 3 === 0 ? 8 : 5,
                  height: i % 3 === 0 ? 12 : 8,
                  borderRadius: 2,
                  background: confettiColors[i % confettiColors.length],
                  animationDelay: `${(i % 9) * 0.12}s`,
                  animationDuration: `${1.7 + (i % 5) * 0.2}s`,
                }}
              />
            ))}
          </span>
        )}

        <span className="flex items-center gap-3">
          {(item.kind === "yellow" || item.kind === "red") && (
            <span
              aria-hidden
              className="card-in block h-16 w-11 shrink-0 rounded-md"
              style={{
                background: item.kind === "yellow"
                  ? "linear-gradient(150deg, #fde047, #eab308)"
                  : "linear-gradient(150deg, #f87171, #dc2626)",
                boxShadow: item.kind === "yellow"
                  ? "0 14px 34px rgba(234,179,8,0.5)"
                  : "0 14px 34px rgba(220,38,38,0.55)",
              }}
            />
          )}
          {(item.kind === "goal" || item.kind === "penalty") && (
            <span className="splash-pop block shrink-0">
              <Shield club={item.club} size={52} />
            </span>
          )}
          <span
            className="font-display splash-pop block text-5xl font-extrabold leading-tight sm:text-6xl"
            style={{ color: accent, textShadow: "0 6px 30px rgba(0,0,0,0.65)" }}
          >
            {item.kind === "goal" ? "جوووووول!"
              : item.kind === "penalty" ? "ركلة جزاااااء!"
              : item.kind === "yellow" ? "كارت أصفر"
              : "كارت أحمررر"}
          </span>
        </span>

        <span className="splash-rise mt-2.5 block">
          {item.player && (
            <span className="font-display block text-2xl font-extrabold text-white" dir="ltr">
              {item.player}
            </span>
          )}
          <span className="mt-1 block font-bold text-white/85">
            {item.kind === "penalty"
              ? `لصالح ${item.club.nameAr}${item.player ? " · ينفذها" : ""}`
              : item.club.nameAr}
            {item.subtitle ? ` · ${item.subtitle}` : ""}
            {` · الدقيقة ${item.minute}`}
          </span>
          {item.kind === "goal" && (
            <span className="font-display mt-2.5 inline-block rounded-full bg-white/10 px-4 py-1 text-lg font-extrabold text-white">
              {item.homeName} {item.homeGoals} - {item.awayGoals} {item.awayName}
            </span>
          )}
        </span>
      </button>
    </div>
  );
}

// ----------------------------------------------------------------- history
function HistoryScreen(props: {
  history: {
    id: number; myClubName: string; opponentName: string; competition: string;
    myGoals: number; opponentGoals: number; scorers: string[]; createdAt: string;
  }[];
  loading: boolean;
  onBack: () => void;
  onClear: () => void;
}) {
  const wins = props.history.filter((h) => h.myGoals > h.opponentGoals).length;
  const draws = props.history.filter((h) => h.myGoals === h.opponentGoals).length;
  const losses = props.history.length - wins - draws;
  return (
    <main className="mx-auto max-w-3xl px-4 pb-28">
      <header className="flex items-center gap-3 pt-6">
        <button type="button" onClick={props.onBack} aria-label="رجوع"
          className="shrink-0 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1">
          → رجوع
        </button>
        <h2 className="font-display text-2xl font-bold">سجل المباريات</h2>
      </header>
      {props.loading ? (
        <p className="mt-6 text-[var(--dim)]">جارٍ التحميل…</p>
      ) : props.history.length === 0 ? (
        <p className="mt-6 rounded-2xl border border-dashed border-[var(--border)] p-6 text-center text-[var(--dim)]">
          لسه ما لعبتش أي مباراة. اختر ناديك وابدأ أول ماتش!
        </p>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
              <div className="font-display text-2xl font-extrabold text-[var(--accent)]">{wins}</div>
              <div className="text-sm text-[var(--dim)]">فوز</div>
            </div>
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
              <div className="font-display text-2xl font-extrabold text-[var(--gold)]">{draws}</div>
              <div className="text-sm text-[var(--dim)]">تعادل</div>
            </div>
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
              <div className="font-display text-2xl font-extrabold text-[var(--danger)]">{losses}</div>
              <div className="text-sm text-[var(--dim)]">خسارة</div>
            </div>
          </div>
          <ol className="mt-4 space-y-2">
            {props.history.map((h) => (
              <li key={h.id} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold">
                    {h.myClubName} <span className="font-display">{h.myGoals} - {h.opponentGoals}</span> {h.opponentName}
                  </span>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${
                    h.myGoals > h.opponentGoals
                      ? "bg-[var(--accent)] text-[var(--on-accent)]"
                      : h.myGoals === h.opponentGoals
                        ? "bg-[var(--gold)] text-black"
                        : "bg-[var(--danger)] text-white"
                  }`}>
                    {h.myGoals > h.opponentGoals ? "فوز" : h.myGoals === h.opponentGoals ? "تعادل" : "خسارة"}
                  </span>
                </div>
                <div className="mt-1 text-xs text-[var(--dim)]">
                  {h.competition} · {new Date(h.createdAt).toLocaleString("ar-EG", { dateStyle: "medium", timeStyle: "short" })}
                </div>
                {h.scorers.length > 0 && (
                  <div className="mt-1 text-sm text-[var(--dim)]">
                    {h.scorers.map((s, i) => (
                      <span key={i}>⚽ <bdi dir="ltr">{s}</bdi>{i < h.scorers.length - 1 ? " · " : ""}</span>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ol>
          <button type="button" onClick={props.onClear}
            className="mt-4 w-full rounded-xl border border-dashed border-[var(--danger)] py-2 font-bold text-[var(--danger)]">
            مسح السجل
          </button>
        </>
      )}
    </main>
  );
}

// ------------------------------------------------------------- career screens
function ManagerBar(props: { career: CareerState; onProfile: () => void }) {
  const c = props.career;
  return (
    <button
      type="button"
      onClick={props.onProfile}
      aria-label="ملف المدرب: الكوين والخبرة والرخصة والشعبية"
      className="mt-4 grid w-full grid-cols-4 gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 text-center"
    >
      <span>
        <span className="font-display block text-lg font-extrabold text-[var(--gold)]">🪙 {c.coins}</span>
        <span className="text-[11px] text-[var(--dim)]">كوين</span>
      </span>
      <span>
        <span className="font-display block text-lg font-extrabold">{c.xp}</span>
        <span className="text-[11px] text-[var(--dim)]">خبرة</span>
      </span>
      <span>
        <span className="font-display block text-lg font-extrabold text-[var(--accent)]">
          {licenseByLevel(c.license).name}
        </span>
        <span className="text-[11px] text-[var(--dim)]">رخصة التدريب</span>
      </span>
      <span>
        <span className="font-display block text-lg font-extrabold">{Math.round(c.popularity)}%</span>
        <span className="text-[11px] text-[var(--dim)]">الشعبية</span>
      </span>
    </button>
  );
}

/** League-phase table / group tables / all fixtures of a continental run. */
function ContinentalRunDetails(props: {
  run: CupRun;
  club: Club;
  resolveClub: (id: string) => Club | undefined;
}) {
  const { run, club } = props;
  const name = (id: string) => props.resolveClub(id)?.nameAr ?? id;
  const fixtures = run.fixtures ?? [];
  // Last-five form inside this competition, oldest → newest.
  const formOf = (clubId: string, group?: string): ("W" | "D" | "L")[] => {
    const form: ("W" | "D" | "L")[] = [];
    for (const f of fixtures) {
      if (!f.played || f.tie !== undefined) continue;
      if (group !== undefined && f.group !== group) continue;
      if (f.homeId !== clubId && f.awayId !== clubId) continue;
      const mine = f.homeId === clubId ? f.homeGoals : f.awayGoals;
      const theirs = f.homeId === clubId ? f.awayGoals : f.homeGoals;
      form.push(mine > theirs ? "W" : mine < theirs ? "L" : "D");
    }
    return form.slice(-5);
  };
  const tableRows = (
    title: string,
    subtitle: string,
    rows: ReturnType<typeof runTable>,
    zones: { to: number; label: string; kind: Exclude<StandingsZoneKind, null> }[],
    group?: string,
  ) => {
    const kindOf = (i: number): StandingsZoneKind =>
      zones.find((z) => i < z.to)?.kind ?? null;
    return (
      <StandingsShell
        title={title}
        subtitle={subtitle}
        legend={
          <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-[#24406e] bg-[#071633] px-3 py-2 text-[11px] text-[var(--dim)]">
            {zones.map((z) => (
              <StandingsLegendItem key={z.label} kind={z.kind}>
                {z.label}
              </StandingsLegendItem>
            ))}
          </div>
        }>
        {rows.map((r, i) => {
          const kind = kindOf(i);
          return (
            <StandingsRow
              key={r.clubId}
              pos={i + 1}
              club={props.resolveClub(r.clubId) ?? null}
              name={name(r.clubId)}
              played={r.played}
              won={r.won}
              drawn={r.drawn}
              lost={r.lost}
              gd={r.gd}
              points={r.points}
              form={formOf(r.clubId, group)}
              zoneKind={kind}
              zoneEnd={kind !== null && kindOf(i + 1) !== kind}
              zoneTitle={zones.find((z) => i < z.to)?.label}
              highlight={r.clubId === club.id}
              striped={i % 2 === 1}
            />
          );
        })}
      </StandingsShell>
    );
  };
  const koFixtures = fixtures.filter((f) => f.tie !== undefined);
  const groupFixtures = fixtures.filter((f) => f.tie === undefined);
  const fixtureLine = (f: (typeof fixtures)[number]) => (
    <div key={`${f.md}-${f.homeId}-${f.awayId}-${f.label}`}
      className={`flex items-center gap-2 text-[13px] ${
        f.homeId === club.id || f.awayId === club.id
          ? "font-extrabold text-[var(--gold)]" : "text-[#c9d8f2]"
      }`}>
      <span className="min-w-0 flex-1 truncate text-left">{name(f.homeId)}</span>
      <span className="shrink-0 font-bold">
        {f.played ? `${f.homeGoals} - ${f.awayGoals}` : "ضد"}
        {f.shootout ? ` (${f.shootout})` : ""}
      </span>
      <span className="min-w-0 flex-1 truncate">{name(f.awayId)}</span>
    </div>
  );
  const labels = [...new Set(fixtures.map((f) => f.label))];
  return (
    <div className="space-y-3">
      {run.format === "leaguePhase" && tableRows(
        run.nameAr,
        "مرحلة الدوري · 36 فريقاً",
        runTable(run),
        [
          { to: 8, label: "1–8: دور الـ16 مباشرة", kind: "gold" },
          { to: 24, label: "9–24: ملحق ذهاب وإياب", kind: "blue" },
          { to: 36, label: "25–36: خروج من البطولة", kind: "red" },
        ],
      )}
      {(run.format === "groups" || run.format === "cwc") && (run.groups ?? []).map((_g, gi) => (
        <div key={gi}>
          {tableRows(
            `${run.nameAr} · المجموعة ${"ABCDEFGH"[gi]}`,
            `أول وثاني المجموعة ${run.format === "cwc" ? "لدور الـ16" : "لربع النهائي"}`,
            runTable(run, "ABCDEFGH"[gi] ?? "A"),
            [{ to: 2, label: "1–2: تأهل للأدوار الإقصائية", kind: "gold" }],
            "ABCDEFGH"[gi] ?? "A",
          )}
        </div>
      ))}
      {labels.map((label) => {
        const inLabel = fixtures.filter((f) => f.label === label);
        const mine = inLabel.filter(
          (f) => f.homeId === club.id || f.awayId === club.id);
        const isKo = inLabel.some((f) => f.tie !== undefined);
        const shown = isKo ? inLabel : mine;
        if (shown.length === 0) return null;
        return (
          <div key={label}>
            <p className="mb-1 text-sm font-bold">
              {label}{!isKo && groupFixtures.length > 0 ? " · مباراتك" : ""}
            </p>
            <div className="space-y-0.5">{shown.map(fixtureLine)}</div>
          </div>
        );
      })}
      {koFixtures.length === 0 && run.status === "alive" && (
        <p className="text-xs text-[var(--dim)]">
          الأدوار الإقصائية {run.format === "cwc" || run.format === "playoffs"
            ? "من مباراة واحدة" : "ذهاب وإياب"} وستظهر هنا بعد انتهاء{" "}
          {run.format === "leaguePhase" ? "مرحلة الدوري والملحق" : "المجموعات"}.
        </p>
      )}
      {run.championId && (
        <p className="text-sm font-bold text-[var(--gold)]">
          🏆 البطل: {name(run.championId)}
        </p>
      )}
    </div>
  );
}

function CupCard(props: {
  career: CareerState;
  country: (typeof COUNTRIES)[number];
  club: Club;
  onPlayCup: (compId: string) => void;
  resolveClub: (id: string | null | undefined) => Club | null;
}) {
  const { career, country, club } = props;
  const cup = country.competitions.find((c) => c.kind === "cup");
  const continental = country.competitions.filter(
    (c) => c.kind === "continental" && career.qualified.includes(c.id) && career.qualifiedClubId === club.id,
  );
  const summerRuns = career.cupRuns.filter(
    (r) => (r.format === "cwc" || r.format === "playoffs")
      && r.seasonYear === career.seasonYear && r.clubId === club.id,
  );
  const entries = [
    ...(cup ? [cup] : []), ...continental,
    ...summerRuns.map((r) => ({
      id: r.compId, nameAr: r.nameAr,
      kind: r.kind, desc: "",
    })),
  ];
  if (entries.length === 0) return null;
  return (
    <section className="mt-4 rounded-3xl border border-[var(--gold)] bg-[var(--surface)] p-4"
      aria-label="بطولات الكأس والقارية في جدول الموسم">
      <h3 className="font-display font-bold">بطولات {country.nameAr} الأخرى</h3>
      <p className="mt-1 text-xs text-[var(--dim)]">
        مباريات الكأس والقارية متجدولة جوه جدول موسمك الموحد بتواريخها،
        وتتلعب قبل جولة الدوري اللي بعدها. التعادل يروح لوقت إضافي ثم ركلات ترجيح.
      </p>
      {career.cupRuns.some((r) => r.kind === "cup" && !r.stageLabels
        && r.seasonYear === career.seasonYear)
        && divisionChain(country.leagueId).length > 1 && (
        <p className="mt-1 text-xs font-bold text-[var(--gold)]">
          الكأس دي بدأت الموسم ده بالنظام القديم فهتكمل بيه لحد النهاية،
          ومن الموسم الجاي هتبقى كأس واحدة موحدة لكل درجات {country.nameAr}:
          الدرجات الأقل تلعب أدوار تمهيدية لحد دور الـ32 وهناك تدخل فرق
          الدرجة الأولى.
        </p>
      )}
      <div className="mt-2 space-y-2">
        {entries.map((comp) => {
          const run = career.cupRuns.find(
            (r) => r.compId === comp.id && r.seasonYear === career.seasonYear,
          );
          const opp = run ? props.resolveClub(run.opponentId) : null;
          const bracketStages = (run?.bracket ?? [])
            .map((ties, stage) => ({ ties, stage }))
            .filter((s) => s.ties.length > 0);
          return (
            <div key={comp.id} className="rounded-2xl bg-[var(--bg)] px-3 py-2.5">
              <div className="flex items-center gap-3">
                <span aria-hidden className="text-xl">{comp.kind === "cup" ? "🏆" : "⭐"}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-bold">{comp.nameAr}</span>
                  <span className="block text-xs text-[var(--dim)]">
                    {!run && "هتتجدول مع بداية الموسم في جدولك الموحد"}
                    {run?.status === "alive" && (run.format
                      ? `${run.phase ?? ""} ضد ${opp?.nameAr ?? ""} ${run.venue === "home" ? "(على ملعبك)" : "(خارج ملعبك)"}${run.format === "cwc" ? ` · بطولة الصيف ${cwcWindowLabel(career.seasonYear)}، ماتشاتها ورا بعض` : run.format === "playoffs" ? " · بطولة الصيف بعد نهاية الدوري" : ` · ${fmtDate(cupDate(career.seasonYear, run.scheduledRound))} قبل الجولة ${run.scheduledRound}`}`
                      : `${cupStageLabel(run)} ضد ${opp?.nameAr ?? ""} · ${fmtDate(cupDate(career.seasonYear, run.scheduledRound))} ${run.venue === "home" ? "(على ملعبك)" : "(خارج ملعبك)"} · قبل الجولة ${run.scheduledRound}`)}
                    {run?.status === "won" && `بطل ${comp.nameAr} هذا الموسم! 🏆`}
                    {run?.status === "out" && (run.format
                      ? runStatusLabel(run)
                      : `خرجت في ${cupStageLabel(run)}`)}
                  </span>
                </span>
                {run?.status === "alive" && (
                  <span className="shrink-0 rounded-xl border border-[var(--gold)] px-3 py-2 text-sm font-bold text-[var(--gold)]">
                    {run.format === "cwc"
                      ? fmtDate(cwcMatchDate(career.seasonYear, nextFixture(run)?.md ?? 1))
                      : fmtDate(cupDate(career.seasonYear, run.scheduledRound))}
                  </span>
                )}
              </div>
              {run && (bracketStages.length > 0 || run.results.length > 0
                || (run.fixtures?.length ?? 0) > 0) && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-sm font-bold text-[var(--gold)]"
                    aria-label={`طريق ${comp.nameAr} ونتائج باقي المباريات`}>
                    🗺️ {run.format === "leaguePhase" ? "جدول مرحلة الدوري وطريق البطولة"
                      : run.format === "groups" || run.format === "cwc"
                        ? "جداول المجموعات وطريق البطولة"
                        : "طريق البطولة ونتائج باقي المباريات"}
                  </summary>
                  <div className="mt-2 space-y-3">
                    {run.format && (
                      <ContinentalRunDetails run={run} club={club}
                        resolveClub={(id) => props.resolveClub(id) ?? undefined} />
                    )}
                    {bracketStages.map(({ ties, stage }) => (
                      <div key={stage}>
                        <div className="text-xs font-extrabold text-[var(--accent)]">
                          {cupStageLabel(run, stage)}
                        </div>
                        <ul className="mt-1 space-y-1 text-sm">
                          {ties.map((tie, i) => {
                            const home = props.resolveClub(tie.homeId);
                            const away = props.resolveClub(tie.awayId);
                            const mine = tie.homeId === club.id || tie.awayId === club.id;
                            return (
                              <li key={i}
                                className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1 ${
                                  mine ? "bg-[var(--surface2)] font-bold" : ""
                                }`}>
                                <span className="min-w-0 flex-1 truncate">
                                  <span className={tie.winnerId === tie.homeId ? "text-[var(--gold)]" : ""}>
                                    {home?.nameAr ?? tie.homeId}
                                  </span>
                                  {tie.awayId ? (
                                    <>
                                      {" × "}
                                      <span className={tie.winnerId === tie.awayId ? "text-[var(--gold)]" : ""}>
                                        {away?.nameAr ?? tie.awayId}
                                      </span>
                                    </>
                                  ) : (
                                    <span className="text-[var(--dim)]"> · تأهل مباشر بدون لعب</span>
                                  )}
                                  {mine ? " · مباراتك" : ""}
                                </span>
                                <span className="shrink-0 font-display font-extrabold">
                                  {!tie.awayId
                                    ? "✓"
                                    : tie.played
                                      ? `${tie.homeGoals} - ${tie.awayGoals}${tie.shootout ? ` (${tie.shootout} ترجيح)` : ""}`
                                      : "لسه"}
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    ))}
                    {bracketStages.length === 0 && run.results.map((r, i) => (
                      <p key={i} className="text-sm text-[var(--dim)]">
                        {cupStageLabel(run, r.stage)}: ضد {props.resolveClub(r.opponentId)?.nameAr ?? ""}
                        {" "}{r.homeGoals} - {r.awayGoals}
                        {r.shootout ? ` (ترجيح ${r.shootout})` : ""} {r.won ? "✓" : "✗"}
                      </p>
                    ))}
                  </div>
                </details>
              )}
            </div>
          );
        })}
      </div>
      {continental.length === 0 && (
        <p className="mt-2 text-xs text-[var(--dim)]">
          البطولات القارية تتفتح الموسم الجاي حسب مركزك في الدوري
          ({country.competitions
            .filter((c) => c.kind === "continental")
            .map((c) => `${c.nameAr}: مركز ${c.qualifyFrom === c.qualifyTo ? c.qualifyFrom : `${c.qualifyFrom}-${c.qualifyTo}`}`)
            .join(" · ")}).
        </p>
      )}
      <p className="mt-2 text-xs text-[var(--dim)]">
        ناديك الحالي: {club.nameAr}. شوف كل المواعيد من تبويب «المباريات» ← «جدول فريقي الموحد».
      </p>
    </section>
  );
}

function CountriesScreen(props: {
  career: CareerState;
  contractClub: Club | null;
  season: SeasonState | null;
  clubsOfLeague: (leagueId: string) => Club[];
  onBack: () => void;
  onPickClub: (club: Club) => void;
  onSeason: () => void;
  onClub: () => void;
}) {
  const [countryId, setCountryId] = useState<string>(
    props.contractClub?.leagueId ?? "egypt",
  );
  const [continent, setContinent] = useState<string>(
    countryOf(props.contractClub?.leagueId ?? "egypt")?.confederation ?? "africa",
  );
  const country = COUNTRIES.find((c) => c.leagueId === countryId) ?? COUNTRIES[0]!;
  const league = LEAGUES.find((l) => l.id === country.leagueId) ?? LEAGUES[0]!;
  const leagueClubs = props.clubsOfLeague(country.leagueId);
  const { career } = props;
  const season = props.season;
  const isMyLeague = season?.leagueId === country.leagueId;
  const roundsPlayed = season
    ? Math.round(((season.currentRound - 1) / season.totalRounds)
      * leagueRounds(country.leagueId))
    : 0;
  const tableRows = isMyLeague && season
    ? leagueTable(season)
    : simulatedTable(leagueClubs, roundsPlayed,
      `${career.seasonYear}|${country.leagueId}`);
  return (
    <main className="mx-auto max-w-3xl px-4 pb-28">
      <header className="flex items-center gap-3 pt-6">
        <button type="button" onClick={props.onBack} aria-label="رجوع"
          className="shrink-0 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1">
          → رجوع
        </button>
        <h2 className="font-display text-2xl font-bold">البلاد والبطولات</h2>
      </header>

      <div className="mt-4 grid grid-cols-4 gap-1.5" role="tablist" aria-label="اختيار القارة">
        {CONTINENTS.map((c) => (
          <button key={c.id} type="button" role="tab"
            aria-selected={continent === c.id}
            onClick={() => {
              setContinent(c.id);
              const first = COUNTRIES.find((x) => x.confederation === c.id);
              if (first && countryOf(countryId)?.confederation !== c.id) {
                setCountryId(first.leagueId);
              }
            }}
            className={`rounded-xl px-1 py-2.5 text-sm font-extrabold ${
              continent === c.id
                ? "bg-[var(--accent)] text-[var(--on-accent)]"
                : "border border-[var(--border)] bg-[var(--surface)]"
            }`}>
            {c.icon} {c.nameAr}
          </button>
        ))}
      </div>
      <p className="mt-1.5 text-xs text-[var(--dim)]">
        {CONTINENTS.find((c) => c.id === continent)?.desc}
      </p>
      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3" role="tablist" aria-label="اختيار البلد">
        {COUNTRIES.filter((c) => c.confederation === continent).map((c) => (
          <button key={c.leagueId} type="button" role="tab"
            aria-selected={countryId === c.leagueId}
            onClick={() => setCountryId(c.leagueId)}
            className={`rounded-2xl px-3 py-3 font-display text-lg font-extrabold ${
              countryId === c.leagueId
                ? "bg-[var(--accent)] text-[var(--on-accent)]"
                : "border border-[var(--border)] bg-[var(--surface)]"
            }`}>
            {c.flag} {c.nameAr}
          </button>
        ))}
      </div>

      <SectionTitle>بطولات {country.nameAr}</SectionTitle>
      <div className="space-y-2">
        {country.competitions.map((comp) => (
          <div key={comp.id}
            className="flex items-start gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
            <span aria-hidden className="text-2xl">
              {comp.kind === "league" ? "🏟️" : comp.kind === "cup" ? "🏆" : "⭐"}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-bold">{comp.nameAr}</span>
              <span className="block text-sm text-[var(--dim)]">{comp.desc}</span>
              {comp.kind === "continental" && career.qualified.includes(comp.id) && career.qualifiedClubId === props.contractClub?.id && (
                <span className="mt-1 inline-block rounded-full bg-[var(--accent)] px-2 py-0.5 text-xs font-bold text-[var(--on-accent)]">
                  أنت متأهل لها هذا الموسم ✓
                </span>
              )}
            </span>
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-start gap-3 rounded-2xl border border-[var(--gold)] bg-[var(--surface)] p-3">
        <span aria-hidden className="text-2xl">🌍</span>
        <span className="min-w-0 flex-1">
          <span className="block font-bold">كأس العالم للأندية</span>
          <span className="block text-sm text-[var(--dim)]">
            بنظامها الحالي: 32 فريقاً في 8 مجموعات، أول وثاني كل مجموعة لدور
            الـ16 حتى النهائي. المقاعد: أوروبا 12، أمريكا الجنوبية 6، أفريقيا
            4، آسيا 4، أمريكا الشمالية 4، ومقعدا أوقيانوسيا والمستضيف.
            أبطال القارات على رأس المتأهلين، وتتلعب في فترة صيفية محددة
            (14 يونيو – 13 يوليو) بعد نهاية الدوري، ماتشاتها ورا بعض
            ومش متوزعة مع جدول الموسم.
          </span>
          {career.cupRuns.some((r) => r.compId === "cwc" && r.status === "alive" && r.clubId === props.contractClub?.id) && (
            <span className="mt-1 inline-block rounded-full bg-[var(--gold)] px-2 py-0.5 text-xs font-bold text-black">
              أنت متأهل لها هذا الصيف ✓ العبها من صفحة الموسم
            </span>
          )}
        </span>
      </div>
      <p className="mt-2 text-sm text-[var(--dim)]">
        زي النظام الحقيقي: مركزك في الدوري يحدد البطولة القارية اللي هتلعبها الموسم
        الجاي
        {country.upperLeagueId && country.swapSpots
          ? `، وأول ${country.swapSpots} مراكز يصعدون للدرجة الأعلى`
          : ""}
        {country.lowerLeagueId && country.swapSpots
          ? `، وآخر ${country.swapSpots} مراكز يهبطون للدرجة اللي تحتها`
          : `، وآخر ${leagueClubs.length - country.relegationFrom + 1} مراكز هبوط`}
        .
      </p>

      <SectionTitle>ترتيب {league.nameAr}</SectionTitle>
      <p className="text-xs text-[var(--dim)]">
        {isMyLeague
          ? "ده دوريك الحالي، والترتيب من نتائج موسمك الحقيقية."
          : season
            ? `الترتيب بعد ${roundsPlayed} جولة، ماشي بالتوازي مع موسمك.`
            : "الموسم لسه ما بدأش، والترتيب هيتحرك مع جولات موسمك."}
      </p>
      <LeagueTableView rows={tableRows} leagueId={country.leagueId}
        highlightClubId={props.contractClub?.id ?? null} />

      <SectionTitle>
        {props.contractClub ? "أندية البلد" : `اختر نادياً في ${country.nameAr} ووقع عقدك`}
      </SectionTitle>
      {props.contractClub && (
        <p className="mb-3 rounded-2xl border border-[var(--gold)] bg-[var(--surface)] p-3 text-sm">
          أنت مرتبط بعقد مع <b>{props.contractClub.nameAr}</b>. عشان تدرب نادياً تاني
          لازم تفسخ عقدك الأول من إدارة النادي (بشرط جزائي)، وبعدها هتكمل
          نفس الموسم مع ناديك الجديد من نفس الجولة وبنفس النتائج.
          <span className="mt-2 flex gap-2">
            <button type="button" onClick={props.onSeason}
              className="flex-1 rounded-xl bg-[var(--accent)] py-2 font-bold text-[var(--on-accent)]">
              أكمل الموسم
            </button>
            <button type="button" onClick={props.onClub}
              className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] py-2 font-bold">
              إدارة النادي
            </button>
          </span>
        </p>
      )}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {leagueClubs.map((club) => {
          const needLicense = requiredLicense(club);
          const needPop = requiredPopularity(club);
          const locked = career.license < needLicense;
          const popShort = career.popularity < needPop;
          const mine = props.contractClub?.id === club.id;
          return (
            <button
              key={club.id}
              type="button"
              disabled={Boolean(props.contractClub) && !mine}
              onClick={() => (mine ? props.onSeason() : props.onPickClub(club))}
              aria-label={
                mine ? `${club.nameAr}: ناديك الحالي`
                : locked ? `${club.nameAr}: محتاج ${licenseByLevel(needLicense).name}`
                : `التفاوض على عقد مع ${club.nameAr}`
              }
              className={`flex items-center gap-2 rounded-2xl border p-3 text-right disabled:opacity-45 ${
                mine ? "border-[var(--accent)] bg-[var(--surface2)]"
                : "border-[var(--border)] bg-[var(--surface)]"
              }`}
            >
              <Shield club={club} size={38} />
              <span className="min-w-0">
                <span className="block text-[15px] font-bold leading-tight">{club.nameAr}</span>
                <Stars tier={club.tier} />
                <span className="block text-[11px] text-[var(--dim)]">
                  {mine ? "ناديك الحالي ✓"
                    : locked ? `محتاج ${licenseByLevel(needLicense).name} 🔒`
                    : popShort ? `محتاج شعبية ${needPop}% (معاك ${Math.round(career.popularity)}%)`
                    : `${licenseByLevel(needLicense).name} ✓`}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      <p className="mt-4 text-center text-xs text-[var(--dim)]">
        أندية النخبة في أوروبا محتاجة أعلى رخصة (Pro) وشعبية عالية.
        ارفع رخصتك من المتجر بالخبرة والكوين.
      </p>
    </main>
  );
}

function ContractScreen(props: {
  club: Club;
  career: CareerState;
  onBack: () => void;
  onSign: (seasons: number) => void;
}) {
  const { club, career } = props;
  const [seasons, setSeasons] = useState(2);
  const offer = contractOffer(club, career.popularity);
  const salary = Math.round(offer.salaryCoins * (1 + (seasons - 1) * 0.1));
  const needLicense = requiredLicense(club);
  const needPop = requiredPopularity(club);
  const canSign = career.license >= needLicense && career.popularity >= needPop;
  const budget = budgetOf(career, club);
  const fac = facilitiesOf(career, club);
  return (
    <main className="mx-auto max-w-3xl px-4 pb-28">
      <header className="flex items-center gap-3 pt-6">
        <button type="button" onClick={props.onBack} aria-label="رجوع للبلاد"
          className="shrink-0 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1">
          → رجوع
        </button>
        <Shield club={club} size={46} />
        <div>
          <h2 className="font-display text-2xl font-bold leading-tight">عقد {club.nameAr}</h2>
          <p className="text-sm text-[var(--dim)]">
            {leagueOf(club)?.nameAr} · ميزانية النادي {fmtMoney(budget, club)}
          </p>
        </div>
      </header>

      {!canSign && (
        <p className="mt-4 rounded-2xl border border-[var(--danger)] bg-[var(--surface)] p-4 font-bold">
          {career.license < needLicense
            ? `النادي ده محتاج ${licenseByLevel(needLicense).name} على الأقل، ورخصتك الحالية ${licenseByLevel(career.license).name}. ارفع رخصتك من المتجر 🛒 فوق في الرئيسية.`
            : `شعبيتك ${Math.round(career.popularity)}% أقل من المطلوب (${needPop}%). حقق نتائج مع نادٍ أصغر وارجع.`}
        </p>
      )}

      <SectionTitle>مدة العقد</SectionTitle>
      <div className="grid grid-cols-3 gap-2">
        {[1, 2, 3].map((n) => (
          <button key={n} type="button" onClick={() => setSeasons(n)}
            aria-pressed={seasons === n}
            className={`rounded-2xl py-3 font-bold ${
              seasons === n
                ? "bg-[var(--accent)] text-[var(--on-accent)]"
                : "border border-[var(--border)] bg-[var(--surface)]"
            }`}>
            {n === 1 ? "موسم واحد" : n === 2 ? "موسمان" : "3 مواسم"}
            <span className="block text-xs opacity-80">
              راتب {Math.round(offer.salaryCoins * (1 + (n - 1) * 0.1))}🪙/موسم
            </span>
          </button>
        ))}
      </div>

      <div className="mt-4 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
          <div className="font-display text-xl font-extrabold text-[var(--gold)]">{salary}🪙</div>
          <div className="text-xs text-[var(--dim)]">راتبك كل موسم</div>
        </div>
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
          <div className="font-display text-xl font-extrabold text-[var(--accent)]">+{offer.bonusCoins}🪙</div>
          <div className="text-xs text-[var(--dim)]">مكافأة تحقيق المهام</div>
        </div>
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
          <div className="font-display text-xl font-extrabold text-[var(--danger)]">-{offer.penaltyCoins}🪙</div>
          <div className="text-xs text-[var(--dim)]">خصم عند الفشل</div>
        </div>
      </div>

      <SectionTitle>مهام الإدارة كل موسم</SectionTitle>
      <ul className="space-y-2">
        {offer.objectives.map((obj) => (
          <li key={obj.id}
            className="flex items-center justify-between gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5">
            <span className="font-bold">🎯 {obj.label}</span>
            <span className="shrink-0 text-sm text-[var(--gold)]">مكافأة {obj.rewardCoins}🪙</span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-sm text-[var(--dim)]">
        تحقيق 3 مهام أو أكثر يديك المكافأة الإضافية ويرفع شعبيتك. تحقيق مهمة واحدة
        أو أقل يخصم منك، والموسم الكارثي (هبوط أو صفر مهام) ممكن يخلي الإدارة تفسخ
        عقدك وتنزل شعبيتك فيصعب التعاقد مع نادٍ كبير. وانت كمان تقدر تفسخ العقد في
        أي وقت مقابل شرط جزائي من قيمة العقد.
      </p>

      <SectionTitle>منشآت النادي الحالية</SectionTitle>
      <div className="grid grid-cols-2 gap-2">
        {FACILITY_INFO.map((info) => (
          <div key={info.id} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
            <span className="font-bold">{info.icon} {info.name}</span>
            <span className="block text-sm text-[var(--dim)]">
              مستوى {fac[info.id]} من {FACILITY_MAX}
            </span>
          </div>
        ))}
      </div>

      <button
        type="button"
        disabled={!canSign}
        onClick={() => props.onSign(seasons)}
        className="font-display mt-6 w-full rounded-2xl bg-[var(--accent)] py-4 text-xl font-extrabold text-[var(--on-accent)] disabled:opacity-40"
      >
        ✍️ وقع العقد مع {club.nameAr}
      </button>
    </main>
  );
}

/**
 * Coaching record grouped by stint: consecutive seasons with the same club
 * collapse into one box (first season → last season, or → إلى الآن for the
 * current club), with per-season details expandable inside.
 */
function CoachingHistory(props: { career: CareerState; contractClub: Club | null }) {
  const c = props.career;
  type Entry = { seasonLabel: string; note: string };
  type Stint = { clubName: string; entries: Entry[]; ongoing: boolean };
  const stints: Stint[] = [];
  for (const h of c.coachingHistory) {
    const last = stints[stints.length - 1];
    if (last && last.clubName === h.clubName) {
      last.entries.push({ seasonLabel: h.seasonLabel, note: h.note });
    } else {
      stints.push({
        clubName: h.clubName,
        entries: [{ seasonLabel: h.seasonLabel, note: h.note }],
        ongoing: false,
      });
    }
  }
  const currentLabel = seasonLabel(c.seasonYear);
  const currentClubName = c.contract ? props.contractClub?.nameAr : null;
  if (currentClubName) {
    const last = stints[stints.length - 1];
    if (last && last.clubName === currentClubName) {
      last.ongoing = true;
    } else {
      stints.push({
        clubName: currentClubName,
        entries: [{ seasonLabel: currentLabel, note: "الموسم الحالي جارٍ" }],
        ongoing: true,
      });
    }
  }
  if (stints.length === 0) {
    return (
      <p className="rounded-2xl border border-dashed border-[var(--border)] p-5 text-center text-[var(--dim)]">
        سجلّك التدريبي هيتكتب هنا موسم بعد موسم.
      </p>
    );
  }
  return (
    <ul className="space-y-2">
      {[...stints].reverse().map((stint, i) => {
        const first = stint.entries[0]?.seasonLabel ?? currentLabel;
        const lastEntry = stint.entries[stint.entries.length - 1];
        const last = lastEntry?.seasonLabel ?? currentLabel;
        const includesCurrent = stint.entries.some((e) => e.seasonLabel === currentLabel);
        const seasonCount = new Set(stint.entries.map((e) => e.seasonLabel)).size
          + (stint.ongoing && !includesCurrent ? 1 : 0);
        const stintLabels = new Set(stint.entries.map((e) => e.seasonLabel));
        if (stint.ongoing) stintLabels.add(currentLabel);
        const trophies = c.trophies.filter(
          (t) => t.clubName === stint.clubName && stintLabels.has(t.seasonLabel),
        );
        const positions = stint.entries
          .map((e) => /المركز (\d+)/.exec(e.note)?.[1])
          .filter((p): p is string => p !== undefined)
          .map(Number);
        const best = positions.length > 0 ? Math.min(...positions) : null;
        const range = stint.ongoing
          ? `${first} إلى الآن`
          : first === last ? `موسم ${first}` : `${first} إلى ${last}`;
        const summaryParts = [
          `${seasonCount} ${seasonCount === 1 ? "موسم" : "مواسم"}`,
          trophies.length > 0
            ? `${trophies.length} ${trophies.length === 1 ? "بطولة" : "بطولات"} 🏆`
            : null,
          best !== null ? `أفضل مركز ${best}` : null,
          stint.ongoing ? "مستمر حالياً" : null,
        ].filter((p): p is string => p !== null);
        const detailEntries: Entry[] = [
          ...(stint.ongoing && !includesCurrent
            ? [{ seasonLabel: currentLabel, note: "الموسم الحالي جارٍ" }]
            : []),
          ...[...stint.entries].reverse(),
        ];
        return (
          <li key={`${stint.clubName}-${first}-${i}`}
            className={`rounded-2xl border bg-[var(--surface)] p-3 ${
              stint.ongoing ? "border-[var(--accent)]" : "border-[var(--border)]"
            }`}>
            <details>
              <summary className="cursor-pointer list-none"
                aria-label={`تفاصيل فترة تدريب ${stint.clubName} من ${range}`}>
                <span className="block font-bold">
                  {stint.clubName} · {range}
                </span>
                <span className="block text-sm text-[var(--dim)]">
                  {summaryParts.join(" · ")} · اضغط لتفاصيل كل موسم
                </span>
              </summary>
              <ul className="mt-2 space-y-1.5 border-t border-[var(--border)] pt-2 text-sm">
                {detailEntries.map((e, j) => (
                  <li key={j} className="flex items-baseline justify-between gap-2">
                    <span className="shrink-0 font-bold">موسم {e.seasonLabel}</span>
                    <span className="text-left text-[var(--dim)]">{e.note}</span>
                  </li>
                ))}
                {trophies.map((t, j) => (
                  <li key={`t-${j}`} className="text-[var(--gold)]">
                    🏆 {t.title} · موسم {t.seasonLabel}
                  </li>
                ))}
              </ul>
            </details>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Coin store: every coin purchase in one place — licenses (only here,
 * not in the manager profile), formations/tactics, staff, team
 * services, new boosts, player upgrades and cosmetics. All buys call
 * the same handlers/prices/limits as before and save immediately.
 */
function StoreScreen(props: {
  career: CareerState;
  club: Club | null;
  season: SeasonState | null;
  onBack: () => void;
  onBuyLicense: () => void;
  onBuyFormation: (f: Formation) => void;
  onBuyPreset: (id: string) => void;
  onBuyStaff: (id: StaffId) => void;
  onBuyConsumable: (id: string) => void;
  onBuyCosmetic: (id: string) => void;
  onBuyBoost: (id: StoreBoostId, playerName?: string) => void;
  onUpgradePlayer: (club: Club, player: Player) => void;
}) {
  const c = props.career;
  const boosts = c.storeBoosts ?? {};
  const nextLicense = LICENSES.find((l) => l.level === c.license + 1);
  const round = props.season?.currentRound ?? c.currentRound ?? 1;
  const [pending, setPending] = useState<{
    label: string; cost: number; run: () => void;
  } | null>(null);
  const [upgradeName, setUpgradeName] = useState<string>("");
  const [physioName, setPhysioName] = useState<string>("");

  /** Confirm before spending; when the buy cannot succeed anyway
   *  (not enough coins / missing XP) run it directly so the handler's
   *  own explanatory notice shows instead of a pointless confirm. */
  function ask(label: string, cost: number, run: () => void, canSucceed = true) {
    if (!canSucceed || c.coins < cost) { run(); return; }
    setPending({ label, cost, run });
  }

  const squad = props.club
    ? [...props.club.players].sort((a, b) => b.rating - a.rating) : [];
  const upgradePlayer = squad.find((p) => p.name === upgradeName) ?? squad[0] ?? null;
  const unavailable = props.club && props.season
    && props.season.myClubId === props.club.id
    ? Object.entries(props.season.unavailable[props.club.id] ?? {})
      .map(([name, e]) => ({ name, roundsLeft: e.roundsLeft, note: e.note }))
      .sort((a, b) => b.roundsLeft - a.roundsLeft)
    : [];
  const physioPlayer = unavailable.find((x) => x.name === physioName)
    ?? unavailable[0] ?? null;

  function boostStatus(id: StoreBoostId): string | null {
    if (id === "recovery" && boosts.recoveryKey) {
      const [y, r] = boosts.recoveryKey.split("-").map(Number);
      if (y === c.seasonYear && round - (r ?? 0) < 4) {
        return `متاحة بعد ${4 - (round - (r ?? 0))} جولات`;
      }
    }
    if (id === "physio" && boosts.physioKey === `${c.seasonYear}-${round}`) {
      return "استخدمته الجولة دي";
    }
    if (id === "fans" && boosts.fanYear === c.seasonYear) return "تم الموسم ده ✓";
    if (id === "youth" && boosts.youthYear === c.seasonYear) return "تم الموسم ده ✓";
    if (id === "scoutdeal" && boosts.scoutDeal) return "محفوظ عندك ✓";
    if (id === "shield" && boosts.sackShield) return "محفوظ عندك ✓";
    return null;
  }

  const buyBtn = "shrink-0 rounded-xl bg-[var(--gold)] px-3 py-2 font-bold text-black disabled:opacity-40";
  const rowCls = "flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3";

  return (
    <main className="mx-auto max-w-3xl px-4 pb-28">
      <header className="flex items-center gap-3 pt-6">
        <button type="button" onClick={props.onBack} aria-label="رجوع"
          className="shrink-0 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1">
          → رجوع
        </button>
        <h2 className="font-display text-2xl font-bold">🛒 المتجر</h2>
        <span className="font-display ms-auto flex items-center gap-1.5 rounded-full border border-[#f5c542]/50 bg-[#f5c542]/15 px-3.5 py-2 font-extrabold text-[#ffd968]"
          aria-label={`رصيدك ${c.coins} كوين`}>
          <span aria-hidden>🪙</span> {c.coins}
        </span>
      </header>
      <p className="mt-2 text-sm text-[var(--dim)]">
        كل اللي تقدر تشتريه بالكوين في مكان واحد: الرخص والخطط والتكتيكات
        والطاقم والخدمات وترقية اللاعبين. الكوين بتتجمع من الفوز والمهام
        اليومية ورواتب العقود والبطولات، فاصرفها بحكمة.
      </p>

      <SectionTitle>رخصة التدريب</SectionTitle>
      <div className="space-y-2">
        {LICENSES.map((lic) => {
          const owned = c.license >= lic.level;
          const isNext = nextLicense?.level === lic.level;
          return (
            <div key={lic.level}
              className={`flex items-center gap-3 rounded-2xl border p-3 ${
                owned ? "border-[var(--accent)] bg-[var(--surface2)]"
                : "border-[var(--border)] bg-[var(--surface)]"
              }`}>
              <span aria-hidden className="text-2xl">{owned ? "🎓" : "🔒"}</span>
              <span className="min-w-0 flex-1">
                <span className="block font-bold">
                  {lic.name}{owned ? " ✓ مملوكة" : isNext ? "" : " · مقفولة"}
                </span>
                <span className="block text-sm text-[var(--dim)]">{lic.desc}</span>
                {!owned && (
                  <span className="block text-xs text-[var(--dim)]">
                    محتاجة {lic.xpRequired} خبرة (معاك {c.xp}) و{lic.coinCost} كوين (معاك {c.coins})
                    {!isNext && " · اشتري الرخصة اللي قبلها الأول"}
                  </span>
                )}
              </span>
              {isNext && (
                <button type="button"
                  onClick={() => ask(lic.name, lic.coinCost, props.onBuyLicense,
                    c.xp >= lic.xpRequired)}
                  aria-label={`شراء ${lic.name} بـ${lic.coinCost} كوين`}
                  className={buyBtn}>
                  اشتري {lic.coinCost}🪙
                </button>
              )}
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-sm text-[var(--dim)]">
        الخبرة بتزيد من المباريات وتحقيق مهام الإدارة والبطولات.
      </p>

      <SectionTitle>الخطط والتكتيكات</SectionTitle>
      <div className="space-y-2">
        {FORMATIONS.filter((f) => f.cost).map((f) => {
          const owned = c.ownedFormations.includes(f.id);
          return (
            <div key={f.id} className={rowCls}>
              <span className="min-w-0 flex-1">
                <span className="block font-bold">خطة {f.name}{owned ? " ✓ مملوكة" : ""}</span>
                <span className="block text-sm text-[var(--dim)]">{f.desc}</span>
              </span>
              {!owned && (
                <button type="button"
                  onClick={() => ask(`خطة ${f.name}`, f.cost ?? 0,
                    () => props.onBuyFormation(f))}
                  aria-label={`شراء خطة ${f.name} بـ${f.cost} كوين`}
                  className={buyBtn}>
                  {f.cost}🪙
                </button>
              )}
            </div>
          );
        })}
        {TACTIC_PRESETS.filter((preset) => preset.cost).map((preset) => {
          const owned = c.ownedPresets.includes(preset.id);
          return (
            <div key={preset.id} className={rowCls}>
              <span className="min-w-0 flex-1">
                <span className="block font-bold">تكتيك {preset.name}{owned ? " ✓ مملوكة" : ""}</span>
                <span className="block text-sm text-[var(--dim)]">{preset.desc}</span>
              </span>
              {!owned && (
                <button type="button"
                  onClick={() => ask(`تكتيك ${preset.name}`, preset.cost ?? 0,
                    () => props.onBuyPreset(preset.id))}
                  aria-label={`شراء تكتيك ${preset.name} بـ${preset.cost} كوين`}
                  className={buyBtn}>
                  {preset.cost}🪙
                </button>
              )}
            </div>
          );
        })}
      </div>

      <SectionTitle>ترقية اللاعبين</SectionTitle>
      {props.club && upgradePlayer ? (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
          <p className="text-sm text-[var(--dim)]">
            اختر لاعباً من {props.club.nameAr} ورقّي قوته +1 (وصفاته معاها).
            أول ترقية بـ5 كوين وبتتضاعف مع كل ترقية لنفس اللاعب، ولكل لاعب
            حد أقصى حسب قوته الأصلية.
          </p>
          <label className="mt-3 block">
            <span className="mb-1 block text-sm font-bold">اللاعب</span>
            <select value={upgradePlayer.name}
              onChange={(e) => setUpgradeName(e.target.value)}
              aria-label="اختر لاعباً للترقية"
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 font-bold">
              {squad.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name} · {positionLabel(p)} · قوة {p.rating}
                  {(p.upgrades ?? 0) > 0 ? ` · اترقى ×${p.upgrades}` : ""}
                </option>
              ))}
            </select>
          </label>
          {(() => {
            const cap = upgradePlayer.upgradeCap ?? PLAYER_MAX_RATING;
            const cost = playerUpgradeCost(upgradePlayer.upgrades ?? 0);
            const atCap = upgradePlayer.rating >= cap;
            return (
              <div className="mt-3 flex items-center gap-3">
                <span className="min-w-0 flex-1 text-sm">
                  <b>{upgradePlayer.name}</b> · القوة {upgradePlayer.rating}
                  <span className="text-[var(--dim)]"> / الحد الأقصى {cap}</span>
                  {!atCap && (
                    <span className="block text-[var(--dim)]">
                      الترقية الجاية: {upgradePlayer.rating} ← {upgradePlayer.rating + 1}
                      {" "}بـ{cost} كوين، واللي بعدها بـ{cost * 2}
                    </span>
                  )}
                </span>
                <button type="button" disabled={atCap}
                  onClick={() => ask(
                    `ترقية ${upgradePlayer.name} لقوة ${upgradePlayer.rating + 1}`,
                    cost,
                    () => props.onUpgradePlayer(props.club as Club, upgradePlayer))}
                  aria-label={atCap
                    ? `${upgradePlayer.name} وصل للحد الأقصى ${cap}`
                    : `ترقية ${upgradePlayer.name} مقابل ${cost} كوين`}
                  className={buyBtn}>
                  {atCap ? "أعلى قوة ✓" : `⬆️ ${cost}🪙`}
                </button>
              </div>
            );
          })()}
        </div>
      ) : (
        <p className="rounded-2xl border border-dashed border-[var(--border)] p-5 text-center text-[var(--dim)]">
          اختر نادياً ووقع عقدك الأول عشان ترقّي لاعبيك من هنا.
        </p>
      )}

      <SectionTitle>طاقمك الفني</SectionTitle>
      <p className="mb-2 text-sm text-[var(--dim)]">
        الطاقم الفني بيفرق فعلاً في المباريات والخبرة والصفقات والشعبية،
        ويفضل معاك طول المسيرة.
      </p>
      <div className="space-y-2">
        {STAFF_INFO.map((info) => {
          const level = c.staff?.[info.id] ?? 0;
          const cost = level < STAFF_MAX ? staffCost(level) : null;
          return (
            <div key={info.id} className={rowCls}>
              <span aria-hidden className="text-2xl">{info.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block font-bold">
                  {info.name}{" "}
                  <span className="text-[var(--gold)]" aria-label={`المستوى ${level} من ${STAFF_MAX}`}>
                    {"★".repeat(level)}<span className="text-[var(--dim)]">{"★".repeat(STAFF_MAX - level)}</span>
                  </span>
                </span>
                <span className="block text-sm text-[var(--dim)]">{info.desc(level)}</span>
                {cost !== null && (
                  <span className="block text-xs text-[var(--dim)]">
                    المستوى اللي جاي: {info.desc(level + 1)}
                  </span>
                )}
              </span>
              {cost !== null ? (
                <button type="button"
                  onClick={() => ask(`${info.name} مستوى ${level + 1}`, cost,
                    () => props.onBuyStaff(info.id))}
                  aria-label={`تطوير ${info.name} للمستوى ${level + 1} بـ${cost} كوين`}
                  className={buyBtn}>
                  {cost}🪙
                </button>
              ) : (
                <span className="shrink-0 font-bold text-[var(--accent)]">أعلى مستوى ✓</span>
              )}
            </div>
          );
        })}
      </div>

      <SectionTitle>خدمات للفريق</SectionTitle>
      <div className="space-y-2">
        {CONSUMABLES.map((item) => {
          const usedThisSeason =
            (item.id === "camp" && c.campYear === c.seasonYear)
            || (item.id === "course" && c.courseYear === c.seasonYear);
          return (
            <div key={item.id} className={rowCls}>
              <span aria-hidden className="text-2xl">{item.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block font-bold">{item.name}</span>
                <span className="block text-sm text-[var(--dim)]">{item.desc}</span>
              </span>
              <button type="button" disabled={usedThisSeason}
                onClick={() => ask(item.name, item.cost,
                  () => props.onBuyConsumable(item.id))}
                aria-label={usedThisSeason ? `${item.name}: استخدمته هذا الموسم` : `شراء ${item.name} بـ${item.cost} كوين`}
                className={buyBtn}>
                {usedThisSeason ? "تم ✓" : `${item.cost}🪙`}
              </button>
            </div>
          );
        })}
        <div className={rowCls}>
          <span aria-hidden className="text-2xl">🔁</span>
          <span className="min-w-0 flex-1">
            <span className="block font-bold">إعادة مباراة</span>
            <span className="block text-sm text-[var(--dim)]">
              خسرت أو اتعادلت؟ إعادة المباراة بـ5 كوين من شاشة المباراة نفسها
              بعد النتيجة، والنتيجة القديمة بتتلغي.
            </span>
          </span>
          <span className="shrink-0 font-bold text-[var(--gold)]">5🪙</span>
        </div>
      </div>

      <SectionTitle>مزايا جديدة ⭐</SectionTitle>
      <div className="space-y-2">
        {STORE_BOOSTS.map((item) => {
          const status = boostStatus(item.id);
          return (
            <div key={item.id} className={rowCls}>
              <span aria-hidden className="text-2xl">{item.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block font-bold">{item.name}</span>
                <span className="block text-sm text-[var(--dim)]">{item.desc}</span>
                {item.id === "physio" && (
                  unavailable.length > 0 && physioPlayer ? (
                    <select value={physioPlayer.name}
                      onChange={(e) => setPhysioName(e.target.value)}
                      aria-label="اختر اللاعب المصاب أو الموقوف للعلاج المكثف"
                      className="mt-2 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-bold">
                      {unavailable.map((x) => (
                        <option key={x.name} value={x.name}>
                          {x.name} · غياب {x.roundsLeft} {x.roundsLeft === 1 ? "جولة" : "جولات"}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="mt-1 block text-xs text-[var(--dim)]">
                      مفيش مصابين أو موقوفين في فريقك دلوقتي.
                    </span>
                  )
                )}
              </span>
              <button type="button" disabled={status !== null
                  || (item.id === "physio" && !physioPlayer)}
                onClick={() => ask(item.name, item.cost,
                  () => props.onBuyBoost(item.id,
                    item.id === "physio" ? physioPlayer?.name : undefined))}
                aria-label={status
                  ? `${item.name}: ${status}`
                  : `شراء ${item.name} بـ${item.cost} كوين`}
                className={buyBtn}>
                {status ?? `${item.cost}🪙`}
              </button>
            </div>
          );
        })}
      </div>

      <SectionTitle>ممتلكات المدرب (أهداف تجميع)</SectionTitle>
      <div className="space-y-2">
        {COSMETICS.map((item) => {
          const owned = c.ownedCosmetics.includes(item.id);
          return (
            <div key={item.id} className={`flex items-center gap-3 rounded-2xl border p-3 ${
              owned ? "border-[var(--gold)] bg-[var(--surface2)]" : "border-[var(--border)] bg-[var(--surface)]"
            }`}>
              <span aria-hidden className="text-2xl">{item.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block font-bold">{item.name}{owned ? " ✓ مملوكة" : ""}</span>
                <span className="block text-sm text-[var(--dim)]">{item.desc}</span>
              </span>
              {!owned && (
                <button type="button"
                  onClick={() => ask(item.name, item.cost,
                    () => props.onBuyCosmetic(item.id))}
                  aria-label={`شراء ${item.name} بـ${item.cost} كوين`}
                  className={buyBtn}>
                  {item.cost}🪙
                </button>
              )}
            </div>
          );
        })}
      </div>

      {pending && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center"
          role="dialog" aria-modal="true" aria-label="تأكيد الشراء">
          <div className="w-full max-w-sm rounded-3xl border border-[var(--gold)] bg-[var(--surface)] p-5 text-center">
            <div aria-hidden className="text-4xl">🛒</div>
            <p className="font-display mt-2 text-lg font-extrabold">
              تشتري {pending.label} بـ{pending.cost} كوين؟
            </p>
            <p className="mt-1 text-sm text-[var(--dim)]">
              رصيدك {c.coins} كوين، وهيبقى {c.coins - pending.cost} بعد الشراء.
            </p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button type="button"
                onClick={() => { const run = pending.run; setPending(null); run(); }}
                aria-label={`أيوه، اشتري ${pending.label} بـ${pending.cost} كوين`}
                className="rounded-xl bg-[var(--gold)] py-3 font-extrabold text-black">
                أيوه، اشتري
              </button>
              <button type="button" onClick={() => setPending(null)}
                className="rounded-xl border border-[var(--border)] py-3 font-extrabold">
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

function ProfileScreen(props: {
  career: CareerState;
  contractClub: Club | null;
  onBack: () => void;
  onSaveIdentity: (name: string, age: number) => void;
  onDeleteCareer: () => void;
  onShowCompletion: () => void;
  account: AccountInfo | null;
  onTutorial: () => void;
  onSaveUsername: (username: string) => Promise<{
    ok: boolean; username: string | null;
    error: string | null; suggestions: string[];
  }>;
  onRedeemGiftCode: (code: string) => Promise<{
    ok: boolean; message: string;
  }>;
}) {
  const c = props.career;
  const [name, setName] = useState(c.managerName);
  const [age, setAge] = useState(String(c.managerAge));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [giftCode, setGiftCode] = useState("");
  const [giftBusy, setGiftBusy] = useState(false);
  const [giftMessage, setGiftMessage] = useState<{
    ok: boolean; text: string;
  } | null>(null);
  const r = c.record;
  const winPct = r.played > 0 ? Math.round((r.won / r.played) * 100) : 0;
  const goalsPerMatch = r.played > 0 ? (r.gf / r.played).toFixed(2) : "0.00";
  const concededPerMatch = r.played > 0 ? (r.ga / r.played).toFixed(2) : "0.00";
  return (
    <main className="mx-auto max-w-3xl px-4 pb-28">
      <header className="flex items-center gap-3 pt-6">
        <button type="button" onClick={props.onBack} aria-label="رجوع"
          className="shrink-0 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1">
          → رجوع
        </button>
        <h2 className="font-display text-2xl font-bold">ملف المدرب</h2>
      </header>

      <section className="mt-4 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4"
        aria-label="بيانات المدرب">
        <div className="flex items-center gap-4">
          <span aria-hidden className="font-display flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-[var(--surface2)] text-3xl">
            🧑‍🏫
          </span>
          <div className="min-w-0">
            <div className="font-display text-2xl font-extrabold">{c.managerName}</div>
            <div className="text-sm text-[var(--dim)]">
              {c.managerAge} سنة · {licenseByLevel(c.license).name} · شعبية {Math.round(c.popularity)}%
            </div>
            <div className="text-sm text-[var(--dim)]">
              {props.contractClub
                ? `مدرب ${props.contractClub.nameAr} · عقد باقي ${c.contract?.seasonsLeft ?? 0} ${c.contract?.seasonsLeft === 1 ? "موسم" : "مواسم"}`
                : "بدون نادٍ حالياً"}
            </div>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-[1fr_6rem_auto] items-end gap-2">
          <label className="block">
            <span className="mb-1 block text-sm font-bold">اسم المدرب</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={30}
              aria-label="اسم المدرب"
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-bold">
              العمر {c.ageLocked ? "🔒" : ""}
            </span>
            <input
              value={c.ageLocked ? String(c.managerAge) : age}
              onChange={(e) => setAge(e.target.value.replace(/[^0-9]/g, ""))}
              inputMode="numeric"
              disabled={c.ageLocked}
              aria-label={c.ageLocked ? `عمر المدرب ${c.managerAge} سنة، مثبت ويزيد كل موسم` : "عمر المدرب، هيتثبت بعد الحفظ"}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 disabled:opacity-60"
            />
          </label>
          <button type="button"
            onClick={() => props.onSaveIdentity(
              name.trim() || c.managerName,
              Math.max(20, Math.min(80, Number(age) || c.managerAge)),
            )}
            className="rounded-xl bg-[var(--accent)] px-4 py-2.5 font-bold text-[var(--on-accent)]">
            {c.ageLocked ? "حفظ الاسم" : "حفظ وتثبيت العمر"}
          </button>
        </div>
        <p className="mt-2 text-xs text-[var(--dim)]">
          {c.ageLocked
            ? `عمرك مثبت عند ${c.managerAge} سنة وبيزيد سنة مع كل موسم جديد، ومش بيتغير يدوياً.`
            : "اختار عمرك دلوقتي: بعد الحفظ هيتثبت ومش هتقدر تغيره، وهيزيد سنة مع كل موسم."}
          {c.ownedCosmetics.length > 0 && (
            <> · ممتلكاتك: {COSMETICS.filter((x) => c.ownedCosmetics.includes(x.id))
              .map((x) => `${x.icon} ${x.name}`).join(" · ")}</>
          )}
          {c.moraleMatches > 0 && <> · 🔥 روح معنوية عالية لأقرب {c.moraleMatches} مباريات</>}
        </p>
        <ManagerBar career={c} onProfile={() => {}} />
      </section>

      <SectionTitle>حساب المدرب</SectionTitle>
      <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4"
        aria-label="حساب المدرب واليوزرنيم">
        {props.account?.username ? (
          <>
            <div className="flex items-center gap-3">
              <span aria-hidden className="text-2xl">🪪</span>
              <div className="min-w-0 flex-1">
                <div className="font-display text-lg font-extrabold" dir="ltr">
                  @{props.account.username}
                </div>
                <p className="text-sm text-[var(--dim)]">
                  اليوزرنيم بتاعك مربوط بحساب جوجل بتاعك، ومسيرتك وموسمك
                  وسجلك محفوظين على حسابك بس — محدش تاني يقدر يلعب عليهم.
                </p>
              </div>
            </div>
            <UsernameForm
              initial={props.account.username}
              submitLabel="تغيير اليوزرنيم"
              onSubmit={props.onSaveUsername}
            />
          </>
        ) : (
          <p className="text-sm text-[var(--dim)]">
            {props.account?.status === "guest"
              ? "أنت بتلعب كضيف دلوقتي، فتقدمك مش هيتحفظ. سجل دخولك بجوجل (Gmail) عشان تختار يوزرنيم فريد وبياناتك تتحفظ على حسابك وتكمل من أي جهاز."
              : "لسه ما سجلتش يوزرنيم. اقفل اللعبة وافتحها تاني وهيظهر لك التسجيل، أو كمّل لعب وبياناتك محفوظة على حسابك."}
          </p>
        )}
        {c.completion && (
          <button type="button" onClick={props.onShowCompletion}
            aria-label="افتح شهادة ختم 30 موسماً"
            className="mt-3 w-full rounded-xl bg-[var(--gold)] py-2.5 font-extrabold text-black">
            🏆 شهادة ختم 30 موسماً
            {c.completion.globalRank
              ? ` · المدرب رقم ${c.completion.globalRank} عالمياً` : ""}
          </button>
        )}
        <button type="button" onClick={props.onTutorial}
          aria-label="افتح شرح اللعبة للاعب الجديد"
          className="mt-3 w-full rounded-xl border border-[var(--gold)] py-2.5 font-extrabold text-[var(--gold)]">
          📖 شرح اللعبة للاعب الجديد
        </button>
        {props.account?.status === "guest" ? (
          <button type="button"
            onClick={() => { void api.signInWithGoogle(); }}
            aria-label="تسجيل الدخول بجوجل لحفظ تقدمك"
            className="mt-2 w-full rounded-xl bg-white py-2.5 font-extrabold text-[#1f2937]">
            تسجيل الدخول بجوجل (Gmail)
          </button>
        ) : props.account ? (
          <button type="button"
            onClick={() => { void api.signOut().then(() => window.location.reload()); }}
            aria-label="تسجيل الخروج من حسابك"
            className="mt-2 w-full rounded-xl border border-[var(--border)] py-2.5 font-extrabold text-[var(--dim)]">
            تسجيل الخروج
          </button>
        ) : null}
      </section>

      <SectionTitle>كود هدية 🎁</SectionTitle>
      <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4"
        aria-label="استبدال كود هدية">
        <p className="text-sm text-[var(--dim)]">
          معاك كود هدية من إدارة «تكتيك»؟ اكتبه هنا والمكافأة هتتضاف
          لمسيرتك فوراً. كل كود بيشتغل مرة واحدة لكل حساب.
        </p>
        {props.account?.status === "guest" || props.account?.status === "readonly" ? (
          <>
            <p className="mt-3 rounded-xl border border-[var(--gold)] px-3 py-2 text-sm font-bold text-[var(--gold)]">
              سجل دخولك بجوجل الأول عشان تستبدل الكود وتحفظ مكافأتك على حسابك.
            </p>
            <button type="button"
              onClick={() => { void api.signInWithGoogle(); }}
              aria-label="تسجيل الدخول بجوجل لاستبدال كود هدية"
              className="mt-3 w-full rounded-xl bg-white py-2.5 font-extrabold text-[#1f2937]">
              تسجيل الدخول بجوجل (Gmail)
            </button>
          </>
        ) : (
          <>
            <div className="mt-3 flex gap-2">
              <input
                value={giftCode}
                onChange={(e) => {
                  setGiftCode(e.target.value.slice(0, 40));
                  setGiftMessage(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !giftBusy && giftCode.trim()) {
                    e.currentTarget.blur();
                    document.getElementById("redeem-gift-code")?.click();
                  }
                }}
                placeholder="اكتب كود الهدية"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                maxLength={40}
                aria-label="كود الهدية"
                className="min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-center font-bold tracking-wider"
              />
              <button type="button" id="redeem-gift-code"
                disabled={giftBusy || !giftCode.trim()}
                onClick={() => {
                  setGiftBusy(true);
                  setGiftMessage(null);
                  void props.onRedeemGiftCode(giftCode)
                    .then((result) => {
                      setGiftMessage({ ok: result.ok, text: result.message });
                      if (result.ok) setGiftCode("");
                    })
                    .catch(() => setGiftMessage({
                      ok: false,
                      text: "حصلت مشكلة في استبدال الكود، جرب تاني بعد شوية.",
                    }))
                    .finally(() => setGiftBusy(false));
                }}
                aria-label="استبدال كود الهدية"
                className="shrink-0 rounded-xl bg-[var(--gold)] px-4 py-2.5 font-extrabold text-black disabled:opacity-50">
                {giftBusy ? "جاري الاستبدال…" : "استبدال الكود"}
              </button>
            </div>
            {giftMessage && (
              <p role="status"
                className={`mt-3 rounded-xl border px-3 py-2 text-sm font-bold ${
                  giftMessage.ok
                    ? "border-[var(--accent)] text-[var(--accent)]"
                    : "border-[var(--danger)] text-[var(--danger)]"
                }`}>
                {giftMessage.text}
              </p>
            )}
          </>
        )}
      </section>

      <SectionTitle>سجل المباريات</SectionTitle>
      <div className="grid grid-cols-4 gap-2 text-center">
        {[
          [r.played, "مباراة", ""],
          [r.won, "فوز", "text-[var(--accent)]"],
          [r.drawn, "تعادل", "text-[var(--gold)]"],
          [r.lost, "خسارة", "text-[var(--danger)]"],
        ].map(([value, label, cls]) => (
          <div key={label as string} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
            <div className={`font-display text-2xl font-extrabold ${cls}`}>{value}</div>
            <div className="text-xs text-[var(--dim)]">{label}</div>
          </div>
        ))}
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
        {[
          [`${winPct}%`, "نسبة الفوز"],
          [r.gf, "أهداف مسجلة"],
          [r.ga, "أهداف مستقبلة"],
          [goalsPerMatch, "معدل التسجيل/مباراة"],
        ].map(([value, label]) => (
          <div key={label as string} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
            <div className="font-display text-xl font-extrabold">{value}</div>
            <div className="text-xs text-[var(--dim)]">{label}</div>
          </div>
        ))}
      </div>
      <p className="mt-2 text-sm text-[var(--dim)]">
        فارق الأهداف {r.gf - r.ga >= 0 ? "+" : ""}{r.gf - r.ga} · معدل الاستقبال {concededPerMatch} هدف/مباراة
      </p>

      <SectionTitle>جوائز المدرب</SectionTitle>
      {(c.awards ?? []).filter((a) => a.title.includes("مدرب")).length === 0 ? (
        <p className="rounded-2xl border border-dashed border-[var(--border)] p-5 text-center text-[var(--dim)]">
          لسه مفيش جوائز مدرب. أفضل مدرب في الشهر وأفضل مدرب في الموسم
          بيتسجلوا هنا. 🏅
        </p>
      ) : (
        <ul className="space-y-2">
          {(c.awards ?? []).filter((a) => a.title.includes("مدرب")).slice(0, 15).map((a, i) => (
            <li key={i} className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
              <span aria-hidden className="text-2xl">🏅</span>
              <span className="min-w-0">
                <span className="block font-bold">{a.title} · موسم {a.seasonLabel}</span>
                <span className="block text-sm text-[var(--dim)]">
                  {a.detail}{a.clubName ? ` · ${a.clubName}` : ""}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}

      <SectionTitle>البطولات</SectionTitle>
      {c.trophies.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-[var(--border)] p-5 text-center text-[var(--dim)]">
          لسه مفيش بطولات في دولابك. أول لقب جاي يا كابتن! 🏆
        </p>
      ) : (
        <ul className="space-y-2">
          {(() => {
            // Group titles by competition: «الدوري المصري الممتاز ×3» with
            // the winning seasons (and clubs, when more than one) beneath.
            const groups = new Map<string, typeof c.trophies>();
            for (const t of c.trophies) {
              const list = groups.get(t.title) ?? [];
              list.push(t);
              groups.set(t.title, list);
            }
            return [...groups.entries()]
              .sort((a, b) => b[1].length - a[1].length
                || (b[1][b[1].length - 1]?.seasonLabel ?? "")
                  .localeCompare(a[1][a[1].length - 1]?.seasonLabel ?? ""))
              .map(([title, wins]) => {
                const clubs = [...new Set(wins.map((w) => w.clubName))];
                const detail = clubs.length === 1
                  ? `${clubs[0]} · ${wins.map((w) => w.seasonLabel).join(" · ")}`
                  : wins.map((w) => `${w.seasonLabel} (${w.clubName})`).join(" · ");
                return (
                  <li key={title} className="flex items-center gap-3 rounded-2xl border border-[var(--gold)] bg-[var(--surface)] p-3">
                    <span aria-hidden className="text-2xl">🏆</span>
                    <span className="min-w-0">
                      <span className="block font-bold">
                        {title}
                        {wins.length > 1 && (
                          <span className="text-[var(--gold)]"> ×{wins.length}</span>
                        )}
                      </span>
                      <span className="block text-sm text-[var(--dim)]">{detail}</span>
                    </span>
                  </li>
                );
              });
          })()}
        </ul>
      )}

      <SectionTitle>سجل التدريب</SectionTitle>
      <CoachingHistory career={c} contractClub={props.contractClub} />

      {c.log.length > 0 && (
        <>
          <SectionTitle>آخر أخبار مسيرتك</SectionTitle>
          <ul className="space-y-1.5 text-sm">
            {c.log.slice(0, 12).map((entry, i) => (
              <li key={i} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
                {entry}
              </li>
            ))}
          </ul>
        </>
      )}

      <SectionTitle>منطقة الخطر</SectionTitle>
      <section className="rounded-3xl border border-[var(--danger)] bg-[var(--surface)] p-4"
        aria-label="مسح المسيرة">
        <div className="font-display text-lg font-extrabold text-[var(--danger)]">
          🗑️ مسح المسيرة
        </div>
        <p className="mt-1 text-sm text-[var(--dim)]">
          هيمسح كل حاجة: العقد والموسم والكوين والخبرة والرخصة والبطولات
          والسجل، واللعبة هتبدأ من الصفر خالص. الخطوة دي ما فيهاش رجوع.
        </p>
        {!confirmDelete ? (
          <button type="button" onClick={() => setConfirmDelete(true)}
            aria-label="مسح المسيرة بالكامل والبدء من جديد"
            className="mt-3 w-full rounded-xl border border-[var(--danger)] py-3 font-extrabold text-[var(--danger)]">
            مسح المسيرة والبدء من جديد
          </button>
        ) : (
          <div className="mt-3 space-y-2">
            <p className="font-bold text-[var(--danger)]">
              متأكد؟ مسيرتك كلها هتتمسح نهائياً ومش هتقدر ترجعها.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={props.onDeleteCareer}
                aria-label="تأكيد مسح المسيرة نهائياً"
                className="rounded-xl bg-[var(--danger)] py-3 font-extrabold text-white">
                أيوه، امسح نهائياً
              </button>
              <button type="button" onClick={() => setConfirmDelete(false)}
                aria-label="إلغاء مسح المسيرة"
                className="rounded-xl border border-[var(--border)] bg-[var(--bg)] py-3 font-bold">
                إلغاء
              </button>
            </div>
          </div>
        )}
      </section>
    </main>
  );
}

function ClubScreen(props: {
  career: CareerState;
  club: Club;
  season: SeasonState | null;
  eff: ReturnType<typeof effectiveClubs>;
  resolveClub: (id: string | null | undefined) => Club | null;
  window: "summer" | "winter" | null;
  date: Date;
  onBack: () => void;
  onSeason: () => void;
  onResign: () => void;
  onRequestRenewal: (seasons: number) => void;
  onOpenManagerOffer: (offerId: string) => void;
  updateCareer: (mutator: (draft: CareerState) => void) => void;
  showNotice: (text: string) => void;
  onSquadChanged: () => void;
}) {
  const { career, club, season } = props;
  const [tab, setTab] = useState<"economy" | "facilities" | "market" | "contracts" | "calendar" | "contract">("economy");
  const fac = facilitiesOf(career, club);
  const budget = budgetOf(career, club);
  const cal = seasonCalendar(career.seasonYear, season?.totalRounds ?? 38);
  const pendingOffers = career.offersIn.filter((o) => o.status === "pending");

  function upgradeFacility(id: FacilityId) {
    const level = fac[id];
    if (level >= FACILITY_MAX) return;
    const cost = facilityUpgradeCost(club, level);
    if (budget < cost) {
      props.showNotice(`ميزانية ${club.nameAr} ${fmtMoney(budget, club)} مش كفاية، التطوير محتاج ${fmtMoney(cost, club)}. بيع لاعب أو اكسب ماتشات على ملعبك.`);
      return;
    }
    const info = FACILITY_INFO.find((f) => f.id === id);
    props.updateCareer((d) => {
      const current = facilitiesOf(d, club);
      d.facilities[club.id] = { ...current, [id]: current[id] + 1 };
      d.budgets[club.id] = budgetOf(d, club) - cost;
      pushLog(d, `طورت ${info?.name} في ${club.nameAr} للمستوى ${level + 1} مقابل ${fmtMoney(cost, club)}.`);
    });
    props.showNotice(`${info?.icon} ${info?.name} بقى مستوى ${level + 1}!`);
  }

  const economy = clubEconomyOf(career, club);
  const quote = ticketQuote(club, fac, economy.ticketRatio, {
    popularity: career.popularity,
  });
  const offers = sponsorOffers(club, career.popularity, career.trophies.length);
  const seasonIncomeTotal = economy.seasonIncome.ticketsM
    + economy.seasonIncome.awayShareM + economy.seasonIncome.resultPrizeM
    + economy.seasonIncome.sponsorM + economy.seasonIncome.trophyPrizeM;
  const fmtTicket = (price: number) =>
    `${price.toLocaleString("ar-EG", { maximumFractionDigits: 2 })} ${currencyOf(club).code}`;

  function setTicketRatio(ratio: number) {
    const next = Math.max(0.5, Math.min(2.5, Math.round(ratio * 10) / 10));
    props.updateCareer((d) => {
      ensureClubEconomy(d, club).ticketRatio = next;
    });
    const q = ticketQuote(club, fac, next, { popularity: career.popularity });
    props.showNotice(`🎟️ سعر التذكرة بقى ${fmtTicket(q.ticketPrice)}، والحضور المتوقع حوالي ${q.attendance.toLocaleString("ar-EG")} وعائد التذاكر ${fmtMoney(q.revenueM, club)} في مباراة بيتية عادية.`);
  }

  function chooseSponsor(offerId: string) {
    const offer = offers.find((o) => o.id === offerId);
    if (!offer) return;
    let result: ReturnType<typeof signSponsor> | null = null as ReturnType<typeof signSponsor> | null;
    props.updateCareer((d) => {
      result = signSponsor(d, club, offer);
      if (result.ok) {
        pushLog(d, result.message);
        addNotification(d, "board", `عقد إعلانات ${club.nameAr} 📣`,
          `${result.message} قيمة العقد ${fmtMoney(offer.annualM, club)} في الموسم، وتوصل على دفعات كل 5 مباريات رسمية.`, null);
      }
    });
    props.showNotice(result?.message ?? "معرفناش نوقع عقد الإعلانات.");
  }

  return (
    <main className="mx-auto max-w-3xl px-4 pb-28">
      <header className="flex items-center gap-3 pt-6">
        <button type="button" onClick={props.onBack} aria-label="رجوع"
          className="shrink-0 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1">
          → رجوع
        </button>
        <Shield club={club} size={44} />
        <div className="min-w-0">
          <h2 className="font-display text-2xl font-bold leading-tight">إدارة {club.nameAr}</h2>
          <p className="text-sm text-[var(--dim)]">
            {leagueOf(club)?.nameAr} · {fmtDate(props.date)}
          </p>
        </div>
      </header>

      <div className="mt-4 grid grid-cols-2 gap-2">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 text-center">
          <div className="font-display text-xl font-extrabold text-[var(--gold)]">
            {fmtMoney(budget, club)}
          </div>
          <div className="text-xs text-[var(--dim)]">
            ميزانية النادي ({currencyOf(club).code}) للانتقالات والمنشآت
            <span className="block">رواتب اللاعبين: {fmtMoney(wageBillM(club), club)} / موسم</span>
          </div>
        </div>
        <div className={`rounded-2xl border p-3 text-center ${
          props.window ? "border-[var(--accent)] bg-[var(--surface2)]" : "border-[var(--border)] bg-[var(--surface)]"
        }`}>
          <div className="font-display text-xl font-extrabold">
            {props.window === "summer" ? "فترة الانتقالات الصيفية مفتوحة"
              : props.window === "winter" ? "فترة الانتقالات الشتوية مفتوحة"
              : "سوق الانتقالات مغلق"}
          </div>
          <div className="text-xs text-[var(--dim)]">
            الصيفية {fmtDate(cal.summerWindow.from)} – {fmtDate(cal.summerWindow.to)} ·
            الشتوية {fmtDate(cal.winterWindow.from)} – {fmtDate(cal.winterWindow.to)}
          </div>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-1.5" role="tablist" aria-label="أقسام إدارة النادي">
        {([
          ["economy", "الاستاد والإعلانات"],
          ["facilities", "المنشآت"],
          ["market", `الانتقالات${pendingOffers.length > 0 ? ` (${pendingOffers.length})` : ""}`],
          ["contracts", `عقود اللاعبين${expiringPlayers(club, career.seasonYear).length > 0 ? ` ⚠️${expiringPlayers(club, career.seasonYear).length}` : ""}`],
          ["calendar", "التقويم"],
          ["contract", "العقد"],
        ] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`rounded-xl px-0.5 py-2 text-[12px] font-bold leading-tight ${
              tab === id
                ? "bg-[var(--accent)] text-[var(--on-accent)]"
                : "border border-[var(--border)] bg-[var(--surface)]"
            }`}>
            {label}
          </button>
        ))}
      </div>

      {tab === "economy" && (
        <section className="mt-4 space-y-3" aria-label="الاستاد والإعلانات">
          <div className="rounded-3xl border border-[var(--gold)] bg-[var(--surface)] p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-lg font-bold">🏟️ الاستاد</h3>
              <span className="text-[var(--gold)]" aria-label={`مستوى الاستاد ${fac.stadium} من ${FACILITY_MAX}`}>
                {"★".repeat(fac.stadium)}<span className="text-[var(--dim)]">{"★".repeat(FACILITY_MAX - fac.stadium)}</span>
              </span>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-2xl bg-[var(--bg)] p-2.5">
                <div className="font-display font-extrabold">{quote.capacity.toLocaleString("ar-EG")}</div>
                <div className="text-[11px] text-[var(--dim)]">سعة الاستاد</div>
              </div>
              <div className="rounded-2xl bg-[var(--bg)] p-2.5">
                <div className="font-display font-extrabold">{quote.attendance.toLocaleString("ar-EG")}</div>
                <div className="text-[11px] text-[var(--dim)]">حضور متوقع ({Math.round(quote.attendanceRate * 100)}%)</div>
              </div>
              <div className="rounded-2xl bg-[var(--bg)] p-2.5">
                <div className="font-display font-extrabold text-[var(--gold)]">{fmtMoney(quote.revenueM, club)}</div>
                <div className="text-[11px] text-[var(--dim)]">عائد تذاكر مباراة بيتية</div>
              </div>
            </div>
            <p className="mt-3 text-sm text-[var(--dim)]">
              سعر التذكرة الحالي <b className="text-[var(--text)]">{fmtTicket(quote.ticketPrice)}</b>
              {" "}(السعر العادل حوالي {fmtTicket(quote.fairTicketPrice)}).
              ارفع السعر فيزيد عائد التذكرة الواحدة لكن الحضور يقل، ولو غليته قوي
              الجمهور يزعل وشعبيتك تنزل. المباريات الكبيرة والديربيات تجيب حضوراً أعلى.
            </p>
            <div className="mt-3 flex items-center gap-2">
              <button type="button" aria-label="خفض سعر التذكرة"
                onClick={() => setTicketRatio(economy.ticketRatio - 0.1)}
                className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] py-2.5 font-extrabold">− أرخص</button>
              <div className="min-w-20 text-center font-display text-lg font-extrabold" aria-label="مستوى سعر التذكرة">
                ×{economy.ticketRatio.toFixed(1)}
              </div>
              <button type="button" aria-label="رفع سعر التذكرة"
                onClick={() => setTicketRatio(economy.ticketRatio + 0.1)}
                className="flex-1 rounded-xl bg-[var(--accent)] py-2.5 font-extrabold text-[var(--on-accent)]">أغلى +</button>
            </div>
            <div className="mt-2 grid grid-cols-4 gap-1.5">
              {([0.7, 1, 1.4, 1.8] as const).map((ratio) => (
                <button key={ratio} type="button" onClick={() => setTicketRatio(ratio)}
                  aria-label={`ضبط سعر التذكرة على ${ratio} من السعر العادل`}
                  className={`rounded-xl py-2 text-sm font-bold ${Math.abs(economy.ticketRatio - ratio) < 0.01
                    ? "bg-[var(--gold)] text-black"
                    : "border border-[var(--border)] bg-[var(--bg)]"}`}>
                  {ratio === 0.7 ? "شعبي ×0.7" : ratio === 1 ? "عادل ×1" : ratio === 1.4 ? "مربح ×1.4" : "فاخر ×1.8"}
                </button>
              ))}
            </div>
            {fac.stadium < FACILITY_MAX ? (
              <button type="button" onClick={() => upgradeFacility("stadium")}
                aria-label={`تطوير الاستاد للمستوى ${fac.stadium + 1} مقابل ${fmtMoney(facilityUpgradeCost(club, fac.stadium), club)}`}
                className="mt-3 w-full rounded-xl bg-[var(--gold)] py-2.5 font-extrabold text-black">
                طوّر الاستاد للمستوى {fac.stadium + 1} · سعة {stadiumCapacity(club, { ...fac, stadium: fac.stadium + 1 }).toLocaleString("ar-EG")} · {fmtMoney(facilityUpgradeCost(club, fac.stadium), club)}
              </button>
            ) : (
              <p className="mt-3 rounded-xl bg-[var(--surface2)] py-2.5 text-center font-bold text-[var(--accent)]">الاستاد في أعلى مستوى ✓</p>
            )}
            <p className="mt-2 text-xs text-[var(--dim)]">
              كل مباراة لها عائد: على أرضك تذاكر + مكافأة نتيجة، وخارج أرضك حصة بث وسفر
              أقل + مكافأة نتيجة. الفوز أعلى من التعادل والخسارة، وتفصيل العائد يظهر بعد كل مباراة.
            </p>
          </div>

          <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <h3 className="font-display text-lg font-bold">📣 إعلانات النادي والرعاية</h3>
            {economy.sponsor ? (
              <div className="mt-2 rounded-2xl bg-[var(--bg)] p-3 text-sm">
                <b>{economy.sponsor.nameAr}</b> · {fmtMoney(economy.sponsor.annualM, club)} في الموسم
                · باقي {economy.sponsor.seasonsLeft} {economy.sponsor.seasonsLeft === 1 ? "موسم" : "مواسم"}
                <span className="block text-[var(--dim)]">
                  وصل الموسم ده {fmtMoney(economy.sponsorPaidThisSeasonM, club)} من دفعات العقد،
                  والدفعة الجاية بعد {Math.max(0, 5 - economy.sponsorMatches)} مباريات رسمية.
                  {economy.sponsor.seasonsLeft <= 1 ? " تقدر تجدد من العروض تحت." : ""}
                </span>
              </div>
            ) : (
              <p className="mt-1 text-sm text-[var(--dim)]">
                لسه مفيش عقد إعلانات. اختر راعياً: مكافأة توقيع فورية، وباقي قيمة العقد
                توصل على دفعات كل 5 مباريات رسمية وتدخل ميزانية النادي.
              </p>
            )}
            <div className="mt-3 space-y-2">
              {offers.map((offer) => {
                const blocked = Boolean(offer.lockedReason)
                  || Boolean(economy.sponsor && economy.sponsor.seasonsLeft > 1);
                return (
                  <div key={offer.id} className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-bold">{offer.nameAr}</div>
                        <div className="text-xs text-[var(--dim)]">{offer.descAr}</div>
                      </div>
                      <div className="shrink-0 text-left">
                        <div className="font-display font-extrabold text-[var(--gold)]">{fmtMoney(offer.annualM, club)}</div>
                        <div className="text-[11px] text-[var(--dim)]">/ موسم · {offer.years} {offer.years === 1 ? "موسم" : "مواسم"}</div>
                      </div>
                    </div>
                    <div className="mt-1 text-xs text-[var(--dim)]">
                      مكافأة توقيع فورية {fmtMoney(offer.signingBonusM, club)}
                      {offer.lockedReason ? ` · 🔒 ${offer.lockedReason}` : ""}
                    </div>
                    <button type="button" disabled={blocked} onClick={() => chooseSponsor(offer.id)}
                      aria-label={`${economy.sponsor ? "تجديد" : "توقيع"} عقد ${offer.nameAr}`}
                      className="mt-2 w-full rounded-xl bg-[var(--accent)] py-2.5 font-bold text-[var(--on-accent)] disabled:cursor-not-allowed disabled:opacity-40">
                      {economy.sponsor && economy.sponsor.seasonsLeft > 1
                        ? "عندك عقد شغال"
                        : economy.sponsor ? `جدد مع ${offer.nameAr}` : `وقّع مع ${offer.nameAr}`}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <h3 className="font-display font-bold">💰 دخل النادي الموسم ده</h3>
            <ul className="mt-2 space-y-1.5 text-sm">
              <li className="flex justify-between"><span>🎟️ تذاكر الاستاد</span><b>{fmtMoney(economy.seasonIncome.ticketsM, club)}</b></li>
              <li className="flex justify-between"><span>✈️ حصص المباريات الخارجية</span><b>{fmtMoney(economy.seasonIncome.awayShareM, club)}</b></li>
              <li className="flex justify-between"><span>⚽ مكافآت النتائج</span><b>{fmtMoney(economy.seasonIncome.resultPrizeM, club)}</b></li>
              <li className="flex justify-between"><span>📣 الإعلانات والرعاية</span><b>{fmtMoney(economy.seasonIncome.sponsorM, club)}</b></li>
              <li className="flex justify-between"><span>🏆 جوائز البطولات</span><b>{fmtMoney(economy.seasonIncome.trophyPrizeM, club)}</b></li>
              <li className="flex justify-between border-t border-[var(--border)] pt-2 text-base">
                <span>الإجمالي</span><b className="text-[var(--gold)]">{fmtMoney(seasonIncomeTotal, club)}</b>
              </li>
            </ul>
            <p className="mt-2 text-xs text-[var(--dim)]">
              الدخل ده بيتضاف لميزانية النادي أول بأول عشان تقدر تشتري لاعبين وتطور المنشآت.
            </p>
          </div>
        </section>
      )}

      {tab === "facilities" && (
        <section className="mt-4 space-y-3" aria-label="منشآت النادي">
          <p className="text-sm text-[var(--dim)]">
            طوّر منشآت النادي من ميزانيته عشان لاعبيك يتطوروا أسرع والإصابات تقل.
            تطوير الاستاد وسعر التذكرة والإعلانات في خانة «الاستاد والإعلانات».
          </p>
          {FACILITY_INFO.filter((info) => info.id !== "stadium").map((info) => {
            const level = fac[info.id];
            const cost = level < FACILITY_MAX ? facilityUpgradeCost(club, level) : null;
            return (
              <div key={info.id} className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-lg font-bold">{info.icon} {info.name}</h3>
                  <span aria-label={`المستوى ${level} من ${FACILITY_MAX}`} className="text-[var(--gold)]">
                    {"★".repeat(level)}<span className="text-[var(--dim)]">{"★".repeat(FACILITY_MAX - level)}</span>
                  </span>
                </div>
                <p className="mt-1 text-sm text-[var(--dim)]">{info.desc(level)}</p>
                {cost !== null ? (
                  <button type="button" onClick={() => upgradeFacility(info.id)}
                    aria-label={`تطوير ${info.name} للمستوى ${level + 1} مقابل ${fmtMoney(cost, club)}`}
                    className="mt-3 w-full rounded-xl bg-[var(--accent)] py-2.5 font-bold text-[var(--on-accent)]">
                    طوّر للمستوى {level + 1} · {fmtMoney(cost, club)}
                  </button>
                ) : (
                  <p className="mt-3 rounded-xl bg-[var(--surface2)] py-2.5 text-center font-bold text-[var(--accent)]">
                    أعلى مستوى ✓
                  </p>
                )}
              </div>
            );
          })}
          <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <h3 className="font-display font-bold">تطور لاعبيك من التدريب</h3>
            {(() => {
              const grown = club.players
                .map((p) => ({
                  player: p,
                  growth: career.growth[props.eff.keyOf.get(`${club.id}|${p.name}`) ?? ""] ?? 0,
                }))
                .filter((x) => x.growth >= 0.5)
                .sort((a, b) => b.growth - a.growth)
                .slice(0, 8);
              return grown.length === 0 ? (
                <p className="mt-1 text-sm text-[var(--dim)]">
                  لسه مفيش تطور ملحوظ. العب جولات الموسم ومركز التدريب هيطور لاعبيك،
                  خصوصاً الشباب.
                </p>
              ) : (
                <ul className="mt-2 space-y-1 text-sm">
                  {grown.map(({ player, growth }) => (
                    <li key={player.name} className="flex justify-between">
                      <span className="font-bold"><bdi dir="ltr">{player.name}</bdi>
                        <span className="text-[var(--dim)]"> · {player.age ?? "—"} سنة</span>
                      </span>
                      <span className="font-bold text-[var(--accent)]">
                        ريت {player.rating} (+{Math.round(growth)})
                      </span>
                    </li>
                  ))}
                </ul>
              );
            })()}
          </div>
          <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <h3 className="font-display font-bold">🌱 ناشئين بيكبروا وكبار بيقربوا من الاعتزال</h3>
            <p className="mt-1 text-sm text-[var(--dim)]">
              الشباب بيتطوروا كل موسم ناحية سقفهم، والكبار مستواهم بيتراجع
              تدريجياً لحد الاعتزال. الأكاديمية بتطلع جيل جديد كل موسم.
            </p>
            <div className="mt-2 grid gap-3 sm:grid-cols-2">
              <div>
                <div className="font-bold text-[var(--accent)]">أبرز الشباب (23 سنة أو أقل)</div>
                <ul className="mt-1 space-y-1 text-sm">
                  {club.players.filter((x) => (x.age ?? 99) <= 23)
                    .sort((a, b) => b.rating - a.rating).slice(0, 6)
                    .map((x) => (
                      <li key={x.name} className="flex justify-between gap-2">
                        <span className="truncate"><bdi dir="ltr">{x.name}</bdi>
                          <span className="text-[var(--dim)]"> · {x.age} سنة</span></span>
                        <b>{x.rating}</b>
                      </li>
                    ))}
                </ul>
              </div>
              <div>
                <div className="font-bold text-[var(--gold)]">الخبرات (33 سنة أو أكثر)</div>
                <ul className="mt-1 space-y-1 text-sm">
                  {club.players.filter((x) => (x.age ?? 0) >= 33)
                    .sort((a, b) => (b.age ?? 0) - (a.age ?? 0)).slice(0, 6)
                    .map((x) => (
                      <li key={x.name} className="flex justify-between gap-2">
                        <span className="truncate"><bdi dir="ltr">{x.name}</bdi>
                          <span className="text-[var(--dim)]"> · {x.age} سنة</span></span>
                        <b>{x.rating}</b>
                      </li>
                    ))}
                  {club.players.every((x) => (x.age ?? 0) < 33) && (
                    <li className="text-[var(--dim)]">مفيش لاعبين كبار في السن حالياً.</li>
                  )}
                </ul>
              </div>
            </div>
          </div>
        </section>
      )}

      {tab === "market" && (
        <MarketTab
          career={career}
          club={club}
          eff={props.eff}
          resolveClub={props.resolveClub}
          window={props.window}
          cal={cal}
          updateCareer={props.updateCareer}
          showNotice={props.showNotice}
          onSquadChanged={props.onSquadChanged}
        />
      )}

      {tab === "contracts" && (
        <ContractsTab
          career={career}
          club={club}
          eff={props.eff}
          updateCareer={props.updateCareer}
          showNotice={props.showNotice}
          onSquadChanged={props.onSquadChanged}
        />
      )}

      {tab === "calendar" && (
        <section className="mt-4" aria-label="تقويم الموسم">
          <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <h3 className="font-display font-bold">موسم {seasonLabel(career.seasonYear)}</h3>
            <ul className="mt-2 space-y-1.5 text-sm">
              <li>🗓️ بداية الموسم: <b>{fmtDate(cal.start)}</b> (الجولة 1)</li>
              <li>🏁 نهاية الموسم: <b>{fmtDate(cal.end)}</b> (الجولة {season?.totalRounds ?? 38})</li>
              <li>☀️ الانتقالات الصيفية: {fmtDate(cal.summerWindow.from)} – {fmtDate(cal.summerWindow.to)}</li>
              <li>❄️ الانتقالات الشتوية: {fmtDate(cal.winterWindow.from)} – {fmtDate(cal.winterWindow.to)}</li>
              <li>📍 النهاردة في اللعبة: <b>{fmtDate(props.date)}</b>
                {props.window ? " · السوق مفتوح" : " · السوق مغلق"}</li>
            </ul>
            <p className="mt-2 text-xs text-[var(--dim)]">
              الانتقالات مسموحة في الفترتين بس زي الواقع. التاريخ بيتقدم مع كل جولة تلعبها.
            </p>
          </div>
          {season ? (
            <>
              <h3 className="font-display mt-4 font-bold">
                جدول مباريات {club.nameAr} الموحد
              </h3>
              <p className="mt-1 text-xs text-[var(--dim)]">
                الدوري والكأس والبطولة القارية في جدول واحد بتواريخها.
              </p>
              <ol className="mt-3 space-y-1.5">
                {buildSchedule(season, career).map((entry) => {
                  const home = props.resolveClub(entry.homeId);
                  const away = entry.awayId ? props.resolveClub(entry.awayId) : null;
                  return (
                    <li key={entry.key}
                      className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-sm ${
                        entry.isNext
                          ? "border-[var(--gold)] bg-[var(--surface2)] font-bold"
                          : entry.kind !== "league"
                            ? "border-[var(--gold)]/60 bg-[var(--surface)]"
                            : "border-[var(--border)] bg-[var(--surface)]"
                      }`}>
                      <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-bold ${
                        entry.kind === "league"
                          ? "bg-[var(--bg)] text-[var(--accent)]"
                          : "bg-[var(--gold)] text-black"
                      }`}>
                        {entry.kind === "league" ? "🏟️" : entry.kind === "cup" ? "🏆" : "⭐"}{" "}
                        {entry.compLabel} · {fmtDate(entry.date)}
                      </span>
                      <span className="min-w-0 flex-1 truncate">
                        {home?.nameAr} × {away ? away.nameAr : "يتحدد لاحقاً"}
                      </span>
                      {entry.played && !entry.scoreKnown ? (
                        <span className="shrink-0" aria-label="انتهت البطولة">🏆</span>
                      ) : entry.played ? (
                        <span className="font-display shrink-0 font-extrabold">
                          {entry.homeGoals} - {entry.awayGoals}
                          {entry.shootout ? ` (ترجيح ${entry.shootout})` : ""}
                        </span>
                      ) : entry.isNext ? (
                        <button type="button" onClick={props.onSeason}
                          className="shrink-0 rounded-lg bg-[var(--accent)] px-2.5 py-1 font-bold text-[var(--on-accent)]">
                          العبها
                        </button>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            </>
          ) : (
            <p className="mt-3 rounded-2xl border border-dashed border-[var(--border)] p-5 text-center text-[var(--dim)]">
              مفيش موسم شغال حالياً.
            </p>
          )}
        </section>
      )}

      {tab === "contract" && career.contract && (
        <section className="mt-4" aria-label="عقدك مع النادي">
          <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <h3 className="font-display font-bold">عقدك مع {club.nameAr}</h3>
            <ul className="mt-2 space-y-1.5 text-sm">
              <li>المدة: {career.contract.seasonsTotal} {career.contract.seasonsTotal === 1 ? "موسم" : "مواسم"}
                {" "}· باقي {career.contract.seasonsLeft}</li>
              <li>الراتب: {career.contract.salaryCoins} كوين كل موسم</li>
              <li>مكافأة تحقيق المهام: +{career.contract.bonusCoins} كوين</li>
              <li>خصم الفشل: -{career.contract.penaltyCoins} كوين</li>
              <li>وقعته في موسم {seasonLabel(career.contract.signedYear)}</li>
            </ul>
            <h4 className="mt-3 font-bold">مهام هذا الموسم</h4>
            <ul className="mt-1 space-y-1 text-sm">
              {career.contract.objectives.map((obj) => (
                <li key={obj.id}>🎯 {obj.label} · مكافأة {obj.rewardCoins}🪙</li>
              ))}
            </ul>
          </div>
          <div className="mt-4 rounded-3xl border border-[var(--gold)] bg-[var(--surface)] p-4">
            <h3 className="font-display font-bold">✍️ طلب تجديد العقد</h3>
            <p className="mt-1 text-sm text-[var(--dim)]">
              لو أداؤك كويس مع {club.nameAr} الإدارة هتوافق على تمديد عقدك
              وترفع راتبك 10%. التجديد بيتناقش لما يبقى في العقد موسمين أو أقل،
              وأقصى مدة عقد {MAX_CONTRACT_SEASONS} مواسم، وتمديد واحد بس في الموسم — زي الواقع.
              ولما العقد ينتهي بعد موسم كويس، الإدارة نفسها هتعرض عليك التجديد.
            </p>
            <RenewalControls contract={career.contract} seasonYear={career.seasonYear}
              currentRound={props.season?.currentRound ?? 1}
              onRequestRenewal={props.onRequestRenewal} solid />
          </div>
          {(() => {
            const board = career.boards?.[club.id];
            if (!board) return null;
            return (
              <div className="mt-4 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
                <h3 className="font-display font-bold">🏛️ مجلس الإدارة ورئيس النادي</h3>
                <p className="mt-1 text-sm text-[var(--dim)]">
                  شخصية الرئيس: <b className="text-[var(--text)]">{BOARD_PERSONALITY_AR[board.personality]}</b>
                  {" "}· مزاجه منك: <b className="text-[var(--text)]">{boardMoodLabel(board.mood)}</b>
                  {" "}({Math.round(board.mood)})
                </p>
                <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-[var(--bg)]" aria-hidden>
                  <div className={`h-full rounded-full ${board.mood >= 0 ? "bg-[var(--accent)]" : "bg-[var(--danger)]"}`}
                    style={{ width: `${Math.max(3, (board.mood + 100) / 2)}%` }} />
                </div>
                {board.promise && board.promise.status === "active" && (
                  <p className="mt-2 rounded-xl bg-[var(--bg)] px-3 py-2 text-sm">
                    🤝 {board.promise.text}
                  </p>
                )}
                {board.lastBudgetNote && (
                  <p className="mt-2 text-sm text-[var(--dim)]">💰 {board.lastBudgetNote}</p>
                )}
                <p className="mt-2 text-xs text-[var(--dim)]">
                  النتائج والديربيات بتحرك مزاج الرئيس: سلسلة فوز تجيب دعم ميزانية،
                  وسلسلة خسارة تجمد فلوس وتقربك من الإقالة، خصوصاً لو الرئيس متقلب أو عاطفي.
                  رواتب لاعبيك {fmtMoney(wageBillM(club), club)} في الموسم وبتتخصم من الميزانية كل موسم جديد.
                </p>
              </div>
            );
          })()}
          <ManagerOfferCards career={career} resolveClub={props.resolveClub}
            onOpen={props.onOpenManagerOffer} />
          {(() => {
            const pos = season && season.myClubId === club.id && !seasonFinished(season)
              ? myPosition(season) : null;
            const count = LEAGUES.find((l) => l.id === club.leagueId)?.clubs.length ?? 20;
            const att = managerAttractiveness(career, pos, count);
            return (
              <div className="mt-4 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
                <h3 className="font-display font-bold">💼 عروض انتقال ليك انت كمدرب</h3>
                <p className="mt-1 text-sm text-[var(--dim)]">
                  جاذبيتك للأندية الكبيرة دلوقتي <b className="text-[var(--gold)]">{att.score}</b>
                  {" "}(شعبية {Math.round(career.popularity)}% + نتائجك ومركزك وبطولاتك).
                  {att.score >= 52
                    ? " سمعتك ونتائجك كويسة، فالأندية الأكبر ممكن تيجي لك بعرض في فترة الانتقالات الصيفية أو الشتوية."
                    : " لسه بدري: ارفع شعبيتك وحقق نتائج حلوة، وساعتها الأندية الأكبر هتيجي لك بعرض في فترات الانتقالات."}
                  {" "}لو قبلت عرضاً هيتخصم منك قيمة فسخ عقدك الحالي (
                  {releaseClauseCoins(career.contract)} كوين) من كوينك، وتقدر تتفاوض مع النادي الجديد
                  على المرتب والمكافأة قبل ما توقع. العروض بتيجي في فترات الانتقالات بس وبتنتهي لما تقفل.
                </p>
              </div>
            );
          })()}
          <ResignBox
            cost={Math.round(career.contract.salaryCoins * career.contract.seasonsLeft * 0.6)}
            clubName={club.nameAr}
            onResign={props.onResign}
          />
        </section>
      )}
    </main>
  );
}

function ResignBox(props: { cost: number; clubName: string; onResign: () => void }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <div className="mt-4 rounded-3xl border border-[var(--danger)] bg-[var(--surface)] p-4">
      <h3 className="font-display font-bold text-[var(--danger)]">فسخ العقد والاستقالة</h3>
      <p className="mt-1 text-sm text-[var(--dim)]">
        تقدر تفسخ عقدك مع {props.clubName} في أي وقت، لكن هتخسر {props.cost} كوين
        شرطاً جزائياً من قيمة العقد وشعبيتك هتنزل 5%. الموسم هيكمل بنفس
        النتائج والترتيب، ولو وقعت مع نادٍ تاني هتكمل معاه نفس الموسم
        من نفس الجولة، مش من الأول.
      </p>
      {confirm ? (
        <div className="mt-3 flex gap-2">
          <button type="button" onClick={props.onResign}
            className="flex-1 rounded-xl bg-[var(--danger)] py-2.5 font-bold text-white">
            أيوه، افسخ واخسر {props.cost} كوين
          </button>
          <button type="button" onClick={() => setConfirm(false)}
            className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] py-2.5 font-bold">
            لا، أكمل
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => setConfirm(true)}
          className="mt-3 w-full rounded-xl border border-dashed border-[var(--danger)] py-2.5 font-bold text-[var(--danger)]">
          فسخ العقد مقابل {props.cost} كوين
        </button>
      )}
    </div>
  );
}


/**
 * Negotiate personal terms with a player: wage, contract duration and the
 * role you promise him. He can accept, counter on money, or refuse.
 */
function PlayerTermsModal(props: {
  player: Player;
  club: Club;
  title: string;
  subtitle: string;
  mode: "signing" | "renewal" | "precontract" | "free";
  currentWageM?: number;
  currentExpiry?: number;
  seasonYear: number;
  onSubmit: (terms: PlayerTerms) => {
    accepted: boolean; message: string; counterWageM?: number;
  };
  onClose: () => void;
}) {
  const { player, club } = props;
  const demand = playerDemand(player, club, {
    renewal: props.mode === "renewal", currentWageM: props.currentWageM,
  });
  const [wageM, setWageM] = useState(demand.wageM);
  const [duration, setDuration] = useState(
    Math.min(demand.maxDuration, Math.max(demand.minDuration, 3)),
  );
  const [role, setRole] = useState<SquadRole>(demand.role);
  const [message, setMessage] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const expiryYear = props.mode === "renewal"
    ? Math.max((props.currentExpiry ?? props.seasonYear) + duration,
        props.seasonYear + duration - 1)
    : props.mode === "precontract"
      ? props.seasonYear + duration
      : props.seasonYear + duration - 1;
  const signingBonus = roundMoney(wageM * duration * 0.1);

  function submit() {
    const result = props.onSubmit({ wageM, duration, role });
    setMessage(result.message);
    setAttempts((a) => a + 1);
    if (result.accepted) setDone(true);
    else if (result.counterWageM) setWageM(result.counterWageM);
  }

  return (
    <div className="fixed inset-0 z-40 flex items-end bg-black/70" role="dialog" aria-modal="true"
      aria-label={props.title}>
      <div className="max-h-[92vh] w-full overflow-y-auto rounded-t-3xl bg-[var(--surface)] p-4 pb-safe">
        <div className="flex items-center gap-3">
          <Shield club={club} size={42} />
          <div className="min-w-0 flex-1">
            <div className="font-display text-lg font-bold">{props.title}</div>
            <div className="text-sm text-[var(--dim)]">{props.subtitle}</div>
          </div>
          <button type="button" onClick={props.onClose} aria-label="إغلاق التفاوض مع اللاعب"
            className="rounded-full border border-[var(--border)] px-3 py-1 font-bold">✕</button>
        </div>

        <div className="mt-3 rounded-2xl bg-[var(--bg)] px-3 py-2.5 text-sm">
          <bdi dir="ltr" className="font-bold">{player.name}</bdi>
          {" "}· {positionLabel(player)}{player.age ? ` · ${player.age} سنة` : ""} · ريت {player.rating}
          <span className="block text-[var(--dim)]">
            وكيله بيطلب: راتب {fmtMoney(demand.wageM, club)} / موسم · دور {ROLE_AR[demand.role]}
            {" "}· مدة {demand.minDuration}–{demand.maxDuration} مواسم
            {props.currentWageM !== undefined
              ? ` · راتبه الحالي ${fmtMoney(props.currentWageM, club)}` : ""}
          </span>
        </div>

        {message && (
          <p className={`mt-3 rounded-2xl px-3 py-2.5 font-bold ${
            done ? "bg-[var(--surface2)] text-[var(--accent)]" : "bg-[var(--bg)]"
          }`}>{message}</p>
        )}

        {!done && (
          <>
            <div className="mt-4 text-center">
              <div className="text-sm text-[var(--dim)]">عرض الراتب في الموسم</div>
              <div className="font-display text-3xl font-extrabold text-[var(--gold)]">
                {fmtMoney(wageM, club)}
              </div>
              <div className="text-xs text-[var(--dim)]">
                + مكافأة توقيع {fmtMoney(signingBonus, club)} تتخصم من الميزانية مرة واحدة
              </div>
            </div>
            <div className="mt-3 grid grid-cols-4 gap-2">
              {[-0.1, -0.05, 0.05, 0.1].map((delta) => (
                <button key={delta} type="button"
                  onClick={() => setWageM(Math.max(0.001,
                    roundMoney(wageM * (1 + delta))))}
                  aria-label={`${delta > 0 ? "رفع" : "تقليل"} الراتب ${Math.abs(delta * 100)}%`}
                  className="rounded-xl border border-[var(--border)] bg-[var(--bg)] py-2 font-bold">
                  {delta > 0 ? "+" : ""}{delta * 100}%
                </button>
              ))}
            </div>
            <input
              type="range"
              min={Math.max(0.001, demand.wageM * 0.5)}
              max={demand.wageM * 1.8}
              step={Math.max(0.001, demand.wageM * 0.02)}
              value={wageM}
              onChange={(e) => setWageM(roundMoney(Number(e.target.value)))}
              aria-label="الراتب المعروض في الموسم"
              className="mt-3 w-full accent-[var(--accent)]"
            />

            <div className="mt-3 text-sm font-bold">
              {props.mode === "renewal" ? "مدة التمديد" : "مدة العقد"}
            </div>
            <div className="mt-1.5 grid grid-cols-5 gap-2">
              {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} type="button" onClick={() => setDuration(n)}
                  aria-pressed={duration === n}
                  aria-label={`مدة ${n} ${n === 1 ? "موسم" : "مواسم"}`}
                  className={`rounded-xl py-2 font-bold ${
                    duration === n
                      ? "bg-[var(--accent)] text-[var(--on-accent)]"
                      : "border border-[var(--border)] bg-[var(--bg)]"
                  }`}>
                  {n} {n === 1 ? "موسم" : "مواسم"}
                </button>
              ))}
            </div>
            <p className="mt-1 text-xs text-[var(--dim)]">
              العقد هيبقى حتى نهاية موسم {seasonLabel(expiryYear)}
              {props.mode === "precontract" ? "، واللاعب ينضم مجاناً من الموسم الجاي" : ""}.
              لو متجددش بعدها هيمشي مجاناً.
            </p>

            <div className="mt-3 text-sm font-bold">الدور الموعود في الفريق</div>
            <div className="mt-1.5 grid grid-cols-4 gap-2">
              {(["star", "starter", "rotation", "prospect"] as SquadRole[]).map((r) => (
                <button key={r} type="button" onClick={() => setRole(r)}
                  aria-pressed={role === r}
                  aria-label={`دور ${ROLE_AR[r]}`}
                  className={`rounded-xl px-1 py-2 text-[13px] font-bold ${
                    role === r
                      ? "bg-[var(--gold)] text-black"
                      : "border border-[var(--border)] bg-[var(--bg)]"
                  }`}>
                  {ROLE_AR[r]}
                </button>
              ))}
            </div>

            <button type="button" onClick={submit}
              className="font-display mt-4 w-full rounded-2xl bg-[var(--accent)] py-3.5 text-lg font-extrabold text-[var(--on-accent)]">
              قدم الشروط لـ{player.name}
            </button>
            <p className="mt-2 text-center text-xs text-[var(--dim)]">
              اللاعب ممكن يقبل أو يطلب راتب أعلى أو يرفض خالص حسب الراتب والمدة والدور
              {attempts > 0 ? ` · محاولة ${attempts + 1}` : ""}
            </p>
          </>
        )}
        {done && (
          <button type="button" onClick={props.onClose}
            className="font-display mt-4 w-full rounded-2xl bg-[var(--gold)] py-3 font-extrabold text-black">
            تمام يا كابتن ✍️
          </button>
        )}
      </div>
    </div>
  );
}

/** Player contracts: expiry, wage, role, renewal negotiation, release. */
function ContractsTab(props: {
  career: CareerState;
  club: Club;
  eff: ReturnType<typeof effectiveClubs>;
  updateCareer: (mutator: (draft: CareerState) => void) => void;
  showNotice: (text: string) => void;
  onSquadChanged: () => void;
}) {
  const { career, club } = props;
  const [renewing, setRenewing] = useState<Player | null>(null);
  const [releasing, setReleasing] = useState<string | null>(null);
  const players = [...club.players].sort((a, b) =>
    (a.contractExpiresYear ?? 9999) - (b.contractExpiresYear ?? 9999)
    || b.rating - a.rating);
  const expiring = expiringPlayers(club, career.seasonYear);

  function submitRenewal(player: Player, terms: PlayerTerms) {
    const key = props.eff.keyOf.get(`${club.id}|${player.name}`);
    if (!key) return { accepted: false, message: "حصلت مشكلة في بيانات اللاعب." };
    const verdict = evaluatePlayerTerms(player, club, terms, {
      renewal: true, currentWageM: player.wageM,
    });
    if (verdict.verdict !== "accept") {
      return {
        accepted: false, message: verdict.message,
        counterWageM: verdict.verdict === "counter" ? verdict.counterWageM : undefined,
      };
    }
    const bonus = roundMoney(terms.wageM * terms.duration * 0.1);
    if (budgetOf(career, club) < bonus) {
      return {
        accepted: false,
        message: `ميزانيتك ${fmtMoney(budgetOf(career, club), club)} مش كفاية لمكافأة التوقيع ${fmtMoney(bonus, club)}.`,
      };
    }
    props.updateCareer((d) => {
      d.budgets[club.id] = budgetOf(d, club) - bonus;
      const contract = setPlayerContract(d, key, club, terms, "renewal",
        player.contractExpiresYear);
      pushLog(d, `✍️ جددت عقد ${player.name} مع ${club.nameAr} حتى ${seasonLabel(contract.expiresYear)} براتب ${fmtMoney(terms.wageM, club)} في الموسم.`);
      addNotification(d, "player", `تجديد عقد ${player.name} ✍️`,
        `${player.name} جدد حتى نهاية موسم ${seasonLabel(contract.expiresYear)} براتب ${fmtMoney(terms.wageM, club)} في الموسم ودور ${ROLE_AR[terms.role]}.`, null);
      addPress(d, `${club.nameAr} يجدد عقد ${player.name}`,
        `أعلن ${club.nameAr} تجديد عقد ${player.name} حتى ${seasonLabel(contract.expiresYear)}، ليقطع الطريق على الأندية المهتمة بضمه مجاناً.`,
        "transfer", null);
    });
    props.onSquadChanged();
    return { accepted: true, message: verdict.message };
  }

  function releasePlayer(player: Player) {
    const key = props.eff.keyOf.get(`${club.id}|${player.name}`);
    if (!key) return;
    const seasonsLeft = Math.max(0,
      (player.contractExpiresYear ?? career.seasonYear) - career.seasonYear);
    const compensation = roundMoney((player.wageM ?? 0) * seasonsLeft * 0.3);
    props.updateCareer((d) => {
      if (compensation > 0) d.budgets[club.id] = budgetOf(d, club) - compensation;
      movePlayer(d, {
        key, playerName: player.name,
        fromClubId: club.id, toClubId: null, feeM: 0, kind: "free",
      });
      pushLog(d, `فسخت عقد ${player.name} بالتراضي${compensation > 0 ? ` مقابل تعويض ${fmtMoney(compensation, club)}` : ""} وبقى لاعباً حراً.`);
      addNotification(d, "player", `${player.name} بقى لاعباً حراً`,
        `تم فسخ عقد ${player.name} بالتراضي${compensation > 0 ? ` ودفعت تعويض ${fmtMoney(compensation, club)}` : ""}. أي نادٍ يقدر يوقع معاه مجاناً دلوقتي.`, null);
    });
    setReleasing(null);
    props.onSquadChanged();
    props.showNotice(`${player.name} بقى لاعباً حراً.`);
  }

  return (
    <section className="mt-4" aria-label="عقود لاعبي الفريق">
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
          <div className="font-display text-lg font-extrabold">{club.players.length}</div>
          <div className="text-xs text-[var(--dim)]">لاعب في القائمة</div>
        </div>
        <div className={`rounded-2xl border p-3 ${expiring.length > 0 ? "border-[var(--danger)] bg-[var(--surface)]" : "border-[var(--border)] bg-[var(--surface)]"}`}>
          <div className="font-display text-lg font-extrabold text-[var(--danger)]">{expiring.length}</div>
          <div className="text-xs text-[var(--dim)]">عقودهم بتخلص الموسم ده</div>
        </div>
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
          <div className="font-display text-lg font-extrabold text-[var(--gold)]">
            {fmtMoney(wageBillM(club), club)}
          </div>
          <div className="text-xs text-[var(--dim)]">رواتب الموسم كله</div>
        </div>
      </div>
      <p className="mt-3 text-sm text-[var(--dim)]">
        كل لاعب له عقد وراتب ودور وتاريخ انتهاء. جدد بدري بالتفاوض على الراتب
        والمدة والدور، لأن اللي عقده يخلص ومتجددش هيمشي <b>مجاناً</b> في نهاية
        الموسم، وأي نادٍ يقدر يخطفه باتفاق مسبق.
      </p>
      <div className="mt-3 space-y-1.5">
        {players.map((player) => {
          const expiry = player.contractExpiresYear ?? career.seasonYear + 9;
          const left = expiry - career.seasonYear;
          return (
            <div key={player.name}
              className={`rounded-2xl border px-3 py-2.5 ${
                left <= 0 ? "border-[var(--danger)] bg-[var(--surface)]"
                : left === 1 ? "border-[var(--gold)] bg-[var(--surface)]"
                : "border-[var(--border)] bg-[var(--surface)]"
              }`}>
              <div className="flex items-center gap-2.5">
                <span className="font-display w-8 text-center font-extrabold text-[var(--gold)]">
                  {player.num ?? "–"}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold">
                    <bdi dir="ltr">{player.name}</bdi>
                    <span className="text-[var(--dim)]"> · ريت {player.rating}</span>
                  </span>
                  <span className="block text-xs text-[var(--dim)]">
                    {positionLabel(player)}{player.age ? ` · ${player.age} سنة` : ""}
                    {player.squadRole ? ` · ${ROLE_AR[player.squadRole]}` : ""}
                    {player.wageM !== undefined
                      ? ` · راتب ${fmtMoney(player.wageM, club)}/موسم` : ""}
                    {(player.formDip ?? 0) > 0 ? " · 🚑 عائد من إصابة" : ""}
                  </span>
                  <span className={`block text-xs font-bold ${
                    left <= 0 ? "text-[var(--danger)]"
                    : left === 1 ? "text-[var(--gold)]" : "text-[var(--dim)]"
                  }`}>
                    {left <= 0
                      ? `⚠️ العقد بينتهي نهاية الموسم ده (${seasonLabel(expiry)}) — جدد أو هيمشي مجاناً`
                      : `العقد حتى نهاية موسم ${seasonLabel(expiry)} · باقي ${left + 1} مواسم شامل الموسم الحالي`}
                  </span>
                </span>
              </div>
              <div className="mt-2 flex gap-2">
                <button type="button" onClick={() => setRenewing(player)}
                  aria-label={`تجديد عقد ${player.name}`}
                  className="flex-1 rounded-xl bg-[var(--accent)] py-2 font-bold text-[var(--on-accent)]">
                  ✍️ جدد العقد
                </button>
                {releasing === player.name ? (
                  <>
                    <button type="button" onClick={() => releasePlayer(player)}
                      aria-label={`تأكيد فسخ عقد ${player.name}`}
                      className="flex-1 rounded-xl bg-[var(--danger)] py-2 font-bold text-white">
                      أيوه، افسخ وخليه حر
                    </button>
                    <button type="button" onClick={() => setReleasing(null)}
                      className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-bold">
                      لا
                    </button>
                  </>
                ) : (
                  <button type="button" onClick={() => setReleasing(player.name)}
                    aria-label={`فسخ عقد ${player.name} بالتراضي`}
                    className="rounded-xl border border-dashed border-[var(--danger)] px-3 py-2 font-bold text-[var(--danger)]">
                    فسخ
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {renewing && (
        <PlayerTermsModal
          player={renewing}
          club={club}
          title={`تجديد عقد ${renewing.name}`}
          subtitle={`${club.nameAr} · العقد الحالي حتى ${seasonLabel(renewing.contractExpiresYear ?? career.seasonYear)}`}
          mode="renewal"
          currentWageM={renewing.wageM}
          currentExpiry={renewing.contractExpiresYear}
          seasonYear={career.seasonYear}
          onSubmit={(terms) => submitRenewal(renewing, terms)}
          onClose={() => setRenewing(null)}
        />
      )}
    </section>
  );
}

interface Negotiation {
  playerKey: string;
  player: Player;
  seller: Club;
  offerM: number; // millions of seller currency
  askingM: number;
  rounds: number;
  message: string;
  done: boolean;
  counterM?: number; // seller's counter-offer the manager can accept outright
  stage: "fee" | "terms"; // club fee first, then the player's own terms
  feeM?: number; // agreed fee in seller currency
}

function MarketTab(props: {
  career: CareerState;
  club: Club;
  eff: ReturnType<typeof effectiveClubs>;
  resolveClub: (id: string | null | undefined) => Club | null;
  window: "summer" | "winter" | null;
  cal: ReturnType<typeof seasonCalendar>;
  updateCareer: (mutator: (draft: CareerState) => void) => void;
  showNotice: (text: string) => void;
  onSquadChanged: () => void;
}) {
  const { career, club } = props;
  const [leagueFilter, setLeagueFilter] = useState<string>("all");
  const [posFilter, setPosFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [ownSearch, setOwnSearch] = useState("");
  const [visibleMarket, setVisibleMarket] = useState(30);
  const [visibleOwn, setVisibleOwn] = useState(18);
  const [neg, setNeg] = useState<Negotiation | null>(null);
  const [freeNeg, setFreeNeg] = useState<{
    key: string; player: Player; origClub: Club;
  } | null>(null);
  const [preNeg, setPreNeg] = useState<{
    key: string; player: Player; seller: Club;
  } | null>(null);
  const budget = budgetOf(career, club);
  const freeAgents = useMemo(() => {
    // Suitable free agents first: the old best-first list showed a
    // fourth-division manager only stars who would refuse him.
    const score = (row: ReturnType<typeof freeAgentPlayers>[number]) => {
      const demand = playerDemand(row.player, club, {
        currentWageM: row.player.wageM,
      });
      const bonus = demand.wageM * 3 * 0.1;
      const suitable = buyerTargetsPlayer(club, row.player, row.origClub)
        && playerAcceptsMove(row.player, row.origClub, club).accept;
      return (suitable ? 0 : 1000)
        + (bonus <= budget ? 0 : 500)
        + Math.abs(row.player.rating - (club.tier + 2)) * 10
        - row.player.rating * 0.01;
    };
    return freeAgentPlayers(career)
      .sort((a, b) => score(a) - score(b))
      .slice(0, 20);
  }, [career, club, budget]);
  const pendingOffers = career.offersIn.filter((o) => o.status === "pending");
  const windowOpen = props.window !== null;
  const ownPlayers = useMemo(() => {
    const needle = ownSearch.trim().toLowerCase();
    return [...club.players]
      .sort((a, b) => b.rating - a.rating)
      .filter((player) => !needle || player.name.toLowerCase().includes(needle));
  }, [club.players, ownSearch]);

  // Precompute the expensive per-player work once per world/club.
  // The old memo rescanned and rescored all ~23k players (including
  // playerDemand + acceptance checks and lowercasing the search text
  // for every player) on every keystroke, which lagged on phones.
  const marketIndex = useMemo(() => {
    const rows: {
      player: Player; seller: Club; key: string; valueM: number;
      searchName: string; totalMineM: number; suitable: boolean;
      baseScore: number;
    }[] = [];
    for (const seller of props.eff.byId.values()) {
      if (seller.id === club.id) continue;
      for (const player of seller.players) {
        const key = props.eff.keyOf.get(`${seller.id}|${player.name}`);
        if (!key) continue;
        const valueM = marketValue(player, seller);
        const feeMineM = ((valueM * 1.15)
          / currencyOf(seller).fromEuroM) * currencyOf(club).fromEuroM;
        const demand = playerDemand(player, club, {
          currentWageM: player.wageM,
        });
        rows.push({
          player, seller, key, valueM,
          searchName: player.name.toLowerCase(),
          totalMineM: feeMineM + demand.wageM * 3 * 0.1,
          suitable: buyerTargetsPlayer(club, player, seller)
            && playerAcceptsMove(player, seller, club).accept,
          baseScore: Math.abs(player.rating - (club.tier + 2)) * 10
            - player.rating * 0.01,
        });
      }
    }
    return rows;
  }, [props.eff, club]);

  const marketPlayers = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const rows = marketIndex.filter((row) =>
      (leagueFilter === "all" || row.seller.leagueId === leagueFilter)
      && (posFilter === "all" || row.player.pos === posFilter)
      && (!needle || row.searchName.includes(needle)));
    if (needle) {
      return rows.sort((a, b) => b.player.rating - a.player.rating).slice(0, 60);
    }
    return rows
      .sort((a, b) =>
        Number(b.suitable) - Number(a.suitable)
        || Number(b.totalMineM <= budget) - Number(a.totalMineM <= budget)
        || a.baseScore - b.baseScore)
      .slice(0, 60);
  }, [marketIndex, leagueFilter, posFilter, search, budget]);

  function completePurchase(
    n: Negotiation, priceSellerM: number, terms: PlayerTerms,
  ): { accepted: boolean; message: string } {
    const verdict = playerAcceptsMove(n.player, n.seller, club);
    if (!verdict.accept) {
      setNeg({ ...n, done: true, message: verdict.reason });
      props.showNotice(verdict.reason);
      return { accepted: false, message: verdict.reason };
    }
    const scoutDiscount = (1 - (career.staff?.scout ?? 0) * 0.03)
      * (career.storeBoosts?.scoutDeal ? 0.95 : 1);
    const priceMineM = (priceSellerM / currencyOf(n.seller).fromEuroM)
      * currencyOf(club).fromEuroM * scoutDiscount;
    const signingBonus = roundMoney(terms.wageM * terms.duration * 0.1);
    if (budget < priceMineM + signingBonus) {
      const message = `ميزانيتك ${fmtMoney(budget, club)} مش كفاية للصفقة ${fmtMoney(priceMineM, club)} + مكافأة توقيع ${fmtMoney(signingBonus, club)}.`;
      props.showNotice(message);
      return { accepted: false, message };
    }
    props.updateCareer((d) => {
      if (d.storeBoosts?.scoutDeal) {
        d.storeBoosts = { ...d.storeBoosts, scoutDeal: false };
        pushLog(d, `تقرير الكشاف الخاص اتطبق: خصم إضافي 5% على صفقة ${n.player.name}.`);
      }
      d.budgets[club.id] = budgetOf(d, club) - priceMineM - signingBonus;
      d.budgets[n.seller.id] = budgetOf(d, n.seller) + priceSellerM;
      movePlayer(d, {
        key: n.playerKey, playerName: n.player.name,
        fromClubId: n.seller.id, toClubId: club.id,
        feeM: roundMoney(priceMineM), kind: "transfer", terms,
      });
      pushLog(d, `✍️ ضميت ${n.player.name} من ${n.seller.nameAr} مقابل ${fmtMoney(priceMineM, club)} بعقد ${terms.duration} مواسم وراتب ${fmtMoney(terms.wageM, club)} في الموسم.`);
      addNotification(d, "offer", `صفقة جديدة: ${n.player.name}`,
        `${n.player.name} انضم لـ${club.nameAr} من ${n.seller.nameAr} مقابل ${fmtMoney(priceMineM, club)}، بعقد حتى ${seasonLabel(d.seasonYear + terms.duration - 1)} ودور ${ROLE_AR[terms.role]}. الانتقال محفوظ في سجل اللعبة مهما غيرت النادي.`, null);
      addPress(d, `${club.nameAr} يضم ${n.player.name}`,
        `أعلن ${club.nameAr} تعاقده مع ${n.player.name} قادماً من ${n.seller.nameAr} بعقد ${terms.duration} مواسم، في صفقة أشرف عليها المدرب ${d.managerName}.`,
        "transfer", null);
    });
    props.onSquadChanged();
    const message = `تمت الصفقة! ${n.player.name} بقى لاعب في ${club.nameAr} مقابل ${fmtMoney(priceMineM, club)}، بعقد ${terms.duration} مواسم وراتب ${fmtMoney(terms.wageM, club)} في الموسم ودور ${ROLE_AR[terms.role]}. ✍️`;
    setNeg({ ...n, done: true, message });
    props.showNotice(`✍️ ${n.player.name} انضم لـ${club.nameAr}!`);
    return { accepted: true, message };
  }

  /** Player-terms step after the two clubs agree a fee. */
  function submitBuyTerms(terms: PlayerTerms) {
    if (!neg || neg.feeM === undefined) {
      return { accepted: false, message: "لسه مفيش اتفاق على قيمة الصفقة." };
    }
    const verdict = evaluatePlayerTerms(neg.player, club, terms, { currentWageM: neg.player.wageM });
    if (verdict.verdict !== "accept") {
      return {
        accepted: false, message: verdict.message,
        counterWageM: verdict.verdict === "counter" ? verdict.counterWageM : undefined,
      };
    }
    return completePurchase(neg, neg.feeM, terms);
  }

  function submitFreeTerms(terms: PlayerTerms) {
    if (!freeNeg) return { accepted: false, message: "مفيش لاعب محدد." };
    const verdict = evaluatePlayerTerms(freeNeg.player, club, terms, { currentWageM: freeNeg.player.wageM });
    if (verdict.verdict !== "accept") {
      return {
        accepted: false, message: verdict.message,
        counterWageM: verdict.verdict === "counter" ? verdict.counterWageM : undefined,
      };
    }
    const signingBonus = roundMoney(terms.wageM * terms.duration * 0.1);
    if (budget < signingBonus) {
      return {
        accepted: false,
        message: `ميزانيتك مش كفاية لمكافأة التوقيع ${fmtMoney(signingBonus, club)}.`,
      };
    }
    props.updateCareer((d) => {
      d.budgets[club.id] = budgetOf(d, club) - signingBonus;
      movePlayer(d, {
        key: freeNeg.key, playerName: freeNeg.player.name,
        fromClubId: null, toClubId: club.id, feeM: 0, kind: "free", terms,
      });
      pushLog(d, `✍️ وقعت مع اللاعب الحر ${freeNeg.player.name} بعقد ${terms.duration} مواسم.`);
      addNotification(d, "offer", `صفقة حرة: ${freeNeg.player.name}`,
        `${freeNeg.player.name} انضم لـ${club.nameAr} مجاناً بعقد حتى ${seasonLabel(d.seasonYear + terms.duration - 1)} وراتب ${fmtMoney(terms.wageM, club)} في الموسم.`, null);
      addPress(d, `${club.nameAr} يخطف ${freeNeg.player.name} مجاناً`,
        `ضم ${club.nameAr} اللاعب الحر ${freeNeg.player.name} في صفقة ذكية أشرف عليها ${d.managerName} دون دفع قيمة انتقال.`,
        "transfer", null);
    });
    props.onSquadChanged();
    props.showNotice(`✍️ ${freeNeg.player.name} انضم مجاناً لـ${club.nameAr}!`);
    return { accepted: true, message: verdict.message };
  }

  function submitPreTerms(terms: PlayerTerms) {
    if (!preNeg) return { accepted: false, message: "مفيش لاعب محدد." };
    if ((career.pendingFreeTransfers ?? []).some((x) => x.playerKey === preNeg.key)) {
      return { accepted: false, message: "فيه اتفاق مسبق قائم أصلاً على اللاعب ده." };
    }
    const verdict = evaluatePlayerTerms(preNeg.player, club, terms, { currentWageM: preNeg.player.wageM });
    if (verdict.verdict !== "accept") {
      return {
        accepted: false, message: verdict.message,
        counterWageM: verdict.verdict === "counter" ? verdict.counterWageM : undefined,
      };
    }
    const signingBonus = roundMoney(terms.wageM * terms.duration * 0.1);
    if (budget < signingBonus) {
      return {
        accepted: false,
        message: `ميزانيتك مش كفاية لمكافأة التوقيع ${fmtMoney(signingBonus, club)}.`,
      };
    }
    props.updateCareer((d) => {
      d.budgets[club.id] = budgetOf(d, club) - signingBonus;
      d.pendingFreeTransfers = [...(d.pendingFreeTransfers ?? []), {
        playerKey: preNeg.key, playerName: preNeg.player.name,
        fromClubId: preNeg.seller.id, toClubId: club.id,
        effectiveYear: d.seasonYear + 1,
        wageM: terms.wageM, duration: terms.duration, role: terms.role,
      }];
      recordTransfer(d, {
        playerKey: preNeg.key, playerName: preNeg.player.name,
        fromClubId: preNeg.seller.id, toClubId: club.id, feeM: 0,
        seasonYear: d.seasonYear, round: null, kind: "precontract",
      });
      pushLog(d, `🤝 اتفاق مسبق: ${preNeg.player.name} هينضم لـ${club.nameAr} مجاناً من الموسم الجاي بعد انتهاء عقده مع ${preNeg.seller.nameAr}.`);
      addNotification(d, "offer", `اتفاق مسبق مع ${preNeg.player.name} 🤝`,
        `${preNeg.player.name} وقع اتفاقاً مسبقاً للانضمام لـ${club.nameAr} مجاناً من موسم ${seasonLabel(d.seasonYear + 1)} بعقد ${terms.duration} مواسم. هيكمل الموسم الحالي مع ${preNeg.seller.nameAr}.`, null);
      addPress(d, `${club.nameAr} يخطف ${preNeg.player.name} باتفاق مسبق`,
        `حسم ${club.nameAr} اتفاقاً مسبقاً مع ${preNeg.player.name} لاعب ${preNeg.seller.nameAr}، لينضم مجاناً في الصيف بعد انتهاء عقده.`,
        "transfer", null);
    });
    props.showNotice(`🤝 ${preNeg.player.name} هينضم مجاناً الموسم الجاي!`);
    return { accepted: true, message: verdict.message };
  }

  function submitOffer() {
    if (!neg || neg.done) return;
    if (neg.rounds >= 5) {
      setNeg({ ...neg, message: `${neg.seller.nameAr} قفل باب التفاوض بعد 5 جولات. جرب لاعباً تاني أو ارجع بعدين.` });
      return;
    }
    const result = sellerResponse(neg.offerM, neg.askingM, neg.seller, neg.player.name);
    if (result.verdict === "accept") {
      setNeg({
        ...neg, stage: "terms", feeM: neg.offerM,
        message: `${result.message} دلوقتي اتفق مع اللاعب نفسه على الراتب ومدة العقد ودوره.`,
      });
    } else if (result.verdict === "counter") {
      setNeg({
        ...neg, rounds: neg.rounds + 1, offerM: result.counterM,
        counterM: result.counterM,
        message: result.message,
      });
    } else {
      setNeg({ ...neg, rounds: neg.rounds + 1, message: result.message });
    }
  }

  function acceptIncoming(offer: IncomingOffer, amountM: number) {
    const buyer = props.resolveClub(offer.buyerClubId);
    if (!buyer) return;
    const soldPlayer = club.players.find((p) => p.name === offer.playerName);
    if (soldPlayer) {
      const verdict = playerAcceptsMove(soldPlayer, club, buyer);
      if (!verdict.accept) {
        props.updateCareer((d) => {
          d.offersIn = d.offersIn.filter((o) => o.id !== offer.id);
          addNotification(d, "player", `${offer.playerName} رفض الانتقال`,
            verdict.reason, null);
        });
        props.showNotice(verdict.reason);
        return;
      }
    }
    const buyerPaysM = (amountM / currencyOf(club).fromEuroM) * currencyOf(buyer).fromEuroM;
    props.updateCareer((d) => {
      d.budgets[club.id] = budgetOf(d, club) + amountM;
      d.budgets[buyer.id] = budgetOf(d, buyer) - buyerPaysM;
      const demand = soldPlayer ? playerDemand(soldPlayer, buyer) : null;
      movePlayer(d, {
        key: offer.playerKey, playerName: offer.playerName,
        fromClubId: club.id, toClubId: buyer.id,
        feeM: roundMoney(buyerPaysM), kind: "transfer",
        terms: demand ? {
          wageM: demand.wageM, role: demand.role,
          duration: Math.max(demand.minDuration, 3),
        } : undefined,
      });
      pushLog(d, `بعت ${offer.playerName} لـ${buyer.nameAr} مقابل ${fmtMoney(amountM, club)}.`);
      addNotification(d, "offer", `بعت ${offer.playerName}`,
        `${offer.playerName} انتقل لـ${buyer.nameAr} مقابل ${fmtMoney(amountM, club)} واتضافت لميزانية النادي.`, null);
      addPress(d, `${offer.playerName} يرحل عن ${club.nameAr} إلى ${buyer.nameAr}`,
        `وافق ${club.nameAr} على بيع ${offer.playerName} إلى ${buyer.nameAr} مقابل ${fmtMoney(amountM, club)}.`,
        "transfer", null);
    });
    props.onSquadChanged();
    props.showNotice(`بعت ${offer.playerName} لـ${buyer.nameAr} مقابل ${fmtMoney(amountM, club)}.`);
  }

  function counterIncoming(offer: IncomingOffer) {
    const player = club.players.find((p) => p.name === offer.playerName);
    const buyer = props.resolveClub(offer.buyerClubId);
    if (!player || !buyer) return;
    const ask = roundMoney(offer.amountM * 1.2);
    const value = marketValue(player, club);
    if (ask <= value * 1.15 || Math.random() < 0.4) {
      props.showNotice(`${buyer.nameAr} وافق على طلبك ${fmtMoney(ask, club)}!`);
      acceptIncoming(offer, ask);
    } else {
      const raised = roundMoney((offer.amountM + ask) / 2);
      props.updateCareer((d) => {
        const target = d.offersIn.find((o) => o.id === offer.id);
        if (target) target.amountM = raised;
      });
      props.showNotice(`${buyer.nameAr} رفع عرضه لـ${fmtMoney(raised, club)}. اقبل أو ارفض.`);
    }
  }

  function requestOffers(player: Player) {
    const key = player.playerKey
      ?? props.eff.keyOf.get(`${club.id}|${player.name}`);
    if (!key) return;
    if (career.offersIn.some((o) => o.playerKey === key && o.status === "pending")) {
      props.showNotice(`فيه عرض قائم أصلاً على ${player.name}.`);
      return;
    }
    const buyers = ALL_CLUBS
      .map((c) => props.resolveClub(c.id) ?? c)
      .filter((c) => c.id !== club.id
        && buyerTargetsPlayer(c, player, club)
        && playerAcceptsMove(player, club, c).accept)
      .sort((a, b) => Math.abs(a.tier - player.rating)
        - Math.abs(b.tier - player.rating))
      .slice(0, 14);
    const buyer = buyers[Math.floor(Math.random() * buyers.length)];
    if (!buyer) {
      props.showNotice(
        `مفيش نادٍ مناسب مهتم بـ${player.name} حالياً: الأندية الكبيرة بتدور على لاعبين بمستواها، واللاعب نفسه مش هيقبل خطوة كبيرة لورا.`,
      );
      return;
    }
    const amountM = Math.max(0.001, roundMoney(marketValue(player, club) * (0.85 + Math.random() * 0.3)));
    props.updateCareer((d) => {
      d.offersIn.push({
        id: `${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
        playerKey: key, playerName: player.name, buyerClubId: buyer.id,
        amountM, status: "pending", seasonYear: d.seasonYear,
      });
      pushLog(d, `عرض من ${buyer.nameAr} لضم ${player.name} مقابل ${fmtMoney(amountM, club)}.`);
    });
    props.showNotice(`${buyer.nameAr} قدم عرضاً لضم ${player.name}: ${fmtMoney(amountM, club)}`);
  }

  return (
    <section className="mt-4" aria-label="سوق الانتقالات">
      {!windowOpen && (
        <p className="rounded-2xl border border-[var(--gold)] bg-[var(--surface)] p-3 font-bold">
          🔒 سوق الانتقالات مغلق دلوقتي. الصفقات مسموحة في الفترة الصيفية
          ({fmtDate(props.cal.summerWindow.from)} – {fmtDate(props.cal.summerWindow.to)})
          والشتوية ({fmtDate(props.cal.winterWindow.from)} – {fmtDate(props.cal.winterWindow.to)}) بس، زي الواقع.
        </p>
      )}

      {pendingOffers.length > 0 && (
        <>
          <SectionTitle>عروض وصلت للاعبيك</SectionTitle>
          <div className="space-y-2">
            {pendingOffers.map((offer) => {
              const buyer = props.resolveClub(offer.buyerClubId);
              const player = club.players.find((p) => p.name === offer.playerName);
              return (
                <div key={offer.id} className="rounded-3xl border border-[var(--gold)] bg-[var(--surface)] p-4">
                  <div className="flex items-center gap-3">
                    {buyer && <Shield club={buyer} size={38} />}
                    <span className="min-w-0 flex-1">
                      <span className="block font-bold">
                        {buyer?.nameAr} عايز <bdi dir="ltr">{offer.playerName}</bdi>
                      </span>
                      <span className="block text-sm text-[var(--dim)]">
                        العرض: <b className="text-[var(--gold)]">{fmtMoney(offer.amountM, club)}</b>
                        {player ? ` · قيمته السوقية ${fmtMoney(marketValue(player, club), club)} · ريت ${player.rating}` : ""}
                      </span>
                    </span>
                  </div>
                  <div className="mt-3 grid grid-cols-3 gap-2">
                    <button type="button" disabled={!windowOpen}
                      onClick={() => acceptIncoming(offer, offer.amountM)}
                      aria-label={`قبول عرض ${buyer?.nameAr} لبيع ${offer.playerName}`}
                      className="rounded-xl bg-[var(--accent)] py-2 font-bold text-[var(--on-accent)] disabled:opacity-40">
                      اقبل البيع
                    </button>
                    <button type="button" disabled={!windowOpen}
                      onClick={() => counterIncoming(offer)}
                      aria-label={`طلب سعر أعلى من ${buyer?.nameAr} مقابل ${offer.playerName}`}
                      className="rounded-xl border border-[var(--gold)] py-2 font-bold text-[var(--gold)] disabled:opacity-40">
                      اطلب أكتر
                    </button>
                    <button type="button"
                      onClick={() => props.updateCareer((d) => {
                        d.offersIn = d.offersIn.filter((o) => o.id !== offer.id);
                      })}
                      aria-label={`رفض عرض ${buyer?.nameAr} لبيع ${offer.playerName}`}
                      className="rounded-xl border border-[var(--border)] bg-[var(--bg)] py-2 font-bold">
                      ارفض
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      <SectionTitle>اشتري لاعباً</SectionTitle>
      <div className="flex flex-wrap gap-2">
        {[["all", "كل الدوريات"] as const,
          ...LEAGUES.map((l) => [l.id, l.nameAr.replace("الدوري ", "")] as const),
        ].map(([id, label]) => (
          <button key={id} type="button" onClick={() => { setLeagueFilter(id); setVisibleMarket(30); }}
            aria-pressed={leagueFilter === id}
            className={`rounded-full px-3 py-1.5 text-sm font-bold ${
              leagueFilter === id
                ? "bg-[var(--accent)] text-[var(--on-accent)]"
                : "border border-[var(--border)] bg-[var(--surface)]"
            }`}>
            {label}
          </button>
        ))}
        {([["all", "كل المراكز"], ["GK", "حارس"], ["DF", "دفاع"], ["MF", "وسط"], ["FW", "هجوم"]] as const).map(([id, label]) => (
          <button key={id} type="button" onClick={() => { setPosFilter(id); setVisibleMarket(30); }}
            aria-pressed={posFilter === id}
            className={`rounded-full px-3 py-1.5 text-sm font-bold ${
              posFilter === id
                ? "bg-[var(--gold)] text-black"
                : "border border-[var(--border)] bg-[var(--surface)]"
            }`}>
            {label}
          </button>
        ))}
      </div>
      <input
        value={search}
        onChange={(e) => { setSearch(e.target.value); setVisibleMarket(30); }}
        placeholder="ابحث باسم اللاعب…"
        aria-label="بحث في سوق الانتقالات باسم اللاعب"
        className="mt-3 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5"
      />
      <p className="mt-2 text-sm text-[var(--dim)]">
        ميزانيتك {fmtMoney(budget, club)} ورواتب فريقك {fmtMoney(wageBillM(club), club)} في الموسم.
        التفاوض مرحلتين: قيمة الصفقة مع النادي، وبعدين شروط اللاعب نفسه
        (راتب ومدة عقد ودور). اللي في آخر سنة من عقده أرخص، وممكن تتفق معاه
        مسبقاً وينضم مجاناً الموسم الجاي.
      </p>
      <div className="mt-3 space-y-1.5">
        {marketPlayers.slice(0, visibleMarket).map(({ player, seller, key, valueM }) => {
          const finalYear = (player.contractExpiresYear ?? 9999) <= career.seasonYear;
          const pending = (career.pendingFreeTransfers ?? [])
            .some((x) => x.playerKey === key);
          return (
          <div key={key}
            className="flex w-full items-center gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
            <Shield club={seller} size={30} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-bold"><bdi dir="ltr">{player.name}</bdi></span>
              <span className="block text-xs text-[var(--dim)]">
                {seller.nameAr} · {positionLabel(player)}{player.age ? ` · ${player.age} سنة` : ""}
                {player.contractExpiresYear !== undefined
                  ? ` · عقد حتى ${seasonLabel(player.contractExpiresYear)}` : ""}
                {finalYear ? " · ⚠️ آخر سنة في عقده" : ""}
                {pending ? " · 🤝 متفق مسبقاً معاك" : ""}
              </span>
            </span>
            <span className="text-left">
              <span className="font-display block font-extrabold">{player.rating}</span>
              <span className="block text-xs font-bold text-[var(--gold)]">{fmtMoney(valueM, seller)}</span>
            </span>
            <span className="flex shrink-0 flex-col gap-1">
              <button
                type="button"
                disabled={!windowOpen}
                onClick={() => setNeg({
                  playerKey: key, player, seller,
                  offerM: Math.max(0.001, roundMoney(valueM * (finalYear ? 0.55 : 0.9))),
                  askingM: askingPrice(player, seller, career.seasonYear),
                  rounds: 0, stage: "fee",
                  message: `ابدأ التفاوض مع ${seller.nameAr} على ${player.name}. قيمته السوقية ${fmtMoney(valueM, seller)}${finalYear ? "، وعقده بيخلص الموسم ده فالنادي ممكن يبيع أرخص بدل ما يخسره مجاناً" : ""}.`,
                  done: false,
                })}
                aria-label={`التفاوض مع ${seller.nameAr} على ${player.name}`}
                className="rounded-lg bg-[var(--accent)] px-2.5 py-1.5 text-sm font-bold text-[var(--on-accent)] disabled:opacity-40"
              >
                اشتري
              </button>
              {finalYear && !pending && (
                <button
                  type="button"
                  onClick={() => setPreNeg({ key, player, seller })}
                  aria-label={`اتفاق مسبق مجاني مع ${player.name} للانضمام الموسم الجاي`}
                  className="rounded-lg border border-[var(--gold)] px-2.5 py-1.5 text-sm font-bold text-[var(--gold)]"
                >
                  اتفاق مسبق مجاني
                </button>
              )}
            </span>
          </div>
          );
        })}
        {marketPlayers.length === 0 && (
          <p className="rounded-2xl border border-dashed border-[var(--border)] p-5 text-center text-[var(--dim)]">
            مفيش لاعبين مطابقين للبحث.
          </p>
        )}
        {visibleMarket < marketPlayers.length && (
          <button type="button" onClick={() => setVisibleMarket((n) => n + 30)}
            className="w-full rounded-xl border border-[var(--gold)] py-2.5 font-bold text-[var(--gold)]">
            اعرض لاعبين أكتر ({marketPlayers.length - visibleMarket} باقيين)
          </button>
        )}
      </div>

      <SectionTitle>لاعبوك وقيمهم السوقية</SectionTitle>
      <p className="mb-2 text-sm text-[var(--dim)]">
        اطلب عروضاً على أي لاعب من قائمتك كلها ({club.players.length} لاعباً)،
        والعروض كمان بتوصل لوحدها أثناء فترات الانتقالات.
      </p>
      <input
        value={ownSearch}
        onChange={(e) => { setOwnSearch(e.target.value); setVisibleOwn(18); }}
        placeholder="ابحث في لاعبي فريقك…"
        aria-label="بحث في لاعبي فريقك لطلب عروض بيع"
        className="mb-2 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5"
      />
      <p className="mb-2 text-xs text-[var(--dim)]" aria-live="polite">
        ظاهر {Math.min(visibleOwn, ownPlayers.length)} من {ownPlayers.length} لاعب
        {ownSearch.trim() ? " مطابق للبحث" : ""}.
      </p>
      <div className="space-y-1.5">
        {ownPlayers.slice(0, visibleOwn).map((player) => {
          const playerKey = player.playerKey
            ?? props.eff.keyOf.get(`${club.id}|${player.name}`);
          const hasPendingOffer = playerKey !== undefined
            && pendingOffers.some((offer) => offer.playerKey === playerKey);
          return (
          <div key={playerKey ?? player.name}
            className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
            <span className="font-display w-8 text-center font-extrabold text-[var(--gold)]">{player.num ?? "–"}</span>
            <span className="min-w-[160px] flex-1">
              <span className="block truncate font-bold"><bdi dir="ltr">{player.name}</bdi></span>
              <span className="block text-xs text-[var(--dim)]">
                {positionLabel(player)}{player.age ? ` · ${player.age} سنة` : ""} · ريت {player.rating}
                {player.contractExpiresYear !== undefined
                  ? ` · عقد حتى ${seasonLabel(player.contractExpiresYear)}` : ""}
                {player.wageM !== undefined
                  ? ` · راتب ${fmtMoney(player.wageM, club)}/موسم` : ""}
              </span>
            </span>
            <span className="text-sm font-bold text-[var(--gold)]">
              {fmtMoney(marketValue(player, club), club)}
            </span>
            <button type="button" disabled={!windowOpen || hasPendingOffer}
              onClick={() => requestOffers(player)}
              aria-label={hasPendingOffer
                ? `فيه عرض قائم أصلاً على ${player.name}`
                : !windowOpen
                  ? `السوق مقفول، لا يمكن طلب عروض على ${player.name} دلوقتي`
                  : `طلب عروض على ${player.name}`}
              title={hasPendingOffer
                ? "فيه عرض قائم على اللاعب ده، اقبله أو ارفضه من عروض وصلت للاعبيك فوق"
                : !windowOpen ? "طلب العروض متاح في فترات الانتقالات بس" : undefined}
              className="shrink-0 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-sm font-bold disabled:opacity-40">
              {hasPendingOffer ? "عرض قائم" : !windowOpen ? "السوق مقفول" : "اطلب عروض"}
            </button>
          </div>
          );
        })}
        {ownPlayers.length === 0 && (
          <p className="rounded-2xl border border-dashed border-[var(--border)] p-5 text-center text-[var(--dim)]">
            مفيش لاعب في فريقك مطابق للبحث.
          </p>
        )}
        {visibleOwn < ownPlayers.length && (
          <button type="button" onClick={() => setVisibleOwn((n) => n + 18)}
            className="w-full rounded-xl border border-[var(--gold)] py-2.5 font-bold text-[var(--gold)]">
            اعرض بقية لاعبيك ({ownPlayers.length - visibleOwn} باقيين)
          </button>
        )}
      </div>

      <SectionTitle>لاعبون أحرار (بدون نادٍ)</SectionTitle>
      <p className="mb-2 text-sm text-[var(--dim)]">
        عقودهم خلصت ومشيوا مجاناً من أنديتهم. التوقيع معاهم مسموح في أي وقت
        حتى والسوق مقفول، بس هتتفاوض مع اللاعب على راتبه ومدة عقده ودوره.
      </p>
      {freeAgents.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-[var(--border)] p-5 text-center text-[var(--dim)]">
          مفيش لاعبين أحرار متاحين دلوقتي. بيظهروا لما عقود لاعبين تخلص ومتتجددش.
        </p>
      ) : (
        <div className="space-y-1.5">
          {freeAgents.map(({ key, player, origClub }) => (
            <div key={key}
              className="flex items-center gap-2.5 rounded-2xl border border-[var(--gold)] bg-[var(--surface)] px-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-bold"><bdi dir="ltr">{player.name}</bdi></span>
                <span className="block text-xs text-[var(--dim)]">
                  {positionLabel(player)}{player.age ? ` · ${player.age} سنة` : ""} · ريت {player.rating}
                  {" "}· آخر نادٍ: {origClub.nameAr}
                </span>
              </span>
              <span className="text-sm font-bold text-[var(--gold)]">مجاني</span>
              <button type="button"
                onClick={() => setFreeNeg({ key, player, origClub })}
                aria-label={`التوقيع مع اللاعب الحر ${player.name}`}
                className="shrink-0 rounded-lg bg-[var(--gold)] px-3 py-1.5 font-bold text-black">
                وقع معاه
              </button>
            </div>
          ))}
        </div>
      )}

      <SectionTitle>سجل الانتقالات المحفوظ</SectionTitle>
      <p className="mb-2 text-sm text-[var(--dim)]">
        كل انتقال بيحصل في اللعبة بيتحفظ هنا ويفضل ثابت مهما غيرت النادي أو
        الموسم: صفقاتك وصفقات الأندية التانية والصفقات الحرة والاعتزالات.
      </p>
      {(career.transferLog ?? []).length === 0 ? (
        <p className="rounded-2xl border border-dashed border-[var(--border)] p-5 text-center text-[var(--dim)]">
          لسه مفيش انتقالات مسجلة. أول صفقة هتظهر هنا وتفضل محفوظة.
        </p>
      ) : (
        <ul className="space-y-1.5">
          {(career.transferLog ?? []).slice(0, 25).map((rec) => {
            const from = rec.fromClubId ? clubById(rec.fromClubId) : null;
            const to = rec.toClubId ? clubById(rec.toClubId) : null;
            const kindAr = rec.kind === "free" ? "صفقة حرة"
              : rec.kind === "expiry" ? "رحل مجاناً لانتهاء عقده"
              : rec.kind === "precontract" ? "اتفاق مسبق مجاني"
              : rec.kind === "retired" ? "اعتزل"
              : rec.kind === "ai" ? "انتقال بين أندية"
              : "انتقال";
            return (
              <li key={rec.id}
                className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm">
                <b><bdi dir="ltr">{rec.playerName}</bdi></b>
                {" "}· {from ? from.nameAr : "لاعب حر"} ← {to ? to.nameAr : rec.kind === "retired" ? "الاعتزال" : "لاعب حر"}
                <span className="block text-xs text-[var(--dim)]">
                  {kindAr} · موسم {seasonLabel(rec.seasonYear)}
                  {rec.feeM !== null && rec.feeM > 0 && to
                    ? ` · ${fmtMoney(rec.feeM, to)}` : ""}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {freeNeg && (
        <PlayerTermsModal
          player={freeNeg.player}
          club={club}
          title={`التوقيع مع ${freeNeg.player.name}`}
          subtitle={`لاعب حر · آخر نادٍ ${freeNeg.origClub.nameAr} · بدون قيمة انتقال`}
          mode="free"
          currentWageM={freeNeg.player.wageM}
          seasonYear={career.seasonYear}
          onSubmit={submitFreeTerms}
          onClose={() => setFreeNeg(null)}
        />
      )}
      {preNeg && (
        <PlayerTermsModal
          player={preNeg.player}
          club={club}
          title={`اتفاق مسبق مع ${preNeg.player.name}`}
          subtitle={`عقده مع ${preNeg.seller.nameAr} بيخلص الموسم ده · ينضم مجاناً من موسم ${seasonLabel(career.seasonYear + 1)}`}
          mode="precontract"
          currentWageM={preNeg.player.wageM}
          seasonYear={career.seasonYear}
          onSubmit={submitPreTerms}
          onClose={() => setPreNeg(null)}
        />
      )}
      {neg && neg.stage === "terms" && !neg.done && (
        <PlayerTermsModal
          player={neg.player}
          club={club}
          title={`شروط ${neg.player.name} الشخصية`}
          subtitle={`${neg.seller.nameAr} وافق على البيع مقابل ${fmtMoney(neg.feeM ?? 0, neg.seller)} · اتفق مع اللاعب على راتبه ومدته ودوره`}
          mode="signing"
          currentWageM={neg.player.wageM}
          seasonYear={career.seasonYear}
          onSubmit={submitBuyTerms}
          onClose={() => setNeg(null)}
        />
      )}
      {neg && (neg.stage === "fee" || neg.done) && (
        <div className="fixed inset-0 z-40 flex items-end bg-black/70" role="dialog" aria-modal="true"
          aria-label={`التفاوض على ${neg.player.name}`}>
          <div className="w-full rounded-t-3xl bg-[var(--surface)] p-4 pb-safe">
            <div className="flex items-center gap-3">
              <Shield club={neg.seller} size={42} />
              <div className="min-w-0 flex-1">
                <div className="font-display text-lg font-bold">
                  <bdi dir="ltr">{neg.player.name}</bdi>
                </div>
                <div className="text-sm text-[var(--dim)]">
                  {neg.seller.nameAr} · {positionLabel(neg.player)}
                  {neg.player.age ? ` · ${neg.player.age} سنة` : ""} · ريت {neg.player.rating}
                  {" "}· قيمته {fmtMoney(marketValue(neg.player, neg.seller), neg.seller)}
                  {neg.player.contractExpiresYear !== undefined
                    ? ` · عقده حتى ${seasonLabel(neg.player.contractExpiresYear)}` : ""}
                </div>
              </div>
              <button type="button" onClick={() => setNeg(null)} aria-label="إغلاق التفاوض"
                className="rounded-full border border-[var(--border)] px-3 py-1 font-bold">✕</button>
            </div>

            <p className="mt-3 rounded-2xl bg-[var(--bg)] px-3 py-2.5 font-bold">{neg.message}</p>

            {!neg.done && (
              <>
                <div className="mt-4 text-center">
                  <div className="text-sm text-[var(--dim)]">عرضك الحالي</div>
                  <div className="font-display text-3xl font-extrabold text-[var(--gold)]">
                    {fmtMoney(neg.offerM, neg.seller)}
                  </div>
                  <div className="text-xs text-[var(--dim)]">
                    يعادل {fmtMoney((neg.offerM / currencyOf(neg.seller).fromEuroM) * currencyOf(club).fromEuroM, club)}
                    {" "}من ميزانيتك ({fmtMoney(budget, club)})
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-4 gap-2">
                  {[-0.1, -0.05, 0.05, 0.1].map((delta) => (
                    <button key={delta} type="button"
                      onClick={() => setNeg({
                        ...neg,
                        offerM: Math.max(0.001, roundMoney(neg.offerM * (1 + delta))),
                      })}
                      aria-label={`${delta > 0 ? "رفع" : "تقليل"} العرض ${Math.abs(delta * 100)}%`}
                      className="rounded-xl border border-[var(--border)] bg-[var(--bg)] py-2 font-bold">
                      {delta > 0 ? "+" : ""}{delta * 100}%
                    </button>
                  ))}
                </div>
                <input
                  type="range"
                  min={Math.max(0.001, marketValue(neg.player, neg.seller) * 0.4)}
                  max={marketValue(neg.player, neg.seller) * 2}
                  step={Math.max(0.001, marketValue(neg.player, neg.seller) * 0.02)}
                  value={neg.offerM}
                  onChange={(e) => setNeg({ ...neg, offerM: roundMoney(Number(e.target.value)) })}
                  aria-label="قيمة العرض"
                  className="mt-3 w-full accent-[var(--accent)]"
                />
                <button type="button" onClick={submitOffer}
                  className="font-display mt-3 w-full rounded-2xl bg-[var(--accent)] py-3.5 text-lg font-extrabold text-[var(--on-accent)]">
                  قدم العرض لـ{neg.seller.nameAr}
                </button>
                {neg.counterM !== undefined && (
                  <button type="button"
                    onClick={() => setNeg({
                      ...neg, stage: "terms", feeM: neg.counterM,
                      message: `${neg.seller.nameAr} وافق على البيع. دلوقتي اتفق مع اللاعب على شروطه.`,
                    })}
                    aria-label={`قبول سعر ${neg.seller.nameAr} وإتمام الصفقة`}
                    className="font-display mt-2 w-full rounded-2xl bg-[var(--gold)] py-3 font-extrabold text-black">
                    اقبل سعرهم {fmtMoney(neg.counterM, neg.seller)} واتفق مع اللاعب
                  </button>
                )}
                <p className="mt-2 text-center text-xs text-[var(--dim)]">
                  جولة تفاوض {neg.rounds + 1} من 5 · النادي ممكن يقبل أو يطلب سعراً أعلى أو يرفض
                </p>
              </>
            )}
            {neg.done && (
              <button type="button" onClick={() => setNeg(null)}
                className="font-display mt-4 w-full rounded-2xl bg-[var(--gold)] py-3 font-extrabold text-black">
                تمام يا كابتن
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

// ------------------------------------------------------------ notifications
function NotificationsScreen(props: {
  career: CareerState;
  onBack: () => void;
  onMarkAllRead: () => void;
  onClearRead: () => void;
  onOpenOffers: () => void;
  onOpenSeason: () => void;
}) {
  const [filter, setFilter] = useState<NotificationKind | "all">("all");
  const [visibleCount, setVisibleCount] = useState(25);
  const all = props.career.notifications;
  const unread = all.filter((n) => !n.read).length;
  const shown = filter === "all" ? all : all.filter((n) => n.kind === filter);
  const filters: { id: NotificationKind | "all"; label: string }[] = [
    { id: "all", label: "الكل" },
    { id: "offer", label: "💼 عروض" },
    { id: "injury", label: "🚑 إصابات" },
    { id: "board", label: "🏛️ الإدارة" },
    { id: "player", label: "👕 اللاعبون" },
    { id: "contract", label: "✍️ العقد" },
    { id: "cup", label: "🏆 الكؤوس" },
  ];
  return (
    <main className="mx-auto max-w-3xl px-4 pb-28">
      <header className="flex items-center gap-3 pt-6">
        <button type="button" onClick={props.onBack} aria-label="رجوع"
          className="shrink-0 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1">
          → رجوع
        </button>
        <h2 className="font-display text-2xl font-bold">🔔 الإشعارات</h2>
        {unread > 0 && (
          <span className="rounded-full bg-[var(--danger)] px-2.5 py-0.5 text-sm font-extrabold text-white">
            {unread} جديد
          </span>
        )}
      </header>
      <p className="mt-2 text-sm text-[var(--dim)]">
        هنا توصلك عروض الانتقالات، الإصابات والإيقافات، رسائل إدارة النادي،
        ورسائل لاعبي فريقك أول بأول. بنحتفظ بآخر {NOTIFICATION_CAP} إشعار بس،
        والمقروء تقدر تمسحه كله مرة واحدة.
      </p>
      <div className="mt-3 flex flex-wrap gap-1.5" role="tablist" aria-label="تصفية الإشعارات">
        {filters.map((f) => (
          <button key={f.id} type="button" role="tab" aria-selected={filter === f.id}
            onClick={() => { setFilter(f.id); setVisibleCount(25); }}
            className={`rounded-full px-3 py-1.5 text-sm font-bold ${
              filter === f.id
                ? "bg-[var(--accent)] text-[var(--on-accent)]"
                : "border border-[var(--border)] bg-[var(--surface)]"
            }`}>
            {f.label}
          </button>
        ))}
        {unread > 0 && (
          <button type="button" onClick={props.onMarkAllRead}
            className="rounded-full border border-[var(--gold)] px-3 py-1.5 text-sm font-bold text-[var(--gold)]">
            تعليم الكل كمقروء
          </button>
        )}
        {all.some((n) => n.read) && (
          <button type="button" onClick={props.onClearRead}
            aria-label="مسح كل الإشعارات المقروءة"
            className="rounded-full border border-[var(--danger)] px-3 py-1.5 text-sm font-bold text-[var(--danger)]">
            🧹 مسح المقروء ({all.filter((n) => n.read).length})
          </button>
        )}
      </div>
      {shown.length === 0 ? (
        <p className="mt-6 rounded-2xl border border-dashed border-[var(--border)] p-6 text-center text-[var(--dim)]">
          {all.length === 0
            ? "لسه مفيش إشعارات. العب مباريات الموسم وهتوصلك العروض ورسائل الإدارة واللاعبين هنا."
            : "مفيش إشعارات من النوع ده حالياً."}
        </p>
      ) : (
        <ol className="mt-4 space-y-2">
          {shown.slice(0, visibleCount).map((n) => (
            <li key={n.id}
              className={`rounded-2xl border p-3.5 ${
                n.read
                  ? "border-[var(--border)] bg-[var(--surface)] opacity-80"
                  : "border-[var(--accent)] bg-[var(--surface2)]"
              }`}>
              <div className="flex items-start gap-2.5">
                <span aria-hidden className="text-xl">{NOTIFICATION_ICON[n.kind]}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-bold">
                    {n.title}
                    {!n.read && (
                      <span className="mr-2 rounded-full bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-extrabold text-[var(--on-accent)]">
                        جديد
                      </span>
                    )}
                  </span>
                  <span className="mt-0.5 block text-sm text-[var(--dim)]">{n.body}</span>
                  <span className="mt-1 block text-[11px] text-[var(--dim)]">
                    موسم {seasonLabel(n.seasonYear)}
                    {n.round ? ` · حول الجولة ${n.round}` : ""}
                  </span>
                </span>
              </div>
              {n.kind === "offer" && (
                <button type="button" onClick={props.onOpenOffers}
                  className="mt-2.5 w-full rounded-xl border border-[var(--gold)] py-2 text-sm font-bold text-[var(--gold)]">
                  افتح إدارة النادي والانتقالات
                </button>
              )}
              {(n.kind === "injury" || n.kind === "cup") && (
                <button type="button" onClick={props.onOpenSeason}
                  className="mt-2.5 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] py-2 text-sm font-bold">
                  افتح شاشة الموسم والجدول
                </button>
              )}
            </li>
          ))}
          {visibleCount < shown.length && (
            <li>
              <button type="button" onClick={() => setVisibleCount((n) => n + 25)}
                className="w-full rounded-xl border border-[var(--gold)] py-2.5 font-bold text-[var(--gold)]">
                اعرض إشعارات أقدم ({shown.length - visibleCount} باقيين)
              </button>
            </li>
          )}
        </ol>
      )}
    </main>
  );
}

// --------------------------------------------------------------------- press
function PressScreen(props: {
  career: CareerState;
  onBack: () => void;
  onAnswerConference: (optionIndex: number) => void;
  onMarkRead: () => void;
  onClearRead: () => void;
}) {
  const { career } = props;
  const [visibleCount, setVisibleCount] = useState(25);
  const conf = career.pressConference;
  const readCount = career.press.filter((a) => a.read).length;
  useEffect(() => {
    // Opening the press screen means these articles have been seen.
    props.onMarkRead();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <main className="mx-auto max-w-3xl px-4 pb-28">
      <header className="flex items-center gap-3 pt-6">
        <button type="button" onClick={props.onBack} aria-label="رجوع"
          className="shrink-0 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1">
          → رجوع
        </button>
        <h2 className="font-display text-2xl font-bold">📰 الصحافة</h2>
      </header>
      <p className="mt-2 text-sm text-[var(--dim)]">
        تغطية الصحافة لمجريات موسمك: نتائج، صفقات، عقود وبطولات،
        ومؤتمراتك الصحفية اللي بتأثر على شعبيتك وروح فريقك.
        بنحتفظ بآخر {PRESS_CAP} خبر بس عشان ما تتراكمش.
      </p>
      {readCount > 0 && (
        <button type="button" onClick={props.onClearRead}
          aria-label="مسح كل الأخبار المقروءة"
          className="mt-3 rounded-full border border-[var(--danger)] px-3.5 py-1.5 text-sm font-bold text-[var(--danger)]">
          🧹 مسح الأخبار المقروءة ({readCount})
        </button>
      )}

      {conf && (
        <section className="mt-4 rounded-3xl border border-[var(--gold)] bg-[var(--surface)] p-4"
          aria-label="مؤتمر صحفي">
          <div className="font-display text-lg font-extrabold text-[var(--gold)]">
            🎙️ مؤتمر صحفي — سؤال للمدرب {career.managerName}
          </div>
          <p className="mt-2 font-bold">{conf.question}</p>
          <div className="mt-3 space-y-2">
            {conf.options.map((option, i) => (
              <button key={i} type="button" onClick={() => props.onAnswerConference(i)}
                aria-label={`الرد: ${option.text}`}
                className="w-full rounded-2xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-3 text-right font-bold">
                {option.text}
                <span className="block text-xs font-normal text-[var(--dim)]">
                  شعبية {option.popularity >= 0 ? `+${option.popularity}` : option.popularity}
                  {option.morale ? " · روح الفريق ترتفع لمباراتين" : ""}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {career.lastAwards && <AwardsCard awards={career.lastAwards} />}

      {career.press.length === 0 ? (
        <p className="mt-6 rounded-2xl border border-dashed border-[var(--border)] p-6 text-center text-[var(--dim)]">
          لسه الصحافة ما كتبتش عنك. العب مباريات الموسم واعمل صفقات
          وهتلاقي العناوين هنا أول بأول.
        </p>
      ) : (
        <ol className="mt-4 space-y-3">
          {career.press.slice(0, visibleCount).map((article) => (
            <li key={article.id}
              className={`rounded-3xl border p-4 ${
                article.kind === "title"
                  ? "border-[var(--gold)] bg-[var(--surface2)]"
                  : "border-[var(--border)] bg-[var(--surface)]"
              }`}>
              <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-[var(--dim)]">
                <span className="rounded-md bg-[var(--bg)] px-1.5 py-0.5 text-[var(--gold)]">
                  {article.source}
                </span>
                <span>
                  موسم {seasonLabel(article.seasonYear)}
                  {article.round ? ` · الجولة ${article.round}` : ""}
                </span>
              </div>
              <h3 className="font-display mt-2 text-xl font-extrabold leading-snug">
                {article.kind === "title" ? "🏆 " : article.kind === "fans" ? "📣 " : ""}{article.headline}
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">
                {article.body}
              </p>
            </li>
          ))}
          {visibleCount < career.press.length && (
            <li>
              <button type="button" onClick={() => setVisibleCount((n) => n + 25)}
                className="w-full rounded-xl border border-[var(--gold)] py-2.5 font-bold text-[var(--gold)]">
                اعرض أخباراً أقدم ({career.press.length - visibleCount} باقيين)
              </button>
            </li>
          )}
        </ol>
      )}
    </main>
  );
}


// ------------------------------------------------------- Ballon d'Or card
/** Navy-and-gold Ballon d'Or ranking: top 5 with points and the season
 *  stats behind them, plus the best player of each continent. Used in
 *  the announcement splash and kept afterwards in the press screen. */
function AwardsCard(props: { awards: SeasonAwardsSnapshot }) {
  const { awards } = props;
  const winner = awards.ballon[0];
  if (!winner) return null;
  const medals = ["🥇", "🥈", "🥉", "4️⃣", "5️⃣"];
  return (
    <section
      className="mt-4 overflow-hidden rounded-3xl border border-[var(--gold)]"
      style={{
        background:
          "radial-gradient(ellipse at 50% -10%, rgba(245,197,66,0.35) 0%, transparent 55%), linear-gradient(180deg, #122a55, #081a38)",
      }}
      aria-label={`الكرة الذهبية عن موسم ${seasonLabel(awards.seasonYear)}: الفائز ${winner.name}`}
    >
      <div className="px-4 pb-2 pt-4 text-center">
        <div aria-hidden className="splash-pop text-5xl"
          style={{ filter: "drop-shadow(0 12px 26px rgba(245,197,66,0.5))" }}>🌟</div>
        <div className="font-display mt-1 text-2xl font-extrabold text-[var(--gold)]">
          الكرة الذهبية {awards.seasonYear + 1}
        </div>
        <div className="text-sm font-bold text-white/75">
          عن موسم {seasonLabel(awards.seasonYear)} · بالنقاط من إحصائيات الموسم
        </div>
        <div className="font-display mt-2 text-3xl font-extrabold text-white" dir="ltr">
          {winner.name}
        </div>
        <div className="mt-0.5 font-bold text-white/85">
          {winner.clubName} · {winner.leagueName}
          {winner.champion ? " · بطل الدوري 🏆" : ""}
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5 text-sm font-extrabold">
          <span className="rounded-full bg-[var(--gold)] px-3 py-1 text-black">
            {winner.points} نقطة
          </span>
          <span className="rounded-full bg-white/10 px-3 py-1 text-white">⚽ {winner.goals} هدف</span>
          <span className="rounded-full bg-white/10 px-3 py-1 text-white">🎯 {winner.assists} صناعة</span>
          <span className="rounded-full bg-white/10 px-3 py-1 text-white">{winner.matches} مباراة</span>
          <span className="rounded-full bg-white/10 px-3 py-1 text-white">ريت {winner.rating}</span>
        </div>
      </div>

      <ol className="space-y-1.5 px-3 pb-3">
        {awards.ballon.map((line, i) => (
          <li
            key={`${line.clubId}-${line.name}`}
            className={`flex items-center gap-2.5 rounded-2xl px-3 py-2 ${
              i === 0
                ? "border border-[var(--gold)] bg-[rgba(245,197,66,0.14)]"
                : "bg-white/[0.06]"
            }`}
          >
            <span aria-hidden className="w-7 shrink-0 text-center text-lg">{medals[i]}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-extrabold text-white">
                <bdi dir="ltr">{line.name}</bdi>
                <span className="font-bold text-white/65"> · {line.clubName}</span>
              </span>
              <span className="block text-xs font-bold text-white/65">
                ⚽ {line.goals} · 🎯 {line.assists} · {line.matches} مباراة · ريت {line.rating}
                {line.champion ? " · بطل الدوري 🏆" : ""}
              </span>
            </span>
            <span className={`font-display shrink-0 text-lg font-extrabold ${
              i === 0 ? "text-[var(--gold)]" : "text-white/85"
            }`}>
              {line.points}
              <span className="text-[11px] font-bold text-white/55"> نقطة</span>
            </span>
          </li>
        ))}
      </ol>

      <div className="border-t border-white/10 px-3 py-3">
        <div className="font-display mb-2 text-center font-extrabold text-[var(--gold)]">
          🌍 أفضل لاعب في كل قارة
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {awards.continents.map(({ continent, winner: w }) => {
            const info = CONTINENTS.find((c) => c.id === continent);
            return (
              <div key={continent} className="rounded-2xl bg-white/[0.06] px-3 py-2.5 text-center">
                <div className="text-xs font-extrabold text-[var(--gold)]">
                  {info?.icon} {info?.nameAr}
                </div>
                <div className="mt-0.5 truncate font-extrabold text-white">
                  <bdi dir="ltr">{w.name}</bdi>
                </div>
                <div className="truncate text-xs font-bold text-white/65">{w.clubName}</div>
                <div className="mt-1 text-xs font-bold text-white/75">
                  {w.points} نقطة · ⚽ {w.goals} · 🎯 {w.assists}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {(awards.managers?.length ?? 0) > 0 && (
        <div className="border-t border-white/10 px-3 py-3">
          <div className="font-display mb-2 text-center font-extrabold text-[var(--gold)]">
            👑 أفضل مدرب في العالم — التوب 5
          </div>
          <ol className="space-y-1.5">
            {(awards.managers ?? []).map((line, i) => (
              <li
                key={`${line.clubId}-${line.name}`}
                className={`flex items-center gap-2.5 rounded-2xl px-3 py-2 ${
                  line.isUser
                    ? "border border-[var(--gold)] bg-[rgba(245,197,66,0.18)]"
                    : i === 0
                      ? "border border-[var(--gold)] bg-[rgba(245,197,66,0.14)]"
                      : "bg-white/[0.06]"
                }`}
              >
                <span aria-hidden className="w-7 shrink-0 text-center text-lg">{medals[i]}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-extrabold text-white">
                    <bdi>{line.name}</bdi>
                    {line.isUser && (
                      <span className="mr-1.5 rounded-full bg-[var(--gold)] px-2 py-0.5 text-[11px] font-extrabold text-black">
                        أنت 👑
                      </span>
                    )}
                    <span className="font-bold text-white/65"> · {line.clubName}</span>
                  </span>
                  <span className="block text-xs font-bold text-white/65">
                    المركز {line.position} · {line.leaguePoints} نقطة دوري · {line.wins} فوز · سجل {line.goalsFor} واستقبل {line.goalsAgainst}
                    {line.champion ? " · بطل الدوري 🏆" : ""}
                    {line.trophies.length > 0 ? ` · بطل ${line.trophies.join(" و")}` : ""}
                  </span>
                </span>
                <span className={`font-display shrink-0 text-lg font-extrabold ${
                  i === 0 ? "text-[var(--gold)]" : "text-white/85"
                }`}>
                  {line.points}
                  <span className="text-[11px] font-bold text-white/55"> نقطة</span>
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}

/** Full-screen Ballon d'Or announcement (late October, once a year). */
function BallonSplash(props: {
  awards: SeasonAwardsSnapshot;
  onDismiss: () => void;
}) {
  useEffect(() => {
    try { navigator.vibrate?.([90, 50, 90, 50, 180]); } catch { /* bonus only */ }
  }, []);
  return (
    <div
      className="splash-in fixed inset-0 z-[70] overflow-y-auto px-4 py-6"
      style={{
        background:
          "radial-gradient(ellipse at 50% 0%, rgba(245,197,66,0.28) 0%, transparent 55%), linear-gradient(180deg, rgba(5,14,32,0.98), rgba(3,9,22,0.99))",
      }}
      role="dialog"
      aria-label="إعلان الكرة الذهبية وأفضل لاعب في كل قارة وأفضل مدرب في العالم"
    >
      <div className="mx-auto w-full max-w-xl">
        <div className="splash-rise text-center">
          <div className="font-display text-lg font-extrabold text-white/80">
            🏟️ حفل الكرة الذهبية · آخر أكتوبر
          </div>
        </div>
        <AwardsCard awards={props.awards} />
        <button
          type="button"
          onClick={props.onDismiss}
          className="font-display mt-4 w-full rounded-2xl bg-[var(--gold)] py-3.5 text-lg font-extrabold text-black"
        >
          مبروك للفائز 🌟 دوس للمتابعة
        </button>
        <div className="pb-safe" />
      </div>
    </div>
  );
}

// -------------------------------------------------------- trophy celebration
function CelebrationSplash(props: {
  celebration: Celebration;
  managerName: string;
  onDismiss: () => void;
}) {
  const { celebration } = props;
  const colors = ["var(--gold)", "var(--accent)", celebration.club.color1, "#ffffff", celebration.club.color2];
  useEffect(() => {
    try { navigator.vibrate?.([90, 50, 90, 50, 180]); } catch { /* bonus only */ }
  }, []);
  return (
    <button
      type="button"
      onClick={props.onDismiss}
      aria-label={`${celebration.title} ${celebration.subtitle} دوس للمتابعة`}
      className="splash-in fixed inset-0 z-[70] flex w-full cursor-pointer flex-col items-center justify-center overflow-hidden px-6 text-center"
      style={{
        background: `radial-gradient(ellipse at 50% 34%, ${celebration.club.color1}66 0%, transparent 64%), linear-gradient(180deg, rgba(16,14,2,0.97), rgba(6,16,8,0.98))`,
      }}
    >
      <span aria-hidden className="pointer-events-none absolute inset-0">
        {Array.from({ length: 64 }, (_, i) => (
          <span
            key={i}
            className="confetti-piece absolute top-0 block"
            style={{
              left: `${(i * 37 + 7) % 100}%`,
              width: i % 3 === 0 ? 10 : 6,
              height: i % 3 === 0 ? 15 : 9,
              borderRadius: 2,
              background: colors[i % colors.length],
              animationDelay: `${(i % 12) * 0.16}s`,
              animationDuration: `${2.4 + (i % 6) * 0.3}s`,
            }}
          />
        ))}
      </span>
      <span aria-hidden className="splash-pop block text-8xl" style={{ filter: "drop-shadow(0 18px 34px rgba(245,197,66,0.45))" }}>
        🏆
      </span>
      <span className="splash-rise mt-3 block">
        <Shield club={celebration.club} size={72} />
      </span>
      <span className="font-display splash-pop mt-4 block text-5xl font-extrabold leading-tight text-[var(--gold)] sm:text-6xl"
        style={{ textShadow: "0 6px 34px rgba(0,0,0,0.65)" }}>
        {celebration.title}
      </span>
      <span className="splash-rise mt-4 block max-w-xl text-lg font-bold leading-relaxed text-white/90">
        {celebration.subtitle}
      </span>
      <span className="splash-rise mt-3 block rounded-full bg-white/10 px-4 py-1.5 font-bold text-white">
        المدرب البطل: {props.managerName}
        {celebration.coins > 0 ? ` · +${celebration.coins} كوين 🪙` : ""}
        {celebration.budgetPrizeM
          ? ` · جائزة مالية +${fmtMoney(celebration.budgetPrizeM, celebration.club)} لميزانية النادي 💰`
          : ""}
      </span>
      <span className="absolute inset-x-0 bottom-0 pb-safe">
        <span className="block pb-5 text-sm text-white/55">دوس في أي مكان للمتابعة 🎉</span>
      </span>
    </button>
  );
}


// ------------------------------------------------- accounts + tutorial
/** New-player guide: one idea per step, in the order a manager meets them. */
const TUTORIAL_STEPS: {
  icon: string; title: string; body: string; bullets: string[];
}[] = [
  {
    icon: "🎯",
    title: "أهلاً بيك في تكتيك",
    body: "أنت المدرب: بتوقع عقد مع نادٍ، تحط التشكيلة والتكتيك، وتتفرج على الماتش دقيقة بدقيقة. مسيرتك بتكمل موسم ورا موسم في 44 دورياً في 4 قارات، وبطولات قارية وكأس عالم للأندية بأنظمتها الحالية.",
    bullets: [
      "ابدأ من «البلاد»: اختر بلداً ونادياً على قد رخصتك الحالية (رخصة C في البداية).",
      "الأندية الكبيرة محتاجة رخصة أعلى وشعبية أعلى — دول بييجوا مع النتائج.",
      "المباريات الودية من الرئيسية للتجربة من غير ما تأثر على مسيرتك.",
    ],
  },
  {
    icon: "✍️",
    title: "عقدك مع النادي",
    body: "كل نادٍ بيعرض عليك عقداً: مدة بالمواسم، راتب بالكوين، ومهام إدارة (مركز معين، عدد فوز، أهداف...). حقق المهام تاخد المكافأة، وافشل ممكن تتغرم أو تتقال.",
    bullets: [
      "رئيس النادي له شخصية ومزاج بيتحرك مع نتائجك — تابعه من إدارة النادي.",
      "لو نتائجك حلوة، أندية أكبر هتقدم لك عروض في فترات الانتقالات بس.",
      "التجديد بيتم لما يبقى في عقدك موسمين أو أقل، وأقصى مدة 5 مواسم.",
    ],
  },
  {
    icon: "🎽",
    title: "التكتيك والتشكيلة",
    body: "من تبويب «التكتيك» اختر الخطة وأسلوب اللعب وحط كل لاعب في مركزه الدقيق (ST، RW، CDM...). اللاعب بره مركزه بيقل مستواه، فخلي عينك على نسبة ملاءمة المركز.",
    bullets: [
      "عيّن الكابتن ومنفذي ركلات الجزاء والضربات الثابتة والركنيات بنفسك.",
      "المنافس بيحفظ خطتك لو ما غيرتهاش، وبيصعّب عليك كل ما تكسب — نوّع ودوّر فريقك.",
      "اللياقة والإصابات والإيقافات بتطلع لاعيبة من التشكيلة، فجهز بدايل.",
    ],
  },
  {
    icon: "⚽",
    title: "يوم الماتش",
    body: "الماتش بيتلعب محاكاة دقيقة بدقيقة مع حركة الكرة والأحداث: أهداف وبطاقات وركلات جزاء وإصابات. تقدر تبدل وتغير التكتيك والخطة وانت بتتفرج، وتتحكم في سرعة العرض.",
    bullets: [
      "الفوز بيجيب كوين وخبرة وشعبية، والتعادل أقل، والخسارة صفر كوين.",
      "تخطي الماتش للنتيجة على طول = من غير كوين، فالعب ماتشاتك بنفسك.",
      "خسرت أو اتعادلت؟ تقدر تعيد الماتش بـ5 كوين وتلغي النتيجة القديمة.",
    ],
  },
  {
    icon: "💪",
    title: "التدريب واللياقة",
    body: "قبل كل ماتش عندك أيام تدريب تختار أسلوبها: استشفاء بيرجع اللياقة لآخرها، عادي متوازن، مكثف بيزود الجاهزية بس بيجهد اللاعيبة وممكن يصيبهم، والتخطي بيخلي اللياقة تنزل.",
    bullets: [
      "اللاعب المجهد مستواه بيقل في الماتش وفرصة إصابته بتزيد.",
      "المنشأة الطبية الأقوى بتسرع علاج الإصابات وترجع اللياقة أسرع.",
      "المهام اليومية والمكافأة اليومية من الرئيسية مصدر كوين ثابت.",
    ],
  },
  {
    icon: "🔁",
    title: "الانتقالات وعقود اللاعبين",
    body: "سوق الانتقالات بيفتح في الصيف والشتا بس. اشتري وبع وتفاوض على السعر، وبعدها اتفق مع اللاعب على راتبه ومدة عقده ودوره. اللاعب اللي عقده يخلص ومتجددش هيمشي مجاناً!",
    bullets: [
      "راقب خانة «عقود اللاعبين» في إدارة النادي وجدد بدري للنجوم.",
      "اللاعبين الأحرار تقدر توقع معاهم في أي وقت من غير قيمة انتقال.",
      "النجم مش هيقبل ينزل لفريق أصغر منه بكتير، والكبار مش هيشتروا أي حد.",
    ],
  },
  {
    icon: "🪙",
    title: "الكوين والرخصة والشعبية",
    body: "الكوين عملتك أنت كمدرب: بتكسبها من الفوز والمهام اليومية ورواتب العقود والبطولات، وبتصرفها في المتجر 🛒 فوق في الرئيسية على رخصة التدريب والخطط والتكتيكات والطاقم الفني وخدمات الفريق وترقية اللاعبين.",
    bullets: [
      "الخبرة مع الكوين بيفتحوا الرخص B ثم A ثم Pro لأندية أكبر.",
      "الشعبية بتزيد بالبطولات والديربيات والمؤتمرات الصحفية، وبتنقص بالإقالة.",
      "ميزانية النادي (بعملة الدوري) غير كوينك: دي للصفقات والمنشآت والرواتب.",
    ],
  },
  {
    icon: "🏆",
    title: "البطولات والجوائز والحفظ",
    body: "مركزك في الدوري بيأهلك لبطولات قارية، والكأس المحلي بيجمع كل الدرجات، وأبطال القارات بيروحوا كأس العالم للأندية. وفي آخر الموسم جوائز: هداف، أفضل لاعب، أفضل مدرب، وبالون دور وأفضل مدرب في العالم توب 5.",
    bullets: [
      "حسابك مربوط بيوزرنيم فريد: مسيرتك وموسمك وسجلك محفوظين على حسابك بس.",
      "الإشعارات والصحافة بيقولوا لك كل اللي بيحصل: عروض وإصابات وأخبار الإدارة.",
      "الشرح ده موجود دايماً في الرئيسية وملف المدرب لو احتجت ترجع له.",
    ],
  },
];

/** Step-by-step new-player guide, reused in onboarding and from home. */
function TutorialScreen(props: {
  onBack?: () => void;
  onFinish: () => void;
  finishLabel: string;
  onSkip?: () => void;
}) {
  const [step, setStep] = useState(0);
  const current = TUTORIAL_STEPS[step] ?? TUTORIAL_STEPS[0]!;
  const last = step === TUTORIAL_STEPS.length - 1;
  return (
    <main className="mx-auto max-w-3xl px-4 pb-28">
      <header className="flex items-center gap-3 pt-6">
        {props.onBack && (
          <button type="button" onClick={props.onBack} aria-label="رجوع"
            className="shrink-0 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1">
            → رجوع
          </button>
        )}
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-2xl font-bold leading-tight">
            📖 شرح اللعبة للاعب الجديد
          </h2>
          <p className="text-sm text-[var(--dim)]">
            خطوة {step + 1} من {TUTORIAL_STEPS.length}
          </p>
        </div>
        {props.onSkip && (
          <button type="button" onClick={props.onSkip}
            aria-label="تخطي الشرح"
            className="shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1 font-bold">
            تخطي
          </button>
        )}
      </header>

      <div className="mt-4 flex gap-1.5" aria-hidden>
        {TUTORIAL_STEPS.map((s, i) => (
          <span key={s.title}
            className={`h-1.5 flex-1 rounded-full ${i <= step ? "bg-[var(--gold)]" : "bg-white/15"}`} />
        ))}
      </div>

      <section
        className="mt-4 rounded-3xl border border-[#f5c542]/35 bg-[var(--surface)] p-5"
        aria-label={`شرح: ${current.title}`}
      >
        <div aria-hidden className="text-6xl">{current.icon}</div>
        <h3 className="font-display mt-3 text-3xl font-extrabold leading-tight">
          {current.title}
        </h3>
        <p className="mt-2 leading-relaxed text-[#c9d8f2]">{current.body}</p>
        <ul className="mt-4 space-y-2.5">
          {current.bullets.map((b) => (
            <li key={b} className="flex gap-2.5 rounded-2xl bg-[var(--bg)] px-3.5 py-3">
              <span aria-hidden className="text-[var(--gold)]">●</span>
              <span className="leading-relaxed">{b}</span>
            </li>
          ))}
        </ul>
      </section>

      <div className="mt-4 grid grid-cols-2 gap-2">
        <button type="button" disabled={step === 0}
          onClick={() => setStep((s) => Math.max(0, s - 1))}
          aria-label="الخطوة اللي فاتت في الشرح"
          className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] py-3.5 font-extrabold disabled:opacity-40">
          ← اللي فاتت
        </button>
        {last ? (
          <button type="button" onClick={props.onFinish}
            className="rounded-2xl bg-[var(--accent)] py-3.5 font-extrabold text-[var(--on-accent)]">
            {props.finishLabel}
          </button>
        ) : (
          <button type="button"
            onClick={() => setStep((s) => Math.min(TUTORIAL_STEPS.length - 1, s + 1))}
            aria-label="الخطوة الجاية في الشرح"
            className="rounded-2xl bg-[var(--accent)] py-3.5 font-extrabold text-[var(--on-accent)]">
            اللي جاية ←
          </button>
        )}
      </div>

      <SectionTitle>أسئلة سريعة</SectionTitle>
      <div className="space-y-2">
        {[
          ["أبدأ منين أول مرة؟",
            "من «البلاد» اختر بلداً ونادياً صغيراً أو متوسطاً على قد رخصة C، وقع العقد، وبعدين ظبط تشكيلتك من «التكتيك» والعب أول ماتش من «الموسم»."],
          ["إزاي أكسب كوين؟",
            "العب الماتشات بنفسك واكسب (التخطي ما بيجيبش كوين)، خلص المهام اليومية، واستلم المكافأة اليومية، وحقق مهام عقدك والبطولات."],
          ["ليه نادٍ كبير رافض يوقع معايا؟",
            "غالباً رخصتك أو شعبيتك أقل من اللي النادي محتاجه. ارفع رخصتك من المتجر بالخبرة والكوين، وكبر شعبيتك بالنتائج."],
          ["لاعب مهم مشي مني مجاناً، ليه؟",
            "عقده خلص ومتجددش. تابع «عقود اللاعبين» في إدارة النادي، وهننبهك في الرئيسية قبل ما يمشوا."],
          ["بياناتي محفوظة فين؟",
            "على حساب جوجل بتاعك أنت بس، مربوطة باليوزرنيم بتاعك. سجل دخولك بنفس الجيميل من أي جهاز وهتلاقي مسيرتك زي ما سبتها."],
        ].map(([q, a]) => (
          <details key={q}
            className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
            <summary className="cursor-pointer font-extrabold">{q}</summary>
            <p className="mt-1.5 leading-relaxed text-[var(--dim)]">{a}</p>
          </details>
        ))}
      </div>
    </main>
  );
}

/** Username picker with live availability: no two managers share a name. */
function UsernameForm(props: {
  initial: string;
  submitLabel: string;
  onSubmit: (username: string) => Promise<{
    ok: boolean; username: string | null;
    error: string | null; suggestions: string[];
  }>;
}) {
  const [username, setUsername] = useState(props.initial);
  const [check, setCheck] = useState<{
    available: boolean; message: string | null; suggestions: string[];
  } | null>(null);
  const [checking, setChecking] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = username.trim();
  const unchanged = trimmed !== ""
    && trimmed.toLowerCase() === props.initial.trim().toLowerCase()
    && props.initial !== "";

  useEffect(() => {
    setError(null);
    if (!trimmed || unchanged) {
      setCheck(null);
      setChecking(false);
      return;
    }
    setChecking(true);
    const id = window.setTimeout(() => {
      api.checkUsername({ username: trimmed })
        .then((result) => setCheck(result))
        .catch(() => setCheck(null))
        .finally(() => setChecking(false));
    }, 450);
    return () => window.clearTimeout(id);
  }, [trimmed, unchanged]);

  const suggestions = error
    ? (check?.suggestions ?? [])
    : (check && !check.available ? check.suggestions : []);

  async function submit() {
    if (!trimmed || submitting) return;
    setSubmitting(true);
    try {
      const result = await props.onSubmit(trimmed);
      if (!result.ok) {
        setError(result.error ?? "حصلت مشكلة، جرب تاني.");
        if (result.suggestions.length > 0) {
          setCheck({
            available: false, message: result.error,
            suggestions: result.suggestions,
          });
        }
      }
    } catch {
      setError("حصلت مشكلة في الاتصال، جرب تاني.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mt-3">
      <label className="block">
        <span className="mb-1 block text-sm font-bold">
          اليوزرنيم (فريد، محدش تاني يقدر ياخده)
        </span>
        <span className="flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3" dir="ltr">
          <span aria-hidden className="font-extrabold text-[var(--gold)]">@</span>
          <input
            maxLength={20} required
            value={username}
            onChange={(e) => setUsername(e.target.value.replace(/\s/g, ""))}
            autoCapitalize="none"
            autoCorrect="off"
            aria-label="اليوزرنيم الفريد بتاعك"
            placeholder="coach_name"
            className="w-full bg-transparent py-2.5 text-left outline-none"
          />
        </span>
      </label>
      <p className="mt-1 text-xs text-[var(--dim)]">
        من 3 لـ20 حرف: حروف وأرقام و_ و. بس، من غير مسافات. اليوزرنيم
        ما بيتكررش، وحروف كبيرة وصغيرة بتتحسب نفس الاسم.
      </p>
      {unchanged && (
        <p className="mt-1.5 text-sm font-bold text-[var(--dim)]">
          ده اليوزرنيم بتاعك الحالي.
        </p>
      )}
      {checking && !unchanged && (
        <p className="mt-1.5 text-sm font-bold text-[var(--dim)]">
          بنتأكد إن اليوزرنيم متاح…
        </p>
      )}
      {!checking && check && !unchanged && (
        <p role={check.available ? undefined : "alert"}
          className={`mt-1.5 text-sm font-bold ${check.available ? "text-[#4ade80]" : "text-[#f87171]"}`}>
          {check.available ? "✓ " : "✗ "}{check.message}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-1.5 text-sm font-bold text-[#f87171]">
          {error}
        </p>
      )}
      {suggestions.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-bold text-[var(--dim)]">جرب:</span>
          {suggestions.map((s) => (
            <button key={s} type="button" onClick={() => setUsername(s)}
              aria-label={`اختر اليوزرنيم المقترح ${s}`}
              className="rounded-full border border-[var(--gold)] px-2.5 py-1 text-sm font-bold text-[var(--gold)]" dir="ltr">
              @{s}
            </button>
          ))}
        </div>
      )}
      <button type="button" onClick={submit}
        disabled={!trimmed || unchanged || submitting || checking
          || (check !== null && !check.available)}
        className="mt-3 w-full rounded-2xl bg-[var(--accent)] py-3.5 font-extrabold text-[var(--on-accent)] disabled:opacity-40">
        {submitting ? "جاري التسجيل…" : props.submitLabel}
      </button>
    </div>
  );
}

/**
 * First-open gate: new players get the tutorial then registration;
 * a returning manager without a username just claims one and keeps his
 * save; guests/readonly visitors can look around without saving.
 */
function OnboardingScreen(props: {
  account: AccountInfo;
  managerName: string;
  hasCareer: boolean;
  onRegister: (
    username: string, managerName: string, tutorialSeen: boolean,
  ) => Promise<{
    ok: boolean; username: string | null;
    error: string | null; suggestions: string[];
  }>;
  onPlayAsGuest: () => void;
}) {
  const isGuest = props.account.status === "guest"
    || props.account.status === "readonly";
  const [phase, setPhase] = useState<"tutorial" | "register">(
    props.account.isNewPlayer && !props.hasCareer ? "tutorial" : "register",
  );
  const [managerName, setManagerName] = useState(
    props.hasCareer ? props.managerName : "",
  );
  const [tutorialDone, setTutorialDone] = useState(false);

  if (phase === "tutorial") {
    return (
      <TutorialScreen
        onFinish={() => { setTutorialDone(true); setPhase("register"); }}
        onSkip={() => { setTutorialDone(true); setPhase("register"); }}
        finishLabel={isGuest ? "تمام، كمّل" : "تمام، سجل حسابك ✍️"}
      />
    );
  }

  return (
    <main className="mx-auto max-w-3xl px-4 pb-16">
      <div className="pt-8 text-center">
        <img
          src={logoUrl}
          alt="لوجو تكتيك: مدرب يشير إلى لوحة تكتيك ذهبية"
          width={800}
          height={800}
          className="mx-auto w-36 rounded-[26px] border border-[#f5c542]/50 shadow-[0_16px_38px_rgba(0,0,0,.6)]"
        />
        <h2 className="font-display mt-4 text-3xl font-extrabold leading-tight">
          {isGuest
            ? "أهلاً بيك في تكتيك ⚽"
            : props.hasCareer
              ? "اربط مسيرتك بيوزرنيم 🪪"
              : "سجل حساب المدرب بتاعك 🪪"}
        </h2>
        <p className="mx-auto mt-2 max-w-xl leading-relaxed text-[var(--dim)]">
          {isGuest
            ? "سجل دخولك بجوجل (Gmail) عشان تختار يوزرنيم فريد ومسيرتك تتحفظ على حسابك وتكمل من أي جهاز. أو العب كضيف للتجربة من غير حفظ."
            : props.hasCareer
              ? "مسيرتك الحالية محفوظة وهتتربط باليوزرنيم اللي هتختاره، ومحدش تاني يقدر ياخد نفس اليوزرنيم ولا يلعب على حفظك."
              : "أنت مسجل دخولك بجوجل خلاص: اختر يوزرنيم فريد محدش تاني يقدر ياخده، ومسيرتك وموسمك وسجلك هيتحفظوا على حسابك بس وتلاقيهم كل ما تفتح اللعبة من أي جهاز."}
        </p>
      </div>

      {!isGuest && (
        <section className="mt-5 rounded-3xl border border-[#f5c542]/35 bg-[var(--surface)] p-5"
          aria-label="تسجيل حساب المدرب">
          <label className="block">
            <span className="mb-1 block text-sm font-bold">
              اسم المدرب (اللي هيظهر في الصحافة والجوائز)
            </span>
            <input
              value={managerName}
              onChange={(e) => setManagerName(e.target.value.slice(0, 30))}
              aria-label="اسم المدرب"
              placeholder="مثال: كابتن زوز"
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5"
            />
          </label>
          <UsernameForm
            initial=""
            submitLabel="سجل وابدأ المسيرة ⚽"
            onSubmit={(username) => props.onRegister(
              username,
              managerName.trim() || props.managerName,
              tutorialDone || props.hasCareer,
            )}
          />
        </section>
      )}

      <div className="mt-4 grid grid-cols-1 gap-2">
        {isGuest && (
          <button type="button"
            onClick={() => { void api.signInWithGoogle(); }}
            aria-label="تسجيل الدخول بجوجل لحفظ تقدمك"
            className="flex w-full items-center justify-center gap-2.5 rounded-2xl bg-white py-3.5 font-extrabold text-[#1f2937]">
            <span aria-hidden className="font-display text-xl font-extrabold">
              <span className="text-[#4285f4]">G</span>
            </span>
            تسجيل الدخول بجوجل (Gmail)
          </button>
        )}
        <button type="button" onClick={() => setPhase("tutorial")}
          aria-label="افتح شرح اللعبة للاعب الجديد"
          className="w-full rounded-2xl border border-[var(--gold)] py-3.5 font-extrabold text-[var(--gold)]">
          📖 شرح اللعبة للاعب الجديد
        </button>
        {isGuest && (
          <button type="button" onClick={props.onPlayAsGuest}
            aria-label="العب كضيف من غير حفظ"
            className="w-full rounded-2xl border border-[var(--border)] bg-[var(--surface)] py-3.5 font-extrabold">
            العب كضيف (من غير حفظ)
          </button>
        )}
      </div>
    </main>
  );
}
