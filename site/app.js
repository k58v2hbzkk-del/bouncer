(() => {
  const $ = (s) => document.querySelector(s)
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  const usd = (v) => v == null ? '—' : Math.abs(v) >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : Math.abs(v) >= 1e4 ? `$${(v / 1e3).toFixed(1)}K` : `$${v.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: v % 1 ? 2 : 0 })}`
  const ago = (iso) => { const s = (Date.now() - Date.parse(iso)) / 1000; return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago` }
  const toast = (m) => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 3500) }
  const badge = (v) => `<span class="v ${esc(v)}">${esc(v)}</span>`
  const ST = { pass: ['PASS', 'ALLOW'], warn: ['WARN', 'WARN'], block: ['BLOCK', 'BLOCK'] }
  const checkList = (cs) => `<ul class="checks">${cs.map((c) => { const st = ST[c.s || c.status] || ST.warn; const url = c.url || c.source?.url; return `<li><span><span class="v ${st[1]}">${st[0]}</span></span><span class="d"><b>${esc(c.t || c.title)}</b> · ${esc(c.d || c.detail)}<br><span class="src">${esc(c.src || c.source?.label || '')}${url ? ` · <a href="${esc(url)}" target="_blank" rel="noopener">open</a>` : ''}</span></span></li>` }).join('')}</ul>`

  /* live agent */
  async function live() {
    try {
      const r = await fetch('/api/agent'); const a = await r.json()
      const n = a.counts.ALLOW + a.counts.WARN + a.counts.BLOCK
      $('#sChecked').textContent = n; $('#sAllow').textContent = a.counts.ALLOW; $('#sWarn').textContent = a.counts.WARN; $('#sBlock').textContent = a.counts.BLOCK; const b2 = $('#sBlock2'); if (b2) b2.textContent = a.counts.BLOCK
      const pl = a.total - a.start
      $('#book').innerHTML = `<div><small>Practice cash</small><b>${usd(a.cash)}</b></div><div><small>Total value</small><b>${usd(a.total)}</b></div><div><small>vs $10,000 start</small><b class="${pl >= 0 ? 'up' : 'down'}">${pl >= 0 ? '+' : '−'}${usd(Math.abs(pl))}</b></div><div><small>Checks every</small><b>${Math.round(a.every / 60)} min</b></div>` +
        (a.positions.length ? `<div class="pos">Holding: ${a.positions.map((p) => `<span><b>$${esc(p.symbol)}</b> ${usd(p.cost)} → ${usd(p.value)} <span class="${(p.pnl || 0) >= 0 ? 'up' : 'down'}">${p.pnl == null ? '' : `${p.pnl >= 0 ? '+' : '−'}${usd(Math.abs(p.pnl))}`}</span></span>`).join('')}</div>` : '')
      const seenIds = live.seen || (live.seen = new Set()); const first = !seenIds.size
      if (a.log.length) $('#feed').innerHTML = a.log.slice(0, 30).map((e) => { const id = e.at + e.symbol; const isNew = !first && !seenIds.has(id); seenIds.add(id); return `<li class="${isNew ? 'new' : ''}">
        <div class="fh">${badge(e.verdict)}<span class="sym">${e.kind === 'error' ? 'Agent' : `${e.kind === 'sell' ? 'Sell' : 'Buy'} ${usd(e.usd)} of $${esc(e.symbol || '?')}`}</span><span class="when">${ago(e.at)}</span></div>
        <p class="thought">Agent: “${esc(e.thought)}”</p>
        <p class="sum">${esc(e.summary)}</p>${e.done ? `<p class="done">→ ${esc(e.done)}</p>` : ''}
        ${e.checks?.length ? `<details><summary>${e.checks.length} checks and their sources</summary>${checkList(e.checks)}</details>` : ''}</li>` }).join('')
      else if (!a.on) $('#feed').innerHTML = '<li class="empty">The demo agent is switched off on this server.</li>'
    } catch { $('#pulse').textContent = 'offline' }
  }
  live(); setInterval(live, 15000)

  /* check a swap */
  let side = 'buy'
  $('#side').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; side = b.dataset.s;[...$('#side').children].forEach((x) => x.classList.toggle('on', x === b)) }
  $('#form').onsubmit = async (e) => {
    e.preventDefault()
    const mint = $('#mint').value.trim(), usdv = Number($('#usd').value)
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) return toast('That is not a Solana token address.')
    const go = $('#go'); go.disabled = true; go.textContent = 'Checking…'
    $('#result').innerHTML = '<div class="res"><p class="lead" style="margin:0">Reading CoinGecko, asking Jupiter for a live quote, reading the mint on Solana…</p></div>'
    try {
      const r = await fetch(`/api/check?mint=${mint}&usd=${usdv}&side=${side}`); const j = await r.json()
      if (!r.ok) throw new Error(j.error)
      $('#result').innerHTML = `<div class="res"><div class="big">${badge(j.verdict)}<h3>${side === 'buy' ? 'Buy' : 'Sell'} ${usd(j.usd)} of $${esc(j.token.symbol)}</h3></div>
        <p class="sum">${esc(j.summary)}</p>${checkList(j.checks)}
        <p class="foot2">${esc(j.sources)} · checked in ${(j.ms / 1000).toFixed(1)}s · ${new Date(j.at).toLocaleTimeString()}</p></div>`
      window.zoomReveal?.()
    } catch (err) { $('#result').innerHTML = `<div class="res"><p class="sum">${esc(err.message)}</p></div>` }
    finally { go.disabled = false; go.textContent = 'Check' }
  }
  $('#curl').textContent = `curl "${location.origin}/api/check?mint=<TOKEN_MINT>&usd=250&side=buy"`
})()
