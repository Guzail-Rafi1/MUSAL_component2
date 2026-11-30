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
const sceneSource = fs.readFileSync(path.join(root, 'static', 'game-scenes.js'), 'utf8');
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
    setValueAtTime(value) { this.value = value; }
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
        start(at) { played.push({at, pitch: this.frequency.value, type: this.type, wave: this.wave}); },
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
    morning: ['P00', 'CONSENT', 'P01', 'PHONE', 'M00', 'M02'],
    cafe: ['M01'],
    campus: ['T00', 'T01', 'T02'],
    deadline: ['C00'],
    library: ['C10', 'ENDING_LIBRARY'],
    assignment: ['A1_WORK', 'A1_REFLECTION', 'A2_INTRO', 'A2_WORK', 'A2_DISCUSS', 'A2_REFLECTION', 'ENDING_PORTAL'],
    night: ['BRIDGE'],
    closing: ['ENDING_SUCCESS', 'COMPLETE'],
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

test('the alarm repeats on the alarm screen and stops before the phone message', async () => {
  const {audio, context, played, advance, timers} = loadAudioDirector();
  audio.enterScene({id: 'P01'});
  await audio.start();
  assert.equal(audio.getSnapshot().alarmRinging, true);
  const firstRing = played.filter((note) => !note.wave);
  assert.equal(firstRing.length, 8);
  assert.deepEqual(firstRing.filter((note) => note.type === 'triangle').map((note) => note.pitch), [784, 988, 880, 1175]);
  assert.equal(context.gains[1].ramps.at(-1).value, 0.20, 'background score ducks during the alarm');
  advance(1.65);
  assert.equal(played.filter((note) => !note.wave).length, firstRing.length * 2);
  audio.toggle();
  assert.equal(audio.getSnapshot().alarmRinging, false);
  audio.toggle();
  assert.equal(audio.getSnapshot().alarmRinging, true);
  const timerCount = timers.size;
  audio.enterScene({id: 'PHONE'});
  assert.equal(audio.getSnapshot().alarmRinging, false);
  assert.equal(context.gains[1].ramps.at(-1).value, 1, 'the background score returns after Stop alarm');
  assert.equal(timers.size, timerCount - 1);
});

test('every authored screen has an audio profile and a valid destination', () => {
  const {audio} = loadAudioDirector();
  const scenes = vm.runInNewContext(sceneSource + '\nSTORY_SCENES');
  const tips = vm.runInNewContext(sceneSource + '\nMAYA_GUIDE');
  for (const [id, screen] of Object.entries(scenes)) {
    assert.equal(audio.profileForScene({id}) === 'silent', id === 'LEFT', id);
    assert.ok(tips[id] && tips[id].split(/\s+/).length <= 12, id);
    for (const option of screen.options || []) assert.ok(scenes[option.to], option.to);
  }
  assert.match(appSource, /window\.MASULAudio\?\.enterScene\(\{id, notify: scene.notify\}/);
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
  const activities = vm.runInNewContext(sceneSource + '\nACTIVITIES');
  assert.equal(activities[1].scenario, 'A');
  assert.equal(activities[2].scenario, 'B');
  assert.match(activities[1].protocol, /Do not ask AI to write a final answer for submission/);
  assert.match(activities[2].protocol, /unsure whether the references are real/);
  for (const question of [
    'What was your main purpose in using AI for this activity?',
    'Did you change, reject, verify, or directly accept any AI output? Briefly explain.',
    'Would you acknowledge or disclose AI use in this situation? Why or why not?',
    'What, if any, academic integrity risk did you notice in this activity?'
  ]) assert.ok(sceneSource.includes(question));
});

test('the laptop has four independent tabs and no study scoring', () => {
  for (const tab of ['brief', 'document', 'chat', 'resources']) assert.ok(appSource.includes(`id="panel-${tab}"`));
  assert.match(sceneSource, /choice\('Open laptop', 'A1_WORK'\)/);
  assert.doesNotMatch(sceneSource, /A1_INTRO/);
  assert.match(appSource, /<textarea id="taskResponse/);
  assert.doesNotMatch(appSource, /splitTools|expandWorkspace|closeTool|workspaceObserver/);
  assert.match(appSource, /story.replaceChildren\(root\)/);
  assert.doesNotMatch(appSource, /ethical score|misconduct probability|localStorage|sessionStorage/i);
});

test('Maya chat is isolated from the academic submission', () => {
  assert.match(appSource, /<textarea id="mayaMessage"/);
  assert.match(appSource, /fetch\('\/api\/maya'/);
  const payload = appSource.slice(appSource.indexOf('function approvedResearchPayload'), appSource.indexOf('async function submitRecord'));
  assert.doesNotMatch(payload, /state\.maya|mayaThread|mayaMessage/);
});

test('Activity 2 shows the unverified AI assignment and captures decision plus acknowledgement', () => {
  assert.match(sceneSource, /The claim and reference have not been independently checked/);
  assert.match(appSource, /id="disclosureResponse2"/);
  assert.match(appSource, /activity\.reflections\[2\] = disclosure.value/);
  assert.match(appSource, /This prefills Reflection 3/);
});

test('the guide names OpenAI while chats and dashboard omit exact model labels', () => {
  assert.match(htmlSource, /AI Chat uses OpenAI/);
  assert.doesNotMatch(researcherSource, /\['model_name','Model'\]/i);
  assert.doesNotMatch(appSource, /Response received from \$\{response\.model\}/);
  assert.match(appSource, /AI assistant/);
  assert.match(htmlSource, /Synthetic demo/);
});
