# GAMRIX — نسخه‌ی فشرده‌ی ریپازیتوری (بدون پوشه)

بازی Battle Royale سه‌بعدی در مرورگر (نقشه‌ی پارک شهید دباغیان با فاز هواپیما و چتر، و بندرعباس مال) به‌همراه سرور آنلاین WebSocket. این بسته‌ی فشرده‌ی `GAMRIX_v73` است و همه‌ی فایل‌ها در یک سطح قرار دارند.

## فایل‌ها

- **index.html**: کل بازی در یک فایل. مدل‌ها، انیمیشن‌ها، بافت‌ها و Three.js داخل همین فایل جاسازی شده‌اند، پس به هیچ فایل دیگری نیاز ندارد. حجمش حدود ۴۶ مگابایت است؛ زیر حد هشدار ۵۰ مگابایتی GitHub و زیر حد ۱۰۰ مگابایتی آن.
- **server.js**، **package.json**، **package-lock.json**، **Dockerfile**، **.env.example**، **.gitignore**: سرور آنلاین (Node.js ≥ 18 و کتابخانه‌ی ws).
- **protocol.test.js**، **drop.test.js**: تست‌های سرور (node:test).
- **_paths.py**، **test_drop_browser.py**، **test_two_players.py**، **test_online_roof_visual.py**، **test_reconnect_drop.py**: تست‌های مرورگر (Python + Playwright).
- **render.yaml**: تعریف دیپلوی سرور روی Render.
- **README.md** (همین فایل)، **DEPLOY.md**، **backend-README.md**، **STATUS.md**، **CHANGES.md**، **CREDITS.md**: مستندات.

## نکته‌ی مربوط به ساختار پوشه‌ها

در مستندات `DEPLOY.md`، `STATUS.md` و `CHANGES.md` هرجا از `backend/`، `frontend/` یا `tests/` نام برده شده، منظور همین پوشه‌ی ریشه است. فایل‌های `frontend/` در index.html ادغام شده‌اند و فایل‌های `backend/` و `tests/` کنار هم قرار گرفته‌اند.

## اجرای بازی (بدون سرور)

فایل index.html را مستقیم در مرورگر باز کنید، یا:

```bash
python3 -m http.server 8000
```

و سپس `http://localhost:8000` را باز کنید.

## اجرای سرور و تست‌ها

```bash
npm ci                 # نصب دقیق از روی package-lock.json
npm test               # تست‌های پروتکل و هواپیما/چتر/فرود
npm start              # ws://localhost:8080/ws
```

تست‌های مرورگر به Python 3 و Playwright نیاز دارند:

```bash
pip install playwright
python -m playwright install chromium
npm run test:browser
npm run test:reconnect
npm run test:online-visual
npm run test:reconnect-drop
```

هر تست‌ مرورگر خودش سرور را بالا می‌آورد و index.html را سرو می‌کند. خروجی‌ها در پوشه‌ی `results/` ساخته می‌شوند.

## انتشار روی GitHub Pages

۱. در ریپازیتوری: Settings → Pages → Source را روی **Deploy from a branch** و شاخه‌ی **main** با پوشه‌ی **/ (root)** بگذارید. چون index.html در ریشه است، سایت همان لحظه باز می‌شود.

۲. برای حالت آنلاین، در index.html این خط را پیدا کنید:

```html
<script>window.GAMRIX_SERVER_URL=window.GAMRIX_SERVER_URL||"";</script>
```

و آن را به آدرس سرور خودتان تغییر دهید (با `wss://` شروع شود):

```html
<script>window.GAMRIX_SERVER_URL="wss://your-server.onrender.com/ws";</script>
```

سرور باید همین `wss://` را داشته باشد؛ اگر خالی بماند، بازی آنلاین به همان هاستی وصل می‌شود که صفحه از آن باز شده، یعنی GitHub Pages، و کار نمی‌کند.

۳. فایل workflow مربوط به Pages (`.github/workflows/pages.yml`) در این بسته نیست، چون باید داخل پوشه‌ی `.github/workflows` باشد و این بسته بدون پوشه است. با تنظیم «Deploy from a branch» به آن نیازی نیست.

## دیپلوی سرور روی Render

فایل render.yaml را در ریشه‌ی ریپازیتوری نگه دارید. Render از Dockerfile همین پوشه استفاده می‌کند. در داشبورد Render، متغیر `ALLOWED_ORIGINS` را برابر با origin صفحه‌ی GitHub Pages قرار دهید، مثلاً `https://<your-user>.github.io`.

## وضعیت

- همه‌ی تست‌های خودکار روی نسخه‌ی اصلی سبز بوده‌اند؛ جزئیات و عددها در STATUS.md است.
- **بازی آنلاین روی دو دستگاه و دو اینترنت جداگانه هنوز تست نشده است.** تا آن زمان Multiplayer عمومی آماده اعلام نمی‌شود.
- ظاهر هواپیما یک مدل رویه‌ای ساده است، نه مدل دقیق.
- در این بسته مجوزهای CC-BY و CC-BY-NC مدل‌ها حفظ شده‌اند؛ فهرست کامل در CREDITS.md است.

## چه چیزهایی حذف شده‌اند

- پوشه‌ی `frontend/` با فایل‌های جدا (index.html، three.min.js، config.js، assets/) چون همه‌ی آن‌ها در index.html جاسازی شده‌اند.
- `.github/workflows/pages.yml` (نیاز به پوشه دارد)
- بیشتر تست‌های Python و پوشه‌ی `tests/results/` (تصویر و JSON خروجی تست)

نسخه‌ی کامل و اصلی همچنان در فایل GAMRIX_v73.zip موجود است.
