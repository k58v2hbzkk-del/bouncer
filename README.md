# Bouncer

**The check every AI trade passes first.**

AI agents swap blind. An agent decides "buy $500 of this token" and takes whatever the swap gives it: a quote far from the market, a $3K pool with 15% price impact, or a token whose creator can still mint more or freeze every holder. A human might notice. An agent doesn't.

Bouncer stands in front of the trade. Before any swap on Solana, an agent asks Bouncer, and Bouncer answers **ALLOW**, **WARN** or **BLOCK**, with every reason, the number behind it and the source it came from.

Built for the **AI Agents** track of Long Tail, the CoinGecko API × Superteam hackathon on Solana.

- **Live:** https://bouncer-eplk.onrender.com
- **Demo agent:** a trading agent that runs on its own 24/7 and may only trade through Bouncer (practice money)
- **For agents:** a REST endpoint and an MCP tool (`check_swap`)

| Home | Live agent (real data) | Every check, sourced (real data) |
|---|---|---|
| ![home](docs/home.png) | ![live agent](docs/live-agent.png) | ![checks](docs/checks.png) |

## Who it's for

- **Builders of AI trading agents** (Solana Agent Kit, Eliza, Claude/Cursor with MCP, custom bots): one call before every swap.
- **People who run an agent with real money**, who want it to refuse the trades a careful human would refuse.

## What it checks

| Check | Data | Warn | Block |
|---|---|---|---|
| Quote vs market | Live Jupiter quote vs CoinGecko price | over 2% worse | over 5% worse, or no route |
| Price impact | Jupiter (or CoinGecko pool estimate) | over 1.5% | over 5% |
| Pool depth | CoinGecko pools | under $50K, or trade over 2% of the pool | under $10K |
| Mint authority | Token mint account on Solana | live on a big established token | live |
| Freeze authority | Token mint account on Solana | live on a big established token | live |
| Token-2022 extensions | Token mint account on Solana | transfer fee, transfer hook | permanent delegate, non-transferable, fee over 5% |
| Pool age | CoinGecko pools | under 24 hours | |
| Trust score | CoinGecko token info | under 20/100 | |
| Market price | CoinGecko | | no price to judge against |

The worst check sets the verdict. Fixed rules, no guessing: if a source doesn't answer, Bouncer says so instead of passing the check.

## The demo agent: acting on its own

The server runs a small momentum agent around the clock (every 3 minutes by default):

1. It reads Solana's trending pools from CoinGecko and picks a token it hasn't tried in the last hour.
2. It picks a size ($50 to $1,000) and asks Bouncer.
3. **ALLOW** → buys full size. **WARN** → buys half. **BLOCK** → no trade.
4. After about 20 minutes it tries to sell, again through Bouncer. A blocked sell keeps the position and retries.

Fills use the real Jupiter quote and prices come from CoinGecko. **It trades practice money only (starts at $10,000); nothing is sent on chain.** Every attempt, with the agent's reason, Bouncer's checks and their sources, is shown live on the site.

## How CoinGecko API is used

| Endpoint | Used for |
|---|---|
| `/onchain/networks/solana/tokens/{mint}?include=top_pools` | Market price, decimals, total liquidity, every pool's reserve, name and creation time |
| `/onchain/networks/solana/tokens/{mint}/info` | GeckoTerminal trust score and holder concentration |
| `/simple/price?ids=solana` | SOL price, to size the quote in dollars |
| `/onchain/networks/solana/trending_pools?include=base_token` | What the demo agent wants to trade, with 1h price change |

CoinGecko's market price is the yardstick every quote is judged against. Without it, Bouncer can't decide anything.

## How Solana is used

- **Mint account on chain:** `getAccountInfo` (jsonParsed) on the token mint, read straight from Solana: mint authority, freeze authority, token program, and Token-2022 extensions (permanent delegate, transfer fee, transfer hook, non-transferable).
- **Live Solana swap quotes:** Jupiter's quote API for the exact swap (SOL → token for buys, token → SOL for sells), including price impact and route.
- Links in every result go to the token on Solscan and to its CoinGecko / GeckoTerminal pages.

## Use it from your agent

**REST**

```
GET  /api/check?mint=<TOKEN_MINT>&usd=250&side=buy
POST /api/check   {"mint": "<TOKEN_MINT>", "usd": 250, "side": "sell"}
```

```json
{
  "verdict": "BLOCK",
  "summary": "Blocked: quote vs market, freeze authority live.",
  "checks": [
    { "id": "quote", "status": "block", "title": "Quote vs market",
      "detail": "Paying … per token vs CoinGecko …: 5.8% worse than market (price impact and fees included).",
      "source": { "label": "Jupiter quote · CoinGecko price", "url": "https://www.geckoterminal.com/solana/tokens/…" } }
  ],
  "sources": "Market data: CoinGecko API · Quote: Jupiter · Mint account: Solana RPC"
}
```

**MCP** (no dependencies, stdio)

```
BOUNCER_URL=https://bouncer-eplk.onrender.com claude mcp add bouncer -- node mcp.mjs
```

The tool is `check_swap(mint, usd, side)`. Its description tells the model not to trade on BLOCK.

Other endpoints: `GET /api/agent` (demo agent state and log), `GET /health`.

## Run it yourself

Requires Node 20+. No dependencies.

```
git clone https://github.com/k58v2hbzkk-del/bouncer
cd bouncer
cp .env.example .env      # add your CoinGecko key and a Solana RPC URL
export $(grep -v '^#' .env | xargs) && npm start
# open http://localhost:8080
```

Deploy on Render: New → Web Service → this repo, start command `node server.mjs`, and set `COINGECKO_API_KEY` and `SOLANA_RPC_URL` as environment variables. On the free plan the server pings itself every 10 minutes so the demo agent keeps running.

## Limits, stated plainly

- Price impact and the quote come from Jupiter at the moment of the check; the market can move before an agent signs.
- "Mint/freeze authority live" is blocked for most tokens but only warned for large established tokens (like regulated stablecoins), where it's normal.
- The demo agent's results are practice results from real quotes and prices, not real trades.
- Not financial advice.

Market data by [CoinGecko](https://www.coingecko.com/en/api).
