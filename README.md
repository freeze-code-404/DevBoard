# DevBoard

**La scrivania dello sviluppatore, in un'unica app desktop.** DevBoard mette insieme quello che di solito è sparso tra dieci finestre: i tuoi progetti e il loro stato Git, i processi e le porte occupate, i test su telefono Android, un client HTTP, i file `.env`, i comandi che non ricordi mai e una cassetta di attrezzi che funziona offline.

Non sostituisce l'IDE: lo affianca e lo apre. Funziona su **Windows** (piattaforma principale), **Linux** e **macOS**.

**Versione attuale: 0.4.1** · [Novità e cronologia versioni](CHANGELOG.md)

![Progetti: stato Git, note e script di avvio](docs/screenshots/progetti.png)

- [Cosa risolve](#cosa-risolve)
- [Installazione](#installazione)
- [Primi 5 minuti](#primi-5-minuti)
- [Guida alle funzioni](#guida-alle-funzioni)
- [Scorciatoie da tastiera](#scorciatoie-da-tastiera)
- [Dati e privacy](#dati-e-privacy)
- [Limiti noti](#limiti-noti)
- [Per chi sviluppa DevBoard](#per-chi-sviluppa-devboard)

---

## Cosa risolve

| Ti è mai capitato… | In DevBoard | Tasti |
|---|---|---|
| Riprendere un progetto dopo giorni e non ricordare dov'eri | [Progetti](#1-progetti) | `Ctrl+1` |
| `Address already in use` sulla porta 3000 | [Porte & Processi](#2-porte--processi) | `Ctrl+2` |
| Provare al volo un'app sul telefono | [Device Lab](#3-device-lab-android) | `Ctrl+3` |
| Incollare un token su un sito sconosciuto per decodificarlo | [Toolbox](#4-toolbox-offline) | `Ctrl+4` |
| Cercare per la centesima volta lo stesso comando `docker` | [Command Book](#5-command-book) | `Ctrl+5` |
| Fare una chiamata HTTP senza aprire un client da mezzo giga | [HTTP & Rete](#6-http--rete) | `Ctrl+6` |
| Capire cosa manda davvero un webhook | [Webhook & Mock](#webhook--mock) | `Ctrl+6` |
| Un'app che non parte per una variabile mancante | [.env Inspector](#7-env-inspector) | `Ctrl+7` |
| Perdere uno stack trace copiato dieci minuti fa | [Scratchpad & Appunti](#8-scratchpad--appunti) | `Ctrl+8` |
| Disco pieno di vecchi `node_modules` | [Cleaner & Docker](#9-cleaner--docker) | `Ctrl+9` |
| Aprire quattro terminali per avviare l'ambiente | [Gruppi di avvio](#gruppi-di-avvio) | `Ctrl+0` |
| "Cosa ho fatto ieri?" un minuto prima della riunione | [Diario attività](#diario-attività) | `Ctrl+0` |

---

## Installazione

### Con l'installer

Gli installer li costruisce GitHub Actions:

1. Nel repository apri **Actions → Build & Verify DevBoard → Run workflow**.
2. Al termine trovi in **Releases** una bozza con `.exe` / `.msi` (Windows), `.deb` / `.rpm` / `.AppImage` (Linux) e `.dmg` (macOS).

Gli installer non sono firmati: Windows SmartScreen e macOS mostrano un avviso al primo avvio.

> **Se DevBoard si chiude quando lanci un comando o installi un APK**, stai usando una versione precedente alla 0.4.0. La versione è scritta in basso a destra e nelle Impostazioni; se non la vedi, è una versione vecchia. Installa quella nuova sopra: dati e impostazioni restano.

### Dal codice sorgente

Servono [Node.js](https://nodejs.org) 20+ e [Rust](https://rustup.rs) stabile, più:

- **Windows**: Visual Studio Build Tools con "Sviluppo di applicazioni desktop con C++" (WebView2 è già incluso in Windows 10/11)
- **Linux**: `libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev patchelf`
- **macOS**: Xcode Command Line Tools

```bash
git clone https://github.com/freeze-code-404/DevBoard.git
cd DevBoard
npm install
npx tauri build
```

L'installer finisce in `target/release/bundle/`. Per provarla senza installare: `npx tauri dev`.

### Programmi facoltativi

DevBoard usa quelli che trova; senza, si disattiva solo la funzione collegata.

| Programma | Serve per | Windows | macOS | Linux (Debian/Ubuntu) |
|---|---|---|---|---|
| `git` | Stato, commit, grafo, diario | `winget install Git.Git` | incluso in Xcode CLT | `sudo apt install git` |
| `adb` | Device Lab | `winget install Google.PlatformTools` | `brew install --cask android-platform-tools` | `sudo apt install adb` |
| `gh` | Pull request | `winget install GitHub.cli` | `brew install gh` | `sudo apt install gh` |
| Docker | Monitor container | Docker Desktop | Docker Desktop | Docker Engine |

---

## Primi 5 minuti

1. **Indica dove tieni i progetti.** In *Progetti* premi l'icona della cartella con il `+` e scegli la cartella che li contiene (es. `C:\Users\tu\dev`). DevBoard elenca le sottocartelle dirette che riconosce come progetti; con `+` ne aggiungi uno singolo che sta altrove.
2. **Lancia uno script.** Apri un progetto e premi **Run** accanto a uno script rilevato: l'output appare nella console in basso.
3. **Crea un gruppo di avvio** (`Ctrl+0`) con i comandi che usi ogni mattina.
4. **Prova `Ctrl+K`**: da lì raggiungi ogni progetto, strumento e comando scrivendone il nome.
5. **Nascondi e richiama** DevBoard con `Ctrl+Alt+D` da qualunque programma.

---

## Guida alle funzioni

### 1. Progetti

L'elenco mostra per ogni progetto tecnologia, branch e numero di file modificati, e si aggiorna quando torni sulla finestra. Riconosce Rust, Node/TypeScript, Python, Go, Java, Android, Flutter, .NET, Tauri e Docker.

In alto: apri nell'**IDE**, nel **terminale** o nella **cartella**, vai ai suoi `.env`, installalo sul telefono, **fissalo** in cima. Sotto, quattro schede.

**Panoramica**
- **Dove avevo lasciato**: una nota per progetto, per riprendere il filo.
- **Link rapidi**: staging, documentazione, pannelli.
- **Script rilevati** da `package.json` (con il gestore giusto: npm, pnpm, yarn o bun), Cargo, Go, Gradle, Flutter e Makefile, più i **preset** che aggiungi tu.

**Schemi & Metriche**
- Diagramma dell'architettura ricavato dai file del progetto, copiabile in formato Mermaid.
- Righe di codice per linguaggio e cartella, commit delle ultime 12 settimane, contributori.

**Git, Commit & Push**
- **Grafo dei commit** con branch, tag e commit non ancora pushati; clic su un commit per file e diff.
- **Stage, unstage e scarto** dei singoli file con anteprima. I file nuovi scartati vanno nel **Cestino**; per quelli già tracciati lo scarto è definitivo e chiede conferma.
- **Commit** con prefissi Conventional Commits, **push** (anche `--force-with-lease`), fetch, pull solo fast-forward, stash, creazione e cambio branch.

**Pull Requests** (repository GitHub)
- Elenco, dettaglio con CI, commenti e diff; checkout locale, approvazione, merge, chiusura, creazione.
- Usa `gh` se hai fatto `gh auth login`, altrimenti un token GitHub impostabile nelle *Impostazioni*.

![Git: working tree, diff e grafo dei commit](docs/screenshots/git.png)

### 2. Porte & Processi

- Porte in ascolto con processo, PID, memoria e comando. Filtri per sviluppo, database, TCP e UDP (su macOS solo TCP).
- **Kill** con conferma. I processi di sistema sono protetti e non si possono terminare da qui.
- Da ogni porta: aprila nel client HTTP oppure rendila raggiungibile dal telefono via USB.
- CPU, RAM, disco e i processi che consumano più memoria.

### 3. Device Lab (Android)

Installa e prova app su un telefono collegato via USB.

**Preparare il telefono** (una volta sola): *Impostazioni → Informazioni sul telefono*, tocca sette volte **Numero build**; poi in *Opzioni sviluppatore* attiva **Debug USB**. Collega il cavo e accetta la richiesta sul telefono.

**Cosa puoi installare**: trascina il file o la cartella, oppure sfoglia.

| Contenuto | Cosa succede |
|---|---|
| `.apk` | Installazione diretta |
| `.apks`, `.xapk` o APK divisi | Installazione multipla |
| `.zip` | Estratto, poi installa l'APK o compila il progetto che contiene |
| Progetto **Gradle** o **Flutter** | Compilato (debug o release) e installato |
| Progetto **web** o cartella con `index.html` | Servito via USB e aperto nel browser del telefono |

Prima di installare vedi versione, permessi sensibili, firma e **compatibilità con il telefono** (versione Android, architettura, downgrade). Se l'installazione fallisce, DevBoard spiega l'errore di `adb` e propone come riprovare. Alcuni dettagli dell'APK richiedono `aapt2`, incluso negli Android SDK Build Tools.

**Altre schede**
- **USB Port Bridge**: `localhost:3000` sul telefono raggiunge il server sul tuo PC.
- **Logcat** filtrabile per livello e testo.
- **Pacchetti**: avvia, ferma, cancella dati, disinstalla.
- **Tools & Shell**: screenshot, tasti rapidi, invio di testo e file, ADB via Wi‑Fi, riavvio, shell.

![Device Lab: analisi di un APK prima dell'installazione (dispositivo simulato)](docs/screenshots/device-lab.png)

### 4. Toolbox offline

Undici strumenti che lavorano sul tuo PC: nessun dato incollato viene inviato in rete.

| Strumento | Cosa fa |
|---|---|
| JSON / YAML / TOML / XML | Formatta, minimizza, converte; albero JSON con copia del percorso |
| SQL Formatter | Formatta e minimizza query |
| JWT | Decodifica e controlla la scadenza; crea token HS256 |
| Base64 / URL / HTML | Codifica e decodifica |
| Hash & HMAC | MD5, SHA‑1, SHA‑256, SHA‑512, HMAC‑SHA256 |
| Generatori | UUID v4/v7, ULID, NanoID, segreti casuali |
| Diff | Confronta testi o JSON ignorando l'ordine delle chiavi |
| Regex Lab | Evidenzia corrispondenze, gruppi e sostituzioni |
| Timestamp | Unix ↔ data leggibile |
| Cron | Spiega l'espressione e mostra le prossime esecuzioni (ora locale o UTC) |
| Basi, byte, chmod, colori | Conversioni numeriche, permessi Unix, contrasto WCAG |

**Riconoscimento degli appunti**: quando torni su DevBoard dopo aver copiato un JSON, un JWT, una query SQL, un timestamp, un'espressione cron, un colore o un comando `curl`, in alto a destra compare un pulsante che apre lo strumento giusto già compilato.

### 5. Command Book

Una raccolta di comandi pronti (Git, Docker, ADB, database, sistema, HTTP, FFmpeg, OpenSSL) a cui aggiungi i tuoi.

Le parti variabili si scrivono `{{nome:valore predefinito}}`:

```text
docker logs -f --tail {{lines:100}} {{container:api}}
```

Compili i campi, scegli la cartella e premi **Copia** o **Esegui**. `{{serial}}` si riempie da solo con il telefono collegato. Importi ed esporti la raccolta in JSON.

### 6. HTTP & Rete

**Client HTTP**: richieste con parametri, header, autenticazione Bearer/Basic e body. Le variabili come `{{BASE_URL}}` si definiscono in **Env** e valgono ovunque. Importa ed esporta `curl`, salva le richieste, ritrova le ultime 50 nella cronologia.

**Diagnostica rete**: porta TCP raggiungibile, scansione di più porte insieme (fino a 24), DNS, certificato TLS con scadenza e domini.

#### Webhook & Mock

Un indirizzo locale (`http://127.0.0.1:4545`) che registra ogni richiesta ricevuta e risponde come decidi tu.

- **Per provare un webhook**: imposta quell'indirizzo come destinazione e vedi metodo, header e body. **Rispedisci** apre la richiesta nel client HTTP, pronta per essere mandata al tuo servizio tutte le volte che serve.
- **Per lavorare senza backend**: in **Risposte mock** definisci metodo, percorso (`/api/*` vale per tutto ciò che inizia così), stato HTTP, corpo e ritardo. Utile anche per simulare un errore 500 o un server lento.

L'indirizzo è raggiungibile solo dal tuo PC. Per ricevere da un servizio esterno serve un tunnel, per esempio:

```bash
stripe listen --forward-to localhost:4545
```

![Webhook ricevuto e risposta mock](docs/screenshots/webhook.png)

### 7. .env Inspector

- I valori sono **mascherati**: puoi condividere lo schermo senza mostrare segreti.
- **Confronto con `.env.example`**: chiavi mancanti, in più o vuote; quelle mancanti si aggiungono con un clic.
- Se il progetto ha solo `.env.example`, crea il `.env` a partire da quello.
- Il salvataggio tocca **solo le righe modificate**: commenti, virgolette, chiavi su più righe e fine riga restano identici.

![.env mascherato e confronto con .env.example](docs/screenshots/env.png)

### 8. Scratchpad & Appunti

- **Blocco note** a schede (Markdown con anteprima, JSON, SQL, testo) che si salva da solo.
- **Cronologia appunti**: gli ultimi 60 testi copiati, più quelli fissati. Filtri per tipo e invio diretto agli strumenti.
- **Pausa** (dalla barra in basso, *Clip ON/OFF*): attivala prima di copiare password.

### 9. Cleaner & Docker

- **Cleaner**: trova `node_modules`, `target`, `.venv`, `dist`, `build`, `.next`, `.gradle` e simili, con dimensione e giorni di inattività, e li sposta nel **Cestino**. Lo spazio si libera davvero quando lo svuoti. Le cartelle con file versionati in Git non vengono mai proposte.
- **Docker**: elenco dei container con avvio, arresto, riavvio e log.

### 10. Avvio & Attività

#### Gruppi di avvio

Avvia con un clic tutto quello che serve per lavorare, anche da progetti diversi e nell'ordine giusto. Per ogni passo scegli quando proseguire:

| Opzione | Quando usarla | Esempio |
|---|---|---|
| **subito** | Non serve aspettare | worker, watcher |
| **quando risponde la porta** | Il passo dopo ha bisogno di questo servizio | database su 5432, API su 3000 |
| **quando il comando è finito** | Operazione che termina | migrazioni, build |

Se un passo fallisce, l'avvio si ferma lì e ti dice perché; se la porta è già occupata, ti dice da quale processo. **Ferma tutto** chiude l'intero gruppo. I gruppi si avviano anche da `Ctrl+K`.

![Gruppo di avvio in esecuzione con i log dell'API](docs/screenshots/avvio.png)

#### Diario attività

I commit di oggi, da ieri, degli ultimi 7 o 30 giorni in **tutti** i progetti, con ciò che è rimasto in sospeso: file da committare, commit da pushare, stash e note. **Copia riepilogo** lo prepara in Markdown per lo standup o il rapportino. I tuoi commit sono riconosciuti dall'e-mail configurata in Git.

![Diario attività nel tema chiaro](docs/screenshots/diario-light.png)

### Console, palette e barra di stato

- **Console** (`` Ctrl+` ``): un'etichetta per processo, colori ANSI, filtro, copia, stop e rilancio. Mentre un processo è attivo puoi **rispondergli** dal campo in basso (es. `y`).
- **Chiudendo DevBoard i processi avviati da lì vengono fermati**, dopo una conferma: niente server dimenticati che occupano porte.
- **Barra in basso**: repository modificati, porte, telefono, CPU/RAM, stato appunti e lingua; quasi tutto è cliccabile.

### Impostazioni

Cartelle dei progetti, IDE e terminale preferiti (`auto` cerca quelli installati), percorso di `adb`, token GitHub, scorciatoia globale, tema **Obsidian Dark** o **Nordic Light**, lingua, backup.

---

## Scorciatoie da tastiera

Su macOS vale anche `Cmd` al posto di `Ctrl`.

| Tasti | Azione |
|---|---|
| `Ctrl+K` | Cerca progetti, strumenti, comandi e azioni |
| `Ctrl+1` … `Ctrl+9`, `Ctrl+0` | Vai al modulo |
| `` Ctrl+` `` | Mostra o nascondi la console |
| `Ctrl+,` | Impostazioni |
| `Ctrl+/` | Elenco delle scorciatoie |
| `Ctrl+Alt+D` | Mostra o nascondi DevBoard da qualunque programma (modificabile) |

---

## Dati e privacy

Nessun account, nessuna telemetria. DevBoard va in rete solo quando glielo chiedi: richieste HTTP, diagnostica, `git fetch`/`pull`/`push`, pull request GitHub.

I dati sono file JSON leggibili:

| Sistema | Cartella |
|---|---|
| Windows | `%APPDATA%\devboard\DevBoard\data` |
| macOS | `~/Library/Application Support/dev.devboard.DevBoard` |
| Linux | `~/.local/share/devboard` |

Da sapere:

- I file **non sono cifrati**. Token GitHub, credenziali e variabili del client HTTP e cronologia appunti sono in chiaro, protetti solo dal tuo account utente.
- Il **backup** esclude il token GitHub e la cronologia appunti, ma **include** variabili e credenziali del client HTTP: non condividerlo alla leggera.
- Se l'app si chiude da sola, il motivo è in `crash.log`, nella stessa cartella: allegalo quando segnali un problema.
- Se un file risulta danneggiato, ne resta una copia con estensione `.json.corrupt`.

---

## Limiti noti

- **Android**: l'installazione è verificata automaticamente su un Android 14 emulato, non ancora su un telefono fisico.
- **Interfaccia in inglese parziale**: l'opzione *English* traduce soprattutto i nomi dei moduli.
- **iOS** non è supportato: Device Lab funziona solo con Android.
- **Progetti annidati**: vengono cercati solo un livello sotto ogni cartella indicata.
- **Linux con Wayland**: la scorciatoia globale può non funzionare, dipende dal compositor.

---

## Per chi sviluppa DevBoard

```text
crates/devboard-core/    Logica in Rust: Git, processi, porte, adb, HTTP, .env, webhook…
crates/devboard-server/  Le stesse funzioni via HTTP locale, per lavorare dal browser
src-tauri/               App desktop (Tauri v2)
src/                     Interfaccia (React 19 + TypeScript, CSS senza framework)
  modules/               Una vista per modulo
  components/            Pannelli condivisi (console, palette, grafo Git…)
```

Ogni funzione sta in `devboard-core` ed è esposta due volte: come comando Tauri in `src-tauri/src/lib.rs` e come rotta in `devboard-server`. `src/lib/backend.ts` sceglie quale usare.

> I comandi Tauri non `async` vanno dichiarati `#[tauri::command(async)]`. Con `#[tauri::command]` semplice girano sul thread principale, fuori dal runtime Tokio: avviare un processo da lì fa chiudere l'app. Nel browser il problema non si vede, quindi prova sempre anche l'app desktop.

**App desktop con ricaricamento automatico**

```bash
npx tauri dev
```

**Nel browser**, con due terminali, poi apri `http://localhost:5173`:

```bash
cargo run -p devboard-server
```

```bash
npm run dev
```

Il server ascolta solo su `127.0.0.1` e rifiuta le richieste di altri siti, perché può eseguire comandi. `DEVBOARD_PORT` cambia la porta (predefinita 47890; il proxy di Vite punta a quella) e `DEVBOARD_DATA_DIR` la cartella dei dati, utile per non toccare quelli veri durante le prove.

**Controlli prima di un commit**

```bash
cargo test -p devboard-core -p devboard-server
```

```bash
npm run build
```

A ogni push GitHub Actions ripete i controlli su Windows, Linux e macOS. Per una nuova versione aggiorna il numero in `Cargo.toml`, `package.json` e `src-tauri/tauri.conf.json`, poi crea il tag `vX.Y.Z`: gli installer finiscono in una release in bozza.

## Licenza

MIT
