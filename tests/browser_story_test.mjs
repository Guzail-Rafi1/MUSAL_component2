/* Dependency-free Chrome/Edge DevTools test. Start a browser with remote debugging first. */
import assert from 'node:assert/strict';

const cdpBase = process.env.MASUL_CDP_URL || 'http://127.0.0.1:9223';
const appUrl = process.env.MASUL_APP_URL || 'http://127.0.0.1:8766/';
const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

class CDP {
  constructor(url) {
    this.nextId = 1;
    this.pending = new Map();
    this.socket = new WebSocket(url);
  }
  async open() {
    await new Promise((resolve, reject) => {
      this.socket.addEventListener('open', resolve, {once: true});
      this.socket.addEventListener('error', reject, {once: true});
    });
    this.socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (!message.id || !this.pending.has(message.id)) return;
      const {resolve, reject} = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    });
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, {resolve, reject});
      this.socket.send(JSON.stringify({id, method, params}));
    });
  }
  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true, userGesture: true});
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'Browser evaluation failed');
    return result.result.value;
  }
  close() { this.socket.close(); }
}

async function waitFor(client, expression, description, timeout = 12000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await client.evaluate(`Boolean(${expression})`)) return;
    await delay(80);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

async function navigate(client) {
  await client.send('Page.navigate', {url: appUrl});
  await waitFor(client, "document.readyState === 'complete' && document.querySelector('#startStory')", 'invitation');
}

async function click(client, selector) {
  const clicked = await client.evaluate(`(() => { const element = document.querySelector(${JSON.stringify(selector)}); if (!element) return false; element.click(); return true; })()`);
  assert.ok(clicked, `missing ${selector}`);
}

async function clickChoice(client, sceneId, choiceIndex, nextId) {
  const selector = `#${sceneId} [data-choice="${choiceIndex}"]`;
  await waitFor(client, `document.querySelector(${JSON.stringify(selector)}) && !document.querySelector(${JSON.stringify(selector)}).disabled`, `${sceneId} choice ${choiceIndex}`);
  await click(client, selector);
  await waitFor(client, `document.getElementById(${JSON.stringify(nextId)})`, nextId);
}

async function expectProfile(client, expected) {
  const snapshot = await client.evaluate('window.MASULAudio.getSnapshot()');
  assert.equal(snapshot.currentProfile, expected);
  assert.equal(snapshot.started, true);
  assert.ok(snapshot.volume <= 0.18, `volume should remain quiet: ${snapshot.volume}`);
}

const readAudioRMS = `(() => {
  const analyser = window.testStoryAudioAnalyser;
  if (!analyser) return 0;
  const samples = new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(samples);
  return Math.sqrt(samples.reduce((sum, sample) => sum + sample ** 2, 0) / samples.length);
})()`;

async function completeWork(client, activityNumber, useAi = true) {
  await client.evaluate(`(() => {
    const input = document.getElementById('prompt${activityNumber}');
    input.value = 'Explain one neutral consideration for this fictional scenario.';
    input.dispatchEvent(new Event('input', {bubbles: true}));
    const task = document.getElementById('taskResponse${activityNumber}');
    task.value = 'A short fictional response written for branch testing only.';
    task.dispatchEvent(new Event('input', {bubbles: true}));
    const disclosure = document.getElementById('disclosureResponse${activityNumber}');
    if (disclosure) {
      disclosure.value = 'I would acknowledge the AI assistance and explain how it was used.';
      disclosure.dispatchEvent(new Event('input', {bubbles: true}));
    }
    if (${useAi}) document.getElementById('send${activityNumber}').click();
  })()`);
  if (useAi) await waitFor(client, `document.querySelector('#chatHistory${activityNumber} .chat-turn.assistant')`, `Activity ${activityNumber} response`, 70000);
  await click(client, `#acceptAnswer${activityNumber}`);
  await waitFor(client, `document.querySelector('#A${activityNumber}_WORK').classList.contains('chat-complete')`, `Activity ${activityNumber} choices`);
}

async function completeReflection(client, activityNumber, nextId) {
  await client.evaluate(`(() => {
    for (let index = 0; index < 4; index += 1) {
      const input = document.getElementById('reflect${activityNumber}-' + index);
      if (!input.value.trim()) input.value = 'Brief fictional reflection for complete branch testing.';
      input.dispatchEvent(new Event('input', {bubbles: true}));
    }
    const check = document.getElementById('check${activityNumber}');
    check.checked = true;
    check.dispatchEvent(new Event('change', {bubbles: true}));
    document.getElementById('reflectDone${activityNumber}').click();
  })()`);
  await waitFor(client, `document.getElementById(${JSON.stringify(nextId)})`, nextId);
}

