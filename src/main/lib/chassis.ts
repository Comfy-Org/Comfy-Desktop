import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

async function readMacHardware(): Promise<string> {
  const { stdout } = await promisify(execFile)(
    '/usr/sbin/system_profiler',
    ['SPHardwareDataType', '-json'],
    { timeout: 3000 }
  )
  return stdout
}

export async function resolveChassisType(
  type: string,
  platform: NodeJS.Platform,
  readHardware = readMacHardware
): Promise<string | null> {
  if (platform !== 'darwin' || type !== 'Other') return type || null

  try {
    const profile = JSON.parse(await readHardware())
    const name = profile?.SPHardwareDataType?.[0]?.machine_name
    return typeof name === 'string' && name.startsWith('MacBook') ? 'Notebook' : type
  } catch {
    return type
  }
}
