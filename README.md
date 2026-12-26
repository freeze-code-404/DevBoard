# DevBoard

**DevBoard** è un developer command center desktop multipiattaforma (**Windows**, **Linux**, **macOS** — con priorità Windows), leggero (~45–60 MB RAM), 100% locale e offline-first, costruito con **Tauri v2 (Rust)** + **React 19 / TypeScript**.

Nasce per eliminare i micro-fastidi quotidiani degli sviluppatori fullstack e backend con un'estetica ispirata agli IDE moderni (**Obsidian Dark** & **Nordic Light**, `Inter` + `JetBrains Mono`, navigation rail, command palette `Ctrl+K` e output console integrata `Ctrl+\``).

---

## Funzionalità integrate

1. **Project Hub & Workspace Launcher** (`Ctrl+1`) — scansione automatica delle cartelle root, rilevamento stack (Rust, Node/TS, Python, Go, Java, Android, Flutter, .NET, Docker), stato Git live (`branch`, dirty/untracked, ahead/behind, stash, ultimo commit), azioni 1-click (IDE, Terminale, Explorer, `.env`, Deploy USB), script auto-rilevati, preset personalizzati, bookmark e nota *"Dove avevo lasciato"*.
2. **Port & Process Radar** (`Ctrl+2`) — telemetria reale (CPU, RAM, Disco, top processi), tabella porte TCP/UDP in ascolto con filtri rapidi (`Dev`, `DB`), protezione automatica dei processi di sistema, Safe Kill, test rapido in HTTP Inspector ed esposizione USB verso Android (`adb reverse`).
3. **Android Device Lab (USB / ADB)** (`Ctrl+3`) — rilevamento automatico ADB (Windows, Linux, macOS) e dispositivi collegati via USB/Wi-Fi (modello, Android, API, batteria, risoluzione, IP):
   - **Deploy `.apk` / `.zip` / Cartella Progetto**: drag & drop o browse, ispezione automatica (APK diretto, ZIP con APK e protezione Zip-Slip, build Gradle/Flutter, rilevamento web statico), flag `-r` / `-d` / `-g`, avvio automatico del package e cronologia per redeploy 1-click.
   - **USB Port Bridge (`adb reverse`)**: inoltra le porte locali del PC al telefono e apre subito `http://localhost:<port>` sul browser mobile.
   - **Logcat viewer** con filtri di livello (`V/D/I/W/E`), ricerca e auto-refresh.
   - **Package Manager**: avvio, force-stop, pulizia dati e disinstallazione.
   - **Tools & Shell**: cattura screenshot PNG con anteprima live, invio testo al telefono, switch ADB Wi-Fi (`tcpip:5555`), reboot/bootloader e console `adb shell`.
4. **Toolbox Offline** (`Ctrl+4`) — 100% locale e con **Smart Clipboard Detection**: Formatter/Converter JSON ↔ YAML ↔ TOML ↔ XML, JWT Inspector (con verifica scadenza), Base64/Base64URL/URL/HTML, Hash MD5/SHA-1/SHA-256/SHA-512/HMAC, generatore UUID v4/v7/ULID/Secret, Diff testo & JSON canonicalizzato, Regex Lab, Unix Timestamp converter, Cron Expression Explainer (prossime 8 esecuzioni) e Basi numeriche + Contrasto colori WCAG.
5. **Command Book Parametrico** (`Ctrl+5`) — libreria ricercabile di comandi (Git, Docker, ADB, Postgres, SQLite, Windows/Linux, cURL, FFmpeg, OpenSSL) con placeholder dinamici `{{nome:default}}`, copia o esecuzione diretta in Console, import/export JSON.
6. **HTTP & Network Inspector** (`Ctrl+6`) — client HTTP leggero via Rust (zero limiti CORS), import/export `cURL` bidirezionale, cronologia richieste salvate, più diagnostica rete nativa: **TCP Port Check**, **DNS Lookup** e **ispezione scadenza certificati SSL/TLS (X.509)**.
7. **`.env` Inspector & Diff** (`Ctrl+7`) — valori mascherati di default (*Screen-Share Safe*), copia senza rivelare, modifica preservando i commenti e confronto `.env` vs `.env.example` con aggiunta 1-click delle chiavi mancanti.
8. **Scratchpad & Cronologia Appunti** (`Ctrl+8`) — blocco note multi-scheda (Markdown/JSON/SQL/Text con preview Markdown) a salvataggio automatico + cronologia appunti locale filtrabile per tipo con modalità **Pausa / Incognito**.
9. **Disk Artifact Cleaner & Docker Monitor** (`Ctrl+9`) — scansione di `node_modules`, `target`, `.venv`, `dist`, `build`, `.next`, `.gradle`, `bin`/`obj` con spostamento sicuro nel Cestino, più micro-dashboard container Docker (Start/Stop/Restart/Logs).
10. **Impostazioni & Backup JSON** (`Ctrl+,`) — configurazione root progetti, IDE/Terminale preferito, percorso ADB, tema Obsidian Dark / Nordic Light, lingua IT/EN ed export/import completo in JSON.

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
cargo test -p devboard-core
cargo check --workspace
npm run build
```

---

## Scorciatoie da tastiera

| Shortcut | Azione |
|---|---|
| `Ctrl+K` | Apri Command Palette globale |
| `Ctrl+1` … `Ctrl+9` | Passa ai moduli principali |
| `Ctrl+,` | Apri Impostazioni |
| `Ctrl+\`` | Mostra / nascondi Console Output |

---

## Licenza
MIT