async function replyToMaya(client) {
  await client.evaluate(`(() => {
    const input = document.getElementById('mayaReplyInput');
    input.value = 'On my way — I will meet you outside the library.';
    input.dispatchEvent(new Event('input', {bubbles: true}));
    document.getElementById('sendMayaReply').click();
  })()`);
  await waitFor(client, "document.querySelector('#P01 .phone-bubble-user') && !document.querySelector('#P01 [data-choice=\"0\"]').disabled", 'Maya reply and morning continuation');
}

const paths = [
  {name: 'coffee / start myself / ask AI questions / optional AI used', morning: 0, morningId: 'M01', approach1: 0, approach1Id: 'C01', approach2: 0, useAi2: true},
  {name: 'juice / use AI / check information / optional AI skipped', morning: 1, morningId: 'M02', approach1: 1, approach1Id: 'C02', approach2: 1, useAi2: false},
  {name: 'coffee / use AI / edit answer / optional AI used', morning: 0, morningId: 'M01', approach1: 1, approach1Id: 'C02', approach2: 2, useAi2: true},
  {name: 'juice / start myself / consider using / optional AI used', morning: 1, morningId: 'M02', approach1: 0, approach1Id: 'C01', approach2: 3, useAi2: true}
];

const targets = await fetch(`${cdpBase}/json/list`).then((response) => response.json());
const target = targets.find((item) => item.type === 'page');
assert.ok(target?.webSocketDebuggerUrl, 'No debuggable browser page found');
const client = new CDP(target.webSocketDebuggerUrl);
await client.open();
await client.send('Page.enable');
await client.send('Runtime.enable');
await client.send('Page.addScriptToEvaluateOnNewDocument', {source: `(() => {
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (target, ...args) {
    if (target === this.context.destination) {
      const analyser = this.context.createAnalyser();
      connect.call(this, analyser);
      window.testStoryAudioAnalyser = analyser;
    }
    return connect.call(this, target, ...args);
  };
})()`});

