# Taxi dispečink

Lokální zkušební web pro objednávání jízd a plánování směn. Vyžaduje **Node.js 24 nebo novější**. Používá vestavěné SQLite, takže není potřeba instalovat balíčky ani spouštět databázový server.

## Spuštění ve Windows

```powershell
npm.cmd start
```

Otevřete přesně adresu [http://127.0.0.1:3000](http://127.0.0.1:3000). Pokud je port obsazený, nastavte například `$env:PORT = '3001'` před spuštěním a použijte adresu vypsanou v terminálu.

1. Na kartě **Objednat jízdu** odešlete zkušební rezervaci s budoucím časem vyzvednutí. Obdržíte číslo objednávky, nikoli potvrzení jízdy.
2. Na kartě **Řidiči a majitel** se přihlaste jako `ridic1` nebo `ridic2` s kódem z terminálu. Řidič může přidat směnu a zrušit svou budoucí směnu. Směny jednoho řidiče se nesmějí překrývat.
3. Odhlaste se a přihlaste jako `majitel`. Uvidíte všechny rezervace seřazené podle času vyzvednutí. Nové objednávky načtete tlačítkem **Obnovit přehled**.

Každý start vytvoří nové přístupové kódy a zneplatní staré relace. Směny a rezervace zůstávají v `data\taxi.sqlite`. Časy se zadávají a zobrazují v místním čase prohlížeče, v databázi jsou v UTC.

## Struktura

| Umístění | Obsah |
|---|---|
| [`public`](./public) | České webové rozhraní a styly |
| [`src/server.js`](./src/server.js) | HTTP server, API, validace a řízení přístupu |
| [`src/store.js`](./src/store.js) | Schéma SQLite a ukládání rezervací a směn |
| [`test`](./test) | Integrační testy HTTP API a ukládání dat |
| `data` | Databáze; složka vznikne při prvním spuštění |

Testy spustíte příkazem `npm.cmd test`.

Server naslouchá jen na `127.0.0.1`. Používejte pouze testovací údaje. Projekt zatím neřeší přidělování jízd, potvrzení zákazníkovi ani produkční správu účtů a osobních údajů.
