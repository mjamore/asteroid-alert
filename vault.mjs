import { get as httpGet } from "node:http";
import { get as httpsGet } from "node:https";
import { z } from "zod";

const secretSchema = z.object({
  data: z.object({ data: z.object({ NASA_API_KEY: z.string().trim().min(1) }) }),
});
const credentialPath = "/v1/kv/data/asteroid-alert/dev";
const staleWindowMs = 15 * 60_000;

function fetchKey({ address, tlsName, token }) {
  const url = new URL(credentialPath, address);
  const get = url.protocol === "https:" ? httpsGet : httpGet;
  return new Promise((resolve, reject) => {
    const request = get(url, {
      servername: tlsName,
      rejectUnauthorized: true,
      headers: { "X-Vault-Token": token },
      signal: AbortSignal.timeout(5_000),
    }, async (response) => {
      if (response.statusCode !== 200) {
        response.resume();
        return resolve({ status: response.statusCode });
      }
      try {
        let body = "";
        for await (const chunk of response) {
          body += chunk;
          if (body.length > 64_000) throw new Error();
        }
        resolve({ key: secretSchema.parse(JSON.parse(body)).data.data.NASA_API_KEY });
      } catch {
        reject(new Error("Invalid Vault response"));
      }
    });
    request.on("error", reject);
  });
}

export function startVaultRead(input = process.stdin) {
  let key;
  let rejectedKey;
  let validUntil = 0;
  let unavailable = false;

  async function watch() {
    let frame = "";
    for await (const chunk of input) {
      frame += chunk;
      if (frame.length > 8192) throw new Error();
    }
    const session = JSON.parse(frame);
    if (!session.token || !Number.isFinite(session.expiresAt)) throw new Error();
    let retryDelay = 1000;

    async function refresh() {
      if (Date.now() >= session.expiresAt) {
        key = undefined;
        return;
      }
      try {
        const result = await fetchKey(session);
        if (result.key) {
          key = result.key === rejectedKey ? undefined : result.key;
          if (key) rejectedKey = undefined;
          validUntil = Math.min(Date.now() + staleWindowMs, session.expiresAt);
          if (unavailable) console.info("Vault read recovered");
          unavailable = false;
          retryDelay = 1000;
          schedule(60_000);
          return;
        }
        if ([401, 403, 404].includes(result.status)) key = undefined;
      } catch {
        // A temporary outage may use the last valid key until validUntil.
      }
      if (!unavailable) console.warn("Vault read unavailable");
      unavailable = true;
      schedule(retryDelay * (0.8 + Math.random() * 0.4));
      retryDelay = Math.min(retryDelay * 2, 30_000);
    }

    function schedule(delay) {
      const remaining = session.expiresAt - Date.now();
      setTimeout(refresh, Math.max(0, Math.min(delay, remaining))).unref();
    }

    await refresh();
  }

  watch().catch(() => console.warn("Vault session unavailable"));
  return {
    getKey: () => Date.now() < validUntil ? key : undefined,
    rejectKey: (value) => {
      if (key !== value) return;
      rejectedKey = value;
      key = undefined;
    },
  };
}
