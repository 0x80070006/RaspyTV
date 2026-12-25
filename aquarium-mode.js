// Ouvre et ferme le mode Aquarium par-dessus l'accueil, et relie manette, souris, clavier et téléphone à la pieuvre.
(() => {
  let layer, hud, status, hideTimer, statusTimer, closing = false, pad = false, previousFocus, wasOpenAt = 0, measuring = false;
  const E = window.AquariumEngine, wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const GLYPH = { cross: ['#8db9f0', '<path d="M7.5 7.5l9 9M16.5 7.5l-9 9"/>'], circle: ['#ff7d78', '<circle cx="12" cy="12" r="5.4"/>'], triangle: ['#54e0ac', '<path d="M12 6.4l5.8 10H6.2z"/>'], dpad: ['#fff3df', '<path d="M9.500 4.500h5v5h5v5h-5v5h-5v-5h-5v-5h5z"/>'] };
  const glyph = name => `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11.400" fill="#160f0a"/><g fill="none" stroke="${GLYPH[name][0]}" stroke-width="1.900" stroke-linecap="round" stroke-linejoin="round">${GLYPH[name][1]}</g></svg>`;
  function paintHud() {
    if (!hud) return;
    const item = (act, name, text) => `<button type="button" tabindex="-1" data-do="${act}">${pad ? glyph(name) : ''}${text}</button>`;
    hud.classList.toggle('pad', pad);
    hud.querySelector('.actions').innerHTML = item('feed', 'cross', 'Nourrir') + item('call', 'triangle', 'Appeler') + (pad ? `<span>${glyph('dpad')}La guider</span>` : '<span>Clique sur elle pour la caresser</span>') + item('close', 'circle', 'Quitter');
  }
  function paintStatus() {
    if (!status || !E) return;
    if (measuring) { const s = E.debug.stat; status.textContent = `${s.fps.toFixed(1)} images/s, ${s.ms.toFixed(1)} ms`; return; }
    const m = E.mood();
    status.textContent = { rest: 'Elle se repose', visit: 'Elle est venue te voir', glass: 'Elle grimpe sur la vitre', hunt: 'Elle chasse', strike: 'Elle attaque !', eat: 'Elle mange', food: 'Elle a repéré le poisson', home: 'Elle rentre dans sa tanière', explore: m.hunger > .7 ? 'Elle a faim' : 'Elle explore' }[m.mode] || '';
  }
  function reveal(ms = 4500) { if (!layer) return; layer.classList.add('talk'); paintStatus(); clearTimeout(hideTimer); hideTimer = setTimeout(() => layer?.classList.remove('talk'), ms); }
  async function open() {
    if (layer || !E) return;
    window.closeArtMode?.();
    previousFocus = document.activeElement; closing = false; wasOpenAt = performance.now();
    document.body.classList.add('art-mode'); window.raspy.artMode(true); document.querySelector('#background-video')?.pause();
    layer = document.createElement('div'); layer.className = 'aquarium'; layer.tabIndex = -1;
    layer.setAttribute('role', 'dialog'); layer.setAttribute('aria-modal', 'true'); layer.setAttribute('aria-label', 'Mode Aquarium');
    layer.innerHTML = '<canvas></canvas><div class="hud"><p></p><div class="actions"></div></div>';
    hud = layer.querySelector('.hud'); status = hud.querySelector('p'); paintHud();
    document.body.append(layer); layer.focus(); requestAnimationFrame(() => requestAnimationFrame(() => layer?.classList.add('visible')));
    const current = layer;
    try {
      await E.start(layer.querySelector('canvas'), { width: 1024, height: 576, image: name => window.raspy.imageData('assets/aquarium/' + name), error: fail });
      if (layer !== current) return;
      layer.classList.add('ready'); reveal(9000); statusTimer = setInterval(paintStatus, 1000);
    } catch (error) { if (layer === current) fail(error); }
  }
  function fail(error) { console.error('aquarium', error?.message || error); if (!layer) return; close(); if (typeof showToast === 'function') showToast('L’aquarium n’a pas pu démarrer.'); }
  async function close() {
    if (!layer || closing) return;
    closing = true; clearTimeout(hideTimer); clearInterval(statusTimer); document.body.classList.remove('art-mode');
    if (typeof syncBackground === 'function') syncBackground();
    layer.classList.remove('visible'); await wait(450); E.stop(); layer.remove(); layer = hud = status = null; closing = false; window.raspy.artMode(false);
    if (typeof heroSchedule === 'function') heroSchedule();
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
  }
  function act(name) { if (name === 'close') return close(); if (name === 'feed') E.feed(); else if (name === 'call') E.call(); reveal(); }
  // Vrai si l'aquarium est ouvert et a pris la touche.
  function key(name) {
    if (!layer) return false;
    if (name === 'Back') close(); else if (name === 'Context' || name === 'ArrowUp') act('call'); else if (name === 'Enter') act('feed');
    else if (name === 'ArrowLeft' || name === 'ArrowRight') { E.go(name === 'ArrowLeft' ? -1 : 1); reveal(); }
    else if (name === 'ArrowDown') { E.rest(); reveal(); }
    return true;
  }
  const closePicture = window.closeArtMode;
  window.closeArtMode = () => { if (layer) { close(); return true; } return closePicture?.() || false; };
  window.openAquarium = open; window.aquariumKey = key;
  window.aquariumState = state => { if (pad !== !!state.pad) { pad = !!state.pad; paintHud(); } if (layer && (state.activeId || state.nativeMode)) close(); };
  document.addEventListener('keydown', event => {
    if (!layer) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (event.key === 'F2') { measuring = !measuring; return reveal(60000); }
    key({ Escape: 'Back', Home: 'Back', Backspace: 'Back', ' ': 'Enter' }[event.key] || event.key);
  }, true);
  const place = event => [event.clientX / innerWidth, event.clientY / innerHeight];
  document.addEventListener('pointermove', event => { if (!layer || !event.movementX && !event.movementY) return; layer.classList.add('mouse'); E.point(...place(event)); reveal(3000); clearTimeout(layer.idle); layer.idle = setTimeout(() => layer?.classList.remove('mouse'), 3000); }, true);
  document.addEventListener('click', event => {
    if (!layer) { if (event.target.closest?.('[data-aquarium]')) { event.preventDefault(); event.stopImmediatePropagation(); open(); } return; }
    event.preventDefault(); event.stopImmediatePropagation();
    if (performance.now() - wasOpenAt < 500) return;
    const button = event.target.closest?.('[data-do]'); if (button) return act(button.dataset.do);
    const [u, v] = place(event); if (!E.pet(u, v)) E.feed(u); reveal();
  }, true);
  document.addEventListener('contextmenu', event => { if (!layer) return; event.preventDefault(); event.stopImmediatePropagation(); act('call'); }, true);
})();
