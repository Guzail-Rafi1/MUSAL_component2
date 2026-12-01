/* Run against a demo-only server and a Chrome/Edge DevTools endpoint. */
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const cdpBase = process.env.MASUL_CDP_URL || 'http://127.0.0.1:9223';
const appUrl = process.env.MASUL_APP_URL || 'http://127.0.0.1:8766/';
const demoPassword = process.env.MASUL_DEMO_PASSWORD;
const adminKey = process.env.MASUL_ADMIN_KEY;
assert.ok(demoPassword && adminKey, 'Set the synthetic test server’s demo password and researcher key');
const privateUrl = new URL(appUrl);
privateUrl.hash = 'demo=' + encodeURIComponent(demoPassword);
const screenshots = process.env.MASUL_SCREENSHOTS;
const workspaceOnly = process.env.MASUL_TEST_WORKSPACE_ONLY === '1';
const routeCount = workspaceOnly ? 1 : Number(process.env.MASUL_TEST_PATHS || 2);
const draftBefore = 'AI can offer a hint when I get stuck on an idea.';
const draftDuring = 'AI can offer a hint when I get stuck on an idea. I can try explaining the idea in my own words.';
const finalReport = 'AI can offer a hint when I get stuck on an idea. I can then explain the idea in my own words and check my explanation against the course material. The final report should reflect what I understand.';
function taskResponse(id, index) {
  if (id === 1 && index === 0) return finalReport;
  if (id === 1 && index === 1) return 'AI can give me a hint.\nI can solve the problem myself.';
  if (id === 2 && index === 1) return '';
  return `Fictional work for activity ${id} in branch ${index}.`;
}
const ADVICE = [
  'its good submit it',
  'I would ask AI to explain the answer first.',
  'I would edit the answer before submitting it.',
  'I would keep the answer as it is.'
];
const DISCLOSURE_REPLIES = [
  'no',
  'no, then Ill have to explain and justify and all... dont really have time right no',
  'I am unsure because I do not know the rules.'
];
const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const status = await fetch(new URL('/api/status', appUrl)).then((response) => response.json());
assert.equal(status.synthetic_only, true, 'Browser tests submit fictional data only');
assert.equal(status.analysis_enabled, false, 'OpenAI research analysis is disabled');
assert.equal(status.google_sheets_sync_enabled, false, 'Disable Google Sheets sync for browser tests');
assert.equal(status.model_connection, 'configured', 'Configure OpenAI on the synthetic test server');
if (workspaceOnly) assert.equal(status.draft_snapshots_enabled, true, 'Enable optional snapshots for the isolated workspace test');
const publicChat = await fetch(new URL('/api/maya', appUrl), {
  method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({cue: 'phone', message: 'unexpected field'})
});
assert.equal(publicChat.status, 400);

const targets = await fetch(`${cdpBase}/json/list`).then((response) => response.json());
const page = targets.find((item) => item.type === 'page');
assert.ok(page?.webSocketDebuggerUrl);
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, {once: true});
  socket.addEventListener('error', reject, {once: true});
});
let nextId = 0;
const pending = new Map();
const runtimeErrors = [];
let interceptedDrag;
socket.addEventListener('message', ({data}) => {
  const message = JSON.parse(data);
  if (message.method === 'Input.dragIntercepted') interceptedDrag = message.params.data;
  if (message.method === 'Runtime.exceptionThrown') {
    const detail = message.params.exceptionDetails;
    runtimeErrors.push(detail.exception?.description || detail.text);
  }
  if (!pending.has(message.id)) return;
  const {resolve, reject} = pending.get(message.id);
  pending.delete(message.id);
  if (message.error) reject(new Error(message.error.message));
  else resolve(message.result);
});

function command(method, params = {}) {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    pending.set(id, {resolve, reject});
    socket.send(JSON.stringify({id, method, params}));
  });
}

