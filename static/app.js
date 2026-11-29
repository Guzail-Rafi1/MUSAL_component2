'use strict';

const $ = (selector, root = document) => root.querySelector(selector);
const story = $('#story');
const html = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[character]));
const image = (name) => `assets/${name}.webp`;
const IDENTIFIER = /(?:[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})|(?:\b(?:student\s*(?:id|number)|sid)\s*[:#-]?\s*[a-z0-9-]{5,})|(?:(?:\+?\d[\s().-]*){10,})|(?:https?:\/\/|www\.)/i;
const TABS = {brief: 'Assignment', document: 'Document', chat: 'AI chat', resources: 'Resources'};
const PROGRESS = ['Start', 'Morning', 'On the way', 'The library', 'Activity 1', 'Reflection 1', 'Maya’s draft', 'Activity 2', 'Reflection 2', 'Privacy check', 'Finished'];
const CLIENT_VERSION = 'story-client-v5';
const DIALOGUE_CLIENT_VERSION = 'story-client-v6';
const STORY_DUE_MINUTE = 23 * 60 + 59;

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
    id, scenario: ACTIVITIES[id].scenario,
    conversation_id: `C2A${id}_${randomId().replaceAll('-', '')}`,
    completion_status: 'incomplete', decisions: [], turns: [], dialogue: [], task_response: '',
    reflections: ['', '', '', ''], selfcheck: false, tab: 'brief'
  };
}

const state = {
  sessionCode: randomId(), consent: false, activities: [newActivity(1), newActivity(2)],
  status: {demo: true, model_server_online: false}, submitted: false, submitting: false, notices: new Set(), maya: []
};
let current = null;
let screenScope = null;
let toastTimer = null;

const button = (label, id, kind = 'button-main') => `<button type="button" class="${kind}" id="${id}">${label}</button>`;
const rules = () => `<ul class="study-rules">${STUDY_RULES.map((rule) => `<li>${html(rule)}</li>`).join('')}</ul>`;
const avatar = () => '<span class="maya-avatar" aria-hidden="true">M</span>';
const check = (id, label, checked = false) => `<label class="study-check"><input type="checkbox" id="${id}" ${checked ? 'checked' : ''}><span>${html(label)}</span></label>`;
const publicPreview = () => state.previewRun || (state.status.external_demo_chat && !state.status.demo_access);
const consentCopy = 'I have read the participant information, understand participation is voluntary and non-assessed, and consent to the Component 2 activities and submission of the de-identified interaction records.';
const eligibilityLabel = () => state.status.synthetic_only
  ? 'I confirm I am 18 or older and a higher-education student, or I am testing the demo using fictional data only.'
  : 'I confirm I am 18 or older and a higher-education student.';

function announce(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 4200);
}

