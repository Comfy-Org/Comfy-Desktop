import { describe, expect, it } from 'vitest'
import {
  ENROL_MAX_AGE_MS,
  HOLD_MAX_AGE_MS,
  appliedPassThrough,
  enrolledAgentOverride,
  campaignCandidateGrants,
  parseCampaignAnswer,
  parseCampaignRecords,
  parseCampaignRegistry,
  heldArgUnanswered,
  planCampaignArgs,
  scopeCampaignRegistry
} from './coreBetaCampaigns'
import type { CampaignAnswer, CampaignFacts } from './coreBetaCampaigns'
import type { ComfyArgsSchema } from './comfy-args'

const KEY = 'desktop_core_beta_agent'
const KEY_W2 = 'desktop_core_beta_agent_w2'
const NOW = Date.UTC(2026, 9, 7)
const HOUR_MS = 60 * 60 * 1000
const SHA = 'a'.repeat(40)

const schemaOf = (...names: string[]): ComfyArgsSchema => ({
  args: names.map((name) => ({
    name,
    flag: `--${name}`,
    help: '',
    type: 'boolean' as const,
    category: 'other'
  })),
  knownFlags: new Set(names)
})

function agentPayload(enrolment: unknown = { epoch: 1, epochs: [1] }, extra: object = {}): object {
  return {
    grants: [
      {
        arg: '--enable-agent',
        min_core_version: '0.3.60',
        requires_args: ['--enable-assets'],
        enrolment,
        ...extra
      }
    ],
    agent_requirements_override: { 'comfy-agent': '0.2.3' }
  }
}

function answer(variant: string | boolean, payload: unknown = agentPayload(), fetchedAt = NOW) {
  return parseCampaignAnswer(variant, payload, fetchedAt)!
}

function facts(overrides: Partial<CampaignFacts> = {}): CampaignFacts {
  return {
    registry: [{ key: KEY, args: ['--enable-agent'] }],
    answers: new Map([[KEY, answer('enrol')]]),
    records: {},
    betaEnabled: true,
    presentArgs: ['--enable-assets'],
    core: { semver: '0.3.61', exact: true, verified: true, current: true },
    commits: { head: null, ancestry: new Map() },
    schema: schemaOf('enable-agent', 'enable-assets'),
    idClass: 'machine_derived',
    now: NOW,
    ...overrides
  }
}

const member = { [KEY]: { '--enable-agent': { epoch: 1, enrolledAt: NOW - 30 * 24 * HOUR_MS } } }

function args(plan: ReturnType<typeof planCampaignArgs>): string[] {
  return plan.applied.map((entry) => entry.grant.arg)
}

describe('parseCampaignRegistry', () => {
  it('keeps well-formed entries in order', () => {
    expect(
      parseCampaignRegistry(true, [
        { key: KEY, args: ['--enable-agent'] },
        { key: KEY_W2, args: ['--enable-agent'] }
      ])
    ).toEqual([
      { key: KEY, args: ['--enable-agent'] },
      { key: KEY_W2, args: ['--enable-agent'] }
    ])
  })

  it('has no answer without a value, so the saved registry holds', () => {
    expect(parseCampaignRegistry(undefined, undefined)).toBeUndefined()
  })

  it.each([
    ['false', false, [{ key: KEY, args: ['--enable-agent'] }]],
    ['a non-array payload', true, { key: KEY }],
    [
      'more than 8 entries',
      true,
      Array.from({ length: 9 }, (_, i) => ({ key: `k${i}`, args: ['--enable-agent'] }))
    ]
  ])('lists nothing for %s', (_label, value, payload) => {
    expect(parseCampaignRegistry(value, payload)).toEqual([])
  })

  it('skips slot #0, the registry itself, repeats, bad keys and non --enable- args', () => {
    expect(
      parseCampaignRegistry(true, [
        { key: 'desktop_core_beta_features', args: ['--enable-agent'] },
        { key: 'desktop_campaigns', args: ['--enable-agent'] },
        { key: 'Bad-Key', args: ['--enable-agent'] },
        { key: KEY, args: ['--disable-assets'] },
        { key: KEY, args: [] },
        { key: KEY, args: ['--enable-agent'] },
        { key: KEY, args: ['--enable-assets'] }
      ])
    ).toEqual([{ key: KEY, args: ['--enable-agent'] }])
  })
})

