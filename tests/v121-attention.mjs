// node tests/v121-attention.mjs  - unit checks for the eye-contact rule (no browser needed)
import { ATTN, attention, looking, contactStep, newContact } from '../sense/attn.mjs';
const res = []; const ok = (name, pass, info) => res.push({ name, pass: !!pass, info });
// a face 0.2 wide: eye corners at x 0.45/0.55, nose tip below the eye midpoint
const face = ({ noseDx = 0, noseDy = 0.05, roll = 0 } = {}) => {
  const lm = []; const c = Math.cos(roll), s = Math.sin(roll);
  const put = (i, x, y) => { lm[i] = { x: 0.5 + x * c - y * s, y: 0.4 + x * s + y * c, z: 0 }; };
  put(33, -0.05, 0); put(263, 0.05, 0); put(1, noseDx, noseDy); return lm;
};
const bs0 = {};
let a = attention(face(), bs0);
ok('frontal face: no yaw, nose below eyes', Math.abs(a.yaw) < 1e-9 && a.pitch > 0.4 && a.pitch < 0.6, a);
ok('frontal + centred eyes = looking', looking(a, 0.2), a);
a = attention(face({ noseDx: 0.03 }), bs0);
ok('head turned 0.3 eye widths = not looking', Math.abs(a.yaw - 0.3) < 1e-9 && !looking(a, 0.2), a);
a = attention(face({ roll: 0.4 }), bs0);
ok('tilted head (roll) does not count as a turn', Math.abs(a.yaw) < 1e-9 && looking(a, 0.2), a);
a = attention(face({ noseDy: 0.1 }), bs0);
ok('looking down at a phone = not looking', a.pitch > ATTN.pitchHi && !looking(a, 0.2), a);
a = attention(face(), { eyeLookOutLeft: 0.7, eyeLookInRight: 0.7 });
ok('eyes turned to one side = not looking', a.gx > ATTN.gazeX && !looking(a, 0.2), a);
a = attention(face(), { eyeLookOutLeft: 0.2, eyeLookInRight: 0.1, eyeLookDownLeft: 0.3, eyeLookDownRight: 0.3 });
ok('small eye drift still counts', looking(a, 0.2), a);
ok('too far away = not looking', !looking(attention(face(), bs0), 0.05));
ok('missing landmarks = not looking', attention([], bs0) === null && !looking(null, 0.2));
// hysteresis
let st = newContact(), t = 0;
for (; t < 0.3; t += 0.1) contactStep(st, true, t);
ok('glance under onSec is not contact', !st.on, st);
for (; t < 0.5; t += 0.1) contactStep(st, true, t);
ok('held look becomes contact, seq 1', st.on && st.seq === 1, st);
contactStep(st, false, t); t += 0.1; contactStep(st, false, t); t += 0.1; contactStep(st, true, t);
ok('a blink-length look-away does not break contact', st.on && st.seq === 1, st);
for (let k = 0; k < 8; k++) { t += 0.1; contactStep(st, false, t); }
ok('looking away for offSec ends contact', !st.on, st);
for (let k = 0; k < 5; k++) { t += 0.1; contactStep(st, true, t); }
ok('a new look is a new episode', st.on && st.seq === 2, st);
const bad = res.filter(r => !r.pass);
for (const r of res) console.log((r.pass ? 'PASS ' : 'FAIL ') + r.name + (r.pass ? '' : ' ' + JSON.stringify(r.info)));
console.log(`${res.length - bad.length}/${res.length} passed`); process.exit(bad.length ? 1 : 0);