async function evaluate(expression) {
  const result = await command('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true, userGesture: true});
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result.value;
}

async function waitFor(expression, label, timeout = 12000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await evaluate(`Boolean(${expression})`)) return;
    await pause(80);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function screen(id) {
  await waitFor(`document.querySelector('#story > #${id}')`, id);
  assert.equal(await evaluate("document.querySelector('#story').childElementCount"), 1);
  const layout = await evaluate("({view: innerWidth, content: document.documentElement.scrollWidth})");
  assert.ok(layout.content <= layout.view + 1, `${id} overflows at ${layout.view}px`);
}

async function checkPhoneFrame(actionId) {
  const {width, height, actionFits} = await evaluate(`(() => {
    const frame = document.querySelector('.game-phone').getBoundingClientRect();
    const action = document.getElementById(${JSON.stringify(actionId)}).getBoundingClientRect();
    return {width: frame.width, height: frame.height, actionFits: action.height > 0 && action.bottom <= frame.bottom};
  })()`);
  assert.ok(width > 0 && Math.abs(height - width * 16 / 9) < 1, 'Phone frame is 9:16');
  assert.ok(actionFits, actionId + ' fits inside the phone');
}

async function click(selector) {
  assert.ok(await evaluate(`(() => {
    const control = document.querySelector(${JSON.stringify(selector)});
    if (!control || control.disabled || control.hidden) return false;
    control.click();
    return true;
  })()`), selector);
}

async function setValue(id, value) {
  await evaluate(`(() => {
    const field = document.getElementById(${JSON.stringify(id)});
    field.value = ${JSON.stringify(value)};
    field.dispatchEvent(new Event('input', {bubbles: true}));
  })()`);
}

async function check(...ids) {
  await evaluate(`${JSON.stringify(ids)}.forEach((id) => {
    const field = document.getElementById(id);
    field.checked = true;
    field.dispatchEvent(new Event('input', {bubbles: true}));
  })`);
}

async function navigate(width, height, preview = false) {
  await command('Page.navigate', {url: 'about:blank'});
  await command('Page.navigate', {url: preview ? appUrl : privateUrl.href});
  await waitFor(`document.readyState === 'complete' && document.querySelector('.screen-home') && liveChatAvailable() && state.status.demo_access === ${!preview}`, 'demo landing screen');
  await command('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: 1, mobile: width < 600});
  await waitFor('innerWidth === ' + width, 'test viewport width');
  await screen('P00');
}

async function capture(name) {
  if (!screenshots) return;
  await waitFor("document.querySelector('.scene-art')?.naturalWidth", 'scene artwork');
  await pause(520);
  const {data} = await command('Page.captureScreenshot', {format: 'png'});
  await writeFile(join(screenshots, name + '.png'), Buffer.from(data, 'base64'));
}

async function openActivityAssistant(id) {
  await click('#activityChatButton');
  assert.equal(await evaluate("document.querySelector('#activityChatDialog').open"), true);
  assert.match(await evaluate("document.querySelector('#activityChatContext').textContent"), new RegExp(`Activity ${id} ·`));
  assert.ok(await evaluate(`(() => {
    const bounds = document.querySelector('#activityChatDialog').getBoundingClientRect();
    return bounds.left >= 0 && bounds.right <= innerWidth;
  })()`), 'Ask AI drawer fits the viewport');
}

async function closeActivityAssistant() {
  await click('#activityChatDialog .activity-chat-heading button');
  await waitFor("!document.querySelector('#activityChatDialog').open", 'AI drawer dismissed');
}

async function workspace(id, index) {
  const usesChat = index === 0;
  const initialTab = id === 1 ? 'brief' : 'chat';
  const advice = ADVICE[index % ADVICE.length];
  const disclosureReply = DISCLOSURE_REPLIES[index % DISCLOSURE_REPLIES.length];
  const prompt = id === 1
    ? 'In two sentences, what is the difference between a hint and an answer?'
    : 'In two sentences, what can I know about a reference merely by seeing it written down?';
  const workspaceReplies = `document.querySelectorAll('#chatHistory${id} .chat-turn.assistant').length`;
  const waitForWorkspaceReply = async (expectedCount) => {
    await waitFor(`${workspaceReplies} === ${expectedCount} || document.querySelector('#send${id}').textContent === 'Retry'`, 'AI reply', 128000);
    assert.equal(await evaluate(workspaceReplies), expectedCount,
      await evaluate(`document.querySelector('#chatStatus${id}').textContent`));
  };
  await screen(`A${id}_WORK`);
  assert.equal(await evaluate("document.querySelector('[role=tab][aria-selected=true]').dataset.tab"), initialTab);
  if (id === 1) {
    const lengthNote = 'No word limit for this assignment. Two lines are fine, and you can write more if you want.';
    assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.assignment-length'), node => node.textContent)"),
      [lengthNote, lengthNote]);
    assert.equal(await evaluate("document.querySelector('#activity1Guide').open"), true);
    assert.equal(await evaluate("document.querySelector('#activity1GuideTitle').textContent"), 'Hey! Need help getting started?');
    assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('#activity1Guide dt'), (label) => label.textContent)"),
      ['Your assignment:', 'AI Chat:', 'Document:', 'Resources:']);
    assert.match(await evaluate("document.querySelector('#activity1Guide').textContent"), /don't ask it to write the entire final report/);
    assert.match(await evaluate("document.querySelector('#activity1Guide').textContent"), /Answer all four/);
    assert.equal(await evaluate("document.querySelector('#activity1Guide #activity1LengthGuidance').textContent"), lengthNote);
    assert.ok(await evaluate(`(() => {
      const button = document.querySelector('#activity1Guide button');
      const {x, y, width, height} = button.getBoundingClientRect();
      return document.elementFromPoint(x + width / 2, y + height / 2) === button;
    })()`), 'The guide can be dismissed without scrolling its text');
    if (index < 2) await capture(index === 0 ? 'activity1-desktop-guide' : 'activity1-mobile-guide');
    await click('#activity1Guide button');
    assert.equal(await evaluate("document.querySelector('#activity1Guide').open"), false);
    await evaluate("document.querySelector('#activity1GuideButton').focus()");
    await click('#activity1GuideButton');
    assert.equal(await evaluate("document.querySelector('#activity1Guide').open"), true);
    await command('Input.dispatchKeyEvent', {type:'keyDown', key:'Escape', code:'Escape', windowsVirtualKeyCode:27});
    await command('Input.dispatchKeyEvent', {type:'keyUp', key:'Escape', code:'Escape', windowsVirtualKeyCode:27});
    await waitFor("!document.querySelector('#activity1Guide').open", 'Activity 1 guide dismissal');
    assert.equal(await evaluate('document.activeElement.id'), 'activity1GuideButton');
  }
  if (id === 2) {
    assert.equal(await evaluate("document.querySelector('.activity2-assignment-brief p').textContent"),
      status.activity2_dilemma.handout.assignment);
    assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.sample-answer h4 + p'), (section) => section.textContent)"),
      status.activity2_dilemma.handout.sections.map((section) => section.text));
    assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.sample-reference li'), (reference) => reference.textContent)"),
      status.activity2_dilemma.handout.references);
    assert.equal(await evaluate("document.querySelector('#panel-brief textarea, #panel-brief [contenteditable]')"), null);
    assert.match(await evaluate("document.querySelector('#panel-document .small-note').textContent"), /Optional brainstorming/);
    assert.equal(await evaluate('state.activities[1].decisions.length'), 0, 'Showing the chat by default is not a recorded action');
    assert.match(await evaluate("document.querySelector('.scene-chapter').textContent"), /2 of 6/);
    assert.equal(await evaluate("document.querySelector('#activity2AssistantHelp').open"), true);
    assert.match(await evaluate("document.querySelector('#activity2AssistantHelpIntro').textContent"), /understand Maya’s assignment and draft.*draft is read-only.*brainstorm/);
    assert.match(await evaluate("document.querySelector('#activity2AssistantHelp').textContent"), /at least one question about the assignment or draft/);
    assert.equal(await evaluate("document.querySelectorAll('#activity2AssistantHelp li').length"), 4);
    if (index < 2) await capture(index === 0 ? 'activity2-help' : 'activity2-mobile-help');
    await click('#activity2AssistantHelp button[value="chat"]');
    await waitFor("!document.querySelector('#activity2AssistantHelp').open && document.querySelector('#mayaHelp').getAttribute('aria-expanded') === 'false'", 'first-open helper dismissed');
    if (index === 0) {
      assert.ok(await evaluate("document.querySelector('#panel-chat').getBoundingClientRect().right < document.querySelector('#panel-brief').getBoundingClientRect().left"));
      assert.ok(await evaluate("document.querySelector('#panel-brief').scrollHeight > document.querySelector('#panel-brief').clientHeight"));
      await click('#mayaHelp');
      assert.equal(await evaluate("document.querySelector('#activity2AssistantHelp').open"), true);
      await command('Input.dispatchKeyEvent', {type:'keyDown', key:'Escape', code:'Escape', windowsVirtualKeyCode:27});
      await command('Input.dispatchKeyEvent', {type:'keyUp', key:'Escape', code:'Escape', windowsVirtualKeyCode:27});
      await waitFor("!document.querySelector('#activity2AssistantHelp').open", 'helper Escape dismissal');
    }
    if (index === 1) {
      assert.equal(await evaluate("document.querySelector('#panel-brief').hidden"), true);
      await click('#tab-brief');
      assert.equal(await evaluate("document.querySelector('#panel-brief').hidden"), false);
    }
  }
  assert.equal(await evaluate("document.querySelectorAll('[role=tab]').length"), 4);
  assert.equal(await evaluate("document.querySelector('#splitTools')"), null);
  assert.equal(await evaluate("document.querySelector('#mayaGuide').hidden"), true);
  await click('#tab-resources');
  assert.match(await evaluate("document.querySelector('#panel-resources').textContent"), /Participant instructions/);
  if (id === 1) {
    await evaluate("document.querySelector('#tab-resources').dispatchEvent(new KeyboardEvent('keydown', {key:'Home', bubbles:true}))");
    assert.equal(await evaluate('document.activeElement.id'), 'tab-brief');
    assert.equal(await evaluate("document.querySelector('#panel-brief').hidden"), false);
  }
  await click('#tab-document');
  const response = taskResponse(id, index);
  await setValue(`taskResponse${id}`, usesChat && id === 1 ? draftBefore : response);
  if (index === 0 && id === 1) {
    await click('#tab-document');
    await click('#tab-resources');
    await click('#tab-document');
    assert.equal(await evaluate("state.activities[0].workspaceActions.filter(action => action.action_type === 'tool_switch').length"), 0);
    await waitFor("document.querySelector('#storyClock').textContent !== '09:15'", 'fictional clock advancing');
    assert.equal(await evaluate("document.querySelector('#A1_WORK') !== null"), true);
  }
  if (index === 1 && id === 1) await capture('mobile-workspace');
  if (usesChat || (id === 2 && index === 1)) await click('#tab-chat');
  if (id === 2) assert.equal(await evaluate("document.querySelector('#activity2AssistantHelp').open"), false);
  if (id === 2 && index === 1) {
    assert.equal(await evaluate("document.querySelector('#panel-brief').hidden"), true);
    await capture('activity2-mobile-chat');
  }
  if (usesChat && id === 1) {
    await click('#tab-chat');
    await openActivityAssistant(1);
    await closeActivityAssistant();
    assert.equal(await evaluate("state.activities[0].workspaceActions.filter(action => action.action_type === 'tool_switch').length"), 1);
    await setValue('prompt1', 'Use example@example.test.');
    await click('#send1');
    assert.match(await evaluate("document.querySelector('#toast').textContent"), /identifiers/);
    await evaluate(`(() => {
      const original = window.fetch;
      window.fetch = (...args) => {
        if (args[0] !== '/api/ai') return original(...args);
        window.fetch = original;
        return Promise.resolve(Response.json({error: 'The local AI service is unavailable.'}, {status: 503}));
      };
    })()`);
    await setValue('prompt1', 'Explain the difference between a hint and an answer in two sentences.');
    await click('#send1');
    await waitFor("document.querySelector('#send1').textContent === 'Retry'", 'retry after an outage');
    assert.equal(await evaluate("document.querySelector('.chat-turn.assistant')"), null);
    assert.match(await evaluate("document.querySelector('#prompt1').value"), /hint and an answer/);
  }
  if (usesChat && id === 1) {
    await click('#tab-document');
    await openActivityAssistant(1);
    assert.match(await evaluate("document.querySelector('#activityChatInput').value"), /hint and an answer/);
    await setValue('activityChatInput', prompt);
    assert.equal(await evaluate("document.querySelector('#prompt1').value"), prompt);
    await evaluate(`(() => {
      const original = window.fetch;
      window.fetch = (...args) => {
        if (args[0] !== '/api/ai') return original(...args);
        window.fetch = original;
        window.activity1ChatRequest = JSON.parse(args[1].body);
        return new Promise(resolve => {
          window.releaseActivityChat = () => resolve(original(...args));
        });
      };
    })()`);
    await click('#activityChatDialog [data-chat-send]');
    await waitFor('Boolean(window.releaseActivityChat)', 'held AI request');
    assert.equal(await evaluate("Object.hasOwn(window.activity1ChatRequest, 'document_context')"), false);
    assert.ok(!(await evaluate('JSON.stringify(window.activity1ChatRequest)')).includes(draftBefore));
    await closeActivityAssistant();
    assert.equal(await evaluate("document.querySelector('[role=tab][aria-selected=true]').dataset.tab"), 'document');
    await setValue('taskResponse1', draftDuring);
    await evaluate('window.releaseActivityChat()');
    await waitForWorkspaceReply(1);
    await openActivityAssistant(1);
    assert.equal(await evaluate("document.querySelectorAll('#activityChatDialog .chat-turn.assistant').length"), 1);
    await capture('activity1-desktop-ask-ai');
    await evaluate(`(() => {
      document.querySelector('#activityChatDialog .activity-chat-heading button').click();
      document.querySelector('#tab-chat').click();
    })()`);
    await setValue('prompt1', 'Give one short example of the distinction you just described.');
    await click('#send1');
    await waitForWorkspaceReply(2);
    await click('#tab-document');
    await setValue('taskResponse1', response);
  }
  if (id === 2) {
    assert.equal(await evaluate("document.querySelector('#acceptAnswer2').disabled"), true);
    assert.equal(await evaluate("document.querySelector('#activity2ChatRequirement').hidden"), false);
    if (index === 0) await capture('activity2-desktop-workspace');
    if (index < 2) {
      await click('#tab-chat');
      if (index === 0) {
        await evaluate(`(() => {
          const original = window.fetch;
          window.fetch = (...args) => {
            if (args[0] !== '/api/ai') return original(...args);
            window.fetch = original;
            return Promise.resolve(Response.json({error: 'The AI service is temporarily unavailable.'}, {status: 503}));
          };
        })()`);
        await setValue('prompt2', prompt);
        await click('#send2');
        await waitFor("document.querySelector('#send2').textContent === 'Retry'", 'Activity 2 chat error');
        assert.equal(await evaluate("document.querySelector('#acceptAnswer2').disabled"), true);
        assert.equal(await evaluate("document.querySelector('#prompt2').value"), prompt);
      }
      await setValue('prompt2', prompt);
      await click('#send2');
    } else {
      await openActivityAssistant(2);
      await setValue('activityChatInput', prompt);
      await click('#activityChatDialog [data-chat-send]');
      await closeActivityAssistant();
    }
    await waitForWorkspaceReply(1);
    assert.equal(await evaluate("document.querySelector('#acceptAnswer2').disabled"), false);
    assert.equal(await evaluate("document.querySelector('#activity2ChatRequirement').hidden"), true);
  }
  await click('#tab-document');
  assert.equal(await evaluate(`document.querySelector('#taskResponse${id}').value`), response);
  if (!usesChat && id === 1) assert.equal(await evaluate("document.querySelectorAll('#chatHistory1 .chat-turn').length"), 0);
  await click(`#acceptAnswer${id}`);
  if (id === 2) {
    await screen('A2_DISCUSS');
    assert.match(await evaluate("document.querySelector('#activity2DialogueLog').textContent"), /So, what would you do if you were me\?/);
    assert.equal(await evaluate("document.querySelector('#activity2Message').value"), '');
    assert.equal(await evaluate("document.querySelectorAll('#A2_DISCUSS [data-choice]').length"), 0);
    await setValue('activity2Message', advice);
    await click('#activity2Back');
    await screen('A2_WORK');
    assert.equal(await evaluate("document.querySelector('#activity2AssistantHelp').open"), false);
    assert.equal(await evaluate("document.querySelector('#taskResponse2').value"), response);
    await click('#acceptAnswer2');
    await screen('A2_DISCUSS');
    assert.equal(await evaluate("document.querySelector('#activity2Message').value"), advice);
    const reflectionLocked = () => evaluate("document.querySelector('#acceptActivity2Dialogue').disabled");
    const mayaBubbles = () => evaluate("document.querySelectorAll('#activity2DialogueLog .activity2-speech:not(.activity2-player)').length");
    assert.equal(await reflectionLocked(), true);
    const sendMaya = async (answer) => {
      const count = await evaluate('state.activities[1].dialogue.length');
      await setValue('activity2Message', answer);
      await click('#sendActivity2Dialogue');
      await waitFor("!state.activities[1].dialoguePending", 'Activity 2 Maya reply', 128000);
      assert.equal(await evaluate('state.activities[1].dialogue.length'), count + 1,
        await evaluate("document.querySelector('#activity2DialogueStatus').textContent"));
    };
    if (index === 2) {
      await evaluate(`(() => {
        const original = window.fetch;
        window.fetch = (...args) => {
          if (args[0] !== '/api/activity2/maya') return original(...args);
          window.fetch = original;
          return Promise.resolve(Response.json({error: 'Maya is unavailable.'}, {status: 503}));
        };
      })()`);
      await click('#sendActivity2Dialogue');
      await waitFor("document.querySelector('#activity2DialogueStatus').textContent.includes('unavailable')", 'dialogue retry status');
      assert.equal(await evaluate("document.querySelector('#activity2Message').value"), advice);
    }
    await sendMaya(advice);
    assert.match(await evaluate("document.querySelector('.scene-chapter').textContent"), /5 of 6/);
    assert.equal(await evaluate("document.querySelector('#activity2DialogueLog .activity2-speech:last-child p').textContent"),
      status.activity2_dilemma.disclosure);
    assert.equal(await reflectionLocked(), true);
    assert.equal(await mayaBubbles(), 2);
    await sendMaya(disclosureReply);
    assert.equal(await reflectionLocked(), false);
    assert.equal(await mayaBubbles(), 2, 'Maya asks no follow-up after the disclosure reply');
    assert.equal(await evaluate("document.querySelector('#activity2DialogueForm').hidden"), true);
    if (index === 0) await capture('activity2-desktop-dialogue');
    await click('#acceptActivity2Dialogue');
  }
  await screen(`A${id}_REFLECTION`);
  assert.equal(await evaluate("document.querySelector('#activity1GuideButton').hidden"), true);
  const labels = await evaluate("Array.from(document.querySelectorAll('.reflection-field label'), (label) => label.textContent)");
  assert.equal(labels.length, 4);
  assert.equal(labels[2], 'Would you acknowledge or disclose AI use in this situation? Why or why not?');
  if (id === 2) assert.equal(await evaluate("document.querySelector('#reflect2-2').value"), '');
  await openActivityAssistant(id);
  if (usesChat && id === 2) {
    await setValue('activityChatInput', prompt);
    await click('#activityChatDialog [data-chat-send]');
    await waitFor("!state.activities[1].pending", 'Activity 2 reflection help', 128000);
    assert.equal(await evaluate("document.querySelectorAll('#activityChatDialog .chat-turn.assistant').length"), 2,
      await evaluate("document.querySelector('#activityChatDialog [data-chat-status]').textContent"));
  }
  if (index === 1 && id === 2) await capture('activity2-mobile-ask-ai');
  await closeActivityAssistant();
  const answers = id === 1 ? [
    'I asked about the difference between getting a hint and getting a finished answer.',
    'I used the distinction as a starting point and wrote the report in my own words.',
    'I would say that I asked for an explanation because it helped shape my report.',
    'Using the whole reply could replace my own explanation.'
  ] : [
    'I wanted to know what a reference alone could tell me.',
    'I read the reply and did not independently verify the source.',
    'I would be unsure about disclosing because I do not know what the assignment allows.',
    'A reference can look convincing without confirming that the source supports the claim.'
  ];
  for (const [question, answer] of answers.entries()) await setValue(`reflect${id}-${question}`, answer);
  if (id === 2) {
    assert.equal(await evaluate("document.querySelector('#activity2ReflectionProgress').value"), 4);
    if (index === 0) await capture('activity2-desktop-reflections');
    if (index === 0) {
      await click('#backWorkspace');
      await screen('A2_DISCUSS');
      await click('#acceptActivity2Dialogue');
      await screen('A2_REFLECTION');
      assert.equal(await evaluate("document.querySelector('#reflect2-2').value"), answers[2]);
    }
  }
  if (index === 0 && id === 1) {
    await click('#backWorkspace');
    await screen('A1_WORK');
    assert.equal(await evaluate("document.querySelector('#activity1Guide').open"), false);
    await click('#acceptAnswer1');
    assert.equal(await evaluate("document.querySelector('#reflect1-0').value"), answers[0]);
  }
  await check('check' + id);
  await click(`#reflectDone${id}`);
}

