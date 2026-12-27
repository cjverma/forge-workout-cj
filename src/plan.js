// Everything the weekly plan needs, shared by the app (Generate / Sunday
// auto-plan) and the server cron (api/cron-weekly-plan.js) so the plan is
// produced even when the app is never opened. Pure functions of the state S:
// no ctx, no DOM, no localStorage, so they run in Node as well.
import { programFor, programKeyFor, PROG_NAME, prSlug, PR_ALIAS, kg1, weekKeyOf, GYM, DAYS , flareDay, isSunLight, SUN_LIGHT_LOAD } from "./constants.js";
import { USER, isoDate, GOAL_CHECKPOINTS, FAST_FROM, FAST_LOAD } from "./phase.js";

// Private names: every src file is inlined into ONE script, so these must not
// collide with workout.js's LB_TO_KG / toKg.
const PLAN_LB_TO_KG = 0.45359237;
const planToKg = (w, unit) => { const n = Number(w); if (!Number.isFinite(n)) return null; return unit === "lbs" ? Math.round(n * PLAN_LB_TO_KG * 10) / 10 : n; };
// Fallback canonical id for a program exercise when the app's name map is not
// available (server): strip the day prefix. PR lookup is by name-slug first.
const planStripPrefix = id => String(id).replace(/^(?:su|sa|th|[mtwf])\d?_/, "");

// The week a plan is FOR: on Monday the week just starting, otherwise the
// coming Monday (Sunday -> tomorrow).
export function planMonFor(now = new Date()) {
  const d = new Date(now); d.setHours(0, 0, 0, 0);
  const dow = d.getDay();
  if (dow !== 1) d.setDate(d.getDate() + (dow === 0 ? 1 : 8 - dow));
  return d;
}

// Spine safety net: never trust the AI with these.
export const BANNED_EX = [
  /overhead/i, /military/i, /shoulder\s*press/i, /arnold/i, /push\s*press/i,
  /\bsquat\b/i, /deadlift/i, /good\s*morning/i, /\blunge/i, /split\s*squat/i,
  /step[\s-]?up/i, /stair/i, /box\s*jump/i, /\bjump/i, /burpee/i,
  /\bstanding\b/i, /upright\s*row/i, /barbell\s*row/i, /bent[\s-]?over/i,
  /\bclean\b/i, /snatch/i, /thruster/i, /farmer/i, /\bcarr(y|ies)\b/i, /\brunning?\b/i,
  // Dec 10 2026, the user: "replace weighted glute bridge ... and block it
  // moving forward". Load on the hips with the back on a bench; the machine
  // hip thrusts are the same movement. The bodyweight physio bridge stays.
  /weighted\s*glute\s*bridge/i, /(barbell|loaded|dumbbell|db)\s*glute\s*bridge/i, /hip\s*thrust/i, /glute\s*drive/i, /glute\s*master/i
];
export function isBannedExercise(name) {
  const n = String(name || "");
  if (/lat\s*pulldown/i.test(n) && !/neutral|close/i.test(n)) return true;
  // The one allowed press (Nov 9): seated, machine, back on the pad.
  if (/^seated shoulder press machine \(back supported\)$/i.test(n.trim())) return false;
  return BANNED_EX.some(rx => rx.test(n));
}

// planMon is midnight in the RUNTIME's zone. isoDate() converts to Toronto,
// which on the UTC server turns "Monday 00:00" into Sunday evening. Format the
// calendar date the Date was built for instead.
const planYmd = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");

function planWeekLabel(weekKey) {
  const m = /(\d{4})W(\d+)/.exec(weekKey); if (!m) return weekKey;
  const yr = +m[1], wn = +m[2], jan1 = new Date(yr, 0, 1), dow = jan1.getDay() || 7;
  return planYmd(new Date(yr, 0, 1 + (wn - 1) * 7 - (dow - 1)));
}