describe('parseCampaignAnswer', () => {
  it('reads the variant, grant, enrolment, requirement and fetch time', () => {
    const parsed = answer('enrol')
    expect(parsed.enrol).toBe(true)
    expect(parsed.fetchedAt).toBe(NOW)
    expect(parsed.grants).toEqual([
      {
        grant: { arg: '--enable-agent', minCoreVersion: '0.3.60' },
        epoch: 1,
        epochs: [1],
        requiresArgs: ['--enable-assets']
      }
    ])
  })

  it.each([['hold'], [true], ['ENROL']])('only the exact enrol variant enrols: %s', (variant) => {
    expect(answer(variant).enrol).toBe(false)
  })

  it('grants nothing on false, keeping the answer so it overwrites a saved one', () => {
    expect(answer(false)).toMatchObject({ enrol: false, grants: [] })
  })

  it.each([
    ['missing', undefined],
    ['not an object', 1],
    ['a zero epoch', { epoch: 0, epochs: [0] }],
    ['epochs without the epoch', { epoch: 2, epochs: [1] }],
    ['a fractional epoch', { epoch: 1.5, epochs: [1.5] }],
    ['too many epochs', { epoch: 1, epochs: Array.from({ length: 17 }, (_, i) => i + 1) }]
  ])(
    'drops a grant whose enrolment is %s, never degrading it to a plain grant',
    (_l, enrolment) => {
      const payload = agentPayload(enrolment)
      if (enrolment === undefined)
        delete (payload as { grants: Array<{ enrolment?: unknown }> }).grants[0]!.enrolment
      expect(answer('enrol', payload).grants).toEqual([])
    }
  )

  it('drops a non --enable- grant and a malformed requires_args', () => {
    expect(
      answer('enrol', {
        grants: [
          {
            arg: '--disable-assets',
            min_core_version: '0.3.0',
            enrolment: { epoch: 1, epochs: [1] }
          }
        ]
      }).grants
    ).toEqual([])
    expect(
      answer('enrol', agentPayload(undefined, { requires_args: '--enable-assets' })).grants
    ).toEqual([])
    expect(answer('enrol', agentPayload(undefined, { requires_args: [1] })).grants).toEqual([])
  })

  it('grants nothing when the payload names one arg twice', () => {
    const grant = agentPayload() as { grants: unknown[] }
    expect(answer('enrol', { grants: [grant.grants[0], grant.grants[0]] }).grants).toEqual([])
  })

  it('has no answer without a value', () => {
    expect(parseCampaignAnswer(undefined, undefined)).toBeUndefined()
  })
})

describe('campaignCandidateGrants', () => {
  const registry = [{ key: KEY, args: ['--enable-agent'] }]
  const grantOf = (variant: string, payload: unknown = agentPayload()) =>
    new Map([[KEY, answer(variant, payload)]])

  it('lists an enrol draw and a held member, and nothing for a non-member on hold', () => {
    expect(
      campaignCandidateGrants(registry, grantOf('enrol'), {}, NOW, 'machine_derived')
    ).toHaveLength(1)
    expect(
      campaignCandidateGrants(registry, grantOf('hold'), member, NOW, 'machine_derived')
    ).toHaveLength(1)
    expect(campaignCandidateGrants(registry, grantOf('hold'), {}, NOW, 'machine_derived')).toEqual(
      []
    )
  })

  it('skips answers the planner would drop as stale, so their commits are never proven', () => {
    const old = (variant: string, age: number) =>
      new Map([[KEY, answer(variant, agentPayload(), NOW - age)]])
    expect(
      campaignCandidateGrants(
        registry,
        old('hold', 8 * 24 * HOUR_MS),
        member,
        NOW,
        'machine_derived'
      )
    ).toEqual([])
    expect(
      campaignCandidateGrants(registry, old('enrol', 49 * HOUR_MS), {}, NOW, 'machine_derived')
    ).toEqual([])
    expect(
      campaignCandidateGrants(
        registry,
        old('hold', 6 * 24 * HOUR_MS),
        member,
        NOW,
        'machine_derived'
      )
    ).toHaveLength(1)
  })

  it('skips an enrol draw an id that does not last could never take, but keeps a member', () => {
    for (const cls of ['provisional', 'random_fallback', 'placeholder_fallback'] as const) {
      expect(campaignCandidateGrants(registry, grantOf('enrol'), {}, NOW, cls)).toEqual([])
      expect(campaignCandidateGrants(registry, grantOf('hold'), member, NOW, cls)).toHaveLength(1)
    }
  })

  it('skips a void record, an unlisted arg and an unlisted key', () => {
    const voided = grantOf('hold', agentPayload({ epoch: 2, epochs: [2] }))
    expect(campaignCandidateGrants(registry, voided, member, NOW, 'machine_derived')).toEqual([])
    expect(
      campaignCandidateGrants(
        [{ key: KEY, args: ['--enable-assets'] }],
        grantOf('enrol'),
        {},
        NOW,
        'machine_derived'
      )
    ).toEqual([])
    expect(campaignCandidateGrants([], grantOf('enrol'), {}, NOW, 'machine_derived')).toEqual([])
  })
})

