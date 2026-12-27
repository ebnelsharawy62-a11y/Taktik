# تكتيك ⚽ — نسخة النشر على Vercel

لعبة مدرب كرة قدم عربية في المتصفح. النسخة دي جاهزة للرفع على Vercel
(خطة مجانية، من غير دومين مدفوع) مع:

- تسجيل دخول بجوجل (Gmail) عبر Supabase Auth
- يوزرنيم فريد لكل مدرب (قيد UNIQUE في قاعدة البيانات)
- حفظ تقدم كل لاعب على حسابه بس (Row Level Security)
- صفحات `/privacy` و`/contact` و`/about`

**ابدأ من ملف [`تعليمات-النشر.md`](./تعليمات-النشر.md)** — شرح عربي
خطوة خطوة: GitHub ثم Vercel ثم Supabase ثم ربط جوجل ثم التجربة.

## تشغيل محلي (اختياري)

```bash
bun install   # أو npm install
cp .env.example .env.local   # وحط قيم Supabase بتاعتك
bun run dev
```

من غير متغيرات Supabase اللعبة بتشتغل كضيف للتجربة من غير حفظ.

## البنية

- `src/App.tsx` اللعبة كاملة
- `src/api.ts` طبقة البيانات على Supabase (نفس واجهة نسخة Muse)
- `src/pages.tsx` صفحات الخصوصية والتواصل وعن اللعبة
- `supabase/schema.sql` جداول وقواعد أمان قاعدة البيانات
- `vercel.json` إعدادات النشر
