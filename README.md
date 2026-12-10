# Taxi dispečink

Zkušební web pro objednávání jízd a plánování směn. Používá **Node.js 24** a vestavěné SQLite, takže není potřeba instalovat balíčky ani spouštět databázový server.

## Spuštění ve Windows

```powershell
npm.cmd start
```

Otevřete přesně adresu [http://127.0.0.1:3000](http://127.0.0.1:3000). Pokud je port obsazený, nastavte například `$env:PORT = '3001'` před spuštěním a použijte adresu vypsanou v terminálu.

1. Na kartě **Majitel** se přihlaste jako `majitel` a založte účet řidiči. Vygenerovaný kód se zobrazí jen po založení; předejte ho řidiči soukromě.
2. Na kartě **Řidiči** se přihlaste novým účtem nebo použijte `ridic1` či `ridic2`. Přidejte směnu v budoucnosti, nebo ji zadejte jako majitel zaměstnanci v majitelském kalendáři. V osobním kalendáři řidič vidí jen vlastní směny a přidělené jízdy. Směnu s přidělenou jízdou nelze smazat.
3. Na kartě **Objednat jízdu** vyberte den směny a jeden z volných časů. Po odeslání dostanete číslo rezervace. Majitel vidí všechny rezervace s přiřazenými řidiči a údaji o cestě; řidič vidí svoji jízdu po obnovení kalendáře.

Pole **Odkud / Kam** u telefonické rezervace i adresy veřejného objednávkového formuláře nabízejí po zadání alespoň 3 znaků adresy a místa z Mapy.com, například „nádraží Hradec“. Návrh lze vybrat kliknutím nebo šipkami a Enterem. Ukládá se celý vybraný text včetně obce; ruční zadání zůstává možné. Našeptávání využívá existující propojení `TAXI_STAFF_URL` / `TAXI_STAFF_KEY` s hlavní aplikací a její `MAPY_API_KEY`; klíč Mapy.com se do prohlížeče neposílá. Při chybě nebo bez propojení se zobrazí upozornění a adresa se dá vyplnit ručně.

V účtu **Majitel** jsou samostatné kalendáře **Kalendář směn** a **Kalendář rezervací**. Kalendář směn odděleně zobrazuje směny zaměstnanců: v měsíci počet řidičů ve směně, po kliknutí na den jejich konkrétní směny a časy; v týdnu a dni jsou vidět i jednotlivé intervaly. Směny lze filtrovat podle řidiče, upravit kliknutím na budoucí směnu a přidat či upravit formulářem pod kalendářem. Úprava změní původní směnu, nevytvoří druhou; překryv s jinou směnou není povolen a změna nesmí odebrat pokrytí přidělené rezervaci. Kalendář rezervací zobrazuje v měsíci počet jízd a první časy, řidiče a trasy; po kliknutí na den zobrazí seznam, hodinovou osu a dostupné akce. Týdenní a denní pohled ukazují jízdy na časové ose. Filtry řidiče a zdroje platí jen pro rezervace. Nepřiřazené rezervace jsou označené „Nepřiřazeno“ a zkušební jízdy „DEMO“. Telefonické rezervace a úplnou tabulku lze rozbalit až v kalendáři rezervací. Směna přes půlnoc je vidět v obou dnech. Volné úseky nezohledňují okamžité jízdy z druhé aplikace. Řidiči i majitel mohou zapisovat směny rok dopředu; limit 90 dní platí pouze pro zákaznické rezervace.

Řidič má v obou svých kalendářích zjednodušený měsíční pohled: značka ukazuje jeho vlastní směnu a v přehledu jízd navíc počet rezervací dne. Po výběru dne se otevře denní rozpis; v záložce **Zadávání směn** se rovnou nabídne úprava dostupnosti. Týdenní a denní pohledy dál ukazují konkrétní časy.

Při místním spuštění server naslouchá jen na `127.0.0.1`. Každý start vytvoří nové kódy pro vestavěné účty a zneplatní staré relace. Založené účty, směny a rezervace zůstávají v `data\taxi.sqlite`. Časy jsou v pásmu `Europe/Prague`, v databázi jsou v UTC.

Rezervační kalendář nabízí začátky po 30 minutách nejvýše 90 dní dopředu. Propojená aplikace může ověřit a rezervovat i přesnou minutu vyzvednutí v českém časovém pásmu. Řidič musí mít směnu na celou dobu jízdy a nesmí mít rezervaci, která se překrývá. Výchozí testovací délka jízdy je 60 minut; lze ji změnit přes `TAXI_RIDE_MINUTES` (15–720 minut). Změna nemění trvání již uložených rezervací. Staré rezervace z doby před zavedením přidělování se zobrazují jako nepřidělené a neblokují směny.

V účtu **Majitel → Pořadí řidičů pro rezervace** lze řidiče posunout nahoru nebo dolů a pořadí uložit. Nová automatická rezervace dostane prvního volného řidiče v pořadí, jehož směna pokrývá celou dobu od výjezdu po návrat. Pokud nikdo nevyhoví, rezervace se neuloží. Nově přidaní řidiči jsou za uloženým pořadím. Do prvního uložení platí dosavadní způsob přidělování. Změna pořadí nemění uložené rezervace ani ruční výběr řidiče u telefonické rezervace.

V seznamu rezervací i v denním přehledu může majitel použít **Přesunout** a zvolit jiného řidiče. U nepřidělené rezervace se známým časem konce je k dispozici **Přidělit**. Přesun je možný jen před začátkem obsazení. Nový řidič musí mít směnu na celý blok a nesmí mít překrývající se rezervaci. U automaticky plánovaných jízd se výjezd a návrat přizpůsobí uloženému výpočtu pro základnu nového řidiče. Čas vyzvednutí, trasa zákazníka, cena ani typ rezervace se nemění. Starší a ručně vyplněné telefonické rezervace zachovají původní blok.

## Základny a plánování rezervací

### Rezervace z prezentačního webu

Hlavní aplikace může po samostatném SMS ověření neregistrovaného zákazníka zapisovat
`POST /api/integration/web-bookings` se stejným tajným propojením jako ostatní rezervace.
Požadavek vyžaduje obě základnové varianty trasy, oblast, kontaktní jméno, telefon,
e-mail a přesný čas alespoň 120 minut předem. Volná kapacita a pořadí řidičů se
kontrolují atomicky při zápisu. Tyto rezervace mají zdroj **Web · taxametr / dohoda**,
žádnou pevnou cenu ani online platbu; e-mail je v detailu rezervace.
Nezakládají účet ani jízdu s uzamčenou cenou v hlavní aplikaci. Řidič je vyřizuje
podle kalendáře dispečinku stejně jako telefonické objednávky.
Majitel je může zrušit nebo přesunout obvyklým způsobem. Pro zamezení dalších
webových rezervací lze telefon zablokovat ve stávající majitelské správě blokací
zákazníků v hlavní aplikaci; blokace se ověřuje i po SMS ověření před zápisem.

V dispečinku jsou základny **Masarykovo náměstí 7, Třebechovice pod Orebem** a **Pohoří 235 u Dobrušky**. V části **Základny a oblasti řidičů** nastaví majitel každému řidiči výchozí základnu. Při propojené správě týmu nastaví jednu, obě nebo žádnou povolenou oblast pro nové automatické rezervace přímo u zaměstnance v části **Zaměstnanci**; jinak je nastaví spolu se základnou. Řidič může změnit pouze vlastní výchozí základnu, nikoli povolené oblasti. Bez základny a povolené oblasti se řidič nového automatického přidělování neúčastní. Nastavení se ukládá do SQLite nezávisle na účtech hlavní aplikace; pouhá změna nastavení nepřepisuje již přidělené rezervace.

Oblast určí kratší silniční vzdálenost ze základny k nástupnímu místu; cíl jízdy oblast nemění. Při shodě vyhrávají Třebechovice. U zákaznické aplikace se pro obě základny vypočte celý blok a dispečink v okamžiku zápisu atomicky vybere oprávněného řidiče s celou směnou bez kolize, podle uloženého pořadí. Řidič s povolenými oběma oblastmi vždy vyjíždí a vrací se do své vlastní základny. Oblast může majitel při ručním přidělení překročit, kontrolu směny a kolize nikoli. Cena zákazníka zůstává podle nabídky, nikoli podle dodatečné změny základny řidiče.

U telefonické rezervace vyberte řidiče, obě adresy z Mapy.com a čas vyzvednutí. Automatický návrh používá chráněné propojení s hlavní aplikací (`POST /api/dispatch-staff/route-plan`), odhadne výjezd a návrat a vyplní celý blok obsazení. Řidiči se u automatického návrhu kontroluje povolená oblast znovu i při uložení; majitel může oblast ručně překročit. Volitelná rezerva 0–180 minut se přidá před vyzvednutí a znovu za návrat. Ruční úpravy časů automatické obnovení nepřepisuje; nový návrh lze přijmout tlačítkem. Přijatý nezměněný návrh ukládá i příjezd do cíle a výpočty pro obě základny pro případ přesunu na jiného řidiče. Ručně upravený blok se při přesunu zachová. Pokud výpočet selže, zobrazí se chyba a lze zadat celý blok ručně. Telefonická objednávka nadále používá taxametr, není omezena zákaznickým předstihem 120 minut a nezahajuje online platbu.

Trasy počítá Mapy.com. Budoucí datum se používá pro časová omezení trasy; nejde o předpověď budoucích kolon. Nový formát integrace předává `areaId` a `routePlans` pro obě základny (`trebechovice`, `pohori`). Starší integrační volání bez těchto údajů zachovávají původní blok a chování kvůli postupnému nasazení.

V části **Řidiči → Můj kalendář** vyberte den. Pro každý den samostatně můžete zvolit **Můžu celý den**, **Celý den nemůžu**, **Můžu jen v zadaných časech** (např. 14:00–15:00 a 17:00–19:00) nebo **Můžu celý den kromě zadaných časů**. Uložený režim a úseky se při návratu k datu znovu zobrazí. Majitel vidí zadanou dostupnost i výsledné směny; nevyplněný den se liší od výslovně zadaného volna. Uložení po potvrzení nahradí dostupnost jen ve vybraném dni, u dnešního dne pouze ve zbývajícím čase. Pokud by změna nechala existující rezervaci mimo směnu, nic se neuloží. Pro jednotlivou směnu přes půlnoc je dál k dispozici samostatný formulář. Přímá změna směny zruší uložené pravidlo pro dotčené dny, aby se v nich nezobrazovalo neaktuální nastavení.

Kalendáře používají přehled **Měsíc / Týden / Den**. O jedno období se posunete šipkami nebo tažením přímo přes kalendář: doleva na další, doprava na předchozí. Svislé posouvání stránky zůstává dostupné. Tlačítko **Dnes** vrátí aktuální datum. V kalendáři směn zelená značí směnu, červená výslovně zadanou celodenní nedostupnost a šedá den bez směny. V majitelském účtu je kalendář směn oddělený od rezervací; řidič ve svém kalendáři jízd vidí jen vlastní směny a rezervace. Kliknutí na den zobrazí podrobnosti. Řidič může z přehledu upravit dostupnost. Telefonickou rezervaci může řidič i majitel zapsat ve formuláři pod kalendářem; čas a ostatní údaje vyplní jako dosud. Kontrola směny a překryvů zůstává stejná.

V **Kalendáři rezervací** majitele má každý den s jízdou žluté zvýraznění a odznak s počtem vyzvednutí. Počet zahrnuje nezrušené rezervace z aplikace (včetně DEMO), webu, telefonu i rezervačního kalendáře, přidělené i nepřiřazené, podle filtrů řidiče a zdroje. Po kliknutí na den se pod kalendářem rozbalí časová osa a seznam rezervací se jménem řidiče nebo označením „Nepřiřazeno“. Počty a měsíční náhledy se řídí datem vyzvednutí v českém časovém pásmu; časová osa navíc ukazuje přesahy obsazení přes půlnoc.

Řidič má nahoře dvě volby: **Přehled jízd v kalendáři** otevře časový rozpis a telefonické objednávky, **Zadávání směn** zobrazí vlastní směny a po kliknutí na dnešní nebo budoucí den otevře úpravu dostupnosti. Vybrané datum při přepnutí zůstává stejné.

V editoru uloženého dne lze zvolit **Kopírovat směny do dalších dnů**, zadat období až 31 dnů a odškrtnout dny, které se nemají měnit. Kopírují se uložené místní časy nebo režim dostupnosti, nikoli rezervace. Ve vybraných dnech se nahradí i existující směny nebo volno. Stejně jako při ruční úpravě musí nová dostupnost pokrýt celé obsazení přidělených rezervací; jinak den zůstane beze změny a u kopírování se zobrazí důvod.

Denní rozpis vede od 00:00 do 24:00. Pokud obsazení pokračuje přes půlnoc, rezervace se zobrazí v obou dnech; odznak přesto počítá jen vyzvednutí. Mezi dny lze přejít přímo v rozpisu. Při změně času má den 23 nebo 25 skutečných hodin.

Každá rezervace i směna je v rozpisu jeden souvislý blok od začátku do konce, zarovnaný na minutu. Směny jsou vpravo jako úzké zelené pruhy; zelená neznamená volno. Kliknutím nebo klepnutím na pruh se zobrazí přesný čas směny a v pohledu majitele také jméno řidiče. Souběžné směny i souběžné rezervace se zobrazují vedle sebe. Přesahy přes půlnoc navazují v dalším dni. Kliknutím na rezervaci se zobrazí údaje o jízdě a odkazy na navigaci k vyzvednutí i do cíle přes Mapy.com a Google Maps. Po odvozu může řidič nebo majitel zaškrtnout **Odvezl/a jsem zákazníka**; uloží se jméno přihlášeného uživatele a čas potvrzení.

Majitel může z denního seznamu odebrat rezervaci před začátkem obsazení. Odebrání vyžaduje dvě potvrzení **Ano**; volba **Ne** v kterémkoli kroku nic nemění. Zrušená rezervace už neblokuje termín a zmizí z kalendáře; v celkovém přehledu zůstane označená jako zrušená. Případná platba kartou se automaticky nevrací.

## Propojení s webem a aplikací

Web Taxi Koblížek odkazuje na `app.taxikoblizek.cz`. **Objednat na později** je pro přihlášené zákazníky. Skutečná rezervace blokuje termín od odjezdu na přistavení po návrat na základnu; návrat se do ceny nepočítá. Zkušební zápisy se zobrazují s označením **DEMO – nevyjíždět**, ale skutečným zákazníkům ani telefonickým objednávkám neberou kapacitu.

Přihlášený zákazník vidí vlastní online rezervace pod **Jízdy → Plánované rezervace**. Telefonické rezervace se zde nezobrazují.

Zákaznická aplikace nabízí a přijímá plánovaná vyzvednutí nejdříve 120 minut od aktuálního času. Dispečink kontroluje limit znovu při potvrzení. Ruční zápis telefonických rezervací tento limit nemá.

V seznamu a denním přehledu rezervací se zobrazuje zdroj objednávky a původní uložená kalkulace. U telefonické objednávky bez kalkulace se zobrazí **Nevypočítána**, nikoli nulová cena.

Sloupec **Platba** rozlišuje skutečné a simulované platby. U skutečné volby **Kartou hned** se termín drží 15 minut, nejdéle do výjezdu; neověřená platba se řidiči nenabízí a po lhůtě se termín uvolní. Pokud ověřená platba dorazí pozdě, původní termín se neobnoví a dispečink zobrazí číslo transakce pro ruční řešení v GP webpay. Potvrzená online rezervace se řidiči ukáže přibližně dvě hodiny před vyzvednutím, nejpozději při plánovaném výjezdu. U nezaplacené odložené karty lze při výjezdu po kontaktování zákazníka zaznamenat hotovost nebo výslovně zrušit rezervaci, pokud zákazník nezvedl telefon.

1. Nasaďte nejdřív dispečink. Na jeho službě i na službě `taxi-app` nastavte totožný tajný `TAXI_BOOKING_KEY`, vygenerovaný příkazem `node -p "require('node:crypto').randomBytes(32).toString('base64url')"`.
2. Na službě `taxi-app` nastavte `TAXI_BOOKING_URL=https://dispecing-taxi-koblizek.onrender.com` a nasaďte aplikaci. Klíč nepatří do adresy URL, do klientského kódu ani do Gitu.
3. Na Renderu je přímá veřejná rezervace zakázaná i bez integračního klíče. Přímý testovací formulář s pevnou délkou jízdy je dostupný jen při místním spuštění bez integračního klíče.

Přidělený řidič může potvrdit online rezervaci hned, jak se objeví v hlavní aplikaci. Potvrzení ji nespustí ani nemění cenu či platbu. Do přijatých jízd ji převede od plánovaného výjezdu, jakmile je platba vyřešena. Ruční přesun na jiného řidiče předchozí potvrzení vynuluje. Nepřijaté rezervace se automaticky nenabídnou jinému řidiči.

Telefonickou rezervaci může v dispečinku přidat majitel pro libovolného řidiče nebo řidič sám sobě. Zadejte trasu, vyzvednutí a celý čas obsazení. Rezervace blokuje termín ve směně, ale nikdy se nepřenese do hlavní aplikace a jede se na taxametr.

### Společná správa zaměstnanců a vozidel

Dispečink má vlastní ikonu v záložce i pro zástupce na ploše. Na telefonu otevřete dispečink v prohlížeči a z nabídky zvolte **Přidat na plochu** (případně **Nainstalovat aplikaci**, pokud ji prohlížeč nabízí). Zástupce otevírá přihlášení do dispečinku a vyžaduje internet.
Černo-žlutý vzhled je vyhrazený dispečinku včetně správy zaměstnanců a vozidel. Kalendář nadále rozlišuje dostupné směny a dny volna vlastními barvami.

1. Nasaďte nové verze obou aplikací a zazálohujte jejich databáze. Pokud už máte směny nebo rezervace vedené pod samostatnými účty dispečinku, před přepnutím ověřte, že existující `TAXI_BOOKING_DRIVERS` na službě `taxi-app` páruje každého takového řidiče se správným účtem. Ponechte tuto mapu, aby historické položky zůstaly pod stejnou identitou. Samostatné účty bez párování se automaticky nepřevádějí.
2. Na obou službách nastavte stejný nový tajný `TAXI_STAFF_KEY`, odlišný od `TAXI_BOOKING_KEY`. Vygenerujte jej například příkazem `node -p "require('node:crypto').randomBytes(32).toString('base64url')"`. Klíč nepatří do repozitáře ani do prohlížeče.
3. Pouze na dispečinku nastavte `TAXI_STAFF_URL=https://app.taxikoblizek.cz`. Restartujte obě služby s novým nastavením. Do konfigurace stávající databáze hlavní aplikace nezasahujte.
4. V části **Majitel** přepínejte mezi **Směny a rezervace řidičů**, **Zaměstnanci** a **Vozidla**. Telefonický zápis a pořadí přiřazování řidičů se rozbalují v přehledu směn. Úpravy, archiv, nastavení SMS a vzdálené odhlášení pracují nad stávající databází hlavní aplikace. Na `app.taxikoblizek.cz` jsou sekce **Zaměstnanci** a **Vozidla** jen pro čtení. Řidiči používají pro dispečink stejné jméno a heslo jako v aplikaci. Pro nové účty už se `TAXI_BOOKING_DRIVERS` nevyplňuje.

### SMS upozornění rezervací

SMS odesílá přímo server dispečinku přes SMS Connect na SMSbrána.cz, nikoli prohlížeč ani hlavní aplikace. Na dispečinku nastavte `SMSBRANA_LOGIN` a `SMSBRANA_PASSWORD`; volitelně lze nastavit `SMSBRANA_SENDER_ID`. Pro zaměstnanecká čísla musí být zároveň na obou službách nastavené stejné `TAXI_STAFF_KEY` a na dispečinku `TAXI_STAFF_URL` podle předchozího postupu. Hlavní aplikace poskytuje čísla jen přes interní endpoint chráněný tímto klíčem; běžné rozhraní je nezpřístupňuje.

Každá nová skutečná rezervace odešle dispečerovi SMS na `777182346` s datem, časem a trasou. DEMO rezervace se neposílají. Každý den v 15:00 pražského času dostane zaměstnanec, který má zapnuté SMS notifikace a uložené telefonní číslo, přehled pouze svých přiřazených rezervací na následující den. Rezervace přidaná po 15:00 se pošle zaměstnanci samostatně hned; v příštím denním přehledu se už neopakuje. Využijí se uložená hlavní i doplňková čísla zaměstnance. Při chybě odeslání zůstane rezervace uložená a dispečink zobrazí varování.

Při zrušení zítřejší rezervace po 15:00 dostane její řidič SMS; při přesunu dostanou SMS původní i nový řidič. Stejně jako u přehledu musí mít zapnuté SMS notifikace a platné číslo.

Naplánované odeslání vyžaduje, aby dispečink spolehlivě běžel v 15:00 Europe/Prague. Služba, která může v tuto dobu usnout, nezaručuje včasný denní přehled; použijte vždy aktivní instanci nebo spolehlivý externí plánovač. Pokud SMS Connect omezuje zdrojové IP adresy, povolte odchozí adresu služby dispečinku.

Přijetí zprávy bránou ještě nepotvrzuje doručení do telefonu. Chyby denního přehledu se zapisují do logu serveru; po pokusu o odeslání se přehled automaticky neopakuje, aby nevznikaly duplicitní SMS. Nedostupný seznam zaměstnanců se naopak zkouší načíst znovu po pěti minutách.

Okamžité jízdy nejsou součástí tohoto kalendáře. Pokud stejný řidič vyřizuje i okamžité jízdy, musí při jejich přijímání ručně respektovat plánované rezervace. Neměňte nastavení stávající domény `app.taxikoblizek.cz`.

## Nasazení na Render

1. Přidejte všechny soubory projektu do Gitu a odešlete commit na GitHub. Render čte soubory z vybrané větve, ne z místní složky.
2. Na Renderu vyberte **New → Web Service** (ne **Static Site**), připojte repozitář a vyberte větev s kódem.
3. Nastavte **Runtime** na `Node`, **Root Directory** nechte prázdné, **Build Command** nastavte na `npm install`, **Start Command** na `npm start` a **Health Check Path** na `/healthz`.
4. V **Environment** přidejte `TAXI_DRIVER1_CODE` pro `ridic1`, `TAXI_DRIVER2_CODE` pro `ridic2` a `TAXI_OWNER_CODE` pro `majitel`. Každý kód vygenerujte samostatně příkazem `node -p "require('node:crypto').randomBytes(24).toString('base64url')"`. Kódy patří pouze do proměnných prostředí na Renderu, ne do repozitáře. Server je nevypisuje do logů. `PORT` a `RENDER_EXTERNAL_URL` dodává Render automaticky.
5. Nasaďte službu a otevřete její HTTPS adresu `*.onrender.com`. Pro tento postup použijte výchozí adresu Renderu, nikoli vlastní doménu. Po restartu se uživatelé přihlásí znovu stejnými kódy.

**SQLite na Renderu:** Bez trvalého disku jsou účty řidičů, rezervace a směny po restartu nebo novém nasazení ztraceny. To je vhodné jen pro demo. Pro uchování testovacích dat připojte [trvalý disk](https://render.com/docs/disks) k placené službě, např. s cestou `/var/data`, a nastavte `TAXI_DATA_DIR` přesně na tutéž cestu. Volitelné `TAXI_PUBLIC_URL` povolí další HTTPS adresu až po jejím připojení k této službě.

## Struktura

| Umístění | Obsah |
|---|---|
| [`public`](./public) | České webové rozhraní a styly |
| [`src/server.js`](./src/server.js) | HTTP server, API, validace a řízení přístupu |
| [`src/store.js`](./src/store.js) | Schéma SQLite a ukládání rezervací a směn |
| [`test`](./test) | Integrační testy HTTP API a ukládání dat |
| `data` | Databáze; složka vznikne při prvním spuštění |

Testy spustíte příkazem `npm.cmd test`.

Plánované rezervace podporují platbu ve vozidle; online platby, automatické notifikace, historie rezervací v zákaznickém účtu a samoobslužné storno zatím nejsou propojené. Před ostrým provozem ověřte trvalé úložiště, provozní proces a práci s osobními údaji.
