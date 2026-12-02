# Today Hub

Sean's personal daily hub — his whole day in one app, broken into six tabs.
It's a progressive web app (PWA) in the same style as First Whistle: plain
HTML/CSS/JS, no build step, works on GitHub Pages, and all personal data is
stored on-device in `localStorage` (nothing is sent anywhere).

## The tabs

- **Today** — the home glance. Top reminders, then an **hour-by-hour
  timeline** of the day: work (Mon–Fri 8am–5pm remote), three meals at their
  times, coaching Mon/Wed 5:30–7pm or the gym after work on other weekdays
  (with the muscle group, e.g. "Gym — Push / Chest & Triceps"), games today
  for the Lakers / Arsenal / Real Madrid, and a **Tonight** section at the
  end. Every timeline row can be checked off, tapped to edit, deleted, and
  new rows can be added. Each date gets its own timeline, generated from a
  template for that day type (coaching day, gym day, or weekend).
- **Week** — Mon–Sun view: practice Mon/Wed, gym days, weekend plans, plus
  upcoming events/deadlines (Nordic scrimmage Sat Dec 5, 10:30am in Carson;
  Beach FC tryouts Dec 7–8).
- **Coaching** — Beach FC BU09: next practice with a theme picker and plan
  notes, upcoming events, and cards for the drill collections (U9 Shooting,
  Passing, Dribbling, Defending, Transitions).
- **Health** — today's 3-meal check-off (the *same* check-offs as the Today
  timeline), today's workout and muscle group, a running/sprint progress
  log, and sleep (usual ~12:30am–8am) with a simple log.
- **Money** — planned only, no bank data: current pay period at a glance,
  next payday, bi-weekly budget tab status, and the Hayley visit fund and
  Italy trip fund ($50 per pay period each, with running totals).
- **Life** — date ideas/plans with Hayley, the evening wind-down list
  (read, pastel drawing, Switch 2, music, call Hayley), and **tonight's
  plan** — which also appears in Today's Tonight section and timeline.
  Life is deliberately intertwined with the other tabs, not siloed.

## Files

- `index.html` — page structure (all six tabs)
- `style.css` — styling (dark, mobile-first, bottom tab bar)
- `app.js` — state, timeline templates, rendering, editing
- `sw.js` — service worker (offline app shell, cache `today-hub-shell-v1`)
- `manifest.webmanifest` — PWA manifest
- `icons/icon.svg` — app icon (sun rising over a calendar)

## Add to home screen (iPhone)

1. Host the folder (e.g. GitHub Pages) or open the hosted URL in Safari.
2. Tap **Share → Add to Home Screen**.
3. It opens full-screen like a native app and works offline; your entries
   persist in localStorage on that device.

## Notes / v1 simplifications

- Games on the Today tab are seeded/entered by hand — no live ESPN feed yet
  (First Whistle already covers live schedules).
- Drill collection cards are labeled sections for now; linking them to the
  Instagram collections is a future step.
- Editing timeline rows uses simple prompts; the add-item form is inline.
