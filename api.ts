// طبقة البيانات للنسخة المنشورة على Vercel.
//
// نفس واجهة نسخة Muse بالضبط (getState / saveCareer / saveSeason / ...)
// لكن التنفيذ هنا على Supabase:
//   - تسجيل الدخول بجوجل (Gmail) عبر Supabase Auth
//   - يوزرنيم فريد لكل مدرب (جدول profiles + قيد UNIQUE على الاسم المصغّر)
//   - حفظ تقدم كل لاعب على حسابه هو بس (جدول game_saves + Row Level Security)
//   - سجل المباريات لكل حساب لوحده (جدول match_history)
//
// المتغيرات المطلوبة في Vercel (Settings → Environment Variables):
//   VITE_SUPABASE_URL              رابط مشروع Supabase
//   VITE_SUPABASE_PUBLISHABLE_KEY  المفتاح العام (أو VITE_SUPABASE_ANON_KEY)
// من غيرهم اللعبة بتشتغل كضيف للتجربة من غير حفظ، ومش بتقع.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export interface AccountInfo {
  status: "registered" | "needs_username" | "guest" | "readonly";
  username: string | null;
  canSave: boolean;
  tutorialSeen: boolean;
  isNewPlayer: boolean;
}

export interface HistoryItem {
  id: number;
  myClubId: string;
  myClubName: string;
  opponentName: string;
  competition: string;
  myGoals: number;
  opponentGoals: number;
  scorers: string[];
  createdAt: string;
}

export interface GameState {
  account: AccountInfo;
  setupJson: string | null;
  seasonJson: string | null;
  careerJson: string | null;
  history: HistoryItem[];
}

/** نفس نوع نسخة Muse: ApiResponse<typeof api, "getState"> */
export type ApiResponse<T, K extends keyof T> =
  T[K] extends (...args: never[]) => Promise<infer R> ? R : never;

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
const SUPABASE_KEY = (
  (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ??
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)
)?.trim();

export const supabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_KEY);

const supabase: SupabaseClient | null = supabaseConfigured
  ? createClient(SUPABASE_URL as string, SUPABASE_KEY as string, {
      auth: {
        flowType: "pkce",
        detectSessionInUrl: true,
        persistSession: true,
        autoRefreshToken: true,
      },
    })
  : null;

const GUEST_STATE: GameState = {
  account: {
    status: "guest",
    username: null,
    canSave: false,
    tutorialSeen: false,
    isNewPlayer: true,
  },
  setupJson: null,
  seasonJson: null,
  careerJson: null,
  history: [],
};

/**
 * الجلسة الحالية، مع انتظار اكتمال تبادل كود جوجل بعد الرجوع من
 * صفحة تسجيل الدخول (الرابط بيكون فيه ?code=...) عشان أول تحميل
 * ما يقرأش «ضيف» بالغلط.
 */
async function currentUserId(): Promise<string | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  if (data.session?.user) return data.session.user.id;
  const hasAuthCode = new URLSearchParams(window.location.search).has("code");
  if (!hasAuthCode) return null;
  return await new Promise<string | null>((resolve) => {
    const timer = window.setTimeout(() => {
      subscription.unsubscribe();
      resolve(null);
    }, 6000);
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        if (session?.user) {
          window.clearTimeout(timer);
          subscription.unsubscribe();
          // نظّف كود التسجيل من الرابط من غير إعادة تحميل.
          window.history.replaceState(null, "", window.location.pathname);
          resolve(session.user.id);
        }
      },
    );
  });
}

const RESERVED_USERNAMES = new Set([
  "admin", "administrator", "owner", "muse", "support", "system",
  "taktika", "taktyk", "tktyk", "تكتيك", "الادارة", "الإدارة",
]);

