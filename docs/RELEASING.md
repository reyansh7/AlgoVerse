# Releasing Algoverse to PyPI

Nothing in this file has been run. Every step that publishes needs the owner's explicit go-ahead.
The workflow is [`.github/workflows/publish.yml`](../.github/workflows/publish.yml). No PyPI token is
stored anywhere: uploads use GitHub OIDC ("Trusted Publishing").

## What the workflow does

| Trigger | Result |
|---|---|
| `workflow_dispatch`, target `dry-run` (default) | CI, then build and verify the wheel and sdist (`scripts/verify_wheel.py`, `twine check --strict`). Uploads nothing. |
| `workflow_dispatch`, target `testpypi` | The same, then uploads to TestPyPI through the `testpypi` environment. |
| push of a tag `v*` | The same, then uploads to PyPI through the `pypi` environment. The tag must equal `v` plus the version in `sdk/python/pyproject.toml` (`v0.2.0b2`), or the build job fails. |

A dispatch can never reach PyPI: the `publish` job runs only for a pushed tag.

## One-time setup (manual, by the owner)

### 1. Trusted publishers

Both are **pending publishers**, because the project does not exist on either index yet. The name
`algoverse` was unclaimed on both on 2026-12-14; check again right before creating them.

TestPyPI: <https://test.pypi.org/manage/account/publishing/> → "Add a new pending publisher" → GitHub:

| Field | Value |
|---|---|
| PyPI Project Name | `algoverse` |
| Owner | `reyansh7` |
| Repository name | `AlgoVerse` |
| Workflow name | `publish.yml` |
| Environment name | `testpypi` |

PyPI: <https://pypi.org/manage/account/publishing/> → same form, same values, except
**Environment name = `pypi`**.

These values must match the workflow exactly (case-sensitive). A mismatch shows up as
`invalid-publisher` in the upload job.

### 2. GitHub environments

Repository → Settings → Environments:

- `testpypi`: no rules needed. Do not restrict it to tags (the rehearsal is dispatched from a branch).
- `pypi`: **Required reviewers** = the owner. Under "Deployment branches and tags", add the tag rule
  `v*` so that nothing else can use the environment.

### 3. Repository security settings

Settings → Code security: enable **private vulnerability reporting** (SECURITY.md points reporters
at it) and **Dependabot alerts**. As of 2026-12-15 both are off. Secret scanning and push protection
are already on, and there are no GitHub environments yet.

## Rehearsal on TestPyPI (needs approval)

Before the first real upload, merge is *not* required for the rehearsal; it runs from the release
branch:

```powershell
gh workflow run publish.yml --ref release/v0.2.0-finalize -f target=testpypi
gh run watch
```

Then install from TestPyPI into a clean environment. Algoverse has no runtime dependencies, so no
second index is needed:

```powershell
python -m venv $env:TEMP\av-testpypi
& $env:TEMP\av-testpypi\Scripts\python.exe -m pip install --index-url https://test.pypi.org/simple/ algoverse==0.2.0b2
& $env:TEMP\av-testpypi\Scripts\algoverse.exe --version
& $env:TEMP\av-testpypi\Scripts\algoverse.exe doctor
```

TestPyPI refuses to take the same file name twice. If anything changes after the rehearsal upload, the
rehearsal for that build cannot be repeated under `0.2.0b2`; either accept that (PyPI is a separate
index and still accepts `0.2.0b2`) or bump to `0.2.0b3` everywhere (`tests/test_version_consistency.py`
checks that every place agrees). `0.2.0b1` is already on PyPI and its tag `v0.2.0b1` exists: never
reuse or move either.

## The real release (each step needs its own approval)

1. **Merge to `main` first.** The PyPI page (`sdk/python/README.md`) links to `docs/SDK.md` and
   `docs/TROUBLESHOOTING.md` on the `main` branch; both 404 there until the merge (checked
   2026-12-15). The screenshot it shows is already on `main`.
2. Tag the merge commit on `main` and push the tag. This runs CI, then asks the `pypi` environment's
   reviewer to approve, then uploads:

   ```powershell
   git switch main; git pull
   git tag -a v0.2.0b2 -m "Algoverse 0.2.0b2"
   git push origin v0.2.0b2
   ```
3. Verify from PyPI in a clean environment:

   ```powershell
   pip install --pre algoverse==0.2.0b2
   ```
4. Create the GitHub release (mark it as a pre-release):

   ```powershell
   gh release create v0.2.0b2 --verify-tag --prerelease --title "Algoverse 0.2.0b2" --notes-file docs/RELEASE_NOTES_0.2.0b2.md
   ```

A PyPI upload cannot be replaced. A bad release can only be yanked, and its version number is used up.
