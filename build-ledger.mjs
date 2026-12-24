// Lit l'historique RentBack sur la blockchain et écrit ledger.json
import { readFile, writeFile } from "node:fs/promises";
import { PublicKey } from "@solana/web3.js";

const FILE = "ledger.json";
const html = await readFile("index.html", "utf8");
const block = /const CONFIG = (\{[\s\S]*?\n\});/.exec(html.replace(/\r\n/g, "\n"));
if (!block) throw new Error("CONFIG introuvable dans index.html");
const CONFIG = new Function("return " + block[1])();

const API_KEY = process.env.HELIUS_KEY || CONFIG.HELIUS_KEY;
const FEE_WALLETS = [...new Set([CONFIG.FEE_WALLET, ...(CONFIG.OLD_FEE_WALLETS || [])].filter(Boolean))];
const REG_WALLET = CONFIG.REF_REGISTRY_WALLET || CONFIG.FEE_WALLET;
const MEMO_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const OP_PROGRAMS = [
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P",
  "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA",
];
const ATA_RENT = 2039280;
const REGISTRY = PublicKey.findProgramAddressSync(
  [new TextEncoder().encode("rentback-ref"), new PublicKey(REG_WALLET).toBytes()],
  new PublicKey(MEMO_ID)
)[0].toBase58();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isFeeWallet = (a) => FEE_WALLETS.includes(a);
const emptySource = () => ({ newest: null, oldest: null, complete: false });
const emptyLedger = () => ({
  v: 2, regWallet: REG_WALLET,
  sources: Object.fromEntries(FEE_WALLETS.map((w) => [w, emptySource()])),
  ops: 0, total: 0, first: 0, days: {}, firsts: {}, users: {}, refs: {}, recent: [],
  reg: { ...emptySource(), list: [] },
});
const isValid = (x) => x?.v === 2 && x.regWallet === REG_WALLET && x.sources
  && Object.keys(x.sources).length === FEE_WALLETS.length && FEE_WALLETS.every((w) => x.sources[w])
  && typeof x.ops === "number" && x.days && x.firsts && x.users && x.refs && Array.isArray(x.recent) && Array.isArray(x.reg?.list);

async function getPage(address, before, until) {
  const url = "https://api.helius.xyz/v0/addresses/" + address + "/transactions?api-key=" + API_KEY + "&limit=100"
    + (before ? "&before=" + before : "") + (until ? "&until=" + until : "");
  for (let attempt = 0; ; attempt++) {
    let res;
    try { res = await fetch(url, { signal: AbortSignal.timeout(30000) }); }
    catch (e) {
      if (attempt >= 5) throw new Error("Helius injoignable");
      await sleep(2000 * (attempt + 1)); continue;
    }
    if (res.ok) return { txs: await res.json() };
    if ((res.status === 429 || res.status >= 500) && attempt < 5) { await sleep(2000 * (attempt + 1)); continue; }
    const text = await res.text().catch(() => "");
    const m = /before[\s\S]*?([1-9A-HJ-NP-Za-km-z]{80,90})/.exec(text);
    if (m && m[1] !== before) return { txs: [], skip: m[1] };
    throw new Error("Helius HTTP " + res.status + " : " + text.slice(0, 200));
  }
}
async function walk(address, { before = null, until = null, onPage }) {
  for (;;) {
    const { txs, skip } = await getPage(address, before, until);
    if (skip) { before = skip; continue; }
    if (!Array.isArray(txs) || !txs.length) return;
    if (onPage(txs) === false) return;
    before = txs[txs.length - 1].signature;
    await sleep(300);
  }
}
// Nouvelles transactions d'abord, puis les anciennes jusqu'à la toute première
async function sync(address, S, addNew, addOld) {
  if (S.newest) {
    const fresh = [];
    await walk(address, { until: S.newest, onPage: (txs) => {
      const k = txs.findIndex((x) => x.signature === S.newest);
      fresh.push(...(k < 0 ? txs : txs.slice(0, k)));
      if (k >= 0) return false;
    }});
    if (fresh.length) { addNew(fresh); S.newest = fresh[0].signature; }
  }
  if (!S.complete || !S.newest) {
    await walk(address, { before: S.oldest, onPage: (txs) => {
      addOld(txs);
      S.newest ||= txs[0].signature;
      S.oldest = txs[txs.length - 1].signature;
    }});
    S.complete = true;
  }
}

