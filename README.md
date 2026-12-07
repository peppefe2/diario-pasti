# Diario pasti

Diario alimentare personale che gira nel browser del telefono (PWA). Dici o scrivi cosa hai mangiato, l'app trova gli alimenti nei database pubblici e tu confermi prima di salvare. Costa zero: hosting su GitHub Pages, dati da Open Food Facts e CIQUAL, interpretazione del testo con il piano gratuito dell'API Gemini.

## Installazione su Android

1. Apri l'indirizzo GitHub Pages del repository con Chrome.
2. Menu ⋮ → "Aggiungi a schermata Home" (o "Installa app").
3. Apri l'app dall'icona, vai in **Impostazioni** e incolla una chiave Gemini creata su [aistudio.google.com/apikey](https://aistudio.google.com/apikey). Non collegare un account di fatturazione: senza, a quota finita Gemini risponde con un errore e non addebita niente.
4. "Salva e verifica" sceglie da solo il modello Flash più recente disponibile per la tua chiave. Puoi cambiarlo dal menu.

Barcode, ricerca manuale e catalogo funzionano anche senza chiave. Servono la chiave solo l'interpretazione di frasi e voce e la lettura delle etichette.

## Come registra un pasto

Esempio: "a pranzo 80 g di spaghetti, uno yogurt Fage 0% e una carbonara al ristorante".

1. **Gemini interpreta la frase** e restituisce alimenti, quantità e pasto. Non scrive valori nutrizionali.
2. **Ogni alimento riceve dei candidati.** I prodotti di marca vengono cercati su Open Food Facts scaricando la lista dei prodotti della marca venduti in Italia (tenuta in cache 30 giorni, quindi la seconda volta non parte nessuna richiesta). Gli alimenti generici vengono cercati nella tabella CIQUAL salvata dentro l'app. I piatti composti vengono scomposti in ingredienti con i grammi. I prodotti che hai già confermato arrivano dal tuo catalogo.
3. **Una seconda chiamata a Gemini sceglie il candidato giusto** per ciascun alimento (variante, crudo o cotto, 0% o intero). Solo se nessun candidato è plausibile usa una stima, segnata come "Stima LLM".
4. **Confermi tu.** Ogni voce mostra la fonte, i grammi modificabili e un avviso quando i dati non tornano: le kcal vengono confrontate con 4×proteine + 4×carboidrati + 9×grassi + 2×fibre. Su Open Food Facts capitano schede di pasta secca con i valori da cotta, ed è lì che serve l'avviso.

"Un vasetto", "una confezione" e "due pezzi" diventano grammi usando porzione e peso netto del prodotto scelto, quando Open Food Facts li ha.

Gli altri modi di inserire:

- **Barcode**: fotocamera con il lettore integrato in Chrome. Cerca prima nel catalogo, poi su Open Food Facts.
- **Foto etichetta**: per i prodotti assenti su Open Food Facts o con dati incompleti. Gemini trascrive la tabella nutrizionale, tu controlli i numeri, il prodotto finisce nel catalogo.
- **Cerca**: ricerca manuale in catalogo, CIQUAL e Open Food Facts.
- **Come ieri**: copia lo stesso pasto dal giorno prima.

## Importare lo storico da FatSecret

1. Nell'app FatSecret apri il Diario, scorri fino all'icona di esportazione, scegli il periodo, il report dettagliato e il formato CSV.
2. Salva il file sul telefono.
3. Nel diario: Impostazioni → "Importa da FatSecret (CSV)". Vedi un'anteprima con giorni, voci e kcal totali prima di confermare.

Il file viene letto solo sul telefono. FatSecret esporta i totali di ogni alimento e la porzione ("125 g", "2 fette (28 g)", "1 pizza, 330 g"): l'app ricava i valori per 100 g e i totali giornalieri restano identici a quelli di FatSecret. Se una porzione non è in grammi ("1 porzione"), la voce entra con i totali giusti e un avviso.

Funziona anche se il file è passato da un foglio di calcolo prima di arrivare sul telefono, cosa che succede spesso con WhatsApp o Drive: spazi iniziali tolti, virgole aggiunte in fondo alle righe, lettere accentate rovinate ("martedÃ¬") e decimali trasformati in interi ("0,054" che diventa 54). I valori impossibili vengono riconosciuti (grassi saturi più dei grassi totali, zuccheri più dei carboidrati, un nutriente più pesante della porzione) e corretti, e l'anteprima confronta kcal e macro con la riga "Totale" del file prima di importare. Ogni import riscrive per intero i giorni che il file copre, dall'inizio del periodo esportato all'ultimo giorno con dati: se in FatSecret hai corretto un pasto o cancellato un alimento, nel diario resta solo la versione nuova. Le voci inserite direttamente nell'app non vengono toccate, e i giorni dopo l'ultimo presente nel file nemmeno, così un export vecchio importato per sbaglio non cancella giorni registrati dopo. La sostituzione avviene in un'unica operazione: o va a buon fine tutta, o il diario resta com'era. Con l'opzione attiva, ogni alimento importato finisce anche nel catalogo con la sua porzione abituale, così poi lo riconosce a voce.

## Cosa salva e dove

Diario, catalogo, pesate e obiettivi stanno nel browser del telefono (IndexedDB). Nessun server, nessun account. Da Impostazioni esporti e reimporti tutto in JSON; la chiave Gemini non finisce mai nell'export. Esporta ogni tanto: se cancelli i dati di Chrome, il diario se ne va con loro.

Escono dal telefono solo: il testo dei pasti e le foto delle etichette verso Gemini, le ricerche di prodotti verso Open Food Facts. Il pulsante del microfono usa il riconoscimento vocale di Chrome, che manda l'audio ai server di Google; se preferisci, detta con la tastiera in modalità offline.

## Sicurezza

La pagina ha una Content Security Policy restrittiva: esegue solo i propri script, non accetta script iniettati e può collegarsi soltanto a Gemini e Open Food Facts. Anche un contenuto malevolo arrivato da un'API non potrebbe mandare dati altrove. I testi esterni (nomi di prodotti, risposte di Gemini) entrano nella pagina sempre come testo, mai come HTML, e i valori numerici fuori dai limiti fisici (oltre 950 kcal o 105 g di un nutriente per 100 g, che lasciano un 5% di margine per gli arrotondamenti, oppure oltre 5 kg per voce) vengono scartati.

L'app si rifiuta di funzionare dentro un iframe di un altro sito. Un file di import viene ricontrollato campo per campo: date, pasti e numeri non validi vengono scartati, i testi troncati, la chiave Gemini e le impostazioni sconosciute ignorate.

`security_check.py` ripete queste verifiche in un browser vero: XSS da dati di Open Food Facts, script iniettati, connessioni e beacon verso altri siti, iframe, chiave mai nell'URL, mai verso host diversi da Google e mai nell'export.

La chiave Gemini resta nel browser del telefono. Per ridurre il danno se dovesse uscire:

- nella Google Cloud Console limita la chiave alla sola "Generative Language API" e al sito `peppefe2.github.io/*`;
- non collegare un account di fatturazione al progetto della chiave;
- attiva la verifica in due passaggi su GitHub, perché chi controlla il repository controlla il codice dell'app.

Tutti i siti GitHub Pages di uno stesso account condividono l'origine `peppefe2.github.io` e quindi la memoria del browser: evita di pubblicare lì altri siti con codice di terzi.

## Fonti e licenze

- **Prodotti di marca**: [Open Food Facts](https://world.openfoodfacts.org), dati dei contributori sotto Open Database License (ODbL). Il catalogo personale resta sul telefono e non va pubblicato nel repository, altrimenti andrebbe rilasciato con la stessa licenza.
- **Alimenti generici**: [ANSES-CIQUAL](https://ciqual.anses.fr), Table de composition nutritionnelle des aliments Ciqual 2020, riusata secondo la Licence Ouverte. Il file `ciqual.json` (3.092 alimenti con kcal, proteine, carboidrati, grassi, fibre, zuccheri, saturi, sale) è generato dall'XML ufficiale con `ciqual_to_json.py`.
- **Gemini API**: per chi è nell'UE anche la quota gratuita segue le regole sui dati dei servizi a pagamento. I termini chiedono servizi a pagamento quando un'app viene messa a disposizione di utenti nell'UE: questo è un diario per uso personale, con la chiave di chi lo usa.
- **Codice**: licenza MIT (vedi `LICENSE`).

Non è uno strumento medico e non dà indicazioni mediche.

## Stato delle funzionalità

Fatte:

- inserimento a voce e scritto, barcode, foto etichetta, ricerca manuale
- catalogo personale con porzioni abituali e piatti salvati
- diario con totali per pasto e per giorno, modifica, "come ieri"
- obiettivi giornalieri di kcal e macro, con quanto manca
- grafico degli ultimi 14 giorni e medie settimanali
- registrazione del peso con andamento e variazione su 7 e 30 giorni
- fibre, zuccheri, grassi saturi e sale salvati per ogni voce e sommati nel diario
- import dello storico FatSecret dal CSV dettagliato, con catalogo

Da fare:


- **registrazione dal PC**: l'app si apre anche da un browser desktop, ma ogni dispositivo ha i suoi dati. Serve una sincronizzazione (per esempio un Gist privato con token personale). Nel frattempo si passa da export e import JSON.
- obiettivi e grafici anche per fibre, zuccheri, saturi e sale.

## Sviluppo

Nessuna build e nessuna sottocartella: HTML, CSS, moduli JavaScript e dati stanno tutti nella cartella principale, così si caricano su GitHub anche dal sito web.

```bash
python3 -m http.server 8000           # poi apri http://localhost:8000
npm i --no-save fake-indexeddb && node --test *.test.mjs
```

`pipeline.test.mjs` simula Gemini e Open Food Facts e verifica il percorso completo da frase a voci confermate, compresa la cache delle marche. `fatsecret.test.mjs` usa export FatSecret inventati, in italiano e in inglese. Nel repository non ci sono dati personali.
