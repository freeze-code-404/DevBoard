# DevBoard

**DevBoard** è un developer command center desktop multipiattaforma (**Windows**, **Linux**, **macOS** — con priorità Windows), leggero (~45–60 MB RAM), 100% locale e offline-first, costruito con **Tauri v2 (Rust)** + **React 19 / TypeScript**.

Nasce per eliminare i micro-fastidi quotidiani degli sviluppatori fullstack e backend con un'estetica ispirata agli IDE moderni (**Obsidian Dark** & **Nordic Light**, `Inter` + `JetBrains Mono`, navigation rail, command palette `Ctrl+K`, guida scorciatoie `Ctrl+/` e output console integrata `Ctrl+\`` con colori ANSI, filtro log e Rilancia).

---

## Funzionalità integrate (`v0.3.0`)

1. **Project Hub, Schemi & Metriche, Git Graph & PR Center** (`Ctrl+1`) — scansione automatica delle cartelle root e progetti manuali, rilevamento stack (Rust, Node/TS con auto-rilevamento `pnpm`/`yarn`/`bun`/`npm`, Python, Go, Java, Android, Flutter, .NET, Docker), azioni 1-click (IDE inclusi VS Code/Cursor/Windsurf/Zed, Terminale, Explorer, `.env`, Deploy USB), preset personalizzati, bookmark e nota *"Dove avevo lasciato"* con auto-salvataggio, organizzati in **4 schede IDE**:
   - **Panoramica**: stato Git live con **Git Inspector espandibile**, note rapide, bookmark e run presets/script rilevati.
   - **Schemi & Metriche**: KPI strip (file, LOC, peso sorgenti, commit totali, dipendenze), **diagramma architetturale SVG interattivo** a layer con curve skip-layer ed **export Mermaid**, barra impilata e tabella linguaggi, grafico LOC delle cartelle principali, **grafico commit 12 settimane**, **heatmap giornaliera 56 giorni** e top contributors.
   - **Git, Commit & Push**: **grafo DAG multi-corsia in SVG** (HEAD double-ring, ref badge, tag, commit locali non pushati), dettaglio commit con file stats e diff unificato colorato, **Working Tree workbench** (stage/unstage/discard con conferma per file modificati e untracked + anteprima diff), composer **Conventional Commit** (`feat`, `fix`, `refactor`, `docs`, `chore`, `test`), **Commit & Push**, Push con `-u origin` o `--force-with-lease` protetto e creazione branch inline.
   - **Pull Requests Center**: modalità duale **`gh` CLI + fallback GitHub REST API v3** (con token PAT opzionale nelle Impostazioni, mai esportato nei backup JSON) e link GitHub Compare offline; filtri stato e ricerca, dettaglio con CI checks, commenti, file/diff e commit, azioni `Checkout locale` (anche solo via Git), `Approva`, `Merge` (`squash`/`commit`/`rebase` con conferma), `Chiudi`/`Riapri`, `Mark Ready` e modale **Nuova PR** con pre-push opzionale.
