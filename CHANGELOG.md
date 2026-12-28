# Cronologia versioni

## 0.4.1

- La versione è visibile in basso a destra e nelle Impostazioni.
- Gli arresti anomali vengono registrati in `crash.log`, nella cartella dei dati.
- Un errore dell'interfaccia mostra un messaggio con "Ricarica" invece di una finestra vuota.
- La console non mostra più i marcatori interni `[STEP:…]` durante i deploy.
- Ogni versione viene provata aprendo l'app vera su Windows e installando un APK su un Android emulato.

## 0.4.0

### Nuove funzioni
- **Gruppi di avvio**: più comandi, anche di progetti diversi, avviati in ordine aspettando una porta o la fine del comando precedente.
- **Diario attività**: commit e lavoro in sospeso in tutti i progetti, copiabili in Markdown.
- **Webhook & Mock**: endpoint locale che registra le richieste e risponde con regole configurabili; le richieste si rispediscono dal client HTTP.
- **Scorciatoia globale** (`Ctrl+Alt+D`) e **istanza unica**: riaprire DevBoard porta in primo piano la finestra già aperta.
- **Input ai processi** dalla console, per rispondere alle domande dei comandi.
- Conferma alla chiusura se ci sono processi attivi, che vengono poi fermati.

### Correzioni importanti
- **L'app desktop si chiudeva appena si lanciava uno script, un comando o un deploy** (dalla 0.1.0). Il difetto non esisteva nella modalità browser.
- **Sicurezza**: con `devboard-server` attivo, qualunque sito aperto nel browser poteva eseguire comandi sul PC e leggere token e `.env`. Ora sono accettate solo le pagine di DevBoard; nell'app desktop è attiva una Content Security Policy.
- **`.env`**: il salvataggio poteva alterare valori con virgolette, commenti a fine riga o chiavi private su più righe. Ora cambia solo le righe modificate.
- **Windows**: i comandi con virgolette venivano passati in modo errato a `cmd.exe`; l'output con lettere accentate poteva interrompersi.
- **Git**: file con spazi o accenti non si potevano mettere in stage; i commit con `|` nel titolo perdevano la data; un file nuovo scartato veniva cancellato per sempre (ora va nel Cestino).
- **Scratchpad**: cambiando modulo subito dopo aver scritto si perdevano le ultime parole.
- **Impostazioni** azzerate se il file proveniva da un'altra versione o era danneggiato.
- Possibile blocco dell'app elencando i task mentre se ne avviava uno.
- Menu a tendina illeggibili su Linux e macOS.

### Miglioramenti
- Font inclusi nell'app: nessuna richiesta a Google Fonts.
- Il Cleaner ignora le cartelle con file versionati in Git.
- Scansione dei progetti in parallelo e aggiornata quando si torna sulla finestra.
- Errori HTTP con la causa reale (es. "connection refused").
- Test automatici anche su Windows e macOS.

## 0.3.0
Schemi e metriche di progetto, grafo Git con commit e push, centro pull request, analisi dettagliata degli APK.

## 0.2.0
Git Inspector, Toolbox estesa (TOML, SQL, firma JWT, chmod), variabili HTTP, scansione porte, APK divisi, anteprima web via USB, console a colori. Correzioni per Windows in italiano.

## 0.1.0
Prima versione con i moduli di base.