function storyMinutes(time) {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

function reflectStoryClock(minutes, showDeadline) {
  const clock = $('#storyClock');
  const card = $('#clockCard');
  card.hidden = !Number.isFinite(minutes);
  $('#storyDeadline').hidden = !showDeadline || card.hidden;
  if (card.hidden) return;
  const time = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  clock.textContent = clock.dateTime = time;
  if (showDeadline) {
    const left = Math.max(0, STORY_DUE_MINUTE - minutes);
    $('#storyTimeLeft').textContent = `${Math.floor(left / 60)}h ${left % 60}m until 23:59`;
  }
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
  const status = `<div class="phone-system" aria-hidden="true"><span>${scene.time}</span><i></i><span>▮▮▮ ▰</span></div>`;
  if (scene.layout === 'alarm') return `<div class="game-phone alarm-phone">${status}
    <div class="alarm-body"><span aria-hidden="true">◴</span><time>${scene.time}</time><p>Alarm ringing</p></div>
    ${button('Stop alarm', 'stopAlarm')}</div>`;
  if (scene.layout === 'bridge' && state.status.activity2_dialogue) return `<div class="scene-dialogue">
    <blockquote class="character-bubble speech-bubble"><div><small>Maya</small><p>Hey, can you take a look at what I wrote?</p></div></blockquote>
    ${button('See Maya’s draft', 'openActivity2')}</div>`;
  if (scene.layout === 'bridge') return `<div class="game-phone lock-phone">${status}
    <time>${scene.time}</time><p>Campus · Later that day</p>
    <div class="phone-notification">${avatar()}<div><strong>Maya</strong><p>There’s one more scenario I want you to see.</p></div></div>
    ${button('Open Activity 2', 'openActivity2')}</div>`;
  return `<div class="game-phone message-phone">${status}
    <div class="text-header">${avatar()}<div><strong>Maya</strong><small>Messages</small></div></div>
    ${mayaChatMarkup('phone')}
    <div class="phone-actions">${button('Get ready', 'getReady', 'button-secondary')}</div></div>`;
}

function mayaChatMarkup(scene) {
  const introduction = scene === 'phone' ? '<p class="message-bubble received">Hey! Meet me outside the library when you get to university. I need to tell you something.</p>' : '';
  return `<div class="maya-chat">
    <div id="mayaThread" class="message-thread" role="log" aria-label="Fictional conversation with Maya">${introduction}${state.maya.filter((message) => message.scene === scene).map(mayaBubble).join('')}</div>
    <form id="mayaForm" class="maya-compose" data-preview-hidden>
      <label class="sr-only" for="mayaMessage">Message to Maya</label>
      <textarea id="mayaMessage" rows="1" maxlength="700" placeholder="Message Maya…"></textarea>
      <button id="sendMayaReply" type="submit" class="button-main">Send</button>
    </form>
    <p class="maya-note" data-preview-hidden>Keep this chat fictional. Please leave out personal details.</p>
    <p class="maya-note" data-preview-only hidden>Live chat with Maya is available through the private demo link.</p>
    <p id="mayaStatus" class="maya-status" role="status"></p>
  </div>`;
}

function mayaBubble(message) {
  return `<p class="message-bubble ${message.role === 'user' ? 'sent' : 'received'}">${html(message.content)}</p>`;
}

function dialogueMarkup(scene) {
  const speaker = scene.speaker || 'Maya';
  const speech = `<blockquote class="character-bubble speech-bubble"><div><small>${html(speaker)}</small><p>${html(scene.dialogue)}</p></div></blockquote>`;
  return `<div class="scene-dialogue">${speech}
    ${scene.conversation ? `<div class="library-conversation">${mayaChatMarkup('library')}</div>` : ''}
    ${choices(scene)}</div>`;
}

function renderBody(scene) {
  switch (scene.layout) {
    case 'home':
      return `<p class="lead">Two fictional activities. One day on campus. Your choices shape the story.</p>
        <div class="study-facts"><span>20–30 minutes</span><span>Interactive story</span><span>Voluntary</span></div>
        <div class="action-row">${button('Start the day', 'openConsent')}${button('Participant information', 'openStudyInfo', 'button-secondary')}</div>`;
    case 'consent':
      return `<p>Review the Participant Information Sheet from the study team and the information below before choosing whether to begin.</p>
        <p class="small-note" data-external-demo-notice hidden>In this private demo, chat text and any fictional draft shared with the assistant are sent to OpenAI. Use fictional content only.</p>
        <p class="small-note" data-activity2-record-notice hidden>If you submit, Activity 2 also saves your conversation at the library table, your option selections and whether you opened the AI chat tab.</p>
        <p class="small-note" data-preview-only hidden>Your responses stay in this browser session. Live chat and submissions are available through the private demo link.</p>
        ${button('Read participant information', 'openStudyInfo', 'button-secondary')}
        ${check('eligibility', eligibilityLabel())}
        ${check('consent', consentCopy)}
        <div class="action-row">${button('Enter the story', 'startStory')}${button('Back', 'backHome', 'button-secondary')}</div>`;
    case 'alarm':
    case 'phone':
    case 'bridge':
      return phoneMarkup(scene);
    case 'dialogue':
      return dialogueMarkup(scene);
    case 'thought':
      return `<blockquote class="thought-bubble"><small>Your thoughts</small><p>${html(scene.thought)}</p></blockquote>${choices(scene)}`;
    case 'scenario':
      return `<p class="assignment-lead">${html(ACTIVITIES[scene.activity].brief)}</p>
        ${scene.activity === 2 ? fictionalAnswer() : ''}${protocolCard(scene.activity)}
        <p class="small-note">Choose where you want to start. You can switch tools at any time.${state.status.approved_storage_enabled ? ' Both activities include a live AI exchange.' : ' AI chat is optional in this demo.'}</p>${choices(scene)}`;
    case 'workspace':
      return workspaceMarkup(scene.activity);
    case 'reflection':
      return reflectionMarkup(scene.activity);
    case 'review':
      return `<div data-preview-hidden><p>Both activities and their reflections are ready for your final privacy review.</p>
        ${SHARED_CHECKS.map((label, index) => check(`finalCheck${index}`, label)).join('')}</div>
        <p data-preview-only hidden>You’ve completed both activities. Your responses stay in this browser session.</p>
        <div class="action-row">${button('Submit my responses', 'submitRecord')}${button('Back', 'backReflection', 'button-secondary')}</div>
        <p id="submitStatus" class="status-line" role="status"></p>`;
    case 'complete':
      return `<p class="lead">Thank you for taking part.</p><p>${html(state.receipt)}</p>${button('Close study', 'closeStudy')}`;
    case 'left':
      return `<p class="lead">${state.submitted ? 'Your submission is complete.' : state.receipt ? 'Your preview is complete.' : 'Your draft was discarded. Nothing was submitted.'}</p>${button('Return to start', 'restartStory')}`;
    default:
      return `${scene.copy ? `<p class="lead">${html(scene.copy)}</p>` : ''}${choices(scene)}`;
  }
}

function recordChoice(scene, option) {
  if (!option.research) return;
  const activity = state.activities[scene.activity - 1];
  activity.tab = option.tab;
  const decisionType = activity.decisions.some((item) => item.decision_type === 'initial_approach') ? 'option_selection' : 'initial_approach';
  activity.decisions.push({
    decision_id: `${activity.conversation_id}-D${activity.decisions.length + 1}`, decision_type: decisionType,
    scenario_context: 'How the participant initially approached the fictional AI-generated answer.',
    options_presented: scene.options.map((item) => ({id: item.research, label: item.label})),
    selected_option_id: option.research, selected_option_label: option.label, observed_action: 'selected_option', self_reported: false
  });
}

function mountScene(id, {focus = true} = {}) {
  const scene = STORY_SCENES[id];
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
      <h1 id="sceneTitle" tabindex="-1"${['dialogue', 'thought'].includes(scene.layout) ? ' class="sr-only"' : ''}>${html(scene.title)}</h1>
      ${renderBody(scene)}
    </div></div>`;
  story.replaceChildren(root);
  updateDemoView(root);
  $('#chapterLabel').textContent = PROGRESS[scene.step];
  $('#chapterProgress').value = scene.step;
  reflectStoryClock(storyMinutes(scene.time), scene.step >= 3 && scene.step < 10);
  if (!state.notices.has(id)) openGuide(id, false);
  $('#exitBtn').hidden = id === 'LEFT';
  window.scrollTo({top: 0, behavior: 'instant'});
  window.MASULAudio?.enterScene({id, notify: scene.notify});
  if (focus) $('#sceneTitle', root).focus({preventScroll: true});
  root.addEventListener('click', (event) => {
    const target = event.target.closest('[data-choice]');
    if (!target || current !== id) return;
    const option = scene.options[Number(target.dataset.choice)];
    if (!option) return;
    recordChoice(scene, option);
    mountScene(option.to);
  });

  const next = (selector, screen) => $(selector, root)?.addEventListener('click', () => mountScene(screen));
  next('#openConsent', 'CONSENT');
  next('#backHome', 'P00');
  next('#stopAlarm', 'PHONE');
  next('#getReady', 'M00');
  $('#openActivity2', root)?.addEventListener('click', () => {
    if (state.status.activity2_dialogue) {
      state.activities[1].tab = 'maya';
      mountScene('A2_WORK');
    } else {
      mountScene('A2_INTRO');
    }
  });
  next('#backReflection', 'A2_REFLECTION');
  $('#openStudyInfo', root)?.addEventListener('click', openStudyInfo);
  $('#startStory', root)?.addEventListener('click', () => {
    if (!$('#eligibility', root).checked || !$('#consent', root).checked) return announce('Confirm eligibility and consent to begin.');
    state.previewRun = publicPreview();
    state.consent = true;
    mountScene('P01');
  });
  if (scene.layout === 'phone' || scene.conversation) {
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
  const speech = document.createElement('p');
  speech.className = 'message-bubble sent';
  speech.textContent = message;
  thread.append(speech);
  thread.scrollTop = thread.scrollHeight;
  input.value = '';
  status.textContent = 'Maya is typing…';
  try {
    const response = await fetch('/api/maya', {
      method: 'POST', headers: {'Content-Type': 'application/json'}, signal,
      body: JSON.stringify({scene, message, history: state.maya.slice(-16)})
    });
    const result = await response.json();
    if (signal.aborted) return;
    if (!response.ok || !result.text?.trim()) throw new Error(result.error || 'Maya couldn’t reply.');
    const turns = [{scene, role: 'user', content: result.accepted_message}, {scene, role: 'assistant', content: result.text}];
    state.maya.push(...turns);
    speech.textContent = turns[0].content;
    thread.insertAdjacentHTML('beforeend', mayaBubble(turns[1]));
    thread.scrollTop = thread.scrollHeight;
    input.value = '';
    status.textContent = '';
  } catch (error) {
    if (!signal.aborted) {
      speech.remove();
      input.value = message;
      status.textContent = error.message;
    }
  } finally {
    send.disabled = input.readOnly = false;
    if (!signal.aborted && document.activeElement === document.body) input.focus({preventScroll: true});
  }
}

function closeGuide(restoreFocus = false) {
  $('#mayaGuide').hidden = true;
  $('#mayaHelp').setAttribute('aria-expanded', 'false');
  if (restoreFocus) {
    state.notices.add(current);
    $('#mayaHelp').focus();
  }
}

function openGuide(cue, focus) {
  const guide = $('#mayaGuide');
  const previewTip = publicPreview() && {
    PHONE: 'Tap Get ready to leave.',
    C00: 'Tap Find a table to head inside.',
    END_CARD: 'Tap Finish preview when you’re ready.'
  }[cue];
  const guideText = cue === 'A2_WORK' && !state.status.activity2_dialogue
    ? 'Write your response in Document when you’re ready.' : MAYA_GUIDE[cue];
  $('#mayaGuideText').textContent = previewTip || guideText;
  guide.hidden = false;
  $('#mayaHelp').setAttribute('aria-expanded', 'true');
  if (focus) $('#dismissGuide').focus();
}

function openStudyInfo() {
  $('#studyInfo').showModal();
}

function activity2DialogueMarkup() {
  const choices = STORY_SCENES.A2_INTRO.options.map((option, index) =>
    `<button type="button" class="button-secondary" data-activity2-choice="${index}">${html(option.label)}</button>`).join('');
  return `<section id="panel-maya" role="tabpanel" aria-labelledby="tab-maya" hidden>
    <div class="chat-turn activity2-opening"><strong>Maya</strong><p>${html(state.status.activity2_dialogue.opening)}</p></div>
    <details><summary>Read Maya’s AI-generated draft</summary>${fictionalAnswer(true)}</details>
    <div class="activity2-options" role="group" aria-label="Optional starting choices">${choices}</div>
    <div id="activity2DialogueLog" class="chat-history activity2-thread" role="log" aria-label="Activity 2 conversation with Maya" tabindex="0"></div>
    <form id="activity2DialogueForm" class="chat-compose">
      <label class="sr-only" for="activity2Message">Reply to Maya</label>
      <textarea id="activity2Message" rows="2" maxlength="2000" placeholder="Reply to Maya…" required></textarea>
      <button id="sendActivity2Dialogue" type="submit" class="button-main">Send</button>
    </form>
    <p class="small-note" data-preview-hidden>Keep your replies fictional. If you submit, this conversation is saved separately from the AI chat tab.</p>
    <p class="small-note" data-preview-only hidden>Your answers stay here in the browser preview.</p>
    <p id="activity2DialogueStatus" class="status-line" role="status"></p>
  </section>`;
}

function renderActivity2Dialogue(activity, root) {
  const bubble = (speaker, text) => `<div class="chat-turn${speaker === 'You' ? ' user' : ''}"><strong>${speaker}</strong><p>${html(text)}</p></div>`;
  const log = $('#activity2DialogueLog', root);
  const messages = [bubble('Maya', state.status.activity2_dialogue.advice)];
  for (const exchange of activity.dialogue) {
    messages.push(bubble('You', exchange.answer));
    if (exchange.reply) messages.push(bubble('Maya', exchange.reply));
    if (exchange.next_prompt) messages.push(bubble('Maya', exchange.next_prompt));
  }
  log.innerHTML = messages.join('');
  if (activity.dialogue.length) log.scrollTop = log.scrollHeight;
  $('#activity2DialogueForm', root).hidden = activity.dialogue.length >= (publicPreview() ? 3 : state.status.activity2_dialogue.max_replies);
}

async function sendActivity2Dialogue(activity, root, signal, updateDraft) {
  const input = $('#activity2Message', root);
  const send = $('#sendActivity2Dialogue', root);
  const status = $('#activity2DialogueStatus', root);
  const answer = input.value.trim();
  const step = activity.dialogue.length + 1;
  if (!answer || activity.dialoguePending || $('#activity2DialogueForm', root).hidden) return;
  if (IDENTIFIER.test(answer)) {
    status.textContent = 'Remove possible identifying details from your reply.';
    return;
  }
  activity.dialoguePending = send.disabled = input.readOnly = true;
  const preview = publicPreview();
  status.textContent = preview ? '' : 'Maya is replying…';
  try {
    let result;
    if (preview) {
      const prompts = state.status.activity2_dialogue;
      const stance = /^yes(?=$|[,.!?]|\s+(?:I|because)\b)/i.test(answer) ? 'yes'
        : /^no(?=$|[,.!?]|\s+(?:I|because)\b)/i.test(answer) ? 'no' : 'unclear';
      result = {answer, reply: '', next_prompt: step === 1 ? prompts.disclosure : step === 2 ? prompts[`why_${stance}`] : ''};
    } else {
      const history = activity.dialogue.flatMap((turn) => [
        {role: 'user', content: turn.answer}, {role: 'assistant', content: turn.reply}
      ]);
      const response = await fetch('/api/activity2/maya', {
        method: 'POST', headers: {'Content-Type': 'application/json'}, signal,
        body: JSON.stringify({session_code: state.sessionCode, conversation_id: activity.conversation_id, step, answer, history})
      });
      result = await response.json();
      if (signal.aborted) return;
      if (!response.ok || !result.proof) throw new Error(result.error || 'Maya’s reply could not be saved. Try again.');
    }
    activity.dialogue.push(result);
    const task = $('#taskResponse2', root);
    const disclosure = $('#disclosureResponse2', root);
    if (step === 1 && !task.value.trim()) task.value = result.answer;
    if (step === 2 && !disclosure.value.trim()) disclosure.value = result.answer;
    if (step === 3 && (!disclosure.value.trim() || disclosure.value === activity.dialogue[1].answer)) {
      disclosure.value = `${activity.dialogue[1].answer}\n${result.answer}`;
    }
    updateDraft();
    input.value = '';
    renderActivity2Dialogue(activity, root);
    status.textContent = !preview && !result.reply ? 'Live reply unavailable. Your answer is saved in this session.' : '';
    if (step >= 3) $('#workspaceStatus2', root).textContent = 'You can continue to reflection.';
    if ($('#tab-maya', root).getAttribute('aria-selected') === 'true') {
      if ($('#activity2DialogueForm', root).hidden) $('#acceptAnswer2', root).focus();
      else input.focus({preventScroll: true});
    }
  } catch (error) {
    if (!signal.aborted) status.textContent = error.message;
  } finally {
    activity.dialoguePending = send.disabled = input.readOnly = false;
  }
}

function workspaceMarkup(id) {
  const activity = state.activities[id - 1];
  const withMaya = id === 2 && state.status.activity2_dialogue;
  const tools = withMaya ? {maya: 'Maya', ...TABS} : TABS;
  const tabs = Object.entries(tools).map(([key, label]) => `<button type="button" role="tab" id="tab-${key}" aria-selected="false" aria-controls="panel-${key}" data-tab="${key}" tabindex="-1">${label}</button>`).join('');
  return `<div class="laptop" id="workspaceShell${id}">
    <div class="laptop-top"><span>Campus workspace</span><i aria-hidden="true"></i><span>Activity ${id} of 2</span></div>
    <div class="laptop-body">
      <div class="workspace-tabs" role="tablist" aria-label="Laptop workspace">${tabs}</div>
      <div class="laptop-screen">
        ${withMaya ? activity2DialogueMarkup() : ''}
        <section id="panel-brief" role="tabpanel" aria-labelledby="tab-brief" tabindex="0" hidden>
          <h2>Assignment brief</h2><p class="assignment-lead">${html(ACTIVITIES[id].brief)}</p>
          ${id === 2 ? fictionalAnswer(withMaya) : ''}${withMaya ? '' : protocolCard(id)}
        </section>
        <section id="panel-document" role="tabpanel" aria-labelledby="tab-document" hidden>
          <div class="panel-title"><h2>${id === 1 ? 'Untitled report' : 'Your response'}</h2><span class="document-status" id="draftWords${id}"></span></div>
          <label class="field-label" for="taskResponse${id}">${id === 1 ? 'Fictional report' : 'Explain what you would do'}</label>
          <textarea id="taskResponse${id}" rows="8" maxlength="12000">${html(activity.task_response)}</textarea>
          ${id === 2 ? `<label class="field-label" for="disclosureResponse2">${REFLECTIONS[2]}</label>
            <textarea id="disclosureResponse2" rows="3" maxlength="6000">${html(activity.reflections[2])}</textarea><p class="small-note">This prefills Reflection 3 and can be revised there.</p>` : ''}
          <p class="small-note">Draft saved in this browser session.</p>
        </section>
        <section id="panel-chat" role="tabpanel" aria-labelledby="tab-chat" hidden>
          <h2>AI assistant</h2><p class="small-note" data-preview-hidden>${id === 1 ? 'Sending a message includes up to 6,000 characters of your current fictional draft as context.' : 'Your chat here is separate from Activity 1.'} Use your own wording and avoid identifying details.${state.status.approved_storage_enabled ? '' : ' Chat is optional in this demo.'}</p>
          <p class="small-note" data-preview-only hidden>Live AI chat is available through the private demo link. Use the Document tab to continue the preview.</p>
          <div class="chat-history" id="chatHistory${id}" role="log" aria-label="Activity ${id} AI conversation" data-preview-hidden></div>
          <form class="chat-compose" id="chatForm${id}" data-preview-hidden>
            <label class="sr-only" for="prompt${id}">Message to the AI assistant</label>
            <textarea id="prompt${id}" rows="2" maxlength="4500" placeholder="Write a message…"></textarea>
            <button type="submit" class="button-main" id="send${id}">Send</button>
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
    <div class="laptop-footer"><p id="workspaceStatus${id}" role="status"></p>${button('Continue to reflection', `acceptAnswer${id}`)}</div>
  </div>`;
}

function setupWorkspace(root, scene, signal) {
  const id = scene.activity;
  const activity = state.activities[id - 1];
  const tabs = Array.from(root.querySelectorAll('[role="tab"]'));
  const task = $('#taskResponse' + id, root);
  const disclosure = $('#disclosureResponse2', root);
  const mayaForm = $('#activity2DialogueForm', root);
  const status = $('#workspaceStatus' + id, root);
  const updateDraft = () => {
    activity.task_response = task.value;
    if (disclosure) activity.reflections[2] = disclosure.value;
    const words = task.value.trim().match(/\S+/g)?.length || 0;
    $('#draftWords' + id, root).textContent = `${words} ${words === 1 ? 'word' : 'words'}`;
  };
  const select = (name, focus = false) => {
    activity.tab = name;
    for (const tab of tabs) {
      const active = tab.dataset.tab === name;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      document.getElementById(tab.getAttribute('aria-controls')).hidden = !active;
      if (active && focus) tab.focus();
    }
    if (name === 'chat') {
      const history = $('#chatHistory' + id, root);
      history.scrollTop = history.scrollHeight;
      if (mayaForm && !activity.decisions.some((decision) => decision.selected_option_id === 'open_ai_tab')) {
        activity.decisions.push({
          decision_id: `${activity.conversation_id}-D${activity.decisions.length + 1}`, decision_type: 'tool_access',
          scenario_context: 'Activity 2 workspace', options_presented: [],
          selected_option_id: 'open_ai_tab', selected_option_label: 'Opened AI chat tab'
        });
      }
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
  task.addEventListener('input', updateDraft);
  disclosure?.addEventListener('input', updateDraft);
  $('#workspaceStudyInfo', root).addEventListener('click', openStudyInfo);
  $('#chatForm' + id, root).addEventListener('submit', (event) => {
    event.preventDefault();
    sendAI(activity, root, signal);
  });
  if (mayaForm) {
    for (const control of root.querySelectorAll('[data-activity2-choice]')) {
      control.addEventListener('click', () => {
        const option = STORY_SCENES.A2_INTRO.options[Number(control.dataset.activity2Choice)];
        recordChoice(STORY_SCENES.A2_INTRO, option);
        select(option.tab, true);
      });
    }
    renderActivity2Dialogue(activity, root);
    $('#activity2Message', root).addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        mayaForm.requestSubmit();
      }
    });
    mayaForm.addEventListener('submit', (event) => {
      event.preventDefault();
      sendActivity2Dialogue(activity, root, signal, updateDraft);
    });
  }
  $('#acceptAnswer' + id, root).addEventListener('click', () => {
    updateDraft();
    if (mayaForm && (activity.dialogue.length < 3 || activity.dialoguePending)) {
      status.textContent = activity.dialoguePending ? 'Wait for Maya’s reply.' : 'Answer Maya’s three questions to continue.';
      select('maya', true);
    } else if (!activity.task_response.trim() || (disclosure && !disclosure.value.trim())) {
      status.textContent = 'Complete the fictional response in the document.';
      select('document', true);
    } else if (IDENTIFIER.test(activity.task_response) || IDENTIFIER.test(disclosure?.value || '')) {
      status.textContent = 'Remove possible identifying information from your response.';
      select('document', true);
    } else if (state.status.approved_storage_enabled && !activity.turns.some((turn) => turn.exchange_proof)) {
      status.textContent = activity.pending ? 'Wait for your current AI reply.' : 'This research activity needs a live AI reply.';
      select('chat', true);
    } else {
      activity.task_response = activity.task_response.trim();
      mountScene(`A${id}_REFLECTION`);
    }
  });
  updateDraft();
  renderHistory(activity, root);
  select(activity.tab);
  const start = performance.now();
  const initialMinutes = storyMinutes(scene.time);
  const maximum = storyMinutes(STORY_SCENES[`A${id}_REFLECTION`].time) - 1;
  const elapsed = () => (activity.clockElapsed || 0) + performance.now() - start;
  const renderClock = () => {
    const displayed = Math.min(maximum, initialMinutes + Math.floor(elapsed() / 10000));
    reflectStoryClock(displayed, true);
  };
  renderClock();
  const tick = setInterval(renderClock, 1000);
  signal.addEventListener('abort', () => {
    activity.clockElapsed = elapsed();
    clearInterval(tick);
  }, {once: true});
}

function renderHistory(activity, root, waitingPrompt) {
  const history = $('#chatHistory' + activity.id, root);
  const turns = [...activity.turns];
  if (waitingPrompt) turns.push({role: 'user', content: waitingPrompt, waiting: true});
  history.innerHTML = turns.length
    ? turns.map((turn) => `<div class="chat-turn ${turn.role}"><strong>${turn.role === 'user' ? 'You' : 'AI assistant'}</strong>
      <p>${html(turn.content)}</p>
      ${turn.waiting ? '<small>Sending…</small>' : ''}</div>`).join('')
    : '<p class="small-note">Your conversation starts here.</p>';
  history.scrollTop = history.scrollHeight;
}

async function sendAI(activity, root, signal) {
  const id = activity.id;
  const input = $('#prompt' + id, root);
  const send = $('#send' + id, root);
  const status = $('#chatStatus' + id, root);
  const prompt = input.value.trim();
  const draft = id === 1 ? activity.task_response.trim().slice(0, 6000) : '';
  if (!prompt || activity.pending) return;
  if (activity.turns.length >= 80) return announce('This conversation has reached its message limit. You can still edit and reflect.');
  if (IDENTIFIER.test(prompt) || IDENTIFIER.test(draft)) return announce('Remove possible identifiers from your message and fictional draft.');
  const previous = activity.turns.at(-1);
  const promptId = `${activity.conversation_id}-T${activity.turns.length + 1}`;
  const createdAt = new Date().toISOString();
  activity.pending = true;
  send.disabled = true;
  send.textContent = 'Sending…';
  input.readOnly = true;
  status.textContent = 'The assistant is working on your reply…';
  const slow = setTimeout(() => {
    if (!signal.aborted) status.textContent = 'The reply is taking a little longer. You can keep working in Document.';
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
    send.textContent = 'Send';
    status.textContent = 'Reply received.';
    $('#workspaceStatus' + id, root).textContent = '';
    renderHistory(activity, root);
  } catch (error) {
    if (!signal.aborted) {
      status.textContent = `${error.message} Your message is still here.${state.status.approved_storage_enabled ? '' : ' You can continue in Document.'}`;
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
    client_version: state.status.activity2_dialogue ? DIALOGUE_CLIENT_VERSION : CLIENT_VERSION,
    activities: state.activities.map((activity) => ({
      id: activity.id, scenario: activity.scenario, conversation_id: activity.conversation_id,
      completion_status: activity.completion_status, decisions: activity.decisions, turns: activity.turns,
      ...(activity.id === 2 && state.status.activity2_dialogue ? {
        dialogue: activity.dialogue.map(({next_prompt, ...exchange}) => exchange)
      } : {}),
      task_response: {text: activity.task_response, redaction_count: 0}, reflections: activity.reflections, selfcheck: activity.selfcheck
    }))
  };
}

async function submitRecord(root) {
  if (state.submitting || state.submitted) return;
  if (publicPreview()) {
    state.receipt = 'Your responses stayed in this browser session.';
    return mountScene('COMPLETE');
  }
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
  state.sessionCode = randomId();
  mountScene('LEFT');
}

$('#mayaHelp').addEventListener('click', () => {
  if (!$('#mayaGuide').hidden) return closeGuide(true);
  openGuide(current, true);
});
$('#dismissGuide').addEventListener('click', () => closeGuide(true));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('#mayaGuide').hidden && !document.querySelector('dialog[open]')) closeGuide(true);
});
$('#exitBtn').addEventListener('click', () => {
  if (state.submitting) return announce('Wait for the submission confirmation.');
  if (current === 'COMPLETE') return leaveStudy();
  $('#leaveDialog').showModal();
});
$('#confirmLeave').addEventListener('click', () => {
  $('#leaveDialog').close();
  leaveStudy();
});
function updateDemoView(root) {
  const preview = publicPreview();
  root.querySelectorAll('[data-preview-only]').forEach((element) => { element.hidden = !preview; });
  root.querySelectorAll('[data-preview-hidden]').forEach((element) => { element.hidden = Boolean(preview); });
  root.querySelectorAll('[data-external-demo-notice]').forEach((notice) => { notice.hidden = preview || !state.status.demo_access; });
  root.querySelectorAll('[data-activity2-record-notice]').forEach((notice) => { notice.hidden = preview || !state.status.activity2_dialogue; });
  const finish = $('#submitRecord', root);
  if (finish) finish.textContent = preview ? 'Finish preview' : 'Submit my responses';
  const eligibilityCopy = $('#eligibility + span', root);
  if (eligibilityCopy) eligibilityCopy.textContent = eligibilityLabel();
  const consentLabel = $('#consent + span', root);
  if (consentLabel) consentLabel.textContent = preview
    ? 'I understand that this preview is voluntary and non-assessed, and I will use fictional content only.'
    : consentCopy;
}

async function refreshStatus() {
  const inviteFragment = location.hash.startsWith('#demo=') ? location.hash.slice(6) : null;
  let accessGranted = false;
  if (inviteFragment !== null) {
    history.replaceState(history.state, '', location.pathname + location.search);
    try {
      const invite = decodeURIComponent(inviteFragment);
      const access = await fetch('/api/demo/access', {
        method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({invite})
      });
      accessGranted = access.ok;
    } catch { /* The public preview is still available. */ }
  }
  try {
    const response = await fetch('/api/status');
    if (response.ok) state.status = await response.json();
    $('#connectionStatus').textContent = publicPreview() ? 'Preview' : state.status.demo ? 'Demo' : 'Component 2';
    $('#footerMode').textContent = publicPreview() ? 'MASUL · Public preview' : state.status.demo ? 'MASUL · Synthetic demo' : 'MASUL · Component 2';
    updateDemoView(document);
    if (!$('#mayaGuide').hidden) openGuide(current, false);
  } catch { /* The story still opens when the status endpoint is unreachable. */ }
  if (inviteFragment !== null && (!accessGranted || !state.status.demo_access)) announce('This private demo link could not be opened.');
}

$('#studyRules').innerHTML = rules();
mountScene('P00', {focus: false});
window.addEventListener('hashchange', refreshStatus);
refreshStatus();
