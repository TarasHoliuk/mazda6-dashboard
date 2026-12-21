import json
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent/'worker'))
import providers as p
import codex_bridge as b


def reject(f):
    try:
        f()
    except ValueError:
        return
    raise AssertionError('accepted invalid response')


reject(lambda: b.verify_events(b'{"type":"item.started","item":{"type":"command_execution"}}'))
reject(lambda: b.verify_events(b'{"type":"turn.failed"}'))
reject(lambda: b.documents({'groups':[]}, 1, ''))
reject(lambda: b.validate(float('nan'), b.NUM))
reject(lambda: b.validate(True, b.NUM))
reject(lambda: b.validate({'query':'x','execute':'sql'}, b.CHAT))
g={key:('' if spec==b.STR else [] if spec.get('type')=='array' else None)
   for key,spec in b.DOCS['properties']['groups']['items']['properties'].items()}
g.update(document='visit',pages=[1],action='attach',date='2026-10-12')
assert b.documents({'groups':[g]},1,'')['groups'][0]['doc']['action']=='auto'
reject(lambda: b.documents({'groups':[g,g]},2,''))
reject(lambda: b.documents({'groups':[dict(g,date='2025-02-30')]},1,''))
reject(lambda: b.documents({'groups':[dict(g,pages=[1,2,3,4])]},4,''))
with tempfile.TemporaryDirectory() as d:
    root=Path(d)
    (root/'enabled').touch()
    clean={'mode':'chat','text':'перевірка'}
    job={**clean,'id':'omitted','ticket':'omitted','token':'omitted'}
    with patch.object(p,'BASE',root),patch.object(b,'BASE',root),patch.object(p,'local',return_value={}) as local:
        assert p.process_job(job)['provider']=='local' # no login
        local.assert_called_once_with(clean)
        for err in [TimeoutError(), ConnectionError(),RuntimeError('usage limit'),ValueError('schema')]:
            local.reset_mock()
            with patch.object(p,'codex',side_effect=err) as primary:
                assert p.process_job(job)['provider']=='local'
                primary.assert_called_once_with(clean)
                local.assert_called_once_with(clean)
        local.reset_mock()
        with patch.object(p,'codex',return_value={'provider':'codex'}):
            assert p.process_job(job)['provider']=='codex'
            local.assert_not_called()
print('PASS provider isolation, invalid schema, page coverage, tool denial and single fallback')
