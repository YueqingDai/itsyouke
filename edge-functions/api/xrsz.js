const COOKIE_NAME = "__Host-xrsz_session";
const DATA_KEY = "xrsz_data";
const SESSION_SECONDS = 60 * 60 * 24 * 30;
const encoder = new TextEncoder();

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=UTF-8",
      "Cache-Control": "no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}

function configuration(context) {
  const username = context.env?.XRSZ_USERNAME;
  const password = context.env?.XRSZ_PASSWORD;
  const sessionSecret = context.env?.XRSZ_SESSION_SECRET;
  if (!username || !password || !sessionSecret) {
    throw new Error("XRSZ_NOT_CONFIGURED");
  }
  if (typeof XRSZ_KV === "undefined") {
    throw new Error("XRSZ_KV_NOT_BOUND");
  }
  return { username, password, sessionSecret, kv: XRSZ_KV };
}

function emptyData() {
  return {
    version: 1,
    revision: 0,
    updatedAt: new Date().toISOString(),
    products: [],
    orders: [],
  };
}

async function readData(kv) {
  const stored = await kv.get(DATA_KEY, { type: "json" });
  if (!stored || typeof stored !== "object") return emptyData();
  return {
    ...emptyData(),
    ...stored,
    revision: Number(stored.revision) || 0,
    products: Array.isArray(stored.products) ? stored.products : [],
    orders: Array.isArray(stored.orders) ? stored.orders : [],
  };
}

function parseCookies(request) {
  const result = {};
  const cookie = request.headers.get("Cookie") || "";
  cookie.split(";").forEach((part) => {
    const separator = part.indexOf("=");
    if (separator < 0) return;
    result[part.slice(0, separator).trim()] = part.slice(separator + 1).trim();
  });
  return result;
}

function bytesToHex(buffer) {
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function sign(secret, value) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return bytesToHex(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
}

function safeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string" || left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

async function createSession(username, secret) {
  const expires = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  const payload = `${encodeURIComponent(username)}.${expires}`;
  return `${payload}.${await sign(secret, payload)}`;
}

async function sessionUser(request, secret) {
  const token = parseCookies(request)[COOKIE_NAME];
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [encodedUsername, expires, signature] = parts;
  if (!/^\d+$/.test(expires) || Number(expires) <= Math.floor(Date.now() / 1000)) return null;
  const payload = `${encodedUsername}.${expires}`;
  const expected = await sign(secret, payload);
  if (!safeEqual(signature, expected)) return null;
  try { return decodeURIComponent(encodedUsername); } catch { return null; }
}

function sameOrigin(request) {
  const origin = request.headers.get("Origin");
  if (!origin) return true;
  return origin === new URL(request.url).origin;
}

function validateData(data) {
  if (!data || typeof data !== "object") return false;
  if (!Array.isArray(data.products) || !Array.isArray(data.orders)) return false;
  if (data.products.length > 1000 || data.orders.length > 20000) return false;
  const serialized = JSON.stringify(data);
  return serialized.length <= 900000;
}

async function requireUser(context) {
  const config = configuration(context);
  const user = await sessionUser(context.request, config.sessionSecret);
  if (!user || user !== config.username) return { response: json({ error: "登录已失效，请重新登录。" }, 401) };
  return { config, user };
}

function handleError(error) {
  if (error?.message === "XRSZ_NOT_CONFIGURED") {
    return json({ error: "经营账本尚未配置账号，请在 EdgeOne 添加环境变量。" }, 503);
  }
  if (error?.message === "XRSZ_KV_NOT_BOUND") {
    return json({ error: "经营账本尚未绑定 KV 存储。" }, 503);
  }
  return json({ error: "服务暂时不可用，请稍后重试。" }, 500);
}

export async function onRequestGet(context) {
  try {
    const auth = await requireUser(context);
    if (auth.response) return auth.response;
    return json({ data: await readData(auth.config.kv) });
  } catch (error) {
    return handleError(error);
  }
}

export async function onRequestPost(context) {
  try {
    if (!sameOrigin(context.request)) return json({ error: "请求来源无效。" }, 403);
    const config = configuration(context);
    const body = await context.request.json();
    if (body?.username !== config.username || body?.password !== config.password) {
      return json({ error: "账号或密码不正确。" }, 401);
    }
    const token = await createSession(config.username, config.sessionSecret);
    return json(
      { data: await readData(config.kv) },
      200,
      { "Set-Cookie": `${COOKIE_NAME}=${token}; Max-Age=${SESSION_SECONDS}; Path=/; HttpOnly; Secure; SameSite=Strict` }
    );
  } catch (error) {
    if (error instanceof SyntaxError) return json({ error: "登录信息格式不正确。" }, 400);
    return handleError(error);
  }
}

export async function onRequestPut(context) {
  try {
    if (!sameOrigin(context.request)) return json({ error: "请求来源无效。" }, 403);
    const auth = await requireUser(context);
    if (auth.response) return auth.response;
    const body = await context.request.json();
    if (!validateData(body?.data)) return json({ error: "数据格式不正确或记录数量过多。" }, 400);
    const current = await readData(auth.config.kv);
    const clientRevision = Number(body.revision) || 0;
    if (clientRevision !== current.revision) {
      return json({ error: "其他设备已经更新了数据。", data: current }, 409);
    }
    const next = {
      ...body.data,
      version: 1,
      revision: current.revision + 1,
      updatedAt: new Date().toISOString(),
    };
    await auth.config.kv.put(DATA_KEY, JSON.stringify(next));
    return json({ revision: next.revision, updatedAt: next.updatedAt });
  } catch (error) {
    if (error instanceof SyntaxError) return json({ error: "提交的数据不是有效的 JSON。" }, 400);
    return handleError(error);
  }
}

export async function onRequestDelete(context) {
  try {
    if (!sameOrigin(context.request)) return json({ error: "请求来源无效。" }, 403);
    return json(
      { ok: true },
      200,
      { "Set-Cookie": `${COOKIE_NAME}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Strict` }
    );
  } catch (error) {
    return handleError(error);
  }
}
