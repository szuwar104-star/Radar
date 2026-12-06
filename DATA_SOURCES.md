# Źródła danych

Stan na 3 grudnia 2026, na podstawie publicznej dokumentacji i cenników dostawców. Plany się zmieniają — przed oparciem się na limicie sprawdź go ponownie. **Żadna pozycja z tej tabeli nie była jeszcze testowana na żywo z tego repozytorium** (środowisko budowania nie miało dostępu do serwerów dostawców); każda integracja jest przetestowana na udokumentowanym formacie odpowiedzi z symulowanym HTTP.

## Podsumowanie

| Dostawca | Limity darmowego planu | Do czego używamy | Stan w kodzie | Licencja |
|---|---|---|---|---|
| **SEC EDGAR** | Bez klucza. Fair access: maks. 10 zapytań/s na użytkownika, łącznie ze wszystkich maszyn; wymagany `User-Agent` z adresem e-mail | Lista spółek (emitenci z USA), lista raportów, **fundamenty XBRL** (10-K/10-Q/20-F) | **Główne** źródło fundamentów. Zbudowane | Dane rządu USA, do swobodnego użytku. Trzeba przestrzegać limitu, inaczej adres IP zostanie zdławiony |
| **Financial Modeling Prep** | 250 zapytań/dzień, dane na koniec dnia, ok. 5 lat historii, wiele endpointów tylko dla wybranych symboli; 500 MB transferu na 30 dni | Profil (sektor, branża, opis), notowanie EOD, historia cen dziennych, roczne sprawozdania (kontrola krzyżowa) | Zbudowane; `financials`, `peers`, `news` oznaczone jako **niezweryfikowane** | Darmowy plan to **licencja osobista**. Pokazywanie danych innym wymaga planu komercyjnego |
| **Finnhub** | 60 zapytań/min, tylko USA. Świece (historia cen) są płatne (HTTP 403 w darmowym planie). Brak ustandaryzowanych sprawozdań | Notowania USA w czasie rzeczywistym, profil, wiadomości, konkurencja, transakcje insiderów (niezweryfikowane) | Zbudowane | Darmowy klucz: użytek osobisty, niekomercyjny. Globalne fundamenty to produkt dla dużych firm |
| **Alpha Vantage** | 25 zapytań/dzień, 5/min | Tylko zapas | Na liście, **niepodłączone** (wszystkie możliwości niedostępne) | — |
| **Twelve Data** | Basic: 8 kredytów/min, 800/dzień, tylko rynki USA | W przyszłości: ceny międzynarodowe w planie płatnym | Na liście, **niepodłączone** | Plan Basic = użytek wewnętrzny, bez prezentowania danych |
| **EODHD** | 20 zapytań/dzień, 1 rok notowań EOD; fundamenty kosztują 10 zapytań | Ocena pod kątem przyszłego pokrycia globalnego | Na liście, **niepodłączone** | Użytek komercyjny wymaga indywidualnego planu |

## Dlaczego SEC jest podstawą

To jedyne darmowe źródło **pełnych, wieloletnich sprawozdań dla tysięcy spółek**:

- `company_tickers_exchange.json` → ok. 10 tys. emitentów notowanych w USA (CIK, ticker, giełda) w jednym zapytaniu.
- `companyfacts/CIK##########.json` → wszystkie dane XBRL, jakie spółka kiedykolwiek złożyła, w jednym zapytaniu na spółkę.
- Przy 8 zapytaniach/s i 2 zapytaniach na spółkę (submissions + companyfacts) cała baza mieści się w dużo mniej niż dobie limitu. Wąskim gardłem są zapisy do Cloudflare D1, nie SEC.

250 zapytań dziennie w FMP nie wystarczy na całą bazę; FMP służy do uzupełniania profilu (sektor, opis) i historii cen dla spółek obserwowanych i wybranych w skanerze.

## Ceny: główna luka darmowych planów

| Potrzeba | Darmowa opcja | Ograniczenie |
|---|---|---|
| Ostatnia cena, USA | Finnhub `/quote` (60/min) | Tylko użytek osobisty |
| Historia dzienna | FMP `/historical-price-eod/full` | 250 zapytań/dzień wspólne dla wszystkich zapytań FMP |
| Ceny spoza USA | — | Brak sprawdzonego darmowego źródła. Realne opcje: Twelve Data Grow (29 USD/mies., 27 rynków) lub EODHD (od 19,99 USD/mies.) |
| Notowania indeksów | — | Niedostępne w skonfigurowanych darmowych planach → Przegląd rynku pokazuje „niedostępne” |
| Kalendarz wyników | Finnhub `/calendar/earnings` | Jeszcze niesprawdzony w darmowym planie → pokazany jako niedostępny |

**Kapitalizacja** = `cena × liczba akcji z okładki raportu (dei:EntityCommonStockSharesOutstanding)`. Jeśli waluta notowania różni się od waluty sprawozdań, wartość nie jest pokazywana (żadnego cichego przeliczania kursów).

## Zasady normalizacji danych XBRL z SEC

