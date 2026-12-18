# دیپلوی GAMRIX: بک‌اند (Render) + فرانت‌اند (GitHub Pages)

دو بخش جدا:
- **بک‌اند** (`backend/`): سرور WebSocket روی یک سرویس Docker. GitHub Pages سرور اجرا نمی‌کند.
- **فرانت‌اند** (`frontend/`): فایل‌های استاتیک روی GitHub Pages، که با workflow در `.github/workflows/pages.yml` منتشر می‌شوند.

> **وضعیت این بسته:** workflow و blueprint از نظر ساختار (YAML، مراحل، منطق `config.js`) بررسی شده‌اند، و TLS/WSS و origin روی یک گواهی آزمایشی و مرورگر واقعی تست شده‌اند. **دیپلوی واقعی روی Render و GitHub و تست دو دستگاه روی دو اینترنت جدا هنوز انجام نشده است.** مراحل زیر را خودتان اجرا کنید؛ هر مرحله یک معیار تأیید دارد.

## ۱. بک‌اند روی Render
1. در Render: **New → Blueprint** و این مخزن را انتخاب کنید. فایل `render.yaml` سرویس `gamrix-server` را با Dockerfile از `backend/` می‌سازد.
2. متغیر **`ALLOWED_ORIGINS`** را در داشبورد تنظیم کنید:
   ```
   https://<your-user>.github.io
   ```
   فقط origin (طرح + دامنه، بدون مسیر و بدون `/` انتهایی). این مقدار را با نام کاربری GitHub خودتان بنویسید.
3. دیپلوی را تمام کنید. Render به‌طور خودکار TLS می‌دهد و آدرس `https://gamrix-server.onrender.com` را می‌سازد.

**معیار تأیید بک‌اند:**
```
curl https://gamrix-server.onrender.com/health      → {"ok":true,...}
```
آدرس WebSocket برای بازی: **`wss://gamrix-server.onrender.com/ws`** (با `wss`، نه `ws`).

## ۲. فرانت‌اند روی GitHub Pages
1. در GitHub: **Settings → Pages → Build and deployment → Source = GitHub Actions**.
2. **Settings → Secrets and variables → Actions → Variables → New repository variable**:
   - نام: `GAMRIX_SERVER_URL`
   - مقدار: `wss://gamrix-server.onrender.com/ws`
   
   این یک **متغیر** است، نه secret؛ آدرس عمومی است. اگر `ws://` بنویسید، workflow شکست می‌خورد (عمداً).
3. تغییری در `main` بدهید (یا **Actions → Deploy game to GitHub Pages → Run workflow**).
   workflow فایل `config.js` را از همین متغیر می‌سازد و `frontend/` را منتشر می‌کند.

**معیار تأیید فرانت‌اند:** لاگ مرحله‌ی *Prepare site* باید خط `window.GAMRIX_SERVER_URL = "wss://…/ws";` را نشان دهد، و `https://<your-user>.github.io/<repo>/` باز شود.

## ۳. تأیید آنلاین با دو دستگاه روی دو اینترنت
1. دستگاه A (مثلاً موبایل با داده‌ی همراه) و دستگاه B (لپ‌تاپ با Wi-Fi دیگر).
2. هر دو صفحه‌ی Pages را باز کنید. در DevTools → Network: اتصال `wss://…/ws` با وضعیت `101` باشد.
3. A: **آنلاین → ساخت اتاق خصوصی** و کد را بخوانید. B: **آنلاین → کد → ورود**.
4. هر دو **آماده‌ام**؛ A نقشه‌ی **پارک** را انتخاب و **شروع مسابقه**.
5. بررسی کنید: هر دو هواپیما را می‌بینند؛ بازیکن دیگر تا پریدن پنهان است؛ سقوط، چتر و فرود او دیده می‌شود.
6. یک تیر و یک گرنات بزنید؛ دیدن ردیاب و گرنات در طرف مقابل و کاهش HP هدف.
7. یک دستگاه را در وسط فاز هواپیما رفرش کنید؛ با همان هویت وصل شود و مسابقه ادامه یابد.
8. نتیجه را (هر مرحله: موفق/ناموفق + توضیح) در `tests/results/manual_two_devices.md` بنویسید.

## عیب‌یابی
- **پیام «آدرس سرور تنظیم نشده»:** متغیر `GAMRIX_SERVER_URL` را تنظیم نکرده‌اید یا workflow را دوباره اجرا نکرده‌اید.
- **پیام «آدرس سرور باید wss:// باشد»:** آدرس `ws://` است؛ آن را به `wss://` تغییر دهید.
- **اتصال رد می‌شود (403 یا خطای origin):** `ALLOWED_ORIGINS` با origin صفحه یکی نیست (`https://<user>.github.io`، بدون مسیر repo).
- **اولین اتصال کند است:** سرویس رایگان Render بعد از بی‌کاری می‌خوابد؛ یک بار صبر کنید.
- **Docker در Render شکست می‌خورد:** لاگ build را ببینید؛ `package-lock.json` باید در `backend/` باشد.
