# Taxi dispečink

Zkušební web pro objednávání jízd a plánování směn. Používá **Node.js 24** a vestavěné SQLite, takže není potřeba instalovat balíčky ani spouštět databázový server.

## Spuštění ve Windows

```powershell
npm.cmd start
```

Otevřete přesně adresu [http://127.0.0.1:3000](http://127.0.0.1:3000). Pokud je port obsazený, nastavte například `$env:PORT = '3001'` před spuštěním a použijte adresu vypsanou v terminálu.

1. Na kartě **Objednat jízdu** odešlete zkušební rezervaci s budoucím časem vyzvednutí. Obdržíte číslo objednávky, nikoli potvrzení jízdy.
2. Na kartě **Řidiči a majitel** se přihlaste jako `ridic1` nebo `ridic2` s kódem z terminálu. Řidič může přidat směnu a zrušit svou budoucí směnu. Směny jednoho řidiče se nesmějí překrývat.
3. Odhlaste se a přihlaste jako `majitel`. Uvidíte všechny rezervace seřazené podle času vyzvednutí. Nové objednávky načtete tlačítkem **Obnovit přehled**.

Při místním spuštění server naslouchá jen na `127.0.0.1`. Každý start vytvoří nové přístupové kódy a zneplatní staré relace. Směny a rezervace zůstávají v `data\taxi.sqlite`. Časy se zadávají a zobrazují v místním čase prohlížeče, v databázi jsou v UTC.

## Nasazení na Render

1. Přidejte všechny soubory projektu do Gitu a odešlete commit na GitHub. Render čte soubory z vybrané větve, ne z místní složky.
2. Na Renderu vyberte **New → Web Service** (ne **Static Site**), připojte repozitář a vyberte větev s kódem.
3. Nastavte **Runtime** na `Node`, **Root Directory** nechte prázdné, **Build Command** nastavte na `npm install`, **Start Command** na `npm start` a **Health Check Path** na `/healthz`.
4. V **Environment** přidejte `TAXI_DRIVER1_CODE` pro `ridic1`, `TAXI_DRIVER2_CODE` pro `ridic2` a `TAXI_OWNER_CODE` pro `majitel`. Každý kód vygenerujte samostatně příkazem `node -p "require('node:crypto').randomBytes(24).toString('base64url')"`. Kódy patří pouze do proměnných prostředí na Renderu, ne do repozitáře. Server je nevypisuje do logů. `PORT` a `RENDER_EXTERNAL_URL` dodává Render automaticky.
5. Nasaďte službu a otevřete její HTTPS adresu `*.onrender.com`. Pro tento postup použijte výchozí adresu Renderu, nikoli vlastní doménu. Po restartu se uživatelé přihlásí znovu stejnými kódy.

**SQLite na Renderu:** Bez trvalého disku jsou rezervace a směny po restartu nebo novém nasazení ztraceny. To je vhodné jen pro demo. Pro uchování testovacích dat připojte [trvalý disk](https://render.com/docs/disks) k placené službě, např. s cestou `/var/data`, a nastavte `TAXI_DATA_DIR` přesně na tutéž cestu.

## Struktura

| Umístění | Obsah |
|---|---|
| [`public`](./public) | České webové rozhraní a styly |
| [`src/server.js`](./src/server.js) | HTTP server, API, validace a řízení přístupu |
| [`src/store.js`](./src/store.js) | Schéma SQLite a ukládání rezervací a směn |
| [`test`](./test) | Integrační testy HTTP API a ukládání dat |
| `data` | Databáze; složka vznikne při prvním spuštění |

Testy spustíte příkazem `npm.cmd test`.

Používejte pouze testovací údaje. Projekt zatím neřeší přidělování jízd, potvrzení zákazníkovi ani produkční správu účtů a osobních údajů.
