// SPDX-License-Identifier: MIT
// Copyright (c) 2026 David Winter
// v1.20 Face API (window.grokbotApi). usage: node tests/v120-face-api.js <baseUrl> <outDir>   (CHROME=path overrides the browser)
const { chromium } = require('playwright-core');
const [base, out] = process.argv.slice(2);
const res = []; const ok = (name, pass, info) => { res.push({ name, pass: !!pass, info }); };
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--use-gl=swiftshader', '--hide-scrollbars'] });
  const open = async (q) => {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, timezoneId: 'America/New_York' });
    const p = await ctx.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message));
    await p.goto(`${base}/index.html?adv=0&${q || ''}`); await p.waitForTimeout(500); return p;
  };
  const call = (p, tool, args) => p.evaluate(([t, a]) => JSON.parse(grokbotApi.call(JSON.stringify({ tool: t, args: a }))), [tool, args]);

  let p = await open();
  let r = await call(p, 'tools');
  ok('tools lists every tool', r.ok && ['pose', 'animate', 'move', 'look', 'color', 'artifact', 'say', 'scene', 'clear', 'state'].every(k => r.tools[k]), Object.keys(r.tools || {}));
  r = await call(p, 'pose', { pose: { fs: 99, fx: -1e9, L: { w: -5, happy: 2 }, bogus: 1 }, dur: 999 });
  ok('pose keeps known fields only', r.ok && r.fields.sort().join() === 'L.happy,L.w,fs,fx', r);
  const pose = (await p.evaluate(() => grokbotApi._peek())).pose;
  ok('pose values and duration are clamped', pose.v.fs === 2.5 && pose.v.fx === -60 && pose.v['L.w'] === 0.03 && pose.v['L.happy'] === 1 && pose.dur === 30, pose);
  await call(p, 'pose', { pose: { fs: 1.6, eyes: { happy: 1 } }, dur: 4 }); await p.waitForTimeout(900);
  const c = (await p.evaluate(() => grokbotApi._peek())).cur;
  ok('pose moves the rendered face', c.fs > 1.3 && c.happy > 0.6, c);
  await p.screenshot({ path: out + '/api-pose.png' });
  r = await call(p, 'clear'); await p.waitForTimeout(50);
  r = await call(p, 'state');
  ok('clear stops every effect', r.ok && !r.api.active, r.api);

  r = await call(p, 'animate', { dur: 3, keys: [{ t: 0, frot: 0 }, { t: 1, frot: 0.3, eyes: { happy: 1 } }], osc: [{ p: 'fy', amp: 6, hz: 40 }, { p: 'nope', amp: 1 }] });
  ok('animate clamps hz and drops unknown paths', r.ok && r.keys === 2 && r.osc === 1, r);
  const hz = (await p.evaluate(() => grokbotApi._peek())).osc[0].hz;
  ok('oscillator frequency capped at 12 Hz', hz === 12, hz);
  r = await call(p, 'artifact', { kind: 'heart', x: 999, size: 1e6, color: 'red;}', dur: 0.4 });
  const a0 = (await p.evaluate(() => grokbotApi._peek())).arts.find(x => x.id === r.id), art = a0 && { x: a0.base.x, size: a0.base.size, color: a0.color };
  ok('artifact clamps position, size and colour', r.ok && art.x === 150 && art.size === 150 && art.color === '#ffffff', art);
  ok('artifact rejects unknown kinds', !(await call(p, 'artifact', { kind: '<img>' })).ok);
  for (let i = 0; i < 24; i++) await call(p, 'artifact', { id: 'k' + i, kind: 'star', dur: 5 });
  r = await call(p, 'artifact', { id: 'one-too-many', kind: 'star' });
  ok('at most 24 artifacts', !r.ok, r);
  r = await call(p, 'say', { text: '  hello   there  ' + 'x'.repeat(400) });
  ok('say trims and caps text', r.ok && (await p.evaluate(() => grokbotApi._peek())).sayLen === 240, r);
  ok('say without text is refused', !(await call(p, 'say', { text: '   ' })).ok);
  r = await call(p, 'scene', { code: 'c.fillRect(0,0,10,10)' });
  ok('scene code is off unless the build enables it', !r.ok && /disabled/.test(r.error), r);
  r = await call(p, 'move', { name: 'constructor' });
  ok('move only plays real moves', !r.ok, r);
  r = await call(p, 'pose', { pose: { constructor: 1, __proto__: 1, toString: 2 }, dur: 0.3 });
  ok('pose ignores prototype keys', r.ok && r.fields.length === 0, r);
  r = await call(p, 'color', { color: 'url(x)' });
  ok('color needs #hex', !r.ok, r);
  r = JSON.parse(await p.evaluate(() => grokbotApi.call('{nope')));
  ok('bad JSON is a clean error', !r.ok && /bad request/.test(r.error), r);
  r = await call(p, 'nope');
  ok('unknown tool is a clean error', !r.ok && r.tools, r);
  await p.screenshot({ path: out + '/api-busy.png' });

  // everything expires on its own (artifact above had dur 0.4; others up to 15 s), so shorten and wait
  await call(p, 'clear');
  await call(p, 'pose', { pose: { fs: 1.5 }, dur: 0.3 }); await call(p, 'look', { x: 1, dur: 0.3 }); await call(p, 'artifact', { kind: 'ring', dur: 0.3 });
  await p.waitForTimeout(900);
  r = await call(p, 'state');
  ok('effects expire back to the normal face', !r.api.active && !r.api.artifacts.length, r.api);
  // asleep: an artifact alone does not wake the face but still expires; a pose wakes it and holds
  await p.evaluate(() => grokbot.sleep()); await p.waitForTimeout(100);
  await call(p, 'artifact', { kind: 'star', dur: 0.3 }); await p.waitForTimeout(700);
  r = await call(p, 'state');
  ok('artifacts expire while asleep', r.sleeping && !r.api.active, r);
  await call(p, 'pose', { pose: { fs: 1.6 }, dur: 3 }); await p.waitForTimeout(600);
  r = await call(p, 'state'); const pk = (await p.evaluate(() => grokbotApi._peek())).cur;
  ok('a pose wakes the face and applies', !r.sleeping && r.api.pose && pk.fs > 1.3, { st: r, cur: pk });
  ok('api page: no errors', !p.errs.length, p.errs);
  await p.context().close();

  // scene code enabled (as FACE_API_CODE=1 builds do): errors and slow code are contained
  {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, timezoneId: 'America/New_York' });
    await ctx.route(/\/index\.html/, async route => {             // what build.sh does with FACE_API_CODE=1
      const resp = await route.fetch(); const body = (await resp.text()).replace('/*FACE_API_CODE*/false', '/*FACE_API_CODE*/true');
      await route.fulfill({ response: resp, body });
    });
    p = await ctx.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message));
    await p.goto(`${base}/index.html?adv=0`); await p.waitForTimeout(500);
  }
  r = await call(p, 'scene', { dur: 4, code: 'for (let i = 0; i < 12; i++) { const a = i / 12 * 6.283 + t * 2; c.fillStyle = `hsl(${i * 30},90%,60%)`; c.beginPath(); c.arc(face.x + Math.cos(a) * 30 * U, face.y + Math.sin(a) * 18 * U, 1.4 * U, 0, 7); c.fill(); }' });
  await p.waitForTimeout(700);
  let st = await call(p, 'state');
  ok('scene code runs', r.ok && st.api.scene && !st.api.sceneErr, st.api);
  await p.screenshot({ path: out + '/api-scene.png' });
  r = await call(p, 'scene', { code: 'this is not js(' });
  ok('scene compile errors are reported', !r.ok && /compile/.test(r.error), r);
  await call(p, 'scene', { code: 'throw new Error("boom")' }); await p.waitForTimeout(200);
  st = await call(p, 'state');
  ok('a throwing scene is dropped, face keeps running', !st.api.scene && st.api.sceneErr === 'boom', st.api);
  await call(p, 'scene', { code: 'const e = performance.now() + 20; while (performance.now() < e) {}', dur: 10 }); await p.waitForTimeout(1500);
  st = await call(p, 'state');
  ok('a slow scene is dropped', !st.api.scene && /slow/.test(st.api.sceneErr), st.api);
  ok('scene page: no errors', !p.errs.length, p.errs);
  await p.context().close();

  // RPS owns the screen: drawing tools say busy, state still answers
  p = await open('rpsReveal=rock,scissors&rpsAt=1.75');
  r = await call(p, 'pose', { pose: { fs: 1.2 } });
  ok('busy during rock-paper-scissors', !r.ok && /busy/.test(r.error), r);
  ok('state works during rock-paper-scissors', (await call(p, 'state')).rps === true);
  ok('rps page: no errors', !p.errs.length, p.errs);
  await p.context().close();

  await b.close();
  for (const x of res) console.log((x.pass ? 'PASS ' : 'FAIL ') + x.name + (x.pass ? '' : '  ' + JSON.stringify(x.info)));
  const n = res.filter(x => x.pass).length; console.log(`${n}/${res.length} passed`); process.exit(n === res.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