2. **Port & Process Radar** (`Ctrl+2`) — telemetria reale a basso impatto (CPU, RAM, Disco multi-volume Windows, top processi), tabella porte TCP/UDP in ascolto (**locale-safe su Windows italiano/multilingua** tramite PowerShell `Get-NetTCPConnection` + fallback `netstat`), filtri rapidi (`Dev`, `DB`), protezione automatica dei processi di sistema, Safe Kill con conferma, test rapido in HTTP Inspector ed esposizione USB verso Android (`adb reverse`).
3. **Android Device Lab (USB / ADB)** (`Ctrl+3`) — rilevamento automatico ADB (Windows, Linux, macOS) e dispositivi collegati via USB/Wi-Fi (modello, Android, API, batteria, risoluzione, IP):
   - **Installer Dettagliato `.apk` / `.apks` / `.xapk` / `.zip` / Cartella Progetto**: drag & drop nativo Tauri v2 o browse, analisi profonda ZIP + `aapt2 dump badging` (nome app, Package ID, `versionName`/`versionCode`, `minSdk`/`targetSdk`, activity di avvio, ABI native, firme v1/v2-v3, numero DEX, permessi con evidenza dei permessi sensibili), analisi progetti Gradle/Flutter (**flavor** con parser bilanciato e `AndroidManifest.xml`), **check di compatibilità pre-flight** sul dispositivo collegato (confronto SDK/ABI/versione già installata/downgrade), tabella Split-APK/archivio con **selezione multipla checkbox**, flag ADB granulari (`-r`, `-g`, `-t`, `-d`, `pm clear`, disinstalla prima, `build_mode` debug/release, task custom, auto-launch/activity, apertura Logcat filtrato al termine), supporto build+preview per `web_project`, **pipeline live a 5 step** con log inline e **diagnosi errori ADB** con retry 1-click.
   - **USB Port Bridge (`adb reverse`)**: inoltra le porte locali del PC al telefono e apre subito `http://localhost:<port>` sul browser mobile.
   - **Logcat viewer** con filtri di livello (`V/D/I/W/E`), ricerca e auto-refresh.
   - **Package Manager**: avvio, force-stop, pulizia dati e disinstallazione.
   - **Tools & Shell**: cattura screenshot PNG con download diretto, **Tasti Rapidi Dispositivo** (Back, Home, Recenti, Sveglia, Vol+, Vol-), invio testo con escaping sicuro, **invio file (`adb push`)**, switch ADB Wi-Fi (`tcpip:5555`), reboot/bootloader e console `adb shell`.
4. **Toolbox Offline** (`Ctrl+4`) — 100% locale e con **Smart Clipboard Detection** live al focus finestra:
   - **JSON ↔ YAML ↔ TOML ↔ XML** (input & output completi) + **Albero interattivo JSONPath** (click per copiare `$.chiave[0]`).
   - **SQL Formatter & Minifier** offline.
   - **JWT Inspector & Generatore/Signer HS256** (Web Crypto locale, verifica scadenza).
   - **Base64 / Base64URL / URL / HTML** encoder/decoder.
   - **Hash MD5 / SHA-1 / SHA-256 / SHA-512 / HMAC-SHA256**.
   - **UUID v4 / v7 / ULID / NanoID / Secret** generator.
   - **Text & JSON Diff** con canonicalizzazione chiavi.
   - **Regex Lab** con evidenziatore, **anteprima Find & Replace** e tabella **Gruppi di Cattura (`$1, $2…`)**.
   - **Unix Timestamp** converter.
   - **Cron Expression Explainer** con toggle **Fuso Locale / UTC**, supporto domenica `0`/`7` e prossime 8 esecuzioni.
   - **Basi Numeriche** (validazione rigorosa), **Convertitore Byte** (`KiB/MiB/GiB/MB SI`), **Calcolatore `chmod`** interattivo (`755` ↔ `-rwxr-xr-x`) e **Contrasto Colori WCAG AA/AAA**.
