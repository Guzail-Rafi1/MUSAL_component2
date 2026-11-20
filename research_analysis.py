"""Qwen-only, evidence-checked Component 2 research summaries."""
from __future__ import annotations

import json
import urllib.request


SYSTEM = """You support qualitative research coding. Summarise only the supplied
de-identified Component 2 record. Do not infer intent, verification, understanding,
copying, misconduct, correctness, or facts not explicitly recorded. Use 'unclear'
when evidence is insufficient. A selected button is an observed choice, not proof
that an action was completed. Never score, grade, diagnose, or identify a person.
The supplied deterministic observation may describe saved chatbot events and exact
five-word phrase overlap. Treat overlap as a descriptive text comparison only; it
cannot establish copying, authorship, reliance, understanding, or misconduct.
Return strict JSON with exactly: prompt_summary, output_summary,
interaction_summary, ai_use_summary, assignment_comparison_summary,
evidence_turn_ids. Each summary must be brief. Evidence IDs must come from the
supplied turns. Mark uncertainty plainly."""


def _request(ollama_url, model, research_input, timeout=75):
    prompt = (
        'Create the three requested research summaries. Prompt summary: describe requested '
        'functions and changes across turns. Output summary: describe assistance provided and '
        'observable verification-related issues without asserting a source is false. Interaction '
        'summary: describe sequence, follow-ups, explicit decisions, and neutral differences between '
        'actions and self-report. AI-use summary: state whether an actual saved student prompt establishes '
        'observed chatbot use, including an initial-independent-to-chatbot transition where recorded; list '
        'prompt/response/follow-up counts, selected options, and the participant\'s output-use reflection. '
        'Assignment comparison summary: report only the supplied verbatim phrase-overlap measures and their '
        'limitations. Do not estimate an AI-written percentage or make an authorship finding. JSON record follows:\n' +
        json.dumps(research_input, ensure_ascii=False, separators=(',', ':'))
    )
    body = json.dumps({
        'model': model, 'stream': False, 'format': 'json',
        'messages': [{'role': 'system', 'content': SYSTEM}, {'role': 'user', 'content': prompt}],
        'options': {'temperature': 0.1, 'num_predict': 650}
    }).encode('utf-8')
    request = urllib.request.Request(
        ollama_url.rstrip('/') + '/api/chat', data=body,
        headers={'Content-Type': 'application/json'}, method='POST'
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        result = json.load(response)
    return json.loads(result['message']['content'])


def validate_summary(result, allowed_turn_ids):
    if not isinstance(result, dict):
        raise ValueError('Summary response is not an object.')
    expected = {
        'prompt_summary', 'output_summary', 'interaction_summary', 'ai_use_summary',
        'assignment_comparison_summary', 'evidence_turn_ids'
    }
    if set(result) != expected:
        raise ValueError('Summary response has unexpected fields.')
    for field in ('prompt_summary', 'output_summary', 'interaction_summary', 'ai_use_summary', 'assignment_comparison_summary'):
        if not isinstance(result[field], str) or not result[field].strip() or len(result[field]) > 3000:
            raise ValueError(f'Invalid {field}.')
    evidence = result['evidence_turn_ids']
    if not isinstance(evidence, list) or any(item not in allowed_turn_ids for item in evidence):
        raise ValueError('Summary cited unknown conversation evidence.')
    result['evidence_turn_ids'] = list(dict.fromkeys(evidence))
    return result


def analyze_pending(store, ollama_url, model, session_code=None, activity_id=None, limit=4):
    """Generate only from real saved turns; never substitute scripted summaries."""
    outcomes = []
    for row in store.pending_analysis(session_code, activity_id)[:limit]:
        sid, aid = row['session_code'], row['activity_id']
        research_input = store.analysis_input(sid, aid)
        turns = (research_input or {}).get('turns', [])
        if not research_input or not turns:
            store.mark_summary(sid, aid, 'error', 'No saved conversation turns were available.')
            outcomes.append({'session_code': sid, 'activity_id': aid, 'status': 'error'})
            continue
        if any(turn['simulated'] for turn in turns if turn['role'] == 'ai'):
            store.mark_summary(sid, aid, 'not_eligible_simulated', 'Scripted demo replies are never analysed as Qwen interactions.')
            outcomes.append({'session_code': sid, 'activity_id': aid, 'status': 'not_eligible_simulated'})
            continue
        try:
            result = validate_summary(_request(ollama_url, model, research_input), {turn['turn_id'] for turn in turns})
            store.save_summary(sid, aid, result, model)
            outcomes.append({'session_code': sid, 'activity_id': aid, 'status': 'generated'})
        except Exception as error:
            store.mark_summary(sid, aid, 'pending_model_unavailable', f'Qwen analysis pending: {type(error).__name__}.')
            outcomes.append({'session_code': sid, 'activity_id': aid, 'status': 'pending_model_unavailable'})
    return outcomes
