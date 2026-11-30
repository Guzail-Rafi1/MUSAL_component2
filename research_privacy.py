"""Basic identifier screening shared by research intake and analysis."""

import re


MASKS = [
    (re.compile(r'(?i)\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b'), '[REDACTED EMAIL]'),
    (re.compile(r'(?i)\b(?:https?://|www\.)\S+'), '[REDACTED URL]'),
    (re.compile(r'(?i)\b(?:student\s*(?:id|number)|sid)\s*[:#-]?\s*[A-Z0-9-]{5,}\b'), '[REDACTED ID]'),
    (re.compile(r'(?<!\w)sk-[A-Za-z0-9_-]{20,}'), '[REDACTED KEY]'),
    (re.compile(r'(?<!\w)\+?\d[\d\s().-]{8,}\d(?!\w)'), '[REDACTED NUMBER]'),
]


def redact_text(value, limit=8000):
    text = str(value if isinstance(value, str) else '')[:limit].replace('\x00', '')
    count = 0
    for regex, replacement in MASKS:
        text, found = regex.subn(replacement, text)
        count += found
    return text, count
