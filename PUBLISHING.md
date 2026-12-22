# Publishing

A checklist for publishing this package to GitHub and npm.

## 1. Replace the placeholders

Before the first release, adjust these if your GitHub handle or legal name differs:

- `package.json` → `repository.url`, `homepage`, `bugs.url`, `author`.
- `README.md` and `SECURITY.md` → GitHub links.
- `LICENSE` → copyright holder.
- The npm package name (`dsh-mail-plugin`) if it is taken by the time you publish.

The name `dsh-mail-plugin` was available when this file was written. Check again:

```bash
npm view dsh-mail-plugin version
```

If it is taken, choose a scope such as `@yourname/dsh-mail` and update:

- `package.json` `name`
- `cordis.patch.yml` `name`
- install examples in `README.md`

## 2. Create the GitHub repository

On GitHub: **New repository** → name `dsh-mail-plugin` → Public → do **not** initialize with a README, license, or `.gitignore` (they already exist here).

Or with the GitHub CLI:

```bash
gh repo create dsh-mail-plugin --public --source=. --remote=origin
```

## 3. Commit and push

```bash
cd dsh-mail-plugin
git init
git add .
git commit -m "Initial release: dsh-mail-plugin 1.0.0"
git branch -M main
git remote add origin https://github.com/<your-github-user>/dsh-mail-plugin.git
git push -u origin main
```

If Git asks for an identity first:

```bash
git config user.name "Your Name"
git config user.email "you@example.com"
```

## 4. Verify the package before publishing

```bash
node test/smoke.mjs
node test/protocol.mjs
npm pack --dry-run
```

The file list must contain only runtime files, docs, the icon, locale, license, and readme. It must not contain tests, `node_modules`, credentials, or local data.

Optionally build the tarball and inspect it:

```bash
npm pack
tar -tf dsh-mail-plugin-1.0.0.tgz
```

## 5. Publish to npm

Create an npm account and enable two-factor authentication first: <https://www.npmjs.com/>.

```bash
npm login
npm publish
```

For a scoped name, publish publicly:

```bash
npm publish --access public
```

For a stronger supply-chain signal, publish from GitHub Actions with npm provenance (`npm publish --provenance`) after configuring trusted publishing for the repository.

## 6. Publish the GitHub release notes

Publish the npm package first (section 5), then publish the matching GitHub release. The npm version, the tag, and the release body must all describe the same commit and the same version.

`CHANGELOG.md` is the single source of truth. The GitHub release is a published snapshot of its `## [X.Y.Z] - YYYY-MM-DD` section, expanded with verification, install, and compatibility details. Do not create a parallel `docs/releases/` directory or commit another copy of the notes.

### 6.1 Prepare the release-notes file

Create the working copy outside the repository, for example:

```text
C:\Users\rzakb\Workspace\dsh\.scratch\release-notes-v1.14.0.md
```

Use this structure:

````md
<!-- GitHub Release title: Short release title — X.Y.Z -->

# dsh-mail-plugin X.Y.Z

One short paragraph explaining why this release matters.

## Added
## Changed
## Fixed

## Verification

- Which tests and manual checks ran.

## Install

```text
dsh-mail-plugin@X.Y.Z
```

## Compatibility

- DSH version range, data migration notes, and important upgrade caveats.

## Links

- Repository: https://github.com/rzakbrodalko/dsh-mail-plugin
- Release: https://github.com/rzakbrodalko/dsh-mail-plugin/releases/tag/vX.Y.Z
- Changelog: https://github.com/rzakbrodalko/dsh-mail-plugin/blob/main/CHANGELOG.md
- README: https://github.com/rzakbrodalko/dsh-mail-plugin/blob/main/README.md
- README (Chinese): https://github.com/rzakbrodalko/dsh-mail-plugin/blob/main/README.zh.md
- npm: https://www.npmjs.com/package/dsh-mail-plugin
````

Start from the exact version section in `CHANGELOG.md`; do not copy an `Unreleased` section or the whole changelog. Keep the wording and facts consistent with both `README.md` / `docs/DETAIL.md` and their Chinese counterparts. Check that the tool count, version strings, install spec, and compatibility range are current. The comment on the first line records the suggested GitHub title; it does not appear visibly in the release body.

The notes file stays in the scratch directory. Do not commit it to the repository.

### 6.2 Create or update the tag and release

From the repository root:

```powershell
$version = '1.14.0'
$tag = "v$version"
$notes = "C:\Users\rzakb\Workspace\dsh\.scratch\release-notes-v$version.md"

git switch main
git pull --ff-only
git rev-parse "$tag^{commit}"
npm view "dsh-mail-plugin@$version" version gitHead
```

The tag commit must match the npm `gitHead`. If the annotated tag was not created yet, create and push it:

```powershell
git tag -a $tag -m "dsh-mail-plugin $version"
git push origin $tag
```

If GitHub CLI is available and authenticated, publish the notes directly from the file:

```powershell
gh auth status
gh release create $tag --verify-tag --title "dsh-mail-plugin $version" --notes-file $notes
```

