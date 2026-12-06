import { test } from '@playwright/test'
import { openRealApp } from './support/realApp'

const APPS = (
  process.env['REAL_APPS_TOUR'] ??
  'video-generator,prompt-to-image,character-swap,extend-picture,extend-video,remove-background,sdr-to-hdr,product-ads,product-swap'
).split(',')

test.describe.configure({ mode: 'serial' })

for (const appId of APPS) {
  test(`@real-apps ${appId} opens and lists its controls`, async () => {
    test.setTimeout(240_000)
    const app = await openRealApp(appId, `real-apps-tour/${appId}`)
    try {
      await new Promise((resolve) => setTimeout(resolve, 6000))
      await app.shot('opened')
      const controls = await app.js<Record<string, unknown>[]>(`(() => {
        const seen = (el) => {
          const s = getComputedStyle(el)
          const r = el.getBoundingClientRect()
          return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0
        }
        const label = (el) => {
          const byFor = el.id ? document.querySelector('label[for="' + CSS.escape(el.id) + '"]') : null
          return (el.getAttribute('aria-label') || byFor?.innerText || el.closest('label')?.innerText || el.innerText || el.placeholder || '').replace(/\\s+/g, ' ').trim().slice(0, 80)
        }
        return [...document.querySelectorAll('input, select, textarea, button, [role="tab"], [role="switch"], [contenteditable="true"]')].map((el) => ({
          tag: el.tagName.toLowerCase(),
          id: el.id || null,
          name: el.getAttribute('name'),
          type: el.getAttribute('type'),
          label: label(el),
          value: 'value' in el && el.type !== 'file' ? String(el.value).slice(0, 80) : null,
          checked: el.type === 'checkbox' || el.type === 'radio' ? el.checked : undefined,
          min: el.getAttribute('min'),
          max: el.getAttribute('max'),
          step: el.getAttribute('step'),
          accept: el.getAttribute('accept'),
          required: el.required || undefined,
          disabled: el.disabled || undefined,
          readOnly: el.readOnly || undefined,
          visible: seen(el),
          options: el.tagName === 'SELECT' ? [...el.options].map((o) => o.value + (o.disabled ? ' (disabled)' : '')) : undefined
        }))
      })()`)
      await app.note('controls', controls)
      const page = await app.js<Record<string, unknown>>(`(() => ({
        title: document.title,
        headings: [...document.querySelectorAll('h1, h2, h3')].map((h) => h.innerText.trim()).filter(Boolean).slice(0, 30),
        text: document.body.innerText.replace(/\\n{2,}/g, '\\n').slice(0, 6000),
        storage: Object.keys(localStorage)
      }))()`)
      await app.note('page', page)
      const cents = await app.balanceCents()
      await app.finding(
        'opens',
        'info',
        `${appId}: ${controls.length} controls, ${controls.filter((c) => c['visible']).length} visible; balance ${cents} cents`,
        { cents }
      )
    } finally {
      await app.close()
    }
  })
}
