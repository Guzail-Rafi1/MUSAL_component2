"""Professional, analysis-ready Component 2 Excel export."""
from __future__ import annotations

import io
import json
from collections import Counter, defaultdict

from openpyxl import Workbook
from openpyxl.chart import BarChart, PieChart, Reference
from openpyxl.comments import Comment
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.table import Table, TableStyleInfo

from research_analysis import SUMMARY_LABELS
from research_store import CODING_VERSION, REFLECTION_QUESTIONS
from study_sheet_export import (
    STUDY_ACTIVITY_COLORS, STUDY_DATETIME_FORMAT, STUDY_LAYOUTS, build_readable_study_tables,
)


SHEETS = [
    '01_Sessions', '02_Activities', '03_Decisions', '04_AI_Turns',
    '05_Prompt_Response_Pairs', '06_Task_Responses', '07_Reflections',
    '08_AI_Summaries', '09_Research_Coding', '10_Data_Quality',
    '11_Data_Dictionary', '12_Overview'
]


def safe_excel(value):
    """Prevent formulas while retaining exact de-identified text."""
    if value is None:
        return ''
    if isinstance(value, (dict, list)):
        value = json.dumps(value, ensure_ascii=False, sort_keys=True)
    text = str(value)
    return "'" + text if text[:1] in ('=', '+', '-', '@', '\t', '\r', '\n') else text


def _rows(records, columns):
    return [[safe_excel(row.get(column)) for column in columns] for row in records]


def _summary_cells(row, approved_only):
    draft = json.loads(row.get('evidence_summary_json') or '{}')
    reviewed = json.loads(row.get('reviewed_summary_json') or '{}')
    status = row['human_review_status']

    def findings(summary, section):
        return '\n'.join(
            entry['text'] + (' [' + ', '.join(entry['evidence_ids']) + ']' if entry['evidence_ids'] else '')
            for entry in summary.get(section, [])
        )

    return {
        **row,
        'summary_review_label': SUMMARY_LABELS[status] if draft else '',
        'observed_actions_summary': findings(draft, 'observed_actions') if not approved_only else '',
        'self_reported_summary': findings(draft, 'self_reported') if not approved_only else '',
        'reviewed_observed_actions': findings(reviewed, 'observed_actions'),
        'reviewed_self_report': findings(reviewed, 'self_reported'),
    }


def _pairs(turns):
    grouped = defaultdict(list)
    for turn in turns:
        grouped[turn['conversation_id']].append(turn)
    output = []
    for conversation_id, items in grouped.items():
        items.sort(key=lambda item: item['turn_number'])
        students = {item['pair_number']: item for item in items if item['role'] == 'student'}
        ais = {item['pair_number']: item for item in items if item['role'] == 'ai'}
        for number in sorted(set(students) | set(ais), key=lambda value: value or 0):
            student, ai = students.get(number), ais.get(number)
            basis = student or ai
            output.append({
                'session_code': basis['session_code'], 'activity_id': basis['activity_id'],
                'conversation_id': conversation_id, 'pair_number': number,
                'student_turn_id': student['turn_id'] if student else '',
                'student_prompt': student['content'] if student else '',
                'document_context_at_prompt': student.get('document_context', '') if student else '',
                'ai_turn_id': ai['turn_id'] if ai else '', 'ai_response': ai['content'] if ai else '',
                'follow_up_to_turn_id': student['follow_up_to_turn_id'] if student else '',
                'model_name': ai['model_name'] if ai else '',
                'simulated': ai['simulated'] if ai else '',
                'pair_complete': 'yes' if student and ai else 'no'
            })
    return output


