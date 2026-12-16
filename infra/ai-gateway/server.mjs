// ALLORA AI gateway: one OpenAI-compatible endpoint in front of several free LLM routers.
//
// Every request goes to the first healthy upstream. When an upstream answers 429, 5xx, 401/403,
// times out, or cannot be reached, the gateway puts it on a cooldown and replays the same request
// on the next one, so the agent keeps working when one router (or every provider behind it) runs
// dry or crashes. Once an upstream starts answering, its response streams straight through.
//
// No dependencies: Node 22+ only. Configure with AI_GATEWAY_UPSTREAMS (JSON array) or the
// defaults below, which match infra/compose/docker-compose.free-model.yml.
import http from "node:http";

const PORT = Number(process.env.AI_GATEWAY_PORT || 4100);
const API_KEY = process.env.AI_GATEWAY_API_KEY || "";
const FIRST_BYTE_TIMEOUT_MS = Number(process.env.AI_GATEWAY_FIRST_BYTE_TIMEOUT_MS || 45_000);
const COOLDOWN_MS = Number(process.env.AI_GATEWAY_COOLDOWN_MS || 60_000);
const MAX_BODY_BYTES = 32 * 1024 * 1024;
const PUBLIC_MODEL = process.env.AI_GATEWAY_MODEL || "auto:coding";

const DEFAULT_UPSTREAMS = [
  // nejib1/Free-LLM router (~30 providers)
  { name: "free-llm", url: "http://free-llm:4000/v1", keyEnv: "FREE_LLM_API_KEY", model: "auto:coding" },
  // Devansh-365/freellm gateway (Groq, Gemini, NVIDIA NIM, Cloudflare, OpenRouter, ...)
  { name: "freellm", url: "http://freellm:3000/v1", keyEnv: "FREELLM_API_KEY", model: "free-smart" },
  // kaiser-data/free-llm-proxy-router (Go, ~25 providers)
  { name: "llm-proxy", url: "http://llm-proxy:8080/v1", keyEnv: "PROXY_AUTH_TOKEN", model: "coding" },
];

function loadUpstreams() {
  const raw = process.env.AI_GATEWAY_UPSTREAMS?.trim();
  const list = raw ? JSON.parse(raw) : DEFAULT_UPSTREAMS;
  return list
    .filter((u) => u && u.url)
    .map((u) => ({
      name: u.name || u.url,
      url: u.url.replace(/\/+$/, ""),
      key: u.key || (u.keyEnv ? process.env[u.keyEnv] : "") || "",
      model: u.model || "",
      cooldownUntil: 0,
      failures: 0,
      served: 0,
    }));
}

const upstreams = loadUpstreams();

function log(msg, extra = {}) {
  console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...extra }));
}

function retryable(status) {
  return status === 429 || status === 401 || status === 403 || status === 408 || status >= 500;
}

function orderedUpstreams() {
  const now = Date.now();
  const ready = upstreams.filter((u) => u.cooldownUntil <= now);
  // When every upstream is cooling down, still try them all, soonest first, rather than fail.
  const cooling = upstreams
    .filter((u) => u.cooldownUntil > now)
    .sort((a, b) => a.cooldownUntil - b.cooldownUntil);
  return [...ready, ...cooling];
}

function coolDown(u, reason, retryAfterSeconds) {
  u.failures += 1;
  const backoff = Math.min(COOLDOWN_MS * 2 ** Math.min(u.failures - 1, 4), 15 * 60_000);
  const hinted = Number(retryAfterSeconds) > 0 ? Number(retryAfterSeconds) * 1000 : 0;
  u.cooldownUntil = Date.now() + Math.max(backoff, hinted);
  log("upstream cooling down", { upstream: u.name, reason, ms: u.cooldownUntil - Date.now() });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("Request body too large"), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

// OpenAI-only request fields some free routers reject as unknown keys (400 "Unrecognized key").
const OPENAI_ONLY_FIELDS = ["store"];

function rewriteModel(body, contentType, model) {
  if (!body.length || !contentType?.includes("application/json")) return body;
  try {
    const json = JSON.parse(body.toString("utf8"));
    if (json && typeof json === "object") {
      let changed = false;
      for (const field of OPENAI_ONLY_FIELDS) {
        if (field in json) {
          delete json[field];
          changed = true;
        }
      }
      if (model && "model" in json) {
        json.model = model;
        changed = true;
      }
      return changed ? Buffer.from(JSON.stringify(json)) : body;
    }
  } catch {
    /* not JSON: send as is */
  }
  return body;
}

function sendJson(res, status, payload) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(payload));
}

