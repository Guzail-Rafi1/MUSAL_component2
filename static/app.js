'use strict';

const $ = (selector, root = document) => root.querySelector(selector);
const story = $('#story');
const studyHelpDialog = $('#activityChatDialog');
const html = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[character]));
const image = (name) => `assets/${name}.webp`;
const IDENTIFIER = /(?:[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})|(?:\b(?:student\s*(?:id|number)|sid)\s*[:#-]?\s*[a-z0-9-]{5,})|(?:(?:\+?\d[\s().-]*){10,})|(?:https?:\/\/|www\.)/i;
const TABS = {brief: 'Assignment', document: 'Document', chat: 'AI chat', resources: 'Resources'};
const PROGRESS = ['Start', 'Morning', 'On the way', 'The library', 'Activity 1', 'Reflection 1', 'Maya’s draft', 'Activity 2', 'Reflection 2', 'Final submission', 'Finished'];
const CLIENT_VERSION = 'story-client-v5';
const ACTIVITY2_DIALOGUE_CLIENT_VERSION = 'story-client-v16';
const ACTIVITY2_STEPS = {BRIDGE: 1, A2_WORK: 2, A2_DISCUSS: 4, A2_REFLECTION: 6};
const STORY_DUE_MINUTE = 23 * 60 + 59;
const WORKSPACE_REPORT_DRAG = 'application/x-masul-workspace-report';
const WORKSPACE_REPORT_NAME = 'AI and Learning.docx';
const RESEARCH_SAVE_PENDING = 'Saving your research responses. Keep this tab open until you see the save confirmation.';

function randomId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const values = crypto.getRandomValues(new Uint8Array(16));
  values[6] = (values[6] & 15) | 64;
  values[8] = (values[8] & 63) | 128;
  const hex = Array.from(values, (value) => value.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

const newChat = () => ({turns: [], promptDraft: '', pending: '', chatStatus: '', chatRetry: false});

function newActivity(id) {
  return {
    id, scenario: ACTIVITIES[id].scenario,
    conversation_id: `C2A${id}_${randomId().replaceAll('-', '')}`,
    completion_status: 'incomplete', decisions: [], dialogue: [], workspaceActions: [], task_response: '',
    reflections: ['', '', '', ''], selfcheck: false, tab: 'brief', ...newChat()
  };
}

const state = {
  sessionCode: randomId(), consent: false, activities: [newActivity(1), newActivity(2)],
  status: {demo_access: false}, draftSnapshots: false, researchSave: null,
  fictionalSubmitted: false, notices: new Set(), maya: [], studyHelp: newChat()
};
let current = null;
let screenScope = null;
let sessionScope = new AbortController();
let toastTimer = null;
let statusRequest = null;

const button = (label, id, kind = 'button-main') => `<button type="button" class="${kind}" id="${id}">${label}</button>`;
const rules = () => `<ul class="study-rules">${STUDY_RULES.map((rule) => `<li>${html(rule)}</li>`).join('')}</ul>`;
const avatar = () => '<span class="maya-avatar" aria-hidden="true">M</span>';
const check = (id, label, checked = false) => `<label class="study-check"><input type="checkbox" id="${id}" ${checked ? 'checked' : ''}><span>${html(label)}</span></label>`;
const publicPreview = () => state.previewRun || !state.status.demo_access;
const liveChatAvailable = () => state.status.model_connection === 'configured';
const consentCopy = 'I have read the participant information, understand participation is voluntary and non-assessed, and consent to the Component 2 activities and submission of the de-identified interaction records.';
const eligibilityLabel = 'I confirm I am 18 or older and a higher-education student, or I am testing the demo using fictional data only.';

const eventTime = () => new Date(performance.timeOrigin + performance.now()).toISOString();

function writingCheckpoint(activity, includeDraft = false) {
  const document = activity.task_response.slice(0, 12000);
  return {
    occurred_at: eventTime(), draft_word_count: document.match(/\S+/g)?.length || 0,
    ...(includeDraft && state.draftSnapshots && activity.id === 1 && !IDENTIFIER.test(document) ? {draft_snapshot: document} : {})
  };
}

function recordWorkspaceAction(activity, action, fields) {
  const limit = action === 'before_ai' || action === 'after_ai' ? 200 : 120;
  if (state.consent && activity.workspaceActions.length < limit) {
    activity.workspaceActions.push({...fields, action_type: action});
  }
}

function recordToolSwitch(activity, from, to) {
  if ((from === 'document' && to === 'chat') || (from === 'chat' && to === 'document')) {
    recordWorkspaceAction(activity, 'tool_switch', {...writingCheckpoint(activity), from_tool: from, to_tool: to});
  }
}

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
  if (scene.layout === 'bridge' && state.status.activity2_dilemma) return `<div class="activity2-opening-scene">
    ${activity2Bubble('Maya', state.status.activity2_dilemma.opening)}
    ${fictionalAnswer(state.status.activity2_dilemma, true)}
    ${activity2Bubble('Maya', state.status.activity2_dilemma.request)}
    ${button('Open AI workspace →', 'openActivity2')}</div>`;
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
  const introduction = scene === 'phone' ? '<p class="message-bubble received">Hey, meet me outside the library when you get in. Something came up.</p>' : '';
  return `<div class="maya-chat">
    <div id="mayaThread" class="message-thread" role="log" aria-label="Fictional conversation with Maya"${scene === 'phone' ? ' tabindex="0"' : ''}>${introduction}${state.maya.filter((message) => message.scene === scene).map(mayaBubble).join('')}</div>
    <form id="mayaForm" class="maya-compose" data-chat-ready>
      <label class="sr-only" for="mayaMessage">Message to Maya</label>
      <textarea id="mayaMessage" rows="1" maxlength="700" placeholder="Message Maya…"></textarea>
      <button id="sendMayaReply" type="submit" class="button-main">Send</button>
    </form>
    <p class="maya-note" data-chat-ready>Keep this chat fictional. Please leave out personal details.</p>
    <p class="maya-note" data-chat-unavailable hidden>Live chat with Maya is unavailable right now.</p>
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
        <p class="small-note">Academic AI messages, optional Study help messages and story chats with Maya are sent to OpenAI. For Activity 2, OpenAI helps Maya decide when to ask a follow-up. Study help stays outside the research record. Your Activity 1 document is collected separately if you submit. Use fictional content only.</p>
        <p class="small-note">If you submit, the record includes workspace switches and word counts at writing and chat checkpoints.</p>
        <p class="small-note">If you submit, Activity 2 also saves your conversation at the library table and any deliberate switch to the AI chat tab.</p>
        <p class="small-note">Activity 2 requires one exchange in its workspace’s AI assistant tab. After both reflections, you can choose to share your responses. If you share them, keep the tab open until the research save confirmation appears.</p>
        ${button('Read participant information', 'openStudyInfo', 'button-secondary')}
        ${check('eligibility', eligibilityLabel)}
        ${check('consent', consentCopy)}
        ${state.status.draft_snapshots_enabled ? check('draftSnapshotConsent', 'Optional: include fictional Activity 1 draft snapshots from before and after academic AI exchanges in my research record.') : ''}
        <div class="action-row">${button('Enter the story', 'startStory')}${button('Back', 'backHome', 'button-secondary')}</div>
        <p id="startStoryStatus" class="status-line" role="status"></p>`;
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
        <p class="small-note">Choose where you want to start. You can switch tools at any time.</p>${choices(scene)}`;
    case 'a2-discuss':
      return activity2DialogueMarkup();
    case 'reflection':
      return reflectionMarkup(scene.activity);
    case 'ending-library':
      return `<div class="ending-film-dialogue">${endingDialogue('We’re done! Have you submitted your assignment yet?', 'Not yet. I’m doing it now!')}
        ${button('Open submission portal →', 'openEndingPortal')}</div>
        ${researchSaveMarkup()}${finalConsentMarkup()}`;
    case 'ending-portal':
      return submissionPortalMarkup(scene.title);
    case 'ending-success':
      return `<div class="ending-film-dialogue">${endingDialogue('WAIT, IT WENT THROUGH?!', 'YES! Finally!')}
        ${button('See your results →', 'showEndingResults')}</div>${researchSaveMarkup()}`;
    case 'complete':
      return submissionPortalMarkup(scene.title, true);
    case 'left':
      return `<p id="exitSummary" class="lead" role="status">${html(state.exitSummary)}</p>
        ${state.researchSave ? `<p class="small-note">Save reference <code>${html(state.researchSave.sessionCode)}</code></p>` : ''}
        <div class="action-row">${button('Return to start', 'restartStory')}
          ${state.researchSave ? button('Retry research save', 'retryResearchSave', 'button-secondary') : ''}
        </div>`;
    default:
      return `${scene.copy ? `<p class="lead">${html(scene.copy)}</p>` : ''}${choices(scene)}`;
  }
}

function endingDialogue(maya, student) {
  return `<div class="ending-bubbles">
    <blockquote><strong>Maya</strong><p>${html(maya)}</p></blockquote>
    <blockquote><strong>You</strong><p>${html(student)}</p></blockquote>
  </div>`;
}

function submissionPortalMarkup(title, results = false) {
  const report = state.activities[0].task_response;
  const reportWords = report.match(/\S+/g)?.length || 0;
  const wordCount = `${reportWords} ${reportWords === 1 ? 'word' : 'words'}`;
  const submitted = results && state.fictionalSubmitted;
  const fileLabel = `<span class="report-symbol" aria-hidden="true"></span>
    <span><strong>${WORKSPACE_REPORT_NAME}</strong><small>${submitted ? 'Submitted' : 'Activity 1'} · ${wordCount}</small></span>`;
  return `<div class="campus-desktop${results ? ' results-desktop' : ''}">
    <div class="desktop-windows">
      <div class="desktop-workspace">
        ${results ? '' : '<div id="submissionGuideSlot"></div>'}
        <section id="filesWindow" class="desktop-window workspace-report" aria-labelledby="assignmentFilesTitle">
          <header class="desktop-window-bar" role="group" aria-label="File Explorer title bar. Use the arrow keys to move the window." title="Drag to move File Explorer">
            <span class="desktop-window-tab"><span class="desktop-folder" aria-hidden="true"></span><h2 id="assignmentFilesTitle">File Explorer</h2></span>
            <button type="button" class="desktop-minimize" aria-label="Minimize File Explorer" title="Minimize File Explorer"></button>
          </header>
          <p class="desktop-file-path">Campus desktop <span aria-hidden="true">›</span> Workspace <span aria-hidden="true">›</span> Assignments</p>
          <div class="desktop-file-browser">
            <div class="desktop-file-tree">
              <strong>Workspace</strong>
              <span aria-current="location"><span class="desktop-folder" aria-hidden="true"></span> Assignments</span>
            </div>
            <div class="report-drawer">
              <p class="desktop-file-list-label">Saved files</p>
              ${results ? `<div id="workspaceReport" class="report-file receipt-file" tabindex="-1">${fileLabel}${submitted ? '<span class="receipt-file-check" aria-hidden="true">✓</span>' : ''}</div>`
                : `<button type="button" id="workspaceReport" class="report-file" draggable="true" aria-pressed="false">${fileLabel}<span class="report-grip" aria-hidden="true"></span></button>`}
              <details><summary>${submitted ? 'View submitted report' : 'View saved report'}</summary><p class="portal-report-preview">${html(report)}</p></details>
            </div>
          </div>
          <footer class="desktop-files-footer"><span aria-hidden="true">✓</span> 1 saved file</footer>
        </section>
      </div>
      <section id="portalWindow" class="desktop-window submission-portal" aria-labelledby="sceneTitle">
        <header class="desktop-window-bar portal-window-bar" role="group" aria-label="Campus Portal title bar. Use the arrow keys to move the window." title="Drag to move Campus Portal">
          <span class="desktop-window-tab"><span class="portal-brand-mark" aria-hidden="true">M</span> Campus Portal${results ? ' · Receipt' : ''}</span>
          <button type="button" class="desktop-minimize" aria-label="Minimize Campus Portal" title="Minimize Campus Portal"></button>
        </header>
        <div class="portal-address-bar">
          <p class="desktop-file-path">campus.masul <span aria-hidden="true">›</span> assignments <span aria-hidden="true">›</span> ${results ? 'submission result' : 'submit'}</p>
          <span class="portal-simulation">Fictional portal</span>
        </div>
        <div class="portal-window-content">
          <nav class="portal-navigation" aria-label="Campus portal">
            <div class="portal-university"><span class="portal-brand-mark" aria-hidden="true">M</span><span><strong>MASUL</strong><small>Student portal</small></span></div>
            <span class="portal-nav-current" aria-current="page">Assignments</span>
            ${results ? '' : '<button type="button" id="submissionHelp" aria-controls="mayaGuide" aria-expanded="false">Submission help</button>'}
          </nav>
          <div class="portal-body">
            <h1 id="sceneTitle" tabindex="-1">${html(title)}</h1>
            ${results ? endingResultsMarkup(wordCount, submitted) : portalSubmissionControls() + researchSaveMarkup()}
          </div>
        </div>
      </section>
    </div>
    <footer class="desktop-dock" aria-label="Campus desktop taskbar">
      ${results ? '<span class="desktop-dock-label">Campus desktop</span>' : button('Back to Maya', 'backToEndingLibrary', 'button-secondary')}
      <div class="desktop-app-switcher">
        <button type="button" class="button-secondary" data-desktop-focus="workspaceReport" aria-controls="filesWindow" aria-expanded="true"><span class="desktop-folder" aria-hidden="true"></span> Files</button>
        <button type="button" class="button-secondary" data-desktop-focus="sceneTitle" aria-controls="portalWindow" aria-expanded="true"><span class="portal-brand-mark" aria-hidden="true">M</span> Portal</button>
      </div>
      <time id="desktopClock" datetime="${submitted ? '23:59' : '23:58'}" title="Story time">${submitted ? '11:59 PM' : '11:58 PM'}</time>
    </footer>
  </div>`;
}

function portalSubmissionControls() {
  return `<div class="portal-course-card">
    <span class="report-symbol" aria-hidden="true"></span>
    <div><h2>AI and Learning</h2><p>Activity 1 · Short report</p></div>
    <p class="portal-due">Story deadline <time datetime="23:59">11:59 PM</time></p>
  </div>
  <div id="submissionControls">
    <button type="button" id="endingDropzone" class="portal-dropzone" aria-pressed="false">
      <span class="portal-upload-icon" aria-hidden="true"></span>
      <strong id="dropzoneTitle">Drag and drop your report here</strong>
      <span id="dropzoneHint">Or select this box to attach the saved report</span>
    </button>
    <div id="fictionalUpload" class="fictional-upload" hidden>
      <progress id="fictionalUploadProgress" value="0" max="100" aria-label="Fictional upload progress"></progress>
    </div>
    <button type="button" id="submitAssignment" class="button-main portal-submit" disabled>Submit Assignment</button>
  </div>
  <section id="portalReceipt" class="portal-receipt" aria-labelledby="portalReceiptTitle" hidden>
    <span class="portal-receipt-check" aria-hidden="true">✓</span>
    <h2 id="portalReceiptTitle" tabindex="-1">Fictional assignment submitted — 11:59 PM</h2>
    <p>${WORKSPACE_REPORT_NAME}</p>
  </section>
  <p id="portalStatus" class="status-line sr-only" role="status"></p>`;
}

function endingResultsMarkup(wordCount, submitted) {
  const activitiesCompleted = state.activities.filter((activity) => activity.completion_status === 'complete').length;
  const prompts = state.activities.reduce((total, activity) => total + activity.turns.filter((turn) => turn.role === 'user').length, 0);
  const reflections = state.activities.reduce((total, activity) => total + activity.reflections.filter((answer) => answer.trim()).length, 0);
  const completion = Math.round(STORY_SCENES[current].step * 100 / (PROGRESS.length - 1));
  const stats = [
    ['Activities completed', `${activitiesCompleted}/${state.activities.length}`],
    ['AI prompts sent', prompts],
    ['Reflections completed', reflections],
    ['Story completion', `${completion}%`]
  ];
  return `${submitted ? `<section class="result-confirmation" aria-labelledby="assignmentReceiptTitle">
    <span class="portal-receipt-check" aria-hidden="true">✓</span>
    <div><h2 id="assignmentReceiptTitle">Fictional assignment submitted</h2><p>AI and Learning · Activity 1</p></div>
    <span class="result-badge">Deadline Survived!</span>
  </section>` : ''}
  <section class="result-card" aria-labelledby="storyResultsTitle">
    <h2 id="storyResultsTitle">Story completion results</h2>
    <dl class="ending-stats">${stats.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>
  </section>
  ${submitted ? `<div class="result-details-layout">
    <figure class="ending-photo"><img src="${image('deadline-celebration')}" alt="Maya and the student celebrating in the library" width="600" height="400"></figure>
    <section class="result-card result-details" aria-labelledby="submissionDetailsTitle">
      <h2 id="submissionDetailsTitle">Submission details</h2>
      <dl>
        <div><dt>Course</dt><dd>MASUL Component 2</dd></div>
        <div><dt>Submitted at</dt><dd><time datetime="23:59">11:59 PM</time> story time</dd></div>
        <div><dt>File</dt><dd>${WORKSPACE_REPORT_NAME}</dd></div>
        <div><dt>Length</dt><dd>${wordCount}</dd></div>
      </dl>
    </section>
  </div>` : ''}
  ${researchSaveMarkup()}
  <div class="ending-finish">
    <button type="button" id="closeStudy" class="button-main" aria-haspopup="dialog" aria-controls="finalConsent">${state.researchSave ? 'Finish &amp; Exit →' : 'Review &amp; save research responses →'}</button>
  </div>
  ${finalConsentMarkup()}`;
}

function researchSaveMarkup() {
  if (!state.researchSave) return '';
  return `<div class="result-card" aria-label="Research save">
    <p id="researchSaveStatus" class="status-line" role="status">${html(state.researchSave.message)}</p>
    <p class="small-note">Save reference <code>${html(state.researchSave.sessionCode)}</code></p>
    ${button('Retry research save', 'retryResearchSave', 'button-secondary')}
  </div>`;
}

function finalConsentMarkup() {
  return `<dialog id="finalConsent" class="game-dialog final-consent" aria-labelledby="finalConsentTitle" aria-describedby="finalConsentIntro">
    <header class="final-consent-heading">
      <h2 id="finalConsentTitle" tabindex="-1" autofocus>Consent to submit</h2>
      ${button('Close', 'closeFinalConsent', 'button-secondary')}
    </header>
    <p id="finalConsentIntro">Sharing your research responses is optional. To share them, complete the checks below and select Save research responses.</p>
    <fieldset id="finalPrivacyChecks" class="final-consent-checks">
      <legend class="sr-only">Privacy confirmations</legend>
      ${SHARED_CHECKS.map((label, index) => check(`finalCheck${index}`, label)).join('')}
    </fieldset>
    <div class="action-row">
      ${button('Save research responses', 'submitRecord')}
      ${button('Back to reflections', 'backReflection', 'button-secondary')}
      ${button(current === 'COMPLETE' ? 'Finish without sharing' : 'Continue without sharing', 'leaveFinalConsent', 'button-secondary')}
    </div>
    <p id="submitStatus" class="status-line" role="status"></p>
  </dialog>`;
}

function setupDesktopWindows(root, signal) {
  const desktop = $('.desktop-windows', root);
  const roomy = matchMedia('(min-width: 801px)');
  const windows = [...root.querySelectorAll('.desktop-window')].map((element) => ({
    element, x: 0, y: 0, titleBar: $('.desktop-window-bar', element),
    task: $(`[data-desktop-focus][aria-controls="${element.id}"]`, root)
  }));
  const portal = windows.find(({element}) => element.id === 'portalWindow');

  function bringToFront(active) {
    for (const entry of windows) entry.element.classList.toggle('window-active', entry === active);
  }

  function restore(entry) {
    entry.element.classList.remove('window-minimized');
    entry.task.setAttribute('aria-expanded', 'true');
    bringToFront(entry);
  }

  function move(entry, x, y) {
    const area = desktop.getBoundingClientRect();
    const bounds = entry.element.getBoundingClientRect();
    entry.x = Math.max(area.left - bounds.left + entry.x, Math.min(x, area.right - bounds.right + entry.x));
    entry.y = Math.max(area.top - bounds.top + entry.y, Math.min(y, area.bottom - bounds.bottom + entry.y));
    entry.element.style.translate = `${entry.x}px ${entry.y}px`;
  }

  for (const entry of windows) {
    const {element, titleBar, task} = entry;
    let drag = null;
    element.addEventListener('pointerdown', () => bringToFront(entry));
    element.addEventListener('focusin', () => bringToFront(entry));
    task.addEventListener('click', () => {
      restore(entry);
      document.getElementById(task.dataset.desktopFocus).focus();
    });
    $('.desktop-minimize', element).addEventListener('click', () => {
      element.classList.add('window-minimized');
      task.setAttribute('aria-expanded', 'false');
      task.focus();
    });
    titleBar.addEventListener('pointerdown', (event) => {
      if (!roomy.matches || !event.isPrimary || event.button !== 0 || event.target.closest('button')) return;
      event.preventDefault();
      titleBar.focus({preventScroll: true});
      titleBar.setPointerCapture(event.pointerId);
      drag = {id: event.pointerId, startX: event.clientX - entry.x, startY: event.clientY - entry.y};
      element.classList.add('window-moving');
    });
    titleBar.addEventListener('pointermove', (event) => {
      if (roomy.matches && drag?.id === event.pointerId) move(entry, event.clientX - drag.startX, event.clientY - drag.startY);
    });
    titleBar.addEventListener('lostpointercapture', () => {
      drag = null;
      element.classList.remove('window-moving');
    });
    titleBar.addEventListener('keydown', (event) => {
      if (!roomy.matches || event.target !== titleBar) return;
      const offset = {ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24]}[event.key];
      if (!offset) return;
      event.preventDefault();
      move(entry, entry.x + offset[0], entry.y + offset[1]);
    });
  }

  const fitDesktop = () => {
    for (const entry of windows) {
      entry.titleBar.tabIndex = roomy.matches ? 0 : -1;
      if (roomy.matches) {
        move(entry, entry.x, entry.y);
      } else {
        entry.x = entry.y = 0;
        entry.element.style.removeProperty('translate');
        entry.element.classList.remove('window-minimized');
        entry.task.setAttribute('aria-expanded', 'true');
      }
    }
  };
  const resize = new ResizeObserver(fitDesktop);
  resize.observe(desktop);
  for (const {element} of windows) resize.observe(element);
  roomy.addEventListener('change', fitDesktop, {signal});
  signal.addEventListener('abort', () => resize.disconnect(), {once: true});
  fitDesktop();
  bringToFront(portal);
  return () => restore(portal);
}

function setupSubmissionPortal(root, signal) {
  const showPortal = setupDesktopWindows(root, signal);
  const report = $('#workspaceReport', root);
  const dropzone = $('#endingDropzone', root);
  const submit = $('#submitAssignment', root);
  const back = $('#backToEndingLibrary', root);
  const status = $('#portalStatus', root);
  const progress = $('#fictionalUploadProgress', root);
  const guide = $('#mayaGuide');
  let draggingReport = false;
  let frame = 0;
  let celebrationTimer;

  const attach = () => {
    if (report.disabled) return;
    showPortal();
    report.setAttribute('aria-pressed', 'true');
    dropzone.setAttribute('aria-pressed', 'true');
    $('#dropzoneTitle', root).textContent = 'File Attached';
    $('#dropzoneHint', root).textContent = `${WORKSPACE_REPORT_NAME} · Ready to submit`;
    submit.disabled = false;
    status.textContent = 'Workspace report attached.';
    if (!guide.hidden) openGuide('ENDING_PORTAL', false);
  };
  back.addEventListener('click', () => mountScene('ENDING_LIBRARY'));
  $('#submissionHelp', root).addEventListener('click', () => openGuide('ENDING_PORTAL', true));
  report.addEventListener('click', attach);
  dropzone.addEventListener('click', attach);
  report.addEventListener('dragstart', (event) => {
    if (report.disabled) return event.preventDefault();
    draggingReport = true;
    showPortal();
    root.classList.add('report-dragging');
    event.dataTransfer.setData(WORKSPACE_REPORT_DRAG, 'activity-1');
    event.dataTransfer.effectAllowed = 'copy';
  });
  report.addEventListener('dragend', () => {
    draggingReport = false;
    dropzone.classList.remove('drag-over');
    root.classList.remove('report-dragging');
  });
  dropzone.addEventListener('dragover', (event) => {
    if (!draggingReport || report.disabled || !event.dataTransfer.types.includes(WORKSPACE_REPORT_DRAG)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    dropzone.classList.add('drag-over');
  });
  dropzone.addEventListener('dragleave', (event) => {
    if (!dropzone.contains(event.relatedTarget)) dropzone.classList.remove('drag-over');
  });
  dropzone.addEventListener('drop', (event) => {
    event.preventDefault();
    dropzone.classList.remove('drag-over');
    if (draggingReport && event.dataTransfer.getData(WORKSPACE_REPORT_DRAG) === 'activity-1') attach();
    draggingReport = false;
    root.classList.remove('report-dragging');
  });
  for (const type of ['dragover', 'drop']) {
    document.addEventListener(type, (event) => {
      if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
    }, {signal});
  }

  submit.addEventListener('click', () => {
    if (submit.disabled) return;
    submit.disabled = report.disabled = dropzone.disabled = true;
    back.hidden = true;
    submit.textContent = 'Submitting…';
    report.draggable = false;
    $('#fictionalUpload', root).hidden = false;
    status.textContent = 'Submitting in the story…';
    const startedAt = performance.now();
    const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1450;
    const animate = (now) => {
      if (signal.aborted) return;
      const elapsed = now - startedAt;
      progress.value = duration ? Math.min(100, Math.floor(elapsed * 100 / duration)) : 100;
      if (elapsed < duration + 100) {
        frame = requestAnimationFrame(animate);
        return;
      }
      state.fictionalSubmitted = true;
      $('#submissionControls', root).hidden = true;
      $('#portalReceipt', root).hidden = false;
      status.textContent = '';
      const clock = $('#desktopClock', root);
      clock.dateTime = '23:59';
      clock.textContent = '11:59 PM';
      if (!guide.hidden) openGuide('ENDING_PORTAL', false);
      showPortal();
      $('#portalReceiptTitle', root).focus();
      celebrationTimer = setTimeout(() => mountScene('ENDING_SUCCESS'), 1800);
    };
    frame = requestAnimationFrame(animate);
  });
  signal.addEventListener('abort', () => {
    cancelAnimationFrame(frame);
    clearTimeout(celebrationTimer);
  }, {once: true});
}

function recordChoice(scene, option) {
  if (!option.research) return;
  const activity = state.activities[scene.activity - 1];
  activity.tab = option.tab;
  const decisionType = activity.decisions.some((item) => item.decision_type === 'initial_approach') ? 'option_selection' : 'initial_approach';
  activity.decisions.push({
    decision_id: `${activity.conversation_id}-D${activity.decisions.length + 1}`, decision_type: decisionType,
    occurred_at: eventTime(),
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
  studyHelpDialog.close();
  const root = document.createElement('section');
  root.className = `game-screen screen-${scene.layout || 'narrative'}`;
  if (scene.ending) root.classList.add('ending-scene');
  const activity2Step = state.status.activity2_dilemma && ACTIVITY2_STEPS[id];
  if (activity2Step) root.classList.add('activity2-screen');
  const art = activity2Step === 1 ? 'maya-library-table' : scene.art;
  const title = activity2Step === 1 ? 'Activity 2' : scene.title;
  const hideHeading = activity2Step === 1 || ['dialogue', 'thought'].includes(scene.layout);
  root.id = id;
  root.setAttribute('aria-labelledby', 'sceneTitle');
  const heading = ['ending-portal', 'complete'].includes(scene.layout) ? '' : `
    <p class="kicker scene-chapter">${activity2Step ? `Activity 2 · ${activity2Step} of 6` : scene.activity ? `Activity ${scene.activity} of 2` : id === 'P00' ? 'Interactive research experience' : html(scene.chapter || PROGRESS[scene.step])}</p>
    <h1 id="sceneTitle" tabindex="-1"${hideHeading ? ' class="sr-only"' : ''}>${html(title)}</h1>`;
  const content = scene.layout === 'workspace' ? workspaceMarkup(scene.activity, heading) : heading + renderBody(scene);
  root.innerHTML = `<img class="scene-art" src="${image(art)}" alt="" fetchpriority="high">
    <div class="screen-content"><div class="scene-panel">${content}</div></div>`;
  const storySide = $('.story-side');
  const guide = $('#mayaGuide');
  const submissionGuide = $('#submissionGuideSlot', root);
  if (submissionGuide) submissionGuide.append(guide);
  else if (guide.parentElement !== storySide) storySide.insertBefore(guide, $('#activity1GuideButton'));
  const workspaceRail = $('.workspace-rail', root);
  const studyHelpButton = $('#activityChatButton');
  if (workspaceRail) {
    workspaceRail.append(storySide);
    $('.workspace-help-slot', root).append(studyHelpButton);
  } else if (storySide.parentElement !== document.body) {
    $('#top').before(storySide);
    studyHelpDialog.before(studyHelpButton);
  }
  story.replaceChildren(root);
  if (activity2Step === 1) state.activities[1].dialogueIntroAt ??= eventTime();
  if (id === 'A2_DISCUSS') state.activities[1].dialogueAdviceAt ??= eventTime();
  storySide.classList.toggle('activity2-side', Boolean(activity2Step));
  storySide.classList.toggle('ending-side', Boolean(scene.ending));
  const assignmentGuide = id === 'A1_WORK';
  $('#activity1GuideButton').hidden = !assignmentGuide;
  if (!assignmentGuide && $('#activity1Guide').open) $('#activity1Guide').close();
  const taskHelp = assignmentGuide ? 'activity1Guide' : activity2Step === 2 ? 'activity2AssistantHelp' : '';
  const helpButton = $('#mayaHelp');
  const helpLabel = assignmentGuide ? 'Activity 1 AI Guide' : taskHelp ? 'Activity 2 assistant help' : submissionGuide ? 'Submission help' : 'Story guide';
  helpButton.setAttribute('aria-label', helpLabel);
  helpButton.setAttribute('aria-controls', taskHelp || 'mayaGuide');
  if (taskHelp) helpButton.setAttribute('aria-haspopup', 'dialog');
  else helpButton.removeAttribute('aria-haspopup');
  helpButton.title = helpLabel;
  updateDemoView(root);
  $('#chapterLabel').textContent = PROGRESS[scene.step];
  $('#chapterProgress').value = scene.step;
  reflectStoryClock(scene.ending ? NaN : storyMinutes(scene.time), scene.step >= 3 && scene.step < 10);
  if ((!scene.ending || submissionGuide) && !activity2Step && !assignmentGuide && !state.notices.has(id)) openGuide(id, false);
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
    if (activity2Step) state.activities[1].tab = 'chat';
    mountScene(activity2Step ? 'A2_WORK' : 'A2_INTRO');
  });
  next('#backReflection', 'A2_REFLECTION');
  next('#openEndingPortal', 'ENDING_PORTAL');
  next('#showEndingResults', 'COMPLETE');
  $('#openStudyInfo', root)?.addEventListener('click', openStudyInfo);
  $('#startStory', root)?.addEventListener('click', async () => {
    if (!$('#eligibility', root).checked || !$('#consent', root).checked) return announce('Confirm eligibility and consent to begin.');
    const start = $('#startStory', root);
    const status = $('#startStoryStatus', root);
    const signal = screenScope.signal;
    start.disabled = true;
    status.textContent = 'Connecting to the study server. This can take up to a minute.';
    let connected = await refreshStatus();
    if (!connected && !signal.aborted) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      if (!signal.aborted) connected = await refreshStatus();
    }
    if (signal.aborted) return;
    start.disabled = false;
    if (!connected || !studyConnectionReady()) {
      status.textContent = 'The study connection is unavailable. Please try Enter the story again in a moment.';
      return;
    }
    if (!$('#eligibility', root).checked || !$('#consent', root).checked) return announce('Confirm eligibility and consent to begin.');
    state.previewRun = publicPreview();
    state.consent = true;
    state.draftSnapshots = Boolean(state.status.draft_snapshots_enabled && $('#draftSnapshotConsent', root)?.checked);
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
  if (scene.layout === 'a2-discuss') setupActivity2Dialogue(root, screenScope.signal);
  if (scene.layout === 'reflection') setupReflection(root, scene.activity);
  if (scene.layout === 'ending-portal') setupSubmissionPortal(root, screenScope.signal);
  if (scene.layout === 'complete') {
    setupDesktopWindows(root, screenScope.signal);
  }
  if ($('#finalConsent', root)) setupFinalConsent(root);
  $('#restartStory', root)?.addEventListener('click', () => location.reload());
  $('#retryResearchSave', root)?.addEventListener('click', saveResearchInBackground);
  displayResearchSave();
  if (assignmentGuide && !state.notices.has(id)) {
    state.notices.add(id);
    openGuide(id, false);
  }
}

async function replyToMaya(root, scene, signal) {
  const input = $('#mayaMessage', root);
  const send = $('#sendMayaReply', root);
  const status = $('#mayaStatus', root);
  const thread = $('#mayaThread', root);
  const message = input.value.trim();
  if (!state.consent || !liveChatAvailable() || send.disabled || !message) return;
  if (IDENTIFIER.test(message)) {
    status.textContent = 'Remove possible personal details from your message.';
    return;
  }
  send.disabled = input.readOnly = true;
  const speech = document.createElement('p');
  speech.className = 'message-bubble sent';
  speech.textContent = message;
  thread.append(speech);
  input.value = '';
  status.textContent = 'Maya is typing…';
  thread.scrollTop = thread.scrollHeight;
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
    input.value = '';
    status.textContent = '';
    thread.scrollTop = thread.scrollHeight;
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
  $('#submissionHelp')?.setAttribute('aria-expanded', 'false');
  if (restoreFocus) {
    state.notices.add(current);
    $('#mayaHelp').focus();
  }
}

function openGuide(cue, focus) {
  const assistantHelp = cue === 'A1_WORK' ? $('#activity1Guide') : cue === 'A2_WORK' && $('#activity2AssistantHelp');
  if (assistantHelp) {
    if (!assistantHelp.open) {
      assistantHelp.returnValue = '';
      assistantHelp.showModal();
      $('#mayaHelp').setAttribute('aria-expanded', 'true');
    }
    return;
  }
  const guide = $('#mayaGuide');
  const offlineTip = !liveChatAvailable() && {PHONE: 'Tap Get ready to leave.', C00: 'Tap Find a table to head inside.'}[cue];
  let guideText = MAYA_GUIDE[cue];
  if (cue === 'A2_WORK') guideText = 'Write your response in Document when you’re ready.';
  if (cue === 'ENDING_PORTAL') {
    if (state.fictionalSubmitted) guideText = 'Your report went through. The story continues automatically.';
    else if ($('#endingDropzone[aria-pressed="true"]')) guideText = 'Your report is attached. Choose Submit Assignment.';
  }
  $('#mayaGuideTitle').textContent = cue === 'ENDING_PORTAL' ? 'Submission guide' : 'Story guide';
  $('#mayaGuideText').textContent = offlineTip || guideText;
  guide.hidden = false;
  $('#mayaHelp').setAttribute('aria-expanded', 'true');
  $('#submissionHelp')?.setAttribute('aria-expanded', 'true');
  if (focus) $('#dismissGuide').focus();
}

function openStudyInfo() {
  $('#studyInfo').showModal();
}

function activity2Bubble(speaker, text) {
  const player = speaker === 'You';
  return `<div class="activity2-speech${player ? ' activity2-player' : ''}">
    <span class="activity2-avatar" aria-hidden="true">${player ? 'Y' : ''}</span>
    <div><strong>${speaker}</strong><p>${html(text)}</p></div>
  </div>`;
}

function activity2DialogueMarkup() {
  return `<div class="activity2-conversation">
    <div id="activity2DialogueLog" class="activity2-thread" role="log" aria-label="Activity 2 conversation with Maya" tabindex="0"></div>
    <form id="activity2DialogueForm" class="chat-compose">
      <label class="sr-only" for="activity2Message">Reply to Maya</label>
      <textarea id="activity2Message" rows="2" maxlength="2000" placeholder="Reply to Maya…" required></textarea>
      <button id="sendActivity2Dialogue" type="submit" class="button-main">Send</button>
    </form>
    <p id="activity2DialogueStatus" class="status-line" role="status"></p>
    <div class="action-row activity2-actions">
      ${button('Continue to reflection →', 'acceptActivity2Dialogue')}
      ${button('Back to workspace', 'activity2Back', 'button-secondary')}
    </div>
  </div>`;
}

function setupActivity2Dialogue(root, signal) {
  const activity = state.activities[1];
  const form = $('#activity2DialogueForm', root);
  const input = $('#activity2Message', root);
  const status = $('#activity2DialogueStatus', root);
  input.value = activity.dialogueDraft || '';
  input.addEventListener('input', () => { activity.dialogueDraft = input.value; });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    sendActivity2Dialogue(activity, root, signal);
  });
  $('#activity2Back', root).addEventListener('click', () => {
    if (activity.dialoguePending) status.textContent = 'Wait for Maya’s reply.';
    else mountScene('A2_WORK');
  });
  $('#acceptActivity2Dialogue', root).addEventListener('click', () => {
    if (activity.dialoguePending || !dialogueAnswer(activity, 'disclosure_reason')) return;
    activity.task_response = activity.task_response.trim() || dialogueAnswer(activity, 'advice');
    mountScene('A2_REFLECTION');
  });
  renderActivity2Dialogue(activity, root);
}

const dialogueAnswer = (activity, stage) => activity.dialogue.find(({evidence}) => evidence?.[stage])?.evidence[stage];
const dialogueRecords = (activity) => activity.dialogue.map(({next_prompt, ...exchange}) => exchange);

function renderActivity2Dialogue(activity, root, pending = '') {
  const log = $('#activity2DialogueLog', root);
  const prompts = state.status.activity2_dilemma;
  const messages = [activity2Bubble('Maya', prompts.advice)];
  for (const exchange of activity.dialogue) {
    messages.push(activity2Bubble('You', exchange.answer));
    const reply = [exchange.reply, exchange.next_prompt].filter(Boolean).join(' ');
    if (reply) messages.push(activity2Bubble('Maya', reply));
  }
  if (pending) messages.push(activity2Bubble('You', pending));
  log.innerHTML = messages.join('');
  if (activity.dialogue.length || pending) log.scrollTop = log.scrollHeight;
  const complete = Boolean(dialogueAnswer(activity, 'disclosure_reason'));
  const disclosure = Boolean(dialogueAnswer(activity, 'advice'));
  $('.scene-chapter', root).textContent = `Activity 2 · ${disclosure ? 5 : 4} of 6`;
  $('#sceneTitle', root).textContent = disclosure ? 'Disclosure and reasoning' : STORY_SCENES.A2_DISCUSS.title;
  $('#activity2DialogueForm', root).hidden = complete;
  $('#acceptActivity2Dialogue', root).disabled = !complete;
}

async function sendActivity2Dialogue(activity, root, signal) {
  const input = $('#activity2Message', root);
  const send = $('#sendActivity2Dialogue', root);
  const status = $('#activity2DialogueStatus', root);
  const answer = input.value.trim();
  if (!answer || activity.dialoguePending || $('#activity2DialogueForm', root).hidden) return;
  if (IDENTIFIER.test(answer)) {
    status.textContent = 'Remove possible identifying details from your reply.';
    return;
  }
  const sentAt = eventTime();
  activity.dialoguePending = send.disabled = input.readOnly = true;
  status.textContent = 'Maya is replying…';
  renderActivity2Dialogue(activity, root, answer);
  window.MASULAudio?.setConversationActive(true);
  try {
    const response = await fetch('/api/activity2/maya', {
      method: 'POST', headers: {'Content-Type': 'application/json'}, signal,
      body: JSON.stringify({session_code: state.sessionCode, conversation_id: activity.conversation_id,
        client_version: ACTIVITY2_DIALOGUE_CLIENT_VERSION, answer, history: dialogueRecords(activity), route_with_ai: true})
    });
    const result = await response.json();
    if (signal.aborted) return;
    if (response.status === 409 && Number.isInteger(result.verified_replies)
        && result.verified_replies >= 0 && result.verified_replies < activity.dialogue.length) {
      activity.dialogue.length = result.verified_replies;
    }
    if (!response.ok || !result.proof) throw new Error(result.error || 'Maya’s reply could not be saved. Try again.');
    activity.dialogue.push({...result, sent_at: sentAt, reply_at: eventTime()});
    activity.dialogueDraft = input.value = '';
    renderActivity2Dialogue(activity, root);
    status.textContent = '';
    if ($('#activity2DialogueForm', root).hidden) $('#acceptActivity2Dialogue', root).focus();
    else input.focus({preventScroll: true});
  } catch (error) {
    if (!signal.aborted) {
      renderActivity2Dialogue(activity, root);
      status.textContent = error.message;
    }
  } finally {
    activity.dialoguePending = send.disabled = input.readOnly = false;
    updateConversationAudio();
  }
}

function activity2AssistantHelpMarkup() {
  return `<dialog id="activity2AssistantHelp" class="game-dialog activity2-assistant-help" aria-labelledby="activity2AssistantHelpTitle" aria-describedby="activity2AssistantHelpIntro">
    <p class="kicker">Activity 2 · 3 of 6</p>
    <h2 id="activity2AssistantHelpTitle">Help Maya decide</h2>
    <p id="activity2AssistantHelpIntro"><strong>Use AI to understand Maya’s assignment and draft.</strong> Maya’s draft is read-only. Use Notes if you want to brainstorm your recommendation.</p>
    <div data-chat-ready>
      <p><strong>Ask a question about the assignment or draft in the workspace’s AI assistant tab. Wait for the reply before advising Maya.</strong></p>
      <ul>
        <li>What the assignment asks for</li>
        <li>What a term or argument in the draft means</li>
        <li>What the draft’s evidence can support</li>
        <li>What to consider before advising Maya</li>
      </ul>
      <p>Return to Maya when you’re ready to give your recommendation in your own words.</p>
    </div>
    <p data-chat-unavailable hidden>AI chat is unavailable right now. You can read Maya’s draft while you wait. An AI reply is required to continue.</p>
    <form method="dialog">
      <button class="button-main" value="chat" data-chat-ready autofocus>Continue to AI assistant →</button>
      <button class="button-main" value="workspace" data-chat-unavailable hidden>View workspace →</button>
    </form>
  </dialog>`;
}

function workspaceMarkup(id, heading) {
  const activity = state.activities[id - 1];
  const dilemma = id === 2 && state.status.activity2_dilemma;
  const lengthNote = id === 1 ? `<p class="assignment-length"><strong>${html($('#activity1LengthGuidance').textContent)}</strong></p>` : '';
  const tools = dilemma ? {chat: 'AI assistant', brief: 'Assignment & draft', document: 'Notes', resources: 'Resources'} : TABS;
  const tabs = Object.entries(tools).map(([key, label]) => `<button type="button" role="tab" id="tab-${key}" aria-selected="false" aria-controls="panel-${key}" data-tab="${key}" tabindex="-1">${label}</button>`).join('');
  const briefPanel = `<section id="panel-brief" role="tabpanel" aria-labelledby="tab-brief" tabindex="0" hidden>
    <h2 id="briefTitle${id}">${dilemma ? 'Maya’s assignment' : 'Assignment brief'}</h2>
    ${dilemma ? '' : `<p class="assignment-lead">${html(ACTIVITIES[id].brief)}</p>`}
    ${lengthNote}
    ${id === 2 ? fictionalAnswer(dilemma) : ''}${dilemma ? '' : protocolCard(id)}
  </section>`;
  const documentPanel = `<section id="panel-document" role="tabpanel" aria-labelledby="tab-document" hidden>
    <div class="panel-title"><h2 id="documentTitle${id}">${dilemma ? 'Your notes' : id === 1 ? 'Untitled report' : 'Your response'}</h2><span class="document-status" id="draftWords${id}"></span></div>
    ${lengthNote}
    <label class="${dilemma ? 'sr-only' : 'field-label'}" for="taskResponse${id}">${dilemma ? 'Notes on Maya’s draft' : id === 1 ? 'Fictional report' : 'Explain what you would do'}</label>
    <textarea id="taskResponse${id}" rows="8" maxlength="12000"${dilemma ? ' placeholder="Jot down questions or ideas for your advice to Maya…"' : ''}>${html(activity.task_response)}</textarea>
    ${id === 2 && !dilemma ? `<label class="field-label" for="disclosureResponse2">${REFLECTIONS[2]}</label>
      <textarea id="disclosureResponse2" rows="3" maxlength="6000">${html(activity.reflections[2])}</textarea><p class="small-note">This prefills Reflection 3 and can be revised there.</p>` : ''}
    <p class="small-note">${dilemma ? 'Optional brainstorming space. Your notes stay here while you switch tools.' : 'Draft saved in this browser session.'}</p>
  </section>`;
  return `<div class="laptop workspace-portal${dilemma ? ' activity2-laptop' : ''}" id="workspaceShell${id}">
    <header class="desktop-window-bar portal-window-bar workspace-window-bar">
      <span class="desktop-window-tab"><span class="portal-brand-mark" aria-hidden="true">M</span> Campus Portal</span>
    </header>
    <div class="portal-address-bar">
      <p class="desktop-file-path">campus.masul <span aria-hidden="true">›</span> assignments <span aria-hidden="true">›</span> Activity ${id}</p>
      <span class="portal-simulation">Fictional portal</span>
    </div>
    <div class="laptop-body">
      <div class="workspace-sidebar">
        <div class="portal-university"><span class="portal-brand-mark" aria-hidden="true">M</span><span><strong>MASUL</strong><small>Learning portal</small></span></div>
        <div class="workspace-tabs" role="tablist" aria-label="Laptop workspace">${tabs}</div>
      </div>
      <div class="workspace-content">
        <header class="workspace-heading">${heading}</header>
        <div class="workspace-rail"></div>
        <div class="laptop-screen">
          ${dilemma ? '' : briefPanel + documentPanel}
          <section id="panel-chat" data-activity-chat="${id}" role="tabpanel" aria-labelledby="tab-chat" hidden>
            <h2>AI assistant</h2><p class="small-note" data-chat-ready>${id === 1 ? 'Your document is separate from this chat. Chat is optional in Activity 1.' : 'The assistant can see the assignment brief and Maya’s draft.'} Use your own wording and avoid identifying details.</p>
            <div data-chat-unavailable hidden>
              <p class="small-note">Live AI chat is unavailable right now. ${id === 2 ? 'An AI reply is required to continue.' : 'You can keep working in Document.'}</p>
              ${id === 2 ? button('Check AI connection', 'checkActivity2Connection', 'button-secondary') : ''}
            </div>
            <div class="chat-history" id="chatHistory${id}" data-chat-history role="log" aria-label="Activity ${id} AI conversation" data-chat-ready></div>
            <form class="chat-compose" data-chat-form data-chat-ready>
              <label class="sr-only" for="prompt${id}">Message to the AI assistant</label>
              <textarea id="prompt${id}" data-chat-input rows="2" maxlength="4500" placeholder="Write a message…"></textarea>
              <button type="submit" class="button-main" id="send${id}" data-chat-send>Send</button>
            </form>
            <p class="status-line" id="chatStatus${id}" data-chat-status role="status"></p>
          </section>
          ${dilemma ? briefPanel + documentPanel : ''}
          <section id="panel-resources" role="tabpanel" aria-labelledby="tab-resources" tabindex="0" hidden>
            <h2>Study resources</h2><p>Participant guidance from the Component 2 protocol.</p>
            <details open><summary>Participant instructions</summary>${rules()}</details>
            <details><summary>What the interaction record includes</summary><p>The activity and scenario, the AI tool used, prompts and replies in order, brief reflections, and your privacy confirmation.</p></details>
            <details><summary>Participant information and privacy</summary>${button('Open participant information', 'workspaceStudyInfo', 'button-secondary')}</details>
          </section>
        </div>
      </div>
    </div>
    <div class="laptop-footer">${dilemma ? button('Back to draft reveal', 'activity2WorkBack', 'button-secondary') : ''}
      ${id === 2 ? '<p id="activity2ChatRequirement" role="status" hidden>Send a message in the AI assistant tab and wait for a reply to continue.</p>' : ''}
      <p id="workspaceStatus${id}" role="status"></p>
      <div class="workspace-footer-actions">
        ${button(dilemma ? 'Continue to Maya →' : 'Continue to reflection', `acceptAnswer${id}`)}
        <div class="workspace-help-slot"></div>
      </div>
    </div>
  </div>${dilemma ? activity2AssistantHelpMarkup() : ''}`;
}

function setupWorkspace(root, scene, signal) {
  const id = scene.activity;
  const activity = state.activities[id - 1];
  const tabs = Array.from(root.querySelectorAll('[role="tab"]'));
  const task = $('#taskResponse' + id, root);
  const disclosure = $('#disclosureResponse2', root);
  const dilemma = id === 2 && state.status.activity2_dilemma;
  const assistantHelp = $('#activity2AssistantHelp', root);
  const status = $('#workspaceStatus' + id, root);
  const updateDraft = () => {
    activity.task_response = task.value;
    if (disclosure) activity.reflections[2] = disclosure.value;
    const words = task.value.trim().match(/\S+/g)?.length || 0;
    $('#draftWords' + id, root).textContent = `${words} ${words === 1 ? 'word' : 'words'}`;
  };
  const wideWorkspace = dilemma ? matchMedia('(min-width: 900px)') : null;
  const fitWorkspace = () => {
    const split = wideWorkspace.matches && activity.tab === 'chat';
    $('#workspaceShell2', root).classList.toggle('activity2-split', split);
    const brief = $('#panel-brief', root);
    brief.hidden = activity.tab !== 'brief' && !split;
    brief.setAttribute('role', split ? 'region' : 'tabpanel');
    brief.setAttribute('aria-labelledby', split ? 'briefTitle2' : 'tab-brief');
  };
  const select = (name, focus = false, userSelected = false) => {
    if (userSelected) recordToolSwitch(activity, activity.tab, name);
    const openedChat = userSelected && name === 'chat' && activity.tab !== 'chat';
    activity.tab = name;
    for (const tab of tabs) {
      const active = tab.dataset.tab === name;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      document.getElementById(tab.getAttribute('aria-controls')).hidden = !active;
      if (active && focus) tab.focus();
    }
    if (dilemma) fitWorkspace();
    if (name === 'chat') {
      const history = $('#chatHistory' + id, root);
      history.scrollTop = history.scrollHeight;
      if (dilemma && openedChat && !activity.decisions.some((decision) => decision.selected_option_id === 'open_ai_tab')) {
        activity.decisions.push({
          decision_id: `${activity.conversation_id}-D${activity.decisions.length + 1}`, decision_type: 'tool_access',
          occurred_at: eventTime(),
          scenario_context: 'Activity 2 workspace', options_presented: [],
          selected_option_id: 'open_ai_tab', selected_option_label: 'Opened AI chat tab'
        });
      }
      if (assistantHelp && !activity.assistantHelpSeen) {
        activity.assistantHelpSeen = true;
        openGuide('A2_WORK', false);
      }
    }
  };
  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener('click', () => select(tab.dataset.tab, false, true));
    tab.addEventListener('keydown', (event) => {
      const targets = {ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1};
      if (!Object.hasOwn(targets, event.key)) return;
      event.preventDefault();
      select(tabs[targets[event.key]].dataset.tab, true, true);
    });
  }
  task.addEventListener('input', updateDraft);
  disclosure?.addEventListener('input', updateDraft);
  $('#workspaceStudyInfo', root).addEventListener('click', openStudyInfo);
  bindChat($('#panel-chat', root), () => activity, sendAI);
  const checkConnection = $('#checkActivity2Connection', root);
  checkConnection?.addEventListener('click', async () => {
    checkConnection.disabled = true;
    await refreshStatus();
    if (signal.aborted) return;
    checkConnection.disabled = false;
    if (liveChatAvailable()) $('#prompt2', root).focus();
    else status.textContent = 'The AI assistant is still unavailable. You can check again shortly.';
  });
  if (dilemma) {
    assistantHelp.addEventListener('close', () => {
      if (signal.aborted) return;
      $('#mayaHelp').setAttribute('aria-expanded', 'false');
      if (assistantHelp.returnValue === 'chat' && activity.tab !== 'chat') select('chat', true, true);
      if (assistantHelp.returnValue && activity.tab === 'chat') $('#tab-chat', root).focus({preventScroll: true});
    });
    wideWorkspace.addEventListener('change', fitWorkspace, {signal});
    $('#activity2WorkBack', root).addEventListener('click', () => {
      if (activity.pending) status.textContent = 'Wait for the assistant’s reply.';
      else mountScene('BRIDGE');
    });
  }
  $('#acceptAnswer' + id, root).addEventListener('click', () => {
    if (activity2NeedsExchange(activity)) return;
    updateDraft();
    if (dilemma) {
      if (activity.pending) status.textContent = 'Wait for the assistant’s reply.';
      else if (IDENTIFIER.test(activity.task_response)) {
        status.textContent = 'Remove possible identifying information from your notes.';
        select('document', true);
      } else {
        recordWorkspaceAction(activity, 'writing_checkpoint', writingCheckpoint(activity));
        mountScene('A2_DISCUSS');
      }
    } else if (!activity.task_response.trim() || (disclosure && !disclosure.value.trim())) {
      status.textContent = 'Complete the fictional response in the document.';
      select('document', true);
    } else if (IDENTIFIER.test(activity.task_response) || IDENTIFIER.test(disclosure?.value || '')) {
      status.textContent = 'Remove possible identifying information from your response.';
      select('document', true);
    } else {
      activity.task_response = activity.task_response.trim();
      recordWorkspaceAction(activity, 'writing_checkpoint', writingCheckpoint(activity));
      mountScene(`A${id}_REFLECTION`);
    }
  });
  updateDraft();
  renderAcademicChat(activity);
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

function bindChat(view, getChat, sendMessage) {
  const form = $('[data-chat-form]', view);
  const input = $('[data-chat-input]', form);
  input.addEventListener('input', () => {
    const chat = getChat();
    if (!chat.pending) chat.promptDraft = input.value;
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    sendMessage(getChat());
  });
}

function activity2NeedsExchange(activity) {
  return activity.id === 2 && !activity.turns.some(
    (turn) => turn.role === 'assistant' && turn.simulated === false && turn.exchange_proof
  );
}

function renderChat(view, chat) {
  const turns = [...chat.turns];
  if (chat.pending) turns.push({role: 'user', content: chat.pending, waiting: true});
  const messages = turns.length
    ? turns.map((turn) => `<div class="chat-turn ${turn.role}"><strong>${turn.role === 'user' ? 'You' : 'AI assistant'}</strong>
      <p>${html(turn.content)}</p>
      ${turn.waiting ? '<small>Sending…</small>' : ''}</div>`).join('')
    : '<p class="small-note">Your conversation starts here.</p>';
  const input = $('[data-chat-input]', view);
  const send = $('[data-chat-send]', view);
  const history = $('[data-chat-history]', view);
  if (input.value !== chat.promptDraft) input.value = chat.promptDraft;
  send.disabled = input.readOnly = Boolean(chat.pending);
  send.textContent = chat.pending ? 'Sending…' : chat.chatRetry ? 'Retry' : 'Send';
  $('[data-chat-status]', view).textContent = chat.chatStatus;
  if (history.innerHTML !== messages) {
    history.innerHTML = messages;
    history.scrollTop = history.scrollHeight;
  }
}

function renderAcademicChat(activity) {
  const view = $(`[data-activity-chat="${activity.id}"]`);
  if (view) renderChat(view, activity);
  const continueToMaya = activity.id === 2 && $('#acceptAnswer2');
  if (continueToMaya) {
    const needsExchange = activity2NeedsExchange(activity);
    $('#activity2ChatRequirement').hidden = !needsExchange;
    continueToMaya.disabled = needsExchange || Boolean(activity.pending);
  }
}

function updateConversationAudio() {
  window.MASULAudio?.setConversationActive(Boolean(state.studyHelp.pending) || state.activities.some((activity) => activity.pending || activity.dialoguePending));
}

async function sendAI(activity) {
  const id = activity.id;
  const signal = sessionScope.signal;
  const prompt = activity.promptDraft.trim();
  if (!state.consent || !liveChatAvailable() || !prompt || activity.pending) return;
  const problem = activity.turns.length >= 80 ? 'This conversation has reached its message limit.'
    : IDENTIFIER.test(prompt) ? 'Remove possible identifiers from your message.' : '';
  if (problem) {
    activity.chatStatus = problem;
    renderAcademicChat(activity);
    announce(problem);
    return;
  }
  const previous = activity.turns.at(-1);
  const promptId = `${activity.conversation_id}-T${activity.turns.length + 1}`;
  const beforeWriting = writingCheckpoint(activity, true);
  activity.pending = prompt;
  activity.chatStatus = 'The assistant is working on your reply…';
  const slow = setTimeout(() => {
    if (signal.aborted) return;
    activity.chatStatus = 'The reply is taking a little longer. You can close this chat and keep working.';
    renderAcademicChat(activity);
  }, 12000);
  renderAcademicChat(activity);
  updateConversationAudio();
  try {
    const request = await fetch('/api/ai', {
      method: 'POST', headers: {'Content-Type': 'application/json'}, signal,
      body: JSON.stringify({mode: 'chat', activity_id: id, prompt,
        session_code: state.sessionCode, conversation_id: activity.conversation_id, turn_id: promptId,
        history: activity.turns.slice(-16).map(({role, content}) => ({role, content}))})
    });
    const response = await request.json();
    if (signal.aborted) return;
    if (!request.ok || !response.text?.trim() || response.simulated !== false || !response.exchange_proof) {
      throw new Error(response.error || 'No live reply was returned.');
    }
    const common = {model: response.model, simulated: false};
    const afterWriting = writingCheckpoint(activity, true);
    activity.turns.push({
      ...common, role: 'user', turn_id: promptId, content: response.accepted_prompt, created_at: beforeWriting.occurred_at,
      follow_up_to_turn_id: previous?.turn_id || null, redaction_count: Number(response.redaction_count || 0)
    }, {
      ...common, role: 'assistant', turn_id: `${activity.conversation_id}-T${activity.turns.length + 2}`, content: response.text,
      created_at: afterWriting.occurred_at, follow_up_to_turn_id: promptId,
      redaction_count: Number(response.response_redaction_count || 0), exchange_proof: response.exchange_proof
    });
    recordWorkspaceAction(activity, 'before_ai', {...beforeWriting, source_turn_id: promptId});
    recordWorkspaceAction(activity, 'after_ai', {...afterWriting, source_turn_id: activity.turns.at(-1).turn_id});
    activity.promptDraft = '';
    activity.chatRetry = false;
    activity.chatStatus = 'Reply received.';
    const workspaceStatus = $('#workspaceStatus' + id);
    if (workspaceStatus) workspaceStatus.textContent = '';
  } catch (error) {
    if (!signal.aborted) {
      activity.chatStatus = `${error.message} Your message is still here.`;
      activity.chatRetry = true;
    }
  } finally {
    clearTimeout(slow);
    activity.pending = '';
    if (!signal.aborted) renderAcademicChat(activity);
    updateConversationAudio();
  }
}

function reflectionMarkup(id) {
  const activity = state.activities[id - 1];
  const dilemma = id === 2 && state.status.activity2_dilemma;
  const questions = REFLECTIONS.map((question, index) => `<div class="reflection-field"><span aria-hidden="true">${index + 1}</span><div>
        <label for="reflect${id}-${index}">${html(question)}</label>
        <textarea id="reflect${id}-${index}" rows="2" maxlength="6000" required>${html(activity.reflections[index])}</textarea>
      </div></div>`).join('');
  return `<p>Answer briefly in your own words. Keep your responses about this fictional activity.</p>
    <form id="reflectionForm">
      ${dilemma ? `<div class="activity2-reflection-grid"><div class="activity2-question-card">${questions}</div>
        <aside class="activity2-reflection-progress" aria-label="Reflection progress">
          <strong id="activity2ReflectionCount" role="status"></strong>
          <progress id="activity2ReflectionProgress" max="4" value="0" aria-label="Questions answered"></progress>
          <p class="small-note">You’ll review your responses before finishing.</p>
        </aside></div>` : questions}
      ${check('check' + id, 'I confirm this activity record contains no identifiers, real assessed work, grades, feedback or confidential information.', activity.selfcheck)}
      <div class="action-row"><button type="submit" id="reflectDone${id}" class="button-main">${dilemma ? 'Continue to results →' : 'Continue'}</button>${button(dilemma ? 'Back to Maya' : 'Back to workspace', 'backWorkspace', 'button-secondary')}</div>
    </form>`;
}

function setupReflection(root, id) {
  const activity = state.activities[id - 1];
  const fields = REFLECTIONS.map((_, index) => $(`#reflect${id}-${index}`, root));
  const confirmed = $('#check' + id, root);
  const progress = $('#activity2ReflectionProgress', root);
  const save = () => {
    activity.reflections = fields.map((field) => field.value);
    activity.selfcheck = confirmed.checked;
    if (progress) {
      const count = activity.reflections.filter((answer) => answer.trim()).length;
      progress.value = count;
      const label = $('#activity2ReflectionCount', root);
      const text = `${count} of 4 answered`;
      if (label.textContent !== text) label.textContent = text;
    }
  };
  save();
  $('#reflectionForm', root).addEventListener('input', save);
  $('#backWorkspace', root).addEventListener('click', () => {
    save();
    mountScene(progress ? 'A2_DISCUSS' : `A${id}_WORK`);
  });
  $('#reflectionForm', root).addEventListener('submit', (event) => {
    event.preventDefault();
    save();
    activity.reflections = activity.reflections.map((value) => value.trim());
    if (activity.reflections.some((value) => !value)) return announce('Answer all four reflection questions.');
    if (activity.reflections.some((value) => IDENTIFIER.test(value))) return announce('Remove possible identifying information from your reflections.');
    if (!activity.selfcheck) return announce('Complete the privacy confirmation to continue.');
    if (activity.pending) return announce('Wait for the AI reply before continuing.');
    activity.completion_status = 'complete';
    if (id === 2) state.finalConsentOffered = false;
    mountScene(id === 1 ? 'BRIDGE' : state.fictionalSubmitted ? 'COMPLETE' : 'ENDING_LIBRARY');
  });
}

function approvedResearchPayload() {
  return {
    session_code: state.sessionCode, component2_consent: state.consent,
    draft_snapshot_consent: state.draftSnapshots,
    protocol_version: state.status.protocol_version || 'component2-protocol-v1.0-interface-adaptation-pending-pi-review',
    client_version: state.status.activity2_dilemma ? ACTIVITY2_DIALOGUE_CLIENT_VERSION : CLIENT_VERSION,
    activities: state.activities.map((activity) => ({
      id: activity.id, scenario: activity.scenario, conversation_id: activity.conversation_id,
      completion_status: activity.completion_status, decisions: activity.decisions, turns: activity.turns,
      workspace_actions: activity.workspaceActions,
      ...(activity.id === 2 && state.status.activity2_dilemma ? {
        dialogue_timing: {intro_at: activity.dialogueIntroAt, advice_at: activity.dialogueAdviceAt},
        dialogue: dialogueRecords(activity)
      } : {}),
      task_response: {text: activity.task_response, redaction_count: 0}, reflections: activity.reflections, selfcheck: activity.selfcheck
    }))
  };
}

function setupFinalConsent(root) {
  const dialog = $('#finalConsent', root);
  $('#closeStudy', root)?.addEventListener('click', () => {
    if (state.researchSave) leaveStudy();
    else dialog.showModal();
  });
  $('#closeFinalConsent', dialog).addEventListener('click', () => dialog.close());
  $('#leaveFinalConsent', dialog).addEventListener('click', () => {
    dialog.close();
    if (current === 'COMPLETE') leaveStudy();
  });
  $('#submitRecord', dialog).addEventListener('click', () => submitRecord(dialog));
  if (current === 'ENDING_LIBRARY' && !state.researchSave && !state.finalConsentOffered) {
    state.finalConsentOffered = true;
    dialog.showModal();
  }
}

function submitRecord(dialog) {
  if (state.researchSave) return;
  const status = $('#submitStatus', dialog);
  const confirmations = $('#finalPrivacyChecks', dialog);
  if (confirmations.querySelector('input:not(:checked)')) {
    status.textContent = 'Complete the three privacy confirmations to save your research responses.';
    return;
  }
  const body = JSON.stringify({...approvedResearchPayload(), final_privacy_confirmed: true});
  state.researchSave = {
    body, sessionCode: state.sessionCode, sheetsEnabled: state.status.google_sheets_sync_enabled,
    keepalive: new TextEncoder().encode(body).byteLength <= 64 * 1024, pending: false,
    message: RESEARCH_SAVE_PENDING
  };
  window.addEventListener('beforeunload', warnAboutPendingResearchSave);
  dialog.close();
  if (current === 'COMPLETE') mountScene('COMPLETE', {focus: false});
  else mountScene('ENDING_LIBRARY', {focus: false});
  saveResearchInBackground();
}

function displayResearchSave(message) {
  const save = state.researchSave;
  if (!save) return;
  if (message) save.message = message;
  const status = $('#researchSaveStatus') || $('#exitSummary');
  if (status) status.textContent = save.message;
  const retry = $('#retryResearchSave');
  if (retry) retry.hidden = save.pending || !save.body;
  const restart = $('#restartStory');
  if (restart) restart.disabled = save.pending;
}

async function saveResearchInBackground() {
  const save = state.researchSave;
  if (!save?.body || save.pending) return;
  save.pending = true;
  displayResearchSave(RESEARCH_SAVE_PENDING);
  try {
    try {
      await sendResearchRecord(save);
    } catch (error) {
      if (!error.cause?.retryable && error.name !== 'AbortError' && !(error instanceof TypeError)) throw error;
      displayResearchSave('The save is taking longer than expected. Retrying. Keep this tab open.');
      await new Promise((resolve) => setTimeout(resolve, 3000 + Math.random() * 2000));
      await sendResearchRecord(save);
    }
    save.body = '';
    window.removeEventListener('beforeunload', warnAboutPendingResearchSave);
    displayResearchSave('Your research record was saved.');
  } catch (error) {
    if (save.backupSaved) {
      window.removeEventListener('beforeunload', warnAboutPendingResearchSave);
      displayResearchSave('Your responses were saved in the study backup. The research team can recover them using the save reference below.');
    } else {
      displayResearchSave(`${error.name === 'AbortError' ? 'The research save timed out.' : error.message} Select Retry research save before closing this tab.`);
    }
  } finally {
    save.pending = false;
    displayResearchSave();
  }
}

async function sendResearchRecord(save) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90000);
  try {
    const response = await fetch('/api/submit', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: save.body, keepalive: save.keepalive, signal: controller.signal
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || result?.ok !== true || result.session_code !== save.sessionCode) {
      const retryable = response.status === 429 || response.status >= 500 || (response.ok && !result);
      throw new Error(result?.error || 'The research save could not be confirmed.', {cause: {retryable}});
    }
    if (result.google_sheets?.backup_saved === true) save.backupSaved = true;
    if ((save.sheetsEnabled || result.google_sheets?.enabled) &&
        (result.google_sheets?.synced !== true || result.google_sheets?.verified !== true)) {
      throw new Error('Your responses reached MASUL. The Google Sheets save is awaiting confirmation.', {cause: {retryable: true}});
    }
  } finally {
    clearTimeout(timeout);
  }
}

function warnAboutPendingResearchSave(event) {
  event.preventDefault();
  event.returnValue = true;
}

function requestExit() {
  $('#leaveDialog').showModal();
}

function leaveStudy() {
  if (state.researchSave) state.exitSummary = state.researchSave.message;
  else if (current === 'COMPLETE' || state.fictionalSubmitted) state.exitSummary = 'You left without sharing your research responses.';
  else state.exitSummary = 'Your draft was discarded. Nothing was submitted.';
  sessionScope.abort();
  sessionScope = new AbortController();
  state.activities = [newActivity(1), newActivity(2)];
  state.consent = false;
  state.draftSnapshots = false;
  state.fictionalSubmitted = false;
  state.maya = [];
  state.studyHelp = newChat();
  renderChat(studyHelpDialog, state.studyHelp);
  state.sessionCode = randomId();
  mountScene('LEFT');
}

$('#mayaHelp').addEventListener('click', () => {
  if (!$('#mayaGuide').hidden) return closeGuide(true);
  openGuide(current, true);
});
$('#dismissGuide').addEventListener('click', () => closeGuide(true));
bindChat(studyHelpDialog, () => state.studyHelp, sendStudyHelp);
$('#activityChatButton').addEventListener('click', () => {
  updateDemoView(studyHelpDialog);
  studyHelpDialog.showModal();
  renderChat(studyHelpDialog, state.studyHelp);
});

async function sendStudyHelp(chat) {
  const message = chat.promptDraft.trim();
  if (!message || chat.pending) return;
  const problem = chat.turns.length >= 80 ? 'This chat has reached its message limit.'
    : IDENTIFIER.test(message) ? 'Remove possible identifiers from your message.' : '';
  if (problem) {
    chat.chatStatus = problem;
    renderChat(studyHelpDialog, chat);
    return;
  }
  const signal = sessionScope.signal;
  chat.pending = message;
  chat.chatStatus = 'The assistant is working on your reply…';
  renderChat(studyHelpDialog, chat);
  updateConversationAudio();
  try {
    const request = await fetch('/api/help', {
      method: 'POST', headers: {'Content-Type': 'application/json'}, signal,
      body: JSON.stringify({message, history: chat.turns.slice(-16)})
    });
    const response = await request.json();
    if (signal.aborted) return;
    if (!request.ok || !response.text?.trim()) throw new Error(response.error || 'No reply was returned.');
    chat.turns.push({role: 'user', content: response.accepted_message}, {role: 'assistant', content: response.text});
    chat.promptDraft = '';
    chat.chatRetry = false;
    chat.chatStatus = '';
  } catch (error) {
    if (!signal.aborted) {
      chat.chatStatus = `${error.message} Your message is still here.`;
      chat.chatRetry = true;
    }
  } finally {
    chat.pending = '';
    if (!signal.aborted) renderChat(studyHelpDialog, chat);
    updateConversationAudio();
  }
}
$('#activity1GuideButton').addEventListener('click', () => openGuide('A1_WORK', true));
$('#activity1Guide').addEventListener('close', () => {
  if (current === 'A1_WORK' && !$('#activity1Guide').open) $('#mayaHelp').setAttribute('aria-expanded', 'false');
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('#mayaGuide').hidden && !document.querySelector('dialog[open]')) closeGuide(true);
});
$('#exitBtn').addEventListener('click', requestExit);
$('#confirmLeave').addEventListener('click', () => {
  $('#leaveDialog').close();
  leaveStudy();
});
function updateDemoView(root) {
  const chat = liveChatAvailable();
  root.querySelectorAll('[data-chat-ready]').forEach((element) => { element.hidden = !chat; });
  root.querySelectorAll('[data-chat-unavailable]').forEach((element) => { element.hidden = chat; });
  root.querySelectorAll('[data-activity2-record-notice]').forEach((notice) => { notice.hidden = !state.status.activity2_dilemma; });
}

