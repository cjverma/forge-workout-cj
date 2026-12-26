import { ctx } from "./runtime.js";
import { kg1 } from "./constants.js";
import { isGymRestDay } from "./constants.js";

// Personal constants · never rendered in UI
export const USER={birthDate:new Date(1995,7,1),weightKg:130,targetKg:95,heightCm:192,sex:"M",goalDate:new Date(2027,2,22)};
export const ACTIVE_MULT=0.75;

export function isoDate(d){return d.toLocaleDateString("en-CA",{timeZone:"America/Toronto"});}
export function isoToday(){return isoDate(new Date());}

// Fallback when no phase covers a date: date-driven deficit toward 95kg by
// Feb 28, 2027. Inside a phase, phase targets rule (see PHASE ENGINE below).
export function requiredDeficit(lw,daysLeft){return Math.round(Math.max(0,(lw-USER.targetKg)*7700)/daysLeft);}

// ── PHASE ENGINE (2026-07-16) ────────────────────────────────────────────────
// The plan is phase-based: fixed eat/active/resting targets inside each phase,
// colour-banded checkpoints between phases. Identity (id+version) is primary;
// plannedEnd is the immutable authored deadline, effectiveEnd() is derived
// (plannedEnd + extend-pauses). Definitions live here; runtime state
// (S.phaseRun), immutable completion snapshots (S.phaseHistory) and reviews
// ride the settings sync blob. All date math is noon-UTC-anchored on
// YYYY-MM-DD strings so Toronto DST transitions can never shift a day.
// phase_2/phase_3 (v2): revised for the 90kg-by-Feb-21 goal. No
// restingKcal/activeTargetWorkout/activeTargetRest fields — those are only
// ever hand-authored, day-1 estimates that go stale as real BMR falls across
// a 70-83 day phase. Omitted here on purpose so phaseActiveTarget/restingFor
// (below) fall through to the DYNAMIC path: computed live from the latest
// real weigh-in every day, always anchored to this phase's fixed
// phaseRequiredDeficit rather than a frozen number. phase_1 (completed,
// locked) keeps its original flat fields untouched — recomputing history
// live would make it drift with calcAge() as real time passes, see the note
// on phaseActiveTarget below.
// The user's hard goals. The phases above are the steps; these are what the
// card and the AI review hold every phase to.
// Dec 26 2026 (the user: "recalculate target based on current weight and
// time it will take to reach there"): the dates follow the burn plan below.
export const GOAL_CHECKPOINTS=[{kg:102,by:"2027-02-24"},{kg:95,by:"2027-03-22"}];
export const PHASES=[
  {id:"phase_1",version:2,strategy:"fat_loss",curve:"front_loaded",
   start:"2026-07-28",plannedEnd:"2026-09-07",startKg:140,targetKg:128,
   eatKcal:1600,restingKcal:2446,activeTargetWorkout:900,activeTargetRest:390},
  // phase_2 ran Sep 22 -> Oct 15 2026 and is kept as history only: the plan
  // was replaced on Oct 16 by ONE goal (no phases), so its end is cut there.
  // targetKg is the ORIGINAL line's value on Oct 15 (128 -> 107 over Sep 22 ->
  // Nov 30, 70 days inclusive = 2,310/day; 120.8 over these 24 days matches), so
  // the cut-short history keeps its real deficit. 107 made it ~6,700/day.
  {id:"phase_2",version:2,strategy:"fat_loss",curve:"linear",
   start:"2026-09-22",plannedEnd:"2026-10-15",startKg:128,targetKg:120.8,
   eatKcal:1600},
  // The first one-goal line (128.5 -> 95 by Mar 1), HISTORY since Oct 20: the
  // user reset it. Cut at Oct 19 with targetKg 127.52 so these four days keep
  // their real ~1,883/day deficit (same trick as phase_2).
  {id:"goal_v1",name:"Goal · 95 kg by Mar 1",version:3,strategy:"fat_loss",curve:"linear",
   start:"2026-10-16",plannedEnd:"2026-10-19",startKg:128.5,targetKg:127.52,
   eatKcal:1500},
  // The 130 -> 95 by Feb 20 line, HISTORY since Oct 26 (user reset it to two
  // hard checkpoints). Cut at Oct 26 (the 5 kg plan starts Oct 27, user Oct
  // 28) with targetKg 128.02 so these seven days keep their real ~2,173/day
  // deficit (same trick as goal_v1 and phase_2).
  {id:"goal",name:"Goal: 95 kg by Feb 20",version:4,strategy:"fat_loss",curve:"linear",
   start:"2026-10-20",plannedEnd:"2026-10-26",startKg:130,targetKg:128.02,
   eatKcal:1500},
  // THE plan from Oct 26 2026: 5 kg phases from 130 kg (user, Oct 26) to
  // the hard goal of 95 kg by Feb 28 2027 (user, Oct 27: "95 by February end
  // is still required"). Oct 26 -> Feb 28 is 126 days = seven 18-day phases,
  // each 5 x 7,700 / 18 = 2,139 kcal/day (~1.94 kg/week). Every phase eats
  // 1,500; the Watch active target is solved daily from the real resting
  // burn (~1,120 active on a 2,800 resting day). Phase k starts at the
  // previous phase's target the day after it ends, so the line is continuous
  // and lands on 95 kg exactly on Feb 28. Names carry no "·".
  // Oct 27 (user): eat 1,200 on Sunday (the rest day), 1,500 Mon-Sat
  // (eatKcalRest), and plan with resting burn FIXED at 2,700 (restingKcal):
  // the Watch's resting figure is an estimate, not a measurement. With the
  // week averaging 1,457 eaten, the Watch active target is ~1,300 Mon-Sat and
  // ~560 on Sunday; the deficit stays a flat 2,139 a day on average. (Oct 26-27 it
  // was 21-day then 19-day phases; replaced before any phase closed.)
  // Oct 28 (user): "change start date of plan to 27th instead of 26th". The
  // phase ends and 95 by Feb 28 stay, so phase 1 is 17 days (Oct 27 - Nov 12,
  // ~2,265 kcal/day); phases 2-7 are unchanged at 18 days and 2,139.
  // Dec 6 (user): "today it should be around 120.9 kg. Recalculate plans from
  // this weight, recalculate deficit needed and keep end goal and goal date
  // same". Phase 3 as first planned (120 -> 115 by Dec 18) is HISTORY, cut at
  // Dec 5 (p5h_3, history:true, not a phase of its own: no celebration, not
  // counted as one of the seven). targetKg 118.611 keeps those five days at
  // their real 2,139/day (same trick as goal_v1). From Dec 6 the line restarts
  // at 120.9 and lands on 95 on Feb 28: 25.9 kg in 85 days, ~2,346 kcal/day
  // on average. The 5 kg targets stay round (115/110/105/100/95), so each
  // phase gets days in proportion to its kilos: 19/16/16/17/17, giving
  // 2,265-2,406 a day; the two 17-day phases are the last two, when a lower
  // body weight burns less at rest. Food is unchanged (1,400 Mon-Sat, 1,200
  // Sunday): the extra deficit comes from the Watch active targets.
  // Dec 14 (user): first asked for 99 kg by Jan 31 (~3,100/day on 1,000 kcal);
  // after seeing what it takes, "lets do 102 kg": 102 by Jan 31 from 118.7 kg
  // that day, food 1,200 a day until then, 95 by Feb 28 kept. Phase 3 as
  // planned on Dec 6 is HISTORY, cut at Dec 13 (p5h_3b; targetKg 118.416
  // keeps those eight days at their real ~2,391/day). From Dec 14: 118.7 ->
  // 102 in the 49 days to Jan 31, ~2,624 kcal/day on average, round targets
  // 115/110/105/102 with days in proportion to the kilos (11/15/14/9: phases
  // 2,567-2,750 a day). At 1,200 kcal food and 2,650 resting that is
  // ~1,600-1,860 Watch active a day. Phase 7 (Feb 1-28, 102 -> 95, ~1,925 a
  // day) eats 1,400 again.
  // Dec 26 (user, weigh-in 118.9): "EAT WHAT I BURN" (see BURN_FROM below):
  // resting is BMR from weight and height, the day's deficit IS that resting
  // burn, food allowed = 70% of the Watch active. Phase 3 as planned on Dec 14
  // (not reached, ended Dec 24) and Dec 25 of phase 4 are HISTORY (p5h_3c,
  // p5h_4; 114.6666 keeps Dec 25 at its 2,567). From Dec 26 the line is
  // re-timed from 118.9 at BMR-sized days (~2,240 falling to ~2,000 at 95):
  // 115 Jan 8, 110 Jan 26, 105 Feb 13, 102 Feb 24, 95 Mar 22.
  ...[
    [1,"2026-10-27","2026-11-12",130,125,7],
    [2,"2026-11-13","2026-11-30",125,120,7],
    ["h_3","2026-12-01","2026-12-05",120,118.611,7],
    ["h_3b","2026-12-06","2026-12-13",120.9,118.416,8],
    ["h_3c","2026-12-14","2026-12-24",118.7,115,9,1200,"Phase 3 of 7: 115 kg by Dec 24 (third plan)"],
    ["h_4","2026-12-25","2026-12-25",115,114.6666,9,1200,"Phase 4 of 7: 110 kg by Jan 8 (third plan)"],
    [3,"2026-12-26","2027-01-08",118.9,115,10],
    [4,"2027-01-09","2027-01-26",115,110,10],
    [5,"2027-01-27","2027-02-13",110,105,10],
    [6,"2027-02-14","2027-02-24",105,102,10],
    [7,"2027-02-25","2027-03-22",102,95,10],
  ].map(([n,start,plannedEnd,startKg,targetKg,version,eat,hname])=>({id:typeof n==="number"?"p5_"+n:"p5"+n,
    name:typeof n==="number"?`Phase ${n} of 7: ${targetKg} kg by ${new Date(plannedEnd+"T12:00:00Z").toLocaleDateString("en-US",{month:"short",day:"numeric",timeZone:"UTC"})}`:hname||(n==="h_3"?"Phase 3 of 7: 115 kg by Dec 18 (first plan)":"Phase 3 of 7: 115 kg by Dec 24 (second plan)"),
    ...(typeof n==="number"?{}:{history:true}),
    version,strategy:"fat_loss",curve:"linear",start,plannedEnd,startKg,targetKg,eatKcal:eat||1500,eatKcalRest:eat||1200,restingKcal:2700})),
];
// The 5 kg plan's first day (Oct 27, user Oct 28: "plan didn't start from
// Oct 26, so missing that shouldn't matter"). In the week it starts, days
// before it are not counted by the habits or the deficit tracker.
export const PLAN_START=PHASES.find(p=>p.id==="p5_1").start;
// First day a week's counts start from: Monday, or PLAN_START in its week.
export function weekCountFrom(monIso){return monIso<PLAN_START&&addDaysIso(monIso,6)>=PLAN_START?PLAN_START:monIso;}
function phaseStore(){
  if(typeof S!=="undefined")return S;
  return ctx.getS();
}
export function noonUTC(iso){return new Date(iso+"T12:00:00Z");}
export function daysBetween(aIso,bIso){return Math.round((noonUTC(bIso)-noonUTC(aIso))/86400000);}
export function addDaysIso(iso,n){const d=noonUTC(iso);d.setUTCDate(d.getUTCDate()+n);return d.toISOString().split("T")[0];}
// Read-only accessor — never writes to S; mutations go through explicit actions
export function getPhaseRun(id){const S=phaseStore();return(S.phaseRun&&S.phaseRun[id])||{pauses:[],completedAt:null,outcome:null,locked:false};}
export function ensurePhaseRun(id){const S=phaseStore();S.phaseRun=S.phaseRun||{};S.phaseRun[id]=S.phaseRun[id]||{pauses:[],completedAt:null,outcome:null,locked:false};return S.phaseRun[id];}
// Whole days consumed by extend:true pauses (open pauses count up to `uptoIso`)
export function pausedDaysExtend(p,uptoIso){
  let n=0;
  for(const pa of getPhaseRun(p.id).pauses){
    if(!pa.extend)continue;
    const end=pa.resumed||uptoIso;
    n+=Math.max(0,daysBetween(pa.start,end));
  }
  return n;
}
export function effectiveEnd(p,todayIso){return addDaysIso(p.plannedEnd,pausedDaysExtend(p,todayIso||isoToday()));}
// planned | active | paused | completed | locked
export function phaseState(p,todayIso){
  const run=getPhaseRun(p.id);const t=todayIso||isoToday();
  if(run.locked)return"locked";
  if(run.completedAt)return"completed";
  if(run.pauses.some(pa=>!pa.resumed))return"paused";
  if(t<p.start)return"planned";
  if(t>effectiveEnd(p,t))return"completed";
  return"active";
}
export function phaseFor(dateIso){
  return PHASES.find(p=>{
    const run=getPhaseRun(p.id);
    if(run.locked||run.completedAt)return false;
    return dateIso>=p.start&&dateIso<=effectiveEnd(p,dateIso);
  })||null;
}
// Declarative curve shapes → per-day loss shares (no magic arrays). Linear
// interpolation of a start→end rate multiplier, normalised to sum to 1 so the
// cumulative curve lands exactly on targetKg at the phase end.
export function curveWeights(shape,nDays){
  const ends={front_loaded:[1.35,0.75],moderate:[1.15,0.85],linear:[1,1],back_loaded:[0.75,1.35]};
  const[a,b]=ends[shape]||ends.linear;
  const w=[];
  for(let i=0;i<nDays;i++){const t=nDays>1?i/(nDays-1):0;w.push(a+(b-a)*t);}
  const sum=w.reduce((s,x)=>s+x,0)||1;
  return w.map(x=>x/sum);
}
export function phaseCurveKg(p,dateIso){
  const end=effectiveEnd(p,dateIso);
  const total=Math.max(1,daysBetween(p.start,end));
  const dIn=Math.min(Math.max(daysBetween(p.start,dateIso),0),total);
  const w=curveWeights(p.curve,total);
  const lost=(p.startKg-p.targetKg)*w.slice(0,dIn).reduce((s,x)=>s+x,0);
  return Math.round((p.startKg-lost)*10)/10;
}
export function phaseCorridor(p,dateIso){const e=phaseCurveKg(p,dateIso);return{expected:e,lo:Math.round((e-1)*10)/10,hi:Math.round((e+1)*10)/10};}
// Was hardcoded to Sunday. Southpaw makes WEDNESDAY the rest day and Sunday a
// full Legs & Core session, so the old rule handed out the rest-day active
// target (650) on leg day and the workout target (1500) on the rest day, an
// 850 kcal error in both directions every week, plus skewed adherence counts.
// Now derived from whatever the program actually schedules.
// Rest day for TARGETS (food, Watch active, the workouts habit): no gym work,
// or a Sunday from SUN_MIX_FROM. Sunday became a full-body machine day on
// Nov 29 2026 and the user kept its rest-day food (1,200) and active (~560)
// targets: the session is extra deficit, never a missed day.
// Same date as SUN_MIX_FROM in constants.js (kept here so the engine stays
// self-contained; test.js checks the two match).
const SUN_REST_TARGETS_FROM="2026-11-29";
// Dec 6 2026 (the user, with the re-plan from 120.9 kg): "consider Sunday a
// workout day as well". From this date Sunday gets the training-day targets
// (food 1,400, the same Watch active target as Mon-Sat), so the week's active
// work is spread over seven days instead of six. Earlier Sundays keep 1,200.
export const SUN_WORKOUT_TARGETS_FROM="2026-12-06";
export function isRestDay(dateIso){
  if(dateIso>=SUN_REST_TARGETS_FROM&&dateIso<SUN_WORKOUT_TARGETS_FROM&&new Date(dateIso+"T12:00:00Z").getUTCDay()===0)return true;
  return isGymRestDay(dateIso);
}
// Rest days a week for TARGETS: one (Sunday) until SUN_WORKOUT_TARGETS_FROM, then none.
export function restDaysPerWeek(dateIso){return dateIso&&dateIso>=SUN_WORKOUT_TARGETS_FROM?0:1;}
// The day's food target: a phase may eat less on the rest day (eatKcalRest).
// Nov 18 2026 (the user): "decrease overall calories to 1,400 a day eaten,
// keep active calories as is". From EAT_CUT_FROM the 5 kg phases eat 1,400 on
// training days (Sunday stays 1,200). eatKcalAvg below is NOT changed: it is
// what the Watch active target is solved from, so the active targets stay
// exactly where they were and the extra 100 kcal is extra deficit.
// Fast day (Dec 14 2026, the user: "for fast days, lower workout requirement
// too. Once a week lets do fasting"). The old shock-day switch
// (nutrition.days[d].shockProtocol, synced as nutrition_day_meta.shock) marks
// it; from FAST_FROM a marked day eats 0 and the Watch active target is solved
// against 0 food, so the day's planned deficit is unchanged and the target
// drops to about 0 (skipping 1,200 kcal of food covers it). One a Mon-Sun
// week (fastDayInWeek). Earlier shock days keep their old 1,200 meaning.
export const FAST_FROM="2026-12-14",FAST_LOAD=0.7;
export function isFastDay(dateIso){
  if(!dateIso||dateIso<FAST_FROM)return false;
  try{return !!phaseStore()?.nutrition?.days?.[dateIso]?.shockProtocol;}catch(_){return false;}
}
// The fast day already used in dateIso's Mon-Sun week, other than dateIso.
export function fastDayInWeek(dateIso){
  const dow=(new Date(dateIso+"T12:00:00Z").getUTCDay()+6)%7;
  for(let i=0;i<7;i++){const d=addDaysIso(dateIso,i-dow);if(d!==dateIso&&isFastDay(d))return d;}
  return null;
}
// EAT WHAT I BURN (Dec 26 2026, the user: "set deficit daily to 2200, also
// calculate BMR automatically based on weight and height, no following watch;
// active calories stays at 70%; I can only eat what I burn"; then "my resting
// calorie will always be my deficit", no minimum). From BURN_FROM:
// - resting = BMR (Mifflin-St Jeor, 192 cm, age on the day, the latest
//   weigh-in on or before it), never the Watch's resting figure;
// - the day's planned deficit = that resting burn (~2,240 at 118.9 kg);
// - food allowed = 70% of the day's Watch active (0 until active is logged);
// - the "active target" is the day's logged active, so every "active needed"
//   (target + (eaten - food)/70%) reads eaten/70%: burn that to cover the food.
// A fast day still eats 0. Earlier days keep their own targets.
export const BURN_FROM="2026-12-26";
export function isBurnDay(dateIso){return !!dateIso&&dateIso>=BURN_FROM;}
function ageOn(dateIso){const t=new Date(dateIso+"T12:00:00Z"),b=USER.birthDate;let a=t.getUTCFullYear()-b.getFullYear();if(t.getUTCMonth()<b.getMonth()||(t.getUTCMonth()===b.getMonth()&&t.getUTCDate()<b.getDate()))a--;return a;}
export function weightOn(dateIso){
  const ws=phaseStore()?.nutrition?.weights||{};
  const k=Object.keys(ws).filter(d=>d<=dateIso&&ws[d]!=null&&Number.isFinite(Number(ws[d]))).sort().pop();
  return k?Number(ws[k]):118.9;
}
export function bmrOn(dateIso){return Math.round(10*weightOn(dateIso)+6.25*USER.heightCm-5*ageOn(dateIso)+5);}
function dayActive(dateIso){const v=Number(phaseStore()?.nutrition?.days?.[dateIso]?.active);return Number.isFinite(v)&&v>0?v:0;}
export function burnFood(dateIso){return isFastDay(dateIso)?0:Math.round(activeMult(dateIso)*dayActive(dateIso));}
export const EAT_CUT_FROM="2026-11-18",EAT_CUT_KCAL=1400;
export function eatKcalFor(p,dateIso){
  if(isFastDay(dateIso))return 0;
  if(isBurnDay(dateIso))return burnFood(dateIso);
  if(p.eatKcalRest!=null&&isRestDay(dateIso))return p.eatKcalRest;
  if(p&&/^p5h?_/.test(p.id||"")&&dateIso>=EAT_CUT_FROM)return Math.min(p.eatKcal,EAT_CUT_KCAL);
  return p.eatKcal;
}
// The week's average food target, which is what the fixed daily deficit is
// solved against: one rest day a week, none from SUN_WORKOUT_TARGETS_FROM.
export function eatKcalAvg(p,dateIso){const r=restDaysPerWeek(dateIso);return p.eatKcalRest!=null?((7-r)*p.eatKcal+r*p.eatKcalRest)/7:p.eatKcal;}
// BMR for a specific phase+date. A COMPLETED phase (e.g. phase_1) keeps its
// authored restingKcal untouched rather than recomputing live — calcBMR()
// depends on calcAge(), which reads real "now", so live-recomputing a
// historical date would make that history silently drift a year from now
// purely because a birthday passed. A phase with no restingKcal authored
// (the dynamic path, phase_2/phase_3 onward) computes real BMR from the
// latest actual weigh-in, falling back to the phase's own startKg only when
// nothing has been logged yet.
// Dec 8 2026 (the user: "placeholder value that stays as default unless
// value received through api is more than 2650"): from that day the 5 kg
// phases plan with 2,650, and 2,650 is also a FLOOR for the day's actual
// resting: a logged (HealthKit or typed) value counts only when above it.
// Earlier days keep 2,700 and their logged values as-is, so past deficits
// and targets never move.
export const RESTING_CUT_FROM="2026-12-08",RESTING_CUT_KCAL=2650;
export function plannedResting(p,dateIso){
  if(isBurnDay(dateIso))return bmrOn(dateIso);
  if(p.restingKcal==null)return null;
  return /^p5h?_/.test(p.id)&&dateIso&&dateIso>=RESTING_CUT_FROM?RESTING_CUT_KCAL:p.restingKcal;
}
export function restingForPhase(p,dateIso){
  if(isBurnDay(dateIso))return bmrOn(dateIso);
  if(p.restingKcal!=null)return plannedResting(p,dateIso);
  // A manually entered resting-calorie override (saveBurn's "resting" field,
  // src/nutrition.js) already fed the display's actual-deficit line via
  // restingFor(), but this planning path — which SOLVES the active-calorie
  // target from the resting figure — never checked it, so the override had
  // no effect on the number that actually matters: calcBMR()'s generic
  // Mifflin-St Jeor formula can understate real resting burn by hundreds of
  // kcal for someone this size, which inflates the solved active target to
  // compensate for a gap that isn't real, and — if hit — overshoots the
  // phase's actual required deficit by the same amount every day.
  const ovr=phaseStore().nutrition?.days?.[dateIso]?.restingOverride;
  return ovr!=null?ovr:restingDefaultFor(dateIso);
}
// Resting burn for a day with nothing logged: the average of the user's last
// 5 logged resting values (manual or HealthKit, both land in restingOverride)
// on or before that day, else 2,800 (their measured figure). The formula
// (Mifflin-St Jeor, ~2,300 for them) understated it by ~500 kcal, which
// inflated every solved active target. Oct 2026, the user's choice.
export const RESTING_FALLBACK=2700;  // the user's standard figure (Oct 27; was 2,800); 2,650 from RESTING_CUT_FROM
export function restingDefaultFor(dateIso){
  const days=phaseStore().nutrition?.days||{};
  const vals=Object.keys(days).filter(d=>d<=dateIso&&days[d]?.restingOverride!=null).sort().slice(-5).map(d=>Number(days[d].restingOverride)).filter(Number.isFinite);
  return vals.length?Math.round(vals.reduce((a,b)=>a+b,0)/vals.length):(dateIso>=RESTING_CUT_FROM?RESTING_CUT_KCAL:RESTING_FALLBACK);
}
// Active-calorie target for a specific phase+date, split workout/rest. A
// phase with authored activeTargetWorkout/Rest (phase_1, historical) returns
// those untouched, same reasoning as restingForPhase. A phase without them
// solves BACKWARD from phaseRequiredDeficit (the phase's one fixed daily
// target — deliberately not recomputed, see the note above it) and today's
// live restingForPhase: whatever's needed to close that gap, split
// workout:rest in the same 7:3 ratio every authored phase already used
// (900:390, 840:360, 780:330 all reduce to 7:3). The number this produces
// rises smoothly as real BMR falls through the phase, instead of jumping at
// two hand-picked boundaries, and self-corrects if a weigh-in comes in
// lighter or heavier than expected rather than silently drifting off target.
export function phaseActiveTargets(p,dateIso){
  if(isBurnDay(dateIso)){const a=isFastDay(dateIso)?0:Math.round(dayActive(dateIso));return{workout:a,rest:a};}
  if(p.activeTargetWorkout!=null&&p.activeTargetRest!=null)
    return{workout:p.activeTargetWorkout,rest:p.activeTargetRest};
  const req=phaseRequiredDeficit(p);
  const resting=restingForPhase(p,dateIso);
  const blended=Math.max(0,(req-resting+(isFastDay(dateIso)?0:eatKcalAvg(p,dateIso)))/activeMult(dateIso));
  // A rest day is 3/7 of a training day: 7 x blended = (7-r) x w + r x 3w/7,
  // so w = 49 x blended / (49 - 4r); r=1 is the old 49/45, r=0 is blended.
  const r=restDaysPerWeek(dateIso);
  const workout=Math.round(blended*49/(49-4*r));
  const rest=Math.round(3*workout/7);
  return{workout,rest};
}
export function phaseActiveTarget(p,dateIso){
  const t=phaseActiveTargets(p,dateIso);
  return isRestDay(dateIso)?t.rest:t.workout;
}
// ── DEFICIT FROM LOGGED DATA ────────────────────────────────────────────────
// What the day ACTUALLY produced, from what you logged: resting (per-day
// override if present, else the phase figure), active calories discounted by
// ACTIVE_MULT because wearables overstate them, minus what you ate.
// Returns null when nothing was eaten, i.e. the day is unlogged rather than
// perfect, so callers can skip it instead of scoring a phantom deficit.
// A day's deficit only COUNTS when everything that produces it was logged:
// food, the workout (training days only), Watch active and resting. With any
// of them missing the number is a guess (no food reads as a huge deficit, no
// active as a small one), so the day is left out of weekly totals and the
// missing pieces are named instead (user, Oct 27). `trained` comes from the
// caller (the app's trainedOn, the email's session check). `expected` is
// what the plan needs from that day: the phase's daily deficit at the fixed
// resting figure, the day's food target and its Watch active target.
export function dayDeficitCheck(dateIso,trained){
  const nd=phaseStore().nutrition?.days?.[dateIso]||{};
  const eaten=(nd.items||[]).reduce((a,i)=>a+(Number(i.kcal)||0),0);
  const p=phaseFor(dateIso);
  const expected=p?phaseDayDeficit(p,dateIso):null;
  // Resting: the number the user entered for the day (the Watch's actual),
  // else the phase's standard 2,700 (Oct 28, the user: "why would I need
  // standard over actual"). The plan side (expected) stays at 2,700: that is
  // what the targets were solved with. Only a phase without a standard
  // figure needs resting logged.
  const burn=isBurnDay(dateIso);
  const fixed=burn?bmrOn(dateIso):p&&p.restingKcal!=null?Number(plannedResting(p,dateIso)):null;
  const logged=!burn&&Number(nd.restingOverride)>0?loggedResting(dateIso,nd):null;
  const missing=[];
  if(!(eaten>0))missing.push("food");
  // No workout requirement (Nov 29, the user: "even if I don't hit start
  // workout, as long as there's active calories and food logged, we need to
  // count that"): a skipped-workout day is usually a smaller deficit, so
  // leaving it out inflated the week. The deficit already comes from the
  // Watch active number, which covers whatever was or wasn't done.
  if(!(Number(nd.active)>0))missing.push("active");
  if(fixed==null&&logged==null)missing.push("resting");
  if(missing.length)return{complete:false,missing,expected,deficit:null};
  const resting=logged!=null?logged:fixed;
  return{complete:true,missing,expected,deficit:Math.round(resting+activeMult(dateIso)*Number(nd.active)-eaten)};
}
// ── WATCH CALIBRATION (Oct 27) ──────────────────────────────────────────────
// The 75% applied to Watch active is a guess. The scale is the truth: over
// the last 4 weeks (never the plan's first 2, which are mostly water), the
// weight actually lost implies a real daily deficit; with food and resting
// known, that pins down how much of the Watch's active number was real.
// Needs 3+ weeks of window, 14+ days with food and active logged, and a
// weigh-in near each end. Clamped to 50-100% so one odd week can't swing it.
export const CAL_FROM="2026-11-09",CAL_MIN_SPAN=21,CAL_MIN_DAYS=14;
// Nov 19 2026 (the user: "bring down active calories to 70%"): from this day
// only 70% of the Watch's active number counts (75% before; past days keep
// it). It is also the ceiling for the calibration: the scale can show the
// Watch counts even less, never more. Targets solved from it go up to match.
export const ACTIVE_MULT_FROM="2026-11-19",ACTIVE_MULT_NEW=0.70;
export function activeMultBase(dateIso){return dateIso&&dateIso>=ACTIVE_MULT_FROM?ACTIVE_MULT_NEW:ACTIVE_MULT;}
const _calMemo=new Map();
export function activeCalibration(dateIso){
  const st=phaseStore(),days=st?.nutrition?.days||{},ws=st?.nutrition?.weights||{};
  const t=dateIso||isoToday();
  const key=t+"|"+Object.keys(days).length+"|"+Object.keys(ws).length;
  if(_calMemo.has(key))return _calMemo.get(key);
  const res=(()=>{
    const end=addDaysIso(t,-1);
    let start=addDaysIso(end,-27);if(start<CAL_FROM)start=CAL_FROM;
    const span=daysBetween(start,end);
    if(span+1<CAL_MIN_SPAN)return{ready:false,mult:activeMultBase(t),readyOn:addDaysIso(CAL_FROM,CAL_MIN_SPAN)};
    let n=0,sumR=0,sumA=0,sumF=0;
    for(let i=0;i<=span;i++){
      const d=addDaysIso(start,i),nd=days[d]||{};
      const f=(nd.items||[]).reduce((a,x)=>a+(Number(x.kcal)||0),0),a=Number(nd.active)||0;
      if(!(f>0&&a>0))continue;
      const p=phaseFor(d);n++;sumF+=f;sumA+=a;
      sumR+=restingFor(d,nd);
    }
    const w0=sevenDayAvg(addDaysIso(start,3)),w1=sevenDayAvg(end);
    if(n<CAL_MIN_DAYS||w0==null||w1==null)return{ready:false,mult:activeMultBase(t),readyOn:null,days:n};
    const R=sumR/n,A=sumA/n,F=sumF/n;
    const realDef=(w0-w1)*7700/Math.max(1,span-3);
    const raw=(realDef-R+F)/A;
    const mult=Math.round(Math.min(activeMultBase(t)<ACTIVE_MULT?activeMultBase(t):1,Math.max(0.5,raw))*100)/100;
    return{ready:true,mult,raw:Math.round(raw*100)/100,days:n,lostKg:Math.round((w0-w1)*10)/10,
      predictedKg:Math.round((R+ACTIVE_MULT*A-F)*Math.max(1,span-3)/7700*10)/10};
  })();
  if(_calMemo.size>400)_calMemo.clear();
  _calMemo.set(key,res);return res;
}
// FIXED, never from the weight trend (Nov 30 2026, the user: "keep
// calculation at 70% for calories burned. Changing based on weight loss makes
// plan unsustainable"): the calibration below turned on that day and moved
// every active target. 70% from Nov 19, 75% before. activeCalibration stays
// for reference only; nothing reads its mult.
export function activeMult(dateIso){return activeMultBase(dateIso);}
export function actualDeficit(dateIso){
  const S=phaseStore();
  const nd=S.nutrition?.days?.[dateIso]||{};
  const eaten=(nd.items||[]).reduce((a,i)=>a+(i.kcal||0),0);
  if(!eaten)return null;
  return Math.round(restingFor(dateIso,nd)+activeMult(dateIso)*(nd.active||0)-eaten);
}