DEFINITIONS = {
    'session_code': ('Random non-identifying session code.', 'generated UUID', 'blank is invalid'),
    'activity_id': ('Fixed Component 2 activity number.', '1, 2', 'blank is invalid'),
    'scenario_version': ('Approved fictional scenario version.', 'A, B', 'blank is invalid'),
    'conversation_id': ('Stable identifier for one activity conversation.', 'generated ID', 'blank is invalid'),
    'turn_id': ('Stable identifier for one chronological message.', 'generated ID', 'blank is invalid'),
    'turn_number': ('Message order within the conversation.', 'positive integer', 'blank is invalid'),
    'decision_id': ('Stable research-relevant decision identifier.', 'generated ID', 'blank is invalid'),
    'question_number': ('Protocol reflection number.', '1-4', 'blank is invalid'),
    'simulated': ('Whether the AI reply was a scripted demo.', '0=no, 1=yes', 'blank is invalid'),
    'redaction_applied': ('Identifier screening changed the text.', '0=no, 1=yes', 'blank is invalid'),
    'human_review_status': ('Researcher disposition of automated output.', 'pending/accepted/edited/rejected or pending/approved/edited/rejected', 'pending is not approval'),
    'reviewed_value': ('Researcher-approved replacement or accepted value.', 'free text/permitted category', 'blank means not yet accepted or rejected'),
    'verification_decision': ('Explicit selected handling action only; not proof of checking.', 'selected_verification_action/unclear', 'unclear means insufficient evidence'),
    'response_text': ('De-identified response to the fictional task.', 'free text', 'blank means unanswered'),
    'answer_text': ('De-identified answer to the exact reflection question.', 'free text', 'blank means unanswered'),
    'generation_status': ('Automated summary state.', 'pending/generated/pending_model_unavailable/pending_approval/not_eligible_simulated/error', 'pending states are not summaries'),
    'summary_review_label': ('Provenance and researcher review state of the evidence-based summary.', 'AI-generated with pending, approved, edited or rejected review', 'blank before evidence-based generation'),
    'observed_actions_summary': ('Original OpenAI findings about saved actions. Each finding includes its supporting record IDs in brackets.', 'AI-generated text with evidence IDs', 'blank before generation and in review-approved exports'),
    'self_reported_summary': ('Original OpenAI findings about what the participant reported or said they would do.', 'AI-generated text with evidence IDs', 'blank before generation and in review-approved exports'),
    'reviewed_observed_actions': ('Researcher-approved or edited findings about saved actions with supporting IDs.', 'Researcher-reviewed text with evidence IDs', 'blank before approval or editing and after rejection'),
    'reviewed_self_report': ('Researcher-approved or edited findings about self-reports with supporting IDs.', 'Researcher-reviewed text with evidence IDs', 'blank before approval or editing and after rejection'),
    'evidence_model_name': ('OpenAI model that generated the evidence-based findings.', 'Returned model name', 'blank before generation'),
    'evidence_generated_at': ('Time of evidence-based generation.', 'UTC timestamp', 'blank before generation'),
    'summary_reviewed_at': ('Time of the latest researcher action on the evidence-based summary.', 'UTC timestamp', 'blank before review'),
    'analysis_note': ('Processing note for an unavailable model or invalid summary.', 'Status text', 'blank when not applicable'),
    'confidence': ('Confidence in a provisional coding suggestion.', 'low/moderate/high/not_applicable', 'never a misconduct probability'),
    'exclusion_status': ('Researcher-controlled inclusion state.', 'pending_review/included/excluded/withdrawn', 'pending_review is not included in approved export'),
    'consent_status': ('Recorded Component 2 consent state.', 'consented/withdrawn/not_recorded', 'not_recorded is distinct from withdrawn'),
    'completion_status': ('Whether the session/activity met required completion fields.', 'complete/incomplete/withdrawn (sessions); complete/incomplete (activities)', 'blank is invalid'),
    'mode': ('Storage/deployment designation.', 'demo/live', 'blank is invalid'),
    'synthetic': ('Whether the record is fictional development data.', '0=no, 1=yes', 'blank is invalid'),
    'protocol_version': ('Protocol metadata saved with the session.', 'approved version identifier or pending-verification identifier', 'blank is invalid'),
    'client_version': ('Story client version that created the submission.', 'version identifier', 'blank is invalid'),
    'activity_count': ('Number of submitted Component 2 activity rows.', '0-2', '0 means none recorded'),
    'privacy_review_status': ('Manual privacy-screening disposition.', 'pending/approved/changes_required/rejected', 'pending is not privacy approval'),
    'activity_pk': ('Composite-style activity row identifier.', 'session code plus activity number', 'blank is invalid'),
    'ai_tool': ('Chat service configured or used in saved exchanges.', 'OpenAI API, an archived provider label, or labelled scripted demo', 'blank is invalid'),
    'prompt_count': ('Count of saved student turns for the activity.', 'non-negative integer', '0 means no prompt'),
    'real_ai_turn_count': ('Count of non-scripted AI response turns.', 'non-negative integer', '0 means no real AI response'),
    'simulated_ai_turn_count': ('Count of scripted demo AI response turns.', 'non-negative integer', '0 means no scripted response'),
    'privacy_selfcheck': ('Participant confirmation that prohibited identifiers were not intentionally supplied.', '0=no, 1=yes', '0 is not equivalent to failed de-identification'),
    'decision_sequence': ('Chronological order of academic decisions within an activity.', 'positive integer', 'blank is invalid'),
    'decision_type': ('Research decision checkpoint or interaction source.', 'initial_approach/option_selection/output_handling/tool_access/stated_advice/stated_disclosure/stated_disclosure_reason/other', 'blank is invalid'),
    'scenario_context': ('Neutral context explaining what the decision represents.', 'fixed de-identified text', 'blank is invalid'),
    'options_presented_json': ('All research-relevant options actually available at the checkpoint.', 'JSON array of id/label objects', 'empty array means none captured'),
    'selected_option_id': ('Stable ID of the selected option.', 'one ID from options_presented_json', 'blank means no selection'),
    'selected_option_label': ('Clicked option label, opened tool name, or exact de-identified reply.', 'see observed_action', 'blank means no captured selection'),
    'observed_action': ('What the interface directly observed.', 'selected_option/opened_tool/stated_in_dialogue', 'does not prove a later action was completed'),
    'self_reported': ('Whether this decision row came from participant self-report.', '0=no, 1=yes', 'blank is invalid'),
    'pair_number': ('Prompt/response pair sequence within a conversation.', 'positive integer', 'blank means the turn could not be paired'),
    'follow_up_to_turn_id': ('Prior turn directly followed by this message.', 'saved turn_id', 'blank means no captured follow-up relationship'),
    'source_turn_id': ('Scenario dialogue turn that supplies the exact self-reported decision.', 'turn ID in 04_AI_Turns', 'blank for interface actions'),
    'conversation_kind': ('Which conversation the turn belongs to.', 'academic_ai/scenario_dialogue', 'blank is invalid'),
    'dialogue_stage': ('Scenario discussion point for the turn.', 'opening/advice/disclosure/disclosure_reason/follow_up', 'blank for academic AI chat'),
    'response_source': ('How the scenario dialogue row was produced.', 'participant/scenario_prompt/live/unavailable', 'blank for academic AI chat'),
    'role': ('Speaker for an individual conversation turn.', 'student/ai/character', 'blank is invalid'),
    'content': ('Exact saved de-identified message text.', 'free text', 'blank means an empty/invalid message'),
    'document_context': ('Archived fictional document context from earlier versions.', 'legacy free text', 'blank for current chat turns'),
    'document_context_at_prompt': ('Derived copy of archived document context associated with the student prompt.', 'legacy free text', 'blank for current chat turns'),
    'model_name': ('Model or scripted-source label for an AI turn/summary.', 'OpenAI model, archived model label, or Scripted offline demo', 'blank means unavailable/not generated'),
    'redaction_count': ('Number of identifier-like matches replaced.', 'non-negative integer', '0 means no automated match, not guaranteed anonymity'),
    'created_at': ('UTC creation timestamp.', 'ISO-8601 timestamp', 'blank is invalid'),
    'occurred_at': ('UTC time of the recorded research event.', 'ISO-8601 timestamp', 'blank if unavailable in older records'),
    'submitted_at': ('UTC activity/response/reflection submission timestamp.', 'ISO-8601 timestamp', 'blank is invalid'),
    'explicit_action_id': ('ID of the selected AI-output handling option.', 'activity-specific option ID', 'blank means no captured action'),
    'explicit_action_label': ('Displayed output-handling option.', 'activity-specific option label', 'blank means no captured action'),
    'editing_decision': ('Observed selected editing/rejection intent.', 'selected_revision_action/selected_rejection_action/selected_selective_use/unclear', 'unclear means insufficient captured evidence'),
    'disclosure_decision': ('Observed output-handling choice mentioning disclosure.', 'selected_consider_disclosure/not_asked/unclear', 'not_asked is distinct from no'),
    'question_text': ('Exact required Component 2 reflection question.', 'one of four fixed protocol questions', 'blank is invalid'),
    'prompt_summary': ('OpenAI summary of what the student asked and how prompting changed.', 'AI-generated text', 'blank when generation is pending/ineligible/failed'),
    'output_summary': ('OpenAI summary of assistance supplied and observable verification issues.', 'AI-generated text', 'blank when generation is pending/ineligible/failed'),
    'interaction_summary': ('OpenAI summary of sequence, follow-ups, explicit decisions, and neutral action/self-report differences.', 'AI-generated text', 'blank when generation is pending/ineligible/failed'),
    'ai_use_summary': ('OpenAI summary of observed chatbot use, route transition, counts, selected options, and self-report.', 'AI-generated text grounded in saved records', 'blank when generation is pending/ineligible/failed'),
    'assignment_comparison_summary': ('OpenAI explanation of the deterministic phrase-overlap measures and their limits.', 'AI-generated text; never an authorship or misconduct finding', 'blank when generation is pending/ineligible/failed'),
    'ai_use_required': ('Whether the configured activity requires AI interaction.', '0=no (optional), 1=yes', 'blank is invalid'),
    'observed_chatbot_use': ('Whether at least one non-empty student prompt was actually saved.', '0=no, 1=yes', '0 does not prove AI was not used elsewhere'),
    'final_ai_use_status': ('Final event-based classification, overriding an initial independent choice when a later prompt exists.', 'chatbot_used/no_observed_chatbot_use', 'no_observed_chatbot_use is limited to this platform record'),
    'ai_use_requirement_status': ('Whether saved prompt and response events meet the required or optional interaction configuration.', 'met/prompt_recorded_response_missing/not_met/optional_used/optional_prompt_recorded_response_missing/not_required_not_used', 'not_met applies only where AI use is required'),
    'ai_use_path': ('Observed transition between the initial option and later chatbot events.', 'initial_independent_then_chatbot/initial_ai_then_chatbot/other event-based path', 'initial choice not captured is explicit'),
    'initial_approach_option_id': ('Stable ID of the first captured approach option.', 'ID from the first initial_approach decision', 'blank means not captured'),
    'initial_approach_option_label': ('Displayed wording of the first captured approach option.', 'label from the first initial_approach decision', 'blank means not captured'),
    'student_prompt_count': ('Number of non-empty saved student prompts.', 'non-negative integer', '0 means no observed platform prompt'),
    'ai_response_count': ('Number of non-empty saved AI responses, real or scripted.', 'non-negative integer', '0 means no saved response'),
    'follow_up_prompt_count': ('Saved student prompts linked to an earlier turn.', 'non-negative integer', '0 means no linked follow-up was captured'),
    'ai_response_source': ('Source status of the saved AI replies.', 'real_openai/historical_live_provider/mixed_live_providers/scripted_demo/mixed_real_and_scripted/no_saved_response; archived labels are retained', 'no_saved_response is explicit'),
    'selected_options_json': ('Every research-relevant selected option in decision order.', 'JSON array with sequence, decision type, option ID, and displayed label', 'empty array means no options captured'),
    'self_reported_output_use': ('Exact de-identified answer to Reflection Question 2 about use of AI output.', 'free text self-report', 'blank means unanswered'),
    'assignment_phrase_overlap_percent': ('Percentage of submitted-response five-word sequences also appearing verbatim in saved AI replies.', '0-100 descriptive text overlap', 'blank means comparison unavailable'),
    'shared_5_word_phrase_count': ('Count of submitted-response five-word sequences also found verbatim in saved AI replies.', 'non-negative integer', '0 may mean no overlap or unavailable; read the summary'),
    'assignment_5_word_phrase_count': ('Number of five-word sequences available in the submitted fictional response.', 'non-negative integer', '0 means the response was absent or too short'),
    'longest_shared_phrase_words': ('Length of the longest contiguous word sequence shared with a saved AI response.', 'non-negative integer', '0 means no shared contiguous words or unavailable'),
    'assignment_overlap_summary': ('Deterministic explanation of phrase overlap and its interpretation limit.', 'descriptive text only', 'blank is invalid'),
    'observation_method': ('Versioned method used for event and text-overlap observations.', 'saved_event_and_5_word_phrase_overlap_v1', 'blank is invalid'),
    'observation_review_status': ('Human-review state for normalized observations.', 'pending_researcher_review', 'pending is not approval'),
    'evidence_turn_ids_json': ('Saved turn IDs supporting the generated summaries.', 'JSON array containing existing turn_id values', 'empty array means no evidence cited'),
    'ai_generated': ('Whether the summary was generated by a model.', '0=no, 1=yes', 'blank is invalid'),
    'category': ('Provisional research coding dimension.', 'task_function/student_intent/interaction_pattern/reliance_level/verification_behaviour/disclosure_reasoning/academic_integrity_risk/risk_indicators/responsible_use_indicators', 'blank is invalid'),
    'suggested_value': ('Automated provisional coding suggestion.', 'category-specific permitted value(s)', 'unclear is used when evidence is insufficient'),
    'source_evidence_json': ('Turn/decision/reflection IDs supporting a coding suggestion.', 'JSON array of saved evidence IDs', 'empty array means no direct evidence'),
    'coding_method': ('Rule and coding version used to create a suggestion.', 'method identifier plus coding version', 'blank is invalid'),
    'uncertainty_note': ('Plain-language limitation on the suggestion.', 'free text', 'blank means no note was recorded'),
    'reviewer_note': ('Human review explanation.', 'free text', 'blank means no reviewer note'),
    'updated_at': ('UTC timestamp of the latest coding state.', 'ISO-8601 timestamp', 'blank is invalid'),
    'issue_code': ('Machine-readable data-quality issue.', 'simulated_ai/missing_student_prompt/missing_ai_response/missing_task_response/missing_reflections/identifier_redaction/incomplete_session/privacy_redaction', 'blank is invalid'),
    'severity': ('Data-quality priority.', 'info/warning/critical', 'blank is invalid'),
    'description': ('Neutral explanation of a data-quality issue.', 'free text', 'blank is invalid'),
    'requires_manual_review': ('Whether a researcher must resolve the issue.', '0=no, 1=yes', 'blank is invalid'),
    'resolution_status': ('Researcher resolution of a quality issue.', 'open/resolved/accepted/excluded', 'open means unresolved'),
}


