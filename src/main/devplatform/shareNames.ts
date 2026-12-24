import type { ComfyBuilderClient } from '../comfybuilder/client'
import type { ComfyDeployClient } from '../comfydeploy/client'
import { listCloudBuilds } from './cloudBuilds'
import { unlessGone } from './shareRoom'

type Builder = Pick<
  ComfyBuilderClient,
  'listBuilds' | 'listVersions' | 'getVersion' | 'getReleaseOwner' | 'getBuild' | 'deleteBuild'
>

const ENDED_VERSIONS: ReadonlySet<string> = new Set(['complete', 'failed', 'stopped'])

export function abandonedDrafts() {
  const ids = new Set<string>()

  async function isUnfinished(id: string, builder: Builder): Promise<boolean> {
    try {
      const versions = (await unlessGone(builder.listVersions(id))) ?? []
      if (versions.some(({ status }) => !ENDED_VERSIONS.has(status))) return false
      for (const { id: versionId } of versions) {
        const { artifacts, hasCloudImage } = await builder.getVersion(versionId)
        if (hasCloudImage || artifacts.some(({ status }) => status === 'ready')) return false
      }
      return true
    } catch {
      return true
    }
  }

  return {
    remember: (id: string) => void ids.add(id),
    forget: () => ids.clear(),
    async deleteEmpty(id: string, builder: Builder, allowed: () => boolean): Promise<void> {
      const versions = await unlessGone(builder.listVersions(id))
      if (!allowed() || versions?.length) return
      if (versions) await unlessGone(builder.deleteBuild(id))
      ids.delete(id)
    },
    async takenNames(
      builder: Builder,
      deploy: Pick<ComfyDeployClient, 'listLiveDeployments'>
    ): Promise<string[]> {
      const builds = await builder.listBuilds()
      const deployed = await listCloudBuilds(builder, deploy, builds).catch(() => [])
      const unfinished = await Promise.all(
        builds.map(({ id }) => ids.has(id) && isUnfinished(id, builder))
      )
      const names = [...builds.filter((_, index) => !unfinished[index]), ...deployed]
      return [...new Set(names.flatMap(({ name }) => name?.trim() || []))]
    }
  }
}
