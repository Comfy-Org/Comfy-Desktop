import { getLocale, t } from '../lib/i18n'
import { jsonForScript } from '../lib/webPage'

export function passkeyBannerScript(): string {
  return (
    `(function(){` +
    `if(document.getElementById('comfy-passkey-banner'))return;` +
    `const b=document.createElement('div');b.id='comfy-passkey-banner';` +
    `b.lang=${jsonForScript(getLocale())};` +
    `b.textContent='ⓘ '+${jsonForScript(t('browserSignIn.passkeys'))};` +
    `document.body.prepend(b);` +
    `document.body.style.paddingTop=(b.offsetHeight)+'px';` +
    `new MutationObserver(function(){` +
    `if(!document.getElementById('comfy-passkey-banner')){` +
    `document.body.prepend(b);document.body.style.paddingTop=(b.offsetHeight)+'px'` +
    `}` +
    `}).observe(document.body,{childList:true});` +
    `})()`
  )
}