/** رسالة عربية لو اليوزرنيم غير صالح، أو null لو صالح. */
function usernameProblem(raw: string): string | null {
  const username = raw.trim();
  if (username.length < 3) return "اليوزرنيم لازم يكون 3 حروف على الأقل.";
  if (username.length > 20) return "اليوزرنيم أقصاه 20 حرف.";
  if (!/^[\p{L}\p{N}][\p{L}\p{N}_.]*$/u.test(username)) {
    return "اليوزرنيم حروف وأرقام و_ و. بس، وبيبدأ بحرف أو رقم، ومن غير مسافات.";
  }
  if (!/\p{L}/u.test(username)) return "اليوزرنيم لازم يكون فيه حرف واحد على الأقل.";
  if (/[_.]$/.test(username) || /[_.]{2}/.test(username)) {
    return "اليوزرنيم ما ينفعش يخلص بـ_ أو . ولا يكون فيه اتنين ورا بعض.";
  }
  if (RESERVED_USERNAMES.has(username.toLowerCase())) {
    return "اليوزرنيم ده محجوز، اختر واحد تاني.";
  }
  return null;
}

function usernameSuggestions(raw: string): string[] {
  const base = raw.trim().replace(/[_.]+$/, "").slice(0, 16) || "coach";
  return [`${base}_fc`, `${base}10`, `coach_${base}`.slice(0, 20)];
}

interface ProfileRow {
  username: string;
  tutorial_seen: boolean;
}

interface SaveRow {
  setup_json: string | null;
  season_json: string | null;
  career_json: string | null;
}

interface HistoryRow {
  id: number;
  my_club_id: string;
  my_club_name: string;
  opponent_name: string;
  competition: string;
  my_goals: number;
  opponent_goals: number;
  scorers: unknown;
  created_at: string;
}

async function upsertSave(
  patch: Partial<{
    setup_json: string | null;
    season_json: string | null;
    career_json: string | null;
  }>,
): Promise<{ ok: boolean }> {
  if (!supabase) return { ok: false };
  const userId = await currentUserId();
  if (!userId) return { ok: false };
  const { error } = await supabase.from("game_saves").upsert(
    { user_id: userId, ...patch, updated_at: new Date().toISOString() },
    { onConflict: "user_id" },
  );
  if (error) throw new Error(error.message);
  return { ok: true };
}

export type GiftRewardType = "coins";

export interface GiftCodeResult {
  status: "ok" | "invalid" | "already" | "guest" | "too_many" | "unavailable";
  rewardType: GiftRewardType | null;
  rewardAmount: number | null;
  coinsBalance: number | null;
  message: string;
}

/** Same normalization as Supabase: uppercase, no spaces or hyphens. */
export function normalizeGiftCode(raw: string): string {
  return raw.replace(/[\s-]+/g, "").toUpperCase();
}

export function giftCodeProblem(raw: string): string | null {
  const code = normalizeGiftCode(raw);
  if (code.length < 4 || code.length > 32) {
    return "الكود لازم يكون من 4 لـ32 حرف أو رقم.";
  }
  if (!/^[A-Z0-9_]+$/.test(code)) {
    return "الكود حروف إنجليزية وأرقام و_ بس، والمسافات والشرطات بتتشال تلقائياً.";
  }
  return null;
}

