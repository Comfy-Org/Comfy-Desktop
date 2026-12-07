import { describe, expect, it } from 'vitest'
import { EXPLORE_WORKFLOWS } from './fixtures'

describe('preview sample workflows', () => {
  const pictures = EXPLORE_WORKFLOWS.flatMap((workflow) => [
    workflow.thumbnailUrl,
    ...workflow.media.map((item) => item.url)
  ])

  it('load every picture from files kept in the repository', () => {
    expect(pictures.length).toBeGreaterThan(0)
    expect(pictures.filter((url) => url === null || /^https?:/i.test(url))).toEqual([])
  })

  it.each(pictures)('serves %s', async (url) => {
    const response = await fetch(url ?? '')
    expect(response.ok).toBe(true)
    expect(response.headers.get('content-type')).toMatch(/^(image|video)\//)
  })
})
