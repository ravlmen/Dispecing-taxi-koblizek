# Taxi dispečink

Zkušební web pro objednávání jízd a plánování směn. Používá **Node.js 24** a vestavěné SQLite, takže není potřeba spouštět databázový server.

## Spuštění ve Windows

```powershell
npm.cmd ci
npm.cmd start
```

Otevřete přesně adresu [http://127.0.0.1:3000](http://127.0.0.1:3000). Pokud je port obsazený, nastavte například `$env:PORT = '3001'` před spuštěním a použijte adresu vypsanou v terminálu.

1. Na kartě **Majitel** se přihlaste jako `majitel` a založte účet řidiči. Vygenerovaný kód se zobrazí jen po založení; předejte ho řidiči soukromě. V kalendáři směn v části **Provozuschopnost vozidel a starší směny** přidejte vozidla a přiřaďte jim řidiče. Při propojení s hlavní aplikací se vozidla a přiřazení spravují v části **Zaměstnanci a vozidla**.
2. Na kartě **Řidiči** se přihlaste novým účtem nebo použijte `ridic1` či `ridic2`. Odešlete žádost o směnu nebo změnu dostupnosti. Majitel ji v kalendáři směn schválí, pokud je dostatek povolených provozuschopných vozidel, nebo zamítne. Teprve schválená směna umožní rezervace. Majitel může směnu zadat i přímo.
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

Výchozí oblast určí kratší silniční vzdálenost ze základny k nástupnímu místu; cíl jízdy oblast nemění. Při shodě vyhrávají Třebechovice. Majitel může v dispečinku v části **Oblasti** upravit hranice obou oblastí na mapě: pokud bod patří právě jedné oblasti, použije se tato oblast; při překryvu nebo mimo obě hranice nadále rozhoduje kratší silniční vzdálenost. Hranice proto nezakazují jízdy mimo zakreslené území. Stejné pravidlo používá webová rezervace, plánování aplikace, automatický návrh telefonické rezervace a nové okamžité jízdy. Webový limit 15 km se nemění. Ručně zadané časy bez automatického návrhu oblast nekontrolují. Změna mapy nepřepisuje již uložené rezervace ani okamžité jízdy.

U zákaznické aplikace se pro obě základny vypočte celý blok a dispečink v okamžiku zápisu atomicky vybere oprávněného řidiče s celou směnou bez kolize, podle uloženého pořadí. Řidič s povolenými oběma oblastmi vždy vyjíždí a vrací se do své vlastní základny. Oblast může majitel při ručním přidělení překročit, kontrolu směny a kolize nikoli. Cena zákazníka zůstává podle nabídky, nikoli podle dodatečné změny základny řidiče.

U telefonické rezervace vyberte řidiče, obě adresy z Mapy.com a čas vyzvednutí. Automatický návrh používá chráněné propojení s hlavní aplikací (`POST /api/dispatch-staff/route-plan`), odhadne výjezd a návrat a vyplní celý blok obsazení. Řidiči se u automatického návrhu kontroluje povolená oblast znovu i při uložení; majitel může oblast ručně překročit. Volitelná rezerva 0–180 minut se přidá před vyzvednutí a znovu za návrat. Ruční úpravy časů automatické obnovení nepřepisuje; nový návrh lze přijmout tlačítkem. Přijatý nezměněný návrh ukládá i příjezd do cíle a výpočty pro obě základny pro případ přesunu na jiného řidiče. Ručně upravený blok se při přesunu zachová. Pokud výpočet selže, zobrazí se chyba a lze zadat celý blok ručně. Telefonická objednávka nadále používá taxametr, není omezena zákaznickým předstihem 120 minut a nezahajuje online platbu.

Trasy počítá Mapy.com. Budoucí datum se používá pro časová omezení trasy; nejde o předpověď budoucích kolon. Nový formát integrace předává `areaId` a `routePlans` pro obě základny (`trebechovice`, `pohori`). Starší integrační volání bez těchto údajů zachovávají původní blok a chování kvůli postupnému nasazení.

V části **Řidiči → Zadávání směn** vyberte den a režim dostupnosti. Odesláním vznikne žádost; její stav se zobrazí u dne a čekající žádost lze stáhnout. Původní schválené směny zůstávají platné až do rozhodnutí majitele. Nová žádost o stejný den nahradí předchozí čekající žádost. Pro jednotlivou směnu přes půlnoc je samostatný formulář; také zrušení existující směny vyžaduje schválení. Schválení změny neprojde, pokud by přidělená rezervace přišla o pokrytí. Pokud se směny od podání změnily, je nutné žádost podat znovu. U dnešního dne se schválení týká pouze zbývajícího času.

Ve stejném přehledu i v okně pro zadání směny řidič vidí barevný rozpis povolených aut a aut, na kterých mají kolegové směnu: zeleně volné časy, modře schválené vlastní směny, oranžově směny kolegů, červeně čekající žádosti a fialově rozpracovaný výběr. Auta mimo provoz mají vlastní červené označení. Časové rozsahy jsou vztažené k vybranému dni; šipka označuje pokračování směny přes půlnoc a při podzimní změně času se rozlišuje letní a zimní čas. Auta, která řidič nemá povolená a na kterých nikdo nemá směnu, se nezobrazují. Barvy doplňuje text. Výběr auta v aplikaci je zvlášť označen „Právě vybráno“ a týká se aktuálního okamžiku, ne vybraného dne. Rozpis směn je pouze orientační plán, nikoli závazné rozdělení aut; při schválení nebo výměně se může změnit. Volné časy zohledňují i vlastní směny a neurčená auta starších směn. Čekající žádosti kapacitu neblokují.

V záložce **Zadávání směn** zobrazuje kalendář pod každým dnem povolená auta a auta s plánovanými směnami kolegů. Každé auto a každá směna mají vlastní barevně odlišený řádek; řidič tak vidí i volné dny a návaznost směn. Po výběru dne může kliknout na několik volných časů: každý se objeví jako samostatný upravitelný řádek „Od–Do“. Tlačítkem **Přidat vybrané úseky do žádosti** zařadí všechny řádky daného dne do společného návrhu. Kliknutím na fialový rozpracovaný úsek v kalendáři může jeho čas upravit nebo jej odebrat z návrhu. Stejně může přidat úseky z dalších dnů a pod kalendářem je odeslat jednou žádostí; majitel schvaluje nebo zamítá celou skupinu najednou. Rozpracované úseky jsou fialové, čekající na schválení červené a schválené směny modré. Dostupnost každého úseku se ověří při odeslání a pokrytí všech směn znovu při schválení. Žádost nerezervuje konkrétní auto. Na úzké obrazovce se dny řadí pod sebe. Přehledy rezervací a majitele zůstávají oddělené.

Nad podrobným rozpisem je měsíční kalendář se značkami schválených vlastních směn. Po výběru dne lze otevřít jeho úpravu a zvolit **Kopírovat směny do dalších dnů**. Kopíruje se čekající denní dostupnost, jinak uložená dostupnost či schválené směny; pokud žádné nejsou, vezmou se čekající žádosti o směny. Pro cílové dny vzniknou žádosti o nahrazení dostupnosti a nahradí případné starší čekající denní žádosti. Schválené směny se změní až po schválení majitelem; rezervace se nekopírují.

Po otevření dne lze u zeleného volného času zvolit **Vybrat tento čas**. Každý výběr přidá do formuláře další řádek s časy **Od–Do**; řádek lze upravit nebo odebrat. Čas lze zkrátit, nikoli protáhnout mimo vybraný interval; `00:00` znamená konec dne. Po přidání úseků daného dne do žádosti lze pokračovat dalšími dny. Odeslaná skupina směn nepřepisuje dosavadní směny ani denní dostupnost; mezitím se plán může změnit a majitel při schvalování znovu ověří pokrytí celé skupiny.

Pod rozpisem aut řidič vidí i směny a čekající žádosti kolegů podle svých povolených oblastí. Oblasti vycházejí z aktuálních oprávnění kolegů, nikoli ze skutečné polohy nebo zvláštní oblasti přiřazené směně. Bez povolené oblasti zůstává rozpis aut dostupný, ale oblastní přehled se nezobrazuje.

Při schválení žádosti systém automaticky plánuje provozuschopná auta povolená jednotlivým řidičům a může změnit plánované auto směn. Překrývající se starší směny téhož řidiče potřebují jen jedno auto; při souběhu různých řidičů musí mít každý dostupný vlastní vůz. Nevybrané provizorně plánované auto nebrání změně oprávnění, ale skutečně používané auto a rozjeté jízdy zůstávají chráněné. Plán zatím hledá jedno auto na celý souvislý úsek směny, takže může odmítnout pokrytí vyžadující výměnu auta uprostřed směny. Čekající žádosti kapacitu neblokují. Přímo zadávaná nebo upravovaná směna nadále používá vozidlo vybrané majitelem. Odstavené auto nelze vybrat a jeho směny nepřijímají nové rezervace; již přidělené rezervace zůstávají uložené a majitel je musí vyřešit. Změny oprávnění či odstranění vozidla, které by poškodily budoucí směny, jsou zablokované.

V části **Majitel → Přidělení aut** lze zaškrtat povolená vozidla pro všechny řidiče a uložit změny najednou, včetně vzájemné výměny bez mezistavu. Před uložením systém ověří pokrytí všech schválených směn; pokud se nepodaří pokrytí naplánovat, označí řidiče a čas dotčené směny a neuloží žádnou změnu. Pokud se směny překrývají, musí mít jednotliví řidiči povolená dostatečně různá provozuschopná auta; samotný počet aut v parku nestačí. Změní-li někdo mezitím přiřazení nebo stav vozidel, je třeba přehled obnovit.

V propojené řidičské aplikaci řidič vybírá své skutečně používané auto z aut, která mu majitel povolil. Povolení právě vybraného auta nelze odebrat, dokud je řidič v aplikaci neuvolní. Pro výměnu skutečně používaných aut první řidič auto uvolní, druhý je vybere a první následně vybere druhé auto. Jedno vozidlo nemohou současně používat dva řidiči; během nabídnuté nebo probíhající jízdy jej nelze změnit ani uvolnit. Při odhlášení se nepoužívané auto uvolní; při probíhající jízdě zůstává obsazené. Bez auta řidič nedostává nové okamžité jízdy. Výběr je závislý na dostupném propojení obou aplikací. Původní úprava jednotlivého zaměstnance nadále umožňuje přidání povoleného auta i při nesouvisející nepokryté směně.

Starší směny zůstávají po aktualizaci zachované, ale nemají uložené vozidlo. Majitel je přiřadí úpravou jednotlivých směn; než jsou přiřazeny, brání schválení souběžných nových směn. Při propojení musí všechny změny zaměstnanců a vozidel procházet dispečinkem s nastaveným `TAXI_STAFF_KEY`; přímé úpravy databáze nebo obejití tohoto propojení nelze synchronizovat.

Kalendáře používají přehled **Měsíc / Týden / Den**. O jedno období se posunete šipkami nebo tažením přímo přes kalendář: doleva na další, doprava na předchozí. Svislé posouvání stránky zůstává dostupné. Tlačítko **Dnes** vrátí aktuální datum. V kalendáři směn zelená značí směnu, červená výslovně zadanou celodenní nedostupnost a šedá den bez směny. V majitelském účtu je kalendář směn oddělený od rezervací; řidič ve svém kalendáři jízd vidí jen vlastní směny a rezervace. Kliknutí na den zobrazí podrobnosti. Řidič může z přehledu upravit dostupnost. Telefonickou rezervaci může řidič i majitel zapsat ve formuláři pod kalendářem; čas a ostatní údaje vyplní jako dosud. Kontrola směny a překryvů zůstává stejná.

V **Kalendáři rezervací** majitele má každý den s jízdou žluté zvýraznění a odznak s počtem vyzvednutí. Počet zahrnuje nezrušené rezervace z aplikace (včetně DEMO), webu, telefonu i rezervačního kalendáře, přidělené i nepřiřazené, podle filtrů řidiče a zdroje. Po kliknutí na den se pod kalendářem rozbalí časová osa a seznam rezervací se jménem řidiče nebo označením „Nepřiřazeno“. Počty a měsíční náhledy se řídí datem vyzvednutí v českém časovém pásmu; časová osa navíc ukazuje přesahy obsazení přes půlnoc.

Řidič má nahoře dvě volby: **Přehled jízd v kalendáři** otevře časový rozpis a telefonické objednávky, **Zadávání směn** zobrazí vlastní směny a po kliknutí na dnešní nebo budoucí den otevře úpravu dostupnosti. Vybrané datum při přepnutí zůstává stejné.

V editoru dne lze zvolit **Kopírovat směny do dalších dnů**, zadat období až 31 dnů a odškrtnout dny, které se nemají měnit. Kopíruje se odeslaný nebo schválený režim a místní časy, nikoli rezervace. Pro každý den vznikne samostatná žádost; původní směny se změní až po schválení. Neplatné časy při změně letního času se přeskočí a zobrazí se důvod.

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

### Finanční přehled majitele

Sekce **Tržby řidičů** nabízí denní, týdenní, měsíční a vlastní období.
Majitel vidí souhrn podle řidiče i detail dokončených jízd, rozdělení hotovosti,
GP webpay, kreditu a kombinovaných plateb, storna, refundace, opravy, odevzdanou
hotovost a zbývající částku. Lze evidovat předání hotovosti a nastavit odměnu
procentem z tržby nebo pevnou částkou za dokončenou jízdu. Nastavení odměny
nezpracovává žádnou výplatu. Řidič má v dispečinku vlastní přehled pouze svých
jízd a nevidí nastavení ani úplné přehledy ostatních řidičů. CSV a PDF exportují
pouze zvolenou evidenci období.

V části **Majitel → Dárkové poukazy** je jednoduchý přehled všech poukazů: každý má vlastní řádek s číslem, skutečným datem vydání a údajem, zda byl uplatněn jako kredit. Čekající nákup je označen jako nevydaný; neúplná nebo rozporná historie uplatnění je označena jako nedostupná. Připsání kreditu neznamená jeho následné vyčerpání.

V účtu **Majitel** otevřete **Finanční přehled**. Souhrn a podsekce **Peněženky**, **Poukazy**, **Platby** a **Transakce** načítají aktuální záznamy z databáze hlavní aplikace. Filtry umožňují omezit období, zákazníka, typ a stav; aktuální přehled lze stáhnout jako CSV. Peněženkové zůstatky, rezervace a spotřebovaný kredit se zobrazují odděleně od skutečně přijatých hotovostních a kartových plateb a od dosud neuplatněných poukazů. Ve stejné sekci lze upravovat částky nabízené jako předvolby nákupu poukazů; web a zákaznická aplikace je načítají z hlavní aplikace.

Přehled poukazů filtruje načtený úplný seznam podle data vystavení (`issuedAt`, případně `purchasedAt`, nakonec `createdAt`), zvlášť podle data uplatnění, typu, stavu a kódu či údajů osob. Filtr uplatnění vybírá poukazy s alespoň jedním odpovídajícím uplatněním; jejich historie a export pak obsahují všechna jejich uplatnění. Souhrn vychází z takto vybraných záznamů, nezahrnuje čekající nákupy a při neúplných nebo nejednoznačných údajích uvádí „Nedostupné“. Neověřená vydaná placená položka znamená nedostupný počet prodaných, ne odhad prodeje podle `paymentId`. Stav „Uplatněný“ neznamená vyčerpaný kredit. Hlavní souhrn nad záložkami je celkový, nikoli filtrovaný. Údaje o připsání jsou historické pohyby, nikoli aktuální zůstatky. Zůstatky kreditu u poukazů a jejich rozpad zahrnují rezervace; jednotlivé rezervace včetně uvolněných jsou v detailu poukazu.

U dostupného PDF poukazu lze opakovaně stáhnout také **JPG**. Obrázek vzniká v prohlížeči ze stejného PDF a nevytváří další poukaz. Obsahuje celý platný kód a QR kód: zveřejnění na sociálních sítích může komukoli umožnit poukaz uplatnit.

CSV jsou samostatné výpisy aktuální záložky. Zdrojem skutečných plateb a refundací je záložka **Platby**. CSV poukazů navíc uvádí `confirmedPaidCzk`, `bonusCzk`, `paymentId` a storno/refundační údaje **jen na řádku `voucher`**. Potvrzená platba je odkazem na stejnou platbu v Platbách, nikoli další příjem. Důvod, datum a stav požadované refundace se přebírají z `metadata.cancellation`; `manual_required` a `refundAmountCzk` označují samostatně požadované vrácení, nikoli uskutečněnou refundaci. CSV má oddělené řádky `voucher`, `redemption` a `allocation`; čerpání, zůstatek a rezervace na `voucher` jsou souhrn, na `redemption` detail a nesmějí se sčítat mezi typy. Částka rezervace je podklad detailu čerpání, nikoli další čerpání nebo příjem. Prázdné pole znamená nedostupný nebo pro typ řádku nepoužitelný údaj, nikoliv nulu. Posouzení účetního a daňového zařazení zůstává na účetní.

Bezplatný aktivní poukaz lze po zadání a potvrzení e-mailu odeslat z přehledu poukazů. U ověřeně placeného aktivního poukazu s doloženou prázdnou historií uplatnění lze zadat důvod storna a výslovně potvrdit, že refundace dosud neproběhla. **Storno žádnou platbu nevrací:** refundaci je nutné provést samostatně; odeslání e-mailové službě není potvrzením doručení. Backend znovu ověřuje stav poukazu.

Tlačítko **Opravit doručovací adresu** u aktivního bezplatného poukazu předvyplní `deliveryPendingRecipientEmail ?? deliveryRecipientEmail`, vyžádá novou adresu, poznámku k ověření a potvrzení. Volá owner-only `PUT /api/dispatch-staff/financial/vouchers/:id/delivery-recipient` s `{email,verificationNote}`. Jen po `changed:true` a `needsResend:true` nabídne samostatně potvrzené `POST /:id/resend` původního poukazu. Samostatné tlačítko **Znovu odeslat původní poukaz na …** zůstává dostupné i po odmítnutí okamžitého odeslání nebo změně beze změny adresy; používá jen doloženou čekající adresu nebo adresu posledního pokusu. Během `sending` je oprava a znovuodeslání zakázáno; backend navíc kontroluje expiraci a souběh (409). Uložení adresy samo nepotvrzuje odeslání ani doručení. `deliveryPendingRecipientEmail`, `deliveryRecipientEmail` a `deliveryNeedsResend` se zobrazují zvlášť; původní stav doručení patří původnímu snapshotu adresy, nikoli novému cíli.

Historie otevřená z peněženky po načtení vybírá jen přesnou normalizovanou telefonní identitu (ignoruje formátovací mezery, závorky a pomlčky), nikoli shodu podřetězce. Bez jednoznačné identity je nedostupná. Selhání načtení propojených poukazů zobrazí výslovné upozornění a ponechá peněženky funkční.

U registrovaného uplatnitele API používá telefon jako primární klíč účtu (`customerId`); nejde o další nezávislé ID. `customerName` a `customerEmail` pocházejí z registrovaného účtu s fallbackem na jízdu, takže hledání funguje i bez uskutečněné jízdy. `transactionId` odkazuje na konkrétní záznam `wallet_ledger`; `bonusCzk` se zobrazuje a sčítá pouze tehdy, je-li doložený původ. Chybějící čerpání ani bonus se nedopočítávají z nominální hodnoty.

Pro plnou integraci musí `GET /api/dispatch-staff/financial/vouchers` vrátit úplné pole `vouchers`; každý poukaz má mít `id`, `code`, `createdAt`, `expiresAt`, `state`, `valueCzk`, `remainingCzk`, `paymentId`, `paymentVerified`, `paidCzk`, zdroj `metadata.source` a úplné pole `redemptions`. Uplatnění obsahuje `customerPhone` se stejnou kanonickou hodnotou jako v `GET /api/dispatch-staff/financial/wallets`, `redeemedAt`, `amountCzk` (celkem připsáno včetně případného bonusu), volitelně `customerName`. API může navíc vracet `customerId` na obou stranách pro stabilní propojení a `bonusCzk`, `transactionId`, `customerEmail` u uplatnění; chybějící údaje jsou nedostupné. Poukaz i uplatnění mohou obsahovat `consumptionCzk`, `remainingCreditCzk`, `reservedCreditCzk`: nezáporná celá čísla v Kč, nebo `null`, pokud historický údaj není doložen. `remainingCreditCzk` zahrnuje rezervace, `reservedCreditCzk` je jeho část. `redemptions[].allocations` obsahuje `{ voucherId, reservationId, rideId, status, amountCzk, createdAt, settledAt }`, včetně uvolněných rezervací. Neznámá historie se neposílá jako prázdné pole. Párování používá shodné ID, a pokud není k dispozici na obou stranách, přesnou shodu kanonického telefonu z API; duplicitní klíče a neúplná historie se označí jako nedostupné. Telefon není trvalé ID: pro zachování propojení i po změně čísla je nutné doplnit stabilní `customerId` a historické vazby na backendu. Jméno ani e-mail se pro párování nepoužívají.

Peněženky zobrazují API pole `voucherTrackedConsumptionCzk`, `voucherTrackedRemainingCzk`, `voucherUnattributedBalanceCzk`, `voucherPaidRemainingCzk`, `voucherFreeRemainingCzk`, `voucherBonusRemainingCzk` a `voucherUnknownRemainingCzk`, dále `rideCreditConsumedCzk` (všechny složky), `voucherRideConsumedCzk` (poukazová složka) a `voucherUnattributedConsumptionCzk` (její nedoložená část). Zůstatkové položky zahrnují rezervace; historický nepřiřazený zůstatek je samostatný a nesmí se přičítat podruhé. Pole `totalPaidTopupCzk` označuje „Prokazatelně připsaná peněžní dobití před vratkami“: součet dobití spárovaných s ověřenými platbami před odečtením refundací, nikoli aktuální zůstatek. Pokud některé historické dobití nelze ověřit, API vrátí `null` a UI zobrazí „Nedostupné“. Export a souhrny předpokládají úplné seznamy bez stránkování. Dispečink účetní položky jen čte, nedoplňuje historická data ani nepřepočítává pravidla bonusů.

Ruční vrácení kreditu nejprve rezervujte v dispečinku, proveďte v GP webpay a následně potvrďte referencí skutečně provedeného vrácení. Refundaci jízdy přes GP webpay proveďte nejdříve ručně v platební bráně a až poté ji zaevidujte v dispečinku; evidence sama žádnou platbu ani refundaci neodesílá. K zobrazení finanční administrace je potřeba stávající propojení obou služeb: stejný tajný `TAXI_STAFF_KEY` na obou a `TAXI_STAFF_URL` na dispečinku. Nové proměnné prostředí nejsou potřeba.

### Evidence EET

Majitel vidí stav a pokusy o odeslání na kartě **Evidence EET**. Při otevřeném
majitelském dispečinku se stav kontroluje každých 30 sekund a chyby se zobrazí
i mimo kartu. Při závažné chybě aplikace zkouší také push oznámení řidičského
účtu majitele, nejvýše jednou za hodinu; vyžaduje funkční push službu a přihlášené
zařízení a doručení není zaručeno. Stav posledního pokusu je v přehledu EET.
Nové nezařazené platby aplikace zkouší obnovit z trvalého deníku; starší chyby
bez tohoto deníku vyžadují ruční kontrolu. Po 48 hodinách pokračuje opakování
dočasných chyb a dispečink zobrazí upozornění; trvalé chyby vyžadují kontrolu.
Při výpadku všech úložišť chyb
je upozornění pouze v paměti aplikace do restartu a je nutné prověřit její logy.
V **Evidence EET** lze u původní tržby potvrdit již provedenou hotovostní
refundaci nebo jinou opravu. Vrácení se zadává záporně, kladná oprava může
vrátit pouze dřívější snížení. Uveďte skutečný čas, důvod a jednoznačnou
referenci; stejnou skutečnou událost vždy označte stejnou referencí. Součet
oprav nesmí překročit původní tržbu. Evidence žádné peníze nevrací.

Při potvrzení skutečné refundace GP webpay zadejte také datum a čas jejího
provedení: pro zachycenou původní tržbu se následně vytvoří opravná EET
událost. Bez času se záznam refundace nezablokuje, ale oprava EET čeká a
zobrazí upozornění; čas lze doplnit opakovaným potvrzením nebo ruční opravou
se stejnou referencí. Stávající proces refundace podporuje jednu úplnou nebo
částečnou zaznamenanou refundaci jízdy. Evidence zůstává vypnutá do schválení.
Pro propojení se používají stávající `TAXI_STAFF_URL` a `TAXI_STAFF_KEY`.
Zapnutí evidence a právní rozsah podléhají samostatnému schválení.

### SMS upozornění rezervací a směn

SMS odesílá přímo server dispečinku přes SMS Connect na SMSbrána.cz, nikoli prohlížeč ani hlavní aplikace. Na dispečinku nastavte `SMSBRANA_LOGIN` a `SMSBRANA_PASSWORD`; volitelně lze nastavit `SMSBRANA_SENDER_ID`. Pro zaměstnanecká čísla musí být zároveň na obou službách nastavené stejné `TAXI_STAFF_KEY` a na dispečinku `TAXI_STAFF_URL` podle předchozího postupu. Hlavní aplikace poskytuje čísla jen přes interní endpoint chráněný tímto klíčem; běžné rozhraní je nezpřístupňuje.

Automatické Node testy a `NODE_ENV=test` vyžadují simulovaný SMS transport a používají adresu `.invalid`, nikoli skutečnou bránu. Bez simulace odeslání selže; běžné provozní odesílání mimo testovací režim zůstává beze změny. Pro lokální vývoj nepoužívejte produkční přístupové údaje SMSbrány.

Každá nová skutečná rezervace odešle dispečerovi SMS na `777182346` s datem, časem a trasou. DEMO rezervace se neposílají. Každý den v 15:00 pražského času dostane zaměstnanec, který má zapnuté SMS notifikace a uložené telefonní číslo, přehled pouze svých přiřazených rezervací na následující den. Rezervace přidaná po 15:00 se pošle zaměstnanci samostatně hned; v příštím denním přehledu se už neopakuje. Využijí se uložená hlavní i doplňková čísla zaměstnance. Při chybě odeslání zůstane rezervace uložená a dispečink zobrazí varování.

Při odeslání žádosti o směnu, změnu dostupnosti nebo zrušení směny se na stejné číslo odešle SMS se jménem a termínem. Při kopírování do více dnů se odešle jedna souhrnná SMS. Pokud odeslání selže, žádost zůstane uložená a zaměstnanec uvidí upozornění. Směny zadané přímo majitelem SMS neodesílají.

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

## Zálohování

Dispečink má vlastní databázi `taxi.sqlite` a svůj samostatný plánovač
zašifrovaných hodinových záloh. Zálohování je vypnuté, dokud není nastaveno
`BACKUP_ENABLED=true` a všechna úložištní a e-mailová nastavení. Na Renderu musí
`TAXI_DATA_DIR` ukazovat přímo na připojený disk; zálohování výchozí cesty
`data` mimo mount nechrání data před ztrátou při redeployi.

Úplný seznam proměnných, způsob obnovy a postup sladění s databází aplikace je
v [dokumentaci záloh v repozitáři aplikace](https://github.com/ravlmen/taxi-app/blob/main/DATABASE_BACKUPS.md).
Neobnovujte jen jednu databázi, pokud je potřeba zachovat propojení rezervací a jízd.

## Struktura

| Umístění | Obsah |
|---|---|
| [`public`](./public) | České webové rozhraní a styly |
| [`src/server.js`](./src/server.js) | HTTP server, API, validace a řízení přístupu |
| [`src/store.js`](./src/store.js) | Schéma SQLite a ukládání rezervací a směn |
| [`test`](./test) | Integrační testy HTTP API a ukládání dat |
| `data` | Databáze; složka vznikne při prvním spuštění |

Testy spustíte příkazem `npm.cmd test`.

Před ostrým provozem ověřte trvalé úložiště, provozní proces a práci s osobními údaji.
