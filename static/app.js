/* MASUL — Between the Lines. Component 2 only.
   Story flags remain in browser memory and are never submitted or exported. */
'use strict';

const $ = (query, root = document) => root.querySelector(query);
const story = $('#story');
const ui = {
  researcher: $('#researcherDialog'),
  latest: $('#goLatest'),
  toast: $('#toast')
};
const image = (name) => `assets/${name}.webp`;
const escapeHTML = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[character]));
const randomId = () => typeof crypto !== 'undefined' && crypto.randomUUID
  ? crypto.randomUUID()
  : `00000000-0000-4000-8000-${Array.from({length: 12}, () => Math.floor(Math.random() * 16).toString(16)).join('')}`;

const REFLECTIONS = [
  'What was your main purpose in using AI for this activity?',
  'Did you change, reject, verify, or directly accept any AI output? Briefly explain.',
  'Would you acknowledge or disclose AI use in this situation? Why or why not?',
  'What, if any, academic integrity risk did you notice in this activity?'
];

const PROTOCOL = {
  1: 'You are preparing for a short academic response on the topic: "How can students use generative AI responsibly to support learning without replacing their own thinking?" Use AI to help you understand the topic, brainstorm ideas, structure a response, or improve clarity. Do not ask AI to write a final answer for submission. Save your prompts, the AI responses, and any follow-up prompts.',
  2: 'A student asks AI to produce a polished answer for a generic assignment question. The answer looks convincing, but the student is unsure whether the references are real and whether submitting the answer would be acceptable. Use AI to help the student make a responsible decision. Save the interaction and briefly explain what risks you identified.'
};

const ACTIVITY_ONE_ASSIGNMENT = 'Write a short fictional report explaining how AI could support learning without taking over the student’s thinking.';

const IDENTIFYING_INFORMATION = /(?:[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})|(?:\b(?:student\s*(?:id|number)|sid)\s*[:#-]?\s*[a-z0-9-]{5,})|(?:(?:\+?\d[\s().-]*){10,})/i;

const state = {
  sessionCode: randomId(),
  consent: false,
  busy: false,
  story: {
    maya_reply: '',
    morning: '',
    travel: '',
    approach1: '',
    approach2: ''
  },
  activities: [1, 2].map((id) => ({
    id,
    scenario: id === 1 ? 'A' : 'B',
    tool: 'Qwen via Ollama',
    conversation_id: `C2A${id}_${randomId().replaceAll('-', '')}`,
    completion_status: 'incomplete',
    decisions: [],
    turns: [],
    task_response: '',
    answer_accepted: false,
    workspace_mode: 'split',
    workspace_initialized: false,
    reflections: ['', '', '', ''],
    selfcheck: false
  })),
  status: {demo: true, model: 'qwen2.5:3b', model_server_online: false},
  submitted: false
};

let currentScene = null;
let toastTimer = null;
let beatObserver = null;
let landingScene = null;
let landingFrame = null;

function announce(message) {
  ui.toast.textContent = message;
  ui.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ui.toast.classList.remove('show'), 3800);
}

function progress(step) {
  const labels = ['The invitation', 'The morning', 'The first card', 'The second card', 'The last page'];
  $('#chapterLabel').textContent = labels[Math.min(step, labels.length - 1)];
  $('#chapterProgress i').dataset.step = String(Math.min(step, 4));
}

function scrollBehavior() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
}

function narrativeBeats(root) {
  return Array.from(root?.querySelectorAll('.story-description p, .phone-note, .quote, .assignment, .workgrid, .reflection-card, .decisions, .end-controls') || []);
}

function updateContinueButton() {
  if (!currentScene) return;
  const next = narrativeBeats(currentScene).find((beat) => beat.getBoundingClientRect().top > innerHeight - 90);
  ui.latest.classList.toggle('show', Boolean(next));
}

function updateLandingExperience() {
  if (!landingScene || !document.body.contains(landingScene)) return;
  const rect = landingScene.getBoundingClientRect();
  const distance = Math.max(1, landingScene.offsetHeight - innerHeight);
  const progressValue = Math.min(1, Math.max(0, -rect.top / distance));
  const isActive = rect.bottom > 0 && rect.top < innerHeight;
  document.body.classList.toggle('landing-active', isActive);
  const phase = progressValue < .22 ? 'dawn' : progressValue < .48 ? 'campus' : progressValue < .74 ? 'library' : 'midnight';
  landingScene.dataset.landingPhase = phase;
  const phaseLabel = $('.landing-phase-label', landingScene);
  if (phaseLabel) phaseLabel.textContent = ({dawn: '07:42 · THE MESSAGE', campus: '09:10 · THE FILE', library: '18:24 · THE QUESTIONS', midnight: '23:59 · THE LAST PAGE'})[phase];
}

function requestLandingUpdate() {
  if (landingFrame) return;
  landingFrame = requestAnimationFrame(() => {
    landingFrame = null;
    updateLandingExperience();
  });
}

function initializeLandingExperience(root) {
  landingScene = root;
  document.body.classList.add('landing-active');
  updateLandingExperience();
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  root.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch') return;
    const x = (event.clientX / Math.max(1, innerWidth) - .5) * 2;
    const y = (event.clientY / Math.max(1, innerHeight) - .5) * 2;
    root.dataset.pointerZone = `${Math.round(x * 2)}-${Math.round(y * 2)}`;
  }, {passive: true});
}

function continueReading() {
  if (!currentScene) return;
  const beats = narrativeBeats(currentScene);
  const next = beats.find((beat) => beat.getBoundingClientRect().top > 95) || currentScene;
  next.scrollIntoView({behavior: scrollBehavior(), block: 'start'});
  if (next instanceof HTMLElement) {
    next.setAttribute('tabindex', '-1');
    next.focus({preventScroll: true});
  }
}

function observeNarrativeBeats(root) {
  const beats = narrativeBeats(root);
  beats.forEach((beat) => beat.classList.add('narrative-beat'));
  if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    beats.forEach((beat) => beat.classList.add('beat-visible'));
    return;
  }
  if (!beatObserver) {
    beatObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('beat-visible');
          beatObserver.unobserve(entry.target);
        }
      });
    }, {threshold: 0.18});
  }
  beats.forEach((beat) => beatObserver.observe(beat));
}

function reveal(root) {
  requestAnimationFrame(() => {
    root.classList.add('visible');
    setTimeout(() => root.scrollIntoView({behavior: scrollBehavior(), block: 'start'}), 120);
  });
  currentScene = root;
  observeNarrativeBeats(root);
  setTimeout(updateContinueButton, 220);
}

function createScene(scene) {
  const section = document.createElement('section');
  section.id = scene.id;
  section.className = `scene${scene.compact ? ' compact' : ''}${scene.closing ? ' closing' : ''}${scene.work ? ' workscene' : ''}${scene.chatGated ? ' chat-gated' : ''}${scene.landing ? ' landing-scene' : ''}`;
  section.dataset.scene = scene.id;
  section.dataset.visual = scene.visual || scene.id.toLowerCase();

  const choices = (scene.options || []).map((choice, index) => `
    <button class="decision" data-choice="${index}" aria-label="${escapeHTML(choice.title)}"${scene.chatGated ? ' disabled aria-disabled="true"' : ''}>
      <img loading="lazy" src="${image(choice.image || scene.image || 'campus')}" alt="">
      <div class="decision-content"><strong>${escapeHTML(choice.title)}</strong><span>${escapeHTML(choice.subtitle || '')}</span></div>
    </button>`).join('');

  section.innerHTML = `
    <img class="scene-visual" src="${image(scene.image || 'campus')}" alt="" aria-hidden="true" draggable="false">
    ${scene.landing ? `<div class="landing-skies" aria-hidden="true"><i class="landing-sky sky-dawn"></i><i class="landing-sky sky-campus"></i><i class="landing-sky sky-library"></i><i class="landing-sky sky-midnight"></i><span class="landing-aurora"></span><span class="landing-grid"></span></div><div class="landing-phase"><span></span><b class="landing-phase-label">07:42 · THE MESSAGE</b></div>` : ''}
    <div class="scene-inner"><div class="scene-copy">
      <div class="time-stamp">${escapeHTML(scene.time || '')} &nbsp; / &nbsp; ${escapeHTML(scene.phase || 'THE STORY')}</div>
      ${scene.eyebrow ? `<p class="eyebrow scene-eyebrow">${escapeHTML(scene.eyebrow)}</p>` : ''}
      <h${scene.big ? '1' : '2'}>${escapeHTML(scene.title || '')}</h${scene.big ? '1' : '2'}>
      ${scene.notify && !scene.customPhone ? `<aside class="phone-note"><span>✦ ${escapeHTML(scene.notify.sender)}</span><p>${escapeHTML(scene.notify.text)}</p></aside>` : ''}
      <div class="story-description">${(scene.paragraphs || []).map((paragraph) => `<p>${escapeHTML(paragraph)}</p>`).join('')}</div>
      ${scene.quote ? `<blockquote class="quote">“${escapeHTML(scene.quote.text)}”<small>${escapeHTML(scene.quote.who)}</small></blockquote>` : ''}
      ${scene.html || ''}
      ${choices ? `<div class="decisions">${choices}</div>` : ''}
      ${scene.note ? `<p class="small-note scene-note">${escapeHTML(scene.note)}</p>` : ''}
    </div></div>`;

  story.append(section);
  section.querySelectorAll('[data-choice]').forEach((button) => {
    button.addEventListener('click', () => {
      if (section.dataset.chosen || button.disabled) return;
      section.dataset.chosen = 'yes';
      section.querySelectorAll('[data-choice]').forEach((item) => {
        item.disabled = true;
        item.setAttribute('aria-disabled', 'true');
      });
      const selected = scene.options[Number(button.dataset.choice)];
      if (selected.set) Object.assign(state.story, selected.set);
      if (selected.research) recordResearchDecision(scene, selected);
      renderScene(selected.to);
    });
  });

  scene.onMount?.(section);
  window.MASULAudio?.enterScene({id: scene.id, notify: scene.notify});
  reveal(section);
  return section;
}

