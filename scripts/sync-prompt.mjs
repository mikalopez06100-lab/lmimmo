// Génère supabase/functions/lm-immo-deal/prompt.ts depuis prompts/analyse.md (source de vérité).
// Usage : node scripts/sync-prompt.mjs   (un test vérifie que les deux sont synchronisés)
import { readFileSync, writeFileSync } from "node:fs";

export function construirePrompt(md) {
  const m = md.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!m) throw new Error("prompts/analyse.md : en-tête --- version --- manquant");
  const version = m[1].match(/version:\s*(\S+)/)?.[1];
  if (!version) throw new Error("prompts/analyse.md : version manquante");
  return `// FICHIER GÉNÉRÉ par scripts/sync-prompt.mjs depuis prompts/analyse.md. Ne pas éditer à la main.\n` +
    `export const PROMPT_VERSION = ${JSON.stringify(version)};\n` +
    `export const PROMPT_ANALYSE = ${JSON.stringify(m[2].trim())};\n`;
}

if (process.argv[1]?.endsWith("sync-prompt.mjs")) {
  const out = construirePrompt(readFileSync("prompts/analyse.md", "utf8"));
  writeFileSync("supabase/functions/lm-immo-deal/prompt.ts", out);
  console.log("prompt.ts régénéré");
}