describe('parseCampaignRecords', () => {
  it('keeps well-formed records only', () => {
    expect(
      parseCampaignRecords({
        [KEY]: {
          '--enable-agent': { epoch: 1, enrolledAt: 5 },
          '--enable-x': { epoch: 0, enrolledAt: 5 }
        },
        broken: 'x'
      })
    ).toEqual({ [KEY]: { '--enable-agent': { epoch: 1, enrolledAt: 5 } } })
  })
})

describe('planCampaignArgs: enrol', () => {
  it('enrols a machine_derived, assets-on machine on a fresh enrol answer', () => {
    const plan = planCampaignArgs(facts())
    expect(plan.applied).toMatchObject([{ key: KEY, epoch: 1, enrolledNow: true, fetchedAt: NOW }])
    expect(args(plan)).toEqual(['--enable-agent'])
    expect(plan.misses).toEqual([])
  })

  it('refuses when assets is off: the requires_args gate', () => {
    const plan = planCampaignArgs(facts({ presentArgs: [] }))
    expect(plan.applied).toEqual([])
    expect(plan.misses).toEqual([
      { key: KEY, arg: '--enable-agent', member: false, reason: 'requires_args' }
    ])
  })

  it('a payload WITHOUT requires_args enrols an assets-off machine (the gate is the payload)', () => {
    const payload = agentPayload()
    delete (payload as { grants: Array<{ requires_args?: unknown }> }).grants[0]!.requires_args
    const plan = planCampaignArgs(
      facts({ presentArgs: [], answers: new Map([[KEY, answer('enrol', payload)]]) })
    )
    expect(args(plan)).toEqual(['--enable-agent'])
  })

  it.each([['random_fallback'], ['placeholder_fallback'], ['provisional']] as const)(
    'never enrols on a %s id',
    (idClass) => {
      const plan = planCampaignArgs(facts({ idClass }))
      expect(plan.applied).toEqual([])
      expect(plan.misses).toMatchObject([{ member: false, reason: 'id_class' }])
    }
  )

  it.each([
    ['older than 48 h', NOW - ENROL_MAX_AGE_MS - 1],
    ['more than 1 h in the future', NOW + HOUR_MS + 1]
  ])('refuses an enrol answer %s', (_label, fetchedAt) => {
    const plan = planCampaignArgs(
      facts({ answers: new Map([[KEY, answer('enrol', agentPayload(), fetchedAt)]]) })
    )
    expect(plan.misses).toMatchObject([{ reason: 'stale_answer' }])
  })

  it('does not count a required arg the core does not support', () => {
    const plan = planCampaignArgs(facts({ schema: schemaOf('enable-agent') }))
    expect(plan.misses).toMatchObject([{ reason: 'requires_args' }])
  })

  it('reports a stale commit-range answer as stale, not as failing its gates', () => {
    const ranged = {
      grants: [
        {
          arg: '--enable-agent',
          commit_ranges: [['a'.repeat(40), null]],
          enrolment: { epoch: 1, epochs: [1] }
        }
      ]
    }
    const stale = NOW - ENROL_MAX_AGE_MS - 1
    const plan = planCampaignArgs(
      facts({ answers: new Map([[KEY, answer('enrol', ranged, stale)]]) })
    )
    expect(plan.misses).toMatchObject([{ reason: 'stale_answer' }])
    const held = planCampaignArgs(
      facts({
        answers: new Map([[KEY, answer('hold', ranged, NOW - 8 * 24 * HOUR_MS)]]),
        records: member
      })
    )
    expect(held.misses).toMatchObject([{ member: true, reason: 'stale_answer' }])
  })

  it('enrols on an answer exactly 48 h old', () => {
    const fetchedAt = NOW - ENROL_MAX_AGE_MS
    const plan = planCampaignArgs(
      facts({ answers: new Map([[KEY, answer('enrol', agentPayload(), fetchedAt)]]) })
    )
    expect(args(plan)).toEqual(['--enable-agent'])
  })

  it('refuses an enrol answer with no fetch time', () => {
    const plan = planCampaignArgs(
      facts({ answers: new Map([[KEY, parseCampaignAnswer('enrol', agentPayload())!]]) })
    )
    expect(plan.misses).toMatchObject([{ reason: 'stale_answer' }])
  })

  it('does nothing on hold for a machine that never enrolled', () => {
    const plan = planCampaignArgs(facts({ answers: new Map([[KEY, answer('hold')]]) }))
    expect(plan).toEqual({ applied: [], misses: [], trace: [] })
  })

  it('refuses when the user passed the arg or its opposite', () => {
    for (const userArg of ['--enable-agent', '--disable-agent']) {
      const plan = planCampaignArgs(facts({ presentArgs: ['--enable-assets', userArg] }))
      expect(plan.misses).toMatchObject([{ reason: 'present' }])
    }
  })

  it('refuses when the version gate fails, and when the core cannot parse the arg', () => {
    expect(
      planCampaignArgs(
        facts({ core: { semver: '0.3.59', exact: true, verified: true, current: true } })
      ).misses
    ).toMatchObject([{ reason: 'gates' }])
    expect(planCampaignArgs(facts({ schema: schemaOf('enable-assets') })).misses).toMatchObject([
      { reason: 'unsupported' }
    ])
  })

  it('honours a commit-range grant through the shared selection', () => {
    const payload = {
      grants: [
        {
          arg: '--enable-agent',
          commit_ranges: [[SHA, null]],
          enrolment: { epoch: 1, epochs: [1] }
        }
      ]
    }
    const base = facts({ answers: new Map([[KEY, answer('enrol', payload)]]) })
    expect(args(planCampaignArgs(base))).toEqual([])
    const inRange = { ...base, commits: { head: 'b'.repeat(40), ancestry: new Map([[SHA, true]]) } }
    expect(args(planCampaignArgs(inRange))).toEqual(['--enable-agent'])
  })

  it('enrols a verified release at the release floor when git could not relate the range', () => {
    const grant = { arg: '--enable-agent', commit_ranges: [[SHA, null]] }
    const enrolment = { epoch: 1, epochs: [1] }
    const unresolved = { head: 'b'.repeat(40), ancestry: new Map<string, boolean>() }
    const plan = (
      extra: object,
      core = { semver: '0.46.1', exact: true, verified: true, current: true }
    ) =>
      planCampaignArgs(
        facts({
          answers: new Map([
            [KEY, answer('enrol', { grants: [{ ...grant, ...extra, enrolment }] })]
          ]),
          core,
          commits: unresolved
        })
      )

    expect(args(plan({ release_floor: '0.42.4' }))).toEqual(['--enable-agent'])
    expect(plan({}).misses, 'without a floor the answer is unchanged').toMatchObject([
      { reason: 'gates' }
    ])
    expect(
      plan(
        { release_floor: '0.42.4' },
        { semver: '0.42.3', exact: true, verified: true, current: true }
      ).misses
    ).toMatchObject([{ reason: 'gates' }])
  })
})

