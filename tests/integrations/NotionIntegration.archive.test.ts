// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * #1076: Notion answers an archive of a page that is in the trash already with a 400 ("Can't edit block that is
 * archived", sandbox probe 2026-12-04). A retry after a lost answer or a half-done delete meets it, so `archiveTask` takes
 * it as done; any other 400 stays a failure. Both shapes: through the proxy (an h3 error body) and directly (Notion's
 * own error body, the desktop app).
 */
import { describe, it, expect, afterEach, vi } from 'vitest'

vi.mock('~/composables/useErrorHandler', () => ({
  useErrorHandler: () => ({ handleError: vi.fn() }),
}))

// eslint-disable-next-line import/first -- order-sensitive: mocks must be defined before importing SUT
import { NotionIntegration } from '~/integrations/NotionIntegration'
// eslint-disable-next-line import/first -- order-sensitive: mocks must be defined before importing SUT
import { NotionAPIError, isPageInTrashError } from '~/integrations/NotionClientAPI'

const IN_TRASH = "Can't edit block that is archived. You must unarchive the block before editing."
const proxyBody = (message: string) => ({ statusCode: 400, statusMessage: 'Bad Request', stack: [], data: { error: 'NOTION_API_ERROR', message } })
const notionBody = (message: string) => ({ object: 'error', status: 400, code: 'validation_error', message })

const makeSut = () => new NotionIntegration('tkn', 'db1', { title: 'Name', status: 'Status' } as any, { today: 'Heute', doing: 'Jetzt', waiting: 'Wartet', done: 'Erledigt' } as any, undefined, 'ds-1')

const answer = (status: number, body: unknown) => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status, statusText: status === 400 ? 'Bad Request' : 'OK', headers: { 'Content-Type': 'application/json' } })))
}

describe('isPageInTrashError (#1076)', () => {
  it('reads the 400 of a page in the trash through the proxy and directly', () => {
    expect(isPageInTrashError(new NotionAPIError(400, 'Bad Request', proxyBody(IN_TRASH)))).toBe(true)
    expect(isPageInTrashError(new NotionAPIError(400, 'Bad Request', notionBody(IN_TRASH)))).toBe(true)
  })

  it('no other answer is one', () => {
    expect(isPageInTrashError(new NotionAPIError(400, 'Bad Request', proxyBody('body failed validation: body.properties.Status.select.name')))).toBe(false)
    expect(isPageInTrashError(new NotionAPIError(409, 'Conflict', proxyBody(IN_TRASH)))).toBe(false)
    expect(isPageInTrashError(new NotionAPIError(404, 'Not Found', proxyBody(IN_TRASH)))).toBe(false)
    expect(isPageInTrashError(new Error(IN_TRASH))).toBe(false)
    expect(isPageInTrashError(null)).toBe(false)
  })
})

describe('NotionIntegration.archiveTask (#1076)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('a page already in the trash is done', async () => {
    answer(400, proxyBody(IN_TRASH))
    await expect(makeSut().archiveTask('page-1')).resolves.toBeUndefined()
  })

  it('any other 400 rejects', async () => {
    answer(400, proxyBody('body failed validation'))
    await expect(makeSut().archiveTask('page-1')).rejects.toMatchObject({ statusCode: 400 })
  })

  it('a 404 still rejects with its status (the caller reads it as gone)', async () => {
    answer(404, { statusCode: 404, data: { error: 'NOTION_API_ERROR', message: 'Could not find page' } })
    await expect(makeSut().archiveTask('page-1')).rejects.toMatchObject({ statusCode: 404 })
  })
})
