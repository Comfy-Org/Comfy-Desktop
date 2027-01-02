const MAX_SUMMARY_BYTES = 64 * 1024

export async function hasCompletedJob(port: number): Promise<boolean> {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return false
  const response = await fetch(`http://127.0.0.1:${port}/api/jobs?status=completed&limit=1`, {
    redirect: 'error',
    signal: AbortSignal.timeout(2_000)
  })
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel()
    return false
  }
  const chunks: Uint8Array[] = []
  let bytes = 0
  for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
    bytes += chunk.byteLength
    if (bytes > MAX_SUMMARY_BYTES) return false
    chunks.push(chunk)
  }
  const result = JSON.parse(Buffer.concat(chunks).toString()) as { jobs?: unknown }
  if (!Array.isArray(result?.jobs) || result.jobs.length !== 1) return false
  const [job] = result.jobs
  return (
    job?.status === 'completed' &&
    typeof job.id === 'string' &&
    job.id.length > 0 &&
    Number.isSafeInteger(job.execution_end_time) &&
    job.execution_end_time > 0 &&
    !job.execution_error
  )
}
