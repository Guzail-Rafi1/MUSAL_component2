'use strict';

const $ = (selector, root = document) => root.querySelector(selector);
const story = $('#story');
const html = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[character]));
const image = (name) => `assets/${name}.webp`;
const IDENTIFIER = /(?:[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})|(?:\b(?:student\s*(?:id|number)|sid)\s*[:#-]?\s*[a-z0-9-]{5,})|(?:(?:\+?\d[\s().-]*){10,})|(?:https?:\/\/|www\.)/i;
const TABS = {brief: 'Assignment', document: 'Document', chat: 'AI chat', resources: 'Resources'};
const PROGRESS = ['Start', 'Morning', 'On the way', 'The library', 'Activity 1', 'Reflection 1', 'New message', 'Activity 2', 'Reflection 2', 'Privacy check', 'Finished'];
const CLIENT_VERSION = 'story-client-v4';

function randomId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const values = crypto.getRandomValues(new Uint8Array(16));
  values[6] = (values[6] & 15) | 64;
  values[8] = (values[8] & 63) | 128;
  const hex = Array.from(values, (value) => value.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

function newActivity(id) {
  return {
    id, scenario: ACTIVITIES[id].scenario, tool: 'Qwen via Ollama',
    conversation_id: `C2A${id}_${randomId().replaceAll('-', '')}`,
    completion_status: 'incomplete', turns: [], task_response: '', draftMarkup: '',
    reflections: ['', '', '', ''], selfcheck: false, tab: 'brief', split: false, ratio: 50, expanded: false
  };
}

const state = {
  sessionCode: randomId(), consent: false, activities: [newActivity(1), newActivity(2)],
  status: {demo: true, model_server_online: false}, submitted: false, submitting: false,
  maya: [], drink: null
};
let current = null;
let screenScope = null;
let toastTimer = null;

const button = (label, id, kind = 'button-main') => `<button type="button" class="${kind}" id="${id}">${label}</button>`;
const rules = () => `<ul class="study-rules">${STUDY_RULES.map((rule) => `<li>${html(rule)}</li>`).join('')}</ul>`;
const avatar = () => '<span class="maya-avatar" aria-hidden="true">M</span>';
const check = (id, label, checked = false) => `<label class="study-check"><input type="checkbox" id="${id}" ${checked ? 'checked' : ''}><span>${html(label)}</span></label>`;
const eligibilityLabel = () => state.status.synthetic_only
  ? 'I confirm I am 18 or older and a higher-education student, or I am testing the demo using fictional data only.'
  : 'I confirm I am 18 or older and a higher-education student.';
// A reviewed sink can be supplied after approval. The participant build records no UI events.
const workspaceObserver = createWorkspaceObserver();

function announce(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 4200);
}

function choices(scene) {
  if (!scene.options?.length) return '';
  const single = scene.options.length === 1;
  return `<div class="scene-choices${single ? ' single-choice' : ''}">${scene.options.map((option, index) => `
    <button type="button" class="${single ? 'button-main' : 'choice-card'}" data-choice="${index}">
      ${option.art ? `<img src="${image(option.art)}" alt="">` : ''}<span>${html(option.label)}</span>
    </button>`).join('')}</div>`;
}

function protocolCard(id) {
  const activity = ACTIVITIES[id];
  return `<section class="protocol-card fixed-protocol" data-protocol="${id}" aria-label="Fixed Scenario ${activity.scenario}">
    <p class="kicker">Fixed Scenario ${activity.scenario}</p><p>${html(activity.protocol)}</p>
  </section>`;
}

function phoneMarkup(scene) {
  const status = `<div class="phone-system" aria-hidden="true"><span>${scene.layout === 'phone' ? scene.time : ''}</span><i></i><span>▮▮▮ ▰</span></div>`;
  if (scene.layout === 'alarm') return `<div class="game-phone alarm-phone">${status}
    <div class="alarm-body"><span aria-hidden="true">◴</span><p>Alarm ringing</p></div>
    ${button('Stop alarm', 'stopAlarm')}</div>`;
  if (['wake', 'reminder', 'travel'].includes(scene.layout)) {
    const notice = scene.layout === 'wake'
      ? '<button id="openMayaMessage" type="button" class="phone-notification interactive-object">' + avatar() +
        '<span><strong>Maya · now</strong><span>Meet me at the library when you get to university.</span><small>Open message</small></span></button>'
      : scene.layout === 'reminder'
        ? '<div class="phone-notification"><span class="maya-avatar" aria-hidden="true">◷</span><div><strong>Class reminder</strong><p>Class is later this morning. You have time to stop by the library.</p></div></div>' + button('Choose my route', 'openTransport')
        : '<div class="phone-notification"><span class="maya-avatar" aria-hidden="true">⌖</span><div><strong>Campus commute</strong><p>How are you getting to university?</p></div></div>' + choices(scene);
    return `<div class="game-phone lock-phone">${status}<time>${scene.time}</time><p>Tuesday · Campus day</p>${notice}</div>`;
  }
  if (scene.layout === 'bridge') return `<div class="game-phone lock-phone">${status}
    <time>${scene.time}</time><p>Campus · Later that morning</p>
    <div class="phone-notification">${avatar()}<div><strong>Maya</strong><p>There’s one more scenario I want you to see.</p></div></div>
    ${button('Open Activity 2', 'openActivity2')}</div>`;
  return `<div class="game-phone message-phone">${status}
    <div class="text-header">${avatar()}<div><strong>Maya</strong><small>Messages</small></div></div>
    ${mayaChatMarkup('phone')}
    <div class="phone-actions">${button('Get ready', 'getReady', 'button-secondary')}</div></div>`;
}

function mayaChatMarkup(scene) {
  const introduction = scene === 'phone' ? '<p class="message-bubble received">Hey! Meet me at the library when you get to university.</p>' : '';
  return `<div class="maya-chat">
    <div id="mayaThread" class="message-thread" role="log" aria-label="Fictional conversation with Maya">${introduction}
      ${state.maya.filter((message) => message.scene === scene).map(mayaBubble).join('')}</div>
    <form id="mayaForm" class="maya-compose">
      <label class="sr-only" for="mayaMessage">Message to Maya</label>
      <textarea id="mayaMessage" rows="1" maxlength="700" placeholder="Message Maya…"></textarea>
      <button id="sendMayaReply" type="submit" class="button-main">Send</button>
    </form>
    <p class="maya-note">Keep this chat fictional. Please leave out personal details.</p>
    <p id="mayaStatus" class="maya-status" role="status"></p>
  </div>`;
}

function mayaBubble(message) {
  return `<p class="message-bubble ${message.role === 'user' ? 'sent' : 'received'}">${html(message.content)}</p>`;
}

function renderBody(scene) {
  switch (scene.layout) {
    case 'home':
      return `<p class="lead">Two fictional activities. One day on campus. Your choices shape the story.</p>
        <div class="study-facts"><span>20–30 minutes</span><span>Interactive story</span><span>Voluntary</span></div>
        <div class="action-row">${button('Start the day', 'openConsent')}${button('Participant information', 'openStudyInfo', 'button-secondary')}</div>`;
    case 'consent':
      return `<p>Review the Participant Information Sheet from the study team and the information below before choosing whether to begin.</p>
        ${button('Read participant information', 'openStudyInfo', 'button-secondary')}
        ${check('eligibility', eligibilityLabel())}
        ${check('consent', 'I have read the participant information, understand participation is voluntary and non-assessed, and consent to the Component 2 activities and submission of the de-identified interaction records.')}
        <div class="action-row">${button('Enter the story', 'startStory')}${button('Back', 'backHome', 'button-secondary')}</div>`;
    case 'alarm':
    case 'wake':
    case 'phone':
    case 'reminder':
    case 'travel':
    case 'bridge':
      return phoneMarkup(scene);
    case 'arrival':
      return `<blockquote class="character-bubble">${avatar()}<div><small>Maya</small><p>${html(scene.dialogue)}</p></div></blockquote>
        ${choices(scene)}<details class="library-conversation"><summary>Talk with Maya</summary>${mayaChatMarkup('library')}</details>`;
    case 'scenario':
      return `<p class="assignment-lead">${html(ACTIVITIES[scene.activity].brief)}</p>
        <button type="button" id="openLaptop" class="laptop-launch interactive-object">
          <span class="launch-display"><img src="${image('ai-assistant')}" alt=""></span><span>Open laptop</span>
        </button>`;
    case 'workspace':
      return workspaceMarkup(scene.activity);
    case 'reflection':
      return reflectionMarkup(scene.activity);
    case 'review':
      return `<p>Both activities and their reflections are ready for your final privacy review.</p>
        ${SHARED_CHECKS.map((label, index) => check(`finalCheck${index}`, label)).join('')}
        <div class="action-row">${button('Submit my responses', 'submitRecord')}${button('Back', 'backReflection', 'button-secondary')}</div>
        <p id="submitStatus" class="status-line" role="status"></p>`;
    case 'complete':
      return `<p class="lead">Thank you for taking part.</p><p>${html(state.receipt)}</p>${button('Close study', 'closeStudy')}`;
    case 'left':
      return `<p class="lead">${state.submitted ? 'Your submission is complete.' : 'Your draft was discarded. Nothing was submitted.'}</p>${button('Return to start', 'restartStory')}`;
    default:
      return `${scene.copy ? `<p class="lead">${html(scene.copy)}</p>` : ''}
        ${scene.dialogue ? `<blockquote class="character-bubble">${scene.speaker ? '' : avatar()}<div><small>${scene.speaker || 'Maya'}</small><p>${html(scene.dialogue)}</p></div></blockquote>` : ''}
        ${scene.reply ? `<p class="player-bubble"><small>You</small>${html(scene.reply)}</p>` : ''}${choices(scene)}`;
  }
}

function mountScene(id, {focus = true} = {}) {
  const entry = STORY_SCENES[id];
  const scene = id === 'T01' && state.drink === 'juice' ? {...entry, art: 'notification'} : entry;
  screenScope?.abort();
  screenScope = new AbortController();
  clearTimeout(toastTimer);
  $('#toast').classList.remove('show');
  $('#toast').textContent = '';
  closeGuide();
  current = id;
  const root = document.createElement('section');
  root.className = `game-screen screen-${scene.layout || 'narrative'}`;
  root.id = id;
  root.setAttribute('aria-labelledby', 'sceneTitle');
  root.innerHTML = `<img class="scene-art" src="${image(scene.art)}" alt="" fetchpriority="high">
    <div class="screen-content"><div class="scene-panel">
      <p class="kicker scene-chapter">${scene.activity ? `Activity ${scene.activity} of 2` : id === 'P00' ? 'Interactive research experience' : html(PROGRESS[scene.step])}</p>
      <h1 id="sceneTitle" tabindex="-1">${html(scene.title)}</h1>
      ${renderBody(scene)}
    </div></div>`;
  story.replaceChildren(root);
  $('#chapterLabel').textContent = PROGRESS[scene.step];
  $('#chapterProgress').value = scene.step;
  $('#storyClock').textContent = scene.time || '—';
  $('#exitBtn').hidden = id === 'LEFT';
  $('#mayaHelp').hidden = ['P00', 'CONSENT', 'LEFT', 'COMPLETE'].includes(id);
  window.scrollTo({top: 0, behavior: 'instant'});
  window.MASULAudio?.enterScene({id, notify: scene.notify});
  if (focus) $('#sceneTitle', root).focus({preventScroll: true});
  root.addEventListener('click', (event) => {
    const target = event.target.closest('[data-choice]');
    if (!target || current !== id) return;
    const option = scene.options[Number(target.dataset.choice)];
    if (!option) return;
    if (option.drink) state.drink = option.drink;
    mountScene(option.to);
  });

  const next = (selector, screen) => $(selector, root)?.addEventListener('click', () => mountScene(screen));
  next('#openConsent', 'CONSENT');
  next('#backHome', 'P00');
  next('#stopAlarm', 'WAKE');
  next('#openMayaMessage', 'PHONE');
  next('#openTransport', 'T00');
  next('#getReady', 'M00');
  next('#openActivity2', 'A2_INTRO');
  next('#backReflection', 'A2_REFLECTION');
  $('#openStudyInfo', root)?.addEventListener('click', openStudyInfo);
  $('#startStory', root)?.addEventListener('click', () => {
    if (!$('#eligibility', root).checked || !$('#consent', root).checked) return announce('Confirm eligibility and consent to begin.');
    state.consent = true;
    mountScene('P01');
  });
  if (scene.layout === 'phone' || scene.layout === 'arrival') {
    const sceneSignal = screenScope.signal;
    const form = $('#mayaForm', root);
    $('#mayaMessage', root).addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        form.requestSubmit();
      }
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      replyToMaya(root, scene.layout === 'phone' ? 'phone' : 'library', sceneSignal);
    });
  }
  if (scene.layout === 'scenario') $('#openLaptop', root).addEventListener('click', () => enterLaptop(root, scene.activity, screenScope.signal));
  if (scene.layout === 'workspace') setupWorkspace(root, scene, screenScope.signal);
  if (scene.layout === 'reflection') setupReflection(root, scene.activity);
  $('#submitRecord', root)?.addEventListener('click', () => submitRecord(root));
  $('#closeStudy', root)?.addEventListener('click', leaveStudy);
  $('#restartStory', root)?.addEventListener('click', () => location.reload());
}

