const FRONTEND_ORIGIN = "https://tools.qiutao20.online";
const REPO_API = "https://api.github.com/repos/qiutao20/private_data";
const PLAN_FILE = REPO_API + "/contents/weekly-planner-data.json";
const BRANCH = "main";
const SESSION_SECONDS = 8 * 60 * 60;
const COOKIE = "__Host-daily_session";
const encoder = new TextEncoder();
const hex = (bytes) => Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
const hash = async (value) => hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));

function json(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

function error(status, message) {
  return json({ message }, status);
}

function sessionCookie(value, age) {
  return `${COOKIE}=${value}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Strict`;
}

function sessionId(request) {
  const match = request.headers.get("Cookie")?.match(/(?:^|;\s*)__Host-daily_session=([a-f0-9]{64})(?:;|$)/);
  return match?.[1] || "";
}

async function passwordMatches(submitted, configured) {
  if (typeof submitted !== "string" || submitted.length > 256) return false;
  const expected = await crypto.subtle.digest("SHA-256", encoder.encode(configured));
  const actual = await crypto.subtle.digest("SHA-256", encoder.encode(submitted));
  return crypto.subtle.timingSafeEqual(expected, actual);
}

export class PlannerAuth {
  constructor(ctx, env) {
    this.sql = ctx.storage.sql;
    this.password = env.PLANNER_PASSWORD;
    this.sql.exec("CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, expires INTEGER NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS attempts (bucket TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL)");
  }

  hashSession(id) {
    return hash(this.password + "\0" + id);
  }

  async fetch(request) {
    const now = Math.floor(Date.now() / 1000);
    const route = new URL(request.url).pathname;
    const id = sessionId(request);
    if (route === "/session" && request.method === "GET") {
      const active = id && this.sql.exec("SELECT 1 FROM sessions WHERE id = ? AND expires > ?", await this.hashSession(id), now).toArray().length;
      return json({ authenticated: Boolean(active) });
    }
    if (route === "/logout") {
      if (id) this.sql.exec("DELETE FROM sessions WHERE id = ?", await this.hashSession(id));
      return json({ authenticated: false }, 200, { "Set-Cookie": sessionCookie("", 0) });
    }

    if (!this.password) {
      return error(503, "登录服务尚未配置。");
    }
    if (this.password.length < 8 || this.password.length > 256) {
      return error(503, "生产环境的同步口令须为 8 至 256 字符。");
    }
    const ip = request.headers.get("CF-Connecting-IP") || "local";
    const ipBucket = `ip:${ip}`;
    this.sql.exec("DELETE FROM attempts WHERE expires <= ?", now);
    const count = (bucket) => this.sql.exec("SELECT count FROM attempts WHERE bucket = ?", bucket).toArray()[0]?.count || 0;
    if (count(ipBucket) >= 5 || count("all") >= 30) {
      return json({ message: "尝试次数过多，请稍后再试。" }, 429, { "Retry-After": "300" });
    }
    for (const bucket of [ipBucket, "all"]) {
      this.sql.exec("INSERT INTO attempts VALUES (?, 1, ?) ON CONFLICT(bucket) DO UPDATE SET count = count + 1", bucket, now + 300);
    }

    const input = await request.json().catch(() => null);
    if (!await passwordMatches(input?.password, this.password)) return error(401, "口令不正确。");
    const newId = hex(crypto.getRandomValues(new Uint8Array(32)));
    if (id) this.sql.exec("DELETE FROM sessions WHERE id = ?", await this.hashSession(id));
    this.sql.exec("DELETE FROM sessions WHERE expires <= ?", now);
    this.sql.exec("INSERT INTO sessions VALUES (?, ?)", await this.hashSession(newId), now + SESSION_SECONDS);
    return json({ authenticated: true }, 200, { "Set-Cookie": sessionCookie(newId, SESSION_SECONDS) });
  }
}

function githubFetch(url, token, options = {}) {
  return fetch(url, {
    ...options,
    // Inspect redirects without forwarding the GitHub token to another host.
    redirect: "manual",
    signal: AbortSignal.timeout(25000),
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "daily-program-sync",
      ...options.headers,
    },
  });
}

