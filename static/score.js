/* Original instrumental score for MASUL: Between the Lines. */
(function () {
  'use strict';

  // Each bar holds a chord and optional felt-piano notes as [beat, MIDI note].
  // The opening's F-sharp, A, E, D motif returns in the last-page cue.
  const cues = {
    morning: {bpm: 72, level: 0.84, bars: [
      {chord: [50, 57, 61, 66], melody: [[0.5, 66], [2, 69]]},
      {chord: [47, 57, 62, 66], melody: [[0, 64], [2.5, 62]]},
      {chord: [43, 54, 57, 62], melody: [[1, 66], [2.5, 64]]},
      {chord: [45, 55, 59, 64], melody: [[0.5, 59], [2, 61]]}
    ]},
    cafe: {bpm: 80, level: 0.77, bars: [
      {chord: [50, 57, 59, 66], melody: [[0.25, 69], [1.75, 66], [3, 64]]},
      {chord: [43, 54, 57, 62], melody: [[1, 62], [2.75, 66]]},
      {chord: [47, 54, 57, 62], melody: [[0.25, 69], [2, 71]]},
      {chord: [45, 55, 59, 64], melody: [[0.75, 69], [2.5, 64]]}
    ]},
    campus: {bpm: 88, level: 0.91, pulse: [0, 1.5, 3], bars: [
      {chord: [47, 57, 62, 66], melody: [[0.5, 66], [2.5, 69]]},
      {chord: [43, 54, 57, 62], melody: [[1.5, 67], [3, 66]]},
      {chord: [50, 57, 61, 66], melody: [[0.5, 64], [2.5, 62]]},
      {chord: [45, 55, 59, 64], melody: [[1.5, 59], [3, 61]]}
    ]},
    deadline: {bpm: 84, level: 1, pulse: [0, 1.5, 3], bars: [
      {chord: [47, 54, 62, 66], melody: [[0, 66], [1.5, 69], [2.75, 73]]},
      {chord: [43, 50, 59, 66], melody: [[0.5, 74], [2.75, 71]]},
      {chord: [47, 54, 62, 64], melody: [[1.5, 66]]}
    ], once: true},
    night: {bpm: 64, level: 0.79, bars: [
      {chord: [47, 54, 61, 62], melody: [[1, 66]]},
      {chord: [43, 50, 57, 61], melody: [[1.5, 69]]},
      {chord: [50, 57, 64, 66], melody: [[0.75, 64], [2.5, 62]]},
      {chord: [45, 52, 57, 59], melody: [[2, 61]]}
    ]},
    closing: {bpm: 88, level: 0.76, bars: [
      {chord: [50, 57, 62, 66], melody: [[0.5, 66], [1.25, 69], [2.5, 74]]},
      {chord: [43, 54, 59, 62], melody: [[0.5, 71], [1.75, 69], [3, 66]]},
      {chord: [45, 52, 57, 64], melody: [[0.5, 64], [1.5, 69], [2.75, 73]]},
      {chord: [50, 57, 62, 66], melody: [[0.25, 74], [1.35, 69], [2.6, 66]]}
    ], once: true}
  };

  const LOOKAHEAD = 0.28;
  const POLL_MS = 100;
  const midiToHz = (note) => 440 * 2 ** ((note - 69) / 12);

  function createScore(context, output, reducedMotion, ramp) {
    function wave(harmonics) {
      return context.createPeriodicWave(new Float32Array(harmonics.length + 1), new Float32Array([0, ...harmonics]));
    }
    const instruments = {
      felt: {wave: wave([1, 0.32, 0.13, 0.07]), attack: 0.024, tail: 1.15},
      strings: {wave: wave([1, 0.24, 0.11, 0.055]), attack: 0.66, tail: 0.8},
      pulse: {wave: wave([1, 0.2]), attack: 0.13, tail: 0.46}
    };
    const buses = new Map(Object.keys(cues).map((name) => {
      const bus = context.createGain();
      bus.gain.value = 0;
      bus.connect(output);
      return [name, bus];
    }));

    let name = null;
    let timer = null;
    let origin = 0;
    let nextBar = 0;

    function note(instrumentName, midi, start, length, level) {
      const instrument = instruments[instrumentName];
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      const end = start + length + instrument.tail;
      oscillator.setPeriodicWave(instrument.wave);
      oscillator.frequency.value = midiToHz(midi);
      envelope.gain.setValueAtTime(0, start);
      envelope.gain.linearRampToValueAtTime(level, start + instrument.attack);
      if (instrumentName === 'strings') {
        envelope.gain.linearRampToValueAtTime(level * 0.85, start + length);
        envelope.gain.linearRampToValueAtTime(0, end);
      } else {
        envelope.gain.exponentialRampToValueAtTime(0.0001, end);
      }
      oscillator.connect(envelope).connect(buses.get(name));
      oscillator.onended = () => envelope.disconnect();
      oscillator.start(start);
      oscillator.stop(end + 0.02);
    }

    function schedule() {
      if (!name || timer === null || context.state !== 'running') return;
      const cue = cues[name];
      const beat = 60 / cue.bpm;
      const barLength = beat * 4;
      const now = context.currentTime;
      const calm = reducedMotion.matches;
      // After a hidden tab or a muted interval, skip whole elapsed bars.
      nextBar = Math.max(nextBar, Math.floor((now - origin) / barLength));
      while ((!cue.once || nextBar < cue.bars.length) && origin + nextBar * barLength < now + LOOKAHEAD) {
        const bar = cue.bars[nextBar % cue.bars.length];
        const start = origin + nextBar * barLength;
        const remaining = start + barLength - Math.max(start, now);
        if (remaining > 0.75) {
          const swell = name === 'deadline' && nextBar === 1 && !calm ? 1.28 : 1;
          bar.chord.forEach((pitch, i) => note('strings', pitch, Math.max(start, now) + 0.012, remaining - 0.03,
            (i === 0 ? 0.10 : 0.073) * swell));
        }
        // Keep the softer held harmony for reduced-motion users.
        if (!calm) {
          for (const [offset, pitch] of bar.melody || []) {
            if (start + offset * beat >= now) note('felt', pitch, start + offset * beat, 0.3, 0.27);
          }
          for (const offset of cue.pulse || []) {
            if (start + offset * beat >= now) note('pulse', bar.chord[0], start + offset * beat, 0.12, 0.145);
          }
        }
        nextBar += 1;
      }
      if (cue.once && nextBar >= cue.bars.length) setPlaying(false);
    }

    function setPlaying(playing) {
      const cue = cues[name];
      const hasMusic = cue && (!cue.once || nextBar < cue.bars.length);
      if (playing && hasMusic && timer === null) {
        timer = window.setInterval(schedule, POLL_MS);
        schedule();
      } else if ((!playing || !hasMusic) && timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    }

    function enter(next, seconds) {
      if (next === name) return;
      name = next;
      origin = context.currentTime + 0.065;
      nextBar = 0;
      for (const [track, bus] of buses) {
        ramp(bus.gain, track === name ? cues[track].level : 0, seconds);
      }
      if (name) schedule();
      else setPlaying(false);
    }

    return {enter, setPlaying};
  }

  window.createMASULScore = createScore;
}());
