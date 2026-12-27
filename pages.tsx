// صفحات الموقع الثابتة: سياسة الخصوصية، التواصل، عن اللعبة.
// بتتفتح من روابط الفوتر تحت، وروابطها المباشرة:
//   /privacy   /contact   /about
// بريد التواصل بييجي من متغير VITE_CONTACT_EMAIL في Vercel.
import type { ReactNode } from "react";
import logoUrl from "./assets/logo.webp";

const CONTACT_EMAIL = (
  import.meta.env.VITE_CONTACT_EMAIL as string | undefined
)?.trim();

export function SiteFooter() {
  return (
    <footer className="mx-auto -mt-16 max-w-3xl px-4 pb-28 pt-2 text-center">
      <nav
        aria-label="روابط الموقع"
        className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-sm font-bold text-[var(--dim)]"
      >
        <a href="/about" className="py-1 hover:text-[var(--gold)]">عن اللعبة</a>
        <a href="/privacy" className="py-1 hover:text-[var(--gold)]">سياسة الخصوصية</a>
        <a href="/contact" className="py-1 hover:text-[var(--gold)]">تواصل معانا</a>
      </nav>
      <p className="mt-1 text-xs text-[var(--dim)]">
        تكتيك ⚽ لعبة مدرب كرة قدم في المتصفح
      </p>
    </footer>
  );
}

function PageShell(props: { title: string; children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-[var(--bg)] text-[var(--text)]" dir="rtl">
      <main className="mx-auto max-w-3xl px-4 pb-16 pt-8">
        <header className="flex items-center gap-3">
          <a href="/" aria-label="ارجع للعبة تكتيك" className="shrink-0">
            <img
              src={logoUrl}
              alt="لوجو تكتيك"
              width={800}
              height={800}
              className="w-14 rounded-2xl border border-[#f5c542]/50"
            />
          </a>
          <div>
            <h1 className="font-display text-3xl font-extrabold leading-tight">
              {props.title}
            </h1>
            <a href="/" className="text-sm font-bold text-[var(--gold)]">
              → ارجع للعبة
            </a>
          </div>
        </header>
        <div className="mt-6 space-y-5 leading-relaxed text-[#c9d8f2]">
          {props.children}
        </div>
        <footer className="mt-10 border-t border-[var(--border)] pt-4 text-center text-sm font-bold text-[var(--dim)]">
          <nav aria-label="روابط الموقع" className="flex flex-wrap justify-center gap-x-4 gap-y-1">
            <a href="/" className="py-1 hover:text-[var(--gold)]">اللعبة</a>
            <a href="/about" className="py-1 hover:text-[var(--gold)]">عن اللعبة</a>
            <a href="/privacy" className="py-1 hover:text-[var(--gold)]">سياسة الخصوصية</a>
            <a href="/contact" className="py-1 hover:text-[var(--gold)]">تواصل معانا</a>
          </nav>
        </footer>
      </main>
    </div>
  );
}

function Section(props: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="font-display mb-1.5 text-xl font-extrabold text-[var(--text)]">
        {props.title}
      </h2>
      {props.children}
    </section>
  );
}

