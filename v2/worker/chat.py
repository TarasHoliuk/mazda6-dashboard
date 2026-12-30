"""Read a search phrase and literal amounts. Never give the model record IDs or tools."""
import json
import sys
from pathlib import Path
sys.path.append(str(Path(__file__).resolve().parent.parent))


def interpret(text):
    from codex_bridge import split_history
    text, _ = split_history(text)
    import lab
    keys = ['query', 'old', 'new']
    schema = dict(type='object', properties={k: dict(type='string') for k in keys},
                  required=keys, additionalProperties=False)
    prompt = ('Extract search terms from a Ukrainian vehicle expense correction. Return JSON. '
              'query: short item or service name copied from the user. old: previous approximate price. '
              'new: explicitly requested replacement price. Copy each amount as written without currency. '
              'Use empty strings for missing fields. Never invent numbers. '
              'Example: Купив шини десь за 3000, зміни на 3100 -> {"query":"шини","old":"3000","new":"3100"}')
    request = dict(model='local', temperature=0, max_tokens=108,
                   chat_template_kwargs={'enable_thinking':False},
                   messages=[dict(role='system',content=prompt),dict(role='user',content=text)],
                   response_format={'type':'json_object','schema':schema})
    c = lab.connect()
    try:
        c.timeout = 75
        c.request('POST','/v1/chat/completions',json.dumps(request),lab.auth())
        out = json.loads(json.load(c.getresponse())['choices'][0]['message']['content'])
        return {k: v if len(v)<=100 and v.casefold() in text.casefold() else ''
                for k,v in ((k,out[k].strip()) for k in keys)}
    finally:
        c.close()