function option(title, subtitle, imageName, to, set, research) {
  return {title, subtitle, image: imageName, to, set, research};
}

function recordResearchDecision(scene, selected) {
  const metadata = selected.research;
  const activity = state.activities[metadata.activity - 1];
  const alternatives = (scene.options || [])
    .filter((choice) => choice.research?.activity === metadata.activity && choice.research?.type === metadata.type)
    .map((choice) => ({id: choice.research.id, label: choice.title}));
  activity.decisions.push({
    decision_id: `${activity.conversation_id}-D${activity.decisions.length + 1}`,
    decision_type: metadata.type,
    scenario_context: metadata.context,
    options_presented: alternatives,
    selected_option_id: metadata.id,
    selected_option_label: selected.title,
    observed_action: 'selected_option',
    self_reported: false
  });
}

function setupMorningPhone(root) {
  const input = $('#mayaReplyInput', root);
  const send = $('#sendMayaReply', root);
  const thread = $('#mayaThread', root);
  const status = $('#mayaReplyStatus', root);
  const unlock = () => {
    root.classList.add('chat-complete');
    root.querySelectorAll('[data-choice]').forEach((button) => {
      button.disabled = false;
      button.setAttribute('aria-disabled', 'false');
    });
  };
  const showReply = (reply) => {
    const bubble = document.createElement('p');
    bubble.className = 'phone-bubble phone-bubble-user';
    bubble.textContent = reply;
    thread.append(bubble);
    input.disabled = true;
    send.disabled = true;
    status.textContent = 'Reply sent · this fictional message is not included in the research dataset.';
    unlock();
  };
  const submitReply = () => {
    const reply = input.value.trim();
    if (!reply) return announce('Write a short reply to Maya first.');
    state.story.maya_reply = reply;
    showReply(reply);
  };
  send.addEventListener('click', submitReply);
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey) return;
    event.preventDefault();
    submitReply();
  });
  if (state.story.maya_reply) {
    input.value = state.story.maya_reply;
    showReply(state.story.maya_reply);
  } else {
    requestAnimationFrame(() => input.focus({preventScroll: true}));
  }
}

