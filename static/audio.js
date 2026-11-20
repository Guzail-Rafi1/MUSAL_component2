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
  const PROFILE_NAMES = ['morning', 'campus', 'library', 'assignment', 'night'];

  let context = null;
  let masterGain = null;
  let focusGain = null;
  let effectsGain = null;
  let currentProfile = 'morning';
  let pendingScene = null;
  let enabled = true;
  let started = false;
  let sceneFocus = 1;
  let conversationActive = false;
  let volume = 0.18;
  let lastTypingAt = 0;
  let birdTimer = null;
  const profileBuses = new Map();

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  function profileForScene(scene) {
    const id = String(scene?.id || '');
    if (/^(P00|P01|M0[0-3])$/.test(id)) return 'morning';
    if (/^(T0[0-2]|C00)$/.test(id)) return 'campus';
    if (/^(C0[1-3]|C10|A1_INTRO)$/.test(id)) return 'library';
    if (/^(A1_WORK|A1_REFLECTION|A2_WORK|A2_REFLECTION)$/.test(id)) return 'assignment';
    if (/^(BRIDGE|A2_INTRO|END_CARD|COMPLETE|LEFT)$/.test(id)) return 'night';
    return 'morning';
  }

  function focusForScene(scene) {
    const id = String(scene?.id || '');
    if (/^(A1_WORK|A2_WORK)$/.test(id)) return 0.48;
    if (/^(A1_REFLECTION|A2_REFLECTION)$/.test(id)) return 0.52;
    if (/^(C03|A1_INTRO|A2_INTRO)$/.test(id)) return 0.62;
    if (/^(C01|C02)$/.test(id)) return 0.72;
    return 1;
  }

  function setParam(param, value, seconds) {
    if (!context || !param) return;
    const now = context.currentTime;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(value, now + Math.max(0.01, seconds));
  }

  function createNoiseBuffer(kind, seconds, seed) {
    const length = Math.floor(context.sampleRate * seconds);
    const buffer = context.createBuffer(1, length, context.sampleRate);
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
    // Match the beginning and end over a short window for an inaudible loop join.
    const seam = Math.min(2048, Math.floor(length / 12));
    for (let i = 0; i < seam; i += 1) {
      const mix = i / Math.max(1, seam - 1);
      const blended = samples[i] * (1 - mix) + samples[length - seam + i] * mix;
      samples[i] = blended;
      samples[length - seam + i] = blended;
    }
    return buffer;
  }

  function addNoise(bus, options) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    source.buffer = createNoiseBuffer(options.kind, 7, options.seed);
    source.loop = true;
    filter.type = options.filterType;
    filter.frequency.value = options.frequency;
    filter.Q.value = options.q || 0.4;
    gain.gain.value = options.gain;
    source.connect(filter).connect(gain).connect(bus);
    source.start();
  }

  function addTone(bus, frequency, level) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = frequency;
    gain.gain.value = level;
    oscillator.connect(gain).connect(bus);
    oscillator.start();
  }

  function createProfiles() {
    PROFILE_NAMES.forEach((name) => {
      const bus = context.createGain();
      bus.gain.value = 0;
      bus.connect(focusGain);
      profileBuses.set(name, bus);
    });

    addNoise(profileBuses.get('morning'), {kind: 'pink', seed: 101, filterType: 'bandpass', frequency: 1050, q: 0.28, gain: 0.038});
    addTone(profileBuses.get('morning'), 82, 0.006);

    addNoise(profileBuses.get('campus'), {kind: 'pink', seed: 202, filterType: 'bandpass', frequency: 720, q: 0.2, gain: 0.048});
    addNoise(profileBuses.get('campus'), {kind: 'brown', seed: 203, filterType: 'lowpass', frequency: 260, gain: 0.018});

    addNoise(profileBuses.get('library'), {kind: 'brown', seed: 303, filterType: 'lowpass', frequency: 560, gain: 0.025});
    addTone(profileBuses.get('library'), 58, 0.008);

    addNoise(profileBuses.get('assignment'), {kind: 'pink', seed: 404, filterType: 'lowpass', frequency: 1450, gain: 0.026});
    addTone(profileBuses.get('assignment'), 64, 0.004);

    // Filtered original noise creates gentle rain without a recorded sample.
    addNoise(profileBuses.get('night'), {kind: 'white', seed: 505, filterType: 'highpass', frequency: 1450, gain: 0.035});
    addNoise(profileBuses.get('night'), {kind: 'brown', seed: 506, filterType: 'lowpass', frequency: 310, gain: 0.02});
    addTone(profileBuses.get('night'), 52, 0.004);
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
    createProfiles();
    profileBuses.get(currentProfile).gain.value = 1;
    return true;
  }

  function targetVolume() {
    return enabled && document.visibilityState !== 'hidden' ? volume : 0;
  }

  function updateOutput(seconds) {
    if (!masterGain) return;
    setParam(masterGain.gain, targetVolume(), seconds);
    const conversationDuck = conversationActive ? 0.36 : 1;
    setParam(focusGain.gain, sceneFocus * conversationDuck, Math.min(seconds, 0.45));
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
    if (!context || !profileBuses.has(profile)) return;
    currentProfile = profile;
    profileBuses.forEach((bus, name) => {
      setParam(bus.gain, name === profile ? 1 : 0, CROSSFADE_SECONDS);
    });
  }

  function makeTone(start, frequency, duration, level, endFrequency) {
    if (!context || !enabled || reducedMotion.matches) return;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(frequency, start);
    if (endFrequency) oscillator.frequency.exponentialRampToValueAtTime(endFrequency, start + duration);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(level, start + Math.min(0.04, duration / 3));
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(gain).connect(effectsGain);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.03);
  }

  function playAlarm() {
    if (!context) return;
    const now = context.currentTime + 0.08;
    [0, 0.36, 0.72].forEach((offset, index) => makeTone(now + offset, index % 2 ? 510 : 440, 0.22, 0.025));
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
    if (!context || currentProfile !== 'morning' || !enabled || reducedMotion.matches) return;
    const now = context.currentTime + 0.04;
    makeTone(now, 1650, 0.18, 0.009, 2250);
    makeTone(now + 0.24, 1850, 0.16, 0.007, 2450);
  }

  function playTyping() {
    if (!context || !enabled || reducedMotion.matches || currentProfile !== 'assignment') return;
    const nowMs = performance.now();
    if (nowMs - lastTypingAt < 85) return;
    lastTypingAt = nowMs;
    const now = context.currentTime;
    makeTone(now, 720 + Math.random() * 90, 0.025, 0.009);
  }

  function scheduleSceneEffects(scene) {
    if (!started || !enabled || reducedMotion.matches) return;
    const id = String(scene?.id || '');
    if (id === 'P01') playAlarm();
    if (scene?.notify) playNotification(id === 'P01' ? 1.18 : 0.18);
    if (id === 'T02' || id === 'C00') playFootsteps();
  }

  function enterScene(scene) {
    pendingScene = scene || {};
    currentProfile = profileForScene(pendingScene);
    sceneFocus = focusForScene(pendingScene);
    if (!started) return;
    crossfadeTo(currentProfile);
    updateOutput(0.4);
    scheduleSceneEffects(pendingScene);
  }

  async function start() {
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
    if (pendingScene) {
      currentProfile = profileForScene(pendingScene);
      sceneFocus = focusForScene(pendingScene);
    }
    profileBuses.forEach((bus, name) => {
      bus.gain.value = name === currentProfile ? 1 : 0;
    });
    updateOutput(0.35);
    updateControls();
    if (pendingScene) scheduleSceneEffects(pendingScene);
    if (!birdTimer) birdTimer = window.setInterval(playBird, 6200);
    return true;
  }

  function toggle() {
    if (!started) {
      if (enabled) {
        enabled = false;
        updateControls();
      } else {
        enabled = true;
        start();
      }
      return;
    }
    enabled = !enabled;
    if (enabled && context?.state === 'suspended') context.resume();
    updateOutput(0.25);
    updateControls();
  }

  function setVolume(percent) {
    volume = clamp(Number(percent) / 100, 0, MAX_VOLUME);
    if (volume > 0 && !enabled) enabled = true;
    updateOutput(0.2);
    updateControls();
  }

  function setConversationActive(active) {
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
    window.addEventListener('keydown', (event) => {
      const tag = event.target?.tagName;
      if (tag === 'TEXTAREA' || tag === 'INPUT') playTyping();
    });
    // Follow the chatbot's existing status text so ambience ducks only while a
    // response is in progress; no chat content is inspected or retained.
    const statusObserver = new MutationObserver(() => {
      const responding = Array.from(document.querySelectorAll('[id^="chatStatus"]'))
        .some((node) => node.textContent.includes('responding'));
      setConversationActive(responding);
    });
    statusObserver.observe(document.body, {subtree: true, childList: true, characterData: true});
    document.addEventListener('visibilitychange', () => updateOutput(0.25));
    updateControls();
  }

  window.MASULAudio = Object.freeze({
    start,
    toggle,
    enterScene,
    setConversationActive,
    profileForScene,
    getSnapshot: () => ({started, enabled, volume, currentProfile, conversationActive})
  });

  setupControls();
}());
