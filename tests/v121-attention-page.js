// node tests/v121-attention-page.js <base-url>  - the face reacts to eye contact; state reports it
const { chromium } = require('playwright-core');
const [base] = process.argv.slice(2);
const res = []; const ok = (name, pass, info) => res.push({ name, pass: !!pass, info });
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--use-gl=swiftshader'] });
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(`${base}/index.html?adv=0`); await p.waitForTimeout(600);
  const call = (tool, args) => p.evaluate(([t, a]) => JSON.parse(grokbotApi.call(JSON.stringify({ tool: t, args: a }))), [tool, args]);
  await p.evaluate(() => { grokbot.wake(); grokbot.calm(); });
  let st = await call('state'); let r;
  ok('state has a sense block once sensing is simulated', st.ok && 'sense' in st, st.sense);
  await p.evaluate(() => grokbot.sim({ cam: true, faces: [{ cx: 0.5, cy: 0.4, w: 0.2, h: 0.25, x0: 0.4, y0: 0.27, x1: 0.6, y1: 0.53 }], contact: false, contactSeq: 0 }));
  await p.waitForTimeout(800);
  const before = (await p.evaluate(() => grokbotApi._peek())).cur;
  await p.evaluate(() => grokbot.sim({ contact: true, contactSeq: 1, lookingRaw: true, att: { yaw: 0.02, pitch: 0.5, gx: 0.05, gy: -0.1 } }));
  await p.waitForTimeout(250);
  const perk = (await p.evaluate(() => grokbotApi._peek())).cur;
  st = await call('state');
  ok('state reports contact and the raw numbers', st.sense && st.sense.contact === true && st.sense.contactSeq === 1 && st.sense.att && st.sense.att.pitch === 0.5, st.sense);
  ok('eyes perk up on eye contact', perk.eh > before.eh * 1.04, { before: before.eh, perk: perk.eh });
  await p.waitForTimeout(3000);
  const warm = (await p.evaluate(() => grokbotApi._peek())).cur;
  ok('a held look gets a warm look back', warm.happy >= 0.25, warm);
  await p.evaluate(() => grokbot.sim({ contact: false, lookingRaw: false }));
  await p.waitForTimeout(800);
  const after = (await p.evaluate(() => grokbotApi._peek())).cur;
  ok('looking away relaxes the face', after.eh < perk.eh && after.happy < 0.2, after);
  // addressed speech: talking (voice + mouth moving) while looking = "he means me"
  const face = { cx: 0.5, cy: 0.4, w: 0.2, h: 0.25, x0: 0.4, y0: 0.27, x1: 0.6, y1: 0.53 };
  const talk = async (on, contact) => { await p.evaluate(([on, c, f]) => grokbot.sim({ mic: true, loud: on, faces: [Object.assign({}, f, { jawAct: on ? 0.08 : 0 })], contact: c, contactSeq: c ? 9 : 9 }), [on, contact, face]); };
  st = await call('state');
  ok('addressed defaults to on', st.sense.addressed.mode === 'on' && st.sense.addressed.seq === 0, st.sense.addressed);
  await call('addressed', { mode: 'shadow' });   // the counting checks below must not launch Grok Bot in the test page
  await talk(true, false); await p.waitForTimeout(1200);             // talking while looking away (a call, someone else)
  st = await call('state');
  ok('talking while looking away does not count', st.sense.addressed.seq === 0, st.sense.addressed);
  await talk(false, false); await p.waitForTimeout(2200);
  await talk(false, true); await p.waitForTimeout(600);              // look first
  await talk(true, true); await p.waitForTimeout(1200);              // then talk
  st = await call('state');
  ok('talking while looking counts once (shadow, no action)', st.sense.addressed.seq === 1 && st.sense.addressed.acted === 0, st.sense.addressed);
  await talk(false, true); await p.waitForTimeout(2200); await talk(true, true); await p.waitForTimeout(1200);
  st = await call('state');
  ok('cooldown: a second sentence right after does not count again', st.sense.addressed.seq === 1, st.sense.addressed);
  await p.evaluate(() => grokbot.sim({ contact: false, contactSeq: 10, loud: false })); await p.waitForTimeout(2200);
  r = await call('addressed', { mode: 'bogus' });
  ok('addressed rejects unknown modes', !r.ok, r);
  r = await call('addressed', { mode: 'off' });
  ok('addressed mode can be switched', r.ok && r.addressed.mode === 'off', r);
  r = await call('addressed', { mode: 'shadow' });
  ok('shadow mode can be restored', r.ok && r.addressed.mode === 'shadow', r);
  ok('no page errors', errs.length === 0, errs);
  await b.close();
  const bad = res.filter(r => !r.pass);
  for (const r of res) console.log((r.pass ? 'PASS ' : 'FAIL ') + r.name + (r.pass ? '' : ' ' + JSON.stringify(r.info)));
  console.log(`${res.length - bad.length}/${res.length} passed`); process.exit(bad.length ? 1 : 0);
})();
