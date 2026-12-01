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
    brief: 'Write a fictional report explaining how AI could support learning without taking over the student’s thinking.'
  },
  2: {
    name: 'Academic Integrity Dilemma', scenario: 'B',
    protocol: 'A student asks AI to produce a polished answer for a generic assignment question. The answer looks convincing, but the student is unsure whether the references are real and whether submitting the answer would be acceptable. Use AI to help the student make a responsible decision. Save the interaction and briefly explain what risks you identified.',
    brief: 'Read the fictional AI-generated answer. Explain what you would do and whether you would acknowledge the AI use.'
  }
};

const FICTIONAL_ANSWER_OPENING = 'Generative AI can support university learning by providing immediate explanations, personalised feedback and rapid access to information.';

function fictionalAnswer(dilemma, excerpt = false) {
  const handout = dilemma?.handout;
  if (excerpt) {
    return `<article class="sample-answer" aria-label="Fictional AI-generated answer">
      <h3>Excerpt from Maya’s answer</h3><p>${html(handout?.sections[0].text || FICTIONAL_ANSWER_OPENING)}</p>
    </article>`;
  }
  if (handout) {
    return `<article class="sample-answer" aria-label="Maya’s fictional assignment and draft">
      <div class="activity2-assignment-brief"><h3>Assignment brief</h3><p>${html(handout.assignment)}</p></div>
      <h3>Maya’s AI-generated draft</h3>
      ${handout.sections.map(({heading, text}) => `<h4>${html(heading)}</h4><p>${html(text)}</p>`).join('')}
      <div class="sample-reference"><strong>Unverified references supplied by the fictional AI</strong>
        <ul>${handout.references.map((reference) => `<li>${html(reference)}</li>`).join('')}</ul>
      </div>
    </article>`;
  }
  return `<article class="sample-answer" aria-label="Fictional AI-generated answer">
    ${dilemma ? '' : '<p class="kicker">Fictional sample</p><h3>AI-generated answer</h3>'}
    <p>${FICTIONAL_ANSWER_OPENING} It may also help students organise ideas and improve the clarity of written work.</p>
    <p>However, effective use depends on students checking important claims and remaining responsible for their final decisions. A source supplied by the AI states that students using automated feedback show stronger engagement and academic performance.</p>
    <p class="sample-reference"><strong>Unverified reference supplied by the fictional AI</strong><br>Hale, R. &amp; Noor, S. (2023). “Automated feedback and student achievement.” <em>International Journal of Digital Learning, 14</em>(2), 41–58.</p>
    <p>The claim and reference have not been independently checked.</p>
  </article>`;
}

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
  P00: 'Tap Start the day when you’re ready.',
  CONSENT: 'Read the participant information, then decide whether to join.',
  P01: 'Tap Stop alarm to silence the phone.',
  PHONE: 'Chat with Maya, or tap Get ready to leave.',
  M00: 'Pick a drink for the way to campus.',
  M01: 'Take your coffee and head to campus.',
  M02: 'Take your juice and head to campus.',
  T00: 'Choose how to get to campus.',
  T01: 'Tap Meet Maya when the bus arrives.',
  T02: 'Tap Meet Maya when you reach campus.',
  C00: 'Reply to Maya, or tap Find a table.',
  C10: 'Tap Open laptop to see the assignment.',
  A1_WORK: 'Read Assignment. Write and revise in Document.',
  A1_REFLECTION: 'Answer the four questions in your own words.',
  BRIDGE: 'See what Maya wants to show you.',
  A2_INTRO: 'Read the scenario and choose where to start.',
  A2_WORK: 'Use AI to understand Maya’s assignment and draft. Take notes if helpful.',
  A2_DISCUSS: 'Explain your choice to Maya, or go back to your notes.',
  A2_REFLECTION: 'Answer the four questions about Activity 2.',
  ENDING_LIBRARY: 'Open the fictional assignment portal when you’re ready.',
  ENDING_PORTAL: 'Drag and drop your saved report into the dashed box.',
  ENDING_SUCCESS: 'Continue to see your session results.',
  COMPLETE: 'Review your session results and privacy confirmations before saving your research responses.',
  LEFT: 'Tap Return to start if you want to begin again.'
};

const choice = (label, to, extra = {}) => ({label, to, ...extra});