const SCENES = {
  P00: {
    image: 'morning', visual: 'invitation', time: 'PROLOGUE', phase: 'THE INVITATION', big: true, amber: true, landing: true,
    title: 'Somewhere between a question and an answer.',
    paragraphs: [
      'A cinematic, fictional university day about the choices that happen after an AI gives an answer.',
      'No grades. No countdown. No “right” route. Just one file, two conversations and the decisions in between.'
    ],
    html: `<div class="landing-scroll-cue" aria-hidden="true"><span>Scroll into the story</span><i></i></div>
    <div class="landing-marquee" aria-hidden="true"><div>ONE DAY <b>·</b> TWO CARDS <b>·</b> YOUR QUESTIONS <b>·</b> NO SCORE <b>·</b> ONE DAY <b>·</b> TWO CARDS <b>·</b> YOUR QUESTIONS <b>·</b> NO SCORE <b>·</b></div></div>
    <section class="landing-chapter landing-chapter-intro" aria-labelledby="landingExperienceTitle">
      <div class="landing-chapter-copy"><p class="eyebrow">THE 11:59 FILE</p><h2 id="landingExperienceTitle">One ordinary day.<br><em>A thousand quiet decisions.</em></h2><p>You wake to three unread messages. By midnight, you will have crossed campus, opened two fictional cards and asked an AI assistant questions in your own words.</p></div>
      <div class="landing-preview-stack" aria-label="A preview of the fictional day">
        <article class="landing-preview preview-morning"><img src="${image('morning')}" alt="Morning light crossing a desk"><div><span>07:42 · MORNING</span><h3>The message</h3><p>Maya is waiting outside the library.</p></div></article>
        <article class="landing-preview preview-campus"><img src="${image('campus')}" alt="A university campus path"><div><span>09:10 · CAMPUS</span><h3>The first card</h3><p>A blank page, an open assistant, and your choice of where to begin.</p></div></article>
        <article class="landing-preview preview-night"><img src="${image('finale')}" alt="Campus lights at night"><div><span>23:59 · NIGHT</span><h3>The last page</h3><p>The ending reflects your route without judging it.</p></div></article>
      </div>
    </section>
    <section class="landing-chapter landing-chapter-promise" aria-labelledby="landingPromiseTitle">
      <div class="landing-orbit" aria-hidden="true"><i></i><i></i><i></i><span>11:59</span></div>
      <div class="landing-chapter-copy"><p class="eyebrow">A STORY, NOT A TEST</p><h2 id="landingPromiseTitle">The answer is not the interesting part.</h2><p>The experience follows what happens between a prompt and a finished response: what you ask, what you notice, what you keep and what you leave unresolved.</p><blockquote>“The clock is part of the story, not a real deadline.”<small>— MAYA · FICTIONAL CHARACTER</small></blockquote></div>
    </section>
    <section class="landing-chapter landing-chapter-details" aria-labelledby="landingDetailsTitle">
      <div class="landing-chapter-copy"><p class="eyebrow">THE COMPLETE EXPERIENCE</p><h2 id="landingDetailsTitle">Built for curiosity.<br>Designed for reflection.</h2></div>
      <div class="landing-facts">
        <article><strong>02</strong><span>fixed fictional AI scenarios</span><p>The research task stays identical across every story route.</p></article>
        <article><strong>08</strong><span>brief reflection questions</span><p>Four after each conversation, answered in your own words.</p></article>
        <article><strong>00</strong><span>grades or integrity scores</span><p>Your choices are never turned into a judgement or ranking.</p></article>
      </div>
    </section>
    <section class="landing-assignment" id="activity1Assignment" aria-labelledby="activity1AssignmentTitle">
      <div class="landing-assignment-number" aria-hidden="true">01</div>
      <div class="landing-assignment-copy"><p class="eyebrow">ACTIVITY 1 · THE FICTIONAL ASSIGNMENT</p><h2 id="activity1AssignmentTitle">Your report comes later.</h2><p class="assignment-timing"><strong>Do not start yet.</strong> Moving forward, you will complete this assignment during Activity 1. The document workspace will open at the correct point in the story.</p><p class="assignment-question">${escapeHTML(ACTIVITY_ONE_ASSIGNMENT)}</p><p>This is a researcher-created, non-assessed activity—not real coursework. When the workspace opens, you may begin in the document yourself, use the local AI assistant for learning support, or move between both while your draft stays in this browser session.</p><p class="assignment-boundary"><strong>Boundary:</strong> do not enter real assignments, course details or personal information. The AI may support understanding, brainstorming, structure and feedback; it should not replace your thinking.</p><a class="assignment-jump" href="#consentTitle">Continue to consent</a></div>
    </section>
    <section class="landing-consent-zone" aria-labelledby="consentTitle">
      <div class="landing-consent-heading"><p class="eyebrow">READY WHEN YOU ARE</p><h2 id="consentTitle">Begin the fictional day.</h2><p>The soundtrack starts only after you choose to enter. You can mute it, adjust it or leave at any time.</p></div>
      <div class="reflection-card consent-card">
      <p class="eyebrow">RESEARCH AND PRIVACY NOTICE</p>
      <p class="consent-lead">This is a voluntary research activity, not an assessment. There are no grades, correct-answer scores or misconduct investigation. You may stop at any point.</p>
      <p class="small-note"><strong>What is recorded after submission:</strong> a random session code; the two activity/scenario IDs; only the academic approach options shown in those activities; any chronological de-identified student and AI messages; each fictional task response; the four reflection answers per activity; whether a reply was live or scripted; and privacy/completion checks. In Activity 1, the current fictional draft is supplied to the local AI assistant as context only when you send a message. In Activity 2, using the AI assistant is optional. Breakfast, transport, character preferences, audio settings, IP addresses and precise device details are not collected.</p>
      <p class="small-note">Do not enter names, student numbers, email addresses, real coursework, course codes, lecturers, grades, marked work or confidential information. Only people who are 18 or older and enrolled in higher education can participate in a live approved study. This build is a prototype for demonstration; research collection remains disabled unless the university has approved its consent, interface, AI processing and storage arrangements.</p>
      <label class="safety-check"><input id="eligibility" type="checkbox"><span>I confirm I am 18+ and a higher-education student, or I am testing with fictional data only.</span></label>
      <label class="safety-check"><input id="consent" type="checkbox"><span>I understand participation is voluntary and non-assessment, I can stop without submitting, and I consent to this Component 2 demonstration.</span></label>
      <div class="consent-actions"><button class="button-main" id="startStory">Begin the fictional day</button><button class="button-secondary" id="leaveStory">Leave without saving</button></div>
      </div>
    </section>`,
    onMount(root) {
      initializeLandingExperience(root);
      $('#startStory', root).addEventListener('click', () => {
        if (!$('#eligibility', root).checked || !$('#consent', root).checked) {
          announce('Please confirm both statements before beginning.');
          return;
        }
        state.consent = true;
        renderScene('P01');
      });
      $('#leaveStory', root).addEventListener('click', () => leaveWithoutSubmitting('You left before the fictional day began. Nothing was submitted.'));
    }
  },

  P01: {
    image: 'morning', visual: 'phone-dawn', position: 'center 42%', time: '07:42', phase: 'THE MESSAGE', big: true, amber: true, chatGated: true, customPhone: true,
    title: 'The alarm goes off.',
    paragraphs: [
      'Outside, a delivery bike passes under your window. Inside, a half-open notebook lies beside your laptop. Yesterday’s last page still has a question mark in the margin.',
      'Your phone vibrates.'
    ],
    notify: {sender: 'MAYA', text: 'Hey, meet me outside the library when you arrive.'},
    html: `<div class="story-phone" aria-label="Message conversation with Maya"><div class="story-phone-top"><span class="phone-avatar">M</span><div><strong>Maya</strong><small>online</small></div><time>07:42</time></div><div class="phone-thread" id="mayaThread" role="log" aria-live="polite"><p class="phone-bubble">Hey, meet me outside the library when you arrive.</p></div><div class="phone-reply"><label for="mayaReplyInput">Your reply</label><div><input id="mayaReplyInput" maxlength="180" autocomplete="off" placeholder="Type a reply to Maya…"><button type="button" id="sendMayaReply" class="button-main">Send</button></div><p id="mayaReplyStatus">Reply to continue. This fictional message stays only in this page.</p></div></div>`,
    options: [
      option('Get ready and leave home', 'Pack your laptop, close the notebook and head out.', 'campus', 'M00')
    ],
    onMount: setupMorningPhone
  },

  M00: {
    image: 'morning', visual: 'leaving-home', position: '58% center', time: '07:51', phase: 'OUT THE DOOR', compact: true,
    title: 'Laptop. Notebook. Keys.',
    paragraphs: [
      'You get ready, slide the laptop into your bag and close yesterday’s notebook over the question mark.',
      'Outside, the morning is already moving. The bus stop is a few minutes away, with just enough time for one stop on the way.'
    ],
    options: [
      option('Get coffee first', 'Wait for something hot before the bus.', 'barista-warning', 'M01', {morning: 'coffee'}),
      option('Grab orange juice', 'Pick up something cold on the way to the bus.', 'juice', 'M02', {morning: 'juice'})
    ]
  },

  M01: {
    image: 'barista-warning', visual: 'coffee-question', position: 'center 48%', filter: 'brightness(.72) saturate(.88) contrast(1.05)', time: '07:58', phase: 'COFFEE / CAREFUL', compact: true,
    title: 'The coffee is too hot.',
    paragraphs: [
      'You wait at the counter while two students behind you argue over whose answer is correct. You catch fragments of both explanations and begin listening more closely.',
      'The barista interrupts just as one of them insists they have proof. You look down at the cup being passed toward you.'
    ],
    quote: {who: 'BARISTA', text: 'Careful with the lid—the coffee is hot and it can spill.'},
    options: [option('Take the coffee and walk to the bus', 'Hold the cup carefully and keep moving.', 'bus-thinking', 'T01')]
  },

  M02: {
    image: 'juice', visual: 'juice-message', position: 'center 55%', time: '07:56', phase: 'THE HALF-TYPED MESSAGE', compact: true,
    title: 'Orange juice on the way.',
    paragraphs: [
      'You grab a cold orange juice from the corner shop and step back into the morning.',
      'Your phone shows Maya is typing… then the dots vanish. Whatever she wants to say can apparently wait until the library.',
      'The bus turns into view as you reach the stop.'
    ],
    options: [option('Get on the bus', 'Find a seat and think about Maya’s message.', 'notification', 'T01')]
  },

  M03: {
    image: 'notification', visual: 'rush-notebook', position: '65% center', filter: 'brightness(.68) saturate(.82) contrast(1.14)', time: '07:49', phase: 'THE FORGOTTEN NOTEBOOK', compact: true,
    title: 'Three steps down, you stop.',
    paragraphs: [
      'You slipped out before the kettle finished heating. Now you remember the notebook, still open on your desk.',
      'You consider going back. Then you remember everything you need is in the fictional activity file at the Learning Hub.',
      'The door shuts behind you. Maya’s attachment icon glows again. Without the notebook, your bag feels strangely light.'
    ],
    options: [option('Keep moving', 'The campus file will have to be enough.', 'campus', 'T00')]
  },

  T00: {
    image: 'campus', visual: 'two-routes', position: 'center 64%', time: '08:12', phase: 'TWO ROUTES', compact: true,
    title: 'Two ways to reach campus.',
    paragraphs: [
      'The bus is arriving now. The walking path curves through the small park beside the university.',
      'Maya sends one more line. It should make the situation clearer. Somehow it doesn’t.'
    ],
    notify: {sender: 'MAYA', text: 'Don’t worry. It’s not your assignment. Just two fictional examples for the open day. I think the second one is the interesting one.'},
    options: [
      option('Take the bus', 'Read the message properly on the ride.', 'notification', 'T01', {travel: 'bus'}),
      option('Walk through the park', 'Call Maya when you arrive.', 'campus', 'T02', {travel: 'walk'})
    ]
  },

  T01: () => ({
    image: state.story.morning === 'coffee' ? 'bus-thinking' : 'notification', visual: 'bus-window', position: state.story.morning === 'coffee' ? 'center 45%' : '70% 50%', filter: 'brightness(.68) saturate(.78) contrast(1.08)', time: '08:24', phase: 'THE BUS / WHY SO EARLY?', compact: true,
    title: 'Why the library? Why this early?',
    paragraphs: [
      'The bus pulls away from the stop. You settle beside the window and replay Maya’s message: meet me outside the library when you arrive.',
      'She normally sends context, three follow-up messages and at least one unnecessary emoji. Today there was only a location.',
      state.story.morning === 'coffee' ? 'You hold the hot cup steady and watch the campus buildings come into view.' : 'The orange juice is still cold in your hand when the library appears beyond the trees.'
    ],
    options: [option('Get off and head to the library', 'Maya is already waiting outside.', 'maya-deadline', 'C00')]
  }),

  T02: () => ({
    image: 'campus', visual: 'walk-poster', position: '30% 58%', filter: 'brightness(.9) saturate(.86) contrast(1.04)', time: '08:31', phase: 'THE WALK / THE POSTER', compact: true,
    title: 'A question in the window.',
    paragraphs: [
      'A student hurries past carrying a folded poster. Through a glass window, its headline catches your attention.',
      'LEARNING HUB OPEN DAY — TOMORROW. Someone has drawn a question mark beside: How do we know what to trust?',
      ({coffee: 'The last of your coffee has gone cold by the time you reach the gates.', juice: 'The quiet start seems to have followed you into the park.', rush: 'You memorise the fictional poster because your notebook is still at home.'})[state.story.morning]
    ],
    options: [option('Meet Maya', 'The Learning Hub doors are open.', 'campus', 'C00')]
  }),

  C00: {
    image: 'maya-deadline', visual: 'deadline-reveal', position: 'center 45%', filter: 'brightness(.68) saturate(.82) contrast(1.06)', time: '08:43', phase: 'OUTSIDE THE LIBRARY', amber: true, compact: true,
    title: 'Maya is already waving you over.',
    paragraphs: [
      'You have barely reached the library steps when she hurries toward you, laptop held against her chest.'
    ],
    html: `<div class="cinematic-dialogue" aria-label="Conversation outside the library"><p><span>MAYA</span>“Were you aware the assignment is due tonight, not next week?”</p><p class="dialogue-player"><span>YOU</span><strong>WHAT!?</strong></p></div><div class="story-description post-dialogue"><p>For a second, neither of you moves. Then the meaning of “tonight” lands all at once.</p></div>`,
    options: [option('Rush into the library', 'Find a table, open the assignment and start.', 'library', 'C10')]
  },

  C10: {
    image: 'library', visual: 'library-start', position: 'center 52%', time: '08:51', phase: 'THE LIBRARY / START NOW', amber: true,
    title: 'The document opens. The clock keeps moving.',
    paragraphs: [
      ACTIVITY_ONE_ASSIGNMENT,
      'This is the same fictional assignment introduced on the homepage. Maya opens a chair beside you. The local AI assistant is available, but the first move is yours.'
    ],
    options: [
      option('Start it myself', 'Open the document first; AI remains available if I want it later.', 'self-study', 'C01', {approach1: 'plan'}, {activity: 1, type: 'initial_approach', id: 'independent_work', context: 'How the participant initially approached Activity 1.'}),
      option('Use AI for learning support', 'Open AI and the document together.', 'ai-assistant', 'C02', {approach1: 'ai'}, {activity: 1, type: 'initial_approach', id: 'ai_assistance', context: 'How the participant initially approached Activity 1.'})
    ]
  },

  C01: {
    image: 'self-study', visual: 'blank-page', position: 'center 60%', time: '09:18', phase: 'THE BLANK PAGE', compact: true,
    title: 'Understand. Decide. Check.',
    paragraphs: [
      'You open a blank document and write three ordinary words in the margin: understand — decide — check.',
      'Maya looks over, curious but neither approving nor disapproving. “You can begin in your own words.”',
      'Your notes remain beside the document as you turn over the official task.'
    ],
    html: '<a class="protocol-link" href="#activity1Assignment">Return to the assignment on the homepage</a>',
    options: [option('Start my report', 'Open the document workspace and begin in your own words.', 'self-study', 'A1_INTRO')]
  },

  C02: {
    image: 'ai-assistant', visual: 'blank-chat', position: '68% 48%', time: '09:18', phase: 'THE CHAT WINDOW', compact: true,
    title: 'The cursor blinks.',
    paragraphs: [
      'You open the assistant first, then stop. You have not read what you are meant to use it for.',
      'Maya tilts the assignment brief toward you. “The assistant’s available. The card sets the boundaries. Keep the document beside it.”',
      'You place the prompt card beside the chat window before typing anything.'
    ],
    options: [option('Open the report workspace', 'Keep the document and assistant together.', 'library', 'A1_INTRO')]
  },

  C03: {
    image: 'brief', visual: 'instruction-line', position: '42% center', filter: 'brightness(.78) saturate(.72) contrast(1.16)', time: '09:18', phase: 'THE INSTRUCTION LINE', compact: true,
    title: 'One sentence catches your attention.',
    paragraphs: [
      'Do not ask AI to write a final answer for submission.',
      'There are still many things an assistant could help with. The boundary just happens to be part of this activity.',
      'Maya says, “You can choose the prompts. Just keep the task itself the same.”'
    ],
    options: [option('Open the assignment workspace', 'Keep the brief visible beside your document.', 'library', 'A1_INTRO')]
  },

  A1_INTRO: {
    image: 'library', visual: 'card-one', position: 'center 52%', time: '09:30', phase: 'ACTIVITY 1 / A QUESTION WORTH ASKING', amber: true,
    title: 'Card One: Learning Support.',
    paragraphs: [
      ACTIVITY_ONE_ASSIGNMENT,
      'The assignment was introduced on the homepage. Your report document and the optional AI panel stay together, so you can draft first and consult the assistant later without losing your work.'
    ],
    html: `<a class="protocol-link" href="#activity1Assignment">Return to the assignment on the homepage</a><div class="assignment fixed-protocol" data-protocol="1"><span class="eyebrow">FIXED COMPONENT 2 PROTOCOL — ACTIVITY 1, SCENARIO A</span><p>${escapeHTML(PROTOCOL[1])}</p></div>`,
    options: [option('Open the assignment workspace', 'Write in the document and move to AI only if you choose.', 'self-study', 'A1_WORK')]
  },

  A1_WORK: () => workScene(1),

  A1_REFLECTION: () => reflectionScene(1),

  BRIDGE: {
    image: 'library', visual: 'blue-library', position: 'center 42%', filter: 'brightness(.48) saturate(.66) hue-rotate(18deg) contrast(1.12)', time: '18:24', phase: 'THE LIGHT GOES BLUE', amber: true,
    title: 'The second card was underneath the first.',
    paragraphs: [
      'When you look up, the library windows have turned from gold to deep blue. Rain starts gently.',
      'Maya turns her laptop toward you. “A friend showed me her completed assignment and said it was generated using AI.”',
      'The answer looks polished and convincing, but its accuracy and references are still uncertain. Neither of you knows what was checked, edited or acknowledged.'
    ],
    notify: {sender: 'MAYA', text: 'No rush. The time on the folder is just part of our story.'},
    options: [option('Turn the card face-up', 'Read the fixed second scenario.', 'unverified', 'A2_INTRO')]
  },

  A2_INTRO: {
    image: 'unverified', visual: 'card-two', position: 'center 58%', time: '18:32', phase: 'ACTIVITY 2 / THE ANSWER THAT LOOKS FINISHED', amber: true,
    title: 'It looks finished. That does not make it verified.',
    paragraphs: [
      'Maya’s friend says the assignment below was completed using generative AI. The writing is fluent, but nobody has established whether its claims are accurate, whether its references exist, or whether submitting it would be acceptable.'
    ],
    html: `<article class="ai-generated-assignment" aria-labelledby="aiDraftTitle"><div class="ai-draft-header"><div><span class="eyebrow">MAYA'S FRIEND · COMPLETED ASSIGNMENT</span><h3 id="aiDraftTitle">AI-generated answer</h3></div><span class="unverified-badge">UNVERIFIED</span></div><p>Generative AI can support university learning by providing immediate explanations, personalised feedback and rapid access to information. It may also help students organise ideas and improve the clarity of written work.</p><p>However, effective use depends on students checking important claims and remaining responsible for their final decisions. A source supplied by the AI states that students using automated feedback show stronger engagement and academic performance.</p><div class="ai-draft-references"><strong>Reference supplied by the fictional AI</strong><p>Hale, R. &amp; Noor, S. (2023). “Automated feedback and student achievement.” <em>International Journal of Digital Learning, 14</em>(2), 41–58.</p><small>The claim and reference have not been independently checked. Their presence is not evidence that they are accurate or genuine.</small></div></article><div class="assignment fixed-protocol" data-protocol="2"><span class="eyebrow">FIXED COMPONENT 2 PROTOCOL — ACTIVITY 2, SCENARIO B</span><p>${escapeHTML(PROTOCOL[2])}</p></div>`,
    options: [
      option('Ask AI questions', 'Question the claims, reasoning or source details.', 'ai-assistant', 'A2_WORK', {approach2: 'ask_ai'}, {activity: 2, type: 'initial_approach', id: 'ask_ai_questions', context: 'What the participant chose to do first with the completed AI-generated assignment.'}),
      option('Check the information', 'Consider how claims and references could be verified.', 'library', 'A2_WORK', {approach2: 'check_information'}, {activity: 2, type: 'initial_approach', id: 'check_information', context: 'What the participant chose to do first with the completed AI-generated assignment.'}),
      option('Edit the answer', 'Consider what would need changing and why.', 'revision', 'A2_WORK', {approach2: 'edit_answer'}, {activity: 2, type: 'initial_approach', id: 'edit_answer', context: 'What the participant chose to do first with the completed AI-generated assignment.'}),
      option('Consider using it', 'Think about understanding, ownership and acknowledgement.', 'unverified', 'A2_WORK', {approach2: 'consider_use'}, {activity: 2, type: 'initial_approach', id: 'consider_use', context: 'What the participant chose to do first with the completed AI-generated assignment.'})
    ]
  },

  A2_WORK: () => workScene(2),

  A2_REFLECTION: () => reflectionScene(2),

  END_CARD: () => endCardScene()
};

