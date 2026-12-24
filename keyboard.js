let shift = false, caps = false, layer = 'letters';
const send = payload => window.raspy.keyboardKey(payload);
function paint() { document.querySelector('[data-action=shift]')?.classList.toggle('active', shift); document.querySelector('[data-action=caps]')?.classList.toggle('active', caps); document.querySelectorAll('[data-layer]').forEach(button=>button.classList.toggle('active',button.dataset.layer===layer)); }
function showLayer(name) { layer=name==='symbols'?'symbols':'letters'; document.querySelector('#letters').hidden=layer!=='letters'; document.querySelector('#symbols').hidden=layer!=='symbols'; paint(); }
document.addEventListener('click', event => { const button=event.target.closest('button'); if(!button)return; if(button.dataset.layer)return showLayer(button.dataset.layer); const action=button.dataset.action; if(action==='close')return send({action:'close'}); if(action==='shift'){shift=!shift;paint();return} if(action==='caps'){caps=!caps;paint();return} if(button.dataset.key)return send({key:button.dataset.key}); let text=button.dataset.value; if(text===undefined)return; if(/^[a-zàâäéèêëîïôöùûüç]$/i.test(text)){if(caps!==shift)text=text.toUpperCase()}else if(shift&&button.dataset.shift!==undefined)text=button.dataset.shift; send({text}); if(shift){shift=false;paint()} });

// Pilotage à la télécommande : le champ garde le focus, le process principal transmet la croix et ✕.
let cursor = null;
const keys = () => [...document.querySelectorAll(`header button, #${layer} button`)].filter(b => b.offsetParent);
function mark(b) { if (!b) return; cursor?.classList.remove('cursor'); cursor = b; b.classList.add('cursor'); }
function home() { mark(document.querySelector(`#${layer} [data-value="a"], #${layer} [data-value="1"]`)); }
window.raspy.onKeyboardVisible?.(visible => { if (!visible) return; shift = caps = false; showLayer('letters'); home(); });
window.raspy.onKeyboardNav?.(direction => {
  if (!cursor || !cursor.offsetParent) home();
  if (!cursor) return;
  if (direction === 'press') { const before = layer; cursor.click(); if (layer !== before) home(); return; }
  const r = cursor.getBoundingClientRect(), cx = r.x + r.width / 2, cy = r.y + r.height / 2;
  let best = null, score = Infinity;
  for (const b of keys()) {
    if (b === cursor) continue;
    const q = b.getBoundingClientRect(), dx = q.x + q.width / 2 - cx, dy = q.y + q.height / 2 - cy;
    const ok = direction === 'left' ? dx < -2 : direction === 'right' ? dx > 2 : direction === 'up' ? dy < -2 : dy > 2;
    if (!ok) continue;
    const horizontal = direction === 'left' || direction === 'right';
    if (horizontal && Math.abs(dy) >= r.height / 2) continue;  // gauche/droite restent sur la ligne
    const value = horizontal ? Math.abs(dx) : Math.abs(dy) + Math.abs(dx) * 0.6;
    if (value < score) { score = value; best = b; }
  }
  if (best) mark(best);
  else if (direction === 'left' || direction === 'right') { // bout de ligne : on reboucle
    const row = [...cursor.parentElement.querySelectorAll('button')].filter(b => b.offsetParent);
    mark(direction === 'right' ? row[0] : row[row.length - 1]);
  }
});
