"""Resolve hints only. No database access or tools for the model."""
import json
import sys
from pathlib import Path
sys.path.append(str(Path(__file__).resolve().parent.parent))


def hints(message):
    import lab
    text = message[:1500].strip()
    if not text:
        return {}
    request = {
        'model':'local', 'temperature':0, 'max_tokens':48,
        'chat_template_kwargs':{'enable_thinking':False},
        'messages':[
            {'role':'system','content':'Return JSON only. Extract a workshop mentioned in the Ukrainian request verbatim, or empty string. order: first for перший, last for останній, otherwise any. Never guess.'},
            {'role':'user','content':text}],
        'response_format':{'type':'json_object','schema':{
            'type':'object','properties':{
                'service':{'type':'string'},
                'order':{'enum':['first','last','any']}},
            'required':['service','order'],'additionalProperties':False}}}
    try:
        c=lab.connect()
        try:
            c.request('POST','/v1/chat/completions',json.dumps(request),lab.auth())
            result=json.loads(json.load(c.getresponse())['choices'][0]['message']['content'])
        finally:
            c.close()
        name=result['service'].strip()
        if len(name)>80 or name.casefold() not in text.casefold():
            name=''
        order=result['order']
        if (order=="first" and not any(s in text.lower() for s in ("перш","найраніш","first"))) or (order=="last" and not any(s in text.lower() for s in ("останн","найпізніш","last"))) or order not in ("first","last","any"):
            order='any'
        return dict(service=name,order=order)
    except Exception:
        return {}