The release URL is the concrete link to share after publishing:

```powershell
gh release view $tag --json url --jq .url
```

It has the form `https://github.com/rzakbrodalko/dsh-mail-plugin/releases/tag/vX.Y.Z` (for example, https://github.com/rzakbrodalko/dsh-mail-plugin/releases/tag/v1.14.0). Include this URL in the release announcement and in the Links section of the notes file.

Use a short descriptive title such as `Conversation context and review UI polish — 1.14.0` when that is recorded in the notes file. If the release already exists as a draft or an earlier body needs replacing, use:

```powershell
gh release edit $tag --title "dsh-mail-plugin $version" --notes-file $notes
```

Without the GitHub CLI, use **GitHub → Releases → Draft a new release**:

1. Choose the existing `vX.Y.Z` tag.
2. Set the release title (for example `dsh-mail-plugin X.Y.Z` or the descriptive title from the notes file).
3. Paste the contents of the prepared release-notes file as the release body.
4. Make sure **Set as a pre-release** and **Set as the latest release** are set deliberately, then click **Publish release** — not **Save draft**.

### 6.3 Verify the published release

```powershell
gh release view $tag --json name,isDraft,isPrerelease,url,body
npm view "dsh-mail-plugin@$version" version dist-tags gitHead
git rev-parse "$tag^{commit}"
```

Confirm:

- the release is published, not a draft or accidental pre-release;
- the release body matches the prepared notes and the `CHANGELOG.md` section;
- the tag commit equals the npm `gitHead`;
- `npm view` reports `$version` under `latest` (or the intended dist-tag).

### 6.4 Handoff when the user publishes manually

When the agent prepares the release but cannot create the GitHub release, finish with the same three-part handoff used for previous releases in this project:

````text
Pozostał GitHub Release:

**Tytuł:**

```text
Conversation context and review UI polish — 1.14.0
```

**Treść:**

[release-notes-v1.14.0.md](C:\Users\rzakb\Workspace\dsh\.scratch\release-notes-v1.14.0.md)

Link do utworzenia:

```text
https://github.com/rzakbrodalko/dsh-mail-plugin/releases/new?tag=v1.14.0
```
````

The title comes from the `<!-- GitHub Release title: ... -->` comment at the top of the notes file (without the comment syntax). The body link points to the prepared file outside the repository. The `new?tag=vX.Y.Z` link opens GitHub's tag-prefilled release form; it is the link to hand over until the release exists. After publication, give the user the final `/releases/tag/vX.Y.Z` URL as well.

The release notes are not a separate source document. If a note is wrong, fix it first in `CHANGELOG.md` when appropriate, then update the release body with the file-based command above.

## 7. Install from the published package

In DSH, use **Plugins → Add plugin** with:

```text
dsh-mail-plugin@1.14.0
```

Or through the agent tool:

```text
plugin_manager action=install_bundle target=dsh-mail-plugin@1.14.0
```

Verify the bundle row is active and the **Mail** sidebar entry appears.

## 8. Optional: list it in a plugin market index

DSH's Discover page reads plugin-market indexes that users configure. There is no central upload button. You can:

- host a format-1 index yourself and share its URL, or
- ask the maintainer of a community or official index to list the package.

The index format is validated by `@deepseek-ai/dsh-plugin-market-index`. Each version's install target for an npm release is the package name and version, for example `dsh-mail-plugin@1.14.0`.

## 9. After publishing

- Watch GitHub issues and security advisories.
- Keep `engines.dsh` current as DSH releases change.
- Re-run both test files and `npm pack --dry-run` before every release.
- Bump the version, update `CHANGELOG.md`, commit, tag, and publish.
- Never commit mailbox passwords, `$DSH_HOME` data, or built tarballs.

## Release notes rule

`CHANGELOG.md` is the single source of truth. Every **minor** or **major** release gets a curated section there; the GitHub release body is the published snapshot of that section, optionally followed by install and verification details. Patch releases may skip a separate section, but user-facing hotfixes still get a short entry.

Do not maintain `docs/releases/` or another parallel copy of the notes. The GitHub release is a publication surface, not a third source file.

## Release checklist

- [ ] `package.json` name, repository, author, license are correct
- [ ] `cordis.patch.yml` row name matches the package name
- [ ] `engines.dsh` still matches the tested DSH version
- [ ] tests pass
- [ ] `CHANGELOG.md` has a section for this release and the GitHub release body matches it
- [ ] the release-notes file exists in the scratch directory outside the repository
- [ ] `gh release view` shows a published release (not a draft) for the tag that matches npm `gitHead`
- [ ] the release URL from `gh release view --json url --jq .url` is included in the announcement
- [ ] if the user must create the release manually, the handoff includes the title, notes-file link, and `releases/new?tag=vX.Y.Z` link
- [ ] `npm pack --dry-run` contains no secrets or tests
- [ ] README security section is current
- [ ] GitHub release and npm version match
- [ ] installation from the published spec verified in a clean profile
