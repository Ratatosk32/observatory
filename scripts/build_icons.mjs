import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : dflt; };
const CHROME = opt('chrome', process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe');
const MODULES = opt('modules', process.env.PUPPETEER_MODULES || '');
const require = createRequire(MODULES ? MODULES.replace(/\/?$/, '/') : import.meta.url);
const puppeteer = require('puppeteer-core');

const site = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'site');
const favicon = readFileSync(join(site, 'favicon.svg'), 'utf8');
const square = favicon.replace(' rx="7"', '');
const ICONS = [
  ['icon-192.png', 192, favicon],
  ['icon-512.png', 512, favicon],
  ['icon-maskable-512.png', 512, square],
  ['apple-touch-icon.png', 180, square],
];

mkdirSync(join(site, 'icons'), { recursive: true });
const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
try {
  const page = await browser.newPage();
  for (const [name, size, svg] of ICONS) {
    await page.setViewport({ width: size, height: size, deviceScaleFactor: 1 });
    const sized = svg.replace('<svg ', `<svg width="${size}" height="${size}" `);
    await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent">${sized}</body></html>`);
    writeFileSync(join(site, 'icons', name), await page.screenshot({ type: 'png', omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } }));
    process.stdout.write(`icons/${name} ${size}px\n`);
  }
} finally {
  await browser.close();
}
