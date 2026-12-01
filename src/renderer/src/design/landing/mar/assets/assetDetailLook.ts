import { reactive } from 'vue'

export type AssetDetailLook = 'aligned' | 'app'

export const ASSET_DETAIL_LOOKS: { value: AssetDetailLook; label: string }[] = [
  { value: 'aligned', label: 'Aligned' },
  { value: 'app', label: 'App' }
]

export const assetDetailLook = reactive<{ id: AssetDetailLook }>({ id: 'aligned' })

export const appAssetDetailOnScreen = reactive({ count: 0 })