def _dictionary_rows(sheet_columns):
    rows = []
    for sheet, columns in sheet_columns.items():
        for column in columns:
            definition, permitted, missing = DEFINITIONS.get(
                column,
                (column.replace('_', ' ').capitalize() + '.', 'See schema or free text as applicable.', 'Blank = missing; unclear = insufficient evidence; not_applicable = not applicable; skipped = explicitly skipped.')
            )
            rows.append([sheet, column, definition, permitted, missing, CODING_VERSION])
    return rows


def _style_data_sheet(ws, table_index):
    ws.freeze_panes = 'A2'
    ws.auto_filter.ref = ws.dimensions
    ws.row_dimensions[1].height = 28
    for cell in ws[1]:
        cell.fill = PatternFill('solid', fgColor='142B3A')
        cell.font = Font(color='FFFFFF', bold=True)
        cell.alignment = Alignment(vertical='center', wrap_text=True)
    for row in ws.iter_rows(min_row=2):
        for cell in row:
            cell.alignment = Alignment(vertical='top', wrap_text=True)
    for index, column in enumerate(ws.columns, 1):
        sample = list(column)[:80]
        length = max([len(str(cell.value or '')) for cell in sample] + [10])
        header = str(ws.cell(1, index).value or '').lower()
        cap = 65 if any(key in header for key in ('text', 'content', 'summary', 'note', 'answer', 'prompt', 'response',
                                                  'description', 'options', 'snapshot', 'reflection')) else 28
        ws.column_dimensions[get_column_letter(index)].width = min(max(length + 2, 12), cap)
    if ws.max_row > 1 and ws.max_column > 0:
        ref = f'A1:{get_column_letter(ws.max_column)}{ws.max_row}'
        table = Table(displayName=f'MasulTable{table_index}', ref=ref)
        table.tableStyleInfo = TableStyleInfo(name='TableStyleMedium2', showRowStripes=True, showFirstColumn=False, showLastColumn=False)
        ws.add_table(table)


