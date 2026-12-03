# Architektura

```
                          ┌──────────────────────────── Cloudflare Worker „equity-radar” ───────────────────────────┐
 Przeglądarka (PWA) ─HTTPS▶  [assets]  aplikacja React (apps/web/dist)                                              │
   React + TanStack Query │  /api/*   router Hono ─ logowanie (cookie HMAC) ─ limit zapytań ─ kontrola Origin       │
   Service worker:        │             │                                                                            │
   tylko pliki statyczne, │             ├── D1 (SQLite): spółki, okresy, sprawozdania, wskaźniki, oceny…            │
   nigdy API              │             ├── R2: surowe dane dostawców, kontekst i raporty AI                         │
                          │             └── kolejka „equity-radar-jobs” ──▶ obsługa queue() (ten sam Worker)        │
                          │                        ▲                       ├─ integracje SEC / FMP / Finnhub         │
                          │   Cron ────────────────┘                       ├─ obliczenia: wskaźniki → oceny → sygnały │
                          │                                                ├─ sprawdzanie alertów                    │
                          │                                                └─ Claude Messages API (raporty)          │
                          │   kolejka błędów „equity-radar-dlq” → job_errors (dead_lettered = 1)                     │
                          └─────────────────────────────────────────────────────────────────────────────────────────────┘
```

## Struktura repozytorium

| Ścieżka | Zawartość |
|---|---|
| `packages/core` | Czysty TypeScript bez operacji wejścia/wyjścia: typy domenowe, normalizacja XBRL z SEC, logika okresów i TTM, wskaźniki, silnik ocen i modele, sygnały wzrostu, DCF, klasyfikacja transakcji insiderów, rejestr pól skanera, formatowanie liczb po polsku. Wspólny dla Workera i interfejsu, więc obliczenia są wszędzie identyczne. |
| `apps/worker` | Cloudflare Worker: endpointy API, integracje dostawców, warstwa D1, obsługa kolejki, harmonogram Cron, analizy AI, migracje. |
| `apps/web` | PWA w React + Vite + Tailwind. |

## Kluczowe decyzje

| Decyzja | Powód |
|---|---|
| **Jeden Worker serwuje pliki i API** (Workers static assets, `run_worker_first = ["/api/*"]`) | Ta sama domena → brak CORS, cookie `SameSite=Strict`, jedno wdrożenie. |
| **Obsługa kolejki w tym samym Workerze** | Wspólny kod i powiązania; później można wydzielić osobny Worker bez zmian w kodzie. |
| **Szerokie tabele sprawozdań + surowy JSON w R2** | Jeden wiersz na spółkę i okres zamiast wiersza na każdą daną zmniejsza liczbę zapisów do D1 ok. 20-krotnie (kluczowe przy limicie 100 tys. wierszy dziennie w planie darmowym). Surowe `companyfacts` zostają w R2 do ponownego przetworzenia i audytu. |
| **Zdenormalizowana tabela `screener_rows`** | Jedna tabela z indeksami, przebudowywana dla spółki po przeliczeniu. Zapytania skanera nie robią złączeń. Nazwy kolumn pochodzą wyłącznie z rejestru pól; wartości są parametrami. |
| **Pakiet `core` bez I/O** | Każde obliczenie da się przetestować i odtworzyć; interfejs pokazuje te same wzory, których użył silnik. |
| **NULL oznacza „niedostępne”** | Żadna kolumna finansowa nie ma domyślnego 0; brakujący wskaźnik ma zapisany `reason`; oceny pomijają brakujące dane i są przyciągane do 50 proporcjonalnie do braków. |
| **Hono** (jedyna zależność Workera w czasie działania) | Mały router natywny dla Workers, z obsługą cookie i nagłówków bezpieczeństwa. |
| **Na razie bez Workflows** | Każde zadanie to jeden idempotentny krok; wystarczą kolejki z ponawianiem i kolejką błędów. Workflows przydadzą się przy wieloetapowych procesach AI (np. pobierz treść raportu → streść → raport). |
| **Polski interfejs i raporty** | Etykiety, komunikaty i formatowanie liczb (przecinek dziesiętny, „mln”, „mld”) są po polsku; język raportów AI to ustawienie `ai.report_language`. Eksport CSV używa średnika i przecinka dziesiętnego (polski Excel). |

## Przepływ danych

1. **Lista spółek** (co tydzień przez Cron lub ręcznie): SEC `company_tickers_exchange.json` → paczki po 25 wierszy → kolejka → `companies` + `securities` (unikalne po CIK oraz symbolu i giełdzie).
2. **Fundamenty** (codziennie, najpierw najstarsze i priorytetowe; także ręcznie): SEC submissions + companyfacts → surowy JSON do R2 → normalizacja → `financial_periods` + sprawozdania → raporty → zadanie `company.compute`.
3. **Notowania** (co 30 min dla obserwowanych w godzinach sesji w USA; na koniec dnia dla całej bazy) → `quotes` → przeliczenie.
4. **Przeliczenie** (bez zapytań zewnętrznych): okresy → `computeMetrics` → mediany konkurencji z tej samej branży → oceny → sygnały → kontrole jakości → `screener_rows`.
5. **Alerty** (po przebiegu na koniec dnia): reguły × spółki → `alert_events` (bez duplikatów).
6. **Analiza AI** (tylko ręcznie): kontekst z numerowanymi źródłami → hash → ponowne użycie identycznego raportu albo sprawdzenie budżetu → kolejka → Claude → odczyt i weryfikacja odwołań → R2 + D1.