describe('planCampaignArgs: beta off', () => {
  const OTHER = 'desktop_core_beta_other'
  const grantFor = (arg: string) => ({
    arg,
    min_core_version: '0.3.60',
    enrolment: { epoch: 1, epochs: [1] }
  })
  const HASHING = '--enable-asset-hashing'
  const agentAndHashing = {
    ...agentPayload(),
    grants: [...(agentPayload() as { grants: unknown[] }).grants, grantFor(HASHING)]
  }
  const schema = schemaOf('enable-agent', 'enable-assets', 'enable-asset-hashing')
  const sameCampaign = {
    registry: [{ key: KEY, args: ['--enable-agent', HASHING] }],
    answers: new Map([[KEY, answer('enrol', agentAndHashing)]]),
    schema
  }
  const otherCampaign = {
    registry: [
      { key: KEY, args: ['--enable-agent'] },
      { key: OTHER, args: [HASHING] }
    ],
    answers: new Map([
      [KEY, answer('enrol')],
      [OTHER, answer('enrol', { grants: [grantFor(HASHING)] })]
    ]),
    schema
  }

  it('applies the agent grant and carries its requirement pins', () => {
    const plan = planCampaignArgs(facts({ betaEnabled: false }))
    expect(args(plan)).toEqual(['--enable-agent'])
    expect(plan.applied[0]).toMatchObject({ enrolledNow: true, epoch: 1 })
    expect(appliedPassThrough(plan.applied, '--enable-agent')).toEqual({ 'comfy-agent': '0.2.3' })
  })

  it('holds a member on the agent grant', () => {
    const plan = planCampaignArgs(
      facts({ betaEnabled: false, records: member, answers: new Map([[KEY, answer('hold')]]) })
    )
    expect(plan.applied).toMatchObject([{ grant: { arg: '--enable-agent' }, enrolledNow: false }])
  })

  it.each([
    ['in the agent campaign', sameCampaign],
    ['in another campaign', otherCampaign]
  ])('keeps a beta-only grant %s out with beta off', (_where, scenario) => {
    expect(args(planCampaignArgs(facts(scenario)))).toEqual(['--enable-agent', HASHING])
    const off = planCampaignArgs(facts({ ...scenario, betaEnabled: false }))
    expect(args(off)).toEqual(['--enable-agent'])
    expect(off.misses).toEqual([])
    expect(off.trace.join('\n')).not.toContain(HASHING)
  })

  it('reports a held beta-only arg with no answer only while beta is on', () => {
    const records = {
      [OTHER]: { [HASHING]: { epoch: 1, enrolledAt: NOW - 30 * 24 * HOUR_MS } }
    }
    const unanswered = { records, registry: [], answers: new Map() }
    expect(planCampaignArgs(facts(unanswered)).misses).toEqual([
      { key: OTHER, arg: HASHING, member: true, reason: 'no_answer' }
    ])
    expect(planCampaignArgs(facts({ ...unanswered, betaEnabled: false })).misses).toEqual([])
  })

  const commitGated = {
    grants: [
      { arg: '--enable-agent', commit_ranges: [[SHA, null]], enrolment: { epoch: 1, epochs: [1] } }
    ]
  }
  it.each([
    ['an id that does not last', { idClass: 'random_fallback' as const }, 'id_class'],
    [
      'an enrol answer older than 48 h',
      { answers: new Map([[KEY, answer('enrol', agentPayload(), NOW - 49 * HOUR_MS)]]) },
      'stale_answer'
    ],
    [
      '--disable-agent in the launch args',
      { presentArgs: ['--enable-assets', '--disable-agent'] },
      'present'
    ],
    ['a missing required arg', { presentArgs: [] }, 'requires_args'],
    [
      'a core outside the commit range',
      { answers: new Map([[KEY, answer('enrol', commitGated)]]) },
      'gates'
    ],
    ['a core without the arg', { schema: schemaOf('enable-assets') }, 'unsupported']
  ])('still refuses the agent grant for %s', (_name, overrides, reason) => {
    const plan = planCampaignArgs(facts({ betaEnabled: false, ...overrides }))
    expect(plan.applied).toEqual([])
    expect(plan.misses).toMatchObject([{ key: KEY, arg: '--enable-agent', reason }])
  })

  it('enrols nobody on hold or on a false answer', () => {
    for (const variant of ['hold', false]) {
      const plan = planCampaignArgs(
        facts({ betaEnabled: false, answers: new Map([[KEY, answer(variant)]]) })
      )
      expect(plan).toEqual({ applied: [], misses: [], trace: [] })
    }
  })
})

