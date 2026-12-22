// Runs the prompt advisor's scoring rules against sample prompts.
// node tests/advisor.test.js
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'prompt-advisor.user.js'), 'utf8');
const from = src.indexOf('  // Kind of thinking, lightest first.');
const to = src.indexOf('  /* The button reads');
// The ChatGPT section sits after the Claude grid; pull workEffort out on its own.
const workSrc = src.slice(src.indexOf('  const GPT_MODELS'), src.indexOf('  function gptCurrent'));
const { audit, pick, NAMES, EFFORTS, inherit, handoffWhy, longThreadDepth, workPick, GPT_MODELS } = new Function(
  'const CONFIG = { rereadTokens: 20000 };\n' + src.slice(from, to)
  + workSrc + '\nreturn { audit, pick, NAMES, EFFORTS, inherit, handoffWhy, longThreadDepth, workPick, GPT_MODELS };')();

const cases = [
  // [prompt, expected model, expected effort]
  ['Fix the typos in this paragraph: Teh students will recieve there marks on monday.', 'haiku', 0],
  ['Summarise this circular in three bullet points for the staff group.', 'haiku', 0],
  ['Translate this notice into Kannada.', 'haiku', 0],
  ['Make this email more formal.', 'haiku', 0],
  ['Fix the typos in the fee notice before it goes to parents.', 'sonnet', 0],
  ['What is a credit hour?', 'haiku', 0],
  ['Write a lesson plan for a 50 minute session on photosynthesis for class 8.', 'sonnet', 1],
  ['Draft a question paper for BCA semester 3 data structures. It must have exactly 5 units, each unit must carry 14 marks, no more than 2 questions per unit can be numerical, and every question must map to a course outcome.', 'sonnet', 1],
  ['Should we raise the BCA fee to 1.2 lakh next year?', 'opus', 1],
  ['Critique my plan to split the BCA into two sections and tell me the weakest assumption.', 'opus', 1],
  ['Why does this function return undefined?\n```js\nfunction f(a){ a.map(x => x*2) }\n```', 'sonnet', 1],
  ['Calculate the break-even enrolment for the new programme if fixed costs are 42 lakh, the fee is 1.1 lakh, and each student must be allocated at least 2 lab hours, with scenarios for 40, 60 and 80 students, and a sensitivity check on the fee.', 'sonnet', 2],
  ['Design the timetable for 6 sections and 14 faculty. Each faculty must teach at most 18 hours, no section can have more than 2 labs a day, labs must be in the afternoon, and every section needs exactly 1 free period daily. Check all combinations for clashes.', 'opus', 2],
  ['Should we move to a trimester system? Weigh the trade-offs for placements, faculty load and accreditation, and forecast the cost over 3 years across every scenario.', 'opus', 2],
  ['now do the same for sem 4', 'haiku', 0],
  ['Brainstorm 10 names for the college fest.', 'sonnet', 0],
  ['Explain how prompt caching works.', 'sonnet', 0],
  ['Convert this table into CSV.', 'haiku', 0],
  ['Explain the pros and cons of Python and Java for a first-year course.', 'sonnet', 0],
  ['What are the trade-offs for us in moving the BCA to Aloysius timings?', 'opus', 1],
  ['Write a mobile phone policy for students.', 'sonnet', 1],
  ['Review this contract clause and tell me if we are exposed.', 'opus', 2],
  ['Evaluate this essay against the rubric and give a mark out of 20.', 'sonnet', 1],
  ['Give me a rough outline for tomorrow\'s assembly speech on exam stress.', 'sonnet', 0],
  ['Fact-check these figures before the fee circular goes to parents.', 'sonnet', 2],
  ['Do the full research report on our placement data across all three years, end to end. I will be away, so do not ask me questions. It goes to the board on Monday, so it is critical.', 'opus', 3],
  ['hi', 'haiku', 0],
  ['Shud we follow this in our current CI for outputs..', 'opus', 1],
];

