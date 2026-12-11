/**
 * council-contract — 2.7.0 council protocol.
 *
 * Positive: the protocol text forbids an `agreement_rate` decision gate in
 * every council protocol home, and the board machinery threads `#seq`
 * citations, tags, and mentions in a temp root.
 *
 * Negative controls (scratch only): reintroducing an agreement-rate gate in a
 * copy of the protocol must fail the contract assertion, and a consensus
 * posted without `replyToSeq` must fail the threading assertion.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  appendBoardMessage,
  createBoardTool,
  getBoardStatus,
  readBoardMessages,
  upsertBoardChannel,
} from '../../../../src/pantheon/board-messages.ts'

const INSTRUCTION_PATH = 'src/instructions/zeus-council-synthesis.instructions.md'
const PROTOCOL_PATH = 'src/skills/council-agora/references/council-synthesis-protocol.md'
const CONVERGENCE_TAGS = new Set(['consensus', 'deadlock', 'rebuttal'])

/**
 * Every shipped file that declares or enforces the council agreement
 * contract — the same five homes pinned in
 * `tests/council-agora-contract.test.mjs`. A numeric agreement gate in ANY
 * home breaks the contract; checking only the first two let the other
 * three drift unchecked.
 */
export const COUNCIL_HOMES = [
  INSTRUCTION_PATH,
  PROTOCOL_PATH,
  'src/skills/council-agora/SKILL.md',
  'src/instructions/agent-return-format.instructions.md',
  'commands/pantheon.md',
]

export const AGREEMENT_GATE_PATTERNS = [
  /agreement_rate`?\s*(?:<|<=|>|>=)/i,
  /agreement_rate[^.\n]{0,40}\b(?:below|under)\s*\d+\s*%/i,
  /agreement_signals`?\s*(?:<|<=|>|>=|at least)/i,
  /\bif\b[^.\n]{0,40}agreement_(?:rate|signals)\b[^.\n]{0,40}\d/i,
]

/** No numeric agreement value may gate a decision in `home`. */
export function assertNoAgreementGate(text, home) {
  for (const pattern of AGREEMENT_GATE_PATTERNS) {
    assert.doesNotMatch(
      text,
      pattern,
      `${home} must not gate any decision on a numeric agreement value`,
    )
  }
}

/** The gate check applied to every council protocol home at once. */
export function assertCouncilHomesClean(textsByHome) {
  for (const home of COUNCIL_HOMES) {
    assert.equal(typeof textsByHome[home], 'string', `${home} must be read for the gate check`)
    assertNoAgreementGate(textsByHome[home], home)
  }
}