Implementacja: `packages/core/src/sec/companyfacts.ts`, testy na syntetycznym zestawie danych.

| Temat | Zasada |
|---|---|
| Wybór pojęcia | Uporządkowana lista kandydatów dla każdego pola (np. przychody: `RevenueFromContractWithCustomerExcludingAssessedTax` → `Revenues` → `SalesRevenueNet` …). Wygrywa pierwsze pojęcie z danymi; wybór zapisujemy w `field_sources` |
| Taksonomia | `us-gaap` lub `ifrs-full` — ta, która ma więcej pojęć |
| Waluta | Jednostka pieniężna z największą liczbą danych; jeśli jest kilka, zapisujemy ostrzeżenie |
| Formularze | Tylko 10-K, 10-Q, 20-F, 40-F (i korekty). Załączniki do 8-K i prospekty są pomijane |
| Kalendarz obrotowy | Lata obrotowe = okresy ok. 365-dniowe. Granice kwartałów = daty końcowe danych narastających lub 3-miesięcznych. Kalendarze 52/53-tygodniowe obsługujemy z tolerancją ±4 dni |
| Przepływy kwartalne | Używamy raportowanej wartości 3-miesięcznej. Gdy jej brak (rachunek przepływów w 10-Q jest narastający) → **wyliczamy** jako narastająco(n) − narastająco(n−1) |
| Q4 | **Wyliczane** jako rok − 9 miesięcy narastająco. Oznaczone w `derived_fields`, pokazane kursywą, obniża pewność sygnałów |
| Pozycje nieaddytywne | EPS i liczby akcji nigdy nie są odejmowane; Q4 pozostaje pusty, jeśli nie był raportowany |
| Korekty | Wygrywa wartość z najpóźniej złożonego raportu; `restated = 1`, jeśli którykolwiek raport podał inną wartość za ten okres |
| Oznaczenie roku obrotowego | `fy`/`fp` z **najwcześniejszego** raportu dla danego okresu (późniejsze raporty powtarzają go jako dane porównawcze ze swoim `fy`) |
| Zysk brutto | Wyliczany jako przychody − koszt sprzedaży, gdy nie jest oznaczony |
| Zadłużenie | `LongTermDebtNoncurrent` (lub `LongTermNotesPayable` / `LongTermNotesAndLoans`) + część bieżąca (`DebtCurrent` / `NotesPayableCurrent` lub `LongTermDebtCurrent` + `ShortTermBorrowings`); w drugiej kolejności łączna kwota z noty o zadłużeniu (`DebtLongtermAndShorttermCombinedAmount`, flaga `totalDebt:combined`). Gdy brak oznaczenia długu bieżącego, zapisujemy flagę `totalDebt:no-current-debt-tagged`. Gdy spółka przez ostatnie 2 lata nie oznaczyła **żadnego** pojęcia długu (np. Arista, Palantir), zadłużenie = 0 z flagą `totalDebt:none-reported`; jeśli dług był oznaczany niedawno, ale nie na ten dzień, zostaje puste |
| Zobowiązania razem | Wyliczane jako aktywa − kapitał własny, gdy nie są oznaczone (z flagą) |

## Zasada przy rozbieżności dostawców

Gdy FMP i SEC podają wartość roczną różniącą się o ponad 2%, obie wartości trafiają do `data_quality_checks.details_json`, kontrola dostaje typ `provider_conflict`, a **używamy wartości z SEC** (udokumentowana zasada: raport złożony do regulatora ma pierwszeństwo przed przeliczeniami dostawcy).

## Wykrywanie możliwości

Każda integracja deklaruje każdą możliwość jako `available` (dostępna), `unverified` (niezweryfikowana), `not_configured` (brak klucza) lub `unavailable` (niedostępna). Wywołanie niedostępnej możliwości zgłasza `CapabilityUnavailableError`; nic nie jest podstawiane. Strona Źródła danych pokazuje tę macierz na bieżąco.

## Do sprawdzenia z prawdziwymi kluczami

1. FMP darmowy: które z `income-statement?period=quarter`, `stock-peers`, `news/stock` zwracają dane, a które 402/403.
2. Finnhub darmowy: dostępność i głębokość historii `/stock/insider-transactions`; `/calendar/earnings`.
3. FMP: głębokość `historical-price-eod/full` w darmowym planie (udokumentowane ok. 5 lat).
4. Czy Finnhub `/stock/profile2` wiarygodnie podaje `currency` dla ADR.

## Pytania licencyjne (wymagają Twojej decyzji)

- **Użytek osobisty czy udostępnianie innym.** Darmowe klucze FMP i Finnhub są na użytek osobisty. Jeśli EQUITY RADAR ma być pokazywany komukolwiek innemu (zespół, klienci, publicznie), potrzebne są komercyjne licencje na dane. Dane SEC nie mają takiego ograniczenia.
- **Raporty AI zawierające dane dostawców.** Wysyłanie danych FMP/Finnhub do Claude API i zapisanie wygenerowanego tekstu to przetwarzanie na własny użytek; dalsze rozpowszechnianie takich raportów może podlegać zapisom dostawców o redystrybucji.
