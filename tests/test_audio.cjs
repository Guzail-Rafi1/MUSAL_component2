'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const audioSource = fs.readFileSync(path.join(root, 'static', 'audio.js'), 'utf8');
const scoreSource = fs.readFileSync(path.join(root, 'static', 'score.js'), 'utf8');
const appSource = fs.readFileSync(path.join(root, 'static', 'app.js'), 'utf8');
const htmlSource = fs.readFileSync(path.join(root, 'static', 'index.html'), 'utf8');
const researcherSource = fs.readFileSync(path.join(root, 'static', 'researcher.js'), 'utf8');

function loadAudioDirector({calm = false} = {}) {
  const document = {
    body: {}, visibilityState: 'visible',
    addEventListener() {}, getElementById() { return null; }
  };
  const timers = new Map();
  let nextTimer = 1;
  const played = [];
  class Param {
    constructor() { this.value = 0; this.ramps = []; }
    cancelAndHoldAtTime() {}
    setValueAtTime() {}
    linearRampToValueAtTime(value, end) { this.ramps.push({value, end}); }
    exponentialRampToValueAtTime() {}
  }
  const node = () => ({
    gain: new Param(), frequency: new Param(), Q: new Param(),
    connect(destination) { return destination; }, disconnect() {}
  });
  const context = {
    state: 'suspended', currentTime: 0, destination: {}, gains: [],
    async resume() { this.state = 'running'; },
    createGain() { const result = node(); this.gains.push(result.gain); return result; },
    createBiquadFilter: node,
    createBufferSource: () => ({...node(), start() {}}),
    createBuffer(_channels, size, rate) {
      const data = new Float32Array(size);
      return {getChannelData: () => data, duration: size / rate};
    },
    createPeriodicWave(_real, imaginary) { return imaginary.length; },
    createOscillator() {
      return {...node(),
        setPeriodicWave(wave) { this.wave = wave; },
        start(at) { played.push({at, pitch: this.frequency.value, wave: this.wave}); },
        stop() {}
      };
    }
  };
  const window = {
    AudioContext: function () { return context; },
    setInterval(callback) { const timer = nextTimer++; timers.set(timer, callback); return timer; },
    clearInterval(timer) { timers.delete(timer); },
    matchMedia() { return {matches: calm}; }
  };
  const sandbox = {window, document, console, performance};
  vm.createContext(sandbox);
  vm.runInContext(scoreSource, sandbox, {filename: 'score.js'});
  vm.runInContext(audioSource, sandbox, {filename: 'audio.js'});
  function advance(seconds) {
    context.currentTime += seconds;
    for (const callback of timers.values()) callback();
  }
  return {audio: window.MASULAudio, context, played, advance, timers};
}

test('the complete screenplay maps to expressive cues and choice-neutral soundscapes', () => {
  const {audio} = loadAudioDirector();
  const scenes = {
    morning: ['P00', 'P01', 'M00', 'M02', 'M03'],
    cafe: ['M01'],
    campus: ['T00', 'T01', 'T02'],
    deadline: ['C00'],
    library: ['C10'],
    assignment: ['C01', 'C02', 'C03', 'A1_INTRO', 'A1_WORK', 'A1_REFLECTION', 'A2_INTRO', 'A2_WORK', 'A2_REFLECTION', 'END_CARD'],
    night: ['BRIDGE'],
    closing: ['COMPLETE'],
    silent: ['LEFT']
  };
  for (const [expected, ids] of Object.entries(scenes)) {
    for (const id of ids) assert.equal(audio.profileForScene({id}), expected, id);
  }
});

test('the score starts on interaction, crossfades, and leaves the research decisions unscored', async () => {
  const {audio, context, played, advance, timers} = loadAudioDirector();
  audio.enterScene({id: 'P00'});
  assert.equal(context.gains.length, 0);
  assert.equal(audio.getSnapshot().started, false);
  audio.enterScene({id: 'P01', notify: true});
  await audio.start();
  assert.ok(new Set(played.filter((note) => note.wave).map((note) => note.pitch)).size >= 4, 'dawn has a chord and piano motif');
  assert.equal(context.gains[0].ramps.at(-1).value, 0.18);

  advance(2);
  audio.enterScene({id: 'C00'});
  assert.ok(context.gains.some((gain) => gain.ramps.at(-1)?.end === 3.5 && gain.ramps.at(-1).value === 1), 'deadline cue fades in over 1.5 seconds');
  assert.ok(played.some((note) => note.wave === 3), 'deadline uses a bass pulse');
  const startOfStudy = played.length;
  audio.enterScene({id: 'C10'});
  audio.enterScene({id: 'C01'});
  audio.enterScene({id: 'A1_WORK'});
  assert.equal(context.gains[1].ramps.at(-1).value, 0.30);
  audio.setConversationActive(true);
  assert.equal(context.gains[1].ramps.at(-1).value, 0.09);
  audio.setConversationActive(false);
  assert.equal(context.gains[1].ramps.at(-1).value, 0.30);
  advance(15);
  assert.equal(played.length, startOfStudy, 'the academic workspace schedules no melodic or rhythmic cues');
  assert.equal(timers.size, 1, 'only the bird timer remains');

  audio.enterScene({id: 'BRIDGE'});
  assert.ok(played.length > startOfStudy, 'the dusk cue restores the score');
  audio.toggle();
  const whenMuted = played.length;
  advance(10);
  assert.equal(context.gains[0].ramps.at(-1).value, 0);
  assert.equal(played.length, whenMuted);
});

test('reduced-motion users get quiet sustained harmony without pulses or scene effects', async () => {
  const {audio, context, played} = loadAudioDirector({calm: true});
  audio.enterScene({id: 'P01', notify: true});
  await audio.start();
  assert.equal(played.length, 4);
  audio.enterScene({id: 'C00'});
  assert.equal(played.length, 8);
  assert.ok(played.every((note) => note.wave === 5));
  assert.equal(context.gains[1].ramps.at(-1).value, 0.72);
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
    assert.equal(scoreSource.includes(forbidden), false, forbidden);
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