async function proxy(req, res, path, body) {
  const errors = [];
  for (const u of orderedUpstreams()) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FIRST_BYTE_TIMEOUT_MS);
    try {
      const headers = { "content-type": req.headers["content-type"] || "application/json" };
      if (req.headers.accept) headers.accept = req.headers.accept;
      if (u.key) headers.authorization = `Bearer ${u.key}`;
      const upstreamRes = await fetch(u.url + path, {
        method: req.method,
        headers,
        body: req.method === "GET" || req.method === "HEAD" ? undefined : rewriteModel(body, headers["content-type"], u.model),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (retryable(upstreamRes.status)) {
        const text = await upstreamRes.text().catch(() => "");
        coolDown(u, `HTTP ${upstreamRes.status}`, upstreamRes.headers.get("retry-after"));
        errors.push({ upstream: u.name, status: upstreamRes.status, body: text.slice(0, 300) });
        continue;
      }
      u.failures = 0;
      u.served += 1;
      const outHeaders = { "x-allora-upstream": u.name };
      for (const h of ["content-type", "cache-control"]) {
        const v = upstreamRes.headers.get(h);
        if (v) outHeaders[h] = v;
      }
      res.writeHead(upstreamRes.status, outHeaders);
      if (!upstreamRes.body) return res.end();
      for await (const chunk of upstreamRes.body) res.write(chunk);
      return res.end();
    } catch (err) {
      clearTimeout(timer);
      if (res.headersSent) {
        // Mid-stream failure: nothing can be replayed once bytes reached the client.
        log("stream broke after first byte", { upstream: u.name, error: String(err) });
        return res.end();
      }
      coolDown(u, err.name === "AbortError" ? "timeout" : String(err.cause?.code || err.message));
      errors.push({ upstream: u.name, error: String(err.cause?.code || err.message) });
    }
  }
  log("all upstreams failed", { errors });
  sendJson(res, 503, {
    error: { message: "All free AI providers are busy right now. Please try again in a minute.", type: "upstreams_unavailable", details: errors },
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://gateway");
    if (url.pathname === "/health" || url.pathname === "/healthz") {
      const now = Date.now();
      return sendJson(res, 200, {
        ok: true,
        upstreams: upstreams.map((u) => ({ name: u.name, coolingDownMs: Math.max(0, u.cooldownUntil - now), served: u.served })),
      });
    }
    if (API_KEY && req.headers.authorization !== `Bearer ${API_KEY}`)
      return sendJson(res, 401, { error: { message: "Invalid API key" } });
    if (url.pathname === "/v1/models" && req.method === "GET") {
      return sendJson(res, 200, { object: "list", data: [{ id: PUBLIC_MODEL, object: "model", owned_by: "allora" }] });
    }
    if (!url.pathname.startsWith("/v1/")) return sendJson(res, 404, { error: { message: "Not found" } });
    const body = await readBody(req);
    await proxy(req, res, url.pathname.slice(3) + url.search, body);
  } catch (err) {
    if (!res.headersSent) sendJson(res, err.status || 500, { error: { message: String(err.message || err) } });
    else res.end();
  }
});

server.listen(PORT, "0.0.0.0", () => log("ALLORA AI gateway listening", { port: PORT, upstreams: upstreams.map((u) => u.name) }));