export const api = {
  /** تسجيل الدخول بجوجل: بيحوّل اللاعب لصفحة جوجل ويرجع لنفس الموقع. */
  async signInWithGoogle(): Promise<void> {
    if (!supabase) {
      window.alert(
        "تسجيل الدخول لسه مش متفعل على النسخة دي. صاحب اللعبة محتاج يربط Supabase الأول (شوف ملف تعليمات النشر).",
      );
      return;
    }
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/`,
        queryParams: { prompt: "select_account" },
      },
    });
    if (error) window.alert("حصلت مشكلة في تسجيل الدخول بجوجل، جرب تاني.");
  },

  async signOut(): Promise<void> {
    if (supabase) await supabase.auth.signOut();
  },

  async getState(_args: Record<string, never>): Promise<GameState> {
    if (!supabase) return GUEST_STATE;
    const userId = await currentUserId();
    if (!userId) return GUEST_STATE;
    const [profileRes, saveRes, historyRes] = await Promise.all([
      supabase
        .from("profiles")
        .select("username, tutorial_seen")
        .eq("id", userId)
        .maybeSingle(),
      supabase
        .from("game_saves")
        .select("setup_json, season_json, career_json")
        .eq("user_id", userId)
        .maybeSingle(),
      supabase
        .from("match_history")
        .select(
          "id, my_club_id, my_club_name, opponent_name, competition, my_goals, opponent_goals, scorers, created_at",
        )
        .eq("user_id", userId)
        .order("id", { ascending: false })
        .limit(50),
    ]);
    const profile = profileRes.data as ProfileRow | null;
    const save = saveRes.data as SaveRow | null;
    const historyRows = (historyRes.data ?? []) as HistoryRow[];
    const isNewPlayer =
      !save?.setup_json && !save?.season_json && !save?.career_json &&
      historyRows.length === 0;
    return {
      account: {
        status: profile ? "registered" : "needs_username",
        username: profile?.username ?? null,
        canSave: true,
        tutorialSeen: profile?.tutorial_seen ?? false,
        isNewPlayer,
      },
      setupJson: save?.setup_json ?? null,
      seasonJson: save?.season_json ?? null,
      careerJson: save?.career_json ?? null,
      history: historyRows.map((row) => ({
        id: row.id,
        myClubId: row.my_club_id,
        myClubName: row.my_club_name,
        opponentName: row.opponent_name,
        competition: row.competition,
        myGoals: row.my_goals,
        opponentGoals: row.opponent_goals,
        scorers: Array.isArray(row.scorers)
          ? row.scorers.filter((v): v is string => typeof v === "string")
          : [],
        createdAt: row.created_at,
      })),
    };
  },

  async checkUsername(args: { username: string }): Promise<{
    available: boolean;
    message: string | null;
    suggestions: string[];
  }> {
    const problem = usernameProblem(args.username);
    if (problem) return { available: false, message: problem, suggestions: [] };
    if (!supabase) {
      return {
        available: false,
        message: "التسجيل لسه مش متفعل على النسخة دي.",
        suggestions: [],
      };
    }
    // دالة في قاعدة البيانات بترد «متاح ولا لأ» من غير ما تكشف بيانات حد.
    const { data, error } = await supabase.rpc("username_available", {
      p_username: args.username.trim(),
    });
    if (error) {
      return { available: false, message: "مش قادرين نتأكد دلوقتي، جرب تاني.", suggestions: [] };
    }
    if (data === false) {
      return {
        available: false,
        message: "اليوزرنيم ده مستخدم من مدرب تاني، اختر غيره.",
        suggestions: usernameSuggestions(args.username),
      };
    }
    return { available: true, message: "اليوزرنيم متاح ✓", suggestions: [] };
  },

  async saveUsername(args: {
    username: string;
    tutorialSeen?: boolean;
  }): Promise<{
    ok: boolean;
    username: string | null;
    error: string | null;
    suggestions: string[];
  }> {
    if (!supabase) {
      return {
        ok: false, username: null,
        error: "التسجيل لسه مش متفعل على النسخة دي.",
        suggestions: [],
      };
    }
    const userId = await currentUserId();
    if (!userId) {
      return {
        ok: false, username: null,
        error: "سجل دخولك بجوجل الأول عشان تحجز اليوزرنيم وتحفظ بياناتك.",
        suggestions: [],
      };
    }
    const problem = usernameProblem(args.username);
    if (problem) return { ok: false, username: null, error: problem, suggestions: [] };
    const username = args.username.trim();
    const { error } = await supabase.from("profiles").upsert(
      {
        id: userId,
        username,
        username_norm: username.toLowerCase(),
        ...(args.tutorialSeen ? { tutorial_seen: true } : {}),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "id" },
    );
    if (error) {
      // 23505 = قيد UNIQUE: حد تاني خد نفس اليوزرنيم (حروف كبيرة/صغيرة نفس الاسم).
      if (error.code === "23505") {
        return {
          ok: false, username: null,
          error: "اليوزرنيم ده مستخدم من مدرب تاني، اختر غيره.",
          suggestions: usernameSuggestions(username),
        };
      }
      return {
        ok: false, username: null,
        error: "حصلت مشكلة في التسجيل، جرب تاني.",
        suggestions: [],
      };
    }
    return { ok: true, username, error: null, suggestions: [] };
  },

  async markTutorialSeen(_args: Record<string, never>): Promise<{ ok: boolean }> {
    if (!supabase) return { ok: false };
    const userId = await currentUserId();
    if (!userId) return { ok: false };
    const { error } = await supabase
      .from("profiles")
      .update({ tutorial_seen: true, updated_at: new Date().toISOString() })
      .eq("id", userId);
    return { ok: !error };
  },

  async saveSetup(args: { setupJson: string }): Promise<{ ok: boolean }> {
    return upsertSave({ setup_json: args.setupJson });
  },

  async saveSeason(args: { seasonJson: string }): Promise<{ ok: boolean }> {
    return upsertSave({ season_json: args.seasonJson });
  },

  async saveCareer(args: { careerJson: string }): Promise<{ ok: boolean }> {
    return upsertSave({ career_json: args.careerJson });
  },

  async clearSeason(_args: Record<string, never>): Promise<{ ok: boolean }> {
    return upsertSave({ season_json: null });
  },

  async recordMatch(args: {
    myClubId: string;
    myClubName: string;
    opponentName: string;
    competition: string;
    myGoals: number;
    opponentGoals: number;
    scorers: string[];
  }): Promise<{ id: number }> {
    if (!supabase) return { id: 0 };
    const userId = await currentUserId();
    if (!userId) return { id: 0 };
    const { data, error } = await supabase
      .from("match_history")
      .insert({
        user_id: userId,
        my_club_id: args.myClubId,
        my_club_name: args.myClubName,
        opponent_name: args.opponentName,
        competition: args.competition,
        my_goals: args.myGoals,
        opponent_goals: args.opponentGoals,
        scorers: args.scorers,
      })
      .select("id")
      .single();
    if (error || !data) return { id: 0 };
    return { id: (data as { id: number }).id };
  },

  async deleteHistoryItem(args: { id: number }): Promise<{ ok: boolean }> {
    if (!supabase) return { ok: false };
    const userId = await currentUserId();
    if (!userId) return { ok: false };
    const { error } = await supabase
      .from("match_history")
      .delete()
      .eq("id", args.id)
      .eq("user_id", userId);
    return { ok: !error };
  },

  /** Claim the one-time global 30-season completion number. Safe before
   *  the completion SQL has been run: returns rank null, never throws. */
  async claimCareerCompletion(args: {
    completedSeasons: number;
    summary: unknown;
  }): Promise<{ rank: number | null; unavailable: boolean }> {
    if (!supabase || args.completedSeasons < 30) {
      return { rank: null, unavailable: true };
    }
    const userId = await currentUserId();
    if (!userId) return { rank: null, unavailable: true };
    const { data, error } = await supabase.rpc("claim_career_completion", {
      p_completed_seasons: args.completedSeasons,
      p_summary: args.summary ?? {},
    });
    if (error || !data) return { rank: null, unavailable: true };
    const row = Array.isArray(data) ? data[0] : data;
    const rank = Number((row as { rank?: unknown } | undefined)?.rank);
    return Number.isFinite(rank) && rank > 0
      ? { rank, unavailable: false }
      : { rank: null, unavailable: true };
  },

  async getCareerCompletion(): Promise<{ rank: number | null }> {
    if (!supabase) return { rank: null };
    const userId = await currentUserId();
    if (!userId) return { rank: null };
    const { data, error } = await supabase
      .from("career_completions")
      .select("rank")
      .eq("user_id", userId)
      .maybeSingle();
    if (error || !data) return { rank: null };
    const rank = Number((data as { rank?: unknown }).rank);
    return { rank: Number.isFinite(rank) && rank > 0 ? rank : null };
  },

  /** Redeem a gift code through the atomic Supabase RPC. The code itself
   *  is never stored or checked in the frontend. Safe before the gift
   *  SQL has been run: reports unavailable instead of throwing. */
  async redeemGiftCode(args: { code: string }): Promise<GiftCodeResult> {
    const problem = giftCodeProblem(args.code);
    if (problem) {
      return {
        status: "invalid", rewardType: null, rewardAmount: null,
        coinsBalance: null, message: problem,
      };
    }
    if (!supabase) {
      return {
        status: "unavailable", rewardType: null, rewardAmount: null,
        coinsBalance: null,
        message: "أكواد الهدايا غير مفعلة حالياً.",
      };
    }
    const userId = await currentUserId();
    if (!userId) {
      return {
        status: "guest", rewardType: null, rewardAmount: null,
        coinsBalance: null,
        message: "سجل دخولك بجوجل الأول عشان تستبدل كود الهدية وتحفظ مكافأتك على حسابك.",
      };
    }
    const { data, error } = await supabase.rpc("redeem_gift_code", {
      p_code: normalizeGiftCode(args.code),
    });
    if (error || !data) {
      const detail = `${error?.code ?? ""} ${error?.message ?? ""}`.toLowerCase();
      const notInstalled = detail.includes("pgrst202")
        || detail.includes("redeem_gift_code")
        || detail.includes("schema cache")
        || detail.includes("does not exist");
      return {
        status: "unavailable", rewardType: null, rewardAmount: null,
        coinsBalance: null,
        message: notInstalled
          ? "أكواد الهدايا غير مفعلة حالياً."
          : "حصلت مشكلة في استبدال الكود، جرب تاني بعد شوية.",
      };
    }
    const row = (Array.isArray(data) ? data[0] : data) as {
      status?: unknown; reward_type?: unknown;
      reward_amount?: unknown; coins_balance?: unknown;
    } | undefined;
    const status = String(row?.status ?? "unavailable");
    const rewardAmount = Number(row?.reward_amount);
    const coinsBalance = Number(row?.coins_balance);
    if (status === "ok" && Number.isFinite(rewardAmount) && rewardAmount > 0) {
      return {
        status: "ok",
        rewardType: row?.reward_type === "coins" ? "coins" : null,
        rewardAmount,
        coinsBalance: Number.isFinite(coinsBalance) ? coinsBalance : null,
        message: `مبروك يا كابتن! 🎁 اتضاف لحسابك ${rewardAmount} كوين.`,
      };
    }
    if (status === "already") {
      return {
        status: "already", rewardType: null, rewardAmount: null,
        coinsBalance: null,
        message: "انت استبدلت الكود ده قبل كده على حسابك، وكل كود بيشتغل مرة واحدة لكل مدرب.",
      };
    }
    if (status === "too_many") {
      return {
        status: "too_many", rewardType: null, rewardAmount: null,
        coinsBalance: null,
        message: "حاولت كتير في وقت قصير. استنى شوية وجرب تاني.",
      };
    }
    if (status === "guest") {
      return {
        status: "guest", rewardType: null, rewardAmount: null,
        coinsBalance: null,
        message: "سجل دخولك بجوجل الأول عشان تستبدل كود الهدية.",
      };
    }
    if (status === "invalid") {
      return {
        status: "invalid", rewardType: null, rewardAmount: null,
        coinsBalance: null,
        message: "الكود ده مش شغال. اتأكد إنك كاتبه صح وجرب تاني.",
      };
    }
    return {
      status: "unavailable", rewardType: null, rewardAmount: null,
      coinsBalance: null,
      message: "أكواد الهدايا غير مفعلة حالياً، أو مسيرتك لسه ما اتحفظتش. جرب تاني بعد شوية.",
    };
  },

  async clearHistory(_args: Record<string, never>): Promise<{ ok: boolean }> {
    if (!supabase) return { ok: false };
    const userId = await currentUserId();
    if (!userId) return { ok: false };
    const { error } = await supabase
      .from("match_history")
      .delete()
      .eq("user_id", userId);
    return { ok: !error };
  },
};
