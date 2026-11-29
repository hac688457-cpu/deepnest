# Honeycomb CNC perimeter split acceptance

Baseline: `69b3663c0f3c78c956eb0bbe560f92d94e8bb24f`.
Branch: `feature/cnc-multi-tool-nesting`, repository `hac688457-cpu/deepnest`.
The commit containing this report is the tested change; its exact hash and final
remote verification are recorded in `/tmp/deepnest-multi-tool-split/COMMIT` and
`/tmp/deepnest-multi-tool-split/logs/push-verify.log` after commit/push.
No agents or nested Codex were used.

## Change

Only the production adapter's internal machining metadata and final CNC DXF
conversion changed. No public JSON schema, FreeCAD exports, solver, spacing,
preview geometry, UI or user settings changed. Closed stock geometry is retained
for nesting. Immutable `cutOutline` / `replacesEdge` metadata identifies each
validated start/end axis on that particular source part. Export validates the
actual closed contour, including parser winding/start-point changes, and refuses
ambiguous, duplicate, unknown or inconsistent edge declarations before writing.
Generic unmarked operations remain additive.

Zero bevels produce one closed OUTER_CUT rectangle; one bevel produces one open
three-side path; two bevels produce two separate opposite open sides. Exact
MITER_CUT axes replace their perimeter edges once. OUTER_CUT follows CCW in final
DXF XY, with material left and outside right. Ordinary PART_* and optional
SHEET_BOUNDARIES retain their existing behavior.

## Isolated artifact

Executable:
`/tmp/deepnest-multi-tool-split/build/deepnest-v1.5.6-linux-x64/deepnest-v1.5.6`

Build source/dependencies: `/tmp/deepnest-multi-tool-split/source`.
Copied the previous isolated source/dependency tree, updated the two runtime
files, ran its TypeScript compiler, then electron-packager (Linux x64,
Deepnest 1.5.6 / Electron 34.5.5). Existing native dependencies were reused and
exercised by the real solver. Packaging cache was explicitly redirected to /tmp;
an initial packaging attempt failed because the default HOME cache was read-only.
No global dependency installation or native module changes were needed.

`logs/runtime-match.log` confirms 107 tracked runtime/assets files byte-identical
between this worktree, isolated source and packaged app, 21 compiled output files
identical, and 35 packaged native module files identical to the isolated source.
The source lockfile also matches (packager omits it from the app).
Runtime SHA256:

- main/cnc-dxf.js: `164e4dc68d3f006d646023dead0b7a0b6280a022fe7f21abd99ec81d2965fb18`
- main/production-json.js: `6acf0b241b714320e4f33e18866ab5345efe77fdf4b2144d5570ef671ed8b8d4`

Nothing was installed into Downloads; the working app, launcher and its configured
chrome-sandbox were untouched. The new package's chrome-sandbox remains as built
(mode 0755, owned by abd). Test launch flags include --no-sandbox only in automation.
No main/stable/beta branch was changed.

## Checks and evidence

All new evidence below is under `/tmp/deepnest-multi-tool-split`.

- `logs/unit.log`: PRODUCTION_JSON_VALIDATION_AND_TRANSFORMS_OK (20 cases),
  CNC_DXF_TEST_OK, CNC_DXF_SHEETS_TEST_OK. Covers 25.4/72/90/96 drawing scales,
  0/90/180/270/37.25 degree rotations, zero/start-only/end-only/two bevels,
  explicit open/closed entity and vertex counts, exact directed remaining sides,
  perimeter lengths and exact axis endpoints, two sheets with nonzero origins
  and combined gap, quantities, mixed ordinary parts, all-straight output,
  reversed/cyclic parser outlines, malformed outlines/metadata, generic interior
  operations on tagged and untagged geometry, existing schema/stale/incomplete/
  duplicate-placement validation, and existing collision/cleanup checks.