/** Contract assertions over the always-on instruction and the full protocol. */
export function assertCouncilContract({ instruction, protocol }) {
  assert.match(protocol, /never the decision gate/i, 'protocol must name the descriptive-only rule')
  assert.match(
    protocol,
    /agreement_rate = agreeing_pairs \/ total_comparable_pairs/i,
    'protocol must define the agreement formula',
  )
  assert.match(
    protocol,
    /regardless of how many positions agree/i,
    'protocol must escalate on factual conflict independent of agreement count',
  )
  assert.match(
    protocol,
    /count votes per underlying model, not per agent/i,
    'protocol must count one vote per model',
  )
  assert.match(protocol, /judge and not a participant/i, 'protocol must exclude the judge')
  assert.match(
    protocol,
    /recorded dissent[^.]*contradicting `#seq`/i,
    'protocol must record dissent with the contradicted #seq',
  )
  assert.match(
    protocol,
    /every rebuttal must carry \*\*new evidence\*\*/i,
    'protocol must require new evidence in a rebuttal',
  )

  assert.match(
    instruction,
    /however many positions agree/i,
    'always-on instruction must escalate independent of agreement count',
  )
  assert.match(
    instruction,
    /`agreement_rate` descriptive only/i,
    'always-on instruction must label agreement_rate descriptive only',
  )
  assert.match(
    instruction,
    /tag="consensus"` with `replyToSeq`/i,
    'always-on instruction must require replyToSeq on consensus',
  )

  // The falsifiable part: no decision threshold may gate on agreement.
  assert.doesNotMatch(
    protocol,
    /agreement_rate`?\s*(?:<|<=|below|under)/i,
    'protocol must not compare agreement_rate against a threshold',
  )
  assert.doesNotMatch(protocol, /below\s*50\s*%/i, 'protocol must not reinstate the 50% gate')
  assert.doesNotMatch(
    instruction,
    /agreement_rate`?\s*(?:<|<=|below|under)/i,
    'instruction must not compare agreement_rate against a threshold',
  )
}

/**
 * Threading invariants the board itself does not enforce: monotonic unique
 * `#seq`, citations pointing backwards inside the same channel/thread, and a
 * `replyToSeq` on every convergence tag.
 */
export function assertThreading(messages) {
  assert.ok(messages.length > 0, 'board must contain messages')
  for (const [index, message] of messages.entries()) {
    if (index === 0) assert.equal(message.seq, 1, 'a fresh board starts at #1')
    else
      assert.equal(message.seq, messages[index - 1].seq + 1, `#seq must be monotonic at ${index}`)

    if (message.replyToSeq !== undefined) {
      const target = messages.find((candidate) => candidate.seq === message.replyToSeq)
      assert.ok(target, `#${message.seq} cites missing #${message.replyToSeq}`)
      assert.ok(target.seq < message.seq, `#${message.seq} must cite an earlier #seq`)
      assert.equal(target.channel, message.channel, `#${message.seq} must stay in its channel`)
      assert.equal(target.threadId, message.threadId, `#${message.seq} must stay in its thread`)
    }

    if (message.tag !== undefined && CONVERGENCE_TAGS.has(message.tag)) {
      assert.ok(
        message.replyToSeq !== undefined,
        `#${message.seq} [${message.tag}] is missing replyToSeq`,
      )
    }
  }
}

function tempRoot(scratchBase, area) {
  return mkdtempSync(join(scratchBase, `pantheon-acceptance-${area}-`))
}

async function call(tool, input, context = {}) {
  const result = await tool.execute(input, context)
  return JSON.parse(result.output)
}

async function exerciseMachinery(ctx, dir) {
  await upsertBoardChannel(dir, {
    channel: 'council',
    threadId: 'acc-1',
    goal: '2.7.0 acceptance',
  })

  const claim = await appendBoardMessage(dir, {
    channel: 'council',
    threadId: 'acc-1',
    from: 'zeus',
    body: '[claim] Opening council for @athena and @themis',
    stepKey: 'step-1',
  })
  const first = await appendBoardMessage(dir, {
    channel: 'council',
    threadId: 'acc-1',
    from: 'athena',
    body: '## specialist_response [note] position with file:line evidence',
  })
  const second = await appendBoardMessage(dir, {
    channel: 'council',
    threadId: 'acc-1',
    from: 'themis',
    body: '## specialist_response [note] security position',
  })
  const rebuttal = await appendBoardMessage(dir, {
    channel: 'council',
    threadId: 'acc-1',
    from: 'zeus',
    body: '[rebuttal] @athena new evidence from a command run',
    replyToSeq: first.seq,
  })
  const consensus = await appendBoardMessage(dir, {
    channel: 'council',
    threadId: 'acc-1',
    from: 'athena',
    body: '[consensus] positions converge on the evidenced option',
    replyToSeq: rebuttal.seq,
  })
  const dissent = await appendBoardMessage(dir, {
    channel: 'council',
    threadId: 'acc-1',
    from: 'zeus',
    body: `Dissent: #${second.seq} carried evidence the synthesis contradicted`,
    replyToSeq: second.seq,
  })

  ctx.record.assertion('board assigns monotonic #seq and extracts tags/@mentions', () => {
    assert.deepEqual(
      [claim.seq, first.seq, second.seq, rebuttal.seq, consensus.seq, dissent.seq],
      [1, 2, 3, 4, 5, 6],
    )
    assert.equal(claim.tag, 'claim')
    assert.deepEqual(claim.mentions, ['athena', 'themis'])
    assert.equal(rebuttal.tag, 'rebuttal')
    assert.equal(rebuttal.replyToSeq, 2)
    assert.deepEqual(rebuttal.mentions, ['athena'])
    assert.equal(consensus.tag, 'consensus')
    assert.equal(dissent.replyToSeq, 3)
    assert.equal(claim.goal, '2.7.0 acceptance')
  })

  ctx.record.assertion('board #seq citations, tags, and threads satisfy the protocol', () => {
    assertThreading(readBoardMessages(dir, { since: 0 }).messages)
  })

  ctx.record.assertion('board read filters (since / mention) collapse the thread', () => {
    const since = readBoardMessages(dir, { since: 4 })
    assert.deepEqual(
      since.messages.map((message) => message.seq),
      [5, 6],
    )
    const mentioned = readBoardMessages(dir, { mention: 'athena' })
    assert.deepEqual(
      mentioned.messages.map((message) => message.seq),
      [1, 4],
    )
    const thread = readBoardMessages(dir, { channel: 'council', threadId: 'acc-1' })
    assert.equal(thread.messages.length, 6)
    assert.equal(thread.head, 6)
  })

  ctx.record.assertion('board status reports the council thread head', () => {
    const status = getBoardStatus(dir)
    assert.equal(status.head, 6)
    assert.ok(status.channels.includes('council'))
    const thread = status.threads.find((entry) => entry.threadId === 'acc-1')
    assert.equal(thread?.headSeq, 6)
    assert.equal(thread?.messageCount, 6)
    assert.equal(thread?.goal, '2.7.0 acceptance')
  })

  await ctx.record.assertionAsync(
    'pantheon_board tool posts and reads through the same store',
    async () => {
      const tool = createBoardTool(dir)
      const posted = await call(tool, {
        action: 'post',
        channel: 'council',
        threadId: 'acc-2',
        from: 'zeus',
        body: '[note] tool-posted message',
      })
      assert.equal(posted.message.seq, 7)
      const read = await call(tool, { action: 'read', channel: 'council', threadId: 'acc-2' })
      assert.deepEqual(
        read.messages.map((message) => message.seq),
        [7],
      )
    },
  )
}

export async function run(ctx) {
  const dir = tempRoot(ctx.scratchBase, 'council')
  const mutantRoot = tempRoot(ctx.scratchBase, 'council-contract-mutant')
  const threadRoot = tempRoot(ctx.scratchBase, 'council-thread-negative')
  try {
    const instruction = ctx.readRepo(INSTRUCTION_PATH)
    const protocol = ctx.readRepo(PROTOCOL_PATH)
    const homesText = Object.fromEntries(COUNCIL_HOMES.map((home) => [home, ctx.readRepo(home)]))

    ctx.record.assertion('council contract holds on the real protocol text', () => {
      assertCouncilContract({ instruction, protocol })
    })

    ctx.record.assertion('no numeric agreement gate in any council protocol home', () => {
      assertCouncilHomesClean(homesText)
    })

    await exerciseMachinery(ctx, dir)

    // Negative control A: reintroduce agreement_rate as a decision gate in a
    // scratch copy of the protocol.
    const gate = '\nIf `agreement_rate` < 50%, escalate to a rebuttal round.\n'
    writeFileSync(join(mutantRoot, 'protocol.md'), `${protocol}${gate}`)
    ctx.record.control(
      'agreement-rate gate reintroduced in a scratch protocol copy',
      () => {
        assertCouncilContract({
          instruction,
          protocol: readFileSync(join(mutantRoot, 'protocol.md'), 'utf8'),
        })
      },
      /must not compare agreement_rate/,
    )

    // Same fixture, but the descriptive-only sentence removed: the assertion
    // must also catch a silent deletion of the rule.
    const stripped = protocol.replace(/[^.]*never the decision gate[^.]*\./i, '')
    ctx.record.control(
      'descriptive-only rule deleted in a scratch protocol copy',
      () => {
        assertCouncilContract({ instruction, protocol: stripped })
      },
      /must name the descriptive-only rule/,
    )

    // Per-home scratch mutants: the gate reintroduced in a copy of ANY home
    // must fail the all-homes check. Repo files are never mutated.
    for (const home of COUNCIL_HOMES) {
      const mutantPath = join(mutantRoot, home.replaceAll('/', '_'))
      writeFileSync(mutantPath, `${homesText[home]}${gate}`, 'utf8')
      ctx.record.control(
        `agreement-rate gate reintroduced in a scratch copy of ${home}`,
        () => {
          assertCouncilHomesClean({
            ...homesText,
            [home]: readFileSync(mutantPath, 'utf8'),
          })
        },
        /must not gate/,
      )
    }

    // Negative control B: consensus without replyToSeq must fail threading.
    await upsertBoardChannel(threadRoot, { channel: 'council', threadId: 'bare' })
    const bare = await appendBoardMessage(threadRoot, {
      channel: 'council',
      threadId: 'bare',
      from: 'zeus',
      body: '[claim] open',
    })
    await appendBoardMessage(threadRoot, {
      channel: 'council',
      threadId: 'bare',
      from: 'athena',
      body: '[consensus] agreement without a citation',
    })
    ctx.record.control(
      'consensus posted without replyToSeq',
      () => {
        assertThreading(readBoardMessages(threadRoot, { since: 0 }).messages)
      },
      /is missing replyToSeq/,
    )
    assert.equal(bare.seq, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
    rmSync(mutantRoot, { recursive: true, force: true })
    rmSync(threadRoot, { recursive: true, force: true })
  }
}