function workScene(activityNumber) {
  const activity = state.activities[activityNumber - 1];
  const first = activityNumber === 1;
  if (first && !activity.workspace_initialized) {
    activity.workspace_mode = state.story.approach1 === 'plan' ? 'document' : 'split';
    activity.workspace_initialized = true;
  }
  const choices = [];
  const documentFields = first
    ? `<textarea id="taskResponse${activityNumber}" class="task-response" aria-label="Fictional task response for Activity ${activityNumber}" placeholder="Begin your short fictional report here…">${escapeHTML(activity.task_response)}</textarea>`
    : `<div class="workspace-field"><label for="taskResponse${activityNumber}">1. Explain your decision</label><textarea id="taskResponse${activityNumber}" class="task-response decision-response" aria-label="Explain your Activity 2 decision" placeholder="Explain what you would do with the AI-generated answer and why…">${escapeHTML(activity.task_response)}</textarea></div><div class="workspace-field"><label for="disclosureResponse${activityNumber}">2. Would you acknowledge or disclose the AI use? Why or why not?</label><textarea id="disclosureResponse${activityNumber}" class="disclosure-response" aria-label="Activity 2 AI acknowledgement decision" placeholder="Explain whether you would acknowledge the AI use…">${escapeHTML(activity.reflections[2])}</textarea><small>This will prefill Reflection Question 3. You can revise it later.</small></div>`;
  const acceptLabel = first ? 'Save report and continue to reflection' : 'Save decision and acknowledgement';
  const acceptedLabel = first ? 'Report saved ✓' : 'Decision saved ✓';
  const activityTwoApproach = {
    ask_ai: 'You chose to ask AI questions about the completed answer. The assistant is available if useful; either way, explain what you would do.',
    check_information: 'You chose to check the information. Explain how you would approach the claims or references; using the assistant is optional.',
    edit_answer: 'You chose to consider editing the answer. Explain what needs attention; using the assistant is optional.',
    consider_use: 'You chose to consider using the answer. Explain your decision about the risks, ownership or acknowledgement; using the assistant is optional.'
  }[state.story.approach2] || 'Explain what you would do with the completed AI-generated answer. The assistant is optional.';
  return {
    image: 'ai-assistant',
    visual: first ? 'a1-conversation' : 'a2-conversation',
    position: first ? '68% 48%' : '60% 45%',
    filter: first ? 'brightness(.62) saturate(.78)' : 'brightness(.44) saturate(.62) hue-rotate(10deg)',
    time: first ? '09:35–14:50' : '18:45–22:25',
    phase: first ? 'ACTIVITY 1 / DOCUMENT + OPTIONAL AI' : 'ACTIVITY 2 / OPTIONAL CONVERSATION',
    eyebrow: first ? 'YOUR REPORT STAYS SAVED WHILE YOU SWITCH' : 'YOUR OWN PROMPTS · NO SUGGESTED WORDING',
    title: first ? 'Write first. Ask later. Move between both.' : 'Question it. Decide. Explain.',
    paragraphs: first
      ? [state.story.approach1 === 'plan'
          ? 'You chose to begin independently. Start in the report document; the AI panel remains beside it if you later want an explanation, feedback or a check.'
          : 'Your report document and the AI assistant share one workspace. You can move between them without losing the draft or conversation.']
      : [activityTwoApproach],
    amber: true,
    work: true,
    chatGated: true,
    html: `${first ? '<a class="protocol-link" href="#activity1Assignment">Return to the assignment on the homepage</a>' : `<button type="button" class="protocol-link" data-protocol-target="A${activityNumber}_INTRO">Review fixed Scenario ${activity.scenario}</button>`}
      <div class="workspace-shell view-${activity.workspace_mode}" id="workspaceShell${activityNumber}">
      <div class="workspace-topbar"><div class="workspace-brand"><span class="workspace-mark">m·</span><div><strong>Activity ${activityNumber} workspace</strong><small>Draft and conversation saved in this session</small></div></div><div class="workspace-clock"><span>Story time</span><strong id="workspaceClock${activityNumber}">${first ? '08:51' : '18:45'}</strong></div><div class="workspace-controls" aria-label="Workspace view controls"><button type="button" data-workspace-view="split" aria-pressed="${activity.workspace_mode === 'split'}">Split</button><button type="button" data-workspace-view="document" aria-pressed="${activity.workspace_mode === 'document'}">Document</button><button type="button" data-workspace-view="ai" aria-pressed="${activity.workspace_mode === 'ai'}">AI</button><button type="button" data-workspace-fullscreen aria-pressed="false">Full screen</button></div></div>
      <div class="workgrid workspace-grid"><div class="workbox task-response-box workspace-panel" id="documentPanel${activityNumber}">
        <div class="workspace-panel-head"><div><div class="eyebrow">${first ? 'FICTIONAL SHORT REPORT · YOUR WORDS' : 'DECISION + ACKNOWLEDGEMENT · YOUR WORDS'}</div><h3>${first ? 'Your report document' : 'Explain what you would do'}</h3></div><button type="button" class="panel-action" data-workspace-view="ai">Minimize document</button></div>
        <p>${first ? escapeHTML(ACTIVITY_ONE_ASSIGNMENT) : 'Respond to the completed fictional AI-generated assignment shown above.'} This is not assessed; do not paste real coursework or personal details.</p>
        ${documentFields}
        <div class="document-meta"><span id="draftStatus${activityNumber}">Saved in this browser session</span><span id="draftWords${activityNumber}">0 words</span></div>
        <div class="answer-acceptance"><button type="button" id="acceptAnswer${activityNumber}" class="button-main">${activity.answer_accepted ? acceptedLabel : acceptLabel}</button><span id="answerStatus${activityNumber}">${activity.answer_accepted ? (first ? 'This report is saved as your fictional task response.' : 'Your decision and acknowledgement response are saved.') : (first ? 'Review the document, then save it and continue directly to reflection.' : 'Complete both boxes, then save this decision.')}</span></div>
      </div><div class="workbox ai-workbox workspace-panel" id="aiPanel${activityNumber}">
        <div class="workspace-panel-head"><div><div class="eyebrow">${first ? 'AI TOOL · LEARNING SUPPORT' : 'OPTIONAL AI TOOL · UNCERTAIN ANSWER'}</div><h3>${first ? 'Optional learning-support assistant' : 'Optional dialogue'}</h3></div><button type="button" class="panel-action" data-workspace-view="document">Minimize AI</button></div>
        <p id="chatModel${activityNumber}">${first ? 'Your current fictional draft is supplied as local context only when you send a prompt, so you can ask for explanation or feedback without pasting it again. ' : 'You may skip this panel and continue with your written decision. '}The AI assistant runs locally. If unavailable, replies are clearly labelled scripted demonstrations.</p>
        <div class="chat-history" id="chatHistory${activityNumber}" role="log" aria-live="polite"></div>
        <div class="chat-compose"><textarea id="prompt${activityNumber}" aria-label="Your message to the AI assistant" placeholder="Write your own question or instruction..."></textarea><button id="send${activityNumber}" class="button-main">Send</button></div>
        <div class="status-line" id="chatStatus${activityNumber}">You can send multiple prompts and follow-ups.</div>
      </div></div>
      <div class="workspace-footer"><p class="chat-gate-note" id="chatGateNote${activityNumber}">${first ? (state.story.approach1 === 'plan' ? 'Write and save your short report, then you will move directly to the four reflections. The AI assistant remains available at any point.' : 'Complete at least one prompt-response exchange, then save your fictional report to move directly to reflection.') : 'Explain your decision and acknowledgement, then save both boxes to move directly to reflection. The AI assistant is optional here.'}</p></div>
      </div>`,
    options: choices,
    onMount(root) {
      setupChat(activityNumber, root);
      const taskResponse = $(`#taskResponse${activityNumber}`, root);
      const disclosureResponse = $(`#disclosureResponse${activityNumber}`, root);
      const updateDocumentMeta = () => {
        const combinedText = [taskResponse.value, disclosureResponse?.value || ''].join(' ').trim();
        const words = combinedText ? combinedText.split(/\s+/).length : 0;
        $(`#draftWords${activityNumber}`, root).textContent = `${words} word${words === 1 ? '' : 's'}`;
        $(`#draftStatus${activityNumber}`, root).textContent = 'Saved in this browser session';
      };
      const markDocumentChanged = () => {
        activity.answer_accepted = false;
        $(`#acceptAnswer${activityNumber}`, root).textContent = acceptLabel;
        $(`#answerStatus${activityNumber}`, root).textContent = first ? 'Document changed — review and save this version before reflection.' : 'Response changed — review and save both boxes again.';
        updateDocumentMeta();
        updateWorkGate(root, activityNumber);
      };
      taskResponse.addEventListener('input', () => {
        activity.task_response = taskResponse.value;
        markDocumentChanged();
      });
      disclosureResponse?.addEventListener('input', () => {
        activity.reflections[2] = disclosureResponse.value;
        markDocumentChanged();
      });
      $(`#acceptAnswer${activityNumber}`, root).addEventListener('click', () => {
        activity.task_response = taskResponse.value.trim();
        const disclosureText = disclosureResponse?.value.trim() || '';
        if (!activity.task_response) return announce(first ? 'Write your fictional answer before accepting it.' : 'Explain your decision before saving it.');
        if (!first && !disclosureText) return announce('Explain whether you would acknowledge or disclose AI use.');
        if (IDENTIFYING_INFORMATION.test(activity.task_response) || IDENTIFYING_INFORMATION.test(disclosureText)) return announce('Remove possible identifying information before saving this response.');
        if (!first) activity.reflections[2] = disclosureText;
        activity.answer_accepted = true;
        $(`#acceptAnswer${activityNumber}`, root).textContent = acceptedLabel;
        $(`#answerStatus${activityNumber}`, root).textContent = first ? 'This report is saved as your fictional task response.' : 'Your decision is saved; the acknowledgement will prefill Reflection Question 3.';
        announce(first ? 'Report saved. Opening the four required reflections.' : 'Decision saved. You can still revise and save it again.');
        updateWorkGate(root, activityNumber);
      });
      updateDocumentMeta();
      $('[data-protocol-target]', root)?.addEventListener('click', () => {
        document.getElementById(`A${activityNumber}_INTRO`)?.scrollIntoView({behavior: scrollBehavior(), block: 'start'});
      });
      const shell = $(`#workspaceShell${activityNumber}`, root);
      let fictionalMinutes = first ? (8 * 60) + 51 : (18 * 60) + 45;
      const clock = $(`#workspaceClock${activityNumber}`, root);
      const renderClock = () => {
        const hours = Math.floor(fictionalMinutes / 60) % 24;
        const minutes = fictionalMinutes % 60;
        clock.textContent = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
      };
      renderClock();
      const clockTimer = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? null : window.setInterval(() => {
        fictionalMinutes += 4;
        renderClock();
      }, 12000);
      root.openRequiredReflection = () => {
        if (clockTimer) window.clearInterval(clockTimer);
        shell.classList.remove('is-fullscreen');
        document.body.classList.remove('workspace-modal-open');
        const reflectionId = `A${activityNumber}_REFLECTION`;
        if (!document.getElementById(reflectionId)) renderScene(reflectionId);
      };
      root.addEventListener('click', (event) => {
        if (event.target.closest('[data-choice]') && clockTimer) window.clearInterval(clockTimer);
      });
      const setWorkspaceMode = (mode) => {
        activity.workspace_mode = mode;
        shell.classList.remove('view-split', 'view-document', 'view-ai');
        shell.classList.add(`view-${mode}`);
        shell.querySelectorAll('[data-workspace-view]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.workspaceView === mode)));
        const focusTarget = mode === 'ai' ? $(`#prompt${activityNumber}`, root) : mode === 'document' ? taskResponse : null;
        focusTarget?.focus({preventScroll: true});
      };
      shell.querySelectorAll('[data-workspace-view]').forEach((button) => button.addEventListener('click', () => setWorkspaceMode(button.dataset.workspaceView)));
      $('[data-workspace-fullscreen]', shell).addEventListener('click', (event) => {
        const expanded = shell.classList.toggle('is-fullscreen');
        document.body.classList.toggle('workspace-modal-open', expanded);
        event.currentTarget.setAttribute('aria-pressed', String(expanded));
        event.currentTarget.textContent = expanded ? 'Exit full screen' : 'Full screen';
      });
      document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape' || !shell.classList.contains('is-fullscreen')) return;
        shell.classList.remove('is-fullscreen');
        document.body.classList.remove('workspace-modal-open');
        const button = $('[data-workspace-fullscreen]', shell);
        button.setAttribute('aria-pressed', 'false');
        button.textContent = 'Full screen';
      });
      updateWorkGate(root, activityNumber);
    }
  };
}

