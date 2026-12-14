// Issuers' own sites. Fixed addresses only: never build a buy link from API data.
const VENUES = [
  [/xstock|backed/i, 'https://xstocks.fi/'],
  [/ondo/i, 'https://ondo.finance/ondo-stocks'],
  [/backpack/i, 'https://backpack.exchange/tokenized-stocks']
];
export const venueUrl = (issuer) => VENUES.find(([name]) => name.test(issuer))?.[1] ?? null;