export function PrivacyPage() {
  return (
    <PageShell title="سياسة الخصوصية">
      <p className="text-sm text-[var(--dim)]">آخر تحديث: 28 ديسمبر 2026</p>
      <p>
        «تكتيك» لعبة مدرب كرة قدم بتتلعب في المتصفح. الصفحة دي بتشرح
        ببساطة إيه البيانات اللي بنجمعها، وليه، وإزاي تقدر تتحكم فيها.
      </p>

      <Section title="إيه اللي بنجمعه؟">
        <ul className="list-inside list-disc space-y-1.5">
          <li>
            <strong className="text-[var(--text)]">بيانات تسجيل الدخول بجوجل:</strong>{" "}
            لما تسجل دخولك بحساب جوجل (Gmail)، بنستلم من جوجل اسمك وبريدك
            الإلكتروني وصورة حسابك لو موجودة، عشان نعرف حسابك ونربط تقدمك بيه.
            إحنا ما بنشوفش كلمة سر الجيميل بتاعتك أبداً، وتسجيل الدخول بيتم
            على صفحة جوجل نفسها.
          </li>
          <li>
            <strong className="text-[var(--text)]">اليوزرنيم وبيانات اللعب:</strong>{" "}
            اليوزرنيم اللي بتختاره، ومسيرتك كمدرب، وموسمك الحالي، وسجل
            مبارياتك، وإعدادات تشكيلتك. دي بيانات اللعبة اللي بنحفظها عشان
            تكمل من أي جهاز.
          </li>
          <li>
            <strong className="text-[var(--text)]">بيانات تقنية أساسية:</strong>{" "}
            زي نوع المتصفح والجهاز، ودي بتتسجل تلقائياً عند مقدمي الاستضافة
            وقاعدة البيانات لأغراض الأمان وتشغيل الموقع.
          </li>
        </ul>
      </Section>

      <Section title="بنستخدم البيانات دي في إيه؟">
        <ul className="list-inside list-disc space-y-1.5">
          <li>حفظ تقدمك وربطه بحسابك أنت بس، عشان محدش تاني يلعب على حفظك.</li>
          <li>التأكد إن اليوزرنيم بتاعك فريد ومش مستخدم من مدرب تاني.</li>
          <li>تشغيل اللعبة وإصلاح الأعطال وحماية الحسابات من إساءة الاستخدام.</li>
        </ul>
        <p className="mt-2">
          ما بنبيعش بياناتك، وما بنبعتش رسائل تسويقية على بريدك.
        </p>
      </Section>

      <Section title="مين بيخزن البيانات؟">
        <p>
          الموقع مستضاف على Vercel، والحسابات وقاعدة البيانات على Supabase،
          وتسجيل الدخول بيتم عبر جوجل. كل لاعب يقدر يوصل لبياناته هو بس،
          وده مفروض بقواعد أمان على مستوى قاعدة البيانات نفسها.
        </p>
      </Section>

      <Section title="الكوكيز والتخزين المحلي">
        <p>
          بنستخدم التخزين المحلي في متصفحك لحفظ جلسة تسجيل دخولك وبعض
          تفضيلات اللعبة زي كتم الصوت. من غيرهم هتحتاج تسجل دخولك كل مرة.
          لو ضفنا إعلانات أو أدوات تحليل في المستقبل، هنحدّث الصفحة دي
          قبل تفعيلها ونوضح إيه اللي اتغير.
        </p>
      </Section>

      <Section title="اللعب كضيف">
        <p>
          تقدر تجرب اللعبة من غير تسجيل دخول. في الحالة دي تقدمك مش بيتحفظ
          على أي حساب وبيضيع لما تقفل الصفحة.
        </p>
      </Section>

      <Section title="حقوقك: حذف حسابك وبياناتك">
        <p>
          تقدر في أي وقت تطلب حذف حسابك وكل بيانات لعبك نهائياً، أو تسأل
          عن البيانات المحفوظة عنك، عن طريق صفحة{" "}
          <a href="/contact" className="font-bold text-[var(--gold)]">تواصل معانا</a>.
          هننفذ طلب الحذف بعد التأكد إنك صاحب الحساب.
        </p>
      </Section>

      <Section title="الأطفال">
        <p>
          اللعبة موجهة لجمهور عام، ومش مصممة لجمع بيانات من أطفال دون
          السن القانوني لاستخدام حساب جوجل في بلدهم.
        </p>
      </Section>

      <Section title="تغييرات السياسة">
        <p>
          لو غيّرنا السياسة دي هنحدّث تاريخ «آخر تحديث» فوق، والتغييرات
          المهمة هنعلن عنها داخل اللعبة.
        </p>
      </Section>
    </PageShell>
  );
}

