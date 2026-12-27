# تكتيك ⚽ — نسخة النشر على Vercel (v2 مسطّحة)

لعبة مدرب كرة قدم عربية في المتصفح. النسخة دي جاهزة للرفع على Vercel
(خطة مجانية، من غير دومين مدفوع) مع:

- تسجيل دخول بجوجل (Gmail) عبر Supabase Auth
- يوزرنيم فريد لكل مدرب (قيد UNIQUE في قاعدة البيانات)
- حفظ تقدم كل لاعب على حسابه بس (Row Level Security)
- صفحات `/privacy` و`/contact` و`/about`

> **v2 مسطّحة عمداً:** كل الملفات (25 ملف) في الجذر من غير أي مجلدات
> (مفيش `src` ولا `public` ولا `supabase`)، عشان الرفع من الآيفون على
> GitHub — اللي بيحط الملفات كلها في الجذر — يشتغل زي ما هو من غير ما
> حاجة تتكسر. ما تعملش مجلدات وما تنقلش ملفات من مكانها.

**ابدأ من ملف [`تعليمات-النشر.md`](./تعليمات-النشر.md)** — شرح عربي
خطوة خطوة: استبدال الملفات على GitHub من الآيفون، ثم Vercel، ثم
Supabase، ثم ربط جوجل، ثم التجربة.

## تشغيل محلي (اختياري)

```bash
bun install   # أو npm install
bun run dev
```

للتجربة المحلية مع Supabase اعمل ملف `.env.local` وحط فيه:

```
VITE_SUPABASE_URL=https://YOUR-PROJECT-REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
VITE_CONTACT_EMAIL=you@example.com
```

من غير متغيرات Supabase اللعبة بتشتغل كضيف للتجربة من غير حفظ.

## البنية (كلها في الجذر)

- `App.tsx` اللعبة كاملة، و`main.tsx` نقطة البداية
- `api.ts` طبقة البيانات على Supabase (نفس واجهة نسخة Muse)
- `pages.tsx` صفحات الخصوصية والتواصل وعن اللعبة
- `data.ts` و`engine.ts` و`career.ts` و`season.ts` و`continental.ts`
  و`awards.ts` و`sound.ts` و`LivePitch.tsx` منطق اللعبة والمحاكاة
- `leagues.json` بيانات الدوريات والأندية والتشكيلات
- `logo.webp` اللوجو، و`theme.css` الشكل والألوان
- `schema.sql` جداول وقواعد أمان قاعدة البيانات (بيتنفذ في Supabase)
- `index.html` و`vite.config.ts` و`tsconfig.json` و`package.json`
  و`bun.lock` و`vite-env.d.ts` و`vercel.json` إعدادات البناء والنشر
- `README.md` و`تعليمات-النشر.md` الشرح والخطوات