describe('scopeCampaignRegistry', () => {
  const registry = [
    { key: KEY, args: ['--enable-agent', '--enable-asset-hashing'] },
    { key: KEY_W2, args: ['--enable-asset-hashing'] }
  ]

  it('keeps the whole registry with beta on', () => {
    expect(scopeCampaignRegistry(registry, true)).toEqual(registry)
  })

  it('keeps only the agent arg, and drops a campaign left with none, with beta off', () => {
    expect(scopeCampaignRegistry(registry, false)).toEqual([{ key: KEY, args: ['--enable-agent'] }])
  })
})

describe('planCampaignArgs: hold', () => {
  const hold = (overrides: Partial<CampaignFacts> = {}): CampaignFacts =>
    facts({ answers: new Map([[KEY, answer('hold')]]), records: member, ...overrides })

  it('applies a recorded arg on hold, whatever the id class and answer age', () => {
    const old = answer('hold', agentPayload(), NOW - 6 * 24 * HOUR_MS)
    const plan = planCampaignArgs(
      hold({ idClass: 'random_fallback', answers: new Map([[KEY, old]]) })
    )
    expect(plan.applied).toMatchObject([{ key: KEY, epoch: 1, enrolledNow: false }])
  })

  it('drops a held grant once its answer is more than 7 days old, in the same process', () => {
    const sixDaysOld = answer('hold', agentPayload(), NOW - 6 * 24 * HOUR_MS)
    const facts6 = hold({ answers: new Map([[KEY, sixDaysOld]]) })
    expect(args(planCampaignArgs(facts6))).toEqual(['--enable-agent'])
    const later = planCampaignArgs({ ...facts6, now: NOW + 2 * 24 * HOUR_MS })
    expect(later.applied).toEqual([])
    expect(later.misses).toEqual([
      { key: KEY, arg: '--enable-agent', member: true, reason: 'stale_answer' }
    ])
  })

  it.each([
    ['exactly 7 days old', NOW - HOLD_MAX_AGE_MS, true],
    ['7 days in the future', NOW + HOLD_MAX_AGE_MS, true],
    ['more than 7 days in the future', NOW + HOLD_MAX_AGE_MS + 1, false]
  ])('holds on an answer %s: %s', (_label, fetchedAt, holds) => {
    const plan = planCampaignArgs(
      hold({ answers: new Map([[KEY, answer('hold', agentPayload(), fetchedAt)]]) })
    )
    expect(plan.applied.length > 0).toBe(holds)
  })

  it('holds on an enrol answer too, without re-enrolling', () => {
    const plan = planCampaignArgs(hold({ answers: new Map([[KEY, answer('enrol')]]) }))
    expect(plan.applied).toMatchObject([{ enrolledNow: false }])
  })

  it('idles a member while assets is off, and holds again once it is back', () => {
    const off = planCampaignArgs(hold({ presentArgs: [] }))
    expect(off.applied).toEqual([])
    expect(off.misses).toEqual([
      { key: KEY, arg: '--enable-agent', member: true, reason: 'requires_args' }
    ])
    expect(args(planCampaignArgs(hold()))).toEqual(['--enable-agent'])
  })

  it('idles a member whose gate fails (the record is not touched here)', () => {
    const plan = planCampaignArgs(
      hold({ core: { semver: '0.3.50', exact: true, verified: true, current: true } })
    )
    expect(plan.misses).toMatchObject([{ member: true, reason: 'gates' }])
  })

  it('voids a record whose epoch is no longer accepted', () => {
    const payload = agentPayload({ epoch: 2, epochs: [2] })
    expect(planCampaignArgs(hold({ answers: new Map([[KEY, answer('hold', payload)]]) }))).toEqual({
      applied: [],
      misses: [],
      trace: []
    })
  })

  it('re-enrols a void record into the new epoch on an enrol answer', () => {
    const payload = agentPayload({ epoch: 2, epochs: [2] })
    const plan = planCampaignArgs(hold({ answers: new Map([[KEY, answer('enrol', payload)]]) }))
    expect(plan.applied).toMatchObject([{ epoch: 2, enrolledNow: true }])
  })

  it('keeps holding wave 1 while epochs lists it alongside the new epoch', () => {
    const payload = agentPayload({ epoch: 2, epochs: [1, 2] })
    const plan = planCampaignArgs(hold({ answers: new Map([[KEY, answer('enrol', payload)]]) }))
    expect(plan.applied).toMatchObject([{ epoch: 1, enrolledNow: false }])
  })

  it('applies nothing once the campaign grants nothing (served false)', () => {
    expect(planCampaignArgs(hold({ answers: new Map([[KEY, answer(false)]]) })).applied).toEqual([])
  })

  it('applies nothing once the key is unlisted from the registry', () => {
    expect(planCampaignArgs(hold({ registry: [] })).applied).toEqual([])
  })
})

