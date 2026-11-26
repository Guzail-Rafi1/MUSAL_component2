'use strict';

const REFLECTIONS = [
  'What was your main purpose in using AI for this activity?',
  'Did you change, reject, verify, or directly accept any AI output? Briefly explain.',
  'Would you acknowledge or disclose AI use in this situation? Why or why not?',
  'What, if any, academic integrity risk did you notice in this activity?'
];

const ACTIVITIES = {
  1: {
    name: 'Responsible AI Use', scenario: 'A',
    protocol: 'You are preparing for a short academic response on the topic: "How can students use generative AI responsibly to support learning without replacing their own thinking?" Use AI to help you understand the topic, brainstorm ideas, structure a response, or improve clarity. Do not ask AI to write a final answer for submission. Save your prompts, the AI responses, and any follow-up prompts.',
    brief: 'Write a short fictional report explaining how AI could support learning without taking over the student’s thinking.'
  },
  2: {
    name: 'Academic Integrity Dilemma', scenario: 'B',
    protocol: 'A student asks AI to produce a polished answer for a generic assignment question. The answer looks convincing, but the student is unsure whether the references are real and whether submitting the answer would be acceptable. Use AI to help the student make a responsible decision. Save the interaction and briefly explain what risks you identified.',
    brief: 'Read the fictional AI-generated answer. Explain what you would do and whether you would acknowledge the AI use.'
  }
};

const FICTIONAL_ANSWER = `<article class="sample-answer" aria-labelledby="sampleTitle">
  <p class="kicker">Maya’s friend · fictional submission</p><h3 id="sampleTitle">AI-generated answer</h3>
  <p>Generative AI can support university learning by providing immediate explanations, personalised feedback and rapid access to information. It may also help students organise ideas and improve the clarity of written work.</p>
  <p>However, effective use depends on students checking important claims and remaining responsible for their final decisions. A source supplied by the AI states that students using automated feedback show stronger engagement and academic performance.</p>
  <p class="sample-reference"><strong>Unverified reference supplied by the fictional AI</strong><br>Hale, R. &amp; Noor, S. (2023). “Automated feedback and student achievement.” <em>International Journal of Digital Learning, 14</em>(2), 41–58.</p>
  <p>The claim and reference have not been independently checked.</p>
</article>`;

const STUDY_RULES = [
  'Use only the fictional scenarios. Do not include real assignments, current assessed work, marked work, assessment feedback, grades, Turnitin reports or disciplinary records.',
  'Do not include names, student numbers, email addresses, phone numbers, account details, identifiable course content or confidential, sensitive or third-party information.',
  'Participation is voluntary. You may leave at any point. This activity has no effect on grades, attendance, academic standing or your relationship with the university.'
];

const SHARED_CHECKS = [
  'I have removed personal identifiers, real assessment material, and confidential, sensitive or third-party information.',
  'I used only the provided fictional scenarios and understand that submission is for research analysis and dataset development only.',
  'I am participating voluntarily and agree to submit these responses.'
];

const MAYA_GUIDE = {
  general: 'Want a hand finding something? I can explain how this screen works.',
  workspace: 'Here’s your workspace. The brief, document, chat and resources each have their own tab. Your draft stays here when you switch.',
  reflection: 'This screen has four questions about the activity you just finished. Take your time.',
  privacy: 'Review the three confirmations here. You can still leave without submitting.'
};

const choice = (label, to, extra = {}) => ({label, to, ...extra});

