import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'worker'))
import wakeup

with TemporaryDirectory() as tmp, patch.object(wakeup, 'marker', Path(tmp)/'processing'), \
     patch.object(wakeup, 'switch',return_value=True) as switch, patch.object(wakeup,'prepare'):
    wakeup.recover()
    assert not switch.called
    try:
        with wakeup.processing():
            assert wakeup.marker.exists()
            raise TimeoutError()
    except TimeoutError:
        pass
    assert [c.args for c in switch.call_args_list]==[(True,),(False,)]
    assert not wakeup.marker.exists()
    wakeup.marker.touch()
    wakeup.recover()
    assert not wakeup.marker.exists()
    assert switch.call_args.args==(False,)
print('PASS CPU release on timeout and restart')