let fail = 0;
for (const [p, m, e] of cases) {
  const a = audit(p, {});
  const w = pick(a);
  const got = NAMES[w.model] + (w.effort == null ? '' : ' · ' + EFFORTS[w.effort]);
  const ok = w.model === m && w.effort === e;
  if (!ok) fail++;
  console.log((ok ? 'ok   ' : 'FAIL ') + got.padEnd(20) + ` k${a.kind} d${a.depth}  ` + p.slice(0, 70).replace(/\n/g, ' '));
  if (!ok) console.log('       want ' + NAMES[m] + (e == null ? '' : ' · ' + EFFORTS[e]) + ' | ' + a.why.join('; ') + ' | ' + a.depthWhy.join('; '));
}
// Follow-ups in an existing thread: [asked so far, draft, expected model, effort]
const PAPER = cases[7][0];
const FEE = 'Should we raise the BCA fee to 1.2 lakh next year?';
const threads = [
  [[PAPER], 'now do the same for sem 4', 'sonnet', 1],
  [[PAPER, 'yes go ahead'], 'same for sem 5 as well', 'sonnet', 1],
  [[FEE], 'ok, and the MCA fee too?', 'opus', 1],
  [[FEE], 'Make this email more formal: hi all, lab shut tomorrow', 'haiku', 0],
];
console.log('');
for (const [asked, p, m, e] of threads) {
  const a = inherit(audit(p, {}), p, asked);
  const w = pick(a);
  const got = NAMES[w.model] + (w.effort == null ? '' : ' · ' + EFFORTS[w.effort]);
  const ok = w.model === m && w.effort === e;
  if (!ok) fail++;
  console.log((ok ? 'ok   ' : 'FAIL ') + got.padEnd(20) + ' follow-up  ' + p);
}
{
  const p = 'now do the same for sem 4';
  const ok = inherit(audit(p, {}), p, []).unjudged === true;
  if (!ok) fail++;
  console.log((ok ? 'ok   ' : 'FAIL ') + 'silent'.padEnd(20) + ' follow-up with no thread to follow');
}

// When a new chat beats carrying on: [name, advice, audit flags, thread, expect a reason]
const AGREE = { agree: true }, CHANGE = { agree: false };
const handoffs = [
  ['near compaction', AGREE, {}, { site: 'claude', band: 'near compaction', tokens: 600000 }, true],
  ['long thread, new task', AGREE, {}, { site: 'claude', band: 'getting long', tokens: 400000 }, true],
  ['long thread, follow-up: wrap-up warning', AGREE, { followUp: true }, { site: 'claude', band: 'getting long', tokens: 400000 }, true],
  ['roomy thread, follow-up', AGREE, { followUp: true }, { site: 'claude', band: 'plenty of room', tokens: 90000 }, false],
  ['switch on a 48K thread', CHANGE, { followUp: true }, { site: 'claude', band: 'plenty of room', tokens: 48000 }, true],
  ['switch on a 5K thread', CHANGE, {}, { site: 'claude', band: 'plenty of room', tokens: 5000 }, false],
  ['ChatGPT trimmed', AGREE, {}, { site: 'chatgpt', trimmed: true, tokens: 9000 }, true],
  ['ChatGPT not trimmed', CHANGE, {}, { site: 'chatgpt', trimmed: false, tokens: 90000 }, false],
];
console.log('');
for (const [name, adv, a, th, want] of handoffs) {
  const why = handoffWhy(adv, a, th);
  const ok = !!why === want;
  if (!ok) fail++;
  console.log((ok ? 'ok   ' : 'FAIL ') + (why ? (why.soft ? 'soft: ' : '') + why.text : 'stay').slice(0, 60).padEnd(62) + ' ' + name);
}
// Work that spans a long thread earns a step more effort.
{
  const p = 'Write the final version of the syllabus, pulling everything above together.';
  const long = { band: 'getting long', tokens: 380000 }, roomy = { band: 'plenty of room', tokens: 30000 };
  const dl = longThreadDepth(audit(p, {}), p, long).depth, dr = longThreadDepth(audit(p, {}), p, roomy).depth;
  const ok = dl === dr + 1;
  if (!ok) fail++;
  console.log('\n' + (ok ? 'ok   ' : 'FAIL ') + `depth ${dr} on a roomy thread, ${dl} on a long one  ` + p);
}
// Work that spans the thread stays in it, even when a switch is suggested.
{
  const p = 'Consolidate everything above into the final version of the proposal';
  const th = { site: 'claude', band: 'getting long', tokens: 420000 };
  const a = longThreadDepth(inherit(audit(p, {}), p, [FEE]), p, th);
  const why = handoffWhy({ agree: false }, a, th);
  const ok = why === null;
  if (!ok) fail++;
  console.log((ok ? 'ok   ' : 'FAIL ') + 'stays in the thread'.padEnd(62) + ' ' + p);
}
// ChatGPT Work mode: model and step, per OpenAI's Codex models guidance.
const work = [
  ['Fix the typos in this paragraph: Teh students will recieve there marks on monday.', 'GPT-6 Luna · High'],
  ['i need a strategy for marketing a product..let me know how to do it', 'GPT-6.1 Sol · Medium'],
  ['Write a lesson plan for a 50 minute session on photosynthesis for class 8.', 'GPT-6.1 Sol · Light'],
  [cases[7][0], 'GPT-6.1 Sol · Medium'],
  [cases[12][0], 'GPT-6 Astra · Light'],
];
console.log('');
for (const [p, want] of work) {
  const w = workPick(audit(p, {}));
  const got = GPT_MODELS[w.model] + ' · ' + w.step;
  const ok = got === want;
  if (!ok) fail++;
  console.log((ok ? 'ok   ' : 'FAIL ') + got.padEnd(22) + ' ' + p.slice(0, 68));
}
// The model button against the pick, and the note on the hover card.
const { claudeAdvice, parseClaudeLabel, effortNote } = new Function(
  'const CONFIG = { rereadTokens: 20000 };\n' + src.slice(from, src.lastIndexOf('/*', src.indexOf('   * The page')))
  + '\nreturn { claudeAdvice, parseClaudeLabel, effortNote };')();
