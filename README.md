# FoE-Hub

![FoE-Hub](assets/media/cover.png)

> **EN:** Across the Equestrian Wasteland, a signal still travels. From scattered terminals to a familiar crossroads, names, records and signs of life find their way home. The world may be broken, but the network keeps the company connected.
>
> **PL:** Przez Equestriańskie Pustkowia wciąż płynie sygnał. Z rozproszonych terminali ku znajomym Rozdrożom trafiają imiona, kartoteki i oznaki życia. Świat może być w ruinie, lecz sieć nadal łączy drużynę.

Moduł Foundry VTT dla systemu **Fallout: Equestria** (`foe-rpg`). Wysyła karty postaci i listę osób obecnych
w świecie do Twojego własnego **HUB-a graczy** — strony drużyny poza Foundry.

*A Foundry VTT module for the Fallout: Equestria system: sends character sheets and who is online to your own player
hub (a team page outside Foundry).*

## Instalacja

W Foundry: **Dodatki → Zainstaluj moduł → Adres manifestu**:

```
https://github.com/V-Cancrosa/FoE-Hub/releases/latest/download/module.json
```

Wymaga systemu Fallout: Equestria 0.93.0 lub nowszego (wcześniejsze wersje miały tę synchronizację wbudowaną).

## Ustawienia

- **HUB graczy: adres** (świat) — np. `https://example.workers.dev`. Pusty — wyłączone.
- **HUB graczy: klucz synchronizacji** (tylko ta przeglądarka) — wpisuje go MG; gracze zostawiają puste.

Po przejściu z systemu adres i klucz przenoszą się same z dawnych ustawień Fallout: Equestria.

## Jak to działa

- Po każdej zmianie postaci (typ „character”) przeglądarka aktywnego MG zbiera zmiany przez 3 sekundy i wysyła
  migawki: `POST {adres}/api/foundry/postacie`, nagłówek `Authorization: Bearer {klucz}`,
  treść `{ world, characters: [...] }`. Migawka zawiera wartości policzone tak, jak widać je na karcie (atrybuty,
  umiejętności, rany, zasoby, ekwipunek, wygląd karty) — bez identyfikatorów użytkowników Foundry.
- Obecność: co minutę i przy wejściu/wyjściu jedna przeglądarka wysyła listę obecnych:
  `POST {adres}/api/foundry/obecnosc`. Klucz obecności to HMAC-SHA256(klucz, "obecnosc") — pozwala tylko zgłaszać
  obecność, nie zdradza klucza synchronizacji.

## Zgodność i ponowna synchronizacja

Po uruchomieniu świata moduł pobiera funkcje odczytu karty z `game.foe.api.v1`. Starszy system nadal może dostarczyć je przez dotychczasowe pliki. Brak obu interfejsów wstrzymuje wysyłkę kart i wyświetla MG ostrzeżenie. Obecność działa osobno.

Wysyłka kart wymaga potwierdzenia przez Foundry, że ten klient jest aktywnym MG. Przy braku aktywnego MG pozostaje jedynie oddzielne raportowanie obecności. W ramach jednego klienta kolejne paczki kart czekają na zakończenie poprzedniego żądania. Gdy w tym czasie miną trzy sekundy od ostatniej zmiany, przed wysyłką następnej paczki moduł sprawdza rolę na nowo i odczytuje aktualny stan kart.

Po błędzie synchronizacji identyfikatory pozostają w pamięci do następnej zmiany postaci. Moduł wtedy buduje aktualne migawki. Zamknięcie przeglądarki czyści kolejkę. Przy starcie świata moduł ponownie zbiera wszystkie postacie. Nie wykonuje automatycznych prób w pętli.

## Licencja

MIT
