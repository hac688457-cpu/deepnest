"""Run from a temp cwd with python3 -B and PYTHONPATH pointing to the source worktree."""
import sys
from pathlib import Path
from models.honeycomb_shelf.production import archive_exports

assert sys.dont_write_bytecode, 'Use python3 -B to leave the source worktree untouched'
output = Path(sys.argv[1]).resolve()
output.mkdir(parents=True, exist_ok=True)
for name, values in [('default', {}), ('mixed', dict(ROWS=2, COLS=2, MODIFY_ENABLED=True,
        PANEL_LEFT=True, PANEL_RIGHT=True, PANEL_TOP=True, PANEL_BOTTOM=True))]:
    payload = archive_exports(values)['production/honeycomb_shelf_part_map.json']
    (output/(name+'.json')).write_bytes(payload)
    print(name, len(payload))