- `logs/audit-transforms.log`: PRODUCTION_INDEPENDENT_TRANSFORMS_OK
  (20 cases, 60 R12 files). Independent ezdxf checks every combined and separate
  synthetic export in `transforms/`: flags, lengths, directed CCW remaining sides,
  exact axes, each original perimeter side exactly once and no extra closure.
- `logs/sheet-margin.log`: SHEET_MARGIN_SOLVER_OK using isolated NODE_PATH.
  Existing synthetic harness prints NaN utilisation; geometric assertions pass.
- `logs/tsc.log`, `logs/package.log`, `logs/diff-check.log`: isolated compile,
  packaging, JS syntax checks and git diff --check passed.
- Real Electron/parser/native solver/menu checks used a private Xvfb on `:102`
  and new HOME/XDG config/cache/nesting directories per run. No desktop :0 use.
  Open/save/message dialogs were substituted. Added deep-freeze checks and real
  menu refusal tests: unknown replacement metadata creates no combined or sheet
  files (`refused/` directories stay empty). Existing atomic import rollback,
  stale/partial export and legacy menu refusals also pass.

Final packaged Electron results and independent audits:

| Run | Output directory (under root above) | Placed per sheet | Combined production OUTER (closed/open) | MITER | Ordinary |
| --- | --- | --- | --- | --- | --- |
| default mm | electron-default-zkNd26/output | 11,11,9,5 | 72 (0/72) | 72 | 0 |
| actual mixed fixture + repeated identical variants, qty=2 | electron-mixed-0hbnhB/output | 6,8,8,11,12,5 | 64 (12/52) | 52 | 2 |
| default inch UI | electron-default-daWein/output | 11,12,10,3 | 72 (0/72) | 72 | 0 |

Logs: `logs/electron-default-final.log`, `logs/electron-mixed.log`,
`logs/electron-inch.log`, `logs/audit-default.log`, `logs/audit-mixed.log`,
`logs/audit-inch.log`. Every combined and all 14 separate final sheet DXFs pass
independent original-JSON-coordinate checks and ezdxf R12 audit with no errors.
Mixed includes the real 16-part fixture, two imports of four identical geometry
variants with 0/start/end/2 bevels, table sorting, repeated source IDs and one
ordinary SVG, each quantity two: 50 instances total, 48 production plus 2 ordinary.
Its first sheet has four closed production contours, two ordinary contours and
zero miter entities. All final audits report minimum sheet edge >=3.999994 mm and
spacing >=8.000000 mm (existing numerical audit tolerance 0.001 mm).
Screenshots, console/dialog logs and source/placement records remain in each
output directory. The earlier default-coHslp run also passed, before the final
adapter coordinate-preservation refinement; final acceptance uses the runs above.

Reproduce independent checks using:

```sh
PYTHONPATH=/tmp/deepnest-multi-tool/python XDG_CACHE_HOME=/tmp/deepnest-multi-tool-split/cache \
 python3 -B tests/audit-production-dxf.py /tmp/deepnest-multi-tool-split/electron-mixed-0hbnhB/output
PYTHONPATH=/tmp/deepnest-multi-tool/python XDG_CACHE_HOME=/tmp/deepnest-multi-tool-split/cache \
 python3 -B tests/audit-production-dxf.py --transforms /tmp/deepnest-multi-tool-split/transforms
```

Reviewed tests/electron-production-native.cjs; native GTK dialogs/menu plumbing
were unchanged and their prior acceptance was not repeated, as requested.
The full legacy npm/Playwright suite was not run. No CAM/tool/physical CNC test
was performed. These are nominal lines, not a safe ready-to-run toolpath.
CAM must run through-thickness V60 MITER_CUT before OUTER_CUT, account for flat tip,
test cuts, corner exits, holding, outside compensation on open paths and overlap
without harming neighbors. A non-through V cut requires another operation.
Deepnest does not extend/offset these lines or guarantee automatic compensation.
The source FreeCAD DXF still contains full outline plus axes: import production JSON.