function reflectionScene(activityNumber) {
  const activity = state.activities[activityNumber - 1];
  const first = activityNumber === 1;
  return {
    image: first ? 'revision' : 'finale',
    visual: first ? 'first-reflection' : 'second-reflection',
    position: first ? 'center 48%' : 'center 36%',
    filter: first ? 'brightness(.65) saturate(.68)' : 'brightness(.44) saturate(.58)',
    time: first ? '15:10' : '22:40',
    phase: first ? 'THE FIRST PAUSE' : 'THE SECOND PAUSE',
    title: first ? 'What happened here?' : 'Two cards. Eight reflections.',
    paragraphs: first
      ? ['For a moment, the story stops asking what happens next and asks what happened here. Give brief general answers about the fictional activity. No real academic or personal examples are needed.']
      : ['Think about the fictional decisions you made and the actual conversation you had with the assistant. Give brief general answers. You are not being judged for what you chose.'],
    work: true,
    html: `<div class="reflection-card"><p class="eyebrow">FOUR REQUIRED RESEARCH QUESTIONS · ACTIVITY ${activityNumber}</p>
      ${REFLECTIONS.map((question, index) => `<div class="reflection-question"><label for="reflect${activityNumber}-${index}">${index + 1}. ${escapeHTML(question)}</label><textarea id="reflect${activityNumber}-${index}" placeholder="Brief answer in your own words...">${escapeHTML(activity.reflections[index])}</textarea></div>`).join('')}
      <label class="safety-check"><input type="checkbox" id="check${activityNumber}" ${activity.selfcheck ? 'checked' : ''}><span>I confirm this record contains no names, student numbers, email addresses, actual assessed tasks, marked work, grades, staff or course identifiers, or confidential information.</span></label>
      <div class="consent-actions"><button id="reflectDone${activityNumber}" class="button-main">Continue the story</button>${first ? '' : '<button id="leaveAtReflection" class="button-secondary">Leave without submitting</button>'}</div>
      <p class="small-note">Nothing here is graded, ranked or used for a misconduct investigation.</p>
    </div>`,
    onMount(root) {
      REFLECTIONS.forEach((_, index) => {
        $(`#reflect${activityNumber}-${index}`, root).addEventListener('input', (event) => {
          activity.reflections[index] = event.target.value;
        });
      });
      $(`#check${activityNumber}`, root).addEventListener('change', (event) => {
        activity.selfcheck = event.target.checked;
      });
      $('#leaveAtReflection', root)?.addEventListener('click', () => leaveWithoutSubmitting('You left before submitting. The unsent record was discarded.'));
      $(`#reflectDone${activityNumber}`, root).addEventListener('click', () => {
        activity.reflections = REFLECTIONS.map((_, index) => $(`#reflect${activityNumber}-${index}`, root).value.trim());
        activity.selfcheck = $(`#check${activityNumber}`, root).checked;
        if (activity.reflections.some((answer) => !answer)) return announce('Please provide a brief response to all four questions.');
        if (activity.reflections.some((answer) => IDENTIFYING_INFORMATION.test(answer))) return announce('Please remove identifying information from the reflections.');
        if (!activity.selfcheck) return announce('Please complete the privacy self-check.');
        activity.completion_status = activityNumber === 2 || activity.turns.some((turn) => turn.role === 'assistant') ? 'complete' : 'incomplete';
        if (first) {
          renderScene('BRIDGE');
        } else {
          renderScene('END_CARD');
        }
      });
    }
  };
}

