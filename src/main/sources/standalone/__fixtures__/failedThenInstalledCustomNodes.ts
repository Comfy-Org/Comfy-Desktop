export const FAILED_THEN_INSTALLED_CUSTOM_NODES = {
  choices: [
    { kind: 'registry', id: 'broken-pack', name: 'Broken Pack' },
    { kind: 'registry', id: 'good-pack', name: 'Good Pack' }
  ],
  unreachableRegistryNodes: ['broken-pack'],
  steps: [
    { phase: 'custom-node:broken-pack', label: 'Install Broken Pack' },
    { phase: 'custom-node:good-pack', label: 'Install Good Pack' }
  ],
  progress: [
    { phase: 'custom-node:broken-pack', percent: -1, status: 'Downloading…' },
    {
      phase: 'custom-node:broken-pack',
      percent: 100,
      status: "Couldn't install: Failed to get install info for broken-pack@latest",
      error: true
    },
    { phase: 'custom-node:good-pack', percent: -1, status: 'Downloading…' },
    { phase: 'custom-node:good-pack', percent: -1, status: 'Installing its Python packages…' },
    { phase: 'custom-node:good-pack', percent: 100, status: 'Installed' }
  ],
  result: {
    ok: false,
    message:
      "ComfyUI is installed, but these custom nodes couldn't be installed:\n• Broken Pack: Failed to get install info for broken-pack@latest"
  }
} as const
