// The chains Fluts reads. `platform` is CoinGecko's name for the chain on a token;
// `network` is its name in the onchain (DEX) API. A wrong name only drops that one chain.
export const CHAINS = [
  { id: 'solana', name: 'Solana', network: 'solana', platforms: ['solana'] },
  { id: 'ethereum', name: 'Ethereum', network: 'eth', platforms: ['ethereum'] },
  { id: 'bnb', name: 'BNB Chain', network: 'bsc', platforms: ['binance-smart-chain'] },
  { id: 'base', name: 'Base', network: 'base', platforms: ['base'] },
  { id: 'arbitrum', name: 'Arbitrum', network: 'arbitrum', platforms: ['arbitrum-one'] },
  { id: 'avalanche', name: 'Avalanche', network: 'avax', platforms: ['avalanche'] },
  { id: 'mantle', name: 'Mantle', network: 'mantle', platforms: ['mantle'] },
  { id: 'monad', name: 'Monad', network: 'monad', platforms: ['monad'] },
  { id: 'xlayer', name: 'X Layer', network: 'x-layer', platforms: ['x-layer'] },
  { id: 'robinhood', name: 'Robinhood Chain', network: 'robinhood-chain', platforms: ['robinhood-chain'] }
];
export const chainOfPlatform = new Map(CHAINS.flatMap((c) => c.platforms.map((p) => [p, c])));
export const chainById = new Map(CHAINS.map((c) => [c.id, c]));

/** One key per token. Solana keeps its plain address so existing links and wallets still match. */
export const tokenKey = (chain, address) => (chain === 'solana' ? address : `${chain}:${address.toLowerCase()}`);
