"""Display-only invocation trace. Never changes tool authorization or results."""
import json
import re
import hashlib

SENSITIVE = re.compile(r'password|secret|token|authorization|cookie|credential|api.?key', re.I)
TOKEN = re.compile(r'Bearer\s+\S+|\b(?:sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9_]{12,}|sombra_(?:scope_)?[A-Za-z0-9_-]{16,})', re.I)


def clean(value, depth=0, text_limit=8000):
    if depth > 6:
        return '[Вложенные данные сокращены]'
    if isinstance(value, dict):
        return {str(key)[:120]: '[Скрыто]' if SENSITIVE.search(str(key)) else clean(item, depth + 1)
                for key, item in list(value.items())[:64]}
    if isinstance(value, (list, tuple)):
        return [clean(item, depth + 1) for item in value[:64]]
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
        except (ValueError, TypeError):
            parsed = None
        if isinstance(parsed, (dict, list)):
            return clean(parsed, depth + 1)
        if value.startswith('data:') or (len(value) > 512 and re.fullmatch(r'[A-Za-z0-9+/=\r\n]+', value)):
            return '[Двоичные данные]'
        text = re.sub(r'(?im)((?:proxy-)?authorization|(?:set-)?cookie)(\s*:\s*)[^\r\n]*', r'\1\2[Скрыто]', value)
        text = TOKEN.sub('[Скрыто]', text)
        # Also remove credentials embedded in URL queries and env-style text results.
        text = re.sub(r'''(?i)((?:[A-Za-z0-9_]*(?:password|secret|token|api[_-]?key)|authorization|cookie)\s*[=:]\s*)(?:"[^"]*"|'[^']*'|[^\s&,;]+)''', r'\1[Скрыто]', text)
        text = re.sub(r'(?i)([?&]key=)[^&\s]+', r'\1[Скрыто]', text)
        return text[:text_limit] + ('\n[Текст сокращён]' if len(text) > text_limit else '')
    return value if value is None or isinstance(value, (bool, int, float)) else '[Неподдерживаемые данные]'


def publish(event):
    from .shared_host import INVOCATION
    binding = INVOCATION.get()
    if binding is None:
        return
    adapter, scope, update_id = binding
    current = scope.get('current')
    if adapter._scope() is not scope or not current or str(current.get('id')) != str(update_id):
        return
    try:
        adapter.authorize()
        if len(json.dumps(event, ensure_ascii=False).encode()) > 32000:
            for key in ('arguments', 'result'):
                if key in event:
                    event[key] = '[Большой объём данных сокращён]'
        adapter.broker.call('bot_trace_event', update_id=current['id'], event=event)
    except Exception:
        pass  # Trace failure must never fail or retry the actual tool operation.


def tool_event(name, args, call_id, *, result=None, status='running'):
    if not isinstance(name, str) or not call_id:
        return
    event = {'id': str(call_id)[:128], 'kind': 'tool', 'name': name[:120],
             'status': status, 'arguments': clean(args)}
    if status != 'running':
        event['result'] = clean(result)
    publish(event)


def reasoning_event(**kwargs):
    message = kwargs.get('assistant_message')
    text = message.get('reasoning_content') if isinstance(message, dict) else getattr(message, 'reasoning_content', None)
    if isinstance(text, str) and text.strip():
        # This is the text exposed by the SDK, never opaque/encrypted reasoning.
        session = hashlib.sha256(str(kwargs.get('session_id', '')).encode()).hexdigest()[:12]
        publish({'id': 'reasoning:' + session + ':' + str(kwargs.get('api_call_count', 0)),
                 'kind': 'reasoning', 'text': clean(text, text_limit=30000)})
