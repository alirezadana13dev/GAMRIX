# GAMRIX — نسخه‌ی QA (بازی + سرور آنلاین)

بازی‌ی Battle Royale سه‌بعدی در مرورگر با دو نقشه: **پارک شهید دباغیان** (با فاز هواپیما و چتر) و **بندرعباس مال** (بدون هواپیما)، حالت بات، و حالت آنلاین با سرور WebSocket.

## ساختار پوشه
```
GAMRIX/
├─ frontend/                  فایل‌های بازی برای میزبانی استاتیک (GitHub Pages)
│  ├─ index.html              بازی کامل
│  ├─ three.min.js            کتابخانه‌ی Three.js (نسخه‌ی ۱۲۸)
│  └─ config.js               آدرس عمومی سرور آنلاین (wss://…/ws)
├─ backend/                   سرور آنلاین (Node.js ≥ 18 + ws)
│  ├─ server.js
│  ├─ package.json            اسکریپت‌ها: start / test / test:browser / test:reconnect / test:online-visual
│  ├─ package-lock.json       نصب دقیق وابستگی‌ها (ws)
│  ├─ Dockerfile              npm ci از روی lockfile
│  ├─ .env.example            متغیرهای محیطی (بدون رازها)
│  ├─ README.md               اجرا، تست‌ها، پیام‌ها
│  ├─ DEPLOY.md               دیپلوی بک‌اند و GitHub Pages و تست دو دستگاه
│  └─ test/                   protocol.test.js و drop.test.js (node:test)
├─ tests/                     تست‌های مرورگر و محلی (Python + Playwright)
│  ├─ _paths.py               مسیرهای مشترک (backend/server.js و frontend/)
│  ├─ test_drop_browser.py    دو مرورگر: هواپیما، پرش، چتر، فرود طرفین
│  ├─ test_reconnect_drop.py  قطع/وصل در فاز هواپیما (بدون آبجکت تکراری)
│  ├─ test_two_players.py     قطع/وصل و لوت و شلیک روی زمین
│  ├─ test_online_roof_visual.py  دیده‌شدن بازیکن در هواپیما و پرش واقعی
│  ├─ test_reload.py          رفرش صفحه‌ی وسط مسابقه
│  ├─ test_v9.py / test_v10.py / test_v16.py / test_pad.py  بخش‌های محلی
│  ├─ landing_stress.py       شبیه‌سازی فرود بات‌ها
│  └─ results/                خروجی واقعی آخرین اجرای هر تست
├─ README.md                  همین فایل
├─ STATUS.md                  وضعیت و نتیجه‌ی واقعی تست‌ها
└─ CHANGES.md                 فهرست تغییرات نسبت به V16
```

## اجرای بازی (بدون آنلاین)
```bash
cd frontend
python3 -m http.server 8000      # یا هر سرور استاتیک دیگر
# سپس http://localhost:8000 را باز کنید
```

## اجرای سرور آنلاین و تست‌های سرور
```bash
cd backend
npm ci                 # از روی package-lock.json نصب می‌کند
npm test               # ۱۹ تست: پروتکل (۱۲) + هواپیما/چتر/فرود/reconnect (۷)
npm start              # ws://localhost:8080/ws
```

## تست‌های مرورگر
نیاز به Python 3، `playwright` و Chromium دارند:
```bash
pip install playwright
python -m playwright install chromium
cd backend
npm run test:browser          # tests/test_drop_browser.py
npm run test:reconnect        # tests/test_two_players.py
npm run test:online-visual    # tests/test_online_roof_visual.py
```
هر تست یک سرور محلی را از `backend/server.js` بالا می‌آورد و فایل‌های `frontend/` را سرو می‌کند؛ نیازی به اجرای دستی سرور نیست.

## آنلاین واقعی (دو دستگاه، دو اینترنت)
راهنمای کامل دیپلوی در `backend/DEPLOY.md` است: سرور روی یک سرویس میزبان، `ALLOWED_ORIGINS` روی origin صفحه‌ی GitHub Pages، و `frontend/config.js` با `wss://…/ws`.

## وضعیت (خلاصه)
- همه‌ی تست‌های خودکار اجراشده روی بسته‌ی نهایی سبز هستند (جزئیات و عددها در `STATUS.md`).
- **آنلاین روی دو دستگاه و دو اینترنت جداگانه هنوز انجام نشده است.** تا آن زمان Multiplayer عمومی آماده اعلام نمی‌شود.
- ظاهر هواپیما یک مدل رویه‌ای ساده است، نه مدل دقیق.
