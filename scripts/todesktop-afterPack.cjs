module.exports = async (context) => {
  const { default: afterPack } = await import('./afterPack.mjs')
  return afterPack(context, { flatLinuxDesktop: true })
}
