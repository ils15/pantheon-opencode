/** Read trusted stdout from one OpenCode 2.x run. Never accept the caller model's own transcript. */
const limit = 8 * 1024 * 1024

function requireValid(condition, code) {
  if (!condition) throw new Error(code)
}

function parse(value) {
  try {
    return JSON.parse(value)
  } catch {
    throw new Error('invalid_json')
  }
}

export function readRunResult(stdout, exitCode) {
  requireValid(exitCode === 0, 'process_failed')
  requireValid(typeof stdout === 'string' && Buffer.byteLength(stdout) <= limit, 'invalid_stream')
  let sessionID
  let messageID
  let finished = false
  let answer = ''
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue
    requireValid(!finished, 'trailing_event')
    const event = parse(line)
    requireValid(event && event.type !== 'error', 'host_error')
    requireValid(
      !JSON.stringify(event).includes('[non-interactive] approval required'),
      'approval_required',
    )
    const { part, type } = event
    sessionID ??= event.sessionID
    requireValid(
      typeof sessionID === 'string' &&
        sessionID.startsWith('ses_') &&
        event.sessionID === sessionID &&
        part?.sessionID === sessionID,
      'invalid_session',
    )
    if (type === 'step_start') {
      requireValid(
        !messageID && typeof part.messageID === 'string' && part.messageID,
        'invalid_step',
      )
      messageID = part.messageID
      answer = ''
      continue
    }
    requireValid(messageID && messageID === part.messageID, 'invalid_step')
    if (type === 'step_finish') {
      requireValid(['stop', 'tool-calls'].includes(part.reason), 'incomplete_step')
      finished = part.reason === 'stop'
      messageID = undefined
    } else if (type === 'text') {
      requireValid(typeof part.text === 'string', 'invalid_text')
      answer += part.text
    } else {
      requireValid(type === 'reasoning' || type === 'tool_use', 'unexpected_event')
      if (type === 'tool_use') requireValid(part.state?.status === 'completed', 'tool_failed')
    }
  }
  requireValid(finished, 'incomplete_run')
  const text = answer.trim()
  const fence = /^```(?:json)?\s*\n([\s\S]*?)\n```$/i.exec(text)
  const data = parse(fence ? fence[1] : text)
  requireValid(data && typeof data === 'object' && !Array.isArray(data), 'expected_object')
  return { sessionID, data }
}

if (import.meta.main) {
  try {
    requireValid(process.argv.length === 3 && process.argv[2] === '0', 'process_failed')
    const chunks = []
    let size = 0
    for await (const chunk of process.stdin) {
      size += chunk.length
      requireValid(size <= limit, 'stream_too_large')
      chunks.push(chunk)
    }
    console.log(JSON.stringify(readRunResult(Buffer.concat(chunks).toString('utf8'), 0)))
  } catch (error) {
    console.error('OpenCode result rejected', error.message)
    process.exitCode = 1
  }
}
