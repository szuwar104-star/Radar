# EQUITY RADAR

Platforma do wyszukiwania spółek giełdowych i analiz z pomocą AI: skaner oparty na bazie danych, radar sygnałów wzrostu, analiza fundamentalna i wycena, przejrzyste oceny, monitor rozwodnienia akcji, listy obserwowanych, alerty i raporty analityczne generowane przez Claude — na Cloudflare Workers, D1, R2, Queues i Cron.

> Narzędzie analityczne, a nie doradca inwestycyjny. Oceny opisują dane historyczne; nie są prognozami ani poleceniami kupna lub sprzedaży.

Interfejs, komunikaty i raporty AI są po polsku (język raportów można zmienić w Ustawieniach). Kod i komentarze w kodzie są po angielsku.

## Co działa dziś

| Obszar | Stan |
|---|---|
| Lista spółek z SEC EDGAR + fundamenty XBRL (10-K/10-Q/20-F), raporty | Zbudowane, przetestowane na syntetycznym zestawie testowym; czeka na pierwszy import na żywych danych |
| Integracje FMP / Finnhub (profil, notowania, ceny, wiadomości, konkurencja, insiderzy) | Zbudowane; część endpointów „niezweryfikowana” do czasu testu z Twoimi kluczami |
| Wskaźniki (TTM/rok, wzrost, marże, zwroty, zadłużenie, mnożniki, rozwodnienie) | Zbudowane + testy |
| Oceny: jakość / wzrost / wycena / ryzyko (+ priorytet analizy) | Zbudowane + testy; osobne modele dla sektora finansowego |
| Sygnały wzrostu | Zbudowane + testy |
| Skaner (dowolne filtry, sortowanie, strony, zapisane skany, CSV, porównanie) | Zbudowane + testy |
| Strona spółki (sprawozdania, laboratorium wyceny + DCF, rozwodnienie, insiderzy, raporty, wiadomości, analiza AI, jakość danych) | Zbudowane |
| Listy obserwowanych, alerty (Cron), ręczny portfel | Zbudowane + testy |
| Analizy AI (Claude, ze źródłami, z cache, z budżetem, asynchroniczne) | Zbudowane + testy z atrapą API; wymaga Twojego klucza |
| Tematy inwestycyjne (powiązanie wymaga dowodu) | Zbudowane; automatyczne wyszukiwanie jeszcze nie |
| PWA (instalowalna, strona offline, bez cache'owania API) | Zbudowane |
| Rynki spoza USA | Jeszcze nie — wymagają płatnego dostawcy |

Celowo **niedostępne** (w interfejsie oznaczone jako niedostępne, nigdy nie przybliżane): notowania indeksów, kalendarz wyników, wiadomości rynkowe, prognozowane C/Z, historyczne mnożniki wyceny, dług zamienny, sygnały o portfelu zamówień i prognozach zarządu.

## Wymagania

- Node 20+ i npm
- Konto Cloudflare (zdecydowanie zalecany plan Workers Paid, 5 USD/mies. — zob. ROADMAP.md)
- Opcjonalnie klucze: Anthropic API, FMP, Finnhub

## Uruchomienie lokalne

```bash
npm install
cp .env.example apps/worker/.dev.vars          # ustaw co najmniej APP_PASSWORD i SESSION_SECRET
# w apps/worker/wrangler.toml ustaw SEC_USER_AGENT = "EquityRadar twoj@adres.pl"
npm run db:migrate:local
npm run build                                   # buduje PWA do apps/web/dist
npm run dev:worker                              # http://localhost:8787 (API + zbudowany interfejs)
# opcjonalnie interfejs z hot-reload: npm run dev:web  # http://localhost:5173, przekierowuje /api na :8787
```

Zaloguj się hasłem `APP_PASSWORD`, otwórz **Źródła danych → Importuj listę spółek z SEC**, potem **Importuj fundamenty** dla małej partii (np. 50). Lokalnie kolejka działa wewnątrz `wrangler dev`.

## Testy

```bash
npm test         # silnik (52) + integracja Workera (22) + interfejs (7)
npm run typecheck
```

Testy integracyjne Workera uruchamiają prawdziwe migracje na SQLite i prawdziwe zapytania SQL; komunikacja z dostawcami danych jest symulowana. Dane testowe (`packages/core/test/fixtures`) są syntetyczne i tak oznaczone; nigdy nie trafiają do bazy produkcyjnej.

## Wdrożenie

```bash
cd apps/worker
npx wrangler login
npx wrangler d1 create equity-radar             # wpisz database_id do wrangler.toml
npx wrangler r2 bucket create equity-radar-data
npx wrangler queues create equity-radar-jobs
npx wrangler queues create equity-radar-dlq
npx wrangler secret put APP_PASSWORD
npx wrangler secret put SESSION_SECRET          # np. openssl rand -base64 48
npx wrangler secret put ANTHROPIC_API_KEY       # opcjonalnie
npx wrangler secret put FMP_API_KEY             # opcjonalnie
npx wrangler secret put FINNHUB_API_KEY         # opcjonalnie
npm run db:migrate:remote
cd ../.. && npm run deploy
```

GitHub Actions (`.github/workflows/ci.yml`) przy każdym pushu i PR sprawdza typy, uruchamia testy i build, a gałąź `main` wdraża, jeśli w repozytorium są sekrety `CLOUDFLARE_API_TOKEN` i `CLOUDFLARE_ACCOUNT_ID`.

## Szacunek kosztów

| Pozycja | Przewidywany koszt |
|---|---|
| Cloudflare Workers Paid | 5 USD/mies. (w cenie D1: 25 mld odczytów i 50 mln zapisów wierszy/mies., baza do 10 GB) |
| R2 | W ramach darmowego limitu dla kilku tysięcy spółek, jeśli stare surowe dane usuwa reguła cyklu życia R2 (pliki companyfacts mają zwykle 0,5–5 MB) |
| Queues, Cron | W ramach limitów w cenie |
| SEC EDGAR | Bezpłatnie |
| FMP / Finnhub | Plany darmowe (użytek osobisty) |
| Claude API | Płatność za raport, ograniczona miesięcznym budżetem (domyślnie 10 USD) |

### Kontrola kosztów Claude API

- Raport powstaje **tylko po kliknięciu „Wygeneruj raport”**; nic nie jest wysyłane do Claude automatycznie.
- Kontekst pochodzi wyłącznie z zapisanych danych (5 lat obrotowych, 8 kwartałów, wskaźniki, oceny, sygnały, lista raportów, podsumowanie transakcji insiderów, do 15 nagłówków).
- Kontekst jest haszowany razem z modelem, językiem i promptem; identyczne zapytanie używa zapisanego raportu bez kosztów. „Wygeneruj ponownie” wymusza nowy raport.
- Przed każdym zapytaniem sprawdzany jest miesięczny budżet (Ustawienia): dotychczasowe wydatki + najgorszy możliwy koszt raportu.
- Nieudane generowanie nigdy nie jest ponawiane automatycznie.
- Model jest konfigurowalny (Ustawienia → `ai.model`), domyślnie `claude-sonnet-5-5`; język raportu: `ai.report_language` (`pl` lub `en`).

Orientacyjny koszt raportu (ok. 30–40 tys. tokenów wejściowych, do 8 tys. wyjściowych) wg cennika z grudnia 2026: Sonnet 5.5 ≈ 0,15 USD, Opus 5.5 ≈ 0,30 USD, Haiku 5.5 ≈ 0,01 USD. Batch API (50% taniej) dobrze nada się do przyszłych zaplanowanych analiz list obserwowanych.

## Dokumentacja

- [ARCHITECTURE.md](ARCHITECTURE.md) — komponenty, przepływ danych, bezpieczeństwo, limity Cloudflare
- [DATA_SOURCES.md](DATA_SOURCES.md) — porównanie dostawców, limity darmowych planów, zasady normalizacji, licencje
- [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) — tabele i konwencje
- [ROADMAP.md](ROADMAP.md) — stan etapów i kolejne kroki