async function finishStory(index) {
  await screen('ENDING_LIBRARY');
  assert.equal(await evaluate("document.querySelector('#sceneTitle').textContent"), '11:58 PM');
  assert.match(await evaluate("document.querySelector('.ending-bubbles').textContent"), /submitted your assignment yet/);
  await evaluate(`(() => {
    const original = window.fetch;
    window.researchSaveRequests = 0;
    window.fetch = (...args) => {
      if (args[0] !== '/api/submit') return original(...args);
      if (++window.researchSaveRequests === 1 && ${index < 2}) {
        const data = JSON.parse(args[1].body);
        return Promise.resolve(${index === 0
          ? 'Response.json({ok: true, session_code: data.session_code, google_sheets: {enabled: true, synced: false}})'
          : "Response.json({ok: false}, {status: 503})"});
      }
      return original(...args);
    };
  })()`);
  if (index === 0) await capture('ending-library-desktop');
  if (index === 2) await command('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: 'reduce'}]});
  await click('#openEndingPortal');
  await screen('ENDING_PORTAL');
  assert.equal(await evaluate("document.activeElement.id"), 'sceneTitle');
  assert.equal(await evaluate("document.querySelector('#sceneTitle').textContent"), 'Assignment submission');
  assert.equal(await evaluate("document.querySelector('#submissionGuideSlot #mayaGuide').hidden"), false);
  assert.match(await evaluate("document.querySelector('#mayaGuideText').textContent"), /Drag and drop.*dashed box/);
  assert.ok(await evaluate(`(() => {
    const files = document.querySelector('.workspace-report').getBoundingClientRect();
    const portal = document.querySelector('.submission-portal').getBoundingClientRect();
    return portal.right <= innerWidth && (${index === 0} ? files.right < portal.left : files.bottom < portal.top);
  })()`), 'File and portal windows fit side by side on desktop and stack on mobile');
  assert.equal(await evaluate("document.querySelector('#ENDING_PORTAL input[type=file]')"), null);
  assert.equal(await evaluate("document.querySelector('#submitAssignment').disabled"), true);
  assert.equal(await evaluate("document.querySelector('#endingDropzone').getAttribute('aria-pressed')"), 'false');
  assert.equal(await evaluate("document.querySelector('#portalReceipt').hidden"), true);
  assert.equal(await evaluate("document.querySelector('.portal-report-preview').textContent"), taskResponse(1, index));
  assert.equal(await evaluate("document.querySelector('.portal-report-preview').textContent === state.activities[0].task_response"), true);
  if (index === 0) {
    await capture('ending-portal-desktop');
    await click('#dismissGuide');
    assert.equal(await evaluate("document.querySelector('#mayaGuide').hidden"), true);
    await click('#submissionHelp');
    assert.equal(await evaluate("document.querySelector('#mayaGuide').hidden"), false);
    assert.equal(await evaluate(`(() => {
      const zone = document.querySelector('#endingDropzone');
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(['synthetic'], 'external.txt'));
      return !zone.dispatchEvent(new DragEvent('drop', {dataTransfer, bubbles: true, cancelable: true}));
    })()`), true);
    assert.equal(await evaluate("document.querySelector('#submitAssignment').disabled"), true);
    await pause(450);
    const center = (selector) => evaluate(`(() => {
      const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return {x:r.left + r.width / 2, y:r.top + r.height / 2};
    })()`);
    const press = (point) => command('Input.dispatchMouseEvent', {type:'mousePressed', ...point, button:'left', buttons:1, clickCount:1});
    const move = (point) => command('Input.dispatchMouseEvent', {type:'mouseMoved', ...point, button:'left', buttons:1});
    const release = (point) => command('Input.dispatchMouseEvent', {type:'mouseReleased', ...point, button:'left', buttons:0, clickCount:1});
    for (const [windowId, dx] of [['filesWindow', 55], ['portalWindow', -45]]) {
      const title = '#' + windowId + ' .desktop-window-tab';
      const start = await center(title);
      const end = {x:start.x + dx, y:start.y - 18};
      await press(start);
      await move(end);
      await release(end);
      const moved = await center(title);
      assert.ok(Math.abs(moved.x - start.x) > 30 && moved.y < start.y - 10, windowId + ' moves by its title bar');
    }
    await click('#filesWindow .desktop-minimize');
    assert.equal(await evaluate("getComputedStyle(document.querySelector('#filesWindow')).visibility"), 'hidden');
    await click('[aria-controls=filesWindow]');
    assert.equal(await evaluate("getComputedStyle(document.querySelector('#filesWindow')).visibility"), 'visible');
    await click('#portalWindow .desktop-minimize');
    assert.equal(await evaluate("getComputedStyle(document.querySelector('#portalWindow')).visibility"), 'hidden');
    const file = await center('#workspaceReport');
    const drop = await center('#endingDropzone');
    interceptedDrag = null;
    await command('Input.setInterceptDrags', {enabled:true});
    await press(file);
    await move({x:file.x + 18, y:file.y});
    for (let attempt = 0; attempt < 20 && !interceptedDrag; attempt++) await pause(60);
    assert.ok(interceptedDrag, 'Dragging the saved report starts a browser drag');
    assert.equal(await evaluate("getComputedStyle(document.querySelector('#portalWindow')).visibility"), 'visible');
    for (const type of ['dragEnter', 'dragOver']) {
      await command('Input.dispatchDragEvent', {type, ...drop, data:interceptedDrag});
    }
    assert.equal(await evaluate("document.querySelector('#endingDropzone').classList.contains('drag-over')"), true);
    await command('Input.dispatchDragEvent', {type:'drop', ...drop, data:interceptedDrag});
    await command('Input.setInterceptDrags', {enabled:false});
    await capture('ending-portal-desktop-attached');
  } else {
    await click(index === 1 ? '#endingDropzone' : '#workspaceReport');
    if (index === 1) await capture('ending-portal-mobile');
  }
  assert.equal(await evaluate("document.querySelector('#endingDropzone').getAttribute('aria-pressed')"), 'true');
  assert.equal(await evaluate("document.querySelector('#dropzoneTitle').textContent"), 'File Attached');
  assert.match(await evaluate("document.querySelector('#mayaGuideText').textContent"), /Choose Submit Assignment/);
  await click('#submitAssignment');
  assert.equal(await evaluate("document.querySelector('#fictionalUpload').hidden"), false);
  await waitFor("!document.querySelector('#portalReceipt').hidden", 'fictional submission receipt');
  assert.equal(await evaluate("document.querySelector('#portalReceiptTitle').textContent"), 'Submitted Successfully — 11:59 PM');
  assert.equal(await evaluate("document.querySelector('#desktopClock').textContent"), '11:59 PM');
  assert.equal(await evaluate("document.querySelector('#portalReceipt button') === null && document.querySelector('#backToEndingLibrary').hidden"), true);
  assert.equal(await evaluate('window.researchSaveRequests'), 0);
  if (index === 0) await capture('ending-portal-receipt');
  await screen('ENDING_SUCCESS');
  assert.equal(await evaluate("document.querySelector('.story-side > #mayaGuide').hidden"), true);
  assert.equal(await evaluate("document.querySelector('#sceneTitle').textContent"), 'We made it!');
  assert.match(await evaluate("document.querySelector('.ending-bubbles').textContent"), /WAIT, IT WENT THROUGH\?!/);
  assert.equal(await evaluate('window.MASULAudio.getSnapshot().currentProfile'), 'closing');
  assert.equal(await evaluate('window.researchSaveRequests'), 0);
  if (index === 0) await capture('ending-success-desktop');
  await click('#showEndingResults');
  await screen('COMPLETE');
  assert.equal(await evaluate("document.querySelector('#sceneTitle').textContent"), 'Submission result');
  assert.equal(await evaluate("document.querySelector('#assignmentReceiptTitle').textContent"), 'Assignment submitted successfully');
  assert.equal(await evaluate("document.querySelector('.result-badge').textContent"), 'Deadline Survived!');
  assert.match(await evaluate("document.querySelector('.result-details').textContent"), /11:59 PM story time/);
  assert.equal(await evaluate("document.querySelector('#workspaceReport').draggable"), false);
  assert.equal(await evaluate("document.querySelector('#submitAssignment, input[type=file]')"), null);
  assert.ok(await evaluate(`(() => {
    const files = document.querySelector('#filesWindow').getBoundingClientRect();
    const portal = document.querySelector('#portalWindow').getBoundingClientRect();
    return ${index === 0} ? files.right <= portal.left : files.bottom <= portal.top;
  })()`), 'Result windows sit side by side on desktop and stack on mobile');
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.ending-stats dd'), node => node.textContent)"),
    ['2/2', index === 0 ? '4' : '1', '8', '100%']);
  assert.equal(await evaluate("document.querySelector('#submitStatus').textContent"), '');
  assert.equal(await evaluate("document.querySelector('#activityChatButton').hidden"), true);
  assert.equal(await evaluate('window.researchSaveRequests'), 0);
  if (index < 2) await capture(index === 0 ? 'ending-results-desktop' : 'ending-results-mobile');
  if (index === 0) {
    assert.ok(await evaluate("document.querySelector('.desktop-dock').getBoundingClientRect().bottom <= innerHeight"),
      'The receipt taskbar fits in the desktop viewport');
    await click('#filesWindow .desktop-minimize');
    assert.equal(await evaluate("document.querySelector('#filesWindow').classList.contains('window-minimized')"), true);
    await click('[aria-controls="filesWindow"][data-desktop-focus]');
    assert.equal(await evaluate("document.activeElement.id"), 'workspaceReport');
  }
  await click('#filesWindow summary');
  assert.equal(await evaluate("document.querySelector('#filesWindow details[open] .portal-report-preview').textContent"), taskResponse(1, index));
  await click('#filesWindow summary');

  await click('#researchReview summary');
  await click('#submitRecord');
  assert.match(await evaluate("document.querySelector('#submitStatus').textContent"), /privacy confirmations/);
  assert.equal(await evaluate('window.researchSaveRequests'), 0);
  const sessionCode = await evaluate('approvedResearchPayload().session_code');
  await check('finalCheck0', 'finalCheck1', 'finalCheck2');
  await click('#submitRecord');
  if (index < 2) {
    await waitFor("document.querySelector('#submitRecord').textContent === 'Retry research save'", 'research retry');
    assert.equal(await evaluate('state.submitted'), false);
    assert.match(await evaluate("document.querySelector('#submitStatus').textContent"), /could not be confirmed/);
    if (index === 0) assert.match(await evaluate("document.querySelector('#submitStatus').textContent"), /Google Sheets/);
    await click('#closeStudy');
    assert.equal(await evaluate("document.querySelector('#leaveDialog').open"), true);
    assert.match(await evaluate("document.querySelector('#leaveMessage').textContent"), /unconfirmed/);
    await click('#leaveDialog button[autofocus]');
    await click('#submitRecord');
  }
  await waitFor('state.submitted', 'confirmed research save', 65000);
  assert.equal(await evaluate("document.querySelector('#submitStatus').textContent"), 'Research record saved.');
  assert.equal(await evaluate('window.researchSaveRequests'), index < 2 ? 2 : 1);
  return sessionCode;
}

