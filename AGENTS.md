# Project rules

## Release notes

- `CHANGELOG.md` is the single source of truth for release notes.
- Every **minor** or **major** release must add a curated section to `CHANGELOG.md`.
- The GitHub release body is the published snapshot of that section, optionally followed by install and verification details.
- Patch releases may skip a separate section, but a user-facing hotfix still needs a short `CHANGELOG.md` entry.
- Do not maintain `docs/releases/` or another parallel copy of the same notes. One canonical text, one published snapshot.
- A release entry should cover: what changed, behavior/security implications, upgrade notes, install, compatibility, and verification.
- The step-by-step GitHub publication procedure is in `PUBLISHING.md` section 6: prepare the notes file outside the repository, publish it with `gh release create --verify-tag --notes-file`, then verify the release body, tag, and npm `gitHead`.
