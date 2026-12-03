# Schemat bazy danych (Cloudflare D1)

Źródło prawdy: `apps/worker/migrations/*.sql`. Migracje stosuje się poleceniem `wrangler d1 migrations apply`; testy uruchamiają je na SQLite.

## Konwencje

- `NULL` = niedostępne. Żadna kolumna finansowa nie ma domyślnej wartości liczbowej.
- Kwoty są zapisywane w walucie sprawozdań danego wiersza (`currency`, wartość oryginalna). Wartości znormalizowane między walutami liczymy dopiero przy odczycie, gdy istnieje źródło kursów (na razie nie ma → przy różnych walutach mnożniki nie są pokazywane).
- Pochodzenie każdej danej: `provider_id`, odwołanie do źródła (`accession`), `filed_at`, `retrieved_at`, a także `field_sources`, czyli z jakiego pojęcia XBRL pochodzi każde znormalizowane pole.
- Surowe dane dostawców: R2 (`companies.fundamentals_raw_r2_key`).
- Idempotentność: naturalne klucze unikalne + `INSERT … ON CONFLICT DO UPDATE` wszędzie.

## Encje

| Grupa | Tabela | Klucz / unikalność | Przeznaczenie |
|---|---|---|---|
| Operacje | `data_providers` | `id` | Rejestr dostawców, limity planów, możliwości (JSON), uwagi licencyjne, ostatni sukces/błąd |
| | `provider_usage` | (`provider_id`, `day`) | Zapytania / błędy / odpowiedzi 429 dziennie — pilnowanie limitów i widok administracyjny |
| | `data_import_jobs` | `id` | Stan zadania, liczba wszystkich/przetworzonych/błędnych, kursor do wznowienia |
| | `job_errors` | `id` | Błędy dla konkretnych spółek, flaga porzucenia (dead letter) |
| | `settings` | `key` | Budżet AI, model, język raportów, wolumeny synchronizacji |
| Dane referencyjne | `exchanges` | `code` | Dane giełd (MIC, kraj, waluta, strefa czasowa) |
| | `companies` | `id`, unikalny `cik` | Emitent: klasyfikacja, koniec roku obrotowego, waluta sprawozdań, liczba akcji z okładki, priorytet odświeżania |
| | `securities` | `id`, unikalne (`symbol`, `exchange_code`) | Notowane instrumenty / serie akcji; `is_primary` |
| Fundamenty | `financial_periods` | unikalne (`company_id`, `provider_id`, `period_type`, `period_end`) | Wiersz na spółkę × dostawcę × okres obrotowy; oznaczenia okresu, formularz, numer raportu, flaga korekty, pola wyliczone |
| | `income_statements`, `balance_sheets`, `cash_flow_statements` | `period_id` | Szerokie wiersze sprawozdań |
| | `field_sources` | (`company_id`, `provider_id`, `field`) | Z jakiego pojęcia pochodzi każde pole |
| Rynek | `quotes` | `security_id` | Ostatnia cena z dostawcą i czasem |
| | `historical_prices` | (`security_id`, `date`) `WITHOUT ROWID` | Notowania dzienne |
| | `price_stats` | `security_id` | Zmiany kursu w oknach czasowych, maksimum 52-tygodniowe, zmienność (puste przy zbyt krótkiej historii) |
| Dane wyliczone | `financial_metrics` | (`company_id`, `metric_key`) | Najnowszy wskaźnik: wartość, pochodzenie, podstawa (TTM/FY/Q/MRQ/MARKET), okres, wzór, powód braku |
| | `screener_rows` | `company_id` | Zdenormalizowana tabela skanera z indeksami |
| | `growth_signals` | unikalne (`company_id`, `signal_type`, `period_end`) | Sygnał z poprzednią i obecną wartością, wyjaśnieniem, pewnością, źródłem |
| | `scoring_models` | (`id`, `version`) | Zapisane konfiguracje modeli (dla modeli własnych) |
| | `company_scores` | (`company_id`, `score_type`) | Najnowsza ocena + pełne rozbicie (JSON) |
| | `score_history` | (`company_id`, `score_type`, `day`) | Dzienne migawki ocen |
| | `data_quality_checks` | unikalne (`company_id`, `period_id`, `check_type`, `field`) | Braki / wartości nieprawdopodobne / korekty / skoki liczby akcji / rozbieżności dostawców (obie wartości w `details_json`) |
| Dokumenty | `company_filings` | unikalne (`provider_id`, `accession`) | Spis raportów z adresami |
| | `news_articles` | unikalne (`provider_id`, `external_id`) | Nagłówki |
| | `insider_transactions` | unikalne (`provider_id`, `external_id`) | Wiersze Form 4 ze znormalizowaną kategorią i flagą transakcji rynkowej |
| AI | `ai_research_reports` | `id`; indeks (`company_id`, `input_hash`) | Status, model, język, hash danych wejściowych (klucz cache), klucze R2, tokeny, koszt |
| | `research_sources` | `id` | Lista źródeł raportu (S1…Sn) |
| | `ai_usage` | `day` | Dzienne tokeny i koszt — pilnowanie budżetu |
| Tematy | `thematic_categories` | unikalny `slug` | Temat, teza, ogniwa łańcucha wartości, ryzyka (20 na start) |
| | `company_theme_exposures` | (`company_id`, `theme_id`) | Powiązanie **wymaga** `evidence` + `evidence_source`; status kandydat/zweryfikowany/odrzucony |
| Dane użytkownika | `watchlists`, `watchlist_items` | unikalne (`owner`, `name`) / (`watchlist_id`, `company_id`) | Notatki, cena w chwili dodania |
| | `saved_screens` | unikalne (`owner`, `name`) | Zweryfikowane zapytanie (JSON) |
| | `alerts`, `alert_events` | `id` / unikalne (`alert_id`, `company_id`, `dedupe_key`) | Reguły i zdarzenia bez duplikatów |
| | `portfolio_positions` | `id` | Pozycje wprowadzane ręcznie |

## Migracje

| Plik | Zawartość |
|---|---|
| `0001_init.sql` | Cały schemat + dostawcy + ustawienia początkowe |
| `0002_themes.sql` | 20 tematów inwestycyjnych na start |
| `0003_polish.sql` | Język raportów AI (`ai_research_reports.language`, ustawienie `ai.report_language = pl`) |

## Szacunek rozmiaru (na spółkę, 10 lat)

ok. 50 okresów × 4 tabele ≈ 200 wierszy + ok. 45 wskaźników + 1 wiersz skanera + ok. 10 ocen dziennie w historii. ≈ 25–40 KB z indeksami → 6000 spółek ≈ 150–250 MB.