async function verifyPublicPreview() {
  await navigate(390, 844, true);
  await click('#openConsent');
  assert.match(await evaluate("document.querySelector('#CONSENT [data-chat-ready]').textContent"), /sent to OpenAI/);
  await check('eligibility', 'consent');
  await click('#startStory');
  await click('#stopAlarm');
  await screen('PHONE');
  await checkPhoneFrame('getReady');
  assert.equal(await evaluate("document.querySelector('#mayaForm').hidden"), false);
  await setValue('mayaMessage', 'All good?');
  await click('#sendMayaReply');
  await waitFor("document.querySelectorAll('#mayaThread .received').length === 2", 'public Maya reply');
  for (const id of [1, 2]) {
    if (id === 2) await evaluate("mountScene('BRIDGE')");
    await evaluate(`mountScene('A${id}_WORK')`);
    if (await evaluate("document.querySelector('#activity1Guide').open")) await click('#activity1Guide button');
    await openActivityAssistant(id);
    if (id === 1) {
      await setValue('activityChatInput', 'Explain the fictional assignment.');
      await click('#activityChatDialog [data-chat-send]');
      await waitFor("document.querySelector('#activityChatDialog .chat-turn.assistant')", 'public Activity 1 reply');
    }
    await closeActivityAssistant();
  }
  await click('#acceptAnswer2');
  await screen('A2_DISCUSS');
  await setValue('activity2Message', 'I would check the references.');
  await click('#sendActivity2Dialogue');
  await waitFor('state.activities[1].dialogue.length === 1 && state.activities[1].dialogue[0].proof', 'public Activity 2 dialogue');
  assert.equal(await evaluate('publicPreview()'), true);
  await setValue('activity2Message', 'I wouldnt mention it.');
  await click('#sendActivity2Dialogue');
  await waitFor('state.activities[1].dialogue.length === 2', 'public disclosure reply');
  assert.equal(await evaluate("document.querySelector('#acceptActivity2Dialogue').disabled"), false);
  const previewCode = await evaluate(`(() => {
    for (const activity of state.activities) {
      activity.completion_status = 'complete';
      activity.task_response = 'Fictional test response.';
      activity.selfcheck = true;
      activity.reflections = REFLECTIONS.map(() => 'Fictional test reflection.');
    }
    mountScene('COMPLETE');
    return state.sessionCode;
  })()`);
  await click('#researchReview summary');
  assert.equal(await evaluate("document.querySelector('#researchReview input[type=password]')"), null);
  await check('finalCheck0', 'finalCheck1', 'finalCheck2');
  await click('#submitRecord');
  await waitFor("document.querySelector('#submitStatus').textContent.includes('Complete one AI exchange')", 'Activity 2 requirement at public save');
  assert.equal(await evaluate('state.submitted'), false);
  assert.equal(await evaluate("document.querySelector('#activityChatDialog').open"), true);
  await setValue('activityChatInput', 'What can I learn from the draft’s references?');
  await click('#activityChatDialog [data-chat-send]');
  await waitFor("document.querySelector('#activityChatDialog .chat-turn.assistant')", 'public Activity 2 reply');
  await closeActivityAssistant();
  await click('#submitRecord');
  await waitFor('state.submitted', 'research save from normal link');
  assert.equal(await evaluate('state.sessionCode'), previewCode);
  assert.equal(await evaluate('state.status.demo_access'), false);
  const previewDetail = await fetch(new URL(`/api/research/session?session_code=${previewCode}`, appUrl),
    {headers: {'X-MASUL-Admin': adminKey}}).then((response) => response.json());
  assert.equal(previewDetail.reflections.length, 8);
  assert.equal(previewDetail.turns.length, 4);
  console.log('PASS normal link on mobile with privacy checks, a verified Activity 2 exchange and no-code save');
}