async function replyToMaya(root, scene, signal) {
  const input = $('#mayaMessage', root);
  const send = $('#sendMayaReply', root);
  const status = $('#mayaStatus', root);
  const thread = $('#mayaThread', root);
  const message = input.value.trim();
  if (send.disabled || !message) return;
  if (IDENTIFIER.test(message)) {
    status.textContent = 'Remove possible personal details from your message.';
    return;
  }
  send.disabled = input.readOnly = true;
  status.textContent = 'Maya is typing… You can keep going while you wait.';
  try {
    const response = await fetch('/api/maya', {
      method: 'POST', headers: {'Content-Type': 'application/json'}, signal,
      body: JSON.stringify({scene, message, history: state.maya.slice(-16).map(({role, content}) => ({role, content}))})
    });
    const result = await response.json();
    if (signal.aborted) return;
    if (!response.ok || !result.text?.trim()) throw new Error(result.error || 'Maya couldn’t reply.');
    const turns = [{scene, role: 'user', content: result.accepted_message}, {scene, role: 'assistant', content: result.text}];
    state.maya.push(...turns);
    thread.insertAdjacentHTML('beforeend', turns.map(mayaBubble).join(''));
    thread.scrollTop = thread.scrollHeight;
    input.value = '';
    status.textContent = '';
  } catch (error) {
    if (!signal.aborted) status.textContent = error.message;
  } finally {
    send.disabled = input.readOnly = false;
  }
}