describe('planCampaignArgs: members with no answer', () => {
  const noAnswer = [{ key: KEY, arg: '--enable-agent', member: true, reason: 'no_answer' }]

  it.each([
    ['unlisted from the registry', { registry: [] }],
    ['listed, but its answer expired or never arrived', { answers: new Map() }],
    ['killed: the campaign serves false', { answers: new Map([[KEY, answer(false)]]) }],
    [
      'the registry no longer lists its arg for the campaign',
      {
        registry: [{ key: KEY, args: ['--enable-assets'] }],
        answers: new Map([[KEY, answer('hold')]])
      }
    ],
    [
      'the grant was removed from the payload',
      { answers: new Map([[KEY, answer('hold', { grants: [] })]]) }
    ]
  ])('reports an enrolled machine as idle when %s', (_label, overrides) => {
    const plan = planCampaignArgs(facts({ records: member, ...overrides }))
    expect(plan.applied).toEqual([])
    expect(plan.misses).toEqual(noAnswer)
  })

  it('reports nothing extra for a held member or a voided epoch', () => {
    expect(
      planCampaignArgs(facts({ records: member, answers: new Map([[KEY, answer('hold')]]) })).misses
    ).toEqual([])
    const voided = answer('hold', agentPayload({ epoch: 2, epochs: [2] }))
    expect(
      planCampaignArgs(facts({ records: member, answers: new Map([[KEY, voided]]) })).misses
    ).toEqual([])
  })

  it('still reports a held agent arg with no answer while beta is off', () => {
    expect(
      planCampaignArgs(facts({ records: member, registry: [], betaEnabled: false })).misses
    ).toEqual([{ key: KEY, arg: '--enable-agent', member: true, reason: 'no_answer' }])
  })
})