function githubFailure(response) {
  const status = response.status;
  const retryable = [408, 429, 500, 502, 503, 504].includes(status)
    || (status === 403 && (response.headers.has("Retry-After") || response.headers.get("X-RateLimit-Remaining") === "0"));
  console.warn("planner-github-response", { status, retryable });
  return error(retryable ? 503 : 502, `GitHub ${status}：请检查同步服务和仓库权限。`);
}

async function fetchPlan(token) {
  const response = await githubFetch(`${PLAN_FILE}?ref=${BRANCH}`, token);
  if (response.status === 404) return error(404, "远端计划文件不存在或无法访问。");
  if (!response.ok) return githubFailure(response);
  const file = await response.json();
  if (file.type !== "file" || !/^[a-f0-9]{40}$/i.test(file.sha)) return error(502, "GitHub 返回的计划文件无效。");
  let content = file.content;
  if (!content) {
    const blob = await githubFetch(`${REPO_API}/git/blobs/${file.sha}`, token);
    if (!blob.ok) return githubFailure(blob);
    content = (await blob.json()).content;
  }
  if (typeof content !== "string" || !content) return error(502, "GitHub 返回的计划文件为空。");
  return json({ content, sha: file.sha });
}

async function savePlan(request, token) {
  const input = await request.json().catch(() => null);
  if (typeof input?.content !== "string" || !input.content
    || (input.sha !== undefined && (typeof input.sha !== "string" || (input.sha && !/^[a-f0-9]{40}$/i.test(input.sha))))) {
    return error(400, "计划内容或版本无效。");
  }
  const body = { content: input.content, branch: BRANCH, message: "Update cycle planner" };
  if (input.sha) body.sha = input.sha;
  const response = await githubFetch(PLAN_FILE, token, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (response.status === 409 || response.status === 422) {
    return error(409, "GitHub 422：远端计划已变更，或 GitHub 拒绝此次更新。");
  }
  if (!response.ok) return githubFailure(response);
  const result = await response.json();
  return json({ content: { sha: result.content.sha } });
}

export default {
  async fetch(request, env) {
    if (request.headers.get("Origin") !== FRONTEND_ORIGIN) return error(403, "来源不受信任。");
    const headers = {
      "Access-Control-Allow-Origin": FRONTEND_ORIGIN,
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Cache-Control": "no-store",
      "Vary": "Origin",
    };
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    const path = new URL(request.url).pathname;
    const auth = env.AUTH.getByName("daily-program");
    let result;
    let stage = "session";
    try {
      if ((path === "/session" && ["GET", "POST"].includes(request.method)) || (path === "/logout" && request.method === "POST")) {
        result = await auth.fetch(request);
      } else if (path === "/plan" && ["GET", "PUT"].includes(request.method)) {
        const session = await auth.fetch("https://auth.internal/session", { headers: { Cookie: request.headers.get("Cookie") || "" } });
        if (!(await session.json()).authenticated) result = error(401, "请先登录或重新登录。");
        else if (!env.GITHUB_TOKEN) result = error(503, "GitHub 同步服务尚未配置。");
        else {
          stage = request.method === "GET" ? "github-read" : "github-write";
          result = request.method === "GET" ? await fetchPlan(env.GITHUB_TOKEN) : await savePlan(request, env.GITHUB_TOKEN);
        }
      } else {
        result = error(404, "接口不存在。");
      }
    } catch (failure) {
      const kind = ["TypeError", "SyntaxError", "TimeoutError", "AbortError"].includes(failure?.name) ? failure.name : "Error";
      console.warn("planner-sync-exception", { stage, kind });
      result = error(503, stage === "session" ? "同步服务暂时无法验证会话。" : "同步服务暂时无法读取 GitHub 响应。");
    }
    const response = new Response(result.body, { status: result.status, headers: result.headers });
    for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
    return response;
  },
};