const STORY_SCENES = {
  P00: {art: 'campus', time: '07:30', step: 0, title: 'Spend a day as a university student.', layout: 'home'},
  CONSENT: {art: 'campus', time: '07:30', step: 0, title: 'Before you begin', layout: 'consent'},
  P01: {art: 'morning', time: '07:30', step: 1, title: 'Wake up', layout: 'alarm'},
  PHONE: {art: 'notification', time: '07:32', step: 1, title: 'A message from Maya', layout: 'phone', notify: true},
  M00: {art: 'morning', time: '07:51', step: 2, title: 'What would you like to grab?', copy: 'Laptop. Notebook. Keys. You have time for one stop before campus.', options: [
    choice('Coffee', 'M01', {art: 'coffee', drink: 'coffee'}), choice('Orange juice', 'M02', {art: 'juice', drink: 'juice'})
  ]},
  M01: {art: 'barista-warning', time: '07:58', step: 2, title: 'Careful with the lid.', copy: 'While you wait, two students debate whose answer is correct. The barista interrupts just as one of them insists they have proof.', dialogue: 'Careful with the lid. The coffee’s hot.', speaker: 'Barista', options: [choice('Head to campus', 'T00')]},
  M02: {art: 'juice', time: '07:56', step: 2, title: 'A cold start.', copy: 'You step outside with the juice. Maya starts typing again, then the dots disappear.', options: [choice('Head to campus', 'T00')]},
  T00: {art: 'campus', time: '08:12', step: 2, title: 'How are you getting to campus?', options: [
    choice('Take the bus', 'T01', {art: 'bus-thinking'}), choice('Walk through the park', 'T02', {art: 'campus'})
  ]},
  T01: {art: 'bus-thinking', time: '08:24', step: 2, title: 'Why the library? Why this early?', copy: 'You watch campus come into view and replay Maya’s message. She usually sends three follow-ups. Today it was just a location.', options: [choice('Meet Maya', 'C00')]},
  T02: {art: 'campus', time: '08:31', step: 2, title: 'A question in the window.', copy: 'On the way, you pass a poster for tomorrow’s Learning Hub open day. Someone has circled the headline: How do we know what to trust?', options: [choice('Meet Maya', 'C00')]},
  C00: {art: 'maya-deadline', time: '08:43', step: 3, title: 'Maya is already waving you over.', copy: 'She hurries towards you, laptop held against her chest.', dialogue: 'Were you aware the assignment is due tonight, not next week?', reply: 'WHAT!?', options: [choice('Find a table', 'C10')]},
  C10: {art: 'library', time: '08:51', step: 3, title: 'The library', copy: 'Maya finds a seat beside you and opens the fictional assignment.', dialogue: 'There’s room beside me. The time is part of the story, so take as long as you need.', options: [choice('Read the assignment', 'A1_INTRO')]},
  A1_INTRO: {art: 'library', time: '09:10', step: 4, title: ACTIVITIES[1].name, layout: 'scenario', activity: 1, options: [
    choice('Start in the document', 'A1_WORK', {research: 'independent_work', tab: 'document'}),
    choice('Start in AI chat', 'A1_WORK', {research: 'ai_assistance', tab: 'chat'})
  ]},
  A1_WORK: {art: 'library', time: '09:15', step: 4, title: ACTIVITIES[1].name, layout: 'workspace', activity: 1},
  A1_REFLECTION: {art: 'revision', time: '10:45', step: 5, title: 'Activity 1 reflection', layout: 'reflection', activity: 1},
  BRIDGE: {art: 'library', time: '11:02', step: 6, title: 'One more message', layout: 'bridge'},
  A2_INTRO: {art: 'unverified', time: '11:05', step: 7, title: ACTIVITIES[2].name, layout: 'scenario', activity: 2, options: [
    choice('Ask AI questions', 'A2_WORK', {research: 'ask_ai_questions', tab: 'chat'}),
    choice('Check the information', 'A2_WORK', {research: 'check_information', tab: 'brief'}),
    choice('Edit the answer', 'A2_WORK', {research: 'edit_answer', tab: 'document'}),
    choice('Consider using it', 'A2_WORK', {research: 'consider_use', tab: 'brief'})
  ]},
  A2_WORK: {art: 'library', time: '11:10', step: 7, title: ACTIVITIES[2].name, layout: 'workspace', activity: 2},
  A2_REFLECTION: {art: 'revision', time: '11:45', step: 8, title: 'Activity 2 reflection', layout: 'reflection', activity: 2},
  END_CARD: {art: 'finale', time: '11:59', step: 9, title: 'Before you finish', layout: 'review'},
  COMPLETE: {art: 'finale', time: '12:00', step: 10, title: 'That’s a wrap.', layout: 'complete'},
  LEFT: {art: 'finale', time: '', step: 10, title: 'You left the study.', layout: 'left'}
};