describe('heldArgUnanswered', () => {
  const unanswered = (overrides: Partial<CampaignFacts>): boolean => {
    const f = facts({ records: member, ...overrides })
    return heldArgUnanswered(planCampaignArgs(f).misses, f, '--enable-agent')
  }

  it("is true for a member whose listed campaign's flag gave no answer", () => {
    expect(unanswered({ answers: new Map() })).toBe(true)
  })

  it.each([
    ['unlisted from the registry', { registry: [], answers: new Map() }],
    ['killed: the campaign serves false', { answers: new Map([[KEY, answer(false)]]) }],
    [
      'the grant was removed from the payload',
      { answers: new Map([[KEY, answer('hold', { grants: [] })]]) }
    ],
    [
      'the registry no longer lists its arg',
      { registry: [{ key: KEY, args: ['--enable-assets'] }], answers: new Map() }
    ],
    ['held by a live answer', { answers: new Map([[KEY, answer('hold')]]) }]
  ])('is false when %s, which is a decision, not a missing answer', (_label, overrides) => {
    expect(unanswered(overrides)).toBe(false)
  })

  it("is false when the unanswered member's arg is another one", () => {
    const misses = [
      { key: KEY, arg: '--enable-assets', member: true, reason: 'no_answer' as const }
    ]
    const campaigns = {
      registry: [{ key: KEY, args: ['--enable-agent', '--enable-assets'] }],
      answers: new Map()
    }
    expect(heldArgUnanswered(misses, campaigns, '--enable-agent')).toBe(false)
    expect(heldArgUnanswered(misses, campaigns, '--enable-assets')).toBe(true)
  })

  it('is false for a machine that never enrolled', () => {
    const f = facts({ answers: new Map() })
    expect(heldArgUnanswered(planCampaignArgs(f).misses, f, '--enable-agent')).toBe(false)
  })
})

describe('planCampaignArgs: isolation', () => {
  it('refuses a grant its registry entry does not list', () => {
    const plan = planCampaignArgs(facts({ registry: [{ key: KEY, args: ['--enable-assets'] }] }))
    expect(plan.applied).toEqual([])
    expect(plan.trace).toContain(
      `[core-campaign] ${KEY}: --enable-agent refused: not listed for this campaign`
    )
  })

  it('withholds an arg slot #0 already applied, without enrolling', () => {
    const plan = planCampaignArgs(facts({ presentArgs: ['--enable-assets', '--enable-agent'] }))
    expect(plan.applied).toEqual([])
  })

  it('withholds a campaign arg whose opposite is already present', () => {
    const payload = {
      grants: [
        {
          arg: '--enable-asset-hashing',
          min_core_version: '0.3.0',
          enrolment: { epoch: 1, epochs: [1] }
        }
      ]
    }
    const plan = planCampaignArgs(
      facts({
        registry: [{ key: KEY, args: ['--enable-asset-hashing'] }],
        answers: new Map([[KEY, answer('enrol', payload)]]),
        presentArgs: ['--disable-asset-hashing']
      })
    )
    expect(plan.misses).toMatchObject([{ reason: 'present' }])
  })

  it('refuses a campaign granting --enable-assets: Desktop asks for assets itself', () => {
    const payload = {
      grants: [
        { arg: '--enable-assets', min_core_version: '0.3.0', enrolment: { epoch: 1, epochs: [1] } }
      ]
    }
    const plan = planCampaignArgs(
      facts({
        registry: [{ key: KEY, args: ['--enable-assets'] }],
        answers: new Map([[KEY, answer('enrol', payload)]]),
        presentArgs: []
      })
    )
    expect(args(plan)).toEqual([])
  })

  it('decides earlier registry entries first: a wave-1 member never enrols into wave 2', () => {
    const plan = planCampaignArgs(
      facts({
        registry: [
          { key: KEY, args: ['--enable-agent'] },
          { key: KEY_W2, args: ['--enable-agent'] }
        ],
        answers: new Map([
          [KEY, answer('hold')],
          [KEY_W2, answer('enrol')]
        ]),
        records: member
      })
    )
    expect(plan.applied).toMatchObject([{ key: KEY, enrolledNow: false }])
    expect(args(plan)).toEqual(['--enable-agent'])
  })

  it('lets a non-member enrol into wave 2 while wave 1 is still listed', () => {
    const plan = planCampaignArgs(
      facts({
        registry: [
          { key: KEY, args: ['--enable-agent'] },
          { key: KEY_W2, args: ['--enable-agent'] }
        ],
        answers: new Map([
          [KEY, answer('hold')],
          [KEY_W2, answer('enrol')]
        ])
      })
    )
    expect(plan.applied).toMatchObject([{ key: KEY_W2, enrolledNow: true }])
  })
})

