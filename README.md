# Taza Scan

Free Yuka-style food scanner PWA for Kazakhstan. Scan a product barcode, get an
instant health verdict (Nutri-Score, NOVA ultra-processing group, flagged
additives) from Open Food Facts — with an on-device OCR fallback for products
missing from the database. 100% client-side, zero cost, no accounts, no data
collection, and **fully offline after the first visit**.

---

## Part 1 — Setup & Deploy

### 1. Local test

```bash
cd taza-scan
python3 -m http.server 8000
```

Open `http://localhost:8000` on your computer. The camera works on `localhost`
because browsers treat it as a secure origin — but it will **not** work if you
open `index.html` directly via `file://`. To test on your iPhone locally you
would need HTTPS on your LAN; it's easier to just deploy.

### 2. Deploy to GitHub Pages (free)

1. Create a public repo, e.g. `taza-scan`.
2. Push the project:

   ```bash
   git init && git add . && git commit -m "init" && git branch -M main && git remote add origin <repo-url> && git push -u origin main
   ```

3. Repo → **Settings → Pages** → Source: `main` branch, root. Wait ~1 min.
4. The app is live at `https://<username>.github.io/taza-scan/`.

### 3. Install on iPhone

Open the URL in Safari → **Share** → **«На экран "Домой"»** (Add to Home
Screen). It now launches full-screen like a native app.

### 4. Refreshing the offline database

The bundled snapshot of Kazakhstan products goes stale over time. Recommended
monthly:

```bash
./tools/fetch-kz-snapshot.sh     # regenerates data/kz-products.json from Open Food Facts
```

Then commit + push, and **bump `CACHE_VERSION` in `sw.js`** (e.g. `v1` → `v2`)
so installed clients pick up the new snapshot.

### 5. Troubleshooting

- The camera permission prompt only appears on **HTTPS** (or localhost).
- If the camera is black on iPhone: **Settings → Safari → Camera → Allow**.
- If offline mode isn't working: open the app once **with** internet and wait
  for the **«✓ Работает без интернета»** banner before going offline — that's
  the signal that the ~20 MB offline pack (KZ product database + OCR engine +
  language data) is fully cached.
- iOS may evict PWA caches if the app is unused for weeks — reopening the app
  once online restores them.

---

## Part 2 — «Как пользоваться» (руководство пользователя)

> **Как пользоваться Taza Scan**
>
> 1. **Откройте приложение** с главного экрана и нажмите «Сканировать
>    штрих-код». Разрешите доступ к камере (нужно один раз).
> 2. **Наведите камеру на штрих-код** продукта. Держите телефон в 10–15 см,
>    сканирование происходит автоматически.
> 3. **Читайте вердикт.** Цветная плашка сверху — главный ответ: зелёная
>    «Отличный выбор», серая «Нормально», жёлтая «Так себе»,
>    оранжевая/красная — лучше положить обратно. Ниже — детали: Nutri-Score
>    (A — лучший, E — худший), степень переработки NOVA
>    (4 = ультра-переработанный) и список добавок. Красные добавки — избегать,
>    жёлтые — с осторожностью.
> 4. **Продукта нет в базе?** Нажмите «Сфотографировать состав» и снимите
>    список ингредиентов на упаковке — приложение само найдёт Е-добавки в
>    тексте. Это примерный анализ, но опасные добавки он ловит.
> 5. **Помогите другим:** если продукта нет в базе, добавьте его в
>    Open Food Facts по кнопке в приложении — это займёт 2 минуты, и продукт
>    станет доступен всем в Казахстане.
> 6. **Работает без интернета.** При первом открытии приложение один раз
>    скачивает офлайн-пакет (база казахстанских продуктов + модуль
>    распознавания текста, ~20 МБ) — дождитесь надписи «✓ Работает без
>    интернета». После этого сканирование, база продуктов, анализ состава по
>    фото и история работают даже в авиарежиме — например, в магазине без
>    связи. Подключение к интернету нужно только чтобы находить продукты,
>    которых нет в офлайн-базе.
> 7. **История** сохраняется на телефоне: повторное сканирование того же
>    продукта работает мгновенно.
> 8. Приложение бесплатное, без аккаунтов и не отправляет ваши данные никуда,
>    кроме открытой базы Open Food Facts (только штрих-код, и только когда
>    есть интернет).

---

## Part 3 — How it works / limitations

- **Data** comes from [Open Food Facts](https://world.openfoodfacts.org) — a
  community database. Coverage in Kazakhstan is growing; every product you add
  improves it for everyone.
- **Offline snapshot**: `data/kz-products.json` bundles all Kazakhstan-tagged
  OFF products and is served from the service-worker cache, so lookups work in
  airplane mode. It goes stale until refreshed with
  `tools/fetch-kz-snapshot.sh`. Imported products *not* tagged for Kazakhstan
  need one online lookup, after which they are cached and become
  offline-available too.
- **Verdicts are heuristics** based on Nutri-Score, the NOVA processing group,
  and a curated additive risk table (`js/additives.js`). They are not medical
  advice.
- **OCR fallback** (Tesseract.js, Russian + English) depends on photo
  sharpness and lighting. It reliably catches E-numbers in a clear photo but
  cannot compute a Nutri-Score.
- **iOS cache eviction**: Safari can evict PWA caches after long disuse.
  Reopen the app once while online to restore full offline capability.