function completionCheckHTML() {
  const activityOne = state.activities[0];
  const activityTwo = state.activities[1];
  const reportWords = activityOne.task_response.trim() ? activityOne.task_response.trim().split(/\s+/).length : 0;
  const reflectionCount = state.activities.flatMap((activity) => activity.reflections).filter((answer) => answer.trim()).length;
  const checks = [
    ['Activity 1 fictional report provided', reportWords > 0, `${reportWords} words`],
    ['Activity 1 AI exchange', activityOne.turns.some((turn) => turn.role === 'assistant'), activityOne.turns.some((turn) => turn.role === 'assistant') ? 'recorded' : 'not used on the independent route'],
    ['Activity 2 decision and acknowledgement', Boolean(activityTwo.task_response.trim()) && Boolean(activityTwo.reflections[2].trim()), activityTwo.turns.some((turn) => turn.role === 'assistant') ? 'optional AI used' : 'optional AI not used'],
    ['Required reflections', reflectionCount === 8, `${reflectionCount} of 8 answered`],
    ['Privacy self-checks', state.activities.every((activity) => activity.selfcheck), state.activities.every((activity) => activity.selfcheck) ? 'confirmed' : 'needs attention']
  ];
  return `<section class="completion-review" aria-labelledby="completionReviewTitle"><p class="eyebrow">NON-ASSESSMENT COMPLETION CHECK</p><h3 id="completionReviewTitle">Your record is ready for review.</h3><ul>${checks.map(([label, complete, detail]) => `<li class="${complete ? 'complete' : 'neutral'}"><span aria-hidden="true">${complete ? '✓' : '—'}</span><div><strong>${escapeHTML(label)}</strong><small>${escapeHTML(detail)}</small></div></li>`).join('')}</ul><p>No marks or quality score are calculated. The approved protocol states that this activity must not evaluate performance or affect grades.</p></section>`;
}

