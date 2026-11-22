# লোকাল পিসি → VPS: ডেটা নিরাপদে সরানোর রানবুক

এই ডকুমেন্টটা ধরে ধরে করলে আপনার সব ডেটা (লিড, ক্লায়েন্ট, ইনভয়েস, ফাইল, ইউজার)
লোকাল পিসি থেকে VPS-এ অক্ষত অবস্থায় চলে যাবে। ৩–৪ মাস পরে যখন VPS নেবেন, তখন
শুধু এই ধাপগুলো ফলো করবেন।

> **সবচেয়ে জরুরি কথা:** এই তিনটা কমান্ড VPS-এ কখনো চালাবেন না —
> `npm run db:fresh`, `npm run db:reset`, `docker compose down -v`।
> প্রথম দুটো সব টেবিল মুছে ফেলে, তৃতীয়টা ডেটাবেস ভলিউমটাই ডিলিট করে দেয়।
> লোকাল পিসিতে ডেমো পরিষ্কার করার জন্য ওগুলো ঠিক ছিল; আসল ডেটার উপর চললে আর
> ফেরার পথ নেই (ব্যাকআপ ছাড়া)।

---

## ০. যা যা লাগবে

| জিনিস | কেন |
| --- | --- |
| VPS (Ubuntu 22.04/24.04, min 2 vCPU / 4 GB RAM / 60 GB SSD) | API + web + Postgres একসাথে চলবে |
| একটা ডোমেইন (যেমন `crm.yourcompany.com` + `api.yourcompany.com`) | HTTPS ছাড়া লগইন নিরাপদ নয় |
| সর্বশেষ ব্যাকআপ ফোল্ডার | ডেটা বহনের একমাত্র মাধ্যম |
| `apps/api/.env`-এর `JWT_SECRET`, `FILE_URL_SECRET` | পুরনো সেশন ও ফাইল লিংক টিকিয়ে রাখতে |

---

## ১. লোকাল পিসিতে ফাইনাল ব্যাকআপ নিন

প্রথমে লোকাল অ্যাপ বন্ধ করুন (টার্মিনালে `Ctrl+C`), তারপর:

```powershell
cd "E:\open code\zoolyumCrm"
npm run backup
```

ফলাফল আসবে `E:\zoolyum-backups\<তারিখ_সময়>\` ফোল্ডারে:

```
zoolyum-os.dump    ← পুরো ডেটাবেস (pg_dump custom format)
uploads.tgz        ← সব আপলোড করা ফাইল (লোগো, প্রপোজাল PDF, স্ক্রিনশট…)
secrets.env        ← JWT_SECRET + FILE_URL_SECRET  ⚠️ পাসওয়ার্ডের মতো রাখুন
manifest.json      ← ফাইলের সাইজ ও SHA-256 চেকসাম
```

**এই ফোল্ডারটা দুই জায়গায় রাখুন** — যেমন একটা USB/এক্সটার্নাল ড্রাইভে, আর
একটা প্রাইভেট ক্লাউডে (Google Drive/OneDrive)। শুধু পিসিতে রাখলে পিসি নষ্ট হলে
ব্যাকআপও যাবে।

`secrets.env` অবশ্যই ব্যাকআপের সাথে নিন — এটা ছাড়া নতুন সার্ভারে সবাই লগআউট হয়ে
যাবে এবং আগের শেয়ার করা ফাইল লিংক কাজ করবে না।

> যাচাই: `npm run db:restore -- --list` চালালে আপনার ব্যাকআপ ফোল্ডারটা দেখাবে।

---

## ২. VPS প্রস্তুত করুন

VPS-এ SSH দিয়ে ঢুকে (Ubuntu ধরে নিচ্ছি):

```bash
# ১. সিস্টেম আপডেট + Docker
sudo apt update && sudo apt upgrade -y
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER   # এরপর একবার লগআউট/লগইন করুন

# ২. ফায়ারওয়াল: শুধু SSH, HTTP, HTTPS খোলা থাকবে
sudo ufw allow OpenSSH
sudo ufw allow 80
sudo ufw allow 443
sudo ufw enable

