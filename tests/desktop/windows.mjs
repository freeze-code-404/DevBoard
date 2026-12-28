// Drives the real desktop app on Windows through the WebView2 debugging port (see make-config.mjs).
// The browser mode runs the same Rust code inside a Tokio runtime, so it cannot catch crashes that
// only happen behind Tauri's IPC: that is how "Run" and "Install" stayed broken until 0.4.0.
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const [appExe, fakeAdb] = process.argv.slice(2).map((p) => path.resolve(p));
const root = fs.mkdtempSync(path.join(os.tmpdir(), "devboard prova è ")); // spaces and accents on purpose
const data = path.join(root, "data");
const project = path.join(root, "ws", "api");
fs.mkdirSync(data, { recursive: true });
fs.mkdirSync(project, { recursive: true });
fs.writeFileSync(
  path.join(project, "package.json"),
  JSON.stringify({ name: "api", scripts: { saluta: "node -e \"console.log('ciao dal progetto')\"" } })
);
fs.writeFileSync(
  path.join(data, "settings.json"),
  JSON.stringify({ scan_roots: [path.join(root, "ws")], adb_path: fakeAdb, clipboard_watcher: false })
);
const apk = path.join(root, "app di prova.apk");
const badApk = path.join(root, "incompatibile.apk");
fs.writeFileSync(path.join(root, "AndroidManifest.xml"), "x");
fs.writeFileSync(path.join(root, "classes.dex"), "dex");
execSync(`tar -a -cf app.zip AndroidManifest.xml classes.dex`, { cwd: root });
fs.copyFileSync(path.join(root, "app.zip"), apk);
fs.copyFileSync(path.join(root, "app.zip"), badApk);

const app = spawn(appExe, [], {
  env: {
    ...process.env,
    DEVBOARD_DATA_DIR: data,
    RUST_BACKTRACE: "1",
  },
  stdio: "inherit",
});
let exited = null;
app.on("exit", (code) => (exited = code ?? "signal"));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` -- ${detail}`}`);
};
const alive = (when) => check(`app aperta dopo: ${when}`, exited === null, `uscita con codice ${exited}`);

let page;
try {
  let browser;
  let reason;
  for (let i = 0; i < 40 && !browser; i++) {
    await sleep(1000);
    browser = await chromium.connectOverCDP("http://127.0.0.1:9333").catch((e) => {
      reason = e.message;
      return null;
    });
  }
  if (!browser) {
    console.log(
      execSync(
        `powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"Name='msedgewebview2.exe'\\" | Select-Object -First 2 -ExpandProperty CommandLine"`
      ).toString()
    );
    throw new Error(`WebView2 non raggiungibile: ${reason}`);
  }
  // The debugging port answers before the window has loaded its page.
  for (let i = 0; i < 40 && !page; i++) {
    page = browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes("tauri.localhost"));
    if (!page) await sleep(500);
  }
  if (!page) throw new Error("la finestra non ha caricato l'interfaccia");
  page.setDefaultTimeout(20000);
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  const invoke = (cmd, args) =>
    page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
  const finished = async (id) => {
    for (let i = 0; i < 80; i++) {
      const r = await invoke("get_task_logs", { id, sinceSeq: 0 });
      if (r.task.status !== "running") return r;
      await sleep(250);
    }
    throw new Error("il task non termina");
  };
  const textOf = (r) => r.lines.map((l) => l.text).join("\n");

  // Install an APK exactly like a person would.
  await page.click("#nav-devices");
  await page.getByText("Pixel 8").first().waitFor();
  const install = async (file, outcome) => {
    const input = page.locator('input[placeholder*="Percorso locale"]');
    await input.fill(file);
    await input.press("Enter");
    await page.getByText(path.basename(file)).first().waitFor();
    await page.click("#deploy-install-btn");
    await page.locator(".deploy-pipeline-card", { hasText: outcome }).waitFor();
  };
  await install(apk, "[OK] Installato");
  check("APK installato", true);
  alive("installazione APK");
  await install(badApk, "Riprova con Disinstalla prima");
  check("errore adb spiegato", true);
  alive("installazione fallita");

  // Run a project script from its button.
  await page.click("#nav-projects");
  await page.getByText("api", { exact: true }).first().click();
  await page.getByRole("button", { name: "Run" }).first().click();
  await page.locator(".console-body", { hasText: "ciao dal progetto" }).waitFor();
  check("script di progetto eseguito", true);
  alive("Run");

  // Windows specifics: quoting for cmd.exe and output in the console code page.
  const run = async (command) =>
    finished((await invoke("start_task", { label: "t", command, cwd: project })).id);
  const quoted = textOf(await run('node -p "\'a b\'.toUpperCase()" && echo "due parole"'));
  check("virgolette in cmd.exe", quoted.includes("A B") && quoted.includes('"due parole"'), quoted);
  fs.writeFileSync(path.join(project, "oem.bin"), Buffer.from([0x70, 0x65, 0x72, 0x63, 0x68, 0x82, 0x0d, 0x0a, 0x66, 0x69, 0x6e, 0x65]));
  const oem = textOf(await run("node -e \"process.stdout.write(require('fs').readFileSync('oem.bin'))\""));
  check("output non UTF-8", oem.includes("perché") && oem.includes("fine"), oem);

  const ports = await invoke("list_ports");
  check("porte in ascolto", ports.some((p) => p.port === 9333), `${ports.length} porte`);

  // Closing the window must take the child processes with it.
  const server = await invoke("start_task", {
    label: "server",
    command: "node -e \"require('http').createServer((q,r)=>r.end('ok')).listen(4599,'127.0.0.1')\"",
    cwd: project,
  });
  const reachable = () => fetch("http://127.0.0.1:4599").then(() => true, () => false);
  for (let i = 0; i < 40 && !(await reachable()); i++) await sleep(250);
  check("server avviato", await reachable(), textOf(await invoke("get_task_logs", { id: server.id, sinceSeq: 0 })));
  check("nessun errore nell'interfaccia", pageErrors.length === 0, pageErrors.join("\n"));
  await page.locator('.win-btn[title="Close"]').click();
  await page.click("#confirm-close").catch(() => {});
  for (let i = 0; i < 40 && exited === null; i++) await sleep(250);
  check("chiusura regolare", exited === 0, `codice ${exited}`);
  await sleep(500);
  check("nessun processo orfano", !(await reachable()));
} catch (e) {
  check("esecuzione della prova", false, `${e.message}\napp: ${exited === null ? "aperta" : `uscita con codice ${exited}`}`);
  await page?.screenshot({ path: "e2e-failure.png" }).catch(() => {});
} finally {
  if (exited === null) app.kill();
}
process.exit(failures ? 1 : 0);
