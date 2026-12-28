import { useState } from "react";
import type { CareerCompletion } from "./career";

export function completionShareText(completion: CareerCompletion): string {
  const s = completion.summary;
  const rank = completion.globalRank
    ? ` وأنا المدرب رقم ${completion.globalRank} عالمياً اللي يختمها!`
    : "";
  const best = s.bestSeason
    ? ` أهم موسم في تاريخي: ${s.bestSeason.seasonLabel} مع ${s.bestSeason.clubName}.`
    : "";
  return `🏆 ختمت لعبة «تكتيك» بعد ${s.completedSeasons} موسم!${rank} `
    + `حققت ${s.trophyCount} بطولة، ولعبت ${s.record.played} مباراة `
    + `بنسبة فوز ${s.winPct}%.${best} انضم وابدأ في صنع تاريخك التدريبي: `
    + `https://taktik-beta.vercel.app`;
}

export function CareerCompletionModal(props: {
  completion: CareerCompletion;
  rankPending: boolean;
  /** True while the finished 30-season career is still the active one:
   *  the screen cannot be closed or bypassed, only shared or restarted.
   *  False only for viewing the historical certificate during a later,
   *  already-started career. */
  locked: boolean;
  onClose: () => void;
  onRestart: () => void;
  showNotice: (text: string) => void;
}) {
  const { completion } = props;
  const s = completion.summary;
  const [confirmRestart, setConfirmRestart] = useState(false);

  async function share() {
    const text = completionShareText(completion);
    try {
      if (navigator.share) {
        await navigator.share({
          title: "ختمت لعبة تكتيك 🏆",
          text,
          url: "https://taktik-beta.vercel.app",
        });
        return;
      }
      throw new Error("share unavailable");
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      try {
        await navigator.clipboard.writeText(text);
        props.showNotice("اتنسخ ملخص مسيرتك 📋 الصقه وشاركه مع صحابك!");
      } catch {
        props.showNotice(text);
      }
    }
  }

  const stats: [string, string][] = [
    [String(s.completedSeasons), "موسم مكتمل"],
    [String(s.record.played), "مباراة"],
    [`${s.record.won} / ${s.record.drawn} / ${s.record.lost}`, "فوز / تعادل / خسارة"],
    [`${s.winPct}%`, "نسبة الفوز"],
    [`${s.record.gf} - ${s.record.ga}`, "أهداف له - عليه"],
    [String(s.trophyCount), "بطولة"],
    [String(s.coins), "كوين"],
    [`${s.popularity}%`, "شعبية"],
  ];

  return (
    <div className="fixed inset-0 z-[90] overflow-y-auto bg-black/80 p-3 backdrop-blur-sm"
      role="dialog" aria-modal="true" aria-label="تهنئة إتمام 30 موسماً">
      <main className="mx-auto my-4 max-w-2xl overflow-hidden rounded-[2rem] border border-[var(--gold)] bg-[var(--bg)] shadow-2xl">
        <header className="bg-[var(--surface2)] px-5 py-7 text-center">
          <div aria-hidden className="text-6xl">🏆</div>
          <h2 className="font-display mt-2 text-3xl font-extrabold text-[var(--gold)]">
            مبروك يا {s.managerName}!
          </h2>
          <p className="mt-2 text-lg font-bold">
            خلصت اللعبة بعد {s.completedSeasons} موسم… وأنت أفضل مدرب مرّ على «تكتيك»!
          </p>
          {completion.globalRank ? (
            <p className="mx-auto mt-4 max-w-md rounded-2xl border border-[var(--gold)] bg-[var(--bg)] px-4 py-3 font-display text-2xl font-extrabold">
              أنت المدرب رقم {completion.globalRank} عالمياً 🌍
            </p>
          ) : (
            <p className="mx-auto mt-4 max-w-md rounded-2xl border border-dashed border-[var(--gold)] px-4 py-3 text-sm text-[var(--dim)]">
              {props.rankPending
                ? "جاري تسجيل ترتيبك العالمي…"
                : "رقمك العالمي هيظهر هنا بعد تفعيل تسجيل أرقام الختم، وإنجازك محفوظ في مسيرتك."}
            </p>
          )}
        </header>

        <section className="px-5 py-4" aria-label="أرقام المسيرة">
          <h3 className="font-display text-xl font-extrabold">أرقامك في التاريخ 📊</h3>
          <div className="mt-3 grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
            {stats.map(([value, label]) => (
              <div key={label} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
                <div className="font-display text-xl font-extrabold">{value}</div>
                <div className="text-xs text-[var(--dim)]">{label}</div>
              </div>
            ))}
          </div>
          <p className="mt-2 text-sm text-[var(--dim)]">
            رخصة التدريب: مستوى {s.license} · الأندية اللي دربتها: {s.clubs.join("، ") || "—"}
          </p>
        </section>

        <section className="px-5 py-2" aria-label="أهم الإنجازات">
          <h3 className="font-display text-xl font-extrabold">أهم إنجازاتك 🥇</h3>
          {s.trophies.length === 0 && s.managerAwards.length === 0 ? (
            <p className="mt-2 rounded-2xl border border-dashed border-[var(--border)] p-4 text-center text-[var(--dim)]">
              30 موسم من الكفاح نفسه إنجاز يستحق الاحترام، حتى لو دولاب البطولات فضل فاضي.
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {s.trophies.slice(0, 8).map((t) => (
                <li key={t.title} className="flex items-center gap-3 rounded-2xl border border-[var(--gold)] bg-[var(--surface)] p-3">
                  <span aria-hidden className="text-2xl">🏆</span>
                  <span>
                    <span className="block font-bold">{t.title}{t.count > 1 ? ` ×${t.count}` : ""}</span>
                    <span className="block text-sm text-[var(--dim)]">مواسم {t.seasons.join(" · ")}</span>
                  </span>
                </li>
              ))}
              {s.managerAwards.slice(0, 5).map((a, i) => (
                <li key={`${a.title}-${a.seasonLabel}-${i}`} className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
                  <span aria-hidden className="text-2xl">🏅</span>
                  <span>
                    <span className="block font-bold">{a.title} · موسم {a.seasonLabel}</span>
                    <span className="block text-sm text-[var(--dim)]">{a.clubName}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {s.bestSeason && (
          <section className="px-5 py-3" aria-label="أهم موسم">
            <div className="rounded-3xl border border-[var(--accent)] bg-[var(--surface)] p-4">
              <h3 className="font-display text-xl font-extrabold">أهم موسم في تاريخك ⭐</h3>
              <p className="mt-1 font-bold">
                موسم {s.bestSeason.seasonLabel} مع {s.bestSeason.clubName}
              </p>
              <p className="text-sm text-[var(--dim)]">{s.bestSeason.reason}.</p>
            </div>
          </section>
        )}

        <section className="px-5 py-3 text-center">
          <p className="font-display text-lg font-bold text-[var(--gold)]">
            الأساطير ما بتتولدش في يوم… الأساطير بتتبني موسم ورا موسم، وأنت بنيت تاريخك بإيدك. 💪
          </p>
          <div className="mt-4 rounded-3xl bg-[var(--surface)] p-4 text-right">
            <p>
              شكراً من القلب إنك لعبت «تكتيك» وكملت الرحلة كلها لحد الختم.
              وجود مدرب زيك هو اللي بيخلي اللعبة تكبر وتستاهل كل تعب اتعمل فيها.
            </p>
            <p className="mt-3 font-bold">— مطور اللعبة</p>
            <p className="font-display text-lg font-extrabold" dir="ltr">Zeyad Mohamed</p>
          </div>
        </section>

        <footer className="space-y-2 px-5 pb-6 pt-2">
          <button type="button" onClick={() => void share()}
            className="w-full rounded-2xl bg-[var(--gold)] py-3 font-display text-lg font-extrabold text-black">
            شارك المسيرة 📣
          </button>
          {!props.locked && (
            <button type="button" onClick={props.onClose}
              className="w-full rounded-2xl border border-[var(--accent)] py-3 font-extrabold text-[var(--accent)]">
              إغلاق الشهادة
            </button>
          )}
          {!confirmRestart ? (
            <button type="button" onClick={() => setConfirmRestart(true)}
              className="w-full rounded-2xl border border-[var(--border)] py-3 font-extrabold text-[var(--dim)]">
              ابدأ من البداية
            </button>
          ) : (
            <div className="rounded-2xl border border-[var(--danger)] p-3 text-center">
              <p className="font-bold">
                متأكد؟ المسيرة الحالية هتتمسح وتبدأ من الصفر، لكن حساب جوجل
                واليوزرنيم ورقم ختمك التاريخي وملخصه هيفضلوا محفوظين.
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button type="button" onClick={props.onRestart}
                  className="rounded-xl bg-[var(--danger)] py-2.5 font-extrabold text-white">
                  أيوه، ابدأ من البداية
                </button>
                <button type="button" onClick={() => setConfirmRestart(false)}
                  className="rounded-xl border border-[var(--border)] py-2.5 font-extrabold">
                  إلغاء
                </button>
              </div>
            </div>
          )}
        </footer>
      </main>
    </div>
  );
}
