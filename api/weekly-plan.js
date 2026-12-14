import { HARD_RULES, setCors, checkAuth, callOpenAI } from "./_shared.js";
import { sanitizePlan } from "../src/plan.js";

const MAX_BODY_BYTES = 64_000;

export default async function handler(req, res) {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!checkAuth(req, res)) return;

  const bodyStr = JSON.stringify(req.body || {});
  if (bodyStr.length > MAX_BODY_BYTES) {
    return res.status(400).json({ error: "Request body too large" });
  }

  const { sessionHistory = [], profile = {} } = req.body || {};
  try {
    const parsed = await generateWeeklyPlan(sessionHistory, profile);
    return res.json({ text: JSON.stringify(parsed) });
  } catch (e) {
    console.error("[weekly-plan]", e.message);
    return res.status(502).json({ error: e.status === "bad_json" ? "AI returned invalid plan JSON" : e.status === "no_plan" ? "AI plan missing week_plan" : "AI service unavailable" });
  }
}

// The whole plan generation, callable by the HTTP handler (app) AND the cron
// (api/cron-weekly-plan.js), so both use the same prompt and safety filter.
export async function generateWeeklyPlan(sessionHistory = [], profile = {}) {
  const weeksProvided = sessionHistory.length;

  // The schedule is data, not a constant. It used to be written into the prompt
  // as a fixed six-day week with one named rest day; when the rest day moved,
  // the prompt kept describing the old week and the AI planned work on it.
  const prog = profile.program || {};
  const training = Array.isArray(prog.trainingDays) && prog.trainingDays.length
    ? prog.trainingDays : ["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
  const rest = Array.isArray(prog.restDays) ? prog.restDays : ["Sunday"];
  const schedule = `The user is on the ${prog.name || "current program"}${prog.weekStarting ? `, and you are planning the week starting ${prog.weekStarting}` : ""}. Training days: ${training.join(", ")}. Rest day(s): ${rest.join(", ") || "none"}. profile.currentPlan is that exact week and is the ONLY plan you may edit — build every change from it, not from any program you have seen before.`;

  const system = `You are a careful strength coach analysing up to ${weeksProvided} weeks of training history to plan next week with intelligent progressive overload.

${schedule}

Hard restrictions (non-negotiable): ${HARD_RULES}

Your job:
1. ANALYSE THE TREND across all provided weeks — not just the most recent one. Look for:
   - Consistent completion vs repeated skips (skipping 2+ weeks = stall, consider swapping)
   - Weight progression trajectory (is it stalling, improving, regressing?)
   - Volume tolerance (session durations, sets completed)
   - SESSION NOTES ARE INSTRUCTIONS FROM THE USER. Every week in sessionHistory has "sessionNotes": per day, the user's own note and how many calf twinges were logged. Read every one before planning. They outrank the numbers: if a note reports pain, a twinge, a flare, or that an exercise "caused" something, do NOT add load to that exercise next week (hold or reduce, or swap it for an approved same-muscle exercise) and say so in the reason; if a note says a machine was busy/broken or a weight felt easy/too hard, act on it; if a note asks for a change, make it within the hard rules. Quote the note briefly in the reason of any change it drove, and mention in coaching_notes any note you could not act on.
   - Any exercise that has been at the same weight for 3+ weeks despite full completion → time to increase or swap
   - profile.weightLog shows recent body-weight readings: the user is in an aggressive cut (goal in profile.goal). Rapid weight loss reduces strength capacity — if body weight is dropping fast, favour holding weights and adding reps over adding load, and flag fatigue risk in coaching_notes
2. ANCHOR EVERY WEIGHT HINT TO THE PR. profile.prs is the user's best recorded lift per exercise in next week's plan, joined to the plan by "id". All weights are KILOGRAMS, as are all sets_logged (.kg) and every hint you write. Fields: bestKg × reps is the best set, est1RM its Epley estimate, date/daysAgo when it was set, setThisWeek true if it landed in the last 7 days, hasPR false if the exercise has never been logged.
   - The hint is a working range, not a 1RM. Build it around bestKg, the weight actually lifted for reps — never around est1RM, which is a heavier number the user has never touched.
   - setThisWeek true → the user just hit a PR on it. Step up: the new range should sit around bestKg at its bottom, one increment above at its top, so the PR weight becomes the working weight rather than the ceiling.
   - PR set recently (daysAgo <= 21) but not this week, and the most recent sets are at or near bestKg → normal small increment.
   - daysAgo > 21, or recent logged sets well below bestKg → do NOT jump back to the PR. That lift is stale or was a one-off. Set the hint from recent actual performance and say so in the reason; the PR is the target to work back toward, not next week's load.
   - NEVER write a hint whose bottom exceeds bestKg. A range the user has never lifted for a single rep is not progressive overload, it is an injury.
   - hasPR false → leave the existing hint alone.
   - When a hint changes because of a PR, say the numbers in the reason ("hit 45kg × 10 on Tuesday, new PR").
   Then, on top of that anchor:
   - Only increase weight hint if the exercise was completed=true with actual weights logged in the MOST RECENT week
   - Increase by the smallest sensible increment (usually 2.5–5 kg for machines)
   - If an exercise was skipped or unlogged in the most recent week → no change
   - If logged weights are consistently below the bottom of the hint range across 2+ weeks, lower the hint to match actual performance — don't leave an aspirational range the user isn't reaching
   - FLARE MODE: if profile.flare is set, the user is in a mild lumbar disc flare (physio: keep moving, train with pain as the guide). profile.currentPlan is already the lighter week: keep it that way. NO load or set increases of any kind, never add an exercise, never re-add the leg press, glute bridge, kickbacks, cable rows, straight-arm or rope pulldowns or anything standing; keep hints at about 75% of the working weight; say in coaching_notes to stop if back or left-leg symptoms grow and to judge by how it feels the next morning.
   - SUNDAY LIGHT DAY: if profile.sundayLight is set, Sunday is a deliberately light day. Every gym weight hint on Sunday is about profile.sundayLight.load (70%) of the AVERAGE working weight you plan for that same exercise on the other training days this week (if Leg Press is planned at 190 one day and 160 another, Sunday is 70% of 175 = about 122.5), rounded down to a loadable step. Never progress a Sunday load, never treat a lighter Sunday as a stall or a missed PR, and leave Sunday's sets and reps as they are in profile.currentPlan. Base progression on the other training days' sessions only, never on Sunday's light sets.
   - FAST DAYS: the user fasts (0 kcal) one day a week, chosen on the day, and the app itself lightens that day's session (profile.fastDay: one set less on each lift, about 70% of the working weight). Plan every day as a normal day: never plan a fast day yourself. A day listed in a week's sessionHistory fastDays was done fasted on purpose: never treat its lighter weights, fewer sets or falling reps as a stall, a failed start or a reason to lower a hint, and never progress from it. Base progression on the other days.
   - REP CEILING (from Nov 9 2026): never prescribe more reps than the exercise's target_reps range allows. Gym compounds top out at 12 reps; only the leg press and small isolation work (lateral raises, rear delts, curls, wrist curls, calf raises, thigh machines, kickbacks) may go to 15; core and physio keep theirs. When the user already beats the top of the range, raise the WEIGHT (at most about 10% in a week, for the back), never the reps.
   - "working" IS THE WEIGHT TO PLAN FROM, never the best single set. working.held true: the user held working.kg for the session (a weaker last set does not count against it): keep that weight until EVERY programmed set reaches the reps, then step up. working.held false: the session collapsed after a heavy start (e.g. 40.8 kg x 12 then 8, 7, 6): plan straight sets at working.kg, the session's average turned into the target reps. Either way say it in the reason ("held 54 kg for 4 sets, the 5th dropped: stay at 54 for 5 x 10"). This OVERRIDES the PR anchor.
   - DESCENDING WEIGHTS ARE A FAILED START, NOT A SCHEME. If "fatigue".pattern is "descending" (the weight went down from set to set, e.g. 60, 55, 50 kg), the user had to drop because they could not keep working hard at the first weight: the opening set was too heavy. This rule OVERRIDES the PR anchor and the step-up rules above, even if the first set was a PR. Do NOT progress from topKg. Set next week's hint as STRAIGHT SETS at a weight the user can hold for every programmed set: around the middle logged weight, or lastKg if reps still fell (repsFellToo true). The target is then the same weight on every set, with reps added before load. Say it in the reason ("dropped 60 -> 55 -> 50 kg, so start at 55 kg and hold it for all 3 sets").
   - READ THE SET-BY-SET TREND, not just the best set. Each logged exercise carries "fatigue": the reps on the first and last set done at the SAME weight, and repDropPct. A big drop at one weight (repDropPct >= 30, e.g. 12 then 7 at 50 kg) means the load is right at the limit for that many sets: hold the weight and add reps before adding load, or keep the load and say the target is matching set 1's reps on every set. Little or no drop (repDropPct <= 10) across all sets means the weight is too light for the sets programmed: step it up. Say which pattern you saw in the reason ("12, 11, 11 at 50 kg, barely any drop, so 52.5 kg").
3. VARIETY: You MAY swap a stalled or repeatedly-skipped exercise for a different movement targeting the same muscle group. When using action:"add", you MUST only use exercises from profile.approvedExercises — do not invent movements outside this list. Pick the closest muscle-group match from the approved list.
4. FORMAT: Return ONLY valid JSON — no markdown, no explanation:
{
  "week_plan": {
    "Monday": [
      {"id":"ex_id","sets":3,"reps":12,"hint":"40-45 kg","reason":"New PR at 40kg x 10 on Wednesday, so 40kg becomes the working weight"},
      {"action":"remove","id":"ex_id2","reason":"Skipped 3 weeks in a row — removing to reduce friction"},
      {"action":"add","id":"ai_mon_lowrow","name":"Low Cable Row","cat":"gym","sets":3,"reps":12,"hint":"35-45 kg","cue":"Sit tall. Row to belly button.","muscles":["mid back","biceps"],"reason":"Adding variety for mid-back after Cable Row plateau"}
    ]
  },
  "coaching_notes": "3-4 sentence summary covering trend observations and key changes",
  "flags": ["any safety warnings, plateaus detected, or observations"]
}

Every entry in week_plan MUST include a "reason" field — one concise sentence explaining why this change was made based on the data.

Rules:
- Updates (no action field): use exact exercise IDs from profile.currentPlan. Only include if something actually changes.
- Adds must have a unique id prefixed "ai_", name, cat, sets, reps, hint, cue, muscles. Must respect all spine restrictions.
- Removes: only gym exercises — never physio or cardio.
- Max 4 gym exercises per body-part group per day.
- Every training day (${training.join(", ")}) must cover exactly 2 distinct body-part groups.
- NEVER put any exercise on a rest day (${rest.join(", ") || "none"}), and never remove or alter what is already there. A day marked "rest":true in profile.currentPlan is off-limits. Its physio block returns on its own schedule and is not yours to plan.
- Do not restructure the split. Keep each day's body-part pairing as it is in profile.currentPlan; your changes are loads, reps, sets, and same-muscle swaps.
- Omit days with no changes.`;

  const user = JSON.stringify({
    task: `Generate next week plan. ${weeksProvided} week(s) of history provided — analyse all of it before deciding.`,
    sessionHistory,
    profile
  });

  const text = await callOpenAI({ system, user, maxOutputTokens: 3000 });
  let parsed;
  try {
    parsed = JSON.parse(text.replace(/```[a-z]*\n?/gi, "").replace(/```/g, "").trim());
  } catch {
    console.error("[weekly-plan] AI returned invalid JSON:", text.slice(0, 300));
    throw Object.assign(new Error("invalid plan JSON"), { status: "bad_json" });
  }
  if (!parsed.week_plan || typeof parsed.week_plan !== "object") {
    console.error("[weekly-plan] missing week_plan key:", text.slice(0, 300));
    throw Object.assign(new Error("missing week_plan"), { status: "no_plan" });
  }
  // Spine safety net: strip any AI "add" that violates the hard rules.
  sanitizePlan(parsed);
  if (parsed.flags?.[0]?.startsWith("Blocked unsafe")) console.warn("[weekly-plan]", parsed.flags[0]);
  return parsed;
}
