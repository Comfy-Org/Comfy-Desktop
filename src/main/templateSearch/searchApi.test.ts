import { describe, expect, it } from 'vitest'
import {
  ALSO_TRY_LIMIT,
  parseSearchReply,
  RESULT_LIMIT,
  searchRequest,
  type ModelFile
} from './searchApi'

function result(id: string, extra: Record<string, unknown> = {}) {
  return { kind: 'template', id, fit: 0.8, tags: [], why: [], ...extra }
}

function reply(results: unknown[], extra: Record<string, unknown> = {}) {
  return {
    protocol: 2,
    results,
    total: results.length,
    answer: 'templates',
    unknown_total: 0,
    install_state: 'known',
    models_skipped: 0,
    data: { version: '2.3.0', catalog: 'c', template_library: 't' },
    ignored: [],
    ...extra
  }
}

const ids = (cards: { templateId: string }[]) => cards.map((card) => card.templateId)

describe('searchRequest', () => {
  const models: ModelFile[] = [{ tags: ['model_type:vae'], loader_path: 'v.safetensors' }]

  it("sends the words, a limit and the build's templates folder and model files", () => {
    expect(searchRequest('a poster', { templatesDir: '/t', models })).toEqual({
      query: 'a poster',
      limit: RESULT_LIMIT,
      templates: { dir: '/t' },
      models
    })
  })

  it('leaves the install state unknown without a build', () => {
    expect(searchRequest('a poster', null)).toEqual({ query: 'a poster', limit: RESULT_LIMIT })
  })

  it('sends an empty model list for a build with no model files, so every download shows', () => {
    expect(searchRequest('a poster', { templatesDir: null, models: [] })).toEqual({
      query: 'a poster',
      limit: RESULT_LIMIT,
      models: []
    })
  })

  it("leaves the install state unknown when the build's model files are unknown", () => {
    expect(searchRequest('a poster', { templatesDir: '/t', models: null })).toEqual({
      query: 'a poster',
      limit: RESULT_LIMIT,
      templates: { dir: '/t' }
    })
  })

  it('leaves partner templates out only when asked', () => {
    expect(searchRequest('a poster', null, { partnersOff: true })).toMatchObject({
      exclude: ['partner']
    })
    expect(searchRequest('a poster', null)).not.toHaveProperty('exclude')
  })

  it('sends no protocol 1 field', () => {
    const sent = searchRequest('a poster', { templatesDir: '/t', models }, { partnersOff: true })
    for (const field of ['text', 'run_n', 'download_m', 'siblings_n', 'outcomes', 'installed'])
      expect(sent).not.toHaveProperty(field)
    expect(sent).not.toHaveProperty('partner_on')
  })
})

