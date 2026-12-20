import { fileURLToPath } from "node:url";

import { isHomeLanding } from "../../src/modules/enrichment/home-landing";
import { fetchProductPage } from "../../src/modules/enrichment/fetch-page";
import { runLadder } from "../../src/modules/enrichment/ladder";
import { Uncounted } from "../../src/modules/ops/limits";
import { messageOf } from "../arms/record";
import { secret } from "../secrets";
import { appendRecord } from "./records";

/**
 * The four brands the match set does not cover (Lululemon, Nike, Adidas,
 * The North Face): their sites refused the set's fetches. One public
 * product page each, read once through production's fetch path,
 * `fetchProductPage` with the Firecrawl key as its proxy (a direct fetch
 * first, the proxy on a refusal), then `runLadder`.
 *
 * **From a laptop, not a Worker**: the direct fetch leaves from a home
 * address, which a shop may treat better than Cloudflare's ranges, so a
 * direct success here is an upper bound on production's. The proxy leg is
 * the same as production's.
 *
 * One attempt each; nothing is cached or retried. `npx tsx
 * eval/match/four-brands.ts`.
 */

const PAGES = [
  {
    brand: "Lululemon",
    url: "https://shop.lululemon.com/p/men-shorts/Pace-Breaker-Short-NF-7-Lined-Update/_/prod11400110",
  },
  {
    brand: "Nike",
    url: "https://www.nike.com/t/stride-mens-dri-fit-7-brief-lined-running-shorts-RYSit3Ue/IF2046-430",
  },
  {
    brand: "Adidas",
    url: "https://www.adidas.com/us/own-the-run-tee/JN1715.html",
  },
  {
    brand: "The North Face",
    url: "https://www.thenorthface.com/en-us/p/mens/mens-bottoms/mens-shorts-224220/mens-lightrange-sunriser-2-in-1-5-shorts-NF0A8BBR",
  },
];

/**
The platform's fetch, noting each response's status and where it was sent.
*/
function noting(hops: string[]): typeof fetch {
  return async (input, init) => {
    const target = input instanceof Request ? input.url : String(input);
    const response = await fetch(input, init);
    const where = target.includes("api.firecrawl.dev") ? "proxy" : "direct";
    hops.push(`${where} ${String(response.status)}`);
    return response;
  };
}

async function main(): Promise<void> {
  const proxyApiKey = secret("FIRECRAWL_API_KEY");
  for (const page of PAGES) {
    const hops: string[] = [];
    let proxyCalls = 0;
    const started = performance.now();
    try {
      // The owner's own machine and key: counted here, not in `rate_limits`.
      const fetched = await fetchProductPage(
        page.url,
        new Uncounted("owner only"),
        {
          proxyApiKey,
          claimProxy: () => {
            proxyCalls += 1;
            return Promise.resolve(new Uncounted("owner only"));
          },
          fetchImpl: noting(hops),
        },
      );
      const { extracted, rung } = runLadder(
        new URL(fetched.finalUrl),
        fetched.html,
      );
      const record = {
        ...page,
        outcome: "ok",
        via: fetched.via,
        hops,
        proxyCalls,
        finalUrl: fetched.finalUrl,
        isHomeLanding: isHomeLanding(fetched.finalUrl),
        bytes: fetched.html.length,
        rung,
        name: extracted.name,
        brandRead: extracted.brand,
        codes: extracted.codes?.length ?? 0,
        ms: Math.round(performance.now() - started),
      };
      appendRecord("four-brands", record);
      console.log(JSON.stringify(record));
    } catch (error: unknown) {
      const record = {
        ...page,
        outcome: "failed",
        error: messageOf(error),
        hops,
        proxyCalls,
        ms: Math.round(performance.now() - started),
      };
      appendRecord("four-brands", record);
      console.log(JSON.stringify(record));
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