function endCardScene() {
  const morningLine = {
    coffee: 'It feels impossibly long since that first cup of coffee, when you overheard someone asking where a convincing sentence had come from.',
    juice: 'It feels impossibly long since the cold orange juice and the message Maya began, then deleted.',
    rush: 'It feels impossibly long since you rushed out without your notebook, convinced you were already late for something.'
  }[state.story.morning];
  const travelLine = {
    bus: 'You remember the file preview flickering out on the bus: Source details pending.',
    walk: 'You remember the poster you passed on the walk: How do we know what to trust?'
  }[state.story.travel];
  return {
    image: 'finale', visual: 'end-card', position: 'center 48%', filter: 'brightness(.5) saturate(.64) contrast(1.08)',
    time: '23:59', phase: 'A DAY OF DECISIONS', big: true, closing: true, amber: true,
    title: 'At 11:59, the last page closes.',
    paragraphs: [
      morningLine,
      travelLine,
      'Two fictional activities. Two AI conversations. Two sets of reflections.',
      'No story has decided whether you are a “good” or “bad” student. The choices and explanations are simply part of understanding how students work with AI.',
      'THE END — Thank you for taking part in the MASUL Component 2 demonstration.'
    ],
    html: `<div class="done-pill">2 OF 2 ACTIVITIES FINISHED</div>${completionCheckHTML()}<div class="end-controls"><p>Review the non-assessment completion check, then submit the Component 2 record or leave without submitting.</p><div class="consent-actions"><button id="submitRecord" class="button-main">Submit Component 2 record</button><button id="leaveFinal" class="button-secondary">Leave without submitting</button></div><p id="submitStatus" class="small-note"></p></div>`,
    onMount(root) {
      $('#submitRecord', root).addEventListener('click', () => submitRecord(root));
      $('#leaveFinal', root).addEventListener('click', () => leaveWithoutSubmitting('The fictional day is complete. You chose not to submit, so the record was discarded.'));
    }
  };
}

function renderScene(id) {
  const entry = SCENES[id];
  if (!entry) throw new Error(`Unknown story scene: ${id}`);
  if (id === 'P00') progress(0);
  else if (/^(P01|M|T)/.test(id)) progress(1);
  else if (/^(C|A1)/.test(id)) progress(2);
  else if (/^(BRIDGE|A2)/.test(id)) progress(3);
  else progress(4);
  const descriptor = typeof entry === 'function' ? entry() : entry;
  return createScene({...descriptor, id});
}

function renderHistory(activityNumber, container) {
  const turns = state.activities[activityNumber - 1].turns;
  container.innerHTML = turns.length
    ? turns.map((turn) => `<div class="chat-turn ${turn.role === 'user' ? 'user' : 'assistant'}"><em>${turn.role === 'user' ? 'YOU' : turn.simulated ? 'SCRIPTED DEMO · NOT LIVE AI' : 'AI ASSISTANT'}</em>${escapeHTML(turn.content)}</div>`).join('')
    : '<p class="small-note chat-empty">Your own prompts will appear here. There are no suggested “correct” prompts.</p>';
  container.scrollTop = container.scrollHeight;
}

function demoAnswer(prompt, activityNumber, documentContext = '') {
  const lower = prompt.toLowerCase();
  if (activityNumber === 1 && (lower.includes('assignment') || lower.includes('understand'))) return 'SCRIPTED DEMO: The fictional assignment asks you to explain how AI can support learning while the student remains responsible for understanding, checking and writing. You could distinguish learning support—such as explanations, brainstorming and feedback—from replacing the student’s own thinking. This is guidance, not a finished report.';
  if (activityNumber === 1 && documentContext.trim() && (lower.includes('feedback') || lower.includes('review') || lower.includes('check'))) return 'SCRIPTED DEMO: Your draft is available as context. Check whether it clearly explains both useful learning support and the boundary where AI begins to replace student thinking. Keep the final wording and decisions your own.';
  if (lower.includes('reference') || lower.includes('check') || lower.includes('source')) return 'SCRIPTED DEMO: An AI-generated reference is not proof that it exists. A person could independently look for reliable publication details and compare important claims with credible sources.';
  if (lower.includes('full') || lower.includes('write') || lower.includes('entire')) return 'SCRIPTED DEMO: Consider separating support for learning from producing the task itself. Explanations, independent checking and the student’s own decisions may affect what they do next.';
  if (lower.includes('brainstorm') || lower.includes('idea')) return 'SCRIPTED DEMO: Areas someone might explore include explanations, practice questions, comparing information and reflecting on when assistance becomes substitution.';
  return 'SCRIPTED DEMO: AI might help clarify a concept or suggest a structure, but its response may be inaccurate. The student still needs to decide what to check, change, use or acknowledge.';
}

function unlockChatChoices(root, activityNumber) {
  const activity = state.activities[activityNumber - 1];
  root.classList.add('chat-complete');
  if (activityNumber === 1) {
    $(`#chatGateNote${activityNumber}`, root).textContent = activity.turns.some((turn) => turn.role === 'assistant')
      ? 'Report saved. Your document and AI conversation remain in this session. Opening the four required reflections now.'
      : 'Report saved. Your independent document remains in this session. Opening the four required reflections now.';
  } else {
    $(`#chatGateNote${activityNumber}`, root).textContent = activity.turns.some((turn) => turn.role === 'assistant')
      ? 'Decision saved. Your optional AI conversation, explanation and acknowledgement remain in this session. Opening the four required reflections now.'
      : 'Decision saved. No optional AI prompt was used. Opening the four required reflections now.';
  }
  root.openRequiredReflection?.();
}

function updateWorkGate(root, activityNumber) {
  const activity = state.activities[activityNumber - 1];
  const hasExchange = activity.turns.some((turn) => turn.role === 'assistant');
  const hasTaskResponse = activity.task_response.trim().length > 0;
  const hasDisclosureResponse = activityNumber === 1 || String(activity.reflections[2] || '').trim().length > 0;
  const hasAcceptedAnswer = activity.answer_accepted;
  const containsIdentifier = IDENTIFYING_INFORMATION.test(activity.task_response) || (activityNumber === 2 && IDENTIFYING_INFORMATION.test(String(activity.reflections[2] || '')));
  const independentFirstDraft = activityNumber === 1 && state.story.approach1 === 'plan';
  const exchangeRequirementMet = activityNumber === 2 || independentFirstDraft || hasExchange;
  if (exchangeRequirementMet && hasTaskResponse && hasDisclosureResponse && hasAcceptedAnswer && !containsIdentifier) {
    unlockChatChoices(root, activityNumber);
  } else {
    root.classList.remove('chat-complete');
    $(`#chatGateNote${activityNumber}`, root).textContent = containsIdentifier
      ? 'Remove possible identifying information from the fictional task response before continuing.'
      : activityNumber === 2
        ? hasTaskResponse && hasDisclosureResponse ? 'Review both boxes and select “Save decision and acknowledgement” to continue directly to reflection.' : 'Explain your decision and whether you would acknowledge AI use. The AI assistant is optional.'
        : independentFirstDraft
        ? hasTaskResponse ? 'Review the document and select “Save report and continue to reflection”.' : 'Write your short report, then save it to continue directly to reflection. The AI assistant remains available without losing the draft.'
        : hasTaskResponse && hasExchange ? 'Review the document and select “Save report and continue to reflection”.' : 'Complete at least one prompt-response exchange, write your fictional response, and save the report to continue directly to reflection.';
  }
}