// What the phase requires per day, FIXED for the whole phase: the weight it has
// to shed divided by its length. Phase 1 is 12 kg over 42 days = 2,200 kcal/day.
//
// Deliberately not recomputed from the latest weight and days remaining. An
// adaptive figure moves the goalposts under you: get ahead and the bar drops,
// so a good week quietly lowers the standard and compliance always hovers near
// the same number regardless of effort. A fixed target means being ahead
// actually reads as ahead.
//
// Derived from the phase definition rather than typed in as a constant, so it
// can never contradict that phase's own startKg/targetKg/dates.
// A phase's weight target is REACHED on the first day, inside the phase, where
// the average of the weigh-ins logged that day and the two before (at least
// two, including that day's) is at or under the target (Nov 10, the user hit
// 125.0 on day 15 of 17: "your approach is right", one reading is not enough,
// weight swings 0.5-1 kg with water and salt). The calendar never moves: the
// next phase still starts the day after this one's planned end, so reaching
// early banks the gap as "ahead of the line".
export function avg3(dateIso,weights){
  const ws=weights||phaseStore().nutrition?.weights||{};
  if(ws[dateIso]==null||isNaN(Number(ws[dateIso])))return null;
  const v=[0,1,2].map(i=>ws[addDaysIso(dateIso,-i)]).filter(x=>x!=null&&!isNaN(Number(x))).map(Number);
  return v.length>=2?Math.round(v.reduce((a,b)=>a+b,0)/v.length*10)/10:null;
}
export function phaseReached(p,todayIso,weights){
  if(!p)return null;
  const t=todayIso||isoToday(),end=effectiveEnd(p,t),last=t<end?t:end;
  for(let d=p.start;d<=last;d=addDaysIso(d,1)){
    const a=avg3(d,weights);
    if(a!=null&&a<=p.targetKg)return{date:d,avg:a,daysEarly:Math.max(0,daysBetween(d,end)),days:daysBetween(p.start,d)+1};
  }
  return null;
}
export function phaseRequiredDeficit(p){
  if(!p)return 0;
  const days=Math.max(1,daysBetween(p.start,p.plannedEnd)+1);
  return Math.max(0,Math.round((p.startKg-p.targetKg)*7700/days));
}

