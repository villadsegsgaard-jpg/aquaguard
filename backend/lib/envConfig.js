// Reads/writes specific KEY=value lines in backend/.env, preserving every
// other line untouched. Used by the Settings page's "Roboflow Configuration"
// form so a key entered in the UI is persisted the same way one entered by
// hand would be — and updates process.env in the running process so it
// takes effect immediately, without requiring a server restart.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENV_PATH = path.resolve(__dirname, "..", ".env");
const EXAMPLE_PATH = path.resolve(__dirname, "..", ".env.example");

async function readEnvFile() {
  try {
    return await fs.readFile(ENV_PATH, "utf-8");
  } catch {
    // No .env yet — seed from .env.example so unrelated defaults
    // (PORT, INFERENCE_INTERVAL_MS, ...) aren't lost.
    try {
      return await fs.readFile(EXAMPLE_PATH, "utf-8");
    } catch {
      return "";
    }
  }
}

/**
 * Merges `updates` (a { KEY: value } map) into the .env file's lines,
 * replacing existing KEY=... lines in place and appending any keys that
 * weren't already present. Every other line (comments, unrelated vars,
 * ordering) is left exactly as it was.
 */
export async function updateEnvFile(updates) {
  const current = await readEnvFile();
  const lines = current.split(/\r?\n/);
  const seen = new Set();

  const nextLines = lines.map((line) => {
    const match = line.match(/^([A-Z0-9_]+)=/);
    if (match && Object.prototype.hasOwnProperty.call(updates, match[1])) {
      seen.add(match[1]);
      return `${match[1]}=${updates[match[1]]}`;
    }
    return line;
  });

  for (const [key, value] of Object.entries(updates)) {
    if (!seen.has(key)) nextLines.push(`${key}=${value}`);
  }

  const output = nextLines.join("\n").replace(/\n+$/, "\n");
  await fs.writeFile(ENV_PATH, output);

  // Apply immediately to the running process — no restart needed for the
  // very next /api/infer call to pick up the new key/model.
  for (const [key, value] of Object.entries(updates)) {
    process.env[key] = value;
  }
}

export function isApiKeyConfigured() {
  const key = process.env.ROBOFLOW_API_KEY;
  return Boolean(key && key !== "your_key_here");
}
