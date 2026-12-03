import { computed } from 'vue'
import { assetFoldersShown } from './assetFolderSwitch'
import { assetFolderLayout } from './assetFolderLayout'
import { folderPicker } from './folderPicker'

export type FolderView = 'off' | 'dropdown' | 'panel'

export const FOLDER_VIEWS: { value: FolderView; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'dropdown', label: 'Dropdown' },
  { value: 'panel', label: 'Side panel' }
]

export const folderView = computed<FolderView>({
  get: () =>
    assetFolderLayout.id === 'tree' ? 'panel' : assetFoldersShown.id === 'on' ? 'dropdown' : 'off',
  set: (v) => {
    assetFolderLayout.id = v === 'panel' ? 'tree' : 'off'
    assetFoldersShown.id = v === 'dropdown' ? 'on' : 'off'
    folderPicker.id = v === 'dropdown' ? 'pill' : 'filters'
  }
})
