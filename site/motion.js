// Bouncer · page motion: rope intro, line-mask hero, a scroll story where an example trade walks up to the door
// and gets stamped, colour-block verdicts, reveal-on-view, and a search bar that opens into the answer.
(() => {
  const show = (el) => el.classList.add('in')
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
    addEventListener('scroll', () => deck.style.setProperty('--sy', `${-scrollY * 0.25}px`), { passive: true })
  }
  document.querySelectorAll('.stagger').forEach((el) => {
    let i = 0
    el.innerHTML = el.textContent.split(' ').map((w) => `<span style="display:inline-block;white-space:nowrap">${[...w].map((ch) => `<span class="ch" style="transition-delay:${(i++) * 24}ms">${ch}</span>`).join('')}</span>`).join(' ')
  })
  const intro = document.getElementById('intro')
  const start = () => { intro?.classList.add('done'); const h = document.querySelector('.hero-h'); setTimeout(() => show(h), 100); document.querySelectorAll('.hero .drop').forEach((el, k) => setTimeout(() => show(el), 500 + k * 140)) }
  let seen = null; try { seen = sessionStorage.getItem('bn-intro') } catch {}
  if (seen || matchMedia('(prefers-reduced-motion: reduce)').matches) start()
  else { setTimeout(start, 1700); try { sessionStorage.setItem('bn-intro', '1') } catch {} }
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { show(e.target); io.unobserve(e.target) } }), { threshold: 0.18 })
  document.querySelectorAll('[data-on="view"]').forEach((el) => io.observe(el))
  const top = document.getElementById('top')

  // scroll story: two example trades, checks appear one by one, then the stamp lands
  const trades = [
    { cap: 'An agent wants to buy $500 of $MOON.', capEnd: 'Bouncer says no. The agent keeps its $500.', title: 'Buy $500 · $MOON', coin: 'M', v: 'BLOCK',
      rows: [['pass', 'Market price', 'CoinGecko <b>$0.00041</b>'], ['block', 'Quote vs market', '<b>7.8% worse</b> than CoinGecko'], ['block', 'Pool depth', '<b>$3.1K</b> pool, this trade is 16% of it'], ['block', 'Freeze authority', '<b>live</b>: holders can be frozen'], ['warn', 'Pool age', 'opened <b>3 h</b> ago']] },
    { cap: 'Next, $250 of a token with a deep pool.', capEnd: 'All checks pass. The trade goes through.', title: 'Buy $250 · $JUP', coin: 'J', v: 'ALLOW',
      rows: [['pass', 'Market price', 'CoinGecko <b>$0.47</b>'], ['pass', 'Quote vs market', '<b>0.4% worse</b>, fees included'], ['pass', 'Pool depth', '<b>$4.2M</b> pool'], ['pass', 'Mint authority', '<b>revoked</b>'], ['pass', 'Freeze authority', '<b>revoked</b>']] },
  ]
  const story = document.getElementById('story'), rowsEl = document.getElementById('tRows'), stamp = document.getElementById('stamp'), cap = document.getElementById('cap'), flash = document.getElementById('flash'), ticket = document.getElementById('ticket')
  let cur = -1
  const setTrade = (k) => {
    if (k === cur) return; cur = k; const t = trades[k]
    document.getElementById('tTitle').textContent = t.title; document.getElementById('tCoin').textContent = t.coin
    rowsEl.innerHTML = t.rows.map(([s, a, b]) => `<li><em class="e-${s}">${s.toUpperCase()}</em><span><b>${a}</b> · ${b}</span></li>`).join('')
    stamp.textContent = t.v; stamp.className = `stamp ${t.v}`
  }
  setTrade(0)
  const onScroll = () => {
    top.classList.toggle('solid', scrollY > 40)
    const r = story.getBoundingClientRect(), total = story.offsetHeight - innerHeight
    const p = Math.min(1, Math.max(0, -r.top / total))
    const k = p < 0.5 ? 0 : 1, q = k === 0 ? p / 0.5 : (p - 0.5) / 0.5
    setTrade(k)
    const t = trades[k], n = t.rows.length
    ;[...rowsEl.children].forEach((li, i) => li.classList.toggle('on', q > 0.08 + i * 0.11))
    const stamped = q > 0.08 + n * 0.11 + 0.04
    stamp.classList.toggle('on', stamped)
    flash.className = `flash ${stamped ? t.v.toLowerCase() : ''}`
    cap.textContent = stamped ? t.capEnd : t.cap
    ticket.style.setProperty('--rx', `${Math.max(0, 14 - q * 40)}deg`); ticket.style.setProperty('--ts', `${Math.min(1, 0.92 + q * 0.3)}`)
  }
  addEventListener('scroll', onScroll, { passive: true }); onScroll()
  window.zoomReveal = () => { const z = document.getElementById('result'); z.classList.remove('morph'); void z.offsetWidth; z.classList.add('morph') }
})()
