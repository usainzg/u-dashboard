/* Browser client for Suunto's MCP server: sign-in with OAuth (PKCE, no secret), then read-only tool calls.
   Tokens and cached runs stay in this browser. */
const Suunto = (() => {
  const BASE = "https://mcp.suunto.com", MCP = BASE + "/open/mcp";
  const TOOLS = new Set(["list_user_workouts", "get_workout_detail_v2", "get_current_user_profile", "get_sleep_summary", "get_recovery_summary"]);
  const HOME = location.origin + location.pathname.replace(/index\.html$/, "");
  const K = "u-dashboard:", CACHE = "u-dashboard-data";
  const load = k => { try { return JSON.parse(localStorage.getItem(K + k)); } catch { return null; } };
  const save = (k, v) => localStorage.setItem(K + k, JSON.stringify(v));
  const drop = k => localStorage.removeItem(K + k);
  const err = (code, message, extra) => Object.assign(new Error(message || code), { code }, extra);
  const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const random = () => b64(crypto.getRandomValues(new Uint8Array(32)));

  async function http(url, init) {
    try { return await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(45000), ...init }); }
    catch { throw navigator.onLine === false ? err("offline") : err("server_unavailable", "No answer from Suunto", { retryable: true }); }
  }

  async function register() {
    const known = load("client");
    if (known?.redirect === HOME) return known.id;
    const r = await http(BASE + "/mcp/oauth2/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
      client_name: "Run dashboard", redirect_uris: [HOME], grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"], token_endpoint_auth_method: "none", scope: "mcp:tools" }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.client_id) throw err("sign_in", `Suunto refused to register this app (${j.error_description || j.error || r.status}).`);
    save("client", { id: j.client_id, redirect: HOME });
    return j.client_id;
  }

  async function connect() {
    const id = await register(), verifier = random(), state = random();
    const challenge = b64(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
    sessionStorage.setItem(K + "login", JSON.stringify({ verifier, state }));
    location.assign(BASE + "/oauth2/authorize?" + new URLSearchParams({ response_type: "code", client_id: id, redirect_uri: HOME, scope: "mcp:tools", state, code_challenge: challenge, code_challenge_method: "S256", resource: MCP }));
  }

  async function token(params) {
    const r = await http(BASE + "/oauth2/token", { method: "POST", body: new URLSearchParams({ client_id: load("client")?.id || "", ...params }) });
    const j = await r.json().catch(() => ({}));
    if (r.status >= 500) throw err("server_unavailable", "Suunto's sign-in is not answering", { retryable: true });
    if (!r.ok || !j.access_token) throw err("sign_in", `Suunto sign-in failed (${j.error_description || j.error || r.status}).`);
    save("token", { access: j.access_token, refresh: j.refresh_token || params.refresh_token || null, until: Date.now() + ((j.expires_in || 3600) - 60) * 1000 });
  }

  /* Call once at start: completes a sign-in if Suunto has just sent the user back. */
  async function finish() {
    const q = new URLSearchParams(location.search);
    if (!q.has("code") && !q.has("error")) return;
    let login = null;
    try { login = JSON.parse(sessionStorage.getItem(K + "login")); } catch {}
    sessionStorage.removeItem(K + "login");
    history.replaceState(null, "", HOME);
    if (!login || q.get("state") !== login.state) throw err("sign_in", "That sign-in link has expired. Press Connect to try again.");
    if (q.has("error")) {
      if (q.get("error") === "invalid_client") drop("client");
      throw err("sign_in", q.get("error") === "access_denied" ? "Suunto access was not allowed." : `Suunto sign-in failed (${q.get("error")}).`);
    }
    await clearData();
    await token({ grant_type: "authorization_code", code: q.get("code"), redirect_uri: HOME, code_verifier: login.verifier, resource: MCP });
  }

  let renewing = null;
  async function access(force) {
    const t = load("token");
    if (!t) throw err("signed_out");
    if (!force && t.until > Date.now()) return t.access;
    if (!t.refresh) { drop("token"); throw err("signed_out"); }
    renewing ??= token({ grant_type: "refresh_token", refresh_token: t.refresh })
      .catch(e => { if (e.code !== "sign_in") throw e; drop("token"); throw err("signed_out"); }).finally(() => { renewing = null; });
    await renewing;
    return load("token").access;
  }

  let session = null, version = "2025-06-18", nextId = 1, ready = null;
  async function post(message, retried) {
    const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: "Bearer " + await access(retried) };
    if (message.method !== "initialize") headers["MCP-Protocol-Version"] = version;
    if (session) headers["Mcp-Session-Id"] = session;
    const r = await http(MCP, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", ...message }) });
    if (r.status === 401) { if (!retried) return post(message, true); drop("token"); throw err("signed_out"); }
    if (r.status === 404 && session) { session = null; ready = null; throw err("server_unavailable", "Session ended", { retryable: true }); }
    if (r.status === 429 || r.status >= 500) throw err("server_unavailable", "Suunto is busy", { retryable: true });
    if (!r.ok) throw err("upstream_error", `Suunto answered with status ${r.status}`);
    session = r.headers.get("mcp-session-id") || session;
    if (message.id === undefined) return null;
    const text = await r.text();
    const parts = (r.headers.get("content-type") || "").includes("event-stream")
      ? text.split(/\r?\n\r?\n/).map(e => e.split(/\r?\n/).filter(l => l.startsWith("data:")).map(l => l.slice(5).trimStart()).join("\n")).filter(Boolean) : [text];
    for (const p of parts) {
      let j; try { j = JSON.parse(p); } catch { continue; }
      if (j.id !== message.id) continue;
      if (j.error) throw err("tool_error", j.error.message);
      return j.result;
    }
    throw err("upstream_error", "Suunto sent an answer this app could not read");
  }
  const open = () => ready ??= (async () => {
    const r = await post({ id: nextId++, method: "initialize", params: { protocolVersion: version, capabilities: {}, clientInfo: { name: "run-dashboard", version: "1.0.0" } } });
    version = r.protocolVersion || version;
    await post({ method: "notifications/initialized" });
  })().catch(e => { ready = null; throw e; });

  const store = async () => { try { return await caches.open(CACHE); } catch { return null; } };
  async function clearData() { try { await caches.delete(CACHE); } catch {} }

  /* Same shape as the connector call the dashboard was written for. */
  async function callTool(_server, name, input, { cache = {} } = {}) {
    if (!TOOLS.has(name)) throw err("bad_request", "Unknown tool");
    if (!load("token")) throw err("signed_out");
    const c = await store(), key = HOME + "data/" + name + "?" + encodeURIComponent(JSON.stringify(input));
    const hit = c && await c.match(key), old = hit && await hit.json().catch(() => null);
    if (old && !cache.refresh && Date.now() - old.at < (cache.staleTime || 0)) return { payload: old.payload, cache: { storedAt: old.at } };
    try {
      await open();
      const r = await post({ id: nextId++, method: "tools/call", params: { name, arguments: input || {} } });
      const text = r.content?.find(b => b.type === "text")?.text;
      if (r.isError) throw err("tool_error", text || "The request failed");
      let payload = r.structuredContent;
      if (payload === undefined) try { payload = JSON.parse(text); } catch { payload = text; }
      if (c) await c.put(key, new Response(JSON.stringify({ at: Date.now(), payload }))).catch(() => {});
      return { payload };
    } catch (e) {
      if (e.code === "offline" && old) return { payload: old.payload, cache: { storedAt: old.at } };
      throw e;
    }
  }

  async function disconnect() { drop("token"); session = null; ready = null; await clearData(); }
  return { finish, connect, disconnect, callTool, connected: () => !!load("token") };
})();
