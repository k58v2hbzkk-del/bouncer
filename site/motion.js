// Bouncer · page motion: rope intro, staggered letters, fade-in-scale on view, tilted lanes of example checks.
(() => {
  const V = { ALLOW: '#3FB36F', WARN: '#E9A23B', BLOCK: '#E5484D' }
  const tiles = [
    { v: 'BLOCK', t: 'Buy $500 · $MOON', l: [['block', 'Pool depth', '$3.1K pool, 16% of it'], ['block', 'Freeze authority', 'live: holders can be frozen']] },
    { v: 'ALLOW', t: 'Buy $250 · $JUP', l: [['pass', 'Quote vs market', '0.4% worse, fees included'], ['pass', 'Mint authority', 'revoked']] },
    { v: 'WARN', t: 'Buy $1K · $PUNCH', l: [['warn', 'Price impact', '2.3% for this size'], ['pass', 'Freeze authority', 'revoked']] },
    { v: 'BLOCK', t: 'Buy $250 · $CAT', l: [['block', 'Quote vs market', '7.8% worse than CoinGecko'], ['warn', 'Pool age', 'opened 3 h ago']] },
    { v: 'ALLOW', t: 'Sell $400 · $BONK', l: [['pass', 'Price impact', '0.2%'], ['pass', 'Token program', 'standard SPL']] },
    { v: 'BLOCK', t: 'Buy $100 · $GHOST', l: [['block', 'Permanent delegate', 'can move tokens out of any wallet']] },
    { v: 'WARN', t: 'Buy $50 · $TWO', l: [['warn', 'Transfer fee', '3% on every transfer'], ['pass', 'Pool depth', '$410K']] },
    { v: 'BLOCK', t: 'Sell $800 · $RUG', l: [['block', 'No swap route', 'nobody to sell to']] },
  ]
  const ST = { pass: ['PASS', V.ALLOW], warn: ['WARN', V.WARN], block: ['BLOCK', V.BLOCK] }
  const html = (t) => `<div class="tile"><div class="th"><span class="vb" style="color:${V[t.v]};border-color:${V[t.v]}55">${t.v}</span><span>${t.t}</span></div>${t.l.map(([s, a, b]) => `<p><i style="background:${ST[s][1]}"></i><b>${a}</b> ${b}</p>`).join('')}</div>`
  const deck = document.getElementById('deck')
  if (deck) {
    const lane = (off) => { const row = [...tiles.slice(off), ...tiles.slice(0, off)].map(html).join(''); return `<div class="lane">${row}${row}</div>` }
    deck.innerHTML = lane(0) + lane(3) + lane(5)
    addEventListener('scroll', () => deck.style.setProperty('--sy', `${-scrollY * 0.3}px`), { passive: true })
  }
  document.querySelectorAll('.stagger').forEach((el) => {
    let i = 0
    el.innerHTML = el.textContent.split(' ').map((w) => `<span style="display:inline-block;white-space:nowrap">${[...w].map((ch) => `<span class="ch" style="transition-delay:${(i++) * 26}ms">${ch}</span>`).join('')}</span>`).join(' ')
  })
  const show = (el) => el.classList.add('in')
  const intro = document.getElementById('intro')
  const start = () => { intro?.classList.add('done'); document.querySelectorAll('.hero .stagger, .hero .drop').forEach((el, k) => setTimeout(() => show(el), 120 + k * 130)) }
  let seen = null; try { seen = sessionStorage.getItem('bn-intro') } catch {}
  if (seen || matchMedia('(prefers-reduced-motion: reduce)').matches) start()
  else { setTimeout(start, 1700); try { sessionStorage.setItem('bn-intro', '1') } catch {} }
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { show(e.target); io.unobserve(e.target) } }), { threshold: 0.15 })
  document.querySelectorAll('[data-on="view"]').forEach((el) => io.observe(el))
  window.zoomReveal = () => { const z = document.getElementById('result'); z.classList.remove('go'); void z.offsetWidth; z.classList.add('go') }
})()