# ৩. কোড নামান
sudo mkdir -p /srv && sudo chown $USER:$USER /srv
cd /srv
git clone <your-repo-url> zoolyumCrm
cd zoolyumCrm
```

**গুরুত্বপূর্ণ:** `5544` (Postgres) আর `6380` (Redis) পোর্ট ইন্টারনেটে খুলবেন না।
`docker-compose.yml`-এ ওগুলো `127.0.0.1`-এ বাঁধা না থাকলে বাঁধে ফেলুন:

```yaml
    ports:
      - "127.0.0.1:5544:5432"   # postgres
      - "127.0.0.1:6380:6379"   # redis
```

---

## ৩. `.env` ফাইল বানান

```bash
cp apps/api/.env.example apps/api/.env
cp .env.example .env 2>/dev/null || true
nano apps/api/.env
```

যা যা বসাতে হবে:

| কী | মান |
| --- | --- |
| `DATABASE_URL` | `postgresql://zoolyum:<শক্তিশালী_পাসওয়ার্ড>@localhost:5544/zoolyum_os?schema=public` |
| `REDIS_URL` | `redis://localhost:6380` |
| `JWT_SECRET` | ব্যাকআপের `secrets.env` থেকে হুবহু কপি করুন |
| `FILE_URL_SECRET` | ব্যাকআপের `secrets.env` থেকে হুবহু কপি করুন |
| `ICLOCK_DEVICE_KEY` | নতুন র‍্যান্ডম কী (হেক্স) |
| `ICLOCK_ALLOW_ANONYMOUS` | `0` |
| `CORS_ORIGINS` | `https://crm.yourcompany.com` (কমা দিয়ে একাধিক) |
| `TRUST_PROXY` | `1` (nginx-এর পেছনে থাকলে) |
| `PORT` | `4000` |

র‍্যান্ডম কী বানাতে: `openssl rand -hex 32`

রুট `.env`-এ `docker compose` যে ভেরিয়েবলগুলো পড়ে সেগুলো দিন
(`POSTGRES_PASSWORD`, `JWT_SECRET`, `FILE_URL_SECRET`, `ICLOCK_DEVICE_KEY`,
`CORS_ORIGINS`, `NEXT_PUBLIC_API_URL`)। `POSTGRES_PASSWORD` অবশ্যই
`DATABASE_URL`-এর পাসওয়ার্ডের সাথে মিলতে হবে।

> `.env` ফাইল কখনো git-এ কমিট করবেন না, কাউকে মেইলও করবেন না।

---

## ৪. ডেটাবেস চালু করে ব্যাকআপ রিস্টোর করুন

```bash
cd /srv/zoolyumCrm
docker compose up -d postgres redis
docker compose ps            # দুটোই "healthy" হতে হবে

# ব্যাকআপ ফোল্ডারটা VPS-এ কপি করুন (লোকাল পিসি থেকে):
#   scp -r "E:\zoolyum-backups\2026-11-22_21-00-03" user@<vps-ip>:/srv/backup

npm run db:restore -- --from /srv/backup/2026-11-22_21-00-03
```

`db:restore` নিজেই চেকসাম যাচাই করবে, ডেটাবেস রিক্রিয়েট করবে, `pg_restore`
চালাবে, আপলোড ফাইল ফিরিয়ে আনবে এবং নতুন মাইগ্রেশন অ্যাপ্লাই করবে।

> লিনাক্সে ব্যাকআপ ফোল্ডারটা `E:\`-এ নয়, `/srv/backup`-এর মতো পাথে রাখুন।

তারপর যাচাই করুন:

```bash
docker exec zoolyum-postgres psql -U zoolyum -d zoolyum_os -c 'select count(*) from "User";'
docker exec zoolyum-postgres psql -U zoolyum -d zoolyum_os -c 'select count(*) from "Lead";'
```

সংখ্যাগুলো লোকাল পিসির সাথে মিললেই ডেটা ঠিকঠাক এসেছে।

---

## ৫. API + Web চালু করুন

`NEXT_PUBLIC_API_URL` বিল্ডের সময় ব্রাউজার বান্ডলে ঢুকে যায় — পরে বদলালে কাজ
করবে না, আবার বিল্ড করতে হবে।

```bash
# রুট .env-এ NEXT_PUBLIC_API_URL=https://api.yourcompany.com/api
docker compose --profile app up -d --build

