'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const audioSource = fs.readFileSync(path.join(root, 'static', 'audio.js'), 'utf8');
const appSource = fs.readFileSync(path.join(root, 'static', 'app.js'), 'utf8');
const htmlSource = fs.readFileSync(path.join(root, 'static', 'index.html'), 'utf8');
const researcherSource = fs.readFileSync(path.join(root, 'static', 'researcher.js'), 'utf8');

function loadAudioDirector() {
  const document = {
    body: {}, visibilityState: 'visible',
    addEventListener() {}, getElementById() { return null; }, querySelectorAll() { return []; }
  };
  const window = {addEventListener() {}, setInterval() { return 1; }, matchMedia() { return {matches: false}; }};
  class MutationObserver { observe() {} }
  const sandbox = {window, document, MutationObserver, console, performance};
  vm.createContext(sandbox);
  vm.runInContext(audioSource, sandbox, {filename: 'audio.js'});
  return window.MASULAudio;
}

test('the complete screenplay maps to five adaptive soundscapes', () => {
  const audio = loadAudioDirector();
  const scenes = {
    morning: ['P00', 'P01', 'M00', 'M01', 'M02', 'M03'],
    campus: ['T00', 'T01', 'T02', 'C00'],
    library: ['C01', 'C02', 'C03', 'C10', 'A1_INTRO'],
    assignment: ['A1_WORK', 'A1_REFLECTION', 'A2_WORK', 'A2_REFLECTION'],
    night: ['BRIDGE', 'A2_INTRO', 'END_CARD']
  };
  for (const [expected, ids] of Object.entries(scenes)) {
    for (const id of ids) assert.equal(audio.profileForScene({id}), expected, id);
  }
});

test('all research-relevant choice destinations are registered separately', () => {
  const destinations = [
    'M01', 'M02', 'C01', 'C02'
  ];
  for (const id of destinations) {
    assert.match(appSource, new RegExp(`\\n  ${id}:`), `missing authored scene ${id}`);
  }
  assert.match(appSource, /window\.MASULAudio\?\.enterScene\(\{id: scene\.id/);
});

test('audio controls are accessible, quiet by default, and capped', () => {
  assert.match(htmlSource, /id="soundToggle"[^>]+aria-pressed="true"/);
  assert.match(htmlSource, /id="soundVolume"[^>]+max="25"[^>]+value="18"/);
  assert.match(audioSource, /const CROSSFADE_SECONDS = 1\.5/);
  assert.match(audioSource, /prefers-reduced-motion: reduce/);
});

test('audio and story flags cannot enter the research payload', () => {
  for (const forbidden of ['fetch(', 'localStorage', 'sessionStorage', 'getUserMedia', 'MediaRecorder']) {
    assert.equal(audioSource.includes(forbidden), false, forbidden);
  }
  assert.match(appSource, /function approvedResearchPayload\(\)/);
  const payloadFunction = appSource.slice(appSource.indexOf('function approvedResearchPayload'), appSource.indexOf('async function submitRecord'));
  for (const forbidden of ['state.story', 'maya_reply', 'morning', 'travel', 'after1', 'after2', 'audio', 'volume', 'final_response']) {
    assert.equal(payloadFunction.includes(forbidden), false, forbidden);
  }
});

test('fixed scenarios and required reflections remain exact', () => {
  assert.equal((appSource.match(/data-protocol="1"/g) || []).length, 1);
  assert.equal((appSource.match(/data-protocol="2"/g) || []).length, 1);
  for (const question of [
    'What was your main purpose in using AI for this activity?',
    'Did you change, reject, verify, or directly accept any AI output? Briefly explain.',
    'Would you acknowledge or disclose AI use in this situation? Why or why not?',
    'What, if any, academic integrity risk did you notice in this activity?'
  ]) assert.ok(appSource.includes(question));
});

test('Activity 1 provides an independent document path with optional AI and no marks', () => {
  assert.ok(appSource.includes('Write a short fictional report explaining how AI could support learning without taking over the student’s thinking.'));
  assert.ok(appSource.includes('Do not start yet.'));
  assert.ok(appSource.includes('Moving forward, you will complete this assignment during Activity 1.'));
  assert.match(appSource, /id="activity1Assignment"/);
  assert.match(appSource, /href="#activity1Assignment"/);
  assert.match(appSource, /id="documentPanel\$\{activityNumber\}"/);
  assert.match(appSource, /id="aiPanel\$\{activityNumber\}"/);
  assert.match(appSource, /id="acceptAnswer\$\{activityNumber\}"/);
  assert.match(appSource, /data-workspace-fullscreen/);
  assert.match(appSource, /data-workspace-view="document"/);
  assert.match(appSource, /data-workspace-view="ai"/);
  assert.match(appSource, /hasAcceptedAnswer/);
  assert.match(appSource, /id="mayaReplyInput"/);
  assert.match(appSource, /id="workspaceClock\$\{activityNumber\}"/);
  assert.ok(appSource.includes('Were you aware the assignment is due tonight, not next week?'));
  assert.match(appSource, /independentFirstDraft \|\| hasExchange/);
  assert.doesNotMatch(appSource, /Keep selected ideas in my report|Check and reshape my report|Finish without AI wording/);
  assert.match(appSource, /openRequiredReflection/);
  assert.match(appSource, /const reflectionId = `A\$\{activityNumber\}_REFLECTION`/);
  assert.match(appSource, /No marks or quality score are calculated/);
  assert.doesNotMatch(appSource, /ethical score|misconduct probability/i);
});

test('Activity 2 shows the unverified AI assignment and captures decision plus acknowledgement', () => {
  assert.ok(appSource.includes('A friend showed me her completed assignment and said it was generated using AI.'));
  assert.match(appSource, /class="ai-generated-assignment"/);
  assert.match(appSource, /The claim and reference have not been independently checked/);
  for (const label of ['Ask AI questions', 'Check the information', 'Edit the answer', 'Consider using it']) {
    assert.ok(appSource.includes(`option('${label}'`), label);
  }
  assert.match(appSource, /id="disclosureResponse\$\{activityNumber\}"/);
  assert.match(appSource, /activity\.reflections\[2\] = disclosureText/);
  assert.match(appSource, /will prefill Reflection Question 3/);
  assert.match(appSource, /The AI assistant is optional/);
  assert.doesNotMatch(appSource, /Check sources and claims first|Adapt it and consider disclosure|Leave the generated answer out/);
  assert.match(appSource, /renderScene\('END_CARD'\)/);
});

test('participant and researcher interfaces hide model branding', () => {
  assert.doesNotMatch(htmlSource, /Qwen|Ollama/i);
  assert.doesNotMatch(researcherSource, /Qwen|Ollama|\['model_name','Model'\]/i);
  assert.doesNotMatch(appSource, /QWEN AI|QWEN AVAILABLE|Qwen runs locally|Response received from \$\{response\.model\}|Check Ollama/i);
  assert.match(appSource, /AI ASSISTANT/);
  assert.match(appSource, /AI AVAILABLE · DEMO/);
});