const TR = 'Translate this notice into Kannada.', LP = cases[6][0];
const buttons = [
  // [button, prompt, expected label or 'agree', expected same-model alternative]
  ['Haiku 5.5 Low', TR, 'agree'],
  ['Haiku 5.5 Medium', TR, 'Haiku 5.5 · Low', null],
  ['Haiku 4.5', TR, 'agree'],
  ['Haiku 5.5 Medium', LP, 'Sonnet 5.6 · Medium', null],
  ['Model: Opus 5.6 Medium', TR, 'Haiku 5.5 · Low', 'Opus 5.6 · Low'],
  ['Opus 5.6 Medium', LP, 'Sonnet 5.6 · Medium', null],
  ['Sonnet 5.6 Medium', LP, 'agree'],
  ['Fable 5.2 High', FEE, 'Opus 5.6 · Medium', 'Fable 5.2 · Medium'],
];
console.log('');
for (const [b, p, want, alt] of buttons) {
  const r = claudeAdvice(audit(p, {}), parseClaudeLabel(b));
  const got = r.agree ? 'agree' : r.label;
  const ok = got === want && (r.agree || r.alt === alt);
  if (!ok) fail++;
  console.log((ok ? 'ok   ' : 'FAIL ') + b.padEnd(24) + got + (r.alt ? ', or ' + r.alt : ''));
}
{
  // A long thread no longer rules Haiku out, and only Haiku 4.5 lacks effort.
  const long = pick({ ...audit(TR, {}), threadTokens: 400000 });
  const ok = long.model === 'haiku' && /no effort/.test(effortNote('claude', 'Haiku 4.5'))
    && /^Low/.test(effortNote('claude', 'Haiku 5.5 · Low'));
  if (!ok) fail++;
  console.log((ok ? 'ok   ' : 'FAIL ') + 'Haiku on a long thread, and its effort notes');
}
// Every model the advisor names is one the navigator knows the window of.
{
  const nav = fs.readFileSync(path.join(__dirname, '..', 'claude-prompt-navigator.user.js'), 'utf8');
  const table = (n) => new Function('return ' + nav.match(new RegExp('const ' + n + ' = (\\{[^}]*\\})'))[1])();
  const win = table('CONTEXT_WINDOWS'), lab = table('MODEL_LABELS');
  for (const name of [...Object.values(NAMES), 'Fable 5.2']) {
    const id = 'claude-' + name.toLowerCase().replace(/[ .]/g, '-');
    const ok = win[id] === (/sonnet/.test(id) ? 500000 : 1000000) && lab[id] === name;
    if (!ok) fail++;
    console.log((ok ? 'ok   ' : 'FAIL ') + id);
  }
}
console.log(fail ? `\n${fail} failed` : '\nall passed');
process.exit(fail ? 1 : 0);