docker compose ps
curl -s http://localhost:4000/api/health
```

---

## ৬. nginx + HTTPS

```bash
sudo apt install -y nginx certbot python3-certbot-nginx
```

`/etc/nginx/sites-available/zoolyum`:

```nginx
server {
    listen 80;
    server_name crm.yourcompany.com;

    client_max_body_size 25m;          # ফাইল আপলোডের জন্য

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}

server {
    listen 80;
    server_name api.yourcompany.com;

    client_max_body_size 25m;

    location / {
        proxy_pass http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/zoolyum /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d crm.yourcompany.com -d api.yourcompany.com
```

`TRUST_PROXY=1` আছে কিনা মিলিয়ে নিন — নইলে লগে আসল ক্লায়েন্ট IP আসবে না।

---

## ৭. VPS-এ অটো ব্যাকআপ

লোকাল Windows টাস্ক VPS-এ কাজ করবে না, তাই cron ব্যবহার করুন:

```bash
crontab -e
```

যোগ করুন (প্রতিদিন রাত ২টায়):

```cron
0 2 * * * cd /srv/zoolyumCrm && /usr/bin/node scripts/backup.mjs >> /var/log/zoolyum-backup.log 2>&1
```

লিনাক্সে ডিফল্ট ব্যাকআপ পাথ `~/zoolyum-backups`; বদলাতে চাইলে
`BACKUP_DIR=/srv/backups` দিন। সপ্তাহে অন্তত একবার সেই ফোল্ডারটা VPS-এর বাইরে
কপি করুন (rclone/rsync/ক্লাউড) — VPS নিজেই নষ্ট হলে অন-সার্ভার ব্যাকআপ কাজে
আসবে না।

> লোকাল পিসিতে ইতিমধ্যে "Zoolyum OS Daily Backup" নামে Windows Task Scheduler
> এন্ট্রি আছে (প্রতিদিন 21:00)। VPS-এ যাওয়ার পর সেটা ডিজেবল করে দিলেই হবে।

---

## ৮. যাচাই চেকলিস্ট

- [ ] `https://crm.yourcompany.com` খুলছে, লগইন হচ্ছে
- [ ] ড্যাশবোর্ডে আসল সংখ্যা দেখাচ্ছে (ডেমো নয়)
- [ ] লিড/ক্লায়েন্ট/ইনভয়েস লিস্টে পুরনো ডেটা আছে
- [ ] একটা ফাইল (লোগো/প্রপোজাল) ডাউনলোড হচ্ছে — `FILE_URL_SECRET` ঠিক আছে
- [ ] `curl https://api.yourcompany.com/api/health/ready` → `ok`
- [ ] নতুন একটা লিড তৈরি করে রিফ্রেশ করলে থেকেই যাচ্ছে
- [ ] `~/zoolyum-backups`-এ আজকের ব্যাকআপ পড়েছে
- [ ] VPS-এর ব্যাকআপ ফোল্ডারটা বাইরে কপি হয়েছে
- [ ] লোকাল Windows টাস্ক "Zoolyum OS Daily Backup" ডিজেবল করা হয়েছে

---

## ৯. পরে আপডেট দিতে হলে

```bash
cd /srv/zoolyumCrm
npm run backup                    # আগে ব্যাকআপ
git pull
docker compose --profile app up -d --build
```

শুধু ডেটাবেস স্কিমা বদলালে: `npm run db:deploy` (এটা নতুন মাইগ্রেশন অ্যাপ্লাই
করে, কোনো ডেটা মোছে না)।

---

## সমস্যা হলে

| লক্ষণ | কারণ / সমাধান |
| --- | --- |
| `Can't reach database server` | `docker compose up -d postgres redis`, তারপর `docker compose ps` |
| API চালু হচ্ছে না | `.env`-এ `JWT_SECRET` / `FILE_URL_SECRET` / `CORS_ORIGINS` নেই বা দুর্বল |
| লগইন করার পরেই লগআউট | `JWT_SECRET` বদলে গেছে — ব্যাকআপের `secrets.env` থেকে ফেরান |
| ফাইল ডাউনলোডে 403 | `FILE_URL_SECRET` বদলে গেছে — একইভাবে ফেরান |
| ব্রাউজারে API কল `localhost:4000`-এ যাচ্ছে | `NEXT_PUBLIC_API_URL` বিল্ডে দেওয়া হয়নি — আবার `--build` |
| সবাই একসাথে লগআউট | প্রত্যাশিত, যদি `JWT_SECRET` নতুন করে বানানো হয় |