describe('appliedPassThrough', () => {
  it('returns the raw override of the campaign that applied the arg', () => {
    const plan = planCampaignArgs(facts())
    expect(appliedPassThrough(plan.applied, '--enable-agent')).toEqual({ 'comfy-agent': '0.2.3' })
  })

  it('is undefined when no campaign applied the arg', () => {
    expect(
      appliedPassThrough(planCampaignArgs(facts({ presentArgs: [] })).applied, '--enable-agent')
    ).toBeUndefined()
  })

  it('is undefined for a payload without the field', () => {
    const payload: CampaignAnswer = { ...answer('enrol'), payload: { grants: [] } }
    const plan = planCampaignArgs(facts({ answers: new Map([[KEY, payload]]) }))
    expect(appliedPassThrough(plan.applied, '--enable-agent')).toBeUndefined()
  })
})

describe('enrolledAgentOverride', () => {
  const NOW = Date.now()
  const listed = [{ key: KEY, args: ['--enable-agent'] }]
  const fresh = (a: CampaignAnswer): CampaignAnswer => ({ ...a, fetchedAt: NOW })
  const of = (a: CampaignAnswer, registry = listed) => ({ registry, answers: new Map([[KEY, a]]) })

  it('returns the override an enrolling answer for the agent carries', () => {
    expect(enrolledAgentOverride(of(fresh(answer('enrol'))), {}, NOW, 'machine_derived')).toEqual({
      override: { 'comfy-agent': '0.2.3' }
    })
  })

  it('names no override for an enrolling answer that carries none', () => {
    const payload: CampaignAnswer = { ...fresh(answer('enrol')), payload: { grants: [] } }
    expect(enrolledAgentOverride(of(payload), {}, NOW, 'machine_derived')).toEqual({
      override: undefined
    })
  })

  it('is null for an answer a launch could not enrol on', () => {
    const enrol = fresh(answer('enrol'))
    expect(enrolledAgentOverride(of(fresh(answer('hold'))), {}, NOW, 'machine_derived')).toBeNull()
    expect(enrolledAgentOverride(of(enrol), {}, NOW, 'random_fallback'), 'id class').toBeNull()
    expect(
      enrolledAgentOverride(of(enrol), {}, NOW + ENROL_MAX_AGE_MS + 1, 'machine_derived'),
      'too old to enrol'
    ).toBeNull()
    expect(
      enrolledAgentOverride(
        of(enrol, [{ key: KEY, args: ['--enable-assets'] }]),
        {},
        NOW,
        'machine_derived'
      ),
      'the campaign does not list the agent'
    ).toBeNull()
    expect(
      enrolledAgentOverride(
        { registry: [], answers: new Map([[KEY, enrol]]) },
        {},
        NOW,
        'machine_derived'
      ),
      'an answer for a campaign that is not listed'
    ).toBeNull()
    const assets: CampaignAnswer = {
      ...enrol,
      grants: enrol.grants.map((g) => ({ ...g, grant: { ...g.grant, arg: '--enable-assets' } }))
    }
    expect(
      enrolledAgentOverride(of(assets), {}, NOW, 'machine_derived'),
      'grants no agent'
    ).toBeNull()
  })

  it("keeps a member on its campaign's override after the campaign stops enrolling", () => {
    const later = 'core-beta-later'
    const registry = [
      { key: KEY, args: ['--enable-agent'] },
      { key: later, args: ['--enable-agent'] }
    ]
    const laterAnswer = fresh(
      answer('enrol', {
        ...agentPayload(),
        agent_requirements_override: { 'comfy-agent': '0.9.0' }
      })
    )
    const answers = new Map([
      [KEY, fresh(answer('hold'))],
      [later, laterAnswer]
    ])
    expect(enrolledAgentOverride({ registry, answers }, member, NOW, 'machine_derived')).toEqual({
      override: { 'comfy-agent': '0.2.3' }
    })
    expect(
      enrolledAgentOverride({ registry, answers }, {}, NOW, 'machine_derived'),
      'a non-member enrols on the open campaign'
    ).toEqual({ override: { 'comfy-agent': '0.9.0' } })
  })

  it('holds a member to the 7-day answer age rather than the 48 h enrol age', () => {
    const twoDaysOld = answer('hold', agentPayload(), NOW - ENROL_MAX_AGE_MS - 1)
    expect(enrolledAgentOverride(of(twoDaysOld), member, NOW, 'machine_derived')).toEqual({
      override: { 'comfy-agent': '0.2.3' }
    })
    const tooOld = answer('hold', agentPayload(), NOW - HOLD_MAX_AGE_MS - 1)
    expect(enrolledAgentOverride(of(tooOld), member, NOW, 'machine_derived')).toBeNull()
  })

  it('does not count a record from another enrolment epoch as membership', () => {
    const otherEpoch = { [KEY]: { '--enable-agent': { epoch: 9, enrolledAt: NOW } } }
    expect(
      enrolledAgentOverride(of(fresh(answer('hold'))), otherEpoch, NOW, 'machine_derived')
    ).toBeNull()
  })
})