describe('parseSearchReply', () => {
  it("keeps the search's order and reads each card from its tags", () => {
    const parsed = parseSearchReply(
      reply([
        result('gpt_poster', { tags: ['partner'], why: ['best_match'], fit: 0.96 }),
        result('qwen_poster', {
          tags: ['needs_download', 'needs_agreement'],
          download_bytes: 25_000_000_000,
          fit: 0.96
        }),
        result('edit_poster', { tags: ['needs_image', 'needs_audio'], fit: 0.7 })
      ]),
      (id) =>
        id === 'gpt_poster'
          ? { title: 'GPT poster', thumbnailUrl: 'https://t/g.webp', category: 'Image' }
          : null
    )!

    expect(parsed.answer).toBe('templates')
    expect(parsed.dataVersion).toBe('2.3.0')
    expect(parsed.results).toEqual([
      {
        templateId: 'gpt_poster',
        title: 'GPT poster',
        thumbnailUrl: 'https://t/g.webp',
        category: 'Image',
        partner: true,
        needsDownload: false,
        needsAgreement: false,
        needs: [],
        fit: 0.96,
        best: true,
        nearMatch: false,
        downloadBytes: null
      },
      {
        templateId: 'qwen_poster',
        title: 'qwen_poster',
        thumbnailUrl: null,
        category: null,
        partner: false,
        needsDownload: true,
        needsAgreement: true,
        needs: [],
        fit: 0.96,
        best: false,
        nearMatch: false,
        downloadBytes: 25_000_000_000
      },
      expect.objectContaining({ templateId: 'edit_poster', needs: ['image', 'audio'], fit: 0.7 })
    ])
    expect(parsed.alsoTry).toEqual([])
    expect(parsed.lookup).toBe(false)
  })

  it.each(['templates', 'agent', 'not_a_request', 'nothing_fits'])(
    'reads the answer %s',
    (answer) => {
      expect(parseSearchReply(reply([], { answer }))?.answer).toBe(answer)
    }
  )

  it('reads an answer it does not know as nothing fits, keeping the results', () => {
    const parsed = parseSearchReply(reply([result('poster')], { answer: 'something_new' }))
    expect(parsed).toMatchObject({ answer: 'nothing_fits', results: [{ templateId: 'poster' }] })
  })

  it('shows near matches under another answer in the main list, not under Also try', () => {
    const near = { why: ['near_match'] }
    const parsed = parseSearchReply(
      reply([result('a', near), result('b', near), result('c', near), result('d', near)], {
        answer: 'agent'
      })
    )!
    expect(ids(parsed.results)).toEqual(['a', 'b', 'c', 'd'])
    expect(parsed.results.every((card) => card.nearMatch)).toBe(true)
    expect(parsed.alsoTry).toEqual([])
  })

  it('puts near matches that follow a stronger result under Also try, three at most', () => {
    const near = { why: ['near_match'], fit: 0.3 }
    const parsed = parseSearchReply(
      reply([
        result('strong', { why: ['best_match'] }),
        result('n1', near),
        result('n2', near),
        result('n3', near),
        result('n4', near)
      ])
    )!
    expect(ids(parsed.results)).toEqual(['strong'])
    expect(ids(parsed.alsoTry)).toEqual(['n1', 'n2', 'n3'])
    expect(parsed.alsoTry).toHaveLength(ALSO_TRY_LIMIT)
  })

  it('keeps name matches in the main list, without a match figure', () => {
    const parsed = parseSearchReply(
      reply(
        [
          result('near', { why: ['near_match'] }),
          result('titled', { why: ['name_match'], fit: undefined })
        ],
        { answer: 'nothing_fits' }
      )
    )!
    expect(ids(parsed.results)).toEqual(['near', 'titled'])
    expect(parsed.results[1]).toMatchObject({ fit: null, nearMatch: false, best: false })
  })

  it('does not count a name match as stronger than the near matches after it', () => {
    const parsed = parseSearchReply(
      reply([result('titled', { why: ['name_match'] }), result('near', { why: ['near_match'] })])
    )!
    expect(ids(parsed.results)).toEqual(['titled', 'near'])
    expect(parsed.alsoTry).toEqual([])
  })

  it('reads a search that only names a model as a lookup, with no match figure or best match', () => {
    const named = (id: string, why: string[] = []) =>
      result(id, { why: [...why, 'named_model'], fit: 0.9 })
    const parsed = parseSearchReply(
      reply([
        named('wan_t2v', ['best_match']),
        named('wan_i2v'),
        result('wan_titled', { why: ['name_match'] })
      ])
    )!
    expect(parsed.lookup).toBe(true)
    expect(ids(parsed.results)).toEqual(['wan_t2v', 'wan_i2v', 'wan_titled'])
    expect(parsed.results.every((card) => card.fit === null && !card.best)).toBe(true)
  })

  it.each([
    [
      'wan',
      [
        result('wan_t2v', { why: ['best_match'], fit: 0.0037 }),
        result('wan_partner_t2v', { tags: ['partner'], fit: 0.0037 }),
        result('wan_i2v', { tags: ['needs_download', 'needs_image'], fit: 0 }),
        result('wan_titled', { why: ['name_match'], fit: undefined })
      ]
    ],
    [
      'qwen 2.1',
      [
        result('qwen_t2i', { why: ['best_match'], tags: ['needs_download'], fit: 0.0041 }),
        result('qwen_edit', { tags: ['needs_download', 'needs_image'], fit: 0 }),
        result('qwen_titled', { why: ['name_match'], tags: ['partner'], fit: undefined })
      ]
    ]
  ])(
    'reads the search for %s, led by a near-zero fit and with no named_model, as a lookup',
    (_query, results) => {
      const parsed = parseSearchReply(reply(results))!
      expect(parsed.lookup).toBe(true)
      expect(parsed.results).toHaveLength(results.length)
      expect(parsed.results.every((card) => card.fit === null && !card.best)).toBe(true)
    }
  )

  it('reads a templates answer led by a real fit as no lookup, even without named_model', () => {
    const parsed = parseSearchReply(
      reply([result('poster', { why: ['best_match'], fit: 0.05 }), result('banner', { fit: 0 })])
    )!
    expect(parsed.lookup).toBe(false)
  })

  it.each([
    ['a result that does not name the model', [['named_model'], []]],
    ['a near match', [['named_model'], ['named_model', 'near_match']]]
  ])('reads a search with %s as no lookup', (_name, whys) => {
    const parsed = parseSearchReply(reply(whys.map((why, i) => result(`t${i}`, { why }))))!
    expect(parsed.lookup).toBe(false)
  })

  it('reads a lookup only under a templates answer', () => {
    const parsed = parseSearchReply(
      reply([result('wan', { why: ['named_model'] })], { answer: 'nothing_fits' })
    )!
    expect(parsed.lookup).toBe(false)
  })

  it('leaves out the install tags when the install state is unknown', () => {
    const parsed = parseSearchReply(reply([result('poster')], { install_state: 'unknown' }))!
    expect(parsed.results[0]).toMatchObject({ needsDownload: false, downloadBytes: null })
  })

  it('reads a terms tag only alongside a download, and a size only on a download', () => {
    const parsed = parseSearchReply(
      reply([result('odd', { tags: ['needs_agreement'], download_bytes: 5 })])
    )!
    expect(parsed.results[0]).toMatchObject({ needsAgreement: false, downloadBytes: null })
  })

  it('ignores tags, rank reasons, fields and kinds of result it does not know', () => {
    const parsed = parseSearchReply(
      reply(
        [
          result('poster', { tags: ['runs_fast'], why: ['trending'], prompt: { text: 'x' } }),
          { kind: 'app', id: 'some_app' }
        ],
        { offer_agent: true, something_new: 1 }
      )
    )!
    expect(ids(parsed.results)).toEqual(['poster'])
    expect(parsed.results[0]).toMatchObject({ partner: false, needs: [], best: false })
  })

  it.each([
    ['above one', 1.2],
    ['below zero', -0.1],
    ['not a number', '0.8']
  ])('shows no match figure for a fit %s', (_name, fit) => {
    expect(parseSearchReply(reply([result('poster', { fit })]))!.results[0]!.fit).toBeNull()
  })

  it('skips a result whose id is not a template id, and a repeated one', () => {
    const parsed = parseSearchReply(
      reply([result('../evil'), result('poster'), result('poster'), result('')])
    )!
    expect(ids(parsed.results)).toEqual(['poster'])
  })

  it.each([
    ['not an object', 'nope'],
    ['no results list', { answer: 'templates' }],
    ['a protocol 1 answer', { outcome: { kind: 'template' }, split: { run: [] } }]
  ])('refuses %s', (_name, body) => {
    expect(parseSearchReply(body)).toBeNull()
  })

  it('reads no data version when the reply has none', () => {
    expect(parseSearchReply(reply([], { data: undefined }))?.dataVersion).toBeNull()
  })
})
