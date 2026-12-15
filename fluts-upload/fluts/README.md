# Fluts

**Fluts shows what a tokenized stock really costs, next to the real share price.**

Live app: https://fluts.onrender.com
(It runs on a free server. If it says "waking up", wait about a minute.)

Built for the *Long Tail: A Solana Hackathon* (CoinGecko), Trading & Financial Markets track.

![Map](shot-1-map.jpg)

## The problem

You can now buy Nvidia, Tesla or SanDisk as a token on many blockchains, from many companies (Coinbase, xStocks, Ondo, Backpack and others). The same stock has a different price on each one. Nobody shows you, in one place, which token is close to the real share price, which one is expensive, and how big and liquid each one is.

## What Fluts does

- **Map:** every tokenized stock as a coloured tile. Green means the token is cheaper than the real share, red means dearer.
- **One stock, every venue:** pick a stock and see each issuer and each chain side by side: price, gap to the share price, market size, liquidity and volume.
- **All-in cost:** the real cost of buying, including fees and slippage. On Solana it uses live Jupiter quotes.
- **History:** how far each token has drifted from the share price over the last year.
- **Compare:** which issuer and which chain tracks the US stock market's opening price best, and how tokens behave over the weekend when Wall Street is closed.
- **Market:** how much tokenized stock exists onchain, by issuer and by chain.
- **Ask BUT:** type a question like "Which issuer tracks the US open best?" and get an answer with a chart you can download.
- **Holdings:** paste a Solana wallet address to see its tokenized stocks and whether a cheaper venue exists.

![One stock on every venue](shot-2-one-stock.jpg)

![Who tracks the opening price best](shot-3-opening-price.jpg)

## How the CoinGecko API is used

CoinGecko is the main data source. Without it Fluts would have nothing to show.

- The list of tokenized stocks and which blockchains they live on comes from CoinGecko's real-world-asset endpoints (`/rwas/markets` and `/rwas/{id}`).
- Token prices, liquidity and 24 hour volume on every chain come from the CoinGecko onchain (GeckoTerminal) endpoints (`/onchain/networks/{network}/tokens/multi/...`).
- Price history, used for the one-year chart, the opening-price test and the weekend chart, comes from the onchain hourly candles (`.../ohlcv/hour`).
- Market size comes from CoinGecko's circulating market cap (`/coins/markets`).
- Every chart and screen that shows CoinGecko data says **"Data by CoinGecko API"**, including the pictures you download.

CoinGecko does not provide stock share prices. For those, Fluts uses Finnhub (latest price) and Twelve Data (daily open and close).

## How Solana is used

- **Jupiter quotes:** for Solana tokens, Fluts asks Jupiter for a live swap quote so the "all-in cost" is a real price, not a guess.
- **Token-2022 scale:** some Solana stock tokens use a display multiplier (for example one token can stand for several shares). Fluts reads it from the Solana RPC so the gap to the share price is correct.
- **Wallets:** Holdings reads a Solana wallet's token balances through the Solana RPC. It only reads. It never asks for a signature or moves funds.

Other chains (Ethereum, BNB Chain, Base, Arbitrum, Mantle, Monad, X Layer and more) are shown for comparison. Quotes and wallets are Solana only.

![By chain](shot-4-by-chain.jpg)

## Run it yourself

You need Node.js 22 or newer.

1. Download or clone this repository, and open the `fluts` folder.
2. Copy `.env.example` to a new file called `.env`.
3. Open `.env` and fill in your own keys. At minimum: `COINGECKO_API_KEY`, `FINNHUB_API_KEY`, `TWELVEDATA_API_KEY`. `GEMINI_API_KEY` is optional and turns on Ask BUT. `SOLANA_RPC_URL` is optional and makes wallets faster.
4. Run `npm install`, then `npm start`.
5. Open http://127.0.0.1:3000

With no keys at all the app still starts, using small sample data so you can look around. No real keys are stored in this repository.

## Things to know

- A tile with stripes means the token price is more than 15% away from the share price. That is almost always a data or share-ratio mismatch, not a real discount, so Fluts leaves it out of averages.
- Tokens with almost no trading are hidden, because their price is stale.
- Outside Solana, Fluts assumes one token is one share unless the price clearly shows otherwise.
- Prices are quotes, not guaranteed fills. This is not financial advice.

## What was built when

Everything here was built for this hackathon, in December 2026.

Built by Prince (@SethRWAs).