function enterLaptop(root, activity, signal) {
  const launcher = $('#openLaptop', root);
  launcher.disabled = true;
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches && launcher.animate) {
    const zoom = launcher.animate([
      {transform: 'scale(1)', opacity: 1}, {transform: 'scale(2.6)', opacity: 0.3}
    ], {duration: 330, easing: 'cubic-bezier(.35,.12,.3,1)', fill: 'forwards'});
    zoom.finished.then(() => {
      if (!signal.aborted) mountScene(`A${activity}_WORK`);
    }).catch(() => {});
  } else mountScene(`A${activity}_WORK`);
}

function closeGuide(restoreFocus = false) {
  $('#mayaGuide').hidden = true;
  $('#mayaHelp').setAttribute('aria-expanded', 'false');
  if (restoreFocus) $('#mayaHelp').focus();
}

function openGuide(cue, focus) {
  const guide = $('#mayaGuide');
  $('#mayaGuideText').textContent = MAYA_GUIDE[cue] || 'Use the highlighted control to continue.';
  guide.hidden = false;
  $('#mayaHelp').setAttribute('aria-expanded', 'true');
  if (cue === 'workspace') workspaceObserver.hint();
  if (focus) $('#dismissGuide').focus();
}

function openStudyInfo() {
  $('#studyInfo').showModal();
}