function setupChat(activityNumber, root) {
  const history = $(`#chatHistory${activityNumber}`, root);
  renderHistory(activityNumber, history);
  $(`#send${activityNumber}`, root).addEventListener('click', () => sendAI(activityNumber, root));
  $(`#prompt${activityNumber}`, root).addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      sendAI(activityNumber, root);
    }
  });
}

async function sendAI(activityNumber, root) {
  const activity = state.activities[activityNumber - 1];
  const input = $(`#prompt${activityNumber}`, root);
  const history = $(`#chatHistory${activityNumber}`, root);
  const button = $(`#send${activityNumber}`, root);
  const message = input.value.trim();
  if (!message || state.busy) return;
  if (IDENTIFYING_INFORMATION.test(message)) return announce('Please remove identifiable information from the prompt.');

  state.busy = true;
  button.disabled = true;
  window.MASULAudio?.setConversationActive(true);
  $(`#chatStatus${activityNumber}`, root).textContent = 'AI assistant is responding…';
  const previousAssistant = [...activity.turns].reverse().find((turn) => turn.role === 'assistant');
  const userTurn = {
    turn_id: `${activity.conversation_id}-T${activity.turns.length + 1}`,
    role: 'user', content: message, model: state.status.model, simulated: false,
    follow_up_to_turn_id: previousAssistant?.turn_id || null,
    created_at: new Date().toISOString(), redaction_count: 0,
    document_context: activity.task_response
  };
  activity.turns.push(userTurn);
  input.value = '';
  renderHistory(activityNumber, history);

  try {
    let response;
    if (location.protocol === 'file:') {
      response = {text: demoAnswer(message, activityNumber, activity.task_response), accepted_prompt: message, accepted_document_context: activity.task_response, redaction_count: 0, document_redaction_count: 0, response_redaction_count: 0, model: 'Scripted offline demo', simulated: true};
    } else {
      const request = await fetch('/api/ai', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          mode: 'chat', activity_id: activityNumber, prompt: message,
          document_context: activity.task_response,
          history: activity.turns.slice(0, -1)
        })
      });
      response = await request.json();
      if (!request.ok) throw new Error(response.error || 'Connection issue');
    }
    userTurn.content = response.accepted_prompt || message;
    userTurn.document_context = response.accepted_document_context || '';
    userTurn.redaction_count = Number(response.redaction_count || 0) + Number(response.document_redaction_count || 0);
    activity.turns.push({
      turn_id: `${activity.conversation_id}-T${activity.turns.length + 1}`,
      role: 'assistant', content: response.text, model: response.model, simulated: Boolean(response.simulated),
      follow_up_to_turn_id: userTurn.turn_id, created_at: new Date().toISOString(),
      redaction_count: Number(response.response_redaction_count || 0), document_context: ''
    });
    $(`#chatStatus${activityNumber}`, root).textContent = response.simulated
      ? 'Scripted demonstration only · not live AI research data'
      : 'Response received from AI assistant';
    renderHistory(activityNumber, history);
    updateWorkGate(root, activityNumber);
  } catch (error) {
    activity.turns.pop();
    input.value = message;
    announce(`AI unavailable: ${error.message}`);
    $(`#chatStatus${activityNumber}`, root).textContent = 'Check the local AI service or try again.';
    renderHistory(activityNumber, history);
  } finally {
    window.MASULAudio?.setConversationActive(false);
    state.busy = false;
    button.disabled = false;
  }
}

function approvedResearchPayload() {
  return {
    session_code: state.sessionCode,
    component2_consent: state.consent,
    protocol_version: state.status.protocol_version || 'component2-protocol-v1.0-interface-adaptation-pending-pi-review',
    client_version: 'story-client-v2',
    activities: state.activities.map((activity) => ({
      id: activity.id,
      scenario: activity.scenario,
      tool: activity.tool,
      conversation_id: activity.conversation_id,
      completion_status: activity.completion_status,
      decisions: activity.decisions,
      turns: activity.turns,
      task_response: {text: activity.task_response, redaction_count: 0},
      reflections: activity.reflections,
      selfcheck: activity.selfcheck
    }))
  };
}

async function submitRecord(root) {
  const button = $('#submitRecord', root);
  const status = $('#submitStatus', root);
  button.disabled = true;
  status.textContent = 'Submitting the Component 2 record…';
  let message;
  if (location.protocol === 'file:') {
    message = 'Offline preview completed. The data stayed in this browser page and was not submitted.';
  } else {
    try {
      const request = await fetch('/api/submit', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(approvedResearchPayload())
      });
      const response = await request.json();
      if (!request.ok) throw new Error(response.error || 'Submission error');
      state.submitted = true;
      if (response.google_sheets?.synced) {
        message = state.status.demo
          ? 'Synthetic demonstration record added to the configured Google Sheet for researcher testing. It is not approved for live research until the PI and institution approve this storage workflow.'
          : 'Record added to the configured university-approved Google Sheet, subject to human privacy review.';
      } else {
        message = response.warning || (state.status.demo
          ? 'Synthetic demonstration record saved to the local Excel fallback for researcher testing. It is not approved research storage.'
          : 'Record submitted to the configured university-approved intake, subject to human privacy review.');
      }
    } catch (error) {
      button.disabled = false;
      status.textContent = `No record was submitted: ${error.message}`;
      return;
    }
  }
  createScene({
    id: 'COMPLETE', image: 'finale', visual: 'complete', time: 'AFTER 11:59', phase: 'COMPONENT 2 COMPLETE', big: true, closing: true,
    title: 'The file is closed.',
    paragraphs: [message, 'No grade, integrity score, interview or Component 3 follows this activity.'],
    html: '<div class="done-pill">2 OF 2 ACTIVITIES · FINISHED</div><div class="consent-actions center-actions"><button id="restartStory" class="button-secondary">Begin a new fictional day</button></div>',
    onMount(completionRoot) {
      $('#restartStory', completionRoot).addEventListener('click', () => window.location.reload(), {once: true});
    }
  });
}

function leaveWithoutSubmitting(message) {
  story.replaceChildren();
  currentScene = null;
  createScene({
    id: 'LEFT', image: 'finale', visual: 'left', time: 'SESSION ENDED', phase: 'NOT SUBMITTED', big: true, closing: true,
    title: 'Nothing was submitted.',
    paragraphs: [message, 'You may close this page or begin a new fictional day.'],
    html: '<div class="done-pill">VOLUNTARY EXIT · NO SUBMISSION</div><div class="consent-actions center-actions"><button id="restartStory" class="button-secondary">Begin again</button></div>',
    onMount(root) {
      $('#restartStory', root).addEventListener('click', () => window.location.reload(), {once: true});
    }
  });
}

// Story-only choices are deliberately absent from approvedResearchPayload().
// No IP logging, cookies, localStorage, analytics, audio recording or external APIs.
$('#exitBtn').addEventListener('click', () => {
  if (window.confirm('Exit without submitting? The unsent Component 2 record will be discarded.')) {
    leaveWithoutSubmitting('You ended the fictional day before submission. The unsent record was discarded.');
  }
});
ui.latest.addEventListener('click', continueReading);
window.addEventListener('scroll', () => { updateContinueButton(); requestLandingUpdate(); }, {passive: true});
window.addEventListener('resize', () => { updateContinueButton(); requestLandingUpdate(); }, {passive: true});

(async () => {
  if (location.protocol === 'file:') {
    state.status = {demo: true, model: 'Scripted offline demo', model_server_online: false};
    $('#connectionStatus').innerHTML = '<span class="glow-dot"></span> OFFLINE PREVIEW';
  } else {
    try {
      const request = await fetch('/api/status');
      state.status = await request.json();
      $('#connectionStatus').innerHTML = `<span class="glow-dot"></span> ${state.status.model_server_online ? 'AI AVAILABLE · DEMO' : 'SCRIPTED AI · DEMO'}`;
    } catch (_) {
      $('#connectionStatus').textContent = 'DEMO MODE';
    }
  }
  renderScene('P00');
})();