def _add_study_sheets(workbook, dataset):
    tables = build_readable_study_tables(dataset, dataset.get('study_student_numbers'))
    stripes = [PatternFill('solid', fgColor=color) for color in ('FFFFFF', 'F3F6FA')]
    activity_fills = {label: PatternFill('solid', fgColor=color) for label, color in STUDY_ACTIVITY_COLORS.items()}
    for name, rows in tables.items():
        worksheet = workbook.create_sheet(name)
        for row in rows:
            worksheet.append(row)
            # Keep exact saved text while ensuring even strings starting with '=' are not formulas.
            for cell in worksheet[worksheet.max_row]:
                if isinstance(cell.value, str):
                    cell.data_type = 's'
        worksheet.freeze_panes = 'A2'
        worksheet.auto_filter.ref = worksheet.dimensions
        worksheet.sheet_view.showGridLines = False
        worksheet.row_dimensions[1].height = 32
        for index, (field, _, width) in enumerate(STUDY_LAYOUTS[name], 1):
            dimension = worksheet.column_dimensions[get_column_letter(index)]
            dimension.hidden = width is None
            dimension.width = width or 28
            header = worksheet.cell(1, index)
            header.font = Font(bold=True, color='FFFFFF')
            header.fill = PatternFill('solid', fgColor='142B3A')
            header.alignment = Alignment(vertical='center', wrap_text=True)
            if field.startswith('reflection_'):
                header.comment = Comment(REFLECTION_QUESTIONS[int(field[-1]) - 1], 'MASUL Component 2')
        for index, row in enumerate(worksheet.iter_rows(min_row=2, max_row=len(rows)), 2):
            for cell in row:
                cell.alignment = Alignment(vertical='top', wrap_text=True)
                cell.fill = stripes[index % 2]
                if cell.is_date:
                    cell.number_format = STUDY_DATETIME_FORMAT
            row[1].fill = activity_fills.get(row[1].value, stripes[index % 2])
            row[1].font = Font(bold=True, color='142B3A')


