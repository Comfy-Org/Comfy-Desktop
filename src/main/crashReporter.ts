import { reportUnexpectedExit, type CrashWatch } from './lib/crashReport'

let watch: CrashWatch | undefined
process.on('message', (config: CrashWatch) => {
  watch = config
})

process.once('disconnect', async () => {
  if (!watch) return
  const deadline = setTimeout(() => process.exit(1), 10_000)
  try {
    await reportUnexpectedExit(watch)
  } finally {
    clearTimeout(deadline)
  }
})
