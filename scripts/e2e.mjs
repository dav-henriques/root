// Dev-only end-to-end check: real app in headless Chrome, fake microphone fed by a WAV file.
import { chromium } from 'playwright-core';
const [,, url, wav, mode = 'sample', shotPrefix = '/tmp/e2e/shot', listenSec = '14'] = process.argv;
const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`, '--autoplay-policy=no-user-gesture-required', '--no-sandbox'],
});
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, permissions: ['microphone'] });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.type() + ': ' + m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
await page.goto(url);
await page.waitForTimeout(2500);
await page.screenshot({ path: `${shotPrefix}-0-idle.png` });
if (mode !== 'sample') { await page.click(`[data-mode="${mode}"]`); await page.waitForTimeout(900); }
const btn = await page.$('#listen');
const box = await btn.boundingBox();
const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
// Tap (short press) → continuous session
await page.mouse.move(cx, cy); await page.mouse.down(); await page.waitForTimeout(90); await page.mouse.up();
await page.waitForTimeout(Number(listenSec) * 1000 / 2);
await page.screenshot({ path: `${shotPrefix}-1-listening.png` });
await page.waitForTimeout(Number(listenSec) * 1000 / 2);
const live = await page.evaluate(() => ({
  state: document.querySelector('#listen').dataset.state,
  key: document.querySelector('#keyName').textContent,
  chord: document.querySelector('#chordName').textContent,
  timeline: [...document.querySelectorAll('.tl-chip b')].map((b) => b.textContent),
  bpm: document.querySelector('#bpmOdo .odo-col') ? document.querySelector('.tempo-alts #altOne .mono').textContent : null,
  tuner: document.querySelector('#tunerNote').textContent + ' ' + document.querySelector('#tunerHz').textContent + 'Hz ' + document.querySelector('#tunerCents').textContent + 'c',
  signal: document.querySelector('#signalState').textContent + ' / ' + document.querySelector('#signalInfo').textContent,
}));
console.log('LIVE', JSON.stringify(live));
await page.screenshot({ path: `${shotPrefix}-2-live.png`, fullPage: true });
// Tap again → stop & consolidate
await page.mouse.down(); await page.waitForTimeout(80); await page.mouse.up();
await page.waitForTimeout(2000);
const fin = await page.evaluate(() => ({
  state: document.querySelector('#listen').dataset.state,
  key: document.querySelector('#keyName').textContent,
  scale: [...document.querySelectorAll('#scaleNotes .note')].map((n) => n.textContent).join(' '),
  timeline: [...document.querySelectorAll('.tl-chip b')].map((b) => b.textContent),
  bpm: document.querySelector('.tempo-alts #altOne .mono').textContent,
  save: !document.querySelector('#saveBtn').disabled,
  micTracksLive: window.__root ? (window.__root.engine.stream ? 'still open' : 'closed') : 'n/a',
}));
console.log('FINAL', JSON.stringify(fin));
await page.screenshot({ path: `${shotPrefix}-3-final.png`, fullPage: true });
// Hold gesture: press 1.2 s and release → session must stop on release
await page.mouse.down(); await page.waitForTimeout(1200);
const during = await page.evaluate(() => document.querySelector('#listen').dataset.state);
await page.mouse.up(); await page.waitForTimeout(1500);
const after = await page.evaluate(() => document.querySelector('#listen').dataset.state);
console.log('HOLD', during, '->', after);
console.log('CONSOLE', JSON.stringify(errors.slice(0, 12)));
await browser.close();
