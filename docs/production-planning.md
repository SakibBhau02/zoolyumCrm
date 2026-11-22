# প্রোডাকশন প্ল্যানিং: ওয়ার্ক টাইপ, ক্যাম্পেইন, শুট ও রিপোর্ট

এই ডকুমেন্টটা নতুন ডেলিভারেবল মডেলটার ব্যাখ্যা — কোন ফিল্ড কী কাজে লাগে, আর
কোন রিপোর্ট কোথায় বের হয়।

---

## ১. ডেলিভারেবলের তিনটা স্তর

আগে ছিল শুধু `kind` (Graphic / Video / Photo / Copy)। এখন তিনটা স্তর:

| স্তর | ফিল্ড | উদাহরণ |
| --- | --- | --- |
| **Family** | `kind` | GRAPHIC, VIDEO, PHOTO, COPY |
| **Work type** | `workTypeId` → `DeliverableType` টেবিল | Short-form video, Master film, Social post — square, Website hero |
| **Channel** | `channel` | SOCIAL, WEBSITE, PRINT, APP, EMAIL, OOH, INTERNAL |

- **Family** বদলালে work type-ও বদলাতে হবে — ভুল কম্বিনেশন (Video family-তে
  "Social post") API নিজেই আটকে দেয়।
- **Work type** বেছে নিলে family আর channel অটো বসে যায় (type-এর
  `defaultChannel` থেকে)।
- **Channel** আলাদা রাখার কারণ: "Social post" আর "Website hero" দুটোই Graphic,
  কিন্তু রিপোর্টে দুটো আলাদা লাইনে দরকার।

### Work type ক্যাটালগ

৩০টা ডিফল্ট type সিড হয়ে আসে (`prisma/bootstrap.ts` → `DELIVERABLE_TYPES`)।
নিজে যোগ করতে: **Flow → প্রজেক্ট → Deliverables → “Work types”** বাটন।
নতুন type-এ নাম, family, ডিফল্ট channel আর ডিফল্ট shoot days দেওয়া যায়।

একটা type-তে ডেলিভারেবল থাকলে তার **family বদলানো যাবে না** (পুরনো রিপোর্ট
নিঃশব্দে বদলে যেত)। বদলাতে হলে নতুন type বানিয়ে পুরনোটা retire করুন —
retire করা type picker-এ দেখা যায় না, কিন্তু পুরনো ডেলিভারেবলে থেকে যায়।

---

## ২. ডেলিভারেবলের নতুন ফিল্ড

| ফিল্ড | মানে | রিপোর্টে কী করে |
| --- | --- | --- |
| `topic` | কী বানানো হচ্ছে ("Eid post — peacock motif") | সার্চ + তালিকায় দেখায় |
| `publishAt` | ক্লায়েন্ট/প্ল্যাটফর্মে **কবে যাবে** | "কোন ডেটে কী যাবে" শিটের মূল তারিখ |
| `dueDate` | ইন্টারনাল হ্যান্ডঅফ ডেডলাইন | বিলম্ব ধরার জন্য |
| `plannedShootDays` | এই আইটেমে কত দিন শুট লাগবে (প্ল্যান) | Planned vs Actual তুলনা |
| `platforms[]` | কোন প্ল্যাটফর্মে যাবে | প্ল্যাটফর্ম মiks |
| `campaignId` | কোন ক্যাম্পেইনের কাজ | ক্যাম্পেইন রোলআপ |

**Publish ≠ Due.** Due শেষ তারিখ, Publish লাইভ হওয়ার তারিখ। একই তারিখে ধরলে
"শুট শেষ হল, কিন্তু পোস্ট ৩ দিন পরে যাবে" — এই ফাঁকটা রিপোর্টে হারিয়ে যায়।

### ক্যাম্পেইন ইনলাইন

ডেলিভারেবল ফর্মে **“New campaign”** বাটন — নাম, objective, তারিখ, বাজেট দিয়ে
সেভ করলেই ক্যাম্পেইন তৈরি হয়ে সিলেক্ট হয়ে যায়। Calendar-এ যেতে হয় না।

---

## ৩. শুট ↔ ডেলিভারেবল

`ShootDeliverable` join টেবিল:

- এক শুটে **একাধিক** ডেলিভারেবল কভার হতে পারে (এক দিনে ৩ রিল + ছবি)
- এক ডেলিভারেবলে **একাধিক** শুট দিন লাগতে পারে (মাস্টার ফিল্ম ২ দিন)

