/*
 * MASUL adaptive audio director.
 * All sound is generated in-browser from original synthesis code. There are no
 * recordings, external media requests, lyrics, analytics, or audio capture.
 */
(function () {
  'use strict';

  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const CROSSFADE_SECONDS = 1.5;
  const MAX_VOLUME = 0.25;
  const ALARM_INTERVAL_MS = 1650;
  const ALARM_CHIME = [[0, 784], [0.16, 988], [0.36, 880], [0.54, 1175]];
  const PROFILES = {
    morning: {ambience: 'dawn', cue: 'morning', mix: 1},
    cafe: {ambience: 'cafe', cue: 'cafe', mix: 0.93},
    campus: {ambience: 'campus', cue: 'campus', mix: 1},
    deadline: {ambience: 'campus', cue: 'deadline', mix: 1},
    library: {ambience: 'library', mix: 0.48},
    assignment: {ambience: 'library', mix: 0.30},
    night: {ambience: 'rain', cue: 'night', mix: 0.87},
    closing: {ambience: 'rain', cue: 'closing', mix: 0.77},
    silent: {mix: 0}
  };

  let context = null;
  let masterGain = null;
  let focusGain = null;
  let effectsGain = null;
  let score = null;
  let currentProfile = 'morning';
  let pendingScene = null;
  let enabled = true;
  let started = false;
  let conversationActive = false;
  let dashboardOpen = false;
  let volume = 0.18;
  let birdTimer = null;
  let alarmTimer = null;
  let alarmNotes = [];
  const ambienceBuses = new Map();

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  function profileForScene(scene) {
    const id = String(scene?.id || '');
    if (/^(P00|CONSENT|P01|PHONE|M00|M02)$/.test(id)) return 'morning';
    if (id === 'M01') return 'cafe';
    if (/^T0[0-2]$/.test(id)) return 'campus';
    if (id === 'C00') return 'deadline';
    if (id === 'C10' || id === 'ENDING_LIBRARY') return 'library';
    if (/^(A[12]_(WORK|REFLECTION)|A2_(INTRO|DISCUSS)|ENDING_PORTAL)$/.test(id)) return 'assignment';
    if (id === 'BRIDGE') return 'night';
    if (id === 'ENDING_SUCCESS' || id === 'COMPLETE') return 'closing';
    return 'silent';
  }

  function setParam(param, value, seconds) {
    if (!context || !param) return;
    const now = context.currentTime;
    if (param.cancelAndHoldAtTime) {
      param.cancelAndHoldAtTime(now);
    } else {
      const current = param.value;
      param.cancelScheduledValues(now);
      param.setValueAtTime(current, now);
    }
    param.linearRampToValueAtTime(value, now + Math.max(0.01, seconds));
  }

  function createNoiseBuffer(kind, seconds, seed) {
    const sampleRate = 22050;
    const length = Math.floor(sampleRate * seconds);
    const buffer = context.createBuffer(1, length, sampleRate);
    const samples = buffer.getChannelData(0);
    let randomState = seed >>> 0;
    let brown = 0;
    let pink0 = 0;
    let pink1 = 0;
    for (let i = 0; i < length; i += 1) {
      randomState = (1664525 * randomState + 1013904223) >>> 0;
      const white = (randomState / 2147483648) - 1;
      if (kind === 'brown') {
        brown = clamp((brown + white * 0.025) / 1.025, -1, 1);
        samples[i] = brown * 2.8;
      } else if (kind === 'pink') {
        pink0 = 0.99765 * pink0 + white * 0.099046;
        pink1 = 0.963 * pink1 + white * 0.2965164;
        samples[i] = (pink0 + pink1 + white * 0.1848) * 0.28;
      } else {
        samples[i] = white;
      }
    }
    // Blend into the start, then wrap to the sample just after the overlap.
    const seam = Math.min(2048, Math.floor(length / 12));
    for (let i = 0; i < seam; i += 1) {
      const mix = i / Math.max(1, seam - 1);
      const tail = length - seam + i;
      samples[tail] = samples[tail] * (1 - mix) + samples[i] * mix;
    }
    return {buffer, loopStart: seam / sampleRate};
  }

  function addNoise(bus, options) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    const {buffer, loopStart} = createNoiseBuffer(options.kind, 5, options.seed);
    source.buffer = buffer;
    source.loopStart = loopStart;
    source.loopEnd = buffer.duration;
    source.loop = true;
    filter.type = options.filterType;
    filter.frequency.value = options.frequency;
    filter.Q.value = options.q || 0.4;
    gain.gain.value = options.gain;
    source.connect(filter).connect(gain).connect(bus);
    source.start(0, loopStart);
  }

  function createAmbience() {
    for (const name of ['dawn', 'cafe', 'campus', 'library', 'rain']) {
      const bus = context.createGain();
      bus.gain.value = PROFILES[currentProfile].ambience === name ? 1 : 0;
      bus.connect(focusGain);
      ambienceBuses.set(name, bus);
    }
    addNoise(ambienceBuses.get('dawn'), {kind: 'pink', seed: 101, filterType: 'bandpass', frequency: 1050, q: 0.28, gain: 0.045});
    addNoise(ambienceBuses.get('cafe'), {kind: 'pink', seed: 201, filterType: 'bandpass', frequency: 490, q: 0.33, gain: 0.054});
    addNoise(ambienceBuses.get('campus'), {kind: 'pink', seed: 202, filterType: 'bandpass', frequency: 720, q: 0.2, gain: 0.048});
    addNoise(ambienceBuses.get('campus'), {kind: 'brown', seed: 203, filterType: 'lowpass', frequency: 215, gain: 0.045});
    addNoise(ambienceBuses.get('library'), {kind: 'brown', seed: 303, filterType: 'lowpass', frequency: 560, gain: 0.046});
    addNoise(ambienceBuses.get('rain'), {kind: 'white', seed: 505, filterType: 'bandpass', frequency: 1900, q: 0.45, gain: 0.11});
    addNoise(ambienceBuses.get('rain'), {kind: 'pink', seed: 506, filterType: 'lowpass', frequency: 550, gain: 0.055});
  }

  function initialize() {
    if (context || !AudioContextClass) return Boolean(context);
    context = new AudioContextClass();
    masterGain = context.createGain();
    focusGain = context.createGain();
    effectsGain = context.createGain();
    masterGain.gain.value = 0;
    focusGain.gain.value = 1;
    effectsGain.gain.value = 0.75;
    focusGain.connect(masterGain);
    effectsGain.connect(masterGain);
    masterGain.connect(context.destination);
    createAmbience();
    score = window.createMASULScore?.(context, focusGain, reducedMotion, setParam);
    return true;
  }

  function targetVolume() {
    return enabled && !dashboardOpen && document.visibilityState !== 'hidden' && currentProfile !== 'silent' ? volume : 0;
  }

  function updateOutput(seconds, focusSeconds = seconds) {
    if (!masterGain) return;
    setParam(masterGain.gain, targetVolume(), seconds);
    const conversationDuck = conversationActive ? 0.30 : 1;
    const motionDuck = reducedMotion.matches ? 0.72 : 1;
    const alarmDuck = pendingScene?.id === 'P01' && canPlayEffects() ? 0.20 : 1;
    setParam(focusGain.gain, PROFILES[currentProfile].mix * conversationDuck * motionDuck * alarmDuck, focusSeconds);
    score?.setPlaying(started && targetVolume() > 0);
    syncAlarm();
  }

  function updateControls() {
    const toggle = document.getElementById('soundToggle');
    const label = document.getElementById('soundLabel');
    const slider = document.getElementById('soundVolume');
    const output = document.getElementById('soundVolumeValue');
    if (!toggle || !label || !slider || !output) return;
    const audible = enabled && volume > 0;
    toggle.classList.toggle('muted', !audible);
    toggle.setAttribute('aria-pressed', String(audible));
    toggle.setAttribute('aria-label', audible ? 'Mute background sound' : 'Turn on background sound');
    label.textContent = audible ? (started ? 'Sound on' : 'Sound ready') : 'Sound off';
    slider.value = String(Math.round(volume * 100));
    output.value = `${Math.round(volume * 100)}%`;
    output.textContent = output.value;
  }

  function crossfadeTo(profile) {
    if (!context) return;
    const {ambience, cue} = PROFILES[profile];
    ambienceBuses.forEach((bus, name) => {
      setParam(bus.gain, name === ambience ? 1 : 0, CROSSFADE_SECONDS);
    });
    score?.enter(cue || null, CROSSFADE_SECONDS);
  }

  function canPlayEffects() {
    return started && targetVolume() > 0 && !reducedMotion.matches;
  }

  function makeTone(start, frequency, duration, level, endFrequency, waveform = 'sine') {
    if (!context || !enabled || reducedMotion.matches) return;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = waveform;
    oscillator.frequency.setValueAtTime(frequency, start);
    if (endFrequency) oscillator.frequency.exponentialRampToValueAtTime(endFrequency, start + duration);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(level, start + Math.min(0.04, duration / 3));
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(gain).connect(effectsGain);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.03);
    return oscillator;
  }

  function playAlarm() {
    if (!canPlayEffects() || pendingScene?.id !== 'P01') return;
    const now = context.currentTime + 0.035;
    alarmNotes = ALARM_CHIME.flatMap(([offset, pitch]) => [
      makeTone(now + offset, pitch, 0.27, 0.13, null, 'triangle'),
      makeTone(now + offset, pitch * 2, 0.15, 0.025)
    ]);
  }

  function syncAlarm() {
    const shouldRing = pendingScene?.id === 'P01' && canPlayEffects();
    if (shouldRing && alarmTimer === null) {
      playAlarm();
      alarmTimer = window.setInterval(playAlarm, ALARM_INTERVAL_MS);
    } else if (!shouldRing && alarmTimer !== null) {
      window.clearInterval(alarmTimer);
      alarmTimer = null;
      for (const note of alarmNotes) note?.stop(context.currentTime + 0.02);
      alarmNotes = [];
    }
  }

  function playNotification(delay) {
    if (!context || !enabled || reducedMotion.matches) return;
    const now = context.currentTime + (delay || 0);
    makeTone(now, 660, 0.15, 0.018, 760);
    makeTone(now + 0.13, 880, 0.2, 0.014, 940);
  }

  function playFootsteps() {
    if (!context || !enabled || reducedMotion.matches) return;
    const now = context.currentTime + 0.12;
    [0, 0.43, 0.86].forEach((offset) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(105, now + offset);
      oscillator.frequency.exponentialRampToValueAtTime(62, now + offset + 0.12);
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.linearRampToValueAtTime(0.024, now + offset + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.16);
      oscillator.connect(gain).connect(effectsGain);
      oscillator.start(now + offset);
      oscillator.stop(now + offset + 0.18);
    });
  }

  function playBird() {
    if (currentProfile !== 'morning' || pendingScene?.id === 'P01' || !canPlayEffects()) return;
    const now = context.currentTime + 0.04;
    makeTone(now, 1650, 0.18, 0.009, 2250);
    makeTone(now + 0.24, 1850, 0.16, 0.007, 2450);
  }

  function scheduleSceneEffects(scene) {
    if (!canPlayEffects()) return;
    const id = String(scene?.id || '');
    if (scene?.notify && currentProfile !== 'night') playNotification(0.18);
    if (id === 'T02' || id === 'C00') playFootsteps();
  }

  function enterScene(scene) {
    if (scene?.id === pendingScene?.id) return;
    const leavingAlarm = pendingScene?.id === 'P01';
    pendingScene = scene || {};
    const previousProfile = currentProfile;
    currentProfile = profileForScene(pendingScene);
    if (!started) return;
    if (previousProfile !== currentProfile) {
      crossfadeTo(currentProfile);
      updateOutput(CROSSFADE_SECONDS);
    } else if (leavingAlarm || pendingScene.id === 'P01') {
      updateOutput(0.22);
    }
    scheduleSceneEffects(pendingScene);
  }

  async function start() {
    if (started) return true;
    enabled = true;
    if (!initialize()) {
      enabled = false;
      updateControls();
      return false;
    }
    try {
      await context.resume();
    } catch (_) {
      enabled = false;
      updateControls();
      return false;
    }
    started = true;
    crossfadeTo(currentProfile);
    updateOutput(0.45);
    updateControls();
    if (pendingScene) scheduleSceneEffects(pendingScene);
    if (!birdTimer) birdTimer = window.setInterval(playBird, 6200);
    return true;
  }

  function toggle() {
    if (!started) {
      enabled = !enabled;
      if (enabled && pendingScene && !['P00', 'CONSENT', 'LEFT'].includes(pendingScene.id)) start();
      else updateControls();
      return;
    }
    enabled = !enabled;
    if (enabled && context?.state === 'suspended') context.resume();
    updateOutput(0.25);
    updateControls();
  }

  function setVolume(percent) {
    const requested = Number(percent);
    if (!Number.isFinite(requested)) return;
    volume = clamp(requested / 100, 0, MAX_VOLUME);
    if (volume > 0 && !enabled) enabled = true;
    updateOutput(0.2);
    updateControls();
  }

  function setConversationActive(active) {
    if (conversationActive === Boolean(active)) return;
    conversationActive = Boolean(active);
    updateOutput(0.3);
  }

  function setupControls() {
    const toggleButton = document.getElementById('soundToggle');
    const volumeSlider = document.getElementById('soundVolume');
    if (!AudioContextClass && toggleButton) {
      toggleButton.disabled = true;
      toggleButton.setAttribute('aria-label', 'Background sound is not supported in this browser');
      document.getElementById('soundLabel').textContent = 'Unavailable';
      return;
    }
    toggleButton?.addEventListener('click', toggle);
    volumeSlider?.addEventListener('input', (event) => setVolume(event.target.value));
    // Entering the story is the first eligible gesture that starts opted-in audio.
    document.addEventListener('click', (event) => {
      if (!event.target.closest?.('#startStory') || !enabled || started) return;
      const eligibility = document.getElementById('eligibility');
      const consent = document.getElementById('consent');
      if (eligibility?.checked && consent?.checked) start();
    }, true);
    document.addEventListener('click', (event) => {
      if (event.target.closest?.('#sendMayaReply') && canPlayEffects()) {
        makeTone(context.currentTime, 735, 0.045, 0.012, 480);
      }
    });
    const dashboard = document.getElementById('researcherDialog');
    if (dashboard) {
      new MutationObserver(() => {
        dashboardOpen = dashboard.open;
        updateOutput(0.25);
      }).observe(dashboard, {attributeFilter: ['open']});
    }
    document.addEventListener('visibilitychange', () => updateOutput(0.25));
    reducedMotion.addEventListener?.('change', () => updateOutput(0.3));
    updateControls();
  }

  window.MASULAudio = Object.freeze({
    start,
    toggle,
    enterScene,
    setConversationActive,
    profileForScene,
    getSnapshot: () => ({started, enabled, volume, currentProfile, conversationActive, alarmRinging: alarmTimer !== null})
  });

  setupControls();
}());
