# Path Doctor

![Path Doctor — broken file path repair](assets/media/cover.png)

> **EN:** Some trails vanish, but what lies at their end is not always lost. A portrait without a home, a map without a road, a song stranded in silence: follow the broken threads, find where they lead, and mend the paths before the world forgets them.
>
> **PL:** Niektóre szlaki znikają, lecz nie zawsze ginie to, co czekało u ich kresu. Portret bez domu, mapa bez drogi, pieśń uwięziona w ciszy — podążaj za zerwanymi nićmi, odszukaj ich końce i napraw ścieżki, nim świat o nich zapomni.

A Foundry VTT module (v13–v14, any game system) that **finds and fixes broken file paths** after you move or
rename files in your asset library — The Forge Asset Library or your own server's user data.

Portraits, token images, scene backgrounds, tiles, map notes, ambient sounds, playlist tracks, journal images and
pictures inside text: when a file moves, the world keeps pointing at the old place. Path Doctor shows you every
missing file, finds it again and points the world at the new place. Nothing is written until you confirm, and the
last fixes can be undone.

**Install:** Add-on Modules → Install Module → Manifest URL:
`https://github.com/V-Cancrosa/path-doctor/releases/latest/download/module.json`

## How to use (GM)
Game Settings → Configure Settings → Path Doctor → **Open Path Doctor**
(or a macro: `game.modules.get("path-doctor").api.open()`).

1. **Scan the world.** Every file the world points to is checked. You get the number of missing files, grouped by
   folder. Files the server would not let us check (some external sites) are listed separately and left alone.
2. **Find the files again.**
   - *Search the library* (The Forge or the server, optionally only one folder): missing files are matched with
     library files of the same name; the one in the most similar folder is suggested first.
   - *Folder rules*: moved a whole folder? `old/maps/` → `campaign/maps/` fixes everything inside it.
     Rules are suggested automatically from files already matched.
3. **Check the fixes.** Each missing file shows where it is used, the suggested new path (pick another one or
   type it) and a thumbnail. Untick what you don't want.
4. **Fix.** New paths that don't exist are skipped. **Undo last fix** restores the previous paths (the last 10 fixes
   are kept), except places someone changed by hand in the meantime.

What it scans: actors (and their items and effects), items, scenes (tokens, tiles, notes, sounds, drawings, regions,
levels), journals (pages and images in the text), roll tables, playlists, macros, cards and user avatars, including
module and system data stored in flags. Not yet: compendiums and the actor data of unlinked tokens.

Path Doctor never moves, renames or deletes files — tidy your library as usual, then let it fix the world.

---

## Po polsku

Moduł do Foundry VTT (v13–v14, dowolny system), który **znajduje i naprawia zepsute ścieżki plików** po przeniesieniu
albo zmianie nazw plików w bibliotece zasobów — w Asset Library na The Forge albo w danych użytkownika na serwerze.

Użycie (MG): Ustawienia gry → Konfiguruj ustawienia → Path Doctor → **Otwórz Path Doctora**.
1. **Przeskanuj świat** — lista brakujących plików według folderów.
2. **Odszukaj pliki** — przeszukaj bibliotekę (pliki o tej samej nazwie) albo dodaj **regułę folderu**
   (stary folder → nowy folder); propozycje reguł pojawiają się same.
3. **Sprawdź poprawki** — gdzie plik jest używany, nowa ścieżka (wybierz albo wpisz), miniatura.
4. **Napraw** — nieistniejące nowe ścieżki są pomijane; **Cofnij ostatnią naprawę** przywraca poprzednie ścieżki.

Path Doctor nie przenosi ani nie usuwa plików — porządkujesz bibliotekę jak dotąd, a on naprawia świat.

## License
MIT — see [LICENSE](LICENSE).
