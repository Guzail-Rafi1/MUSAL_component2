"""Local citation checks for researcher review of archived summaries."""
from __future__ import annotations

from research_privacy import redact_text


SUMMARY_LABELS = {
    'pending': 'AI-generated — Pending Researcher Review',
    'approved': 'AI-generated — Researcher Approved',
    'edited': 'AI-generated — Researcher Edited',
    'rejected': 'AI-generated — Researcher Rejected',
}
SECTIONS = ('observed_actions', 'self_reported')

def evidence_by_section(record):
    observed = {record['activity']['activity_pk']}
    reported = {reflection['reflection_id'] for reflection in record['reflections']}
    for turn in record['turns'] + record['dialogue_turns']:
        observed.add(turn['turn_id'])
        if turn['role'] == 'student':
            reported.add(turn['turn_id'])
    for decision in record['decisions']:
        section = reported if decision['self_reported'] else observed
        section.add(decision['decision_id'])
    if record['task_response']:
        response_id = record['task_response']['response_id']
        observed.add(response_id)
        reported.add(response_id)
    return {'observed_actions': observed, 'self_reported': reported}


def validate_summary(result, allowed_evidence):
    if not isinstance(result, dict) or set(result) != set(SECTIONS):
        raise ValueError('A summary needs observed actions and self-reported findings.')
    validated = {}
    for section in SECTIONS:
        findings = result[section]
        if not isinstance(findings, list) or not 1 <= len(findings) <= 3:
            raise ValueError('Each summary section needs one to three findings.')
        validated[section] = []
        for finding in findings:
            if not isinstance(finding, dict) or set(finding) != {'text', 'evidence_ids'}:
                raise ValueError('Each finding needs text and supporting record IDs.')
            text, evidence = finding['text'], finding['evidence_ids']
            if not isinstance(text, str) or len(text) > 600:
                raise ValueError('A finding must be between 1 and 600 characters.')
            text = redact_text(text, len(text))[0].strip()
            if not text:
                raise ValueError('A finding must be between 1 and 600 characters.')
            if not isinstance(evidence, list) or len(evidence) > 12 or any(
                not isinstance(item, str) or item not in allowed_evidence[section] for item in evidence
            ):
                raise ValueError('A finding cited an ID outside its activity or evidence section.')
            if not evidence and text not in ('Not observed', 'Unclear'):
                raise ValueError('Cite a supporting record ID for each finding.')
            validated[section].append({'text': text, 'evidence_ids': list(dict.fromkeys(evidence))})
    return validated