export function phaseDayDeficit(p,dateIso){if(isBurnDay(dateIso))return restingForPhase(p,dateIso);return Math.round(restingForPhase(p,dateIso)+activeMult(dateIso)*phaseActiveTarget(p,dateIso)-eatKcalFor(p,dateIso));}
// The resting figure a day's ACTUAL deficit uses: the logged value, floored
// at 2,650 from RESTING_CUT_FROM (null when nothing is logged).
export function loggedResting(dateIso,dayData){
  if(isBurnDay(dateIso))return null; // BMR from weight and height, never the Watch
  const v=dayData&&dayData.restingOverride!=null&&dayData.restingOverride!==""?Number(dayData.restingOverride):null;
  if(v==null||!Number.isFinite(v))return null;
  return dateIso&&dateIso>=RESTING_CUT_FROM?Math.max(RESTING_CUT_KCAL,v):v;
}
export function restingFor(dateIso,dayData){
  if(isBurnDay(dateIso))return bmrOn(dateIso);
  const lg=loggedResting(dateIso,dayData);
  if(lg!=null)return lg;
  const p=phaseFor(dateIso);
  return p?restingForPhase(p,dateIso):restingDefaultFor(dateIso);
}
export function sevenDayAvg(dateIso){
  const S=phaseStore();
  const ws=S.nutrition.weights||{};const t=dateIso||isoToday();
  const vals=[];
  for(let i=0;i<7;i++){const d=addDaysIso(t,-i);if(ws[d]!=null)vals.push(Number(ws[d]));}
  return vals.length?Math.round(vals.reduce((s,x)=>s+x,0)/vals.length*10)/10:null;
}
export function phaseKgPerDay(p){const total=daysBetween(p.start,p.plannedEnd);return total?(p.startKg-p.targetKg)/total:0;}
// Exact comparison, no band and no averaging: the latest weigh-in the user
// entered (on or before the given day, inside the phase) against the curve's
// exact value for THAT weigh-in's date. diff>0 = lighter than planned (ahead).
// Comparing an older weigh-in to today's curve point would read as "behind"
// just because days passed without a weigh-in, so the date is carried too.
export function weightVsCurve(p,todayIso){
  const ws=phaseStore().nutrition?.weights||{};const t=todayIso||isoToday();
  const d=Object.keys(ws).filter(k=>k>=p.start&&k<=t&&ws[k]!=null).sort().pop();
  if(!d)return null;
  const r1=x=>Math.round(Number(x)*10)/10,kg=r1(ws[d]),expected=r1(phaseCurveKg(p,d));
  return{date:d,kg,expected,diff:Math.round((expected-kg)*10)/10};
}
export function bankedDays(p,todayIso){
  const w=weightVsCurve(p,todayIso);
  const rate=phaseKgPerDay(p);
  if(!w||!rate)return null;
  return{kg:w.diff,days:Math.round(w.diff/rate)};
}
export function projectedFinish(todayIso){
  const S=phaseStore();
  const ws=S.nutrition.weights||{};const t=todayIso||isoToday();
  const pts=[];
  for(let i=0;i<21;i++){const d=addDaysIso(t,-i);if(ws[d]!=null)pts.push({x:-i,y:Number(ws[d])});}
  if(pts.length<10)return{status:"stabilizing"};
  const p14=pts.filter(pt=>pt.x>=-13);
  const n=p14.length,sx=p14.reduce((s,pt)=>s+pt.x,0),sy=p14.reduce((s,pt)=>s+pt.y,0);
  const sxx=p14.reduce((s,pt)=>s+pt.x*pt.x,0),sxy=p14.reduce((s,pt)=>s+pt.x*pt.y,0);
  const denom=n*sxx-sx*sx;
  if(!denom)return{status:"stabilizing"};
  const slope=(n*sxy-sx*sy)/denom;
  const cur=sevenDayAvg(t);
  if(slope>=-0.01||cur==null)return{status:"stabilizing"};
  const days=Math.ceil((cur-USER.targetKg)/(-slope));
  const date=addDaysIso(t,days);
  return{status:"ok",date,confidence:pts.length>=14?"High":"Medium",deltaDays:daysBetween(date,isoDate(USER.goalDate))};
}
// ── END PHASE ENGINE ─────────────────────────────────────────────────────────

