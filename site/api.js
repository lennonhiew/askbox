// The only file that talks to the backend: Supabase PostgREST RPCs over fetch.
import { CONFIG } from "./config.js";

async function rpc(fn, args) {
  const res = await fetch(`${CONFIG.supabaseUrl}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: {
      apikey: CONFIG.anonKey,
      Authorization: `Bearer ${CONFIG.anonKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);
  return data;
}

// --- this browser's identity -----------------------------------------------------------------
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
};

export function device() {
  let id = store.get("ab.device");
  if (!id) { id = crypto.randomUUID() + crypto.randomUUID(); store.set("ab.device", id); }
  return id;
}

export const keys = {
  all: () => store.get("ab.keys", {}),
  get: (h) => keys.all()[h],
  set(h, k) { const a = keys.all(); a[h] = k; store.set("ab.keys", a); },
  drop(h) { const a = keys.all(); delete a[h]; store.set("ab.keys", a); },
  rename(o, n) { const a = keys.all(); a[n] = a[o]; delete a[o]; store.set("ab.keys", a); },
};

export function newKey() {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(b, (x) => x.toString(36).padStart(2, "0")).join("").slice(0, 32);
}

// --- public ----------------------------------------------------------------------------------
export const taken = (h) => rpc("ab_taken", { p_handle: h });
export const create = (h, name, prompt, color, key) =>
  rpc("ab_create", { p_handle: h, p_name: name, p_prompt: prompt, p_color: color, p_key: key });
export const box = (h) => rpc("ab_box", { p_handle: h, p_device: device() });
export const ask = (h, body) => rpc("ab_ask", { p_handle: h, p_body: body, p_device: device() });
export const question = (h, id) => rpc("ab_question", { p_handle: h, p_id: id });
export const like = (id) => rpc("ab_like", { p_id: id, p_device: device() });

// --- owner (needs the key) -------------------------------------------------------------------
const own = (h) => ({ p_handle: h, p_key: keys.get(h) || "" });
export const inbox = (h) => rpc("ab_inbox", own(h));
export const answer = (h, id, text, pub) => rpc("ab_answer", { ...own(h), p_id: id, p_answer: text, p_public: pub });
export const setQ = (h, ids, set) => rpc("ab_set", { ...own(h), p_ids: ids, p_set: set });
export const remove = (h, ids) => rpc("ab_delete", { ...own(h), p_ids: ids });
export const block = (h, id) => rpc("ab_block", { ...own(h), p_id: id });
export const unblockAll = (h) => rpc("ab_unblock_all", own(h));
export const settings = (h, set) => rpc("ab_settings", { ...own(h), p_set: set });
export const rename = (h, n) => rpc("ab_rename", { ...own(h), p_new: n });
export const rekey = (h, k) => rpc("ab_rekey", { ...own(h), p_new: k });
export const drop = (h) => rpc("ab_drop", own(h));

const base = () => location.href.split("#")[0].split("?")[0];
export const links = {
  ask: (h) => `${base()}#/@${h}`,
  answer: (h, id) => `${base()}#/@${h}/${id}`,
  owner: (h, k) => `${base()}#/inbox/${h}?k=${k}`,
  short: (h) => `${base().replace(/^https?:\/\//, "")}#/@${h}`,
};
