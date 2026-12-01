"""UTC timestamps for recorded research events."""

from datetime import datetime, timezone


def event_timestamp(value, *, required=False):
    if value is None and not required:
        return None
    if not isinstance(value, str) or len(value) > 40 or 'T' not in value:
        raise ValueError('Invalid research event timestamp.')
    try:
        parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
        if parsed.tzinfo is not None:
            return parsed.astimezone(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
    except (ValueError, OverflowError):
        pass
    raise ValueError('Invalid research event timestamp.')