try {
  for (const path of paths) {
    await navigate(client);
    assert.equal(await client.evaluate('window.MASULAudio.getSnapshot().started'), false);
    await client.evaluate("document.getElementById('eligibility').checked = true; document.getElementById('consent').checked = true;");
    await click(client, '#startStory');
    await waitFor(client, "document.getElementById('P01')", 'P01');
    await delay(350);
    await expectProfile(client, 'morning');
    if (path === paths[0]) {
      await waitFor(client, `${readAudioRMS} > 0.008`, 'audible dawn score');
      assert.ok(await client.evaluate(`${readAudioRMS} < 0.14`), 'score stays quiet at the default level');
    }
    assert.match(await client.evaluate("document.querySelector('#mayaThread .phone-bubble').textContent"), /meet me outside the library/i);

    await replyToMaya(client);
    await clickChoice(client, 'P01', 0, 'M00');
    await clickChoice(client, 'M00', path.morning, path.morningId);
    await expectProfile(client, path.morningId === 'M01' ? 'cafe' : 'morning');
    if (path.morningId === 'M01') {
      assert.match(await client.evaluate("document.querySelector('#M01 .scene-visual').getAttribute('src')"), /barista-warning\.webp/);
      await waitFor(client, "document.querySelector('#M01 .scene-visual').complete && document.querySelector('#M01 .scene-visual').naturalWidth > 1000", 'barista artwork');
    }
    await clickChoice(client, path.morningId, 0, 'T01');
    if (path.morningId === 'M01') {
      assert.match(await client.evaluate("document.querySelector('#T01 .scene-visual').getAttribute('src')"), /bus-thinking\.webp/);
      await waitFor(client, "document.querySelector('#T01 .scene-visual').complete && document.querySelector('#T01 .scene-visual').naturalWidth > 1000", 'bus artwork');
    }
    await expectProfile(client, 'campus');
    await clickChoice(client, 'T01', 0, 'C00');
    await expectProfile(client, 'deadline');
    assert.match(await client.evaluate("document.querySelector('#C00 .scene-visual').getAttribute('src')"), /maya-deadline\.webp/);
    await waitFor(client, "document.querySelector('#C00 .scene-visual').complete && document.querySelector('#C00 .scene-visual').naturalWidth > 1000", 'Maya deadline artwork');
    const deadlineLayout = await client.evaluate(`(() => {
      const scene = document.getElementById('C00');
      const firstParagraph = scene.querySelector('.scene-copy > .story-description p');
      const dialogue = scene.querySelector('.cinematic-dialogue');
      const followUp = scene.querySelector('.post-dialogue');
      const maya = dialogue.querySelector('p:first-child').getBoundingClientRect();
      const player = dialogue.querySelector('.dialogue-player').getBoundingClientRect();
      return {
        firstBeforeDialogue: Boolean(firstParagraph.compareDocumentPosition(dialogue) & Node.DOCUMENT_POSITION_FOLLOWING),
        dialogueBeforeFollowUp: Boolean(dialogue.compareDocumentPosition(followUp) & Node.DOCUMENT_POSITION_FOLLOWING),
        dialogueLeftAligned: Math.abs(maya.left - player.left) <= 1
      };
    })()`);
    assert.equal(deadlineLayout.firstBeforeDialogue, true);
    assert.equal(deadlineLayout.dialogueBeforeFollowUp, true);
    assert.equal(deadlineLayout.dialogueLeftAligned, true);
    await clickChoice(client, 'C00', 0, 'C10');
    await expectProfile(client, 'library');
    assert.equal(await client.evaluate("document.querySelectorAll('#C10 [data-choice]').length"), 2);
    await clickChoice(client, 'C10', path.approach1, path.approach1Id);
    await expectProfile(client, 'assignment');
    await clickChoice(client, path.approach1Id, 0, 'A1_INTRO');
    await expectProfile(client, 'assignment');
    await clickChoice(client, 'A1_INTRO', 0, 'A1_WORK');
    assert.match(await client.evaluate("document.getElementById('workspaceClock1').textContent"), /^\d{2}:\d{2}$/);
    assert.equal(await client.evaluate("document.querySelectorAll('#A1_WORK [data-choice]').length"), 0, 'Activity 1 should not show output-handling cards');
    await expectProfile(client, 'assignment');
    if (path === paths[0]) {
      await delay(1600);
      assert.ok(await client.evaluate(`${readAudioRMS} < 0.003`), 'only a quiet room tone remains during study');
    }
    await completeWork(client, 1);
    await waitFor(client, "document.getElementById('A1_REFLECTION')", 'direct Activity 1 reflection');
    await completeReflection(client, 1, 'BRIDGE');
    await expectProfile(client, 'night');

    await clickChoice(client, 'BRIDGE', 0, 'A2_INTRO');
    await expectProfile(client, 'assignment');
    assert.equal(await client.evaluate("document.querySelectorAll('#A2_INTRO [data-choice]').length"), 4);
    assert.match(await client.evaluate("document.querySelector('#A2_INTRO .ai-generated-assignment').textContent"), /completed assignment[\s\S]*AI-generated answer[\s\S]*UNVERIFIED/i);
    await clickChoice(client, 'A2_INTRO', path.approach2, 'A2_WORK');
    await expectProfile(client, 'assignment');
    assert.equal(await client.evaluate("document.querySelectorAll('#A2_WORK [data-choice]').length"), 0, 'Activity 2 should not show redundant output-handling cards');
    await completeWork(client, 2, path.useAi2);
    await waitFor(client, "document.getElementById('A2_REFLECTION')", 'direct Activity 2 reflection');
    assert.equal(await client.evaluate("document.getElementById('reflect2-2').value"), 'I would acknowledge the AI assistance and explain how it was used.');
    await completeReflection(client, 2, 'END_CARD');
    await expectProfile(client, 'assignment');

    const protocolCount = await client.evaluate("document.querySelectorAll('.fixed-protocol').length");
    assert.equal(protocolCount, 2, 'each fixed scenario should appear exactly once');
    await click(client, '#submitRecord');
    try {
      await waitFor(client, "document.getElementById('COMPLETE')", 'submission completion');
    } catch (error) {
      const status = await client.evaluate("document.getElementById('submitStatus')?.textContent || 'No submission status shown'");
      throw new Error(`${error.message}: ${status}`);
    }
    await expectProfile(client, 'closing');
    console.log(`PASS ${path.name} → END_CARD`);
  }

  await navigate(client);
  const homepageAssignment = await client.evaluate(`(() => ({
    text: document.getElementById('activity1Assignment')?.textContent || '',
    linkCount: document.querySelectorAll('a[href="#activity1Assignment"]').length
  }))()`);
  assert.match(homepageAssignment.text, /Write a short fictional report explaining how AI could support learning/);
  assert.match(homepageAssignment.text, /Do not start yet[\s\S]*Moving forward, you will complete this assignment during Activity 1/);
  await client.evaluate("document.getElementById('eligibility').checked = true; document.getElementById('consent').checked = true;");
  await click(client, '#startStory');
  await replyToMaya(client);
  await clickChoice(client, 'P01', 0, 'M00');
  await clickChoice(client, 'M00', 0, 'M01');
  await clickChoice(client, 'M01', 0, 'T01');
  await clickChoice(client, 'T01', 0, 'C00');
  await clickChoice(client, 'C00', 0, 'C10');
  await clickChoice(client, 'C10', 0, 'C01');
  const independentCta = await client.evaluate("document.querySelector('#C01 [data-choice=\"0\"] strong').textContent");
  assert.equal(independentCta, 'Start my report');
  assert.equal(await client.evaluate("document.querySelector('#C01 a[href=\"#activity1Assignment\"]')?.textContent"), 'Return to the assignment on the homepage');
  await clickChoice(client, 'C01', 0, 'A1_INTRO');
  assert.ok(await client.evaluate("document.querySelectorAll('#A1_INTRO a[href=\"#activity1Assignment\"]').length === 1"));
  await clickChoice(client, 'A1_INTRO', 0, 'A1_WORK');
  await client.evaluate(`(() => {
    const task = document.getElementById('taskResponse1');
    task.value = 'My independent fictional report draft remains saved while I inspect both workspace panels.';
    task.dispatchEvent(new Event('input', {bubbles: true}));
  })()`);
  await click(client, '#acceptAnswer1');
  await waitFor(client, "document.getElementById('A1_WORK').classList.contains('chat-complete')", 'independent document completion');
  const initialWorkspace = await client.evaluate(`(() => {
    const shell = document.getElementById('workspaceShell1');
    return {height: shell.getBoundingClientRect().height, viewport: innerHeight};
  })()`);
  assert.ok(initialWorkspace.height >= initialWorkspace.viewport - 110, 'workspace should fill approximately one screen');
  await click(client, '#A1_WORK [data-workspace-view="ai"]');
  assert.ok(await client.evaluate("document.getElementById('workspaceShell1').classList.contains('view-ai')"));
  await click(client, '#A1_WORK [data-workspace-view="document"]');
  assert.ok(await client.evaluate("document.getElementById('workspaceShell1').classList.contains('view-document')"));
  await click(client, '#A1_WORK [data-workspace-fullscreen]');
  const fullScreenWorkspace = await client.evaluate(`(() => {
    const shell = document.getElementById('workspaceShell1');
    const box = shell.getBoundingClientRect();
    return {active: shell.classList.contains('is-fullscreen'), width: box.width, height: box.height, viewportWidth: innerWidth, viewportHeight: innerHeight};
  })()`);
  assert.equal(fullScreenWorkspace.active, true);
  assert.ok(Math.abs(fullScreenWorkspace.width - fullScreenWorkspace.viewportWidth) <= 1);
  assert.ok(Math.abs(fullScreenWorkspace.height - fullScreenWorkspace.viewportHeight) <= 1);
  await click(client, '#A1_WORK [data-workspace-fullscreen]');
  const independentWorkspace = await client.evaluate(`(() => ({
    documentVisible: Boolean(document.getElementById('documentPanel1')),
    aiAvailable: Boolean(document.getElementById('aiPanel1')),
    aiTurns: document.querySelectorAll('#chatHistory1 .chat-turn').length,
    draft: document.getElementById('taskResponse1').value,
    gate: document.getElementById('chatGateNote1').textContent
  }))()`);
  assert.equal(independentWorkspace.documentVisible, true);
  assert.equal(independentWorkspace.aiAvailable, true);
  assert.equal(independentWorkspace.aiTurns, 0);
  assert.match(independentWorkspace.draft, /remains saved/);
  assert.match(independentWorkspace.gate, /independent document remains in this session/i);
  console.log('PASS full-height workspace minimizes either panel, enters full screen, preserves the accepted document, and keeps AI optional');

  await client.send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 1, mobile: true});
  await click(client, '#A1_WORK [data-workspace-view="split"]');
  const mobileWorkspace = await client.evaluate(`(() => {
    const shell = document.getElementById('workspaceShell1');
    const grid = shell.querySelector('.workspace-grid');
    const shellBox = shell.getBoundingClientRect();
    const phoneBox = document.querySelector('#P01 .story-phone').getBoundingClientRect();
    return {
      shellInsideViewport: shellBox.left >= -1 && shellBox.right <= innerWidth + 1,
      phoneInsideViewport: phoneBox.left >= -1 && phoneBox.right <= innerWidth + 1,
      gridColumns: getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length,
      documentVisible: getComputedStyle(document.getElementById('documentPanel1')).display !== 'none',
      aiVisible: getComputedStyle(document.getElementById('aiPanel1')).display !== 'none'
    };
  })()`);
  assert.equal(mobileWorkspace.shellInsideViewport, true, 'phone workspace should stay inside the viewport');
  assert.equal(mobileWorkspace.phoneInsideViewport, true, 'Maya phone interface should stay inside the viewport');
  assert.equal(mobileWorkspace.gridColumns, 1, 'phone split view should stack into one column');
  assert.equal(mobileWorkspace.documentVisible, true);
  assert.equal(mobileWorkspace.aiVisible, true);
  await navigate(client);
  const mobileLayout = await client.evaluate(`(() => {
    const ids = ['soundToggle', 'soundVolume', 'exitBtn', 'researcherBtn'];
    return {
      width: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      controls: ids.map((id) => { const box = document.getElementById(id).getBoundingClientRect(); return {id, left: box.left, right: box.right, width: box.width}; })
    };
  })()`);
  assert.ok(mobileLayout.scrollWidth <= mobileLayout.width + 1, `mobile page overflows by ${mobileLayout.scrollWidth - mobileLayout.width}px`);
  for (const control of mobileLayout.controls) assert.ok(control.width > 0 && control.left >= 0 && control.right <= mobileLayout.width, `${control.id} is hidden or outside the mobile viewport`);
  const mobileLanding = await client.evaluate(`(() => ({
    chapterCount: document.querySelectorAll('.landing-chapter').length,
    consentVisible: Boolean(document.querySelector('.landing-consent-zone #startStory')),
    cardsInside: Array.from(document.querySelectorAll('.landing-preview')).every((card) => {
      const box = card.getBoundingClientRect();
      return box.left >= 0 && box.right <= window.innerWidth;
    })
  }))()`);
  assert.equal(mobileLanding.chapterCount, 3);
  assert.equal(mobileLanding.consentVisible, true);
  assert.equal(mobileLanding.cardsInside, true, 'landing preview cards overflow the phone viewport');
  console.log('PASS 390px mobile workspace, controls, and consent gate stay in viewport');

  await click(client, '#researcherBtn');
  await waitFor(client, "document.querySelectorAll('#researchMetrics .metric').length >= 6", 'research dashboard metrics');
  const mobileResearch = await client.evaluate(`(() => {
    const panel = document.getElementById('researcherDialog').getBoundingClientRect();
    return {
      open: document.getElementById('researcherDialog').open,
      sessionCount: document.querySelectorAll('#researchSessions .session-button').length,
      sheetExportControls: Boolean(document.getElementById('exportAllBtn') && document.getElementById('exportApprovedBtn')),
      insideViewport: panel.left >= -1 && panel.right <= window.innerWidth + 1
    };
  })()`);
  assert.equal(mobileResearch.open, true);
  assert.ok(mobileResearch.sessionCount >= 2, 'dashboard should list multiple anonymous sessions');
  assert.equal(mobileResearch.sheetExportControls, true);
  assert.equal(mobileResearch.insideViewport, true, 'research dashboard overflows the phone viewport');
  await click(client, '#closeResearcher');
  console.log('PASS responsive researcher dashboard loads anonymous sessions and both exports');

  await client.send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 900, deviceScaleFactor: 1, mobile: false});
  await navigate(client);
  const phases = [];
  for (const fraction of [0, .3, .6, .88]) {
    await client.evaluate(`(() => { const landing = document.getElementById('P00'); window.scrollTo({top: (landing.offsetHeight - innerHeight) * ${fraction}, behavior: 'instant'}); })()`);
    await delay(180);
    phases.push(await client.evaluate("document.getElementById('P00').dataset.landingPhase"));
  }
  assert.deepEqual(phases, ['dawn', 'campus', 'library', 'midnight']);
  console.log('PASS scroll-driven landing background phases: dawn → campus → library → midnight');
  console.log('PASS complete opening, both Activity 1 approaches, all four Activity 2 actions, optional Activity 2 AI, direct reflections, and eight reflections');
} finally {
  client.close();
}
