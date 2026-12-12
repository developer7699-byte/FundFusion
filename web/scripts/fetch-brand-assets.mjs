#!/usr/bin/env node
// Fetches brand logos once, by hand, and commits the result — see
// docs/DEPENDENCIES.md §5.4.6. The provider's catalogue carries no artwork
// at all (rooter-observed-api.md), and a payments backend must never reach
// the open internet during a purchase, so this script is the only place any
// of this ever touches the network: a human runs it, files land under
// web/public/brands/ and in the generated JSON below, and both are then
// just static assets the app reads like any other checked-in file.
//
// SOURCES pins one Wikimedia Commons File: title per keyword (the "File:"
// prefix omitted), resolved by hand against Commons' search API on
// 2026-12-12. Fetching is a GET of Commons' own Special:FilePath redirect
// for that title, which always resolves to the current file bytes for that
// title — one consistent source for every brand, never a different site
// scraped per logo. Keywords mirror the kebab-case convention
// MockFulfilmentAdapter already uses (api/src/store/mock-fulfilment.adapter.ts),
// extended to the 19 products rooter-observed-api.md recorded from the real
// catalogue before the provider's deployment went down; the provider's exact
// keyword spelling is unconfirmed until that deployment answers again.
//
// A keyword mapped to `null` below has no usable SVG on Commons as of the
// date above — logged and left to the colour fallback, same as a fetch that
// fails at run time. Either way nothing here ever throws the whole run.

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_BRANDS_DIR = join(__dirname, '../public/brands');
const GENERATED_JSON_PATH = join(
  __dirname,
  '../src/features/store/brand-assets.generated.json',
);

// Palette and hash must match `PALETTE`/`hashKeyword` in brand-assets.ts
// exactly. A brand's colour is pinned into the generated file with the same
// formula `brandAsset` falls back to at read time for a keyword this file
// has never seen, so the colour a brand gets never depends on whether its
// logo happened to be fetchable today.
const PALETTE = [
  '#F59E0B',
  '#3B82F6',
  '#10B981',
  '#F43F5E',
  '#EC4899',
  '#8B5CF6',
  '#06B6D4',
  '#F97316',
  '#64748B',
  '#14B8A6',
];

function hashKeyword(keyword) {
  let hash = 0;
  for (let i = 0; i < keyword.length; i += 1) {
    hash = (hash * 31 + keyword.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

const SOURCES = {
  flipkart: 'Flipkart logo (2026).svg',
  zomato: 'Zomato Logo.svg',
  'google-play': 'Google Play 2022 logo.svg',
  myntra: "65c5da9f878952603e370d03 Myntra-Logo 1.svg",
  blinkit: 'Blinkit-yellow-rounded.svg',
  dominos: "Domino's pizza logo.svg",
  'pizza-hut': 'Pizza Hut (2019).svg',
  'amazon-fresh': 'Amazon Fresh logo 2020.svg',
  'steam-wallet': 'Steam icon logo.svg',
  'jio-hotstar': 'Disney+ Hotstar 2024.svg',
  'reliance-jio-mart': 'JioMart logo.svg',
  // No usable SVG found on Commons as of 2026-12-12 — colour fallback only.
  swiggy: null,
  bigbasket: null,
  'razer-gold': null,
  bgmi: null,
  'free-fire': null,
  pvr: null,
  'ott-play': null,
  mamaearth: null,
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Commons answers a burst of back-to-back requests with 429s; a couple of
// retries with backoff is enough to ride that out for a script that is run
// once, by a human, rather than something that needs to be robust under load.
async function fetchSvg(fileTitle, attempt = 1) {
  const url = `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(fileTitle)}`;
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'FundFusion-brand-asset-fetch/1.0 (one-time build script)',
    },
  });
  if (response.status === 429 && attempt < 4) {
    await sleep(attempt * 3000);
    return fetchSvg(fileTitle, attempt + 1);
  }
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const body = await response.text();
  const trimmed = body.trimStart();
  if (!trimmed.startsWith('<?xml') && !trimmed.startsWith('<svg')) {
    throw new Error('response body was not an SVG document');
  }
  return body;
}

async function main() {
  await mkdir(PUBLIC_BRANDS_DIR, { recursive: true });

  const generated = {};
  let fetched = 0;
  let fellBack = 0;

  for (const [keyword, fileTitle] of Object.entries(SOURCES)) {
    const colour = PALETTE[hashKeyword(keyword) % PALETTE.length];

    if (!fileTitle) {
      generated[keyword] = { logo: null, colour };
      fellBack += 1;
      continue;
    }

    await sleep(500);
    try {
      const svg = await fetchSvg(fileTitle);
      await writeFile(join(PUBLIC_BRANDS_DIR, `${keyword}.svg`), svg, 'utf8');
      generated[keyword] = { logo: `/brands/${keyword}.svg`, colour };
      fetched += 1;
    } catch (error) {
      console.warn(
        `[fetch-brand-assets] could not fetch "${keyword}" (${fileTitle}): ${error.message}. Falling back to colour.`,
      );
      generated[keyword] = { logo: null, colour };
      fellBack += 1;
    }
  }

  await writeFile(
    GENERATED_JSON_PATH,
    `${JSON.stringify(generated, null, 2)}\n`,
    'utf8',
  );

  console.log(
    `[fetch-brand-assets] ${fetched} logo(s) fetched, ${fellBack} on the colour fallback, ${Object.keys(generated).length} total.`,
  );
}

main();
