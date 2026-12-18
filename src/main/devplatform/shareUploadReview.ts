import type { deployModels } from './deployModels'

type Approve = Parameters<typeof deployModels>[2]['approve']
type Decision = Awaited<ReturnType<Approve>>
type MissingModel = { name: string; folder: string; sizeBytes: number }

export function shareUploadReview(signal: AbortSignal, show: (models: MissingModel[]) => void) {
  let answer: ((names: unknown) => void) | undefined

  function submit(names: unknown) {
    if (!answer) throw new Error('No upload decision is pending.')
    answer(names)
  }

  const approve: Approve = async (files) => {
    signal.throwIfAborted()
    if (answer) throw new Error('An upload decision is already pending.')
    const models = files.map((file) => ({
      name: file.folder + '/' + file.name,
      folder: file.folder,
      sizeBytes: file.size
    }))
    const ids = new Map(models.map(({ name }, i) => [name, files[i]!.id]))
    if (ids.size !== files.length) throw new Error('Ambiguous model selection.')
    const decision = Promise.withResolvers<Decision>()
    const cancel = () => {
      answer = undefined
      decision.resolve({ action: 'cancel' })
    }
    signal.addEventListener('abort', cancel, { once: true })
    try {
      answer = (names) => {
        if (
          !Array.isArray(names) ||
          names.length > ids.size ||
          new Set(names).size !== names.length
        )
          throw new Error('Invalid upload selection.')
        const uploadIds = Array.from(names, (name) => {
          const id = typeof name === 'string' && ids.get(name)
          if (!id) throw new Error('Invalid upload selection.')
          return id
        })
        answer = undefined
        decision.resolve({ action: 'continue', uploadIds })
      }
      show(models)
      return await decision.promise
    } finally {
      signal.removeEventListener('abort', cancel)
      answer = undefined
    }
  }

  return { approve, approveUpload: submit, skipUpload: () => submit([]) }
}
