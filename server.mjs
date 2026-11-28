import { createServer as createHttpServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer as createViteServer } from "vite";
import { z } from "zod";
import { startVaultRead } from "./vault.mjs";

const NASA_FEED_URL = "https://api.nasa.gov/neo/rest/v1/feed/today";
const NASA_LOOKUP_URL = "https://api.nasa.gov/neo/rest/v1/neo/3126183";
const root = fileURLToPath(new URL(".", import.meta.url));
const distRoot = resolve(root, "dist");
const mode = process.env.NODE_ENV === "production" ? "production" : "development";
const isProduction = mode === "production";
const keySchema = z.string().trim().min(1);
// Laptop development: a short-lived app token on stdin (vault.mjs). Production on pi-ws: the
// asteroid-alert-prod workload identity, a client certificate that systemd imports from
// /etc/credstore (system-config's shared Vault client). Either way the key stays in memory.
const vault = isProduction ? productionVault() : startVaultRead();

function productionVault() {
  const require = createRequire(import.meta.url);
  const { startWorkloadSecrets } = require("/usr/local/lib/houston-vault/vault-workload.js");
  const secrets = startWorkloadSecrets({
    role: "asteroid-alert-prod",
    path: "asteroid-alert/prod",
    required: ["NASA_API_KEY"],
  });
  return {
    getKey: () => keySchema.safeParse(secrets.read("NASA_API_KEY")).data,
    rejectKey: (key) => secrets.reject("NASA_API_KEY", key),
  };
}

function buildNasaUrl(baseUrl, key, params = {}) {
  const url = new URL(baseUrl);
  url.searchParams.set("api_key", key);
  Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value));
  return url;
}

async function readNasaResponse(response, key) {
  // NASA echoes the request key in its response links.
  return JSON.parse(await response.text(), (_, value) => (
    typeof value === "string" ? value.replaceAll(key, "[redacted]") : value
  ));
}

async function fetchNasaData(key) {
  const [feedResponse, lookupResponse] = await Promise.all([
    fetch(buildNasaUrl(NASA_FEED_URL, key, { detailed: "true" })),
    fetch(buildNasaUrl(NASA_LOOKUP_URL, key)),
  ]);
  if (!feedResponse.ok || !lookupResponse.ok) {
    if ([feedResponse.status, lookupResponse.status].some((status) => [401, 403].includes(status))) {
      vault.rejectKey(key);
    }
    throw new Error("NASA API request failed");
  }
  const [feed, lookup] = await Promise.all([readNasaResponse(feedResponse, key), readNasaResponse(lookupResponse, key)]);
  return { feed, lookup };
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(payload));
}

async function serveStatic(request, response) {
  const requestUrl = new URL(request.url, "http://localhost");
  const pathname = requestUrl.pathname === "/" ? "/index.html" : requestUrl.pathname;
  const filePath = join(distRoot, pathname);
  const contentTypes = {
    ".css": "text/css",
    ".html": "text/html",
    ".js": "text/javascript",
    ".jpg": "image/jpeg",
    ".png": "image/png",
  };

  try {
    const body = await readFile(filePath);
    response.writeHead(200, { "Content-Type": contentTypes[extname(filePath)] || "application/octet-stream" });
    response.end(body);
  } catch {
    const body = await readFile(join(distRoot, "index.html"));
    response.writeHead(200, { "Content-Type": "text/html" });
    response.end(body);
  }
}

const vite = isProduction
  ? null
  : await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
      envFile: false,
    });

const server = createHttpServer(async (request, response) => {
  if (request.url === "/readyz") {
    const ready = Boolean(vault.getKey());
    sendJson(response, ready ? 200 : 503, { ready });
    return;
  }
  if (request.url?.startsWith("/api/neo-data")) {
    const key = vault.getKey();
    if (!key) {
      sendJson(response, 503, { error: "NASA data unavailable" });
      return;
    }
    try {
      sendJson(response, 200, await fetchNasaData(key));
    } catch {
      console.warn("NASA data unavailable");
      sendJson(response, 502, { error: "NASA data unavailable" });
    }
    return;
  }

  if (vite) {
    vite.middlewares(request, response);
    return;
  }

  await serveStatic(request, response);
});

const port = Number(process.env.PORT || 5173);
const host = process.env.HOST || "127.0.0.1";
server.listen(port, host, () => {
  console.log(`Asteroid Alert server listening on http://${host}:${port}`);
});
