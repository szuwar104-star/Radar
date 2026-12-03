# Plan prac

Stan na 3 grudnia 2026. ✅ zbudowane i przetestowane · 🟡 zbudowane, wymaga sprawdzenia na żywych danych · ⬜ nierozpoczęte.

## Decyzja do podjęcia: Workers Paid (5 USD/mies.)

Plan Workers Free pozwala na 10 ms czasu procesora i 50 zapytań do D1 na wywołanie. Odczyt jednego pliku companyfacts z SEC i zapis ok. 150 instrukcji się w tym nie mieszczą. **Rekomendacja: Workers Paid (5 USD/mies.)**, który dodatkowo zwiększa bazę D1 do 10 GB i obejmuje 50 mln zapisanych wierszy miesięcznie. Wszystko inne (R2, kolejki, Cron) zmieści się w limitach w cenie przy planowanych wolumenach. Bez tego aplikacja działa, ale import fundamentów nie powiedzie się dla większości spółek.

## Etap 0 — Rozpoznanie i architektura ✅
README, ARCHITECTURE, DATA_SOURCES, DATABASE_SCHEMA, ROADMAP, `.env.example`.

## Etap 1 — Fundamenty aplikacji ✅ (wdrożenie 🟡)
PWA w React/Vite/Tailwind (manifest, service worker, ikony, strona offline, wskaźnik online/offline), system wyglądu (tryb ciemny i jasny, gęste tabele), nawigacja do wszystkich sekcji, Worker na Hono, migracje D1, R2, kolejki z kolejką błędów, Cron, logowanie, limit zapytań, CI. Polski interfejs, komunikaty, formatowanie liczb i raporty AI. Sprawdzone lokalnie przez `wrangler dev` (prawdziwy workerd + lokalna baza D1). Jeszcze niewdrożone — potrzebne Twoje konto Cloudflare.

## Etap 2 — Integracja danych rynkowych ✅ / 🟡
- ✅ Wspólna warstwa dostawców z wykrywaniem możliwości; pilnowanie limitów; ponawianie z rosnącym odstępem; dławienie tempa.
- 🟡 SEC EDGAR (lista spółek, submissions, companyfacts) — normalizacja przetestowana na syntetycznych danych; **trzeba ją uruchomić na prawdziwych raportach** i uzupełnić listę pojęć tam, gdzie wyjdą luki.
- 🟡 FMP (profil, notowanie, ceny EOD, roczne sprawozdania, konkurencja, wiadomości) i Finnhub (notowanie, profil, wiadomości, konkurencja, insiderzy).
- ✅ Pochodzenie danych (`field_sources`, numery raportów, pola wyliczone, flagi korekt), kontrole jakości, zasada przy rozbieżności dostawców.
- ⬜ Zadanie uzupełniające profil (sektor i opis z FMP dla spółek ze skanera) — integracja jest, nie jest jeszcze zaplanowana w harmonogramie.

## Etap 3 — Skaner akcji ✅
Filtrowanie w bazie (dowolna liczba warunków łączonych przez „i”, wszystkie pola konfigurowalne), sortowanie, stronicowanie, wyszukiwanie, zapisane skany, eksport CSV (format polskiego Excela), porównanie (do 6 spółek), kolumny z datą danych, puste wartości nigdy nie spełniają warunku.

## Etap 4 — Analiza finansowa ✅
Sprawozdania (roczne/kwartalne, 3/5/10 lat, wartości / r/r / kw/kw), wykresy, laboratorium wyceny (mnożniki historyczne, DCF w trzech scenariuszach z historii, edytowalne założenia, tabela konkurencji), oceny jakości/wzrostu/wyceny/ryzyka z pełnym rozbiciem, strona rozwodnienia i SBC.
- ⬜ Historyczne mnożniki wyceny (wymagają historii cen dopasowanej do okresów).
- ⬜ Prognozowane C/Z — celowo niedostępne do czasu wyboru źródła szacunków analityków.

## Etap 5 — Radar wzrostu ✅ (tematy częściowo)
Silnik sygnałów: przyspieszenie przychodów i zysków, wzrost marży brutto i operacyjnej, FCF dodatni, osiągnięcie zysku, wzrost capex, ostrzeżenie o rozwodnieniu. Tematy: 20 kategorii na start, powiązanie spółki wymaga dowodu, strony tematów ze wskaźnikami.
- ⬜ Wspomagane wyszukiwanie spółek do tematów: kandydaci z kodów SIC i wyszukiwania w treści raportów, potem weryfikacja dowodów (opcjonalnie z pomocą Claude tylko dla wybranych kandydatów).
- ⬜ Sygnały o portfelu zamówień, prognozach i kontraktach — wymagają analizy treści raportów (8-K / MD&A), nie ma ich w danych XBRL.

## Etap 6 — Analizy AI ✅ / 🟡
Uporządkowany kontekst z numerowanymi źródłami, raport w 20 sekcjach, weryfikacja odwołań, cache po hashu danych wejściowych, miesięczny budżet, śledzenie kosztów, kolejka asynchroniczna, historia raportów, eksport Markdown/druk, raporty po polsku (język do zmiany). 🟡 Wymaga uruchomienia z Twoim kluczem, aby dostroić `max_output_tokens` i prompt.
- ⬜ Porównanie dwóch raportów obok siebie — historia jest, widoku porównania jeszcze nie ma.
- ⬜ Fragmenty treści raportów (MD&A, czynniki ryzyka) w kontekście, żeby raporty opisywały model biznesowy i ryzyka na podstawie źródeł pierwotnych.
- ⬜ Batch API do zaplanowanych ponownych analiz list obserwowanych (50% taniej; tylko jeśli chcesz automatycznych odświeżeń).

## Etap 7 — Obserwowane i alerty ✅
Wiele list, notatki, zmiana od dodania, wskaźniki, liczba nowych sygnałów; reguły alertów (próg, zmiana, nowy sygnał, nowy raport, zmiana oceny) dla spółki lub listy, sprawdzanie przez Cron, zdarzenia w aplikacji bez duplikatów. Ręczny portfel z sumami w walutach i ekspozycją sektorową.
- ⬜ Powiadomienia e-mail / push (na razie tylko w aplikacji).

## Etap 8 — Rynki globalne ⬜
Dane IFRS (`ifrs-full`) dla spółek składających 20-F są już normalizowane. Dalej: wybór płatnego dostawcy międzynarodowego (Twelve Data Grow lub EODHD), dane giełd i kursy walut, mnożniki w jednej walucie. Pokrycia globalnego nie deklarujemy, dopóki nie zostanie sprawdzone.

## Etap 9 — Dopracowanie ⬜
Wydajność (wirtualizacja skanera powyżej ok. 500 wierszy na stronę), audyt dostępności, przegląd stanów błędów, produkcyjny przegląd bezpieczeństwa, test obciążenia importu.

## Kolejne kroki po otrzymaniu kluczy
1. `wrangler d1 create`, `r2 bucket create`, 2× `queues create`, ustawienie sekretów, wdrożenie (README).
2. Import listy spółek → fundamenty dla 50 spółek → zakładka Jakość danych, aby znaleźć luki w mapowaniu pojęć → uzupełnienie kandydatów w `companyfacts.ts`.
3. Sprawdzenie „niezweryfikowanych” endpointów FMP/Finnhub; aktualizacja map `supported` i `DATA_SOURCES.md`.
4. Wygenerowanie jednego raportu AI; przegląd odwołań i kosztu.