export function ContactPage() {
  return (
    <PageShell title="تواصل معانا">
      <p>
        عندك مشكلة في تسجيل الدخول؟ تقدمك ما اتحفظش؟ عندك اقتراح يخلي
        «تكتيك» أحلى؟ ابعتلنا وهنرد عليك.
      </p>
      {CONTACT_EMAIL ? (
        <section
          className="rounded-3xl border border-[#f5c542]/35 bg-[var(--surface)] p-5 text-center"
          aria-label="بريد التواصل"
        >
          <div aria-hidden className="text-4xl">✉️</div>
          <p className="mt-2 font-bold text-[var(--text)]">ابعت لنا على البريد ده:</p>
          <a
            href={`mailto:${CONTACT_EMAIL}`}
            className="font-display mt-1 inline-block break-all text-xl font-extrabold text-[var(--gold)]"
            dir="ltr"
          >
            {CONTACT_EMAIL}
          </a>
          <p className="mt-2 text-sm text-[var(--dim)]">
            اكتب في عنوان الرسالة نوع المشكلة، ولو المشكلة في حسابك ابعت
            من نفس الجيميل اللي سجلت بيه واذكر اليوزرنيم بتاعك.
          </p>
        </section>
      ) : (
        <p className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
          بريد التواصل هيتضاف هنا قريباً قبل الإطلاق الرسمي.
        </p>
      )}
      <Section title="قبل ما تبعت، جرب دول">
        <ul className="list-inside list-disc space-y-1.5">
          <li>تقدمك مش ظاهر؟ تأكد إنك مسجل دخولك بنفس الجيميل اللي لعبت بيه قبل كده.</li>
          <li>اليوزرنيم مرفوض؟ ممكن يكون مستخدم من مدرب تاني، جرب الاقتراحات اللي بتظهر لك.</li>
          <li>اللعبة بطيئة أول مرة؟ أول تحميل بيجيب بيانات كل الدوريات، وبعدها بتفتح أسرع.</li>
        </ul>
      </Section>
      <Section title="طلب حذف الحساب">
        <p>
          لو عايز تحذف حسابك وبيانات لعبك نهائياً، ابعت لنا من نفس الجيميل
          المسجل واكتب «حذف حسابي» في العنوان مع اليوزرنيم بتاعك.
        </p>
      </Section>
    </PageShell>
  );
}

export function AboutPage() {
  return (
    <PageShell title="عن تكتيك ⚽">
      <p>
        «تكتيك» لعبة مدرب كرة قدم عربية بتتلعب في المتصفح على طول، من
        غير تحميل. ابدأ مسيرتك من نادٍ صغير على قد رخصتك، وابنِ اسمك
        موسم ورا موسم لحد ما توصل لأكبر أندية العالم.
      </p>
      <Section title="إيه اللي في اللعبة؟">
        <ul className="list-inside list-disc space-y-1.5">
          <li>دوريات من مصر والعالم العربي وأوروبا وأمريكا وآسيا وأفريقيا، بقوائم لاعبين حقيقية وتقييمات مبنية على قدرات كل لاعب.</li>
          <li>ماتشات بتتلعب دقيقة بدقيقة على ملعب حي: الكورة بتتحرك، والأهداف والإنذارات والتبديلات بتحصل قدامك وانت بتغير التكتيك أثناء اللعب.</li>
          <li>مسيرة مدرب كاملة: عقود وأهداف إدارة ورخص تدريب وشعبية وعروض من أندية أكبر لما تنجح.</li>
          <li>سوق انتقالات وتفاوض وعقود لاعبين وأكاديمية ناشئين وتطوير ملعب وتدريب ومستشفى.</li>
          <li>بطولات قارية وكأس عالم للأندية وجوائز آخر الموسم، منها البالون دور وأفضل مدرب في العالم.</li>
          <li>مهام يومية وصحافة وإشعارات بتتابع مسيرتك أول بأول.</li>
        </ul>
      </Section>
      <Section title="إزاي تبدأ؟">
        <p>
          سجل دخولك بجوجل، اختر يوزرنيم فريد، ووقع عقدك مع أول نادٍ.
          تقدمك بيتحفظ على حسابك وتكمل من أي جهاز بنفس الجيميل. وتقدر
          كمان تجرب كضيف من غير تسجيل، بس تقدم الضيف مش بيتحفظ.
        </p>
      </Section>
      <p>
        <a
          href="/"
          className="inline-block rounded-2xl bg-[var(--accent)] px-6 py-3 font-extrabold text-[var(--on-accent)]"
        >
          العب دلوقتي ⚽
        </a>
      </p>
    </PageShell>
  );
}
