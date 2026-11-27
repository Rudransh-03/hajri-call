// Renders docs/deck/deck.html to docs/deck/Hajri-Call-deck.pdf with Playwright's Chromium.
// Usage: node scripts/deck-pdf.mjs   (needs `npx playwright install chromium` once)
import { chromium } from '@playwright/test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'docs/deck/deck.html');
const out = path.join(root, 'docs/deck/Hajri-Call-deck.pdf');

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(pathToFileURL(src).href, { waitUntil: 'networkidle' });
await page.evaluate(() => document.fonts.ready);
await page.pdf({ path: out, preferCSSPageSize: true, printBackground: true });
await browser.close();
console.log('wrote', path.relative(root, out));
