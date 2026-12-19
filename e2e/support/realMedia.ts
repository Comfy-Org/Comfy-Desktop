export interface PictureSpec {
  name: string
  width: number
  height: number
  type?: 'image/png' | 'image/jpeg' | 'image/webp'
  look?: 'scene' | 'flat' | 'see-through' | 'noise'
}

export interface ClipSpec {
  name: string
  width: number
  height: number
  seconds: number
  fps?: number
  sound?: boolean
  format?: 'mp4' | 'webm' | 'mov'
}

export interface UrlSpec {
  name: string
  url: string
}

export interface JunkSpec {
  name: string
  type: string
  bytes: number
}

export type MediaSpec =
  | ({ kind: 'picture' } & PictureSpec)
  | ({ kind: 'clip' } & ClipSpec)
  | ({ kind: 'url' } & UrlSpec)
  | ({ kind: 'junk' } & JunkSpec)

const PAGE_FACTORY = `async (specs) => {
  const drawScene = (ctx, w, h, t, look) => {
    if (look === 'see-through') {
      ctx.clearRect(0, 0, w, h)
    } else {
      const g = ctx.createLinearGradient(0, 0, w, h)
      g.addColorStop(0, look === 'flat' ? '#777' : 'hsl(' + ((200 + t * 40) % 360) + ', 60%, 55%)')
      g.addColorStop(1, look === 'flat' ? '#777' : 'hsl(' + ((30 + t * 40) % 360) + ', 70%, 45%)')
      ctx.fillStyle = g
      ctx.fillRect(0, 0, w, h)
    }
    if (look === 'flat') return
    const s = Math.min(w, h)
    const x = w / 2 + Math.sin(t * 1.3) * w * 0.25
    ctx.fillStyle = '#c33'
    ctx.beginPath()
    ctx.arc(x, h * 0.62, s * 0.18, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#f1d6b8'
    ctx.beginPath()
    ctx.arc(x, h * 0.36, s * 0.1, 0, Math.PI * 2)
    ctx.fill()
  }
  const picture = async (spec) => {
    const canvas = new OffscreenCanvas(spec.width, spec.height)
    const ctx = canvas.getContext('2d')
    if (spec.look === 'noise') {
      const img = ctx.createImageData(spec.width, spec.height)
      for (let i = 0; i < img.data.length; i++) img.data[i] = (i % 4 === 3) ? 255 : (Math.random() * 256) | 0
      ctx.putImageData(img, 0, 0)
    } else drawScene(ctx, spec.width, spec.height, 0.5, spec.look ?? 'scene')
    const type = spec.type ?? 'image/png'
    const blob = await canvas.convertToBlob({ type, quality: 0.92 })
    return new File([blob], spec.name, { type })
  }
  const clip = async (spec) => {
    const mb = await import('/apps/vendor/mediabunny.min.mjs')
    const fps = spec.fps ?? 24
    const fmt = spec.format ?? 'mp4'
    const format = fmt === 'webm' ? new mb.WebMOutputFormat() : fmt === 'mov' ? new mb.MovOutputFormat() : new mb.Mp4OutputFormat()
    const output = new mb.Output({ format, target: new mb.BufferTarget() })
    const canvas = new OffscreenCanvas(spec.width, spec.height)
    const ctx = canvas.getContext('2d')
    const videoCodec = await mb.getFirstEncodableVideoCodec(format.getSupportedVideoCodecs(), { width: spec.width, height: spec.height })
    if (!videoCodec) throw new Error('no video encoder for ' + spec.width + 'x' + spec.height)
    const video = new mb.CanvasSource(canvas, { codec: videoCodec, bitrate: mb.QUALITY_MEDIUM })
    output.addVideoTrack(video, { frameRate: fps })
    let audio = null
    if (spec.sound !== false) {
      const audioCodec = await mb.getFirstEncodableAudioCodec(format.getSupportedAudioCodecs(), { numberOfChannels: 2, sampleRate: 48000 })
      if (audioCodec) {
        audio = new mb.AudioBufferSource({ codec: audioCodec, bitrate: mb.QUALITY_MEDIUM })
        output.addAudioTrack(audio)
      }
    }
    await output.start()
    const frames = Math.max(1, Math.round(spec.seconds * fps))
    for (let i = 0; i < frames; i++) {
      drawScene(ctx, spec.width, spec.height, i / fps, 'scene')
      await video.add(i / fps, 1 / fps)
    }
    if (audio) {
      const rate = 48000
      const length = Math.max(1, Math.round((frames / fps) * rate))
      const buffer = new AudioBuffer({ length, numberOfChannels: 2, sampleRate: rate })
      for (let c = 0; c < 2; c++) {
        const data = buffer.getChannelData(c)
        for (let i = 0; i < length; i++) data[i] = 0.2 * Math.sin((2 * Math.PI * 440 * i) / rate)
      }
      await audio.add(buffer)
    }
    await output.finalize()
    const type = fmt === 'webm' ? 'video/webm' : fmt === 'mov' ? 'video/quicktime' : 'video/mp4'
    return new File([output.target.buffer], spec.name, { type })
  }
  const fromUrl = async (spec) => {
    const res = await fetch(spec.url)
    if (!res.ok) throw new Error('fetch ' + spec.url + ' ' + res.status)
    const blob = await res.blob()
    return new File([blob], spec.name, { type: blob.type })
  }
  const junk = (spec) => {
    const bytes = new Uint8Array(spec.bytes)
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31 + 7) & 255
    return new File([bytes], spec.name, { type: spec.type })
  }
  const out = []
  for (const spec of specs) {
    if (spec.kind === 'picture') out.push(await picture(spec))
    else if (spec.kind === 'clip') out.push(await clip(spec))
    else if (spec.kind === 'url') out.push(await fromUrl(spec))
    else out.push(junk(spec))
  }
  return out
}`

export function media(...specs: MediaSpec[]): string {
  return `() => (${PAGE_FACTORY})(${JSON.stringify(specs)})`
}
