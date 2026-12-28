// Prints the Tauri config override used by the end-to-end test: the shipped window settings plus a
// debugging port. (WebView2 ignores the equivalent environment variable in elevated processes.)
import fs from "node:fs";
const { app } = JSON.parse(fs.readFileSync("src-tauri/tauri.conf.json", "utf8"));
const windows = app.windows.map((w) => ({
  ...w,
  additionalBrowserArgs:
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port=9333",
}));
console.log(JSON.stringify({ app: { windows } }));
