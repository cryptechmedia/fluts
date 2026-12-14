# Fluts

Premium/discount heat map and all-in cost calculator for tokenized stocks on Solana.

## Run it

Needs Node 22.9 or newer.

```bash
npm install
cp .env.example .env     # add your keys; leave empty to see sample data
npm start                # http://localhost:3000
npm test
```

Without both `COINGECKO_API_KEY` and `FINNHUB_API_KEY` the app shows made-up sample data, clearly marked.

## How CoinGecko API is used

It decides what appears on the map. The RWA endpoints give the list of tokenized stocks, their issuers
and Solana mints. The onchain token endpoint gives each token's Solana price (compared with the share price),
24h volume and liquidity (tile size). `/coins/markets` is the fallback price.

## How Solana is used

- Share-per-token multiplier read from each Token-2022 mint
- Wallet connect and read-only holdings lookup
- Jupiter quotes for all-in cost and switch savings, and a buy link per token

## Where the numbers come from

| Number | Source |
|---|---|
| Which tokens exist, issuer, underlying | CoinGecko `/rwas/markets`, `/rwas/{id}?tokens=true` |
| Solana price, 24h volume, liquidity | CoinGecko onchain `/networks/solana/tokens/multi` |
| Fallback price | CoinGecko `/coins/markets` |
| Real share price | Finnhub `/quote` (CoinGecko has no underlying price) |
| Shares per token | Token-2022 `scaledUiAmountConfig` read from each mint |
| Executable cost | Jupiter Swap V2 `/order` quote |
| One year of token prices | CoinGecko onchain `/networks/solana/tokens/{mint}/ohlcv/hour` (4-hour candles, Analyst plan) |
| Share price history | Twelve Data `/time_series` (CoinGecko has none) |
| Opening-price accuracy | CoinGecko onchain hourly candles (about 90 days) against the Twelve Data opening price |

## Method

- Premium = token price / (share price x shares per token) - 1
- All-in = (USD paid + about $0.02 network fee) / (shares received x share price) - 1
- Slippage + fees is the all-in figure minus the premium and network fee
- Opening miss = |token price at the last hourly candle ending before 9:30am New York / (share open x shares per token) - 1|. Days with no trade in the last 2 hours before the open are skipped, misses above 15% are dropped, and an issuer needs at least 20 readings to be ranked. Measured on the 8 most traded stocks that two or more issuers list with at least $10,000 of liquidity.
- Premium history uses the 4pm New York close of each day
- Switch gain = sell quote, then buy quote, compared in shares (both legs counted)

## Known limits

- Tokens with less than $1,000 of both 24h volume and pool liquidity on Solana are hidden: their price is not one anybody can get.
- The first live load takes 1 to 3 minutes. The most traded stocks appear first; share prices for the rest arrive at about one a second (Finnhub free limit).

- Set `COINGECKO_PLAN=demo` if you switch to a free key (the hackathon key ends 31 December 2026).
- Not yet run against live APIs. The live pipeline is tested only against stubbed documented responses.
- For multipliers within 5% of 1, the price unit is assumed (Ondo: per token includes the multiplier; others: per share)
  and the uncertainty is shown. Check this against Jupiter quotes for a few tickers.
- Premiums beyond 15% are flagged and left out of savings figures.
- Market hours ignore US exchange holidays. When closed, the comparison is against the last share price.
- Every map and chart has a download icon that saves a PNG with its data point count, date range and sources.
- Holdings load first; "Compare issuers" quotes a switch for one position at a time (Jupiter free limit is slow).
- Wallet connect uses the injected provider (Phantom, Solflare, Backpack), not the wallet-adapter package.
- Sector labels are a small hand-written list.

## Login page figures

SPY close-to-open about +123% and open-to-close about +67%, 2015 to August 2026. Price returns before dividends, costs and taxes; holding throughout returned more than either.
Compounded from [Quanter Lab](https://quanterlab.com/research/the-overnight-gain-is-real-no-trade-keeps-it-the-rule-that-chases-it-buys-wrecks).

## Pages

- **Map** `#/`: search, the 40 biggest stocks as tiles (average across venues, lowest and highest), and the widest price gaps between venues
- **Screener** `#/screener`: premium, volume, liquidity, estimated all-in cost and premium swing filters
- **Groups** `#/groups`: which issuer tracks the US open best (chart), then volume-weighted premium by issuer and sector
- **My holdings** `#/portfolio`: connect a wallet or paste an address for switch suggestions and a heat map of what you hold
- **Stock** `#/stock/NVDA`: all-in cost by issuer, trade links, one combined premium chart for all issuers (downloadable) and where today sits in it

- **Ask AI** `#/ask`: three instant chart answers from the data (furthest below the share, widest issuer gaps, best at the open); typed questions can also return a chart, and need `GEMINI_API_KEY` (or `ANTHROPIC_API_KEY`)

Sign-up emails are sent to Buttondown when `BUTTONDOWN_API_KEY` is set. Without it nothing is stored and the page says nothing is collected.

## Not built yet

Mean reversion, after-hours view, watchlist.
Live runs record premiums to `data/snapshots.jsonl`, used for premium swing.


## v7: every chain, every issuer

- Chains read: Solana, Ethereum, BNB Chain, Base, Arbitrum, Avalanche, Mantle, Monad, X Layer (and Robinhood Chain if CoinGecko lists it). Edit `server/chains.mjs` to change the list. A chain that fails to load is skipped with a notice; Solana must load.
- No issuer is filtered out. Whatever issuers CoinGecko lists for a stock appear (xStocks, Ondo, Backpack, Robinhood, Coinbase, Securitize and others), and tokens with no real trading are hidden and counted in the coverage line.
- Pages: **Map**, **Market** (onchain size by chain, issuer and stock, volume by chain, premium index), **Compare** (premium by issuer and chain, widest venue gaps, opening-price accuracy by issuer and chain, weekend profile), **Screener**, **Holdings** (Solana wallets), **Ask BUT**.
- Market size is CoinGecko's circulating market cap per token (issuers mint large unsold supplies, so total supply times price overstates it), split across chains by pool liquidity where a token trades on several. The premium index is the volume-weighted average premium of all clean trading tokens: a gauge, not a price index.
- Weekend profile: each token's premium to Friday's 4pm New York close, every 2 hours until Monday's open, averaged over about 13 weekends.
- Limits: outside Solana one token is assumed to equal one share (no scaled-amount setting is read), Jupiter quotes and wallet holdings are Solana only, and other chains show an estimate from pool depth.
- Every chart and map downloads as a 1080 x 1080 image and carries "Data by CoinGecko API".