// Mêmes règles que index.html
function parseOp(tx, feeAddr) {
  if (tx.transactionError || !(tx.instructions || []).some((i) => OP_PROGRAMS.includes(i.programId))) return null;
  const nt = tx.nativeTransfers || [];
  const pay = nt.filter((x) => isFeeWallet(x.toUserAccount) && !isFeeWallet(x.fromUserAccount))
    .sort((a, b) => b.amount - a.amount || (a.toUserAccount < b.toUserAccount ? -1 : 1))[0];
  if (!pay || pay.toUserAccount !== feeAddr) return null;
  const user = pay.fromUserAccount;
  const cands = nt.filter((x) => x.fromUserAccount === user && x.toUserAccount !== feeAddr
    && x.toUserAccount !== user && x.amount <= pay.amount);
  const refT = cands.find((x) => Math.abs(x.amount - (x.amount + pay.amount) * CONFIG.REFERRAL_SHARE / 100) < 1)
    || cands.filter((x) => x.amount !== ATA_RENT).sort((a, b) => b.amount - a.amount)[0];
  const toRef = refT ? refT.amount : 0, fee = pay.amount + toRef;
  const change = (tx.accountData || []).find((d) => d.account === user)?.nativeBalanceChange;
  const net = change != null ? change + (tx.feePayer === user ? tx.fee || 0 : 0)
    : Math.round(fee * (100 / CONFIG.FEE_PERCENT - 1));
  return { user, fee, net, ref: refT?.toUserAccount || null, toRef, ts: tx.timestamp || 0, sig: tx.signature };
}
function addRecent(list, item, max) {
  list.push(item); list.sort((a, b) => b[2] - a[2]);
  if (list.length > max) list.length = max;
}
function applyOp(L, op) {
  const u = (L.users[op.user] ||= [0, 0, 0]);
  u[0] += 1; u[1] += op.net + op.fee; u[2] = Math.max(u[2], op.ts);
  L.ops += 1; L.total += op.net + op.fee;
  if (op.ts) { // [opérations, SOL récupérés, frais gardés] par jour
    const d = (L.days[new Date(op.ts * 1000).toISOString().slice(0, 10)] ||= [0, 0, 0]);
    d[0] += 1; d[1] += op.net + op.fee; d[2] += op.fee - op.toRef;
    L.firsts[op.user] = Math.min(L.firsts[op.user] || op.ts, op.ts);
  }
  if (op.ts && (!L.first || op.ts < L.first)) L.first = op.ts;
  addRecent(L.recent, [op.user, op.net, op.ts, op.sig], 30);
  if (op.ref && op.toRef > 0) {
    const r = (L.refs[op.ref] ||= { e: 0, n: 0, f: {}, r: [] });
    r.e += op.toRef; r.n += 1; r.f[op.user] = 1;
    addRecent(r.r, [op.user, op.toRef, op.ts, op.sig], 10);
  }
}

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function b58decode(s) {
  let n = 0n;
  for (const c of s) { const i = B58.indexOf(c); if (i < 0) throw new Error("base58"); n = n * 58n + BigInt(i); }
  const out = [];
  while (n > 0n) { out.unshift(Number(n % 256n)); n /= 256n; }
  for (const c of s) { if (c === "1") out.unshift(0); else break; }
  return new Uint8Array(out);
}
function memoCode(tx) {
  for (const i of tx.instructions || []) {
    if (i.programId !== MEMO_ID || !i.data) continue;
    try {
      const m = /^rentback-ref:([a-z0-9_-]{3,20})$/.exec(new TextDecoder().decode(b58decode(i.data)));
      if (m) return m[1];
    } catch {}
  }
  return null;
}
const regEntries = (txs) => txs.filter((tx) => !tx.transactionError)
  .map((tx) => [memoCode(tx), tx.feePayer]).filter(([c]) => c).reverse();

let old = null;
try { old = JSON.parse(await readFile(FILE, "utf8")); } catch {}
const reuse = process.env.FULL_REBUILD !== "true" && isValid(old);
const L = reuse ? old : emptyLedger();
const content = (x) => JSON.stringify({ ...x, at: 0 });
const start = reuse ? content(L) : "";
const lastAt = L.at || 0;
console.log(reuse ? "Reprise de ledger.json" : "Lecture complète depuis le début");

let failed = false;
const attempt = async (name, fn) => {
  try { await fn(); console.log("OK :", name); }
  catch (e) { failed = true; console.error("ÉCHEC :", name, "-", e.message); }
};
for (const w of FEE_WALLETS) {
  const add = (txs) => { for (const tx of txs) { const op = parseOp(tx, w); if (op) applyOp(L, op); } };
  await attempt("wallet " + w, () => sync(w, L.sources[w], add, add));
}
await attempt("codes de parrainage", () => sync(REGISTRY, L.reg,
  (txs) => L.reg.list.push(...regEntries(txs)),
  (txs) => L.reg.list.unshift(...regEntries(txs))));

if (content(L) !== start || (!failed && Date.now() - lastAt > 20 * 3600e3)) {
  if (!failed) L.at = Date.now();
  await writeFile(FILE, JSON.stringify(L));
  console.log("ledger.json écrit");
} else console.log("Rien de nouveau");
console.log(L.ops + " opérations, " + Object.keys(L.users).length + " wallets, " + L.reg.list.length + " codes");
if (failed) process.exitCode = 1;
