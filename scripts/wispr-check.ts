/**
 * npm run wispr:check — confirm the Wispr Flow key works with one Hindi sample (spec §20, 27 Nov).
 * Reads WISPR_API_KEY from the environment or ./.env. Never prints the key.
 * No key → prints a hint and exits 0, so it is safe in CI and on judges' machines.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { wisprTranscribe } from '../src/voice/stt/wispr';

function keyFromDotEnv(file: string): string | undefined {
  if (!existsSync(file)) return undefined;
  for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^(?:export\s+)?WISPR_API_KEY\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[1].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '');
    return v.trim() || undefined;
  }
  return undefined;
}

async function main(): Promise<void> {
  const root = process.cwd();
  const key = process.env.WISPR_API_KEY?.trim() || keyFromDotEnv(path.join(root, '.env'));
  if (!key) {
    console.log('WISPR_API_KEY not set — add it to .env');
    return;
  }
  const sample = path.join(root, 'tests/fixtures/audio/hindi-sample.wav');
  if (!existsSync(sample)) {
    console.error(`Sample not found: ${sample}`);
    process.exitCode = 1;
    return;
  }
  const wav = new Uint8Array(readFileSync(sample));
  console.log(`Sending ${path.relative(root, sample)} (${(wav.length / 1024).toFixed(0)} KB) to Wispr Flow with language ["hi"]…`);
  const t0 = Date.now();
  try {
    const r = await wisprTranscribe(wav, { apiKey: key, hints: ['Bailey Road', 'Sharma', 'thekedar', 'chunai', 'site'] });
    console.log(`Transcript:        ${r.text || '(empty)'}`);
    console.log(`Detected language: ${r.detectedLanguage ?? '(not reported)'}`);
    console.log(`Latency:           ${Date.now() - t0} ms`);
    if (r.retriedWithProperties) console.log('Note: the API rejected the body without `properties`; the retry with properties.language="hi" worked.');
    console.log('Expected (spoken): "Is hafte maine paanch din Bailey Road wali site par kaam kiya"');
  } catch (err) {
    console.error(`Wispr call failed after ${Date.now() - t0} ms: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
}

void main();
