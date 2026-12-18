# GAMRIX — سرور آنلاین (backend)

سرور WebSocket با قابلیت‌های: اتاق با کد، لابی و آمادگی، شروع توسط میزبان، فاز هواپیما روی پارک، همگام‌سازی حالت بازیکنان، اعتبارسنجی شلیک و لوت، قطع/وصل مجدد با همان هویت، و انتقال میزبانی.

## نصب و اجرا
```bash
cd backend
npm ci          # نصب دقیق از package-lock.json
npm start       # ws://localhost:8080/ws
```

## تست‌ها
| دستور | چه چیزی را اجرا می‌کند |
|---|---|
| `npm test` | `test/protocol.test.js` (۱۲ تست: اتاق، لابی، همگام‌سازی، لوت، شلیک، قطع/وصل، میزبان، صف عمومی، پایان، origin) و `test/drop.test.js` (۷ تست: فاز هواپیما، پرش، فرود، سرعت عمودی، زمان‌سنج، reconnect در فاز هواپیما) |
| `npm run test:browser` | `../tests/test_drop_browser.py`: دو مرورگر واقعی، هواپیما و چتر روی پارک، دیدن سقوط/چتر/فرود طرفین |
| `npm run test:reconnect` | `../tests/test_two_players.py`: دو مرورگر، لوت، شلیک، قطع اتصال و اتصال مجدد روی زمین |
| `npm run test:online-visual` | `../tests/test_online_roof_visual.py`: دو مرورگر، دیده‌شدن بازیکن در هواپیما و پرش واقعی |

تست‌های مرورگر به Python 3، `playwright` و Chromium نیاز دارند:
```bash
pip install playwright && python -m playwright install chromium
```

## متغیرهای محیطی
در `.env.example` توضیح داده شده‌اند. مهم‌ترین: `ALLOWED_ORIGINS` (origin صفحه‌ی GitHub Pages) و `DROP` (۱ یا ۰).

## رویدادها و پیام‌ها (خلاصه)
- کلاینت → سرور: `hello`، `create`، `join`، `queue`، `ready`، `start`، `map`، `state`، `hit`، `loot`، `jump`، `land`، `leave`، `ping`.
- سرور → کلاینت: `welcome`، `room`، `phase` (`lobby`/`countdown`/`drop`/`live`/`ended`)، `snap`، `hp`، `elim`، `loot`، `event` (`jump`، `landed`، `forced-land`، `disconnected`، `reconnected`، `left`، `loot-taken`)، `end`، `correct`، `err`.
- `phase: drop` با `resumed: true` به کلاینتی ارسال می‌شود که در همان فاز دوباره وصل شده است.

## نکات امنیتی
- هیچ رازی در کد یا فرانت‌اند نیست. آدرس عمومی سرور در `frontend/config.js` است.
- اعتبارسنجی سمت سرور: سرعت و پرش/شلیک و لوت و ارتفاع، و محدودیت origin.