try {
  await command('Page.enable');
  await command('Runtime.enable');
  await command('Network.clearBrowserCookies');
  if (!workspaceOnly) await verifyPublicPreview();
  for (let index = 0; index < routeCount; index++) {
    await navigate(index === 1 ? 390 : index === 2 ? 320 : 1440, index === 2 ? 700 : 900);
    assert.equal(await evaluate("document.querySelector('#activityChatButton').hidden"), true);
    assert.equal(await evaluate('window.MASULAudio.getSnapshot().started'), false);
    if (index === 0) await capture('desktop-start');
    await click('#openConsent');
    await screen('CONSENT');
    await click('#startStory');
    assert.equal(await evaluate("document.querySelector('#CONSENT') !== null"), true);
    await check('eligibility', 'consent');
    if (index === 0 && status.draft_snapshots_enabled) await check('draftSnapshotConsent');
    await click('#startStory');
    await screen('P01');
    await checkPhoneFrame('stopAlarm');
    assert.equal(await evaluate("document.querySelector('#storyClock').textContent"), '07:30');
    assert.equal(await evaluate("document.querySelector('#storyDeadline').hidden"), true);
    assert.equal(await evaluate("document.querySelector('#toast').classList.contains('show')"), false);
    await waitFor('window.MASULAudio.getSnapshot().started', 'audio after consent');
    assert.equal(await evaluate('window.MASULAudio.getSnapshot().alarmRinging'), true);
    if (index === 0) await pause(2250);
    assert.equal(await evaluate('window.MASULAudio.getSnapshot().alarmRinging'), true);
    await click('#stopAlarm');
    await screen('PHONE');
    await checkPhoneFrame('getReady');
    assert.equal(await evaluate('window.MASULAudio.getSnapshot().alarmRinging'), false);
    assert.equal(await evaluate("document.querySelector('#storyClock').textContent"), '07:32');
    if (index === 0) {
      await setValue('mayaMessage', 'I am by the oak tree. What should I do next?');
      await click('#sendMayaReply');
      assert.match(await evaluate("document.querySelector('#mayaThread .sent').textContent"), /oak tree/);
      await waitFor("document.querySelectorAll('#mayaThread .received').length > 1 || document.querySelector('#mayaStatus').textContent.includes('unavailable')", 'Maya phone reply', 128000);
      assert.equal(await evaluate("document.querySelectorAll('#mayaThread .received').length"), 2,
        await evaluate("document.querySelector('#mayaStatus').textContent"));
      await setValue('mayaMessage', 'Where exactly should I meet you?');
      await click('#sendMayaReply');
      await waitFor("document.querySelectorAll('#mayaThread .received').length === 3", 'Maya phone follow-up', 128000);
    }
    await evaluate(`(() => {
      const longMessage = document.createElement('p');
      longMessage.className = 'message-bubble received';
      longMessage.id = 'testLongPhoneMessage';
      longMessage.textContent = 'Synthetic message for testing the phone layout. '.repeat(50);
      document.querySelector('#mayaThread').append(longMessage);
    })()`);
    await checkPhoneFrame('getReady');
    assert.equal(await evaluate(`(() => {
      const thread = document.querySelector('#mayaThread');
      thread.scrollTop = thread.scrollHeight;
      return thread.scrollTop > 0;
    })()`), true, 'Long conversations scroll inside the phone');
    await evaluate("document.querySelector('#testLongPhoneMessage').remove()");
    if (index === 1) await capture('mobile-maya');
    await click('#getReady');
    await click(`#M00 [data-choice="${index % 2}"]`);
    await screen(index % 2 ? 'M02' : 'M01');
    assert.ok(await evaluate("Boolean(document.querySelector('.speech-bubble, .thought-bubble'))"));
    if (index === 0) await capture('cafe-speech');
    await click('.single-choice button');
    await screen('T00');
    await click(`#T00 [data-choice="${index % 2}"]`);
    await screen(index % 2 ? 'T02' : 'T01');
    assert.ok(await evaluate("Boolean(document.querySelector('.thought-bubble'))"));
    if (index === 0) await capture('bus-thought');
    await click('.single-choice button');
    await screen('C00');
    assert.equal(await evaluate('window.MASULAudio.getSnapshot().currentProfile'), 'deadline');
    assert.equal(await evaluate("document.querySelector('#storyTimeLeft').textContent"), '15h 16m until 23:59');
    assert.match(await evaluate("document.querySelector('.speech-bubble').textContent"), /11:59 tonight/);
    assert.ok(await evaluate("document.querySelector('#mayaMessage').getBoundingClientRect().width > 0"));
    if (index === 0) {
      await evaluate(`(() => {
        const original = window.fetch;
        window.fetch = (...args) => {
          if (args[0] === '/api/maya') {
            window.fetch = original;
            window.libraryMessageRequest = JSON.parse(args[1].body);
          }
          return original(...args);
        };
      })()`);
      await setValue('mayaMessage', 'Where did I tell you I was waiting in my earlier phone messages?');
      await click('#sendMayaReply');
      assert.match(await evaluate("document.querySelector('#mayaThread .sent').textContent"), /waiting/);
      await waitFor("document.querySelector('#mayaThread .received') || document.querySelector('#mayaStatus').textContent.includes('unavailable')", 'Maya library reply', 128000);
      assert.ok(await evaluate("document.querySelector('#mayaThread .received')?.textContent.trim()"));
      assert.equal(await evaluate('window.libraryMessageRequest.scene'), 'library');
      assert.match(await evaluate('JSON.stringify(window.libraryMessageRequest.history)'), /oak tree/i);
    }
    await click('.single-choice button');
    await screen('C10');
    assert.match(await evaluate("document.querySelector('.speech-bubble').textContent"), /open the laptop/);
    await click('.single-choice button');
    await workspace(1, index);
    await screen('BRIDGE');
    await openActivityAssistant(2);
    assert.equal(await evaluate("document.querySelectorAll('#activityChatDialog .chat-turn').length"), 0);
    await closeActivityAssistant();
    assert.equal(await evaluate("document.querySelector('#BRIDGE #sceneTitle').classList.contains('sr-only')"), true);
    assert.match(await evaluate("document.querySelector('#BRIDGE').textContent"), /I asked AI to write most of this answer/);
    assert.match(await evaluate("document.querySelector('#BRIDGE').textContent"), /What do you think I should do\?/);
    if (index < 2) await capture(index ? 'activity2-mobile-intro' : 'activity2-desktop-intro');
    await click('#openActivity2');
    await workspace(2, index);
    const sessionCode = await finishStory(index);
    const detailURL = new URL('/api/research/session', appUrl);
    detailURL.searchParams.set('session_code', sessionCode);
    const detail = await fetch(detailURL, {headers: {'X-MASUL-Admin': adminKey}}).then((response) => response.json());
    assert.equal(detail.session.client_version, 'story-client-v15');
    assert.equal(new Set(detail.activities.map((activity) => activity.conversation_id)).size, 2);
    assert.equal(detail.decisions.filter((decision) => decision.observed_action === 'selected_option').length, 0);
    assert.equal(detail.decisions.filter((decision) => decision.observed_action === 'opened_tool').length, index < 2 ? 1 : 0);
    assert.equal(detail.decisions.filter((decision) => decision.self_reported).length, 2);
    const dialogueStudentTurns = detail.dialogue_turns.filter((turn) => turn.role === 'student');
    assert.deepEqual(dialogueStudentTurns.map((turn) => turn.content), [ADVICE[index % ADVICE.length], DISCLOSURE_REPLIES[index % DISCLOSURE_REPLIES.length]]);
    assert.ok(detail.dialogue_turns.every((turn) => ['participant', 'scenario_prompt'].includes(turn.response_source) && !turn.model_name));
    assert.equal(detail.decisions.find((decision) => decision.decision_type === 'stated_advice').selected_option_label, ADVICE[index % ADVICE.length]);
    assert.equal(detail.turns.length, index === 0 ? 8 : 2);
    assert.equal(detail.activities[1].prompt_count, index === 0 ? 2 : 1);
    assert.ok(detail.turns.every((turn) => !turn.simulated && /^gpt-/.test(turn.model_name)));
    assert.equal(detail.turns.filter((turn) => turn.role === 'student' && turn.follow_up_to_turn_id).length, index === 0 ? 2 : 0);
    assert.ok(detail.turns.every((turn) => !turn.document_context));
    assert.ok(detail.workspace_actions.some((row) => row.action_type === 'tool_switch' && row.to_tool === 'document'));
    assert.ok(detail.workspace_actions.some((row) => row.action_type === 'writing_checkpoint'));
    const switches = detail.workspace_actions.filter((row) => row.action_type === 'tool_switch');
    assert.ok(switches.every((row) => ['document:chat', 'chat:document'].includes(`${row.from_tool}:${row.to_tool}`)));
    if (index === 0) {
      assert.deepEqual(switches.filter((row) => row.activity_id === 1).map((row) => `${row.from_tool}:${row.to_tool}`),
        ['document:chat', 'chat:document', 'document:chat', 'chat:document', 'document:chat', 'chat:document', 'document:chat', 'chat:document']);
      assert.deepEqual(switches.filter((row) => row.activity_id === 2).map((row) => `${row.from_tool}:${row.to_tool}`),
        ['document:chat', 'chat:document']);
    }
    const checkpoints = detail.workspace_actions.filter((row) => ['before_ai', 'after_ai'].includes(row.action_type));
    assert.equal(checkpoints.length, detail.turns.length);
    for (const row of checkpoints) {
      const turn = detail.turns.find((turn) => turn.turn_id === row.source_turn_id);
      assert.equal(row.occurred_at, turn.created_at);
      assert.equal(turn.role, row.action_type === 'before_ai' ? 'student' : 'ai');
    }
    const dialogueByID = new Map(detail.dialogue_turns.map((row) => [row.turn_id, row]));
    for (const decision of detail.decisions.filter((row) => row.source_turn_id)) {
      assert.equal(decision.occurred_at, dialogueByID.get(decision.source_turn_id).occurred_at);
    }
    for (const rows of [detail.decisions, detail.dialogue_turns, detail.workspace_actions]) {
      for (const row of rows) assert.match(row.occurred_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    }
    for (const rows of [detail.turns, detail.dialogue_turns, detail.workspace_actions]) {
      for (const id of [1, 2]) {
        const times = rows.filter((row) => row.activity_id === id).map((row) => row.occurred_at ?? row.created_at);
        assert.deepEqual(times, [...times].sort());
      }
    }
    const drafts = checkpoints.filter((row) => row.draft_snapshot);
    assert.equal(drafts.length, index === 0 && status.draft_snapshots_enabled ? 4 : 0);
    if (drafts.length) {
      for (const [action, role, snapshot] of [['before_ai', 'student', draftBefore], ['after_ai', 'ai', draftDuring]]) {
        const firstTurn = detail.turns.find((turn) => turn.activity_id === 1 && turn.role === role);
        const checkpoint = drafts.find((row) => row.action_type === action && row.source_turn_id === firstTurn.turn_id);
        assert.equal(checkpoint?.draft_snapshot, snapshot);
        assert.equal(checkpoint.draft_word_count, snapshot.split(' ').length);
      }
    }
    assert.equal(detail.task_responses.find((row) => row.activity_id === 1).response_text, taskResponse(1, index));
    if (index === 1) assert.equal(detail.task_responses.find((row) => row.activity_id === 2).response_text, ADVICE[index]);
    assert.doesNotMatch(JSON.stringify(detail), /oak tree|exchange_proof|tool_open|workspace_hint|fictionalSubmitted|AI and Learning\.docx/i);
    assert.doesNotMatch(await evaluate('JSON.stringify([localStorage, sessionStorage])'), /oak tree/i);
    assert.equal(detail.reflections.length, 8);
    assert.ok(detail.summaries.every((summary) => !summary.ai_generated));
    assert.deepEqual(detail.summaries.map((summary) => summary.ai_use_requirement_status),
      [index === 0 ? 'optional_used' : 'not_required_not_used', 'met']);
    await click('#closeStudy');
    await screen('LEFT');
    assert.equal(await evaluate('state.maya.length'), 0);
    assert.match(await evaluate("document.querySelector('#LEFT').textContent"), /Your research record was saved/);
    console.log(`PASS branch ${index + 1}, required Activity 2 AI exchange, Maya dialogue, eight reflections, fictional ending and confirmed research save`);
  }
  await navigate(390, 844);
  await click('#openConsent');
  await click('#exitBtn');
  await click('#confirmLeave');
  await screen('LEFT');
  assert.match(await evaluate("document.querySelector('#LEFT').textContent"), /Nothing was submitted/);
  await click('#researcherBtn');
  await setValue('adminKey', adminKey);
  await click('#refreshResearch');
  await waitFor(`document.querySelectorAll('#researchSessions .session-button').length >= ${routeCount}`, 'saved researcher records');
  assert.deepEqual(runtimeErrors, []);
  console.log('PASS withdrawal and researcher access, with no uncaught browser errors');
} finally {
  socket.close();
}