function workspaceMarkup(id) {
  const activity = state.activities[id - 1];
  const tabs = Object.entries(TABS).map(([key, label]) => `<button type="button" role="tab" id="tab-${key}" aria-selected="false" aria-controls="panel-${key}" data-tab="${key}" tabindex="-1">${label}</button>`).join('');
  return `<div class="laptop" id="workspaceShell${id}">
    <div class="laptop-top"><span>Campus workspace</span>
      <div class="window-controls" role="group" aria-label="Workspace layout">
        <button type="button" id="splitTools" aria-pressed="false">Split view</button>
        <button type="button" id="expandWorkspace" aria-pressed="false">Maximize</button>
        <button type="button" id="closeTool">Close app</button>
      </div>
    </div>
    <div id="splitSettings" class="split-settings" hidden><label for="splitRatio">Document width</label>
      <input id="splitRatio" type="range" min="30" max="70" step="1" value="${activity.ratio}">
      <output id="splitValue" for="splitRatio">${activity.ratio}%</output></div>
    <div class="laptop-body">
      <div class="workspace-tabs" role="tablist" aria-label="Laptop workspace">${tabs}</div>
      <div class="laptop-screen">
        <section id="panel-desktop" class="laptop-desktop" aria-label="Laptop desktop" hidden>
          <h2>Desktop</h2><p>Choose an app to pick up where you left off.</p>
        </section>
        <section id="panel-brief" role="tabpanel" aria-labelledby="tab-brief" tabindex="0" hidden>
          <h2>Assignment brief</h2><p class="assignment-lead">${html(ACTIVITIES[id].brief)}</p>
          ${id === 2 ? FICTIONAL_ANSWER : ''}${protocolCard(id)}
        </section>
        <section id="panel-document" role="tabpanel" aria-labelledby="tab-document" hidden>
          <div class="panel-title"><h2>${id === 1 ? 'Untitled report' : 'Your response'}</h2><span class="document-status" id="draftWords${id}"></span></div>
          <p class="field-label" id="editorLabel${id}">${id === 1 ? 'Fictional report' : 'Explain what you would do'}</p>
          <div id="editorToolbar" class="editor-toolbar" role="group" aria-label="Document formatting">
            <button type="button" data-edit="bold" aria-label="Bold" aria-pressed="false"><strong>B</strong></button>
            <button type="button" data-edit="italic" aria-label="Italic" aria-pressed="false"><em>I</em></button>
            <button type="button" data-edit="underline" aria-label="Underline" aria-pressed="false"><u>U</u></button>
            <button type="button" data-edit="formatBlock" data-block="h3">Heading</button>
            <button type="button" data-edit="formatBlock" data-block="p">Text</button>
            <button type="button" data-edit="insertUnorderedList" aria-pressed="false">Bullets</button>
            <button type="button" data-edit="insertOrderedList" aria-pressed="false">Numbering</button>
          </div>
          <div id="taskResponse${id}" class="rich-editor" contenteditable="true" role="textbox" aria-multiline="true" aria-labelledby="editorLabel${id}" data-placeholder="Start writing here…">${activity.draftMarkup}</div>
          ${id === 2 ? `<label class="field-label" for="disclosureResponse2">${REFLECTIONS[2]}</label>
            <textarea id="disclosureResponse2" rows="3" maxlength="6000">${html(activity.reflections[2])}</textarea><p class="small-note">This prefills Reflection 3 and can be revised there.</p>` : ''}
          <p class="small-note">Draft saved in this browser session.</p>
        </section>
        <section id="panel-chat" role="tabpanel" aria-labelledby="tab-chat" hidden>
          <div class="assistant-heading"><span class="assistant-mark" aria-hidden="true">✧</span><div><h2>AI assistant</h2><p class="small-note">Activity ${id} conversation · Use fictional details only.</p></div></div>
          <div class="chat-history" id="chatHistory${id}" role="log" aria-label="Activity ${id} AI conversation"></div>
          <form class="chat-compose" id="chatForm${id}">
            <label class="sr-only" for="prompt${id}">Message to the AI assistant</label>
            <textarea id="prompt${id}" rows="2" maxlength="4500" placeholder="Write a message…">${html(activity.unsentPrompt || '')}</textarea>
            <button type="submit" class="button-main" id="send${id}">Send</button>
            ${id === 1 ? '<label class="attach-draft"><input type="checkbox" id="shareDraft"> Include my fictional draft</label>' : ''}
          </form>
          <p class="status-line" id="chatStatus${id}" role="status"></p>
        </section>
        <section id="panel-resources" role="tabpanel" aria-labelledby="tab-resources" tabindex="0" hidden>
          <h2>Study resources</h2><p>Participant guidance from the Component 2 protocol.</p>
          <details open><summary>Participant instructions</summary>${rules()}</details>
          <details><summary>What the interaction record includes</summary><p>The activity and scenario, the AI tool used, prompts and replies in order, brief reflections, and your privacy confirmation.</p></details>
          <details><summary>Participant information and privacy</summary>${button('Open participant information', 'workspaceStudyInfo', 'button-secondary')}</details>
        </section>
      </div>
    </div>
    <div class="laptop-footer"><p id="workspaceStatus${id}" role="status">Before reflection: a written response and one live AI exchange.</p>${button('Continue to reflection', `acceptAnswer${id}`)}</div>
  </div>`;
}