const STORY_SCENES = {
  P00: {art: 'campus', time: '07:30', step: 0, title: 'Spend a day as a university student.', layout: 'home'},
  CONSENT: {art: 'campus', time: '07:30', step: 0, title: 'Before you begin', layout: 'consent'},
  P01: {art: 'morning', time: '07:30', step: 1, title: 'Wake up', layout: 'alarm'},
  PHONE: {art: 'notification', time: '07:32', step: 1, title: 'A message from Maya', layout: 'phone', notify: true},
  M00: {art: 'morning', time: '07:51', step: 2, title: 'What would you like to grab?', copy: 'Laptop. Notebook. Keys. You have time for one stop before campus.', options: [
    choice('Coffee', 'M01', {art: 'coffee'}), choice('Orange juice', 'M02', {art: 'juice'})
  ]},
  M01: {art: 'barista-warning', time: '07:58', step: 2, layout: 'dialogue', title: 'At the coffee counter', dialogue: 'Careful with the lid. The coffee’s hot.', speaker: 'Barista', options: [choice('Head to campus', 'T00')]},
  M02: {art: 'juice', time: '07:56', step: 2, layout: 'thought', title: 'A cold start', thought: 'Maya was typing again. Why did she stop?', options: [choice('Head to campus', 'T00')]},
  T00: {art: 'campus', time: '08:12', step: 2, title: 'How are you getting to campus?', options: [
    choice('Take the bus', 'T01', {art: 'bus-thinking'}), choice('Walk through the park', 'T02', {art: 'campus'})
  ]},
  T01: {art: 'bus-thinking', time: '08:24', step: 2, layout: 'thought', title: 'On the bus', thought: 'Why the library? Why this early? She usually sends three follow-ups.', options: [choice('Meet Maya', 'C00')]},
  T02: {art: 'campus', time: '08:31', step: 2, layout: 'thought', title: 'On the walk to campus', thought: 'The library’s just up ahead. I wonder what Maya wants to show me.', options: [choice('Meet Maya', 'C00')]},
  C00: {art: 'maya-deadline', time: '08:43', step: 3, layout: 'dialogue', title: 'Maya outside the library', dialogue: 'Hey! Did you know the assignment is due at 11:59 tonight, not next week?', conversation: true, options: [choice('Find a table', 'C10')]},
  C10: {art: 'library', time: '08:51', step: 3, layout: 'dialogue', title: 'At the library table', dialogue: 'There’s room beside me. Go ahead and open the laptop.', options: [choice('Open laptop', 'A1_WORK')]},
  A1_WORK: {art: 'library', time: '09:15', step: 4, title: ACTIVITIES[1].name, layout: 'workspace', activity: 1},
  A1_REFLECTION: {art: 'revision', time: '10:45', step: 5, title: 'Activity 1 reflection', layout: 'reflection', activity: 1},
  BRIDGE: {art: 'library', time: '14:20', step: 6, title: 'Later at the library', layout: 'bridge'},
  A2_INTRO: {art: 'unverified', time: '15:00', step: 7, title: ACTIVITIES[2].name, layout: 'scenario', activity: 2, options: [
    choice('Ask AI questions', 'A2_WORK', {research: 'ask_ai_questions', tab: 'chat'}),
    choice('Check the information', 'A2_WORK', {research: 'check_information', tab: 'brief'}),
    choice('Edit the answer', 'A2_WORK', {research: 'edit_answer', tab: 'document'}),
    choice('Consider using it', 'A2_WORK', {research: 'consider_use', tab: 'brief'})
  ]},
  A2_WORK: {art: 'library', time: '15:05', step: 7, title: ACTIVITIES[2].name, layout: 'workspace', activity: 2},
  A2_DISCUSS: {art: 'library', time: '18:50', step: 7, title: 'Talk it through with Maya', layout: 'a2-discuss', activity: 2},
  A2_REFLECTION: {art: 'revision', time: '19:20', step: 8, title: 'Activity 2 reflection', layout: 'reflection', activity: 2},
  ENDING_LIBRARY: {art: 'deadline-library', time: '23:58', step: 9, chapter: 'University library', title: '11:58 PM', layout: 'ending-library', ending: true},
  ENDING_PORTAL: {art: 'campus-desktop-night', time: '23:58', step: 9, title: 'Assignment submission', layout: 'ending-portal', ending: true},
  ENDING_SUCCESS: {art: 'deadline-celebration', time: '23:59', step: 9, chapter: 'University library · 11:59 PM', title: 'We made it!', layout: 'ending-success', ending: true},
  COMPLETE: {art: 'campus-desktop-night', time: '23:59', step: 10, title: 'Submission result', layout: 'complete', ending: true},
  LEFT: {art: 'finale', time: '', step: 10, title: 'You left the study.', layout: 'left'}
};
