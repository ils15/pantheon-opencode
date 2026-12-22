import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const WORKFLOW = fileURLToPath(new URL('../.github/workflows/release.yml', import.meta.url))
const RELEASE_GATES = fileURLToPath(new URL('../scripts/release-gates.mjs', import.meta.url))
const workflow = readFileSync(WORKFLOW, 'utf8')
const releaseGates = readFileSync(RELEASE_GATES, 'utf8')
const validate = workflow.slice(workflow.indexOf('  validate:'), workflow.indexOf('  release:'))
const release = workflow.slice(workflow.indexOf('  release:'))
const githubTokenMarker = 'GH_TOKEN: $' + '{{ github.token }}'
const npmTokenMarker = 'NODE_AUTH_TOKEN: $' + '{{ secrets.NPM_TOKEN }}'

test('release is workflow_dispatch-only and validates its event inputs first', () => {
  const trigger = workflow.slice(workflow.indexOf('on:'), workflow.indexOf('concurrency:'))
  assert.match(trigger, /workflow_dispatch:/)
  assert.doesNotMatch(trigger, /(?:^|\n)\s*(?:push|pull_request|schedule):/)
  assert.match(validate, /Validate release inputs before checkout/)
  assert.match(validate, /EVENT_NAME !== 'workflow_dispatch'/)
  assert.match(validate, /release_channel must be 'stable' or 'beta'/)
})