function setupWorkspace(root, scene, signal) {
  const id = scene.activity;
  const activity = state.activities[id - 1];
  const tabs = Array.from(root.querySelectorAll('[role="tab"]'));
  const laptop = $('.laptop', root);
  const tablist = $('.workspace-tabs', root);
  const splitToggle = $('#splitTools', root);
  const maximize = $('#expandWorkspace', root);
  const close = $('#closeTool', root);
  const slider = $('#splitRatio', root);
  const task = $('#taskResponse' + id, root);
  const disclosure = $('#disclosureResponse2', root);
  const status = $('#workspaceStatus' + id, root);
  const promptBox = $('#prompt' + id, root);
  const updateDraft = () => {
    activity.task_response = editorText(task);
    activity.draftMarkup = cleanEditorMarkup(task);
    if (disclosure) activity.reflections[2] = disclosure.value;
    const words = activity.task_response.trim().match(/\S+/g)?.length || 0;
    $('#draftWords' + id, root).textContent = `${words} ${words === 1 ? 'word' : 'words'}`;
  };
  const select = (name, focus = false, split = activity.split && ['document', 'chat'].includes(name)) => {
    activity.tab = name;
    activity.split = split;
    const visible = split ? ['document', 'chat'] : name ? [name] : [];
    workspaceObserver.panels(id, visible);
    laptop.classList.toggle('is-split', split);
    splitToggle.setAttribute('aria-pressed', String(split));
    splitToggle.textContent = split ? 'Single view' : 'Split view';
    $('#splitSettings', root).hidden = !split;
    $('#panel-desktop', root).hidden = Boolean(name);
    close.disabled = !name;
    tablist.setAttribute('aria-multiselectable', String(split));
    for (const tab of tabs) {
      const active = tab.dataset.tab === name;
      tab.setAttribute('aria-selected', String(visible.includes(tab.dataset.tab)));
      tab.tabIndex = (active || (!name && tab === tabs[0])) ? 0 : -1;
      document.getElementById(tab.getAttribute('aria-controls')).hidden = !visible.includes(tab.dataset.tab);
      if (active && focus) tab.focus();
    }
    if (visible.includes('chat')) {
      const history = $('#chatHistory' + id, root);
      history.scrollTop = history.scrollHeight;
    }
  };
  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener('click', () => select(tab.dataset.tab));
    tab.addEventListener('keydown', (event) => {
      const targets = {ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1};
      if (!Object.hasOwn(targets, event.key)) return;
      event.preventDefault();
      select(tabs[targets[event.key]].dataset.tab, true);
    });
  }
  setupRichEditor(task, $('#editorToolbar', root), signal, updateDraft);
  disclosure?.addEventListener('input', updateDraft);
  promptBox.addEventListener('input', () => {
    activity.unsentPrompt = promptBox.value;
    $('#send' + id, root).textContent = 'Send';
  });
  promptBox.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      $('#chatForm' + id, root).requestSubmit();
    }
  });
  splitToggle.addEventListener('click', () => {
    const panel = ['document', 'chat'].includes(activity.tab) ? activity.tab : 'document';
    select(panel, false, !activity.split);
  });
  close.addEventListener('click', () => {
    const remaining = activity.split ? (activity.tab === 'chat' ? 'document' : 'chat') : null;
    select(remaining, false, false);
    (remaining ? $('#tab-' + remaining, root) : tabs[0]).focus();
  });
  const resize = () => {
    activity.ratio = Number(slider.value);
    laptop.style.setProperty('--document-width', `${activity.ratio}%`);
    $('#splitValue', root).textContent = `${activity.ratio}%`;
  };
  slider.addEventListener('input', resize);
  resize();
  const renderExpanded = () => {
    root.classList.toggle('workspace-expanded', activity.expanded);
    maximize.setAttribute('aria-pressed', String(activity.expanded));
    maximize.textContent = activity.expanded ? 'Restore size' : 'Maximize';
  };
  maximize.addEventListener('click', () => {
    activity.expanded = !activity.expanded;
    renderExpanded();
  });
  renderExpanded();
  $('#workspaceStudyInfo', root).addEventListener('click', openStudyInfo);
  $('#chatForm' + id, root).addEventListener('submit', (event) => {
    event.preventDefault();
    sendAI(activity, root, signal);
  });
  $('#acceptAnswer' + id, root).addEventListener('click', () => {
    updateDraft();
    if (activity.pending) {
      status.textContent = 'Wait for your current AI reply before continuing.';
    } else if (activity.task_response.trim().length > 12000) {
      status.textContent = 'Shorten your fictional response to 12,000 characters.';
    } else if (IDENTIFIER.test(activity.task_response) || IDENTIFIER.test(disclosure?.value || '')) {
      status.textContent = 'Remove possible identifying information from your response.';
    } else {
      const missing = [];
      if (!activity.task_response.trim() || (disclosure && !disclosure.value.trim())) missing.push('your written response in Document');
      if (!activity.turns.some((turn) => turn.exchange_proof)) missing.push('one live exchange in AI chat');
      if (missing.length) {
        status.textContent = 'Before reflection, complete ' + missing.join(' and ') + '.';
        return;
      }
      activity.task_response = activity.task_response.trim();
      mountScene(`A${id}_REFLECTION`);
    }
  });
  updateDraft();
  renderHistory(activity, root);
  select(activity.tab);
  const start = performance.now();
  const [hours, minutes] = scene.time.split(':').map(Number);
  const clock = $('#storyClock');
  const initialMinutes = hours * 60 + minutes;
  const maximum = id === 1 ? 10 * 60 + 44 : 11 * 60 + 44;
  const elapsed = () => (activity.clockElapsed || 0) + performance.now() - start;
  const renderClock = () => {
    const displayed = Math.min(maximum, initialMinutes + Math.floor(elapsed() / 10000));
    clock.textContent = `${String(Math.floor(displayed / 60)).padStart(2, '0')}:${String(displayed % 60).padStart(2, '0')}`;
  };
  renderClock();
  const tick = setInterval(renderClock, 1000);
  signal.addEventListener('abort', () => {
    activity.clockElapsed = elapsed();
    clearInterval(tick);
    workspaceObserver.end();
  }, {once: true});
}