## Model ocen

`packages/core/src/scoring.ts` + `scoring-models.ts`.

- Model = kategorie × reguły. Reguła zamienia jedną wartość na 0–100 punktów liniowo między punktami węzłowymi.
- Brakujące dane są pomijane i wypisane. `coverage` = udział wagi, dla której są dane.
- **Wynik = 50 + (surowy − 50) × pokrycie**; poniżej `minCoverage` oceny nie ma. Niepełne dane nie mogą więc dać skrajnej oceny w żadną stronę.
- **Ryzyko: wyżej = większe ryzyko**, wszędzie.
- Modele dla sektora finansowego zastępują reguły oparte na marżach i EBITDA, które nie pasują do banków i ubezpieczycieli.
- Modele mają wersje; `score_history` zapisuje identyfikator i wersję modelu.
- Ocena zbiorcza z sekcji 7 („Priorytet analizy”) obejmuje pozycję konkurencyjną i perspektywy branży, które pojawiają się dopiero po zweryfikowanej analizie AI — do tego czasu widać obniżone pokrycie.

## Bezpieczeństwo

| Obszar | Implementacja |
|---|---|
| Sekrety | Sekrety Workera (`wrangler secret put`). Nigdy w `vars`, w paczce frontendu, w adresach URL ani w logach (klucze FMP i Finnhub wysyłamy w nagłówkach). |
| Logowanie | Jeden właściciel. `APP_PASSWORD` porównywane w stałym czasie, z opóźnieniem przy błędzie; sesja = podpisany HMAC-SHA256 czas wygaśnięcia w cookie `HttpOnly; Secure; SameSite=Strict` (14 dni). Dla SSO lub wielu użytkowników: **Cloudflare Access** przed Workerem i mapowanie tożsamości z Access na `owner`. |
| CSRF | SameSite=Strict + kontrola nagłówka `Origin` po stronie serwera dla każdego zapytania innego niż GET. |
| Limit zapytań | Wiązanie Workers Rate Limiting: 120 zapytań/min na adres IP dla `/api/*`. |
| Walidacja danych wejściowych | Zapytania skanera sprawdzane względem rejestru pól; parametry całkowite w ścieżkach; limity długości; listy dozwolonych wartości dla typów reguł i ustawień. |
| SQL | Tylko parametry; identyfikatory z rejestrów w kodzie. |
| Odpowiedzi dostawców | Odczytywane ostrożnie (limit rozmiaru, konwersja typów, odrzucanie zerowych notowań). |
| Eksport CSV | Zabezpieczenie przed wstrzyknięciem formuł. |
| AI / wstrzykiwanie poleceń | Teksty z zewnątrz (wiadomości) trafiają do `<untrusted_news>` z wyraźnym poleceniem, by ignorować zawarte w nich instrukcje; odpowiedź modelu renderujemy przez bezpieczny renderer Markdown; odwołania sprawdzamy z listą źródeł. |
| Service worker | Cache'uje tylko pliki statyczne; `/api/*` zawsze z sieci, więc prywatne dane nie trafiają do pamięci przeglądarki. |
| Nagłówki | `secureHeaders()` w odpowiedziach API. |

## Limity Cloudflare, które kształtują projekt

| Limit (Workers Free) | Wartość | Konsekwencja |
|---|---|---|
| Czas procesora na zapytanie | 10 ms | **Odczyt pliku companyfacts (często kilka MB) się nie zmieści.** Workers Paid (domyślnie 30 s) jest w praktyce niezbędny do importu fundamentów. |
| Zapytania D1 na wywołanie | 50 (Paid: 1000) | Import zapisuje ok. 150 instrukcji na spółkę → potrzebny plan Paid albo dużo mniejsze paczki. |
| Zapisane wiersze D1 | 100 tys./dzień (Paid: 50 mln/mies. w cenie) | Import listy spółek ≈ 20 tys. wierszy; fundamenty jednej spółki ≈ 200–300 wierszy z indeksami. Plan darmowy ≈ 300 spółek dziennie. |
| Rozmiar bazy D1 | 500 MB (Paid: 10 GB) | Ok. 5–8 tys. spółek z 10 latami kwartałów mieści się swobodnie w planie Paid. |
| Kolejki | 10 tys. operacji/dzień za darmo (≈ 3,3 tys. wiadomości); przechowywanie 24 h | Paczkowanie (25 wierszy/wiadomość, 20 notowań/wiadomość) mieści się z zapasem. |
| Cron | czas działania 15 min | Cron tylko dodaje zadania do kolejki; praca odbywa się w obsłudze kolejki. |

Zob. ROADMAP.md → „Decyzja do podjęcia: Workers Paid”.
