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

Node 20 or newer, no dependencies.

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
