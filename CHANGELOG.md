# Changelog

## Unreleased
- v1.22 voice link (`VoiceLink.java`): the tablet is mic and speaker for a speech-to-speech session that runs on the companion Mac, so the model and its credentials never come here. The Mac opens an authenticated `GET /v1/voice` on the Face API (`Upgrade: omni-voice`), and the socket then carries frames `[type:1][length:3][payload]`.
  - **Audio:** the mic goes out as 16 kHz PCM, in 40 ms chunks while streaming, only between a start and an end. Replies come back as 24 kHz PCM through an `AudioTrack` (assistant usage).
  - **Half duplex:** while a reply plays, the mic sends silence, so the model never hears itself.
  - **Triggers:** while the link is up, the wake word and addressed speech start a voice session instead of opening Grok Bot. Addressed speech starts at once and first sends the last 1.5 s of mic audio (an in-memory pre-roll, never stored), so the opening words count. With no link, both open Grok Bot as before.
  - **Limits:** a 5 min cap per session on the tablet; one link at a time.
  - **Face:** the face wakes, looks attentive while listening, and bobs with the reply's loudness. `state` reports `sense.voice {link, on, play, lvl, sessions, lastEnd}`.
  - **Tests:** the Mac side is in omni-coach (`voice/`, `test/voice.test.ts`).
- v1.21 eye contact (`sense/attn.mjs`): the face knows when you look at it. Head turn comes from three face points (nose tip vs. outer eye corners, roll removed) and eye direction from the eyeLook* blendshapes. "Contact" means roughly frontal, eyes centred and close enough, held for 0.35 s; it ends after 0.6 s of looking away, so blinks and glances don't break it.
  - On contact the eyes perk up, and a look held past 2.5 s gets a warm look back. The Face API `state` tool reports `sense.contact`, the episode count, how long contact has lasted, and the raw yaw, pitch and gaze numbers for tuning.
  - Only those numbers leave the detection worker; nothing is stored or sent. Tests: `tests/v121-attention.mjs` (node) and `tests/v121-attention-page.js`.
- v1.21 addressed speech: starting to talk (voice plus your own mouth moving, the existing presence "talking" signal) during eye contact held at least 0.3 s counts as "he means me", with a 20 s cooldown. Talking while looking away doesn't count.
  - Mode `on` (default) does what "hey Grok Bot" does: wake-word move, then open Grok Bot. `shadow` only counts. `off` disables it.
  - Set the mode with the Face API tool `addressed {mode}` or `?addressed=`; it is kept in localStorage. `state` reports `sense.addressed {mode, seq, acted, last}`.
- Rock-paper-scissors: after a throw is read, phase `showdown` (same 2.7 s as the old text reveal) shows both hands side by side, labeled YOU and GROK, then a clash. Rock smashes scissors, paper wraps rock, scissors cut paper, and a tie bumps and rebounds. A YOU WIN / GROK WINS / TIE banner comes in with the hit. The score line ticks after that, at `RPS.scoreAt`. Who won, and when the game ends, are unchanged. A swipe still ends the game.
- Debug: `?rpsReveal=rock,scissors` jumps straight into that showdown (player throw, bot throw). `&rpsAt=1.6` freezes the phase clock so it can be screenshotted. `tests/v119-rps-showdown.js`.

## 1.18.0 (2026-11-03): Halloween ends on Oct 31
- The Halloween window now ends Oct 31: the pumpkin opens the app Oct 25 – 31 and is in rotation and the swipe list for October only.
- The date is checked live every 20 s instead of once at load. A tablet that runs for days drops Halloween at midnight Nov 1; if the pumpkin is on screen it switches to the pills face.
- Outside October the pumpkin is gone from swipes, double-tap cycling and auto-rotation. The pumpkin and costume code stays, so it all comes back next October. `?halloween=1|0` still overrides.
- Swipe position is now looked up in the actual list of looks, so swiping works with or without the pumpkin.
- `tests/v118-halloween-test.js` checks today, the override, Oct 1, and the Oct 31 → Nov 1 rollover without a reload.