function replyMarkup(text) {
  const inline = (value) => html(value)
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  return text.split(/\n\s*\n/).map((paragraph) => {
    const lines = paragraph.split(/\r?\n/);
    const bullet = /^\s*[-*] +/;
    const numbered = /^\s*\d+\. +/;
    const list = lines.every((line) => bullet.test(line)) ? ['ul', bullet]
      : lines.every((line) => numbered.test(line)) ? ['ol', numbered] : null;
    if (list) {
      const [tag, prefix] = list;
      return `<${tag}>${lines.map((line) => `<li>${inline(line.replace(prefix, ''))}</li>`).join('')}</${tag}>`;
    }
    return `<p>${inline(paragraph).replace(/^#{1,3} (.+)$/gm, '<strong>$1</strong>')}</p>`;
  }).join('');
}

function renderHistory(activity, root, waitingPrompt) {
  const history = $('#chatHistory' + activity.id, root);
  const turns = [...activity.turns];
  if (waitingPrompt) turns.push({role: 'user', content: waitingPrompt, waiting: true});
  history.innerHTML = turns.length
    ? turns.map((turn) => `<div class="chat-turn ${turn.role}"><strong>${turn.role === 'user' ? 'You' : 'AI assistant'}</strong>
      ${turn.role === 'assistant' ? replyMarkup(turn.content) : `<p>${html(turn.content)}</p>`}
      ${turn.waiting ? '<small>Sending…</small>' : ''}</div>`).join('')
    : '<div class="chat-empty"><span aria-hidden="true">✧</span><p>Your conversation starts here.</p></div>';
  history.scrollTop = history.scrollHeight;
}

