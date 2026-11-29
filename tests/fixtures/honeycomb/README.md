Pure `archive_exports` output from `pw-shelves-honeycomb` commit
`b0e422da2c03b8027c09f294ceb8be0402ef48b8`. No SVG, FreeCAD runtime or output directory is needed.
Default: 36 full-cell boards, 72 miters. Mixed: 12 boards, 4 panels, 2 full cells,
2 half cells, 18 miters. Fixture generation reads the source worktree only:

```sh
cd /tmp
PYTHONPATH=/home/abd/PycharmProjects/pw-shelves-honeycomb python3 -B \
  /absolute/deepnest/tests/generate-honeycomb-fixtures.py /tmp/honeycomb-fixtures
```

Compare regenerated files with the committed fixtures before replacing them.