কোথায় লিংক করবেন:
- **Shoot editor → “Deliverables this shoot covers”** (চেকবক্স লিস্ট), অথবা
- ডেলিভারেবল লিস্টে শুট ব্যাজ দেখায়: `2 planned · 1 date booked`

রিপোর্টে **Planned vs Actual** পাশাপাশি দেখায়। একই শুট একাধিক ডেলিভারেবলে
লিংক থাকলেও শুট-দিন **একবারই** গোনা হয়।

---

## ৪. রিপোর্ট কোথায়

### ক. প্রজেক্ট রিপোর্ট (ক্লায়েন্টকে পাঠানোর জন্য)

**Flow → প্রজেক্ট → Reports → Generate**। Group by:
Campaign · **Work type** · **Channel** · Family · **Goes live** · Owner · Flat।

রিপোর্টে থাকে: delivered/pending তালিকা (group মেনে), work-type ব্রেকডাউন
("Short-form video 2/4"), vote counts, শুট snapshot (crew + gear frozen),
বিলিং। রিপোর্ট তৈরি হলে স্ন্যাপশট **ফ্রিজ** হয়ে যায় — পরে ডেটা বদলালেও পুরনো
রিপোর্ট বদলায় না।

### খ. Production report (নিজের প্ল্যানিংয়ের জন্য)

**Flow → Production report** (`/flow/reports`)

ফিল্টার: তারিখ范围, Client, Project, Campaign, Work type, Channel
গ্রুপ: By date / campaign / work type / channel / project / client / family

যা দেখায়:
1. **Production sheet** — তারিখ ধরে ধরে: কোন দিন শুট, কোন দিন কী লাইভ যাচ্ছে,
   কোন দিন ডেলিভারি দিতে হবে
2. **Breakdown** — গ্রুপ অনুযায়ী আইটেম + delivered কাউন্ট
3. **Work mix** — কোন type-এর কত পিস, কত % শেষ
4. **Campaigns** — কোন ক্যাম্পেইনে কত আইটেম, বাজেট, লাইভ তারিখের রেঞ্জ
5. **CSV export** — এক ক্লিকে

---

## ৫. ম্যানুয়াল অ্যাটেন্ডেন্স

**People → Attendance**

| বাটন | কখন |
| --- | --- |
| **Record** | এক জনের এক দিন (দিন, status, in/out) |
| **Day grid** | পুরো অফিস এক দিনে — সবাইকে tick করে status বসান, "All present" এক ক্লিকে |
| **Import** | ডিভাইসের punch কপি-পেস্ট |
| **Correct** | পুরনো রেকর্ড ঠিক করা (প্রতি ফিল্ডের কারণসহ অডিট লগ) |

Day grid-এ যাদের tick করবেন না তাদের রেকর্ড **অপরিবর্তিত** থাকে। আগে থেকে
রেকর্ড থাকলে সেটা "correct" হিসেবে লগ হয় (কারণ = আপনার লেখা কারণ), আর
`isManuallyCorrected` ফ্ল্যাগ বসে।

> একই দিনে দুবার Day grid চালালে অপরিবর্তিত রো `skipped` হিসেবে ফেরত আসে —
> ডুপ্লিকেট তৈরি হয় না।

---

## ৬. তারিখের হিসাব (গুরুত্বপূর্ণ)

- `attendance.date`, `publishAt`, `dueDate` — সব **শুধু তারিখ** (`@db.Date`)।
- Attendance-এ এক দিনের রেঞ্জ এখন ঠিকমতো কাজ করে (আগে শেষ দিনটা বাদ পড়ত —
  Prisma date কলামে timestamptz পাঠালে UTC তারিখে কেটে ফেলে)।
- Punch-এর সময় (`punchTime`) সত্যিকারের UTC instant; দিনের সীমানা ঢাকা
  (+06:00) হিসেবে ধরা হয়।

---

## ৭. ভবিষ্যতে যোগ করার নিয়ম

- নতুন কাজের ধরন → UI থেকেই Work type যোগ করুন, কোড লাগবে না।
- নতুন চ্যানেল (যেমন "Marketplace") → `DeliverableChannel` enum + UI-তে
  `CHANNELS` অ্যারে, তারপর migration।
- নতুন রিপোর্ট গ্রুপিং → `ReportGrouping` enum + `groupOf()` (web) +
  `productionReport.groupKeyOf()` (api)।
