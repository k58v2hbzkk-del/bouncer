#!/usr/bin/env node
// Bouncer as an MCP tool. Any MCP agent (Claude, Cursor, Codex, an Eliza or Solana Agent Kit bot with MCP)
// can call `check_swap` before it trades. No dependencies: MCP over stdio, JSON-RPC one message per line.
//
//   claude mcp add bouncer -- node /path/to/bouncer/mcp.mjs
//   (set BOUNCER_URL to your own deployment; defaults to the public one)

const BASE = process.env.BOUNCER_URL || 'https://bouncer-eplk.onrender.com'
const TOOL = {
  name: 'check_swap',
  description: 'Call this before any Solana swap. Bouncer compares the live Jupiter quote with the CoinGecko market price, checks price impact and pool depth, and reads the token mint on Solana (mint/freeze authority, Token-2022 extensions). Returns ALLOW, WARN or BLOCK with every reason, number and source. Do not trade on BLOCK.',
  inputSchema: {
    type: 'object',
    properties: {
      mint: { type: 'string', description: 'Solana token mint address of the token being bought or sold' },
      usd: { type: 'number', description: 'Trade size in US dollars' },
      side: { type: 'string', enum: ['buy', 'sell'], description: 'buy = SOL → token, sell = token → SOL' },
    },
    required: ['mint', 'usd'],
  },
}

const out = (msg) => process.stdout.write(JSON.stringify(msg) + '\n')
async function handle(m) {
  if (m.method === 'initialize') return { protocolVersion: m.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'bouncer', version: '1.0.0' } }
  if (m.method === 'tools/list') return { tools: [TOOL] }
  if (m.method === 'tools/call') {
    if (m.params?.name !== 'check_swap') throw new Error('Unknown tool')
    const a = m.params.arguments || {}
    const r = await fetch(`${BASE}/api/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mint: a.mint, usd: a.usd, side: a.side || 'buy' }) })
    const j = await r.json()
    if (!r.ok) return { content: [{ type: 'text', text: `Bouncer could not check this swap: ${j.error}` }], isError: true }
    const lines = j.checks.map((c) => `- [${c.status.toUpperCase()}] ${c.title}: ${c.detail} (source: ${c.source?.label}${c.source?.url ? `, ${c.source.url}` : ''})`)
    return { content: [{ type: 'text', text: `${j.verdict} · ${j.summary}\n${lines.join('\n')}\n${j.sources}` }], structuredContent: j }
  }
  if (m.method === 'ping') return {}
  return undefined
}
let buf = ''
process.stdin.on('data', async (chunk) => {
  buf += chunk
  let i
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1)
    if (!line) continue
    let m; try { m = JSON.parse(line) } catch { continue }
    if (m.id === undefined) continue // notifications need no reply
    try { const result = await handle(m); out(result === undefined ? { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } } : { jsonrpc: '2.0', id: m.id, result }) }
    catch (e) { out({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message: String(e.message || e) } }) }
  }
})
