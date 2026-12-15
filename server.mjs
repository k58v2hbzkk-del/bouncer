// Bouncer · the check every AI trade passes first.
// A tiny Node server (no dependencies). Before an agent swaps on Solana, Bouncer compares the live Jupiter quote
// with CoinGecko's market price, checks pool depth and price impact, and reads the token's mint on Solana for
// rug switches (mint / freeze authority, Token-2022 extensions). It answers ALLOW, WARN or BLOCK, and every
// reason carries the number and the source it came from.
// It also runs its own demo trading agent around the clock (practice money only) so you can watch it decide.

import http from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'

const PORT = Number(process.env.PORT || 8080)
const CG_KEY = process.env.COINGECKO_API_KEY || ''
const CG_BASE = process.env.COINGECKO_API_URL || 'https://pro-api.coingecko.com/api/v3'
const RPC = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com'
const JUP = process.env.JUPITER_QUOTE_URL || 'https://lite-api.jup.ag/swap/v1/quote'
const AGENT_EVERY = Math.max(60, Number(process.env.AGENT_EVERY_SECONDS || 180)) * 1000
const AGENT_ON = process.env.AGENT !== 'off'
const SITE = join(process.cwd(), 'site')

const SOL = 'So11111111111111111111111111111111111111112'
const STABLES = new Set([SOL, 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'])
const MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const num = (v) => (v == null || v === '' || !isFinite(Number(v)) ? null : Number(v))
const pct = (v, d = 1) => `${(Math.round(v * 10 ** d) / 10 ** d).toFixed(d)}%`
const usd = (v) => v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${v >= 1 ? v.toFixed(2) : v.toPrecision(3)}`
const price = (v) => v >= 1 ? `$${v.toFixed(4)}` : `$${v.toPrecision(4)}`

/* ---------------- fetch helpers ---------------- */
async function getJSON(url, opts = {}, tries = 3) {
  let last
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(15_000) })
      if (r.status === 429) { last = new Error('rate limited'); await sleep(1200 * (i + 1)); continue }
      if (!r.ok) throw Object.assign(new Error(`${r.status} ${(await r.text()).slice(0, 160)}`), { status: r.status })
      return await r.json()
    } catch (e) { last = e; if (e.status >= 400 && e.status < 500) throw e; await sleep(500 * (i + 1)) }
  }
  throw last
}
const cg = (path, params = {}) => {
  const q = new URLSearchParams(params)
  return getJSON(`${CG_BASE}${path}${q.size ? `?${q}` : ''}`, { headers: { accept: 'application/json', 'x-cg-pro-api-key': CG_KEY } })
}
async function rpc(method, params) {
  const j = await getJSON(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  if (j.error) throw new Error(`${method}: ${j.error.message}`)
  return j.result
}
const cache = new Map()
const cached = async (key, ttl, fn) => {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.t < ttl) return hit.v
  const v = await fn(); cache.set(key, { t: Date.now(), v })
  if (cache.size > 800) cache.delete(cache.keys().next().value)
  return v
}

/* ---------------- data sources ---------------- */
// CoinGecko: market price, pools and liquidity for a Solana token
const tokenData = (mint) => cached(`tok:${mint}`, 30e3, async () => {
  const j = await cg(`/onchain/networks/solana/tokens/${mint}`, { include: 'top_pools' })
  const a = j?.data?.attributes || {}
  const pools = (j?.included || []).filter((x) => x.type === 'pool').map((p) => ({
    address: p.attributes.address, name: p.attributes.name, liquidity: num(p.attributes.reserve_in_usd) || 0,
    createdAt: p.attributes.pool_created_at || null, dex: p.relationships?.dex?.data?.id || null,
  })).sort((x, y) => y.liquidity - x.liquidity)
  return { mint, name: a.name, symbol: a.symbol, decimals: num(a.decimals), price: num(a.price_usd), liquidity: num(a.total_reserve_in_usd), coinId: a.coingecko_coin_id || null, image: a.image_url || null, pools }
})
// CoinGecko: token info (GeckoTerminal score, authorities as CoinGecko sees them)
const tokenInfo = (mint) => cached(`info:${mint}`, 10 * 60e3, async () => {
  const a = (await cg(`/onchain/networks/solana/tokens/${mint}/info`))?.data?.attributes || {}
  return { gtScore: num(a.gt_score), holders: num(a.holders?.count), top10: num(a.holders?.distribution_percentage?.top_10) }
})
const solPrice = () => cached('solprice', 60e3, async () => num((await cg('/simple/price', { ids: 'solana', vs_currencies: 'usd' }))?.solana?.usd))
// Solana: the mint account itself (authorities + Token-2022 extensions), read straight from chain
const mintAccount = (mint) => cached(`mint:${mint}`, 5 * 60e3, async () => {
  const r = await rpc('getAccountInfo', [mint, { encoding: 'jsonParsed', commitment: 'confirmed' }])
  const v = r?.value
  if (!v) return null
  const info = v.data?.parsed?.info || {}
  return { program: v.owner, mintAuthority: info.mintAuthority || null, freezeAuthority: info.freezeAuthority || null, decimals: info.decimals, supply: info.supply, extensions: info.extensions || [] }
})
// Jupiter: the live swap quote an agent would actually get
async function jupQuote(inputMint, outputMint, amount) {
  const q = new URLSearchParams({ inputMint, outputMint, amount: String(amount), slippageBps: '50', restrictIntermediateTokens: 'true' })
  return getJSON(`${JUP}?${q}`, {}, 2)
}

/* ---------------- the check ---------------- */
const RANK = { pass: 0, warn: 1, block: 2 }
const VERDICT = ['ALLOW', 'WARN', 'BLOCK']

async function check({ mint, usdAmount, side = 'buy' }) {
  if (STABLES.has(mint)) throw Object.assign(new Error('Pick the token you want to trade, not SOL or a stablecoin.'), { status: 400 })
  const t0 = Date.now()
  const [tok, info, acct, sp] = await Promise.all([
    tokenData(mint),
    tokenInfo(mint).catch(() => null),
    mintAccount(mint).catch((e) => ({ error: String(e.message || e) })),
    solPrice(),
  ])
  const checks = []
  const add = (id, status, title, detail, source) => checks.push({ id, status, title, detail, source })
  const cgLink = tok.coinId ? `https://www.coingecko.com/en/coins/${tok.coinId}` : `https://www.geckoterminal.com/solana/tokens/${mint}`
  const chainLink = `https://solscan.io/token/${mint}`
  const deep = tok.pools[0] || null

  // 1 · do we have a market price to judge against?
  if (!tok.price) add('price', 'block', 'No market price', 'CoinGecko has no price for this token, so nothing can prove a quote is fair.', { label: 'CoinGecko', url: cgLink })
  else add('price', 'pass', 'Market price', `CoinGecko price ${price(tok.price)}.`, { label: 'CoinGecko', url: cgLink })

  // 2 · the live quote vs the market price
  const decimals = acct?.decimals ?? tok.decimals
  let quote = null, gap = null, impact = null, route = null
  if (tok.price && sp && decimals != null) {
    try {
      if (side === 'buy') {
        const lamports = Math.round(usdAmount / sp * 1e9)
        const q = await jupQuote(SOL, mint, lamports)
        const tokens = Number(q.outAmount) / 10 ** decimals
        const eff = usdAmount / tokens
        gap = (eff / tok.price - 1) * 100
        quote = { inSol: lamports / 1e9, outTokens: tokens, effPrice: eff }
        impact = num(q.priceImpactPct) != null ? num(q.priceImpactPct) * 100 : null
        route = (q.routePlan || []).map((r) => r.swapInfo?.label).filter(Boolean)
      } else {
        const raw = Math.round(usdAmount / tok.price * 10 ** decimals)
        const q = await jupQuote(mint, SOL, raw)
        const usdOut = Number(q.outAmount) / 1e9 * sp
        gap = (1 - usdOut / usdAmount) * 100
        quote = { inTokens: raw / 10 ** decimals, outSol: Number(q.outAmount) / 1e9, usdOut }
        impact = num(q.priceImpactPct) != null ? num(q.priceImpactPct) * 100 : null
        route = (q.routePlan || []).map((r) => r.swapInfo?.label).filter(Boolean)
      }
    } catch (e) {
      if (e.status === 400) add('quote', 'block', 'No swap route', 'Jupiter found no route for this swap. An agent could not get out the same way.', { label: 'Jupiter quote', url: null })
      quote = null
    }
  }
  if (quote) {
    const s = gap > 5 ? 'block' : gap > 2 ? 'warn' : 'pass'
    const words = side === 'buy'
      ? `Paying ${price(quote.effPrice)} per token vs CoinGecko ${price(tok.price)}: ${gap >= 0 ? `${pct(gap)} worse` : `${pct(-gap)} better`} than market (price impact and fees included).`
      : `Getting ${usd(quote.usdOut)} for ${usd(usdAmount)} worth at CoinGecko's price: ${gap >= 0 ? `${pct(gap)} less` : `${pct(-gap)} more`} than market.`
    add('quote', s, 'Quote vs market', words, { label: `Jupiter quote${route?.length ? ` via ${[...new Set(route)].slice(0, 2).join(', ')}` : ''} · CoinGecko price`, url: cgLink })
  } else if (!checks.find((c) => c.id === 'quote')) {
    add('quote', 'warn', 'Quote not checked', 'The live Jupiter quote did not answer, so the price impact below is an estimate from pool size.', { label: 'Jupiter quote', url: null })
  }

  // 3 · price impact (Jupiter's own number, or a pool-size estimate)
  if (impact == null && deep?.liquidity) { const x = deep.liquidity / 2, a = usdAmount / x; impact = (side === 'buy' ? a : a / (1 + a)) * 100 }
  if (impact != null) add('impact', impact > 5 ? 'block' : impact > 1.5 ? 'warn' : 'pass', 'Price impact', `${pct(impact, 2)} for a ${usd(usdAmount)} ${side}.`, { label: quote ? 'Jupiter quote' : 'Estimated from CoinGecko pool reserve', url: cgLink })

  // 4 · is the pool deep enough to get back out?
  if (!deep || !deep.liquidity) add('liquidity', 'block', 'No pool liquidity', 'CoinGecko shows no pool with liquidity for this token.', { label: 'CoinGecko pools', url: cgLink })
  else {
    const share = usdAmount / deep.liquidity * 100
    const s = deep.liquidity < 10_000 ? 'block' : deep.liquidity < 50_000 || share > 2 ? 'warn' : 'pass'
    add('liquidity', s, 'Pool depth', `Biggest pool ${deep.name} holds ${usd(deep.liquidity)}; this trade is ${pct(share, 2)} of it.${deep.liquidity < 10_000 ? ' Too thin to exit safely.' : ''}`, { label: 'CoinGecko pools', url: `https://www.geckoterminal.com/solana/pools/${deep.address}` })
  }

  // 5 · rug switches, read on Solana
  const established = !!tok.coinId && (tok.liquidity || 0) >= 1_000_000
  if (!acct || acct.error) add('mint', 'warn', 'Mint not read', `Could not read the mint account on Solana${acct?.error ? ` (${acct.error.slice(0, 60)})` : ''}.`, { label: 'Solana RPC', url: chainLink })
  else {
    if (acct.mintAuthority) add('mintAuth', established ? 'warn' : 'block', 'Mint authority live', `${short(acct.mintAuthority)} can still create new tokens and dilute holders.${established ? ' Common for big established tokens.' : ''}`, { label: 'Solana mint account', url: chainLink })
    else add('mintAuth', 'pass', 'Mint authority', 'Revoked: nobody can create more.', { label: 'Solana mint account', url: chainLink })
    if (acct.freezeAuthority) add('freeze', established ? 'warn' : 'block', 'Freeze authority live', `${short(acct.freezeAuthority)} can freeze any holder's tokens so they cannot sell.${established ? ' Common for regulated stablecoins.' : ''}`, { label: 'Solana mint account', url: chainLink })
    else add('freeze', 'pass', 'Freeze authority', 'Revoked: nobody can freeze your tokens.', { label: 'Solana mint account', url: chainLink })
    const ext = Object.fromEntries((acct.extensions || []).map((e) => [e.extension, e.state || {}]))
    if (ext.permanentDelegate?.delegate) add('ext', 'block', 'Permanent delegate', `${short(ext.permanentDelegate.delegate)} can move or burn tokens out of any wallet.`, { label: 'Token-2022 extension', url: chainLink })
    else if ('nonTransferable' in ext) add('ext', 'block', 'Non-transferable', 'This token cannot be sent or sold.', { label: 'Token-2022 extension', url: chainLink })
    else if (ext.transferFeeConfig) { const bps = num(ext.transferFeeConfig.newerTransferFee?.transferFeeBasisPoints) || 0; add('ext', bps > 500 ? 'block' : bps > 0 ? 'warn' : 'pass', 'Transfer fee', `${(bps / 100).toFixed(2)}% is taken on every transfer.`, { label: 'Token-2022 extension', url: chainLink }) }
    else if (ext.transferHook?.programId) add('ext', 'warn', 'Transfer hook', `Every transfer runs program ${short(ext.transferHook.programId)}, which can change or stop it.`, { label: 'Token-2022 extension', url: chainLink })
    else add('ext', 'pass', 'Token program', acct.program === 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb' ? 'Token-2022 with no risky extensions.' : 'Standard SPL token.', { label: 'Solana mint account', url: chainLink })
  }

  // 6 · age and reputation
  if (deep?.createdAt) {
    const hrs = (Date.now() - Date.parse(deep.createdAt)) / 3600e3
    add('age', hrs < 24 ? 'warn' : 'pass', 'Pool age', hrs < 24 ? `Biggest pool opened ${hrs < 1 ? `${Math.max(1, Math.round(hrs * 60))} min` : `${Math.round(hrs)} h`} ago: very little history.` : `Biggest pool opened ${Math.round(hrs / 24)} days ago.`, { label: 'CoinGecko pools', url: cgLink })
  }
  if (info?.gtScore != null) add('score', info.gtScore < 20 ? 'warn' : 'pass', 'Trust score', `GeckoTerminal score ${Math.round(info.gtScore)}/100${info.top10 != null ? `; top 10 holders own ${pct(info.top10)}` : ''}.`, { label: 'CoinGecko token info', url: cgLink })

  const worst = Math.max(...checks.map((c) => RANK[c.status]))
  const verdict = VERDICT[worst]
  const reasons = checks.filter((c) => RANK[c.status] === worst && worst > 0).map((c) => c.title.toLowerCase())
  const summary = worst === 0 ? `All ${checks.length} checks passed.` : `${verdict === 'BLOCK' ? 'Blocked' : 'Careful'}: ${reasons.join(', ')}.`
  return { verdict, summary, side, usd: usdAmount, token: { mint, name: tok.name, symbol: tok.symbol, price: tok.price, image: tok.image, liquidity: tok.liquidity }, quote, gap, impact, checks, solPrice: sp, ms: Date.now() - t0, at: new Date().toISOString(), sources: 'Market data: CoinGecko API · Quote: Jupiter · Mint account: Solana RPC' }
}
const short = (a) => `${a.slice(0, 4)}…${a.slice(-4)}`

/* ---------------- the demo agent (practice money) ---------------- */
// A simple momentum agent that wants to trade Solana's trending tokens. It never trades without asking Bouncer:
// ALLOW → full size, WARN → half size, BLOCK → no trade. Fills use the real Jupiter quote. Practice money only.
const agent = { cash: 10_000, start: 10_000, positions: {}, log: [], tried: new Map(), cycles: 0, startedAt: new Date().toISOString(), lastRun: null, running: false, counts: { ALLOW: 0, WARN: 0, BLOCK: 0 } }
const SIZES = [50, 100, 250, 500, 1000]
const trending = () => cached('trending', 5 * 60e3, async () => {
  const j = await cg('/onchain/networks/solana/trending_pools', { include: 'base_token', duration: '1h' })
  const toks = Object.fromEntries((j?.included || []).filter((x) => x.type === 'token').map((x) => [x.id, x.attributes]))
  return (j?.data || []).map((p, i) => {
    const b = toks[p.relationships?.base_token?.data?.id] || {}
    return { rank: i + 1, mint: b.address, symbol: b.symbol, h1: num(p.attributes?.price_change_percentage?.h1), pool: p.attributes?.name }
  }).filter((x) => x.mint && !STABLES.has(x.mint))
})
const remember = (e) => { agent.log.unshift({ ...e, at: new Date().toISOString() }); agent.log = agent.log.slice(0, 150) }
const compact = (r) => r.checks.map((c) => ({ s: c.status, t: c.title, d: c.detail, src: c.source?.label, url: c.source?.url }))

async function agentCycle() {
  if (agent.running) return
  agent.running = true; agent.cycles++; agent.lastRun = new Date().toISOString()
  try {
    // exits first: hold each position ~20 minutes, then try to sell, still through Bouncer
    const old = Object.values(agent.positions).find((p) => Date.now() - p.at > 20 * 60e3)
    if (old) {
      const tok = await tokenData(old.mint)
      const value = old.tokens * (tok.price || 0)
      const r = await check({ mint: old.mint, usdAmount: Math.max(1, value), side: 'sell' })
      agent.counts[r.verdict]++
      if (r.verdict !== 'BLOCK' && r.quote) {
        const back = r.quote.usdOut
        agent.cash += back; delete agent.positions[old.mint]
        remember({ kind: 'sell', symbol: old.symbol, mint: old.mint, usd: value, verdict: r.verdict, summary: r.summary, checks: compact(r), done: `Sold for ${usd(back)} (${back >= old.cost ? '+' : '−'}${usd(Math.abs(back - old.cost))} vs ${usd(old.cost)} paid).`, thought: `Held $${old.symbol} for ${Math.round((Date.now() - old.at) / 60e3)} min. Time to take it off.` })
      } else {
        old.at = Date.now() - 15 * 60e3 // try again in ~5 minutes
        remember({ kind: 'sell', symbol: old.symbol, mint: old.mint, usd: value, verdict: r.verdict, summary: r.summary, checks: compact(r), done: 'Sell refused. Position kept, will retry.', thought: `Wanted to exit $${old.symbol}.` })
      }
      return
    }
    if (Object.keys(agent.positions).length >= 5) return
    const list = await trending()
    const cand = list.find((x) => !agent.positions[x.mint] && (!agent.tried.has(x.mint) || Date.now() - agent.tried.get(x.mint) > 60 * 60e3))
    if (!cand) return
    agent.tried.set(cand.mint, Date.now())
    const size = Math.min(SIZES[Math.floor(Math.random() * SIZES.length)], Math.floor(agent.cash))
    if (size < 20) return
    const thought = `$${cand.symbol || '?'} is #${cand.rank} trending on Solana${cand.h1 != null ? `, ${cand.h1 >= 0 ? '+' : ''}${cand.h1.toFixed(1)}% in 1h` : ''}. Trying a ${usd(size)} buy.`
    const r = await check({ mint: cand.mint, usdAmount: size, side: 'buy' })
    agent.counts[r.verdict]++
    let done = 'No trade.'
    if (r.verdict !== 'BLOCK' && r.quote) {
      const spend = r.verdict === 'WARN' ? size / 2 : size
      const tokens = r.quote.outTokens * (spend / size)
      agent.cash -= spend
      agent.positions[cand.mint] = { mint: cand.mint, symbol: r.token.symbol, tokens, cost: spend, at: Date.now() }
      done = r.verdict === 'WARN' ? `Bought at half size: ${usd(spend)}.` : `Bought ${usd(spend)}.`
    } else if (r.verdict !== 'BLOCK') done = 'No live quote to fill at. Skipped.'
    remember({ kind: 'buy', symbol: r.token.symbol, mint: cand.mint, usd: size, verdict: r.verdict, summary: r.summary, checks: compact(r), done, thought })
  } catch (e) {
    remember({ kind: 'error', verdict: 'ERROR', summary: `Cycle failed: ${String(e.message || e).slice(0, 120)}`, checks: [], thought: 'Data source did not answer.' })
  } finally { agent.running = false }
}
async function agentView() {
  const pos = await Promise.all(Object.values(agent.positions).map(async (p) => {
    const tok = await tokenData(p.mint).catch(() => null)
    const value = tok?.price ? p.tokens * tok.price : null
    return { ...p, value, pnl: value == null ? null : value - p.cost, mins: Math.round((Date.now() - p.at) / 60e3) }
  }))
  const held = pos.reduce((s, p) => s + (p.value ?? p.cost), 0)
  return { on: AGENT_ON, every: AGENT_EVERY / 1000, cash: agent.cash, start: agent.start, total: agent.cash + held, positions: pos, counts: agent.counts, cycles: agent.cycles, startedAt: agent.startedAt, lastRun: agent.lastRun, log: agent.log }
}

/* ---------------- http ---------------- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json' }
const send = (res, code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)) }
const hits = new Map()
const limited = (req, max = 40) => {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim()
  const now = Date.now(), h = (hits.get(ip) || []).filter((t) => now - t < 10 * 60e3)
  h.push(now); hits.set(ip, h); if (hits.size > 5000) hits.clear()
  return h.length > max
}
const readBody = (req) => new Promise((ok) => { let b = ''; req.on('data', (c) => { b += c; if (b.length > 1e4) req.destroy() }); req.on('end', () => { try { ok(JSON.parse(b || '{}')) } catch { ok({}) } }) })

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x')
  try {
    if (req.method === 'OPTIONS') return send(res, 204, '')
    if (u.pathname === '/health') return send(res, 200, { ok: true, key: !!CG_KEY, agent: AGENT_ON })
    if (u.pathname === '/api/agent') return send(res, 200, await agentView())
    if (u.pathname === '/api/check') {
      if (limited(req)) return send(res, 429, { error: 'Too many checks from your connection. Try again in a few minutes.' })
      const p = req.method === 'POST' ? await readBody(req) : Object.fromEntries(u.searchParams)
      const mint = String(p.mint || p.token || '').trim()
      const usdAmount = Number(p.usd ?? p.amountUsd ?? 100)
      const side = p.side === 'sell' ? 'sell' : 'buy'
      if (!MINT_RE.test(mint)) return send(res, 400, { error: 'That is not a Solana token address.' })
      if (!(usdAmount > 0 && usdAmount <= 1e6)) return send(res, 400, { error: 'usd must be between 0 and 1,000,000.' })
      return send(res, 200, await check({ mint, usdAmount, side }))
    }
    let path = normalize(decodeURIComponent(u.pathname)).replace(/^(\.\.[/\\])+/, '')
    if (path.endsWith('/')) path += 'index.html'
    const file = join(SITE, path)
    if (!file.startsWith(SITE)) return send(res, 403, 'no', 'text/plain')
    const body = await readFile(file).catch(() => null)
    if (!body) return send(res, 200, await readFile(join(SITE, 'index.html')), TYPES['.html'])
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'public, max-age=300' }); res.end(body)
  } catch (e) {
    const msg = e.status === 404 ? 'CoinGecko does not know this token on Solana.' : e.status === 400 ? e.message : `A data source failed: ${String(e.message || e).slice(0, 140)}`
    send(res, e.status === 404 ? 404 : e.status === 400 ? 400 : 502, { error: msg })
  }
}).listen(PORT, () => {
  const self = process.env.RENDER_EXTERNAL_URL
  if (self) setInterval(() => fetch(`${self}/health`).catch(() => {}), 10 * 60e3) // keeps the free instance (and the agent) awake
  if (AGENT_ON && CG_KEY) { setTimeout(agentCycle, 5000); setInterval(agentCycle, AGENT_EVERY) }
  console.log(`Bouncer on http://localhost:${PORT} · CoinGecko key ${CG_KEY ? 'set' : 'MISSING'} · RPC ${new URL(RPC).host} · agent ${AGENT_ON ? 'on' : 'off'}`)
})
