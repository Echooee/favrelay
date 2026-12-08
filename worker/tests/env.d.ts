/// <reference types="@cloudflare/vitest-pool-workers/types" />
/// <reference types="@cloudflare/workers-types" />

import type { D1Migration } from "@cloudflare/vitest-pool-workers";
import type { Env } from "../src/config";

declare global {
  namespace Cloudflare {
    interface Env extends Record<string, unknown> {
      DB: D1Database;
      ASSETS?: Fetcher;
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}

export type WorkerTestEnv = Env & { TEST_MIGRATIONS: D1Migration[] };