def build_study_workbook(dataset):
    """Export the two researcher-facing tabs."""
    workbook = Workbook()
    workbook.remove(workbook.active)
    _add_study_sheets(workbook, dataset)
    output = io.BytesIO()
    workbook.save(output)
    return output.getvalue()


def build_workbook(dataset, approved_only=False):
    wb = Workbook()
    wb.remove(wb.active)
    _add_study_sheets(wb, dataset)
    sheet_columns = {}

    specifications = [
        ('01_Sessions', 'sessions', ['session_code','consent_status','completion_status','mode','synthetic','protocol_version','client_version','activity_count','privacy_review_status','exclusion_status','created_at','completed_at']),
        ('02_Activities', 'activities', ['activity_pk','session_code','activity_id','scenario_version','ai_tool','conversation_id','completion_status','prompt_count','real_ai_turn_count','simulated_ai_turn_count','privacy_selfcheck','submitted_at']),
        ('03_Decisions', 'decisions', ['decision_id','session_code','activity_id','decision_sequence','decision_type','scenario_context','options_presented_json','selected_option_id','selected_option_label','observed_action','self_reported','source_turn_id','occurred_at']),
        ('04_AI_Turns', 'turns', ['turn_id','session_code','activity_id','conversation_id','turn_number','pair_number','follow_up_to_turn_id','role','content','document_context','model_name','simulated','redaction_applied','redaction_count','created_at','conversation_kind','dialogue_stage','response_source']),
        ('06_Task_Responses', 'task_responses', ['response_id','session_code','activity_id','scenario_version','response_text','explicit_action_id','explicit_action_label','editing_decision','verification_decision','disclosure_decision','redaction_applied','redaction_count','submitted_at']),
        ('07_Reflections', 'reflections', ['reflection_id','session_code','activity_id','question_number','question_text','answer_text','redaction_applied','redaction_count','submitted_at']),
        ('08_AI_Summaries', 'summaries', [
            'summary_id','session_code','activity_id','summary_review_label','observed_actions_summary','self_reported_summary',
            'reviewed_observed_actions','reviewed_self_report','evidence_model_name','evidence_generated_at','summary_reviewed_at',
            'generation_status','human_review_status','analysis_note','reviewer_note','ai_use_required','observed_chatbot_use',
            'final_ai_use_status','ai_use_requirement_status','ai_use_path','initial_approach_option_id','initial_approach_option_label',
            'student_prompt_count','ai_response_count','follow_up_prompt_count','ai_response_source','selected_options_json',
            'self_reported_output_use','assignment_phrase_overlap_percent','shared_5_word_phrase_count','assignment_5_word_phrase_count',
            'longest_shared_phrase_words','assignment_overlap_summary','observation_method','observation_review_status',
            'prompt_summary','output_summary','interaction_summary','ai_use_summary','assignment_comparison_summary',
            'evidence_turn_ids_json','model_name','ai_generated','generated_at',
        ]),
        ('09_Research_Coding', 'coding', ['coding_id','session_code','activity_id','category','suggested_value','source_evidence_json','coding_method','confidence','uncertainty_note','human_review_status','reviewed_value','reviewer_note','updated_at']),
        ('10_Data_Quality', 'quality', ['quality_id','session_code','activity_id','issue_code','severity','description','requires_manual_review','resolution_status','created_at'])
    ]
    for sheet_name, key, columns in specifications:
        sheet_columns[sheet_name] = columns
        ws = wb.create_sheet(sheet_name)
        ws.append(columns)
        records = dataset.get(key, [])
        if key == 'turns':
            records = [{**row, 'conversation_kind': 'academic_ai'} for row in records]
            records.extend({**row, 'conversation_kind': 'scenario_dialogue',
                            'created_at': row.get('occurred_at'),
                            'redaction_applied': int(bool(row['redaction_count']))}
                           for row in dataset.get('dialogue_turns', []))
            records.sort(key=lambda row: (row['session_code'], row['activity_id'], row['conversation_kind'], row['turn_number']))
        elif key == 'summaries':
            records = [_summary_cells(row, approved_only) for row in records]
        for row in _rows(records, columns):
            ws.append(row)

    pair_columns = ['session_code','activity_id','conversation_id','pair_number','student_turn_id','student_prompt','document_context_at_prompt','ai_turn_id','ai_response','follow_up_to_turn_id','model_name','simulated','pair_complete']
    sheet_columns['05_Prompt_Response_Pairs'] = pair_columns
    pair_ws = wb.create_sheet('05_Prompt_Response_Pairs', 4)
    pair_ws.append(pair_columns)
    for row in _rows(_pairs(dataset.get('turns', [])), pair_columns):
        pair_ws.append(row)

    dictionary_columns = ['worksheet','column','definition','permitted_values','missing_value_convention','coding_version']
    sheet_columns['11_Data_Dictionary'] = dictionary_columns
    dictionary = wb.create_sheet('11_Data_Dictionary')
    dictionary.append(dictionary_columns)
    for row in _dictionary_rows(sheet_columns):
        dictionary.append([safe_excel(value) for value in row])

    overview = wb.create_sheet('12_Overview')
    sessions = dataset.get('sessions', [])
    activities = dataset.get('activities', [])
    turns = dataset.get('turns', [])
    coding = dataset.get('coding', [])
    decisions = dataset.get('decisions', [])
    option_selections = [row for row in decisions if row.get('observed_action') == 'selected_option']
    quality = dataset.get('quality', [])
    summaries = dataset.get('summaries', [])
    real_student_prompts = [turn for turn in turns if turn['role'] == 'student' and not any(
        other['conversation_id'] == turn['conversation_id'] and other.get('pair_number') == turn.get('pair_number') and other['role'] == 'ai' and other['simulated']
        for other in turns
    )]
    followups = sum(bool(turn.get('follow_up_to_turn_id')) for turn in real_student_prompts)
    function_counts = Counter()
    category_counts = Counter()
    for code in coding:
        if code['category'] == 'task_function':
            for value in code['suggested_value'].split('|'):
                function_counts[value] += 1
        category_counts[f"{code['category']}: {code.get('reviewed_value') or code['suggested_value']}"] += 1
    stats = [
        ('Export scope', 'review-approved only' if approved_only else 'all synthetic/demo review records'),
        ('Component', '2 only'),
        ('Complete sessions', sum(row['completion_status'] == 'complete' for row in sessions)),
        ('Incomplete sessions', sum(row['completion_status'] != 'complete' for row in sessions)),
        ('Activity records', len(activities)),
        ('Real AI responses', sum(row['role'] == 'ai' and not row['simulated'] for row in turns)),
        ('Scripted AI responses (excluded from real-AI statistics)', sum(row['role'] == 'ai' and row['simulated'] for row in turns)),
        ('Average real prompts per activity', round(len(real_student_prompts) / len(activities), 2) if activities else 0),
        ('Follow-up prompt frequency', round(followups / len(real_student_prompts), 3) if real_student_prompts else 0),
        ('Activities with observed chatbot use', sum(row.get('final_ai_use_status') == 'chatbot_used' for row in summaries)),
        ('Initial independent choice followed by chatbot use', sum(row.get('ai_use_path') == 'initial_independent_then_chatbot' for row in summaries)),
        ('Required AI-use records not met', sum(bool(row.get('ai_use_required')) and row.get('ai_use_requirement_status') != 'met' for row in summaries)),
        ('Assignment phrase-overlap comparisons available', sum(row.get('assignment_phrase_overlap_percent') is not None for row in summaries)),
        ('Observed verification option selections', sum(row['selected_option_id'] in ('revise_verify','check_first','check_information','references') for row in decisions)),
        ('Activity 2 AI-tab visits', sum(row.get('observed_action') == 'opened_tool' for row in decisions)),
        ('Self-reported AI output-handling reflections', sum(row['question_number'] == 2 and bool(str(row['answer_text']).strip()) for row in dataset.get('reflections', []))),
        ('Disclosure-intention coding records', sum(row['category'] == 'disclosure_reasoning' for row in coding)),
        ('Records requiring manual review', len({row['session_code'] for row in quality if row['requires_manual_review'] and row['resolution_status'] == 'open'})),
        ('Pending coding suggestions', sum(row['human_review_status'] == 'pending' for row in coding)),
        ('Interpretation warning', 'Automated summaries and codes are provisional research aids, never grades or misconduct findings.'),
    ]
    overview.append(['Metric', 'Value'])
    for row in stats:
        overview.append([safe_excel(value) for value in row])
    function_start = overview.max_row + 3
    overview.cell(function_start, 1, 'Prompting function')
    overview.cell(function_start, 2, 'Frequency')
    for label, count in sorted(function_counts.items()):
        overview.append([safe_excel(label), count])
    decision_start = overview.max_row + 3
    overview.cell(decision_start, 1, 'Selected academic option')
    overview.cell(decision_start, 2, 'Frequency')
    for label, count in Counter(row['selected_option_label'] for row in option_selections).most_common():
        overview.append([safe_excel(label), count])
    coding_start = overview.max_row + 3
    overview.cell(coding_start, 1, 'Provisional/reviewed coding category')
    overview.cell(coding_start, 2, 'Frequency')
    for label, count in category_counts.most_common(20):
        overview.append([safe_excel(label), count])
    if function_counts:
        chart = BarChart()
        chart.title = 'Prompting functions (provisional)'
        chart.add_data(Reference(overview, min_col=2, min_row=function_start, max_row=function_start + len(function_counts)), titles_from_data=True)
        chart.set_categories(Reference(overview, min_col=1, min_row=function_start + 1, max_row=function_start + len(function_counts)))
        chart.height, chart.width = 8, 14
        overview.add_chart(chart, 'D2')
    if decisions:
        chart = PieChart()
        chart.title = 'Recorded academic decision patterns'
        decision_count = len(set(row['selected_option_label'] for row in option_selections))
        chart.add_data(Reference(overview, min_col=2, min_row=decision_start, max_row=decision_start + decision_count), titles_from_data=True)
        chart.set_categories(Reference(overview, min_col=1, min_row=decision_start + 1, max_row=decision_start + decision_count))
        chart.height, chart.width = 8, 14
        overview.add_chart(chart, 'D18')
    overview.freeze_panes = 'A2'
    overview.column_dimensions['A'].width = 54
    overview.column_dimensions['B'].width = 82
    for row in overview.iter_rows():
        for cell in row:
            cell.alignment = Alignment(vertical='top', wrap_text=True)
    for header_row in (1, function_start, decision_start, coding_start):
        for cell in overview[header_row][:2]:
            cell.fill = PatternFill('solid', fgColor='142B3A')
            cell.font = Font(color='FFFFFF', bold=True)

    for index, name in enumerate(SHEETS[:-1], 1):
        _style_data_sheet(wb[name], index)
    study_sheets = [wb[name] for name in STUDY_LAYOUTS]
    wb._sheets = [*study_sheets, *(wb[name] for name in SHEETS)]
    for name in SHEETS:
        wb[name].sheet_state = 'hidden'
    wb.active = 0
    buffer = io.BytesIO()
    wb.save(buffer)
    return buffer.getvalue()
