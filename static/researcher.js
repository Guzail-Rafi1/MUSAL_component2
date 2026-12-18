'use strict';

(() => {
  const dialog = document.querySelector('#researcherDialog');
  const message = document.querySelector('#researchMessage');
  const summarySections = {observed_actions: 'Observed actions', self_reported: 'Self-reported statements'};
  const summaryLabels = {
    pending: 'AI-generated — Pending Researcher Review',
    approved: 'AI-generated — Researcher Approved',
    edited: 'AI-generated — Researcher Edited',
    rejected: 'AI-generated — Researcher Rejected'
  };
  let selectedSessionCode;
  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
  const headers = () => ({'Content-Type':'application/json','X-MASUL-Admin':document.querySelector('#adminKey').value});
  const status = (text) => { message.textContent = text; };

  async function api(path, options = {}) {
    const response = await fetch(path, {...options, headers: {...headers(), ...(options.headers || {})}});
    const type = response.headers.get('Content-Type') || '';
    if (!response.ok) {
      const error = type.includes('json') ? await response.json() : {};
      throw new Error(error.error || `Request failed (${response.status})`);
    }
    return type.includes('json') ? response.json() : response;
  }

  async function refresh() {
    if (location.protocol === 'file:') return status('Open through run.py to use the researcher workspace.');
    status('Loading de-identified records…');
    try {
      const [overview, sessions] = await Promise.all([api('/api/research/overview'), api('/api/research/sessions')]);
      renderOverview(overview);
      renderSessions(sessions.sessions);
      status(overview.sessions.total ? 'Research workspace refreshed.'
        : 'This server has no saved sessions. Check Google Sheets for previously synced records.');
    } catch (error) { status(error.message); }
  }

  function renderOverview(data) {
    const metrics = [
      ['Sessions on this server', data.sessions.total], ['Complete', data.sessions.complete], ['Incomplete', data.sessions.incomplete],
      ['Activities', data.activities], ['Real AI replies', data.real_ai_responses], ['Needs review', data.records_requiring_review],
      ['Avg prompts/activity', data.average_prompts_per_activity], ['Follow-up rate', `${Math.round(data.follow_up_prompt_frequency * 100)}%`],
      ['Observed chatbot use', data.activities_with_observed_chatbot_use], ['Independent → chatbot', data.initial_independent_then_chatbot],
      ['Required AI record missing', data.ai_use_requirement_not_met],
      ['Verification selections', data.observed_verification_actions], ['Handling reflections', data.self_reported_output_handling_responses],
      ['Scripted replies', data.scripted_ai_responses], ['Pending codes', data.pending_code_reviews]
    ];
    document.querySelector('#researchMetrics').innerHTML = metrics.map(([label,value]) => `<div class="metric"><strong>${escape(value)}</strong><span>${escape(label)}</span></div>`).join('');
  }

  function renderSessions(sessions) {
    const root = document.querySelector('#researchSessions');
    root.innerHTML = sessions.length ? sessions.map((session) => `<button class="session-button${session.session_code === selectedSessionCode ? ' active' : ''}" data-session="${escape(session.session_code)}"><b>${escape(session.session_code.slice(0,18))}…</b><small>${escape(session.completion_status)} · ${escape(session.activity_count)} activities · ${escape(session.open_quality_issues)} warnings</small></button>`).join('') : '<p class="subtle">No synthetic sessions yet.</p>';
    root.querySelectorAll('[data-session]').forEach((button) => button.addEventListener('click', () => loadSession(button.dataset.session, button)));
  }

  async function loadSession(sessionCode, button) {
    selectedSessionCode = sessionCode;
    document.querySelectorAll('.session-button').forEach((item) => item.classList.toggle('active', item === button));
    status('Loading anonymous session…');
    try { await refreshDetail(sessionCode); status('Session loaded.'); }
    catch (error) { status(error.message); }
  }

  async function refreshDetail(sessionCode) {
    const detail = await api(`/api/research/session?session_code=${encodeURIComponent(sessionCode)}`);
    if (selectedSessionCode === sessionCode) renderDetail(detail);
  }

  function table(rows, columns, recordKey) {
    if (!rows.length) return '<p class="subtle">No records.</p>';
    return `<div class="research-card"><table class="research-table"><thead><tr>${columns.map(([,label]) => `<th>${escape(label)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => {
      const record = recordKey ? ` id="record-${escape(row[recordKey])}" tabindex="-1"` : '';
      return `<tr${record}>${columns.map(([key]) => `<td>${escape(row[key])}</td>`).join('')}</tr>`;
    }).join('')}</tbody></table></div>`;
  }

  function renderDetail(data) {
    const session = data.session;
    const summaries = data.summaries.map((item) => ({
      ...item,
      ai_response_source: item.ai_response_source?.startsWith('real_') ? 'Live AI' : ({
        mixed_live_providers: 'Multiple live AI providers', scripted_demo: 'Scripted demo',
        mixed_real_and_scripted: 'Live and scripted', no_saved_response: 'No saved reply'
      })[item.ai_response_source],
      counts: `${item.student_prompt_count} prompt(s) · ${item.ai_response_count} response(s) · ${item.follow_up_prompt_count} follow-up(s)`
    }));
    const quality = data.quality.map((item) => ({...item, summary: `${item.issue_code}: ${item.description}`}));
    document.querySelector('#researchDetail').innerHTML = `
      <div class="research-card"><h4>${escape(session.session_code)}</h4><div class="review-grid"><label>Privacy review<select id="privacyReview"><option>${escape(session.privacy_review_status)}</option><option>pending</option><option>approved</option><option>changes_required</option><option>rejected</option></select></label><label>Inclusion<select id="exclusionReview"><option>${escape(session.exclusion_status)}</option><option>pending_review</option><option>included</option><option>excluded</option><option>withdrawn</option></select></label></div><label>Reviewer note<input id="sessionReviewNote" placeholder="Optional audit note"></label><button id="saveSessionReview" class="button-secondary">Save session review</button></div>
      <div class="research-card"><h4>Evidence-based AI summaries</h4>${summaries.map(summaryCard).join('')}</div>
      <h4>Activities</h4>${table(data.activities,[['activity_pk','Record ID'],['activity_id','Activity'],['scenario_version','Scenario'],['prompt_count','Prompts'],['real_ai_turn_count','Real AI'],['simulated_ai_turn_count','Scripted'],['completion_status','Status']], 'activity_pk')}
      <h4>Academic decisions and tool access</h4>${table(data.decisions,[['decision_id','Decision ID'],['activity_id','Activity'],['decision_sequence','Sequence'],['scenario_context','Context'],['observed_action','Action recorded'],['selected_option_label','Option or stated response'],['options_presented_json','Options presented'],['source_turn_id','Dialogue evidence']], 'decision_id')}
      <h4>Academic AI chat</h4>${table(data.turns,[['turn_id','Turn ID'],['activity_id','Activity'],['turn_number','Turn'],['role','Role'],['content','Exact de-identified text'],['document_context','Archived document context'],['simulated','Scripted']], 'turn_id')}
      <h4>Workspace actions</h4>${table(data.workspace_actions || [], [['activity_id','Activity'],['action_type','Action'],['occurred_at','Time'],['from_tool','From'],['to_tool','To'],['draft_word_count','Words'],['draft_snapshot','Consented draft snapshot'],['source_turn_id','Related turn']], 'action_id')}
      ${(data.dialogue_turns || []).length ? `<h4>Activity 2 scenario dialogue</h4>${table(data.dialogue_turns,[['turn_id','Turn ID'],['dialogue_stage','Stage'],['role','Role'],['content','Exact de-identified text'],['response_source','Source']], 'turn_id')}` : ''}
      <h4>Task responses</h4>${table(data.task_responses,[['response_id','Response ID'],['activity_id','Activity'],['response_text','Response'],['editing_decision','Editing'],['verification_decision','Verification']], 'response_id')}
      <h4>Reflections</h4>${table(data.reflections,[['reflection_id','Reflection ID'],['activity_id','Activity'],['question_number','No.'],['question_text','Exact question'],['answer_text','Answer']], 'reflection_id')}
      <h4>Saved AI-use observations</h4>${table(summaries,[['activity_id','Activity'],['final_ai_use_status','Final observed use'],['ai_use_path','Observed route'],['counts','Saved events'],['ai_response_source','Response source'],['selected_options_json','All selected options'],['self_reported_output_use','Self-reported output use'],['assignment_phrase_overlap_percent','5-word overlap %'],['assignment_overlap_summary','Comparison limit']])}
      <h4>Data quality</h4>${table(quality,[['activity_id','Activity'],['severity','Severity'],['summary','Warning'],['resolution_status','Resolution']])}
      <div class="research-card"><h4>Provisional coding review</h4>${data.coding.map(codeReview).join('')}</div>`;
    document.querySelector('#saveSessionReview').addEventListener('click', () => saveSessionReview(session.session_code));
    document.querySelectorAll('[data-save-code]').forEach((button) => button.addEventListener('click', () => saveCode(button.dataset.saveCode)));
    document.querySelectorAll('[data-summary-review]').forEach((form) => form.addEventListener('submit', saveSummaryReview));
    document.querySelectorAll('[data-evidence-link]').forEach((link) => link.addEventListener('click', (event) => {
      event.preventDefault();
      document.getElementById(`record-${link.dataset.evidenceLink}`)?.focus();
    }));
  }

  function summaryFindings(summary) {
    return Object.entries(summarySections).map(([section, label]) => `<div class="summary-findings"><strong>${label}</strong>
      <ul>${summary[section].map((finding) => `<li>${escape(finding.text)}
        ${finding.evidence_ids.length ? `<div class="summary-evidence" aria-label="Supporting records">${finding.evidence_ids.map((id) =>
          `<a href="#record-${encodeURIComponent(id)}" data-evidence-link="${escape(id)}">${escape(id)}</a>`).join('')}</div>` : ''}</li>`).join('')}</ul></div>`).join('');
  }

  function summaryCard(item) {
    const original = JSON.parse(item.evidence_summary_json || 'null');
    const reviewed = JSON.parse(item.reviewed_summary_json || 'null');
    const archivedText = [item.prompt_summary, item.output_summary, item.interaction_summary, item.ai_use_summary,
      item.assignment_comparison_summary].filter(Boolean);
    const archive = archivedText.length ? `<details><summary>Archived AI summary</summary><p>${escape(archivedText.join(' '))}</p></details>` : '';
    if (!original) return `<section class="summary-review"><h5>Activity ${escape(item.activity_id)}</h5>
      <p>Automated research analysis is disabled.</p>${archive}</section>`;
    const edits = reviewed || original;
    return `<section class="summary-review"><h5>Activity ${escape(item.activity_id)}</h5>
      <p class="research-status${item.human_review_status === 'pending' ? ' warning' : ''}">${summaryLabels[item.human_review_status]}</p>
      ${item.human_review_status === 'edited' ? `<strong>Researcher-edited findings</strong>${summaryFindings(reviewed)}
        <details><summary>Original AI findings</summary>${summaryFindings(original)}</details>` : summaryFindings(original)}
      ${item.reviewer_note ? `<p class="small-note">${escape(item.reviewer_note)}</p>` : ''}
      ${archive}
      <details><summary>Review summary</summary>
        <form data-summary-review="${escape(item.summary_id)}">
          ${Object.entries(summarySections).map(([section, label]) => `<fieldset data-summary-group="${section}"><legend>${label}</legend>
            ${edits[section].map((finding, index) => `<div data-finding>
              <label>Finding ${index + 1}<textarea data-finding-text rows="2" maxlength="600">${escape(finding.text)}</textarea></label>
              <label>Evidence IDs, separated by commas<input data-finding-evidence value="${escape(finding.evidence_ids.join(', '))}"></label>
            </div>`).join('')}
          </fieldset>`).join('')}
          <label>Review note<input name="note" maxlength="2000" value="${escape(item.reviewer_note)}"></label>
          <div class="summary-review-actions">
            <button type="submit" class="button-secondary" value="approved">Approve original</button>
            <button type="submit" class="button-secondary" value="edited">Save edits</button>
            <button type="submit" class="button-secondary" value="rejected">Reject summary</button>
          </div>
        </form>
      </details>
    </section>`;
  }

  async function saveSummaryReview(event) {
    event.preventDefault();
    if (!event.submitter) return;
    const form = event.currentTarget;
    const buttons = form.querySelectorAll('button');
    const action = event.submitter.value;
    const body = {summary_id: form.dataset.summaryReview, status: action, note: form.elements.note.value};
    if (action === 'edited') {
      body.reviewed_summary = Object.fromEntries(Object.keys(summarySections).map((section) => [
        section, [...form.querySelectorAll(`[data-summary-group="${section}"] [data-finding]`)].map((row) => ({
          text: row.querySelector('[data-finding-text]').value.trim(),
          evidence_ids: row.querySelector('[data-finding-evidence]').value.split(/[\s,]+/).filter(Boolean)
        }))
      ]));
    }
    buttons.forEach((button) => { button.disabled = true; });
    try {
      const result = await api('/api/research/summaries/review', {method:'POST', body:JSON.stringify(body)});
      await refreshDetail(result.session_code);
      status(result.warning || 'Summary review saved.');
    } catch (error) { status(error.message); }
    finally { buttons.forEach((button) => { button.disabled = false; }); }
  }

  function codeReview(code) {
    return `<div class="code-review" data-code="${escape(code.coding_id)}"><b>${escape(code.category)}</b> <span class="research-status ${code.human_review_status === 'pending' ? 'warning' : ''}">${escape(code.human_review_status)}</span><p>Suggestion: ${escape(code.suggested_value)}</p><p class="tiny">Evidence: ${escape(code.source_evidence_json)} · ${escape(code.confidence)} confidence · ${escape(code.uncertainty_note)}</p><div class="code-controls"><select data-code-status><option>accepted</option><option>edited</option><option>rejected</option></select><input data-code-value value="${escape(code.reviewed_value || code.suggested_value)}" aria-label="Reviewed coding value"><button class="button-secondary" data-save-code="${escape(code.coding_id)}">Save</button></div></div>`;
  }

  async function saveCode(id) {
    const root = document.querySelector(`[data-code="${CSS.escape(id)}"]`);
    try {
      await api('/api/research/coding/review',{method:'POST',body:JSON.stringify({coding_id:id,status:root.querySelector('[data-code-status]').value,reviewed_value:root.querySelector('[data-code-value]').value,note:'Reviewed in researcher dashboard.'})});
      status('Coding review saved with an audit record.');
    } catch (error) { status(error.message); }
  }

  async function saveSessionReview(sessionCode) {
    try {
      await api('/api/research/session/review',{method:'POST',body:JSON.stringify({session_code:sessionCode,privacy_review_status:document.querySelector('#privacyReview').value,exclusion_status:document.querySelector('#exclusionReview').value,note:document.querySelector('#sessionReviewNote').value})});
      status('Session review saved.'); await refresh();
    } catch (error) { status(error.message); }
  }

  async function exportWorkbook(scope) {
    status('Building the 12-sheet workbook…');
    try {
      const response = await api('/api/export',{method:'POST',body:JSON.stringify({scope})});
      if (response instanceof Response) {
        const blob = await response.blob(); const url = URL.createObjectURL(blob); const link = document.createElement('a');
        link.href = url; link.download = scope === 'review_approved' ? 'MASUL_Component2_DEMO_APPROVED.xlsx' : 'MASUL_Component2_DEMO_REVIEW_REQUIRED.xlsx';
        document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url),1000);
        status('Workbook exported. Free text still requires human privacy review.');
      } else status(response.message || 'Workbook exported to approved storage.');
    } catch (error) { status(error.message); }
  }

  document.querySelector('#researcherBtn').addEventListener('click', () => { dialog.showModal(); refresh(); });
  document.querySelector('#closeResearcher').addEventListener('click', () => dialog.close());
  document.querySelector('#refreshResearch').addEventListener('click', refresh);
  document.querySelector('#syncResearchSheet').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    status('Syncing Google Sheets, including existing Sheet records…');
    try {
      const result = await api('/api/research/sheets/sync', {method:'POST', body:'{}'});
      status(result.verified === true
        ? `Google Sheets verified ${result.stored_session_count} sessions, ${result.stored_activity_count} activity rows and ${result.stored_action_count} action rows.`
        : `Google Sheets reported ${result.row_count} rows across ${result.sheet_count} tabs. Redeploy the updated Apps Script receiver for row verification.`);
      if (result.backup_status === 'active') message.append(' Drive backup is active.');
      if (result.backup_status === 'failed') message.append(' Drive backup needs attention. Check the Apps Script execution log.');
      if (result.backup_status === 'disabled') message.append(' Drive backup folder is unset.');
      if (/^[A-Za-z0-9_-]{20,}$/.test(result.spreadsheet_id || '')) {
        const link = document.createElement('a');
        link.href = `https://docs.google.com/spreadsheets/d/${result.spreadsheet_id}/edit`;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = result.verified ? 'Open the confirmed Google Sheet' : 'Open the linked Google Sheet';
        message.append(' ', link);
      }
    } catch (error) { status(error.message); }
    finally { button.disabled = false; }
  });
  document.querySelector('#exportAllBtn').addEventListener('click', () => exportWorkbook('all'));
  document.querySelector('#exportApprovedBtn').addEventListener('click', () => exportWorkbook('review_approved'));
})();
