#!/usr/bin/env node
/**
 * Example used by docs/start/first-task.md.
 * Zero-dependency, sub-second execution, diagnostic health report.
 */

import { execSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export function checkRepoHealth(targetDir = process.cwd()) {
  const issues = []
  let score = 100

  // 1. Git clean status check
  try {
    const gitStatus = execSync('git status --porcelain', {
      cwd: targetDir,
      encoding: 'utf8',
    }).trim()
    if (gitStatus.length > 0) {
      const changedFiles = gitStatus.split('\n').length
      issues.push(`Warning: ${changedFiles} file(s) changed or not tracked in Git`)
      score -= Math.min(20, changedFiles * 5)
    }
  } catch {
    issues.push('Alert: this folder is not a Git repository')
    score -= 40
  }

  // 2. Package manifest check
  const pkgPath = join(targetDir, 'package.json')
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
      if (!pkg.scripts?.test) {
        issues.push('Warning: package.json has no "test" script')
        score -= 15
      }
      if (!pkg.description || pkg.description.trim() === '') {
        issues.push('Warning: package.json has no description')
        score -= 5
      }
    } catch {
      issues.push('Error: package.json is not valid JSON')
      score -= 30
    }
  } else {
    issues.push('Warning: there is no package.json')
    score -= 20
  }

  // 3. README check
  if (!existsSync(join(targetDir, 'README.md'))) {
    issues.push('Warning: there is no README.md')
    score -= 15
  }

  const finalScore = Math.max(0, score)
  const status = finalScore >= 80 ? 'EXCELLENT' : finalScore >= 50 ? 'FAIR' : 'CRITICAL'

  return {
    score: finalScore,
    status,
    issues,
    timestamp: new Date().toISOString(),
  }
}

if (process.argv[1]?.endsWith('repo-health.mjs')) {
  const result = checkRepoHealth()
  const isJson = process.argv.includes('--json')

  if (isJson) {
    console.log(JSON.stringify(result, null, 2))
  } else {
    console.log('\nPantheon Repo Health Diagnostic')
    console.log('──────────────────────────────────────')
    console.log(`Score: ${result.score}/100 [${result.status}]`)
    if (result.issues.length === 0) {
      console.log('Nothing to fix. The repository is healthy!')
    } else {
      console.log('\nTo fix:')
      for (const issue of result.issues) {
        console.log(`  • ${issue}`)
      }
    }
    console.log('')
  }
}