function studyConnectionReady() {
  return Boolean(state.status.activity2_dilemma && state.status.protocol_version && liveChatAvailable() &&
    (!state.status.google_sheets_sync_enabled || state.status.google_sheets_readback_required));
}

function refreshStatus() {
  if (!statusRequest) {
    statusRequest = loadStudyStatus().finally(() => { statusRequest = null; });
  }
  return statusRequest;
}

async function loadStudyStatus() {
  const inviteFragment = location.hash.startsWith('#demo=') ? location.hash.slice(6) : null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 75000);
  let accessGranted = false;
  let connected = false;
  if (inviteFragment !== null) {
    history.replaceState(history.state, '', location.pathname + location.search);
    try {
      const invite = decodeURIComponent(inviteFragment);
      accessGranted = await activateDemoAccess(invite, controller.signal);
    } catch { /* The public preview is still available. */ }
  }
  try {
    const response = await fetch('/api/status', {cache: 'no-store', signal: controller.signal});
    if (!response.ok) throw new Error('Study status is unavailable.');
    const nextStatus = await response.json();
    if (!nextStatus.activity2_dilemma || !nextStatus.protocol_version) throw new Error('Study status is incomplete.');
    state.status = nextStatus;
    connected = true;
    $('#connectionStatus').textContent = publicPreview() ? 'Preview' : 'Demo';
    $('#footerMode').textContent = publicPreview() ? 'MASUL · Public preview' : 'MASUL · Synthetic demo';
    updateDemoView(document);
    if (!$('#mayaGuide').hidden) openGuide(current, false);
  } catch { /* The landing page remains available and entry can retry the connection. */ }
  finally { clearTimeout(timeout); }
  if (inviteFragment !== null && (!accessGranted || !state.status.demo_access)) announce('This private demo link could not be opened.');
  return connected;
}

async function activateDemoAccess(invite, signal) {
  const response = await fetch('/api/demo/access', {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({invite}),
    cache: 'no-store', signal
  });
  return response.ok;
}

$('#studyRules').innerHTML = rules();
mountScene('P00', {focus: false});
window.addEventListener('hashchange', async () => {
  await refreshStatus();
  if (location.hash.startsWith('#demo=')) await refreshStatus();
});
refreshStatus();