async function sendAI(activity, root, signal) {
  const id = activity.id;
  const input = $('#prompt' + id, root);
  const send = $('#send' + id, root);
  const status = $('#chatStatus' + id, root);
  const prompt = input.value.trim();
  const draft = id === 1 && $('#shareDraft', root).checked ? activity.task_response.trim() : '';
  if (!prompt || activity.pending) return;
  if (activity.turns.length >= 80) return announce('This conversation has reached its message limit. You can still edit and reflect.');
  if (IDENTIFIER.test(prompt) || IDENTIFIER.test(draft)) return announce('Remove possible identifiers from your message and fictional draft.');
  if (draft.length > 6000) return announce('The shared draft must be 6,000 characters or fewer. You can send without it.');
  const previous = activity.turns.at(-1);
  const promptId = `${activity.conversation_id}-T${activity.turns.length + 1}`;
  const createdAt = new Date().toISOString();
  activity.pending = true;
  send.disabled = true;
  input.readOnly = true;
  status.textContent = 'The assistant is working on your reply…';
  const slow = setTimeout(() => {
    if (!signal.aborted) status.textContent = 'The local model may still be loading. You can keep working in Document.';
  }, 12000);
  renderHistory(activity, root, prompt);
  window.MASULAudio?.setConversationActive(true);
  try {
    const request = await fetch('/api/ai', {
      method: 'POST', headers: {'Content-Type': 'application/json'}, signal,
      body: JSON.stringify({mode: 'chat', activity_id: id, prompt, document_context: draft,
        session_code: state.sessionCode, conversation_id: activity.conversation_id, turn_id: promptId,
        history: activity.turns.slice(-16).map(({role, content}) => ({role, content}))})
    });
    const response = await request.json();
    if (signal.aborted) return;
    if (!request.ok || !response.text?.trim() || response.simulated !== false || !response.exchange_proof) {
      throw new Error(response.error || 'No live reply was returned.');
    }
    const common = {model: response.model, simulated: false};
    activity.turns.push({
      ...common, role: 'user', turn_id: promptId, content: response.accepted_prompt, created_at: createdAt,
      follow_up_to_turn_id: previous?.turn_id || null, document_context: response.accepted_document_context || '',
      redaction_count: Number(response.redaction_count || 0) + Number(response.document_redaction_count || 0)
    }, {
      ...common, role: 'assistant', turn_id: `${activity.conversation_id}-T${activity.turns.length + 2}`, content: response.text,
      created_at: new Date().toISOString(), follow_up_to_turn_id: promptId, document_context: '',
      redaction_count: Number(response.response_redaction_count || 0), exchange_proof: response.exchange_proof
    });
    input.value = '';
    activity.unsentPrompt = '';
    send.textContent = 'Send';
    status.textContent = 'Reply received.';
    $('#workspaceStatus' + id, root).textContent = 'Before reflection: review your written response.';
    renderHistory(activity, root);
  } catch (error) {
    if (!signal.aborted) {
      status.textContent = `${error.message} Your message is still here.`;
      send.textContent = 'Retry';
      renderHistory(activity, root);
    }
  } finally {
    clearTimeout(slow);
    activity.pending = false;
    send.disabled = false;
    input.readOnly = false;
    window.MASULAudio?.setConversationActive(false);
  }
}

function reflectionMarkup(id) {
  const activity = state.activities[id - 1];
  return `<p>Answer briefly in your own words. Keep your responses about this fictional activity.</p>
    <form id="reflectionForm">
      ${REFLECTIONS.map((question, index) => `<div class="reflection-field"><span aria-hidden="true">${index + 1}</span><div>
        <label for="reflect${id}-${index}">${html(question)}</label>
        <textarea id="reflect${id}-${index}" rows="2" maxlength="6000" required>${html(activity.reflections[index])}</textarea>
      </div></div>`).join('')}
      ${check('check' + id, 'I confirm this activity record contains no identifiers, real assessed work, grades, feedback or confidential information.', activity.selfcheck)}
      <div class="action-row"><button type="submit" id="reflectDone${id}" class="button-main">Continue</button>${button('Back to workspace', 'backWorkspace', 'button-secondary')}</div>
    </form>`;
}

