# SPlanner-prices

Public supermarket prices for the [SPlanner](https://github.com/Luka-T1) shopping list.

The data comes from the official price lists that retail chains in Serbia publish on the [Open Data Portal](https://data.gov.rs). A GitHub Action rebuilds it every morning.

## Files

| File | Contents |
|---|---|
| `data/prices.json` | Current price per barcode in each chain (Maxi, Lidl, Idea, Roda, Mercator, Univerexport, Gomex), including active promotions |
| `data/status.json` | Build time, number of products per chain, sources and any problems |
| `scripts/build.mjs` | Downloads the price lists and builds the files above |

The app reads `https://raw.githubusercontent.com/Luka-T1/SPlanner-prices/main/data/prices.json`.

## Run locally

```bash
node scripts/build.mjs data
```

Node 20 or newer, no dependencies. If a chain's source cannot be fetched, the build reuses that chain's offers from the existing `prices.json`, prints a warning and records it in `status.json` (`problems`, `stale: true`), so a single outage does not remove a chain from the data.

## Format of `prices.json`

```
{
  v: 2,
  updated: ISO time,
  chains: [{ id, name, sameAs, count, dataset }],
  cats: [category names],
  brands: [brand names],
  products: [[barcode, name, brandIndex, categoryIndex, unit, offers, lowestUnitPrice]]
}
```

An offer is `[chainIndex, price]`, or `[chainIndex, promoPrice, regularPrice, "MM-DD" promo end]` during a promotion. Roda and Mercator are listed only when their price differs from Idea.

Prices are as published by the chains and may differ in individual stores.

## Usage example

```js
const url = 'https://raw.githubusercontent.com/Luka-T1/SPlanner-prices/main/data/prices.json';
const data = await (await fetch(url)).json();

// Look up a product by barcode and print its price in every chain.
const barcode = '8600000000000'; // replace with a real EAN from data.products
const product = data.products.find((p) => p[0] === barcode);
if (product) {
  const [, name, brandIdx, catIdx, unit, offers] = product;
  console.log(name, data.brands[brandIdx] ?? '', `(${unit})`, '-', data.cats[catIdx]);
  for (const [chainIdx, price, regular, promoEnd] of offers) {
    const promo = regular ? ` (promo, regular ${regular}, until ${promoEnd})` : '';
    console.log(`  ${data.chains[chainIdx].name}: ${price} RSD${promo}`);
  }
}
```

## License and data source

The code in this repository is released under the [MIT License](LICENSE).

The price data originates from [data.gov.rs](https://data.gov.rs), the Serbian Open Data Portal, where retail chains publish their price lists under the portal's open-data terms. Please consult the terms of each source dataset (linked in `status.json` and in `chains[].dataset`) before reusing the data.
