// SPDX-License-Identifier: MIT
// Copyright (c) 2026 David Winter
// v1.21 eye contact: is the person looking at the tablet? Pure functions, shared by the
// detection worker and the main-thread fallback, and testable in node.
//
// Head turn comes from three Face Landmarker points (nose tip vs. the outer eye corners), so
// it works at any distance; eye direction comes from the eyeLook* blendshapes. "Contact" is a
// deterministic rule with hysteresis: head roughly frontal AND eyes roughly centred, held for a
// moment. Only these few numbers leave the worker; no frame or landmark list is kept.

export const ATTN = {
  yaw: 0.2,        // |head turn|: nose offset from the eye-corner midpoint, in eye widths (frontal ~0)
  pitchLo: 0.15,   // nose drop below the eye line, in eye widths: below this = head tipped back
  pitchHi: 0.85,   //   above this = looking down (at a phone, a keyboard)
  gazeX: 0.4,      // |eyes left/right| from blendshapes (0 = centred, 1 = fully turned)
  gazeY: 0.45,     // |eyes up/down|
  minW: 0.07,      // face box width (fraction of frame): farther than this = too far to mean it
  onSec: 0.35,     // looking this long = contact
  offSec: 0.6,     // looking away this long = contact over (blinks and glances don't break it)
};

const NOSE = 1, EYE_A = 33, EYE_B = 263;

/** Head turn and eye direction for one face. lm: 478 normalised landmarks; bs: blendshape scores by name. */
export function attention(lm, bs) {
  const a = lm[EYE_A], b = lm[EYE_B], n = lm[NOSE];
  if (!a || !b || !n) return null;
  const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1e-6;
  const ux = dx / d, uy = dy / d;                         // eye line, roll removed
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  const vx = n.x - mx, vy = n.y - my;
  const yaw = (vx * ux + vy * uy) / d;                    // along the eye line
  const pitch = (-vx * uy + vy * ux) / d;                 // perpendicular: how far the nose sits below the eyes
  const g = k => bs[k] || 0;
  // subject's left = positive for both eyes
  const gx = ((g('eyeLookOutLeft') - g('eyeLookInLeft')) + (g('eyeLookInRight') - g('eyeLookOutRight'))) / 2;
  const gy = ((g('eyeLookUpLeft') + g('eyeLookUpRight')) - (g('eyeLookDownLeft') + g('eyeLookDownRight'))) / 2;
  return { yaw, pitch, gx, gy };
}

/** One frame's yes/no, before smoothing. */
export function looking(att, faceW, P = ATTN) {
  if (!att || !(faceW >= P.minW)) return false;
  return Math.abs(att.yaw) < P.yaw && att.pitch > P.pitchLo && att.pitch < P.pitchHi
    && Math.abs(att.gx) < P.gazeX && Math.abs(att.gy) < P.gazeY;
}

/** Hysteresis. st: { on, since, flipAt, seq } (mutated and returned). */
export function contactStep(st, isLooking, now, P = ATTN) {
  if (isLooking === st.on) { st.flipAt = null; return st; }
  if (st.flipAt == null) st.flipAt = now;
  if (now - st.flipAt >= (isLooking ? P.onSec : P.offSec)) {
    st.on = isLooking; st.flipAt = null;
    if (st.on) { st.since = now; st.seq = (st.seq || 0) + 1; }
  }
  return st;
}

export function newContact() { return { on: false, since: 0, flipAt: null, seq: 0 }; }