5. **Command Book Parametrico** (`Ctrl+5`) — libreria ricercabile di comandi (Git, Docker, ADB, Postgres, SQLite, Windows/Linux, cURL, FFmpeg, OpenSSL) con placeholder `{{nome:default}}`, auto-compilazione `{{serial}}` dal dispositivo Android connesso, selettore rapido `cwd` da progetto, duplicazione, copia o esecuzione diretta in Console, import/export JSON.
6. **HTTP & Network Inspector** (`Ctrl+6`) — client HTTP leggero via Rust (zero limiti CORS), **variabili ambiente `{{BASE_URL}}`**, auto `Content-Type: application/json`, formattazione JSON body, invio risposta in Toolbox, import/export `cURL` bidirezionale, gestione richieste salvate (duplica/elimina) e cronologia svuotabile, più diagnostica rete nativa: **TCP Port Check**, **Multi-Port Quick Scan parallelo** (fino a 24 porte), **DNS Lookup** e **ispezione SSL/TLS X.509** (anche su certificati self-signed o scaduti con avviso dedicato e lista SAN).
7. **`.env` Inspector & Diff** (`Ctrl+7`) — valori mascherati di default (*Screen-Share Safe*), copia senza rivelare, modifica preservando i commenti, confronto reattivo `.env` vs `.env.example` con aggiunta 1-click delle chiavi mancanti e **creazione 1-click di `.env` da `.env.example`**.
8. **Scratchpad & Cronologia Appunti** (`Ctrl+8`) — blocco note multi-scheda (Markdown/JSON/SQL/Text con preview Markdown) a salvataggio automatico + cronologia appunti locale filtrabile, invio rapido a Toolbox/HTTP e modalità **Pausa / Incognito**.
9. **Disk Artifact Cleaner & Docker Monitor** (`Ctrl+9`) — scansione di `node_modules`, `target`, `.venv`, `dist`, `build`, `.next`, `.gradle`, `bin`/`obj` con selezione globale e spostamento sicuro nel Cestino, più micro-dashboard container Docker (Start/Stop/Restart/Logs).
10. **Impostazioni & Backup JSON** (`Ctrl+,`) — configurazione root progetti e progetti manuali, IDE/Terminale preferito, percorso ADB, **GitHub Personal Access Token** opzionale (sanificato automaticamente nei backup esportati), tema Obsidian Dark / Nordic Light, lingua IT/EN ed export/import completo in JSON.

---

## Architettura

```text
DevBoard/
├── crates/
│   ├── devboard-core/    # Engine Rust multipiattaforma (OS, Git, Porte, ADB, HTTP/TLS, .env, Cleaner, Docker)
│   └── devboard-server/  # Bridge HTTP local (Axum) per dev/browser mode sulla stessa core API
├── src-tauri/            # App desktop nativa Tauri v2 (Windows/Linux/macOS, frameless IDE window)
├── src/                  # Frontend React 19 + TypeScript + Vanilla CSS IDE Design System
└── .github/workflows/    # Build automatico installer Windows (.msi/.exe), Linux (.deb/.AppImage), macOS (.dmg)
```

---

## Avvio e Build

### Requisiti
- **Node.js 20+**
- **Rust (stable)** tramite [rustup.rs](https://rustup.rs)
- **Windows (priorità)**: WebView2 (preinstallato su Windows 10/11) + Visual Studio Build Tools C++
- **Linux**: `libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev patchelf`
- **macOS**: Xcode Command Line Tools
- **Opzionale per Device Lab**: Android Platform Tools (`adb`):
  - Windows: `winget install Google.PlatformTools`
  - macOS: `brew install --cask android-platform-tools`
  - Linux: `sudo apt install adb`

### Sviluppo Desktop (Tauri v2)
```bash
npm install
npx tauri dev
```

### Build Installer Nativo (`.msi` / `.exe` / `.deb` / `.AppImage` / `.dmg`)
```bash
npx tauri build
```

### Modalità Dev / Server Locale (senza finestra WebView)
```bash
# Terminale 1 — Backend Rust (porta 47890)
cargo run -p devboard-server

# Terminale 2 — Frontend Vite (porta 5173)
npm run dev
```

### Test & Verifica
```bash
cargo test --workspace
cargo check --workspace
npm run build
```

---

## Scorciatoie da tastiera

| Shortcut | Azione |
|---|---|
| `Ctrl+K` | Apri Command Palette globale |
| `Ctrl+/` | Apri guida scorciatoie da tastiera |
| `Ctrl+1` … `Ctrl+9` | Passa ai moduli principali |
| `Ctrl+,` | Apri Impostazioni |
| `Ctrl+\`` | Mostra / nascondi Console Output |

---

## Licenza
MIT
