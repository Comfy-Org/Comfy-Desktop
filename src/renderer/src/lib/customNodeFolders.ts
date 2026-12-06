import {
  customNodeChoiceKey,
  customNodeDirName
} from '@comfyorg/desktop-host-contract/src/shared/customNodeChoices'
import type { CustomNodeChoice } from '@comfyorg/desktop-host-contract/src/shared/customNodeChoices'

function folderOf(choice: CustomNodeChoice): string {
  return customNodeDirName(choice).toLowerCase()
}

export function choiceInSameFolder(
  choices: readonly CustomNodeChoice[],
  candidate: CustomNodeChoice
): CustomNodeChoice | null {
  const key = customNodeChoiceKey(candidate)
  const folder = folderOf(candidate)
  return (
    choices.find((choice) => customNodeChoiceKey(choice) !== key && folderOf(choice) === folder) ??
    null
  )
}