export function calcAge(){const n=new Date();let a=n.getFullYear()-USER.birthDate.getFullYear();if(n<new Date(n.getFullYear(),USER.birthDate.getMonth(),USER.birthDate.getDate()))a--;return a;}
export function calcBMR(w){return Math.round(10*w+6.25*USER.heightCm-5*calcAge()+5);}
// The single protein target, replacing five independently hardcoded numbers
// (130/143/160/190/130) that used to disagree across the drawer chart, the
// nutrition-tab chart, compliance scoring, the streak milestone and the
// server diet-review prompt. Dosed off CURRENT bodyweight, not the eventual
// goal weight — what matters during the diet is the mass actually being
// carried now, not the number five months out. 1.8g/kg sits in the
// evidence-based 1.6-2.4g/kg range for an intermediate lifter in a real
// deficit; checked against fat-free mass too (dosing off TOTAL mass can
// overshoot relative to lean mass at a higher body-fat%) and lands at a
// defensible middle point without needing lean-mass-tracking infrastructure
// this app doesn't have.
// Protein: 1.8 g per kg of the user's EVENTUAL goal weight, 80 kg (Oct 28:
// "my goal weight eventually is 80 kg so it should be based on that"). Dosed
// off current weight it was 256 g on 1,500 kcal (68% of the food); body fat
// needs no protein, so the goal weight is the right base. Fixed: 144 g.
export const PROTEIN_GOAL_KG=80;
export function proteinTargetG(){return Math.round(PROTEIN_GOAL_KG*1.8);}
// Rounded here too. Every renderer, prompt and export reads through this, so
// one stale unrounded value cannot leak past it.
export function latestWeightLog(){const S=phaseStore();const ws=S.nutrition.weights||{};const keys=Object.keys(ws).sort();return keys.length?kg1(ws[keys[keys.length-1]]):null;}
export function calcTarget(bmr,active,dateIso){
  const t=dateIso||isoToday();
  const lw=latestWeightLog()||USER.weightKg;
  const p=phaseFor(t);
  if(p)return{bmr,req:phaseDayDeficit(p,t),target:eatKcalFor(p,t),daysLeft:daysBetween(t,effectiveEnd(p,t)),lw,phase:p};
  const daysLeft=Math.max(1,Math.ceil((USER.goalDate-Date.now())/86400000));
  const req=requiredDeficit(lw,daysLeft);
  return{bmr,req,target:bmr+active-req,daysLeft,lw,phase:null};
}