// Set-to-set trend at one weight: how far reps fell from the first to the last
// set at the most-used weight. Big drop = load at the limit; none = too light.
//
// Weight dropped from set to set (60, 55, 50) is a different signal, in the
// user's words: "drop means I'm not able to work hard and the first set wasn't
// right". The opening weight was too heavy to hold for the programmed sets, so
// it is NOT a working weight to progress from. Flagged as pattern:"descending"
// with the weight you could hold the most reps at, so the AI starts lower.
// The weight to start EVERY set at next time (Oct 29, the user: "I can do
// 40.8 kg incline one set and can't do anything in that machine afterwards";
// "what about average of weight and set"). The best single set made a bad
// target: every set was pre-filled with a one-set max and the rest collapsed.
// 1. HELD: the weight done for the most sets (heavier on a tie), at least 2
//    sets and half the session, reps never below 70% of its first set there.
//    54,54,54,54 then 36 on the last -> 54 (aim: every set at 54).
// 2. Otherwise the session's AVERAGE estimated 1RM, turned back into a weight
//    for the target reps, never above the heaviest weight lifted.
//    40.8x12, 30.8x8, 30.8x7, 40.8x6 at 10 reps -> ~34 kg.
// sets: [{kg, reps}] in kg. Returns {kg, reps, held} or null.
// maxReps (the program's rep ceiling, Nov 5): a HELD weight done for more reps
// than the range allows is turned into the heavier weight for maxReps reps
// (same estimated 1RM), at most +10% in one step for the back.
export function workingWeight(sets, targetReps = 10, maxReps = null) {
  const ok = (sets || []).filter((s) => s.kg > 0 && s.reps > 0 && s.reps <= 30);
  if (!ok.length) return null;
  const by = {};
  for (const s of ok) (by[s.kg] ??= []).push(s.reps);
  const [w, reps] = Object.entries(by).sort((a, b) => b[1].length - a[1].length || Number(b[0]) - Number(a[0]))[0];
  if (reps.length >= Math.max(2, Math.ceil(ok.length / 2)) && Math.min(...reps) >= 0.7 * reps[0]) {
    const best = Math.max(...reps);
    if (maxReps && best > maxReps) {
      const up = Math.min(Number(w) * (1 + best / 30) / (1 + maxReps / 30), Number(w) * 1.1);
      return { kg: Math.round(up * 10) / 10, reps: maxReps, held: false, raised: true };
    }
    return { kg: Number(w), reps: best, held: true };
  }
  const avg = ok.reduce((a, s) => a + s.kg * (1 + s.reps / 30), 0) / ok.length;
  const top = Math.max(...ok.map((s) => s.kg));
  const r = maxReps ? Math.min(targetReps, maxReps) : targetReps;
  return { kg: Math.min(top, Math.round(avg / (1 + r / 30) * 10) / 10), reps: r, held: false };
}
// The low end of a program rep range ("10-12" -> 10, 12 -> 12); 10 if none.
export function targetRepsOf(r) { const n = parseInt(String(r ?? ""), 10); return n > 0 && n <= 30 ? n : 10; }
// The top of a program rep range ("10-12" -> 12, 15 -> 15); null if none.
export function maxRepsOf(r) { const m = /(\d+)\s*$/.exec(String(r ?? "").replace(/\s*each side.*$|\s*\(.*$/i, "")); const n = m ? +m[1] : NaN; return n > 0 && n <= 30 ? n : null; }

export function setFatigue(sets) {
  const kgs = sets.map((s) => Number(s.kg)), reps0 = sets.map((s) => Number(s.reps) || 0);
  if (sets.length >= 2 && kgs.every((k, i) => i === 0 || k < kgs[i - 1])) {
    return { pattern: "descending", weights: kgs, reps: reps0, topKg: kgs[0], lastKg: kgs[kgs.length - 1],
      weightDropPct: kgs[0] ? Math.round((kgs[0] - kgs[kgs.length - 1]) / kgs[0] * 100) : 0,
      repsFellToo: reps0[reps0.length - 1] < reps0[0] };
  }
  const by = {};
  for (const s of sets) { const k = String(s.kg); (by[k] ??= []).push(Number(s.reps) || 0); }
  const top = Object.entries(by).sort((a, b) => b[1].length - a[1].length || Number(b[0]) - Number(a[0]))[0];
  if (!top || top[1].length < 2) return null;
  const reps = top[1], first = reps[0], last = reps[reps.length - 1];
  return { kg: Number(top[0]), reps, first, last, repDropPct: first ? Math.round((first - last) / first * 100) : 0 };
}

export function buildSessionHistory(S, now = new Date(), maxWeeks = 4) {
  const prog = programFor(now), history = [];
  for (let w = 0; w < maxWeeks; w++) {
    const d = new Date(now); d.setDate(d.getDate() - w * 7);
    const weekKey = weekKeyOf(d);
    const weekData = { weekKey, weekLabel: planWeekLabel(weekKey), sessions: {}, sessionDurationMin: {}, sessionNotes: {} };
    let hasData = false;
    // Fast days (Dec 14): planned one-set-less, 70% sessions done on no food.
    // Named per week so the AI never reads them as a stall or a failed start.
    const wkMon = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
    const fastDays = DAYS.filter((day, i) => { const iso = planYmd(new Date(wkMon.getFullYear(), wkMon.getMonth(), wkMon.getDate() + i)); return iso >= FAST_FROM && !!(S.nutrition?.days?.[iso]?.shockProtocol); });
    if (fastDays.length) weekData.fastDays = fastDays;
    for (const [day, dayData] of Object.entries(prog)) {
      const sessData = (S.sessions || {})[day + "_" + weekKey];
      if (!sessData) continue;
      // The user's own words about a session (pain, a busy or broken machine,
      // how a lift felt, a change they want). Sent for EVERY week, and even on
      // a day with nothing logged: it used to be this week only, and only on
      // days with logged exercises, so most notes never reached the AI.
      const note = String(sessData._notes || "").trim();
      const twinges = (sessData._calfTwinges || []).filter(Number.isFinite).length;
      if (note || twinges) { weekData.sessionNotes[day] = { note: note || null, calfTwinges: twinges }; hasData = true; }
      const exs = [];
      for (const ex of (dayData.exercises || [])) {
        const ed = sessData[ex.id];
        if (!ed) continue;
        // Always kg: the hint the AI writes back is kg, and a 120 lbs set read
        // as 120 kg got "progressed" to a weight never lifted.
        const setsDone = (ed.sets || []).filter(s => s.done).map(s => ({ kg: planToKg(s.weight, ed.unit), reps: s.reps })).filter(s => s.kg != null);
        if (setsDone.length || ed.done || ed.skipped) {
          exs.push({ id: ex.id, name: ex.name, target_sets: ex.sets, target_reps: ex.reps, current_hint: ex.hint, sets_logged: setsDone, fatigue: setFatigue(setsDone), working: workingWeight(setsDone.map((s) => ({ kg: s.kg, reps: Number(s.reps) })), targetRepsOf(ex.reps), maxRepsOf(ex.reps)), completed: !!ed.done, skipped: !!ed.skipped });
          hasData = true;
        }
      }
      if (exs.length) {
        weekData.sessions[day] = exs;
        if (sessData._duration) weekData.sessionDurationMin[day] = Math.round(sessData._duration / 60);
      }
    }
    if (hasData) history.push(weekData);
  }
  return history;
}

// Built from the week being PLANNED (planMon), never today's program: on a
// program boundary today's ids match none of next week's.
export function buildApprovedExercises(planMon) {
  const seen = new Set(), list = [];
  for (const [, dayData] of Object.entries(programFor(planMon))) for (const ex of (dayData.exercises || [])) {
    if (ex.cat === "cardio" || ex.cat === "physio") continue;
    const key = ex.name.toLowerCase().trim();
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({ name: ex.name, muscles: ex.muscles || [], hint: ex.hint || "" });
  }
  return list;
}

// Rest days are sent with rest:true, never dropped, or the AI schedules work.
export function buildPlanSnapshot(planMon) {
  const snap = {};
  for (const [day, dayData] of Object.entries(programFor(planMon))) {
    const exs = dayData.exercises || [];
    snap[day] = { label: dayData.label, rest: !exs.some(e => e.cat === "gym"),
      exercises: exs.map(ex => ({ id: ex.id, name: ex.name, cat: ex.cat, sets: ex.sets, reps: ex.reps, hint: ex.hint, muscles: ex.muscles || [] })) };
  }
  return snap;
}

// Best lift per gym exercise in the planned week, joined by the plan's id AND
// the canonical PR slug (S.prs is keyed by name-slug). Always kg.
export function buildPRRecords(S, planMon, todayIso, canonicalId = planStripPrefix) {
  const prs = S.prs || {}, today = new Date(todayIso + "T00:00:00").getTime(), out = [], seen = new Set();
  for (const [, dayData] of Object.entries(programFor(planMon))) for (const ex of (dayData.exercises || [])) {
    if (ex.cat !== "gym") continue;
    const raw = prSlug(ex.name), slug = PR_ALIAS[raw] || raw;
    if (seen.has(slug)) continue;
    seen.add(slug);
    const entries = prs[slug] || prs[canonicalId(ex.id)] || [];
    if (!entries.length) { out.push({ id: ex.id, name: ex.name, slug, hasPR: false }); continue; }
    const best = entries.reduce((b, e) => e.est > b.est ? e : b, entries[0]);
    const days = Math.round((today - new Date(best.date + "T00:00:00").getTime()) / 86400000);
    out.push({ id: ex.id, name: ex.name, slug, hasPR: true, bestKg: kg1(best.weight), reps: best.reps, est1RM: best.est, date: best.date, daysAgo: days, setThisWeek: days <= 7, prCount: entries.length });
  }
  return out;
}

export function buildProgramMeta(planMon) {
  const prog = programFor(planMon);
  const rest = Object.keys(prog).filter(d => !(prog[d].exercises || []).some(e => e.cat === "gym"));
  return { name: PROG_NAME[programKeyFor(planMon)] || "current program", version: programKeyFor(planMon), weekStarting: planYmd(planMon), restDays: rest, trainingDays: Object.keys(prog).filter(d => !rest.includes(d)) };
}

// The full request body for /api/weekly-plan (and the cron).
export function buildPlanPayload(S, { now = new Date(), canonicalId } = {}) {
  const planMon = planMonFor(now), todayIso = isoDate(now), ws = (S.nutrition || {}).weights || {};
  // Flare mode: the AI plans from the lighter week (back-loading lifts gone,
  // one set fewer) and is told to keep it light.
  const flare = !!S.flareSince;
  const snap = buildPlanSnapshot(planMon);
  if (flare) for (const [d, v] of Object.entries(snap)) { const f = flareDay(v); snap[d] = { ...v, exercises: f.exercises.map((ex) => ({ id: ex.id, name: ex.name, cat: ex.cat, sets: ex.sets, reps: ex.reps, hint: ex.hint, muscles: ex.muscles || [] })) }; }
  return {
    sessionHistory: buildSessionHistory(S, now, 4),
    profile: {
      flare: flare ? { since: S.flareSince } : null,
      // Dec 6 (the user): Sunday is a light day, 70% of the AVERAGE working
      // weight each exercise gets Mon-Sat that week, on the same machine.
      sundayLight: isSunLight(planYmd(new Date(planMon.getFullYear(), planMon.getMonth(), planMon.getDate() + 6))) ? { load: SUN_LIGHT_LOAD } : null,
      equipment: GYM, program: buildProgramMeta(planMon), currentPlan: snap,
      prs: buildPRRecords(S, planMon, todayIso, canonicalId), approvedExercises: buildApprovedExercises(planMon),
      weightLog: Object.keys(ws).sort().slice(-8).map(d => ({ date: d, kg: ws[d] })),
      goal: { targetKg: USER.targetKg, byDate: GOAL_CHECKPOINTS[GOAL_CHECKPOINTS.length - 1].by, checkpoints: GOAL_CHECKPOINTS.filter((c) => c.by >= todayIso) },
      // Dec 14: one fast day a week, picked on the day in the app, which then
      // lightens that day's session itself (one set less, 70% loads).
      fastDay: { perWeek: 1, food: 0, setsLess: 1, load: FAST_LOAD }
    }
  };
}

export function sanitizePlan(parsed) {
  const stripped = [];
  for (const [day, exs] of Object.entries(parsed.week_plan || {})) {
    if (!Array.isArray(exs)) continue;
    parsed.week_plan[day] = exs.filter(e => { if (e && e.action === "add" && isBannedExercise(e.name)) { stripped.push(e.name); return false; } return true; });
  }
  if (stripped.length) { parsed.flags = parsed.flags || []; parsed.flags.unshift("Blocked unsafe AI suggestions (spine rules): " + stripped.join(", ")); }
  return parsed;
}

// The AI's week_plan as the stored per-day update lists for the planned week,
// validated against THAT week's program: updates and removes only for ids that
// exist in it, adds kept whole. Same rules applyPendingPlan uses in the app.
export function planToUpdates(parsed, planMon) {
  const prog = programFor(planMon), days = {};
  for (const [day, exercises] of Object.entries(parsed.week_plan || {})) {
    if (!Array.isArray(exercises) || !prog[day] || !DAYS.includes(day)) continue;
    const list = [];
    for (const upd of exercises) {
      if (!upd || !upd.id) continue;
      if (upd.action === "add") { if (!list.find(e => e.id === upd.id)) list.push({ ...upd }); }
      else if (upd.action === "remove") { if (prog[day].exercises.some(e => e.id === upd.id) && !list.find(e => e.id === upd.id)) list.push({ action: "remove", id: upd.id }); }
      else if (prog[day].exercises.some(e => e.id === upd.id)) {
        const stored = list.find(e => e.id === upd.id);
        if (stored) Object.assign(stored, upd); else list.push({ ...upd });
      }
    }
    if (list.length) days[day] = list;
  }
  return { weekKey: weekKeyOf(planMon), prog: programKeyFor(planMon), days };
}