function setupReflection(root, id) {
  const activity = state.activities[id - 1];
  const fields = REFLECTIONS.map((_, index) => $(`#reflect${id}-${index}`, root));
  const confirmed = $('#check' + id, root);
  const save = () => {
    activity.reflections = fields.map((field) => field.value);
    activity.selfcheck = confirmed.checked;
  };
  $('#reflectionForm', root).addEventListener('input', save);
  $('#backWorkspace', root).addEventListener('click', () => {
    save();
    mountScene(`A${id}_WORK`);
  });
  $('#reflectionForm', root).addEventListener('submit', (event) => {
    event.preventDefault();
    save();
    activity.reflections = activity.reflections.map((value) => value.trim());
    if (activity.reflections.some((value) => !value)) return announce('Answer all four reflection questions.');
    if (activity.reflections.some((value) => IDENTIFIER.test(value))) return announce('Remove possible identifying information from your reflections.');
    if (!activity.selfcheck) return announce('Complete the privacy confirmation to continue.');
    activity.completion_status = 'complete';
    mountScene(id === 1 ? 'BRIDGE' : 'END_CARD');
  });
}

function approvedResearchPayload() {
  return {
    session_code: state.sessionCode, component2_consent: state.consent,
    protocol_version: state.status.protocol_version || 'component2-protocol-v1.0-interface-adaptation-pending-pi-review',
    client_version: CLIENT_VERSION,
    activities: state.activities.map((activity) => ({
      id: activity.id, scenario: activity.scenario, tool: activity.tool, conversation_id: activity.conversation_id,
      completion_status: activity.completion_status, decisions: [], turns: activity.turns,
      task_response: {text: activity.task_response, redaction_count: 0}, reflections: activity.reflections, selfcheck: activity.selfcheck
    }))
  };
}

async function submitRecord(root) {
  if (state.submitting || state.submitted) return;
  if (SHARED_CHECKS.some((_, index) => !$('#finalCheck' + index, root).checked)) {
    return announce('Complete the three privacy confirmations to submit.');
  }
  const submit = $('#submitRecord', root);
  const status = $('#submitStatus', root);
  const back = $('#backReflection', root);
  submit.disabled = back.disabled = true;
  state.submitting = true;
  status.textContent = 'Submitting your responses…';
  try {
    const request = await fetch('/api/submit', {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(approvedResearchPayload())
    });
    const response = await request.json();
    if (!request.ok) throw new Error(response.error || 'Submission could not be confirmed.');
    state.submitted = true;
    state.receipt = state.status.demo ? 'Your fictional demo responses were submitted.' : 'Your Component 2 responses were submitted for research review.';
    if (response.warning) state.receipt += ' The researcher can review the saved record in the dashboard.';
    mountScene('COMPLETE');
  } catch (error) {
    submit.disabled = back.disabled = false;
    status.textContent = `Could not confirm submission. ${error.message} You can retry.`;
  } finally {
    state.submitting = false;
  }
}

function leaveStudy() {
  if (state.submitting) return announce('Wait for the submission confirmation.');
  state.activities = [newActivity(1), newActivity(2)];
  state.consent = false;
  state.maya = [];
  state.drink = null;
  state.sessionCode = randomId();
  mountScene('LEFT');
}

$('#mayaHelp').addEventListener('click', () => {
  if (!$('#mayaGuide').hidden) return closeGuide(true);
  const layout = STORY_SCENES[current]?.layout;
  openGuide(layout === 'review' ? 'privacy' : layout, true);
});
$('#dismissGuide').addEventListener('click', () => closeGuide(true));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('#mayaGuide').hidden && !document.querySelector('dialog[open]')) closeGuide(true);
});
$('#exitBtn').addEventListener('click', () => {
  if (state.submitting) return announce('Wait for the submission confirmation.');
  if (state.submitted) return leaveStudy();
  $('#leaveDialog').showModal();
});
$('#confirmLeave').addEventListener('click', () => {
  $('#leaveDialog').close();
  leaveStudy();
});
$('#studyRules').innerHTML = rules();
mountScene('P00', {focus: false});
fetch('/api/status').then((response) => response.ok ? response.json() : null).then((status) => {
  if (status) state.status = status;
  $('#connectionStatus').textContent = state.status.demo ? 'Demo' : 'Component 2';
  $('#footerMode').textContent = state.status.demo ? 'MASUL · Synthetic demo' : 'MASUL · Component 2';
  const eligibilityCopy = $('#eligibility + span');
  if (eligibilityCopy) eligibilityCopy.textContent = eligibilityLabel();
}).catch(() => { /* The demo label stays visible when the status endpoint is unreachable. */ });