test('validation checks out and confirms the exact TARGET_SHA before release credentials', () => {
  // The action must be pinned by commit SHA, not a movable tag.
  assert.match(workflow, /actions\/checkout@[0-9a-f]{40}/)
  const checkoutMatch = /actions\/checkout@[0-9a-f]{40}/.exec(validate)
  const checkout = checkoutMatch ? checkoutMatch.index : -1
  const confirmation = validate.indexOf('Confirm checkout matches TARGET_SHA')
  const evidence = validate.indexOf('npm run package:evidence')

  assert.ok(checkout >= 0)
  assert.ok(confirmation > checkout)
  assert.ok(evidence > confirmation)
  assert.match(validate, /ref: \$\{\{ env\.TARGET_SHA \}\}/)
  assert.match(validate, /ACTUAL_SHA="\$\(git rev-parse HEAD\)"/)
  assert.match(validate, /\[ "\$ACTUAL_SHA" = "\$EXPECTED_SHA" \]/)
  assert.match(validate, /persist-credentials: false/)
  assert.doesNotMatch(validate, /secrets\./)
  assert.doesNotMatch(validate, /(?:NODE_AUTH_TOKEN|NPM_TOKEN|RELEASE_TOKEN):\s*\$\{\{/)
})

test('release host proof keeps the boundary V2 rows and the non-CI gates without an automatic V1 row', () => {
  const matrixMatch = /PANTHEON_RELEASE_MATRIX:\s*>-\s*\n([\s\S]*?)\n {4}steps:/.exec(validate)
  assert.ok(matrixMatch, 'expected the frozen release host matrix')
  const matrix = JSON.parse(matrixMatch[1])
  // Boundary testing: oldest supported 2.x member, newest, and two between. The full suite
  // (node/ts/python) is CI evidence on the merged SHA and is deliberately
  // NOT re-run by the release workflow.
  assert.deepEqual(matrix, [
    { host: '2.0.29', line: '2.x', kind: 'sandbox-v2' },
    { host: '2.1.3', line: '2.x', kind: 'sandbox-v2' },
    { host: '2.6.0', line: '2.x', kind: 'sandbox-v2' },
    { host: '2.6.7', line: '2.x', kind: 'sandbox-v2' },
  ])

  const defaultMatrixMatch = /const DEFAULT_MATRIX = \[([\s\S]*?)\n\]/.exec(releaseGates)
  assert.ok(defaultMatrixMatch, 'expected the release-gate fallback matrix')
  const defaultMatrix = [
    ...defaultMatrixMatch[1].matchAll(/\{ host: '([^']+)', line: '([^']+)', kind: '([^']+)' \}/g),
  ].map(([, host, line, kind]) => ({ host, line, kind }))
  assert.deepEqual(defaultMatrix, matrix)

  // Every measured host must also enforce the user's permission rules: a release
  // once passed this gate while Pantheon's tools ignored `deny`.
  assert.match(
    releaseGates,
    /run\(`host-permissions-\$\{row\.host\}`, 'npm', \['run', 'test:host-permissions'\]/,
  )

  // Gates (b)(c)(d) stay SERIAL in one job — the concurrent split failed in
  // practice (three opencode hosts on a 4-core runner blew the MCP handshake
  // wait; the experiment lives in the git history). The contract pins the
  // five named gates plus the sandbox cache reuse.
  const gates = [...validate.matchAll(/- name: Gate \([a-f]\) ([a-z]+)/g)].map(([, gate]) => gate)
  assert.equal(gates.sort().length, 5)
  assert.deepEqual(gates.sort(), ['changelog', 'host', 'install', 'metadata', 'package'])
  assert.match(validate, /PANTHEON_RELEASE_CONTEXT:\s*'1'/)
  for (const gate of ['changelog', 'metadata']) {
    assert.match(validate, new RegExp(`args=\\(${gate}\\b`))
  }
  assert.doesNotMatch(validate, /bubblewrap|bwrap/i)
})

test('validate creates package evidence and enforces one immutable tarball plus metadata checksum', () => {
  // The handoff artifact upload must also be pinned by commit SHA.
  assert.match(validate, /actions\/upload-artifact@[0-9a-f]{40}/)
  assert.match(validate, /npm run package:evidence -- --output-dir=.*--target-sha="\$TARGET_SHA"/)
  assert.match(validate, /TARBALLS=\("\$RUNNER_TEMP\/release-artifact"\/\*\.tgz\)/)
  assert.match(validate, /\[ "\$\{#TARBALLS\[@\]\}" -eq 1 \]/)
  assert.match(validate, /metadata\.json/)
  assert.match(validate, /metadata\.version/)
  assert.match(validate, /metadata\.targetSha/)
  assert.match(validate, /metadata\.tarballSha256/)
  assert.match(validate, /createHash\('sha256'\)/)
  assert.match(validate, /\^\[0-9a-f\]\{64\}\$/)
})

test('release consumes exactly one downloaded tarball and validates all evidence before credentials', () => {
  // The artifact download must be pinned by commit SHA, not a movable tag.
  assert.match(release, /actions\/download-artifact@[0-9a-f]{40}/)
  const downloadMatch = /actions\/download-artifact@[0-9a-f]{40}/.exec(release)
  const download = downloadMatch ? downloadMatch.index : -1
  const metadata = release.indexOf('Validate immutable artifact metadata')
  const firstCredential = Math.min(
    release.indexOf(githubTokenMarker),
    release.indexOf(npmTokenMarker),
  )

  assert.ok(download >= 0)
  assert.ok(metadata > download)
  assert.ok(firstCredential > metadata)
  assert.match(release, /TARBALLS=\(release-artifact\/\*\.tgz\)/)
  assert.match(release, /\[ "\$\{#TARBALLS\[@\]\}" -eq 1 \]/)
  assert.match(release, /METADATA_PATH=release-artifact\/metadata\.json/)
  assert.match(release, /metadata\.version/)
  assert.match(release, /metadata\.targetSha/)
  assert.match(release, /metadata\.tarballSha256/)
  assert.match(release, /createHash\('sha256'\).*readFileSync\(process\.env\.PACKAGE\)/s)
  assert.match(release, /\^\[0-9a-f\]\{64\}\$/)
  assert.match(release, /packageJson\.name !== 'pantheon-opencode'/)
  assert.match(release, /packageJson\.version !== metadata\.version/)
  assert.match(release, /Downloaded tarball SHA-256 does not match metadata/)
})

test('release never checks out, packs, repacks, or installs after artifact handoff', () => {
  assert.doesNotMatch(release, /actions\/checkout@/)
  assert.doesNotMatch(release, /\bnpm pack\b/)
  assert.doesNotMatch(release, /\brepack\b/)
  assert.doesNotMatch(release, /\bnpm install\b/)
  const publish = release.indexOf('Publish immutable artifact to npm')
  assert.ok(publish > 0)
  assert.doesNotMatch(
    release.slice(publish),
    /actions\/checkout|npm ci|npm install|npm pack|tar -czf/,
  )
  assert.match(release, /npm publish "\$PACKAGE" --ignore-scripts/)
  assert.match(release, /Reconcile and assert npm dist-tags/)
  assert.match(release, /dist-tags\.latest=/)
})

test('credentials and mutations occur only after immutable validation', () => {
  const metadata = release.indexOf('Validate immutable artifact metadata')
  const token = release.indexOf(npmTokenMarker)
  const tagMutation = release.indexOf('gh api --method POST')
  const releaseMutation = release.indexOf('gh release create')
  const publish = release.indexOf('npm publish')

  assert.ok(metadata >= 0)
  assert.ok(token > metadata)
  assert.ok(tagMutation > metadata)
  assert.ok(releaseMutation > metadata)
  assert.ok(publish > metadata)
  assert.doesNotMatch(validate, /secrets\./)
  assert.doesNotMatch(workflow, /continue-on-error:\s*true/)
  assert.doesNotMatch(workflow, /\|\|\s*(?:true|:)(?:\s|$)/m)
  assert.doesNotMatch(workflow, /\bSKIP\b/i)
  // WARNING/WARN are banned everywhere except the three best-effort
  // dist-tag sites: beta/next moves on the latest channel are best-effort by
  // operator decision, while `latest` (and beta on the beta channel) stay
  // fail-closed. That contract is pinned and executed in
  // release-dist-tag-retry.test.mjs, so exempt only those three sites here.
  // Exempting the whole reconcile step (the old approach) relied on finding
  // the next `- name:`/`- uses:` step and silently exempted every later
  // step when the next step began with `- id:` instead.
  const warningSites = [
    /::warning::Best-effort dist-tag move for[^\n]*/,
    /console\.warn\(`::warning::Best-effort dist-tag 'beta'[^\n]*/,
    /console\.warn\(`::warning::Best-effort dist-tag 'next'[^\n]*/,
  ]
  let outsideWarningSites = workflow
  for (const site of warningSites) {
    const occurrences = outsideWarningSites.match(new RegExp(site.source, 'g')) ?? []
    assert.equal(
      occurrences.length,
      1,
      `expected exactly one exempted warning site matching ${site}`,
    )
    outsideWarningSites = outsideWarningSites.replace(site, '')
  }
  assert.doesNotMatch(outsideWarningSites, /\b(?:WARNING|WARN)\b/i)
  assert.doesNotMatch(workflow, /\bfallback\b/i)
})

// Extract the body of every multiline `run: |` shell block in the workflow.
function shellBlocks(source) {
  const lines = source.split('\n')
  const blocks = []
  for (let index = 0; index < lines.length; index += 1) {
    const run = /^(\s*)run: \|$/.exec(lines[index])
    if (!run) continue
    const indent = run[1].length
    const body = []
    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      const line = lines[cursor]
      if (line.trim() && line.search(/\S/) <= indent) break
      body.push(line)
    }
    blocks.push(body.join('\n'))
  }
  return blocks
}

test('all multiline shell steps protect pipelines with pipefail', () => {
  const blocks = shellBlocks(workflow)
  assert.ok(blocks.length > 0)
  for (const block of blocks) assert.match(block, /set -euo pipefail/)
})

test('GitHub API lookups interpret only 200 and 404 and fail closed otherwise', () => {
  assert.match(release, /TAG_STATUS=.*\$\(.*awk/)
  assert.match(release, /\[ "\$TAG_STATUS" = 200 \]/)
  assert.match(release, /if \[ "\$STATUS" = 404 \]; then/)
  assert.match(release, /RELEASE_STATUS=.*awk/)
  assert.match(release, /\[ "\$RELEASE_STATUS" = 200 \]/)
  assert.match(release, /Could not determine whether GitHub release exists/)
  assert.match(release, /Could not determine whether release tag exists/)
})

test('beta gate trusts the committed X.Y.Z-beta.N and notes come from the changelog', () => {
  // Runtime version computation and the npm-baseline lookup were removed.
  assert.doesNotMatch(validate, /Query published stable version/)
  assert.doesNotMatch(validate, /Compute and apply beta version/)
  assert.doesNotMatch(validate, /valid semver baseline/)
  assert.doesNotMatch(validate, /FULL_TARGET_SHA/)
  assert.doesNotMatch(validate, /--sha="\$FULL_TARGET_SHA"/)
  assert.doesNotMatch(validate, /rev-parse --short HEAD/)
  assert.doesNotMatch(workflow, /release-notes\.mjs/)
  // The gate requires a committed sequential beta version.
  assert.match(validate, /Expected a committed X\.Y\.Z-beta\.N version/)
  // Both channels extract release notes from the committed CHANGELOG section.
  assert.match(validate, /node scripts\/changelog-extract\.mjs "\$BASE_VERSION"/)
})

test('release-body.mjs is the only body path, so the citation footer is unconditional', () => {
  // Incident: the composer was gated on `stable` AND an existing
  // docs/releases/vX.Y.Z.md, so a release without a curated page shipped a bare
  // changelog body — no citation footer. 2.4.0 shipped exactly that before its
  // page was written. The composer already handles every shape (curated page,
  // canonical-only, empty curated page, beta, recovery), so the gate was the
  // defect and the step now always composes.
  const start = validate.indexOf('Create release artifact and notes')
  assert.ok(start >= 0, 'the validate job must keep the "Create release artifact and notes" step')
  const rest = validate.slice(start)
  const next = rest.slice(1).search(/^ {6}- name: /m)
  const notesStep = next === -1 ? rest : rest.slice(0, next + 1)
  assert.ok(notesStep.trim().length > 0, 'the notes step must not be empty')

  const invocations = [...notesStep.matchAll(/node scripts\/release-body\.mjs/g)]
  // One for recovery, one for the regular path: every shape composes.
  assert.equal(invocations.length, 2, 'both the recovery and regular paths must compose the body')
  assert.equal((notesStep.match(/--channel "\$RELEASE_CHANNEL"/g) ?? []).length, 2)
  assert.match(notesStep, /--recovery/)
  assert.match(notesStep, /node scripts\/changelog-extract\.mjs/)

  // No curated-page gate and no stable-only channel gate around the composer.
  assert.doesNotMatch(notesStep, /-f "docs\/releases/)
  assert.doesNotMatch(notesStep, /"\$RELEASE_CHANNEL" = "stable"/)
  // The recovery branch must reach the composer too; anchor the branch split on
  // the 10-space `else` line so an inner `else` cannot truncate the block.
  const recoveryStart = notesStep.indexOf('if [ -n "$RECOVERY_VERSION" ]; then')
  assert.ok(recoveryStart >= 0, 'the notes step must keep the recovery branch')
  const recoveryElse = notesStep.slice(recoveryStart).search(/^ {10}else$/m)
  assert.ok(recoveryElse >= 0, 'the recovery branch must still have an else')
  const recoveryBlock = notesStep.slice(recoveryStart, recoveryStart + recoveryElse)
  const regularBlock = notesStep.slice(recoveryStart + recoveryElse)
  assert.match(recoveryBlock, /node scripts\/release-body\.mjs/)
  assert.match(recoveryBlock, /--recovery/)
  assert.match(regularBlock, /node scripts\/release-body\.mjs/)
  assert.match(regularBlock, /--channel "\$RELEASE_CHANNEL"/)
})

test('tag and release provenance remains bound to TARGET_SHA', () => {
  assert.match(
    workflow,
    /TARGET_SHA: \$\{\{ github\.event_name == 'workflow_dispatch' && inputs\.recovery_target_sha \|\| github\.sha \}\}/,
  )
  assert.match(validate, /ref: \$\{\{ env\.TARGET_SHA \}\}/)
  assert.match(release, /metadata\.targetSha !== expectedTarget/)
  assert.match(release, /release\.target_commitish !== process\.env\.TARGET_SHA/)
  assert.match(release, /-f "sha=\$TARGET_SHA"/)
  assert.match(release, /--target "\$TARGET_SHA"/)
  assert.match(release, /npm publish .*--provenance/)
})

test('only the stable channel creates a GitHub Release', () => {
  // The official Zenodo GitHub integration archives every Release, including
  // pre-releases, so the beta channel must not create one.
  const start = release.indexOf('name: Create GitHub release')
  const end = release.indexOf('name: Publish immutable artifact to npm')
  assert.ok(start >= 0 && end > start, 'expected the Create GitHub release step before publish')
  const step = release.slice(start, end)
  assert.match(step, /inputs\.release_channel != 'beta'/)
  assert.match(step, /inputs\.recovery_version == ''/)
  // The beta branch and the --prerelease flag are gone from the step.
  assert.doesNotMatch(step, /--prerelease/)
  assert.doesNotMatch(step, /RELEASE_CHANNEL/)
  // The git tag is still created for both channels and backs beta recovery.
  assert.match(release, /Create and push immutable tag/)
  assert.match(release, /Recovery requires an existing git tag/)
  assert.doesNotMatch(release, /Recovery requires the existing GitHub Release/)
})

test('dist-tag reconciliation waits for npm registry visibility before mutating tags', () => {
  const publish = release.indexOf('Publish immutable artifact to npm')
  const wait = release.indexOf('Wait for npm registry visibility')
  const reconcile = release.indexOf('Reconcile and assert npm dist-tags')
  assert.ok(publish >= 0 && wait > publish && reconcile > wait)

  // The wait is skipped exactly when the publish step is skipped.
  const step = release.slice(wait, reconcile)
  assert.match(step, /if: steps\.idem\.outputs\.npm_exists != 'true'/)
  assert.match(step, /TARGET_VER="\$\{VERSION#v\}"/)
  assert.match(step, /ATTEMPTS=120/)
  assert.match(step, /INTERVAL=5/)
  assert.match(step, /::error::.*was still not resolvable/)
  assert.match(step, /exit 1/)

  // Dist-tag writes go through the bounded retry, not directly to npm.
  const reconcileStep = release.slice(reconcile)
  assert.match(
    reconcileStep,
    /dist_tag_write npm dist-tag add "pantheon-opencode@\$\{TARGET_VER\}"/,
  )
  // `next` is advanced, never removed: DELETE answers 403 for this credential
  // class (2FA-bypass GAT restriction) while PUT succeeds.
  assert.doesNotMatch(reconcileStep, /dist-tag rm/)
  assert.doesNotMatch(reconcileStep, /^\s+npm dist-tag (?:add|rm) /m)
  assert.match(reconcileStep, /version_present/)
  assert.match(reconcileStep, /failure_class "\$output"/)
  assert.match(reconcileStep, /while \[ "\$attempt" -le 5 \]/)
  // Fail-closed moves keep the ::error:: annotation via the helper's
  // default; best-effort moves suppress it (the write loop's continuation
  // notice is their annotation), so the literal prefix is parameterised.
  assert.match(reconcileStep, /local annotation='::error::'/)
  assert.match(reconcileStep, /DIST_TAG_BEST_EFFORT/)
  assert.match(reconcileStep, /\$\{annotation\}npm \$\* failed/)
  // Auth failures are deterministic: the retry gate must never admit them.
  // (Contract covered behaviourally by tests/release-dist-tag-retry.test.mjs.)
  assert.doesNotMatch(reconcileStep, /retryable_error/)
  assert.match(reconcileStep, /not retried/)
})

test('recovery inputs, hostile refs, and tag objects are rejected', () => {
  // The workflow itself must reject recovery_pr_number for the modern format
  // (guard is present in both the pre-checkout and pre-mutation validators).
  assert.equal(workflow.match(/recovery_pr_number is only valid for the legacy/g)?.length, 2)
  assert.match(workflow, /Existing tag does not point to TARGET_SHA/)
  assert.match(workflow, /Could not resolve annotated tag object/)
})

test('validation job has no release credential injection', () => {
  assert.doesNotMatch(validate, /secrets\./)
  assert.match(validate, /NODE_AUTH_TOKEN:-\}/)
  assert.match(validate, /NPM_TOKEN:-\}/)
  assert.match(validate, /RELEASE_TOKEN:-\}/)
  assert.doesNotMatch(validate, /NODE_AUTH_TOKEN:\s*\$\{\{\s*secrets\./)
})

test('release job permissions stay minimal and never re-grant actions: write', () => {
  // The Zenodo dispatch was retired, so the release job must not request
  // `actions: write` again. Scope the assertion to the release job's own
  // `permissions:` block so an unrelated grant elsewhere cannot satisfy it.
  const permissions = release.slice(
    release.indexOf('\n    permissions:\n'),
    release.indexOf('\n    env:'),
  )
  assert.ok(permissions.length > 0, 'expected the release job permissions block')
  assert.doesNotMatch(permissions, /\bactions: write\b/)
  // Only the two scopes the publish path actually needs remain.
  const scopes = permissions
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  assert.deepEqual(scopes, ['permissions:', 'contents: write', 'id-token: write'])
})
