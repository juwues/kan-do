// @vitest-environment node
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// #1106: a change of the "Unterteilen" prompt reaches `main` only with an eval run. `npm run ai:eval` (on a Mac with
// Apple Intelligence) writes `ai/results/subtask-split.summary.json` with the SHA-256 of the prompt file's raw bytes;
// this test, run by the PR CI without Python or the model, fails when the two disagree. docs/ai/README.md "Change the prompt".

const root = resolve(__dirname, '../..')
const promptPath = 'ai/prompts/subtask-split.json'
const summaryPath = 'ai/results/subtask-split.summary.json'
const fix = `run \`npm run ai:eval\` on a Mac with Apple Intelligence and commit ${summaryPath} with the prompt`

interface Summary {
  prompt: { file: string, version: string, sha256: string }
  tasks: Record<string, { status: string }>
}

const promptBytes = readFileSync(resolve(root, promptPath))
const summary = JSON.parse(readFileSync(resolve(root, summaryPath), 'utf8')) as Summary

describe('AI prompt guard (#1106)', () => {
  it('the eval summary was made from the prompt file as it is now', () => {
    const hash = createHash('sha256').update(promptBytes).digest('hex')
    expect(summary.prompt.file).toBe(promptPath)
    expect(summary.prompt.sha256, `${promptPath} changed since the last eval run: ${fix}`).toBe(hash)
  })

  it('the summary names the prompt version in the file', () => {
    const { version } = JSON.parse(promptBytes.toString('utf8')) as { version: string }
    expect(summary.prompt.version, fix).toBe(version)
  })

  it('the run behind the summary ran on-device', () => {
    expect(summary.tasks.on_device?.status, fix).toBe('ran')
  })
})
