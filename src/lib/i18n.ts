import type { ModuleId } from "./types";

export const MODULE_LABELS: Record<string, Record<ModuleId, string>> = {
  it: {
    projects: "Progetti",
    ports: "Porte & Processi",
    devices: "Device Lab (Android)",
    toolbox: "Toolbox Offline",
    commands: "Command Book",
    http: "HTTP & Rete",
    env: ".env Inspector",
    scratchpad: "Scratchpad & Appunti",
    cleaner: "Cleaner & Docker",
    launch: "Avvio & Attività",
    settings: "Impostazioni",
  },
  en: {
    projects: "Projects",
    ports: "Ports & Processes",
    devices: "Device Lab (Android)",
    toolbox: "Offline Toolbox",
    commands: "Command Book",
    http: "HTTP & Network",
    env: ".env Inspector",
    scratchpad: "Scratchpad & Notes",
    cleaner: "Cleaner & Docker",
    launch: "Launch & Activity",
    settings: "Settings",
  },
};

export function tr(lang: string, it: string, en: string): string {
  return lang === "en" ? en : it;
}