## 1.17.0 (2026-10-27): bottom burn strip + datacenter cutscene
- The burn chart moves from the right edge to a slim horizontal strip along the bottom. Days run left to right; same lines, colors and footer as 1.16 ("left / % used" on the left, `proj $X (±$Y)` and pace on the right).
- The face canvas stops above the strip, so the face gets its full width back. Glancing at spend now looks down instead of sideways.
- New ~21 s adventure, `datacenter`: a procedural voxel Grok Bot builds server racks, fans and solar panels, runs a power line, then celebrates when it lights up. Try it with `?adv=datacenter`.
- `tests/v117-strip-shots.js` renders the README previews from `tests/sample-usage.json`.

## 1.16.0 (2026-10-27): sideways burn chart
- Replaces the 1.15 bars with a multi-line burn chart in the right-edge gauge. Time runs bottom to top (cycle start at the bottom, cycle end at the top) with a "today" marker.
- Lines: daily actuals (cyan), trailing 10-day average (magenta), dashed forecast at the 10-day rate, and dotted green limit pace (the daily rate that lands exactly on your limit).
- Outlier days are clipped at the axis cap with a ▸ marker so one big day doesn't flatten the chart.
- Footer: `proj $X (±$Y)` plus "on pace" or "hits limit ~day", amber/red when over.
- Days are UTC (matching Cursor's daily spend), so "today" rolls over at 00:00 UTC.

## 1.15.0 (2026-10-27): burn chart (replaced in 1.16)
- Stacked daily-spend bar chart under the thermostat gauge. Superseded by the line chart in 1.16.
- Worker: `usage.json` gains an optional `daily: [{d, usd}]` series for the current cycle, read from Cursor `GET /teams/groups` (your member's `dailySpend`). Fail-soft: if the call fails, the last good series for the same cycle is kept.
- Worker: limit comes from `effectivePerUserLimitDollars` first, then the older limit fields.

## 1.14.0 (2026-10-26): pumpkin costumes
- 10 corny Halloween costumes for the pumpkin: witch, Dracula, Groucho glasses, pirate (eyepatch over one eye, the other still animates), Frankenstein, mummy, ghost, wizard, devil, skeleton. A plain pumpkin turns up about 1 time in 11.
- Costumes are layered canvas shapes. Masks and face paint sit under the white eyes and the eyes move less inside eye holes. Everything rocks with the pumpkin.
- A new costume each time the look comes up, every 2–4 minutes (smoke poof, a little spin, the hat drops on), or on a single tap of the pumpkin. A double-tap still changes looks.
- A short pun caption under the pumpkin after each change, kept above the wordmark and away from the clock and gauge.
- The pumpkin is slightly smaller and lower so the tallest hats and the wizard beard always fit.

## 1.13.0 (2026-10-26): Grok Bot pumpkin
- New `pumpkin` look: flat orange pumpkin with a lobed bottom, faint rib shading and a curly stem. White Grok Bot eyes are dots at rest and pills that dart around when active, and the pumpkin rocks left and right (on the beat when music plays).
- Halloween window: the opening look Oct 25 – Nov 1 and a frequent auto pick, in auto-rotation through October, swipe-only the rest of the year. `?halloween=1|0` overrides it.
- Shared eye renderer: optional width/height/happy-arc scaling (the other looks are unchanged).

## 1.12.2 (2026-10-26)
- Rock-paper-scissors no longer starts on its own. A fist only counts while a face is looking at the tablet, thumbs-up / pointing / ILY are ignored, and hand boxes plus confidence gate each throw.

## 1.12.1 (2026-10-25)
- Tap the little clock (or the invite chip) to start rock-paper-scissors. Fist hold-to-start with a progress ring.
- The hand model runs only while someone is around (about 5 fps, full rate while a hand is in view or a game is on).

## 1.12.0 (2026-10-25)
- Rock-paper-scissors against the bot with camera hand gestures (on-device MediaPipe), with countdown, reveal and a best-of-three final.
- Thermostat pace forecast: projected end-of-cycle spend and a single "on pace" / "hits limit ~day" line. Quicker blinks and a nervous side-glance when on pace to overspend, a content glance when relaxed.
- adb debug hooks: `--es look rps` and `--es look rpsfist`.

## 1.11 (2026-10-25)
- The thin plan-usage meter becomes a seamless thermostat gauge on its own strip along the right edge. The stage narrows to fit.
