import { test, expect } from "bun:test";
import {
  LS_ACTIVATE_URL,
  LS_DEACTIVATE_URL,
  LS_INSTANCE_NAME,
  ProStore,
  parseActivationResponse,
  parseProState,
  parseGiftState,
  shouldGrantGift,
  GIFT_RULE,
  layoutShowsPriorUse,
  folderPredatesUpdate,
  applyGift,
  type LicenseHttp,
  type ProState,
  editionName,
} from "../src/pro.ts";
import { PRO_PRICE } from "../src/pro-offer.ts";

const NOW = "2026-07-07T12:00:00.000Z";

/** A LicenseHttp mock that records every request and replays canned answers
 *  (a rejected promise stands in for a transport failure). No network. */
function mockHttp(...answers: ({ status: number; json: unknown } | Error)[]) {
  const calls: Parameters<LicenseHttp>[0][] = [];
  const http: LicenseHttp = (req) => {
    calls.push(req);
    const next = answers.shift() ?? new Error("mockHttp: no answer left");
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  };
  return { http, calls };
}

const activatedBody = (instanceId: string) => ({
  activated: true,
  error: null,
  instance: { id: instanceId, name: LS_INSTANCE_NAME, created_at: NOW },
});

function newStore() {
  const persisted: (ProState | null)[] = [];
  const store = new ProStore((s) => {
    persisted.push(s);
    return Promise.resolve();
  });
  return { store, persisted };
}

// --- parseActivationResponse -------------------------------------------------

test("parseActivationResponse: activated:true with an instance id → ok state", () => {
  const r = parseActivationResponse(200, activatedBody("inst-1"), "KEY", NOW);
  expect(r).toEqual({
    ok: true,
    state: { licenseKey: "KEY", instanceId: "inst-1", activatedAt: NOW },
  });
});

test("parseActivationResponse: activated:false carries the store's error → rejected", () => {
  const r = parseActivationResponse(400, { activated: false, error: "license_key not found." }, "K", NOW);
  expect(r).toEqual({ ok: false, reason: "rejected", message: "license_key not found." });
});

test("parseActivationResponse: refusal without an error string → rejected with a fallback", () => {
  const r = parseActivationResponse(404, { activated: false }, "K", NOW);
  expect(r.ok).toBe(false);
  if (!r.ok) {
    expect(r.reason).toBe("rejected");
    expect(r.message).toContain("404");
  }
});

test("parseActivationResponse: a 5xx is a store hiccup, not a verdict on the key → network", () => {
  const r = parseActivationResponse(503, { activated: false }, "K", NOW);
  expect(r).toMatchObject({ ok: false, reason: "network" });
});

test("parseActivationResponse: 'success' missing the instance id → network (retryable)", () => {
  const r = parseActivationResponse(200, { activated: true, instance: {} }, "K", NOW);
  expect(r).toMatchObject({ ok: false, reason: "network" });
});

test("parseActivationResponse: a non-JSON body (null) → rejected, never a crash", () => {
  const r = parseActivationResponse(400, null, "K", NOW);
  expect(r).toMatchObject({ ok: false, reason: "rejected" });
});

// --- parseProState (persisted-data revival) ----------------------------------

test("parseProState: revives a valid persisted state; rejects anything malformed", () => {
  const good = { licenseKey: "K", instanceId: "I", activatedAt: NOW };
  expect(parseProState(good)).toEqual(good);
  expect(parseProState(null)).toBeNull();
  expect(parseProState({})).toBeNull();
  expect(parseProState({ licenseKey: "K", instanceId: "", activatedAt: NOW })).toBeNull();
  expect(parseProState({ licenseKey: "K", instanceId: 7, activatedAt: NOW })).toBeNull();
});

// --- ProStore.activate --------------------------------------------------------

test("activate: success → isPro flips, state persisted, subscriber notified", async () => {
  const { store, persisted } = newStore();
  let notified = 0;
  store.subscribe(() => notified++);
  const { http, calls } = mockHttp({ status: 200, json: activatedBody("inst-9") });

  const r = await store.activate(http, "  MY-KEY  ", () => NOW);
  expect(r.ok).toBe(true);
  expect(store.isPro()).toBe(true);
  expect(persisted).toEqual([{ licenseKey: "MY-KEY", instanceId: "inst-9", activatedAt: NOW }]);
  expect(notified).toBe(1);

  // The one and only call: activation endpoint, JSON body, no auth header.
  expect(calls).toHaveLength(1);
  expect(calls[0]!.url).toBe(LS_ACTIVATE_URL);
  expect(calls[0]!.method).toBe("POST");
  expect(calls[0]!.headers).toEqual({ Accept: "application/json" });
  expect(JSON.parse(calls[0]!.body)).toEqual({ license_key: "MY-KEY", instance_name: LS_INSTANCE_NAME });
});

test("activate: the store refuses the key → rejected, nothing persisted or flipped", async () => {
  const { store, persisted } = newStore();
  let notified = 0;
  store.subscribe(() => notified++);
  const { http } = mockHttp({ status: 400, json: { activated: false, error: "license_key expired." } });

  const r = await store.activate(http, "OLD-KEY", () => NOW);
  expect(r).toEqual({ ok: false, reason: "rejected", message: "license_key expired." });
  expect(store.isPro()).toBe(false);
  expect(persisted).toEqual([]);
  expect(notified).toBe(0);
});

test("activate: transport failure (offline) → network, nothing persisted", async () => {
  const { store, persisted } = newStore();
  const { http } = mockHttp(new Error("net::ERR_INTERNET_DISCONNECTED"));

  const r = await store.activate(http, "KEY", () => NOW);
  expect(r).toMatchObject({ ok: false, reason: "network" });
  expect(store.isPro()).toBe(false);
  expect(persisted).toEqual([]);
});

test("activate: a blank key is rejected locally — no network call at all", async () => {
  const { store } = newStore();
  const { http, calls } = mockHttp();
  const r = await store.activate(http, "   ", () => NOW);
  expect(r).toMatchObject({ ok: false, reason: "rejected" });
  expect(calls).toHaveLength(0);
});

// --- ProStore.removeKey ---------------------------------------------------------

test("removeKey: clears + persists null, notifies, and best-effort deactivates", async () => {
  const { store, persisted } = newStore();
  const { http, calls } = mockHttp(
    { status: 200, json: activatedBody("inst-2") },
    { status: 200, json: { deactivated: true } },
  );
  await store.activate(http, "KEY", () => NOW);
  let notified = 0;
  store.subscribe(() => notified++);

  await store.removeKey(http);
  expect(store.isPro()).toBe(false);
  expect(persisted.at(-1)).toBeNull();
  expect(notified).toBe(1);

  expect(calls).toHaveLength(2);
  expect(calls[1]!.url).toBe(LS_DEACTIVATE_URL);
  expect(JSON.parse(calls[1]!.body)).toEqual({ license_key: "KEY", instance_id: "inst-2" });
});

test("removeKey: a failing deactivation call is ignored — local state still cleared", async () => {
  const { store, persisted } = newStore();
  const { http } = mockHttp({ status: 200, json: activatedBody("inst-3") }, new Error("offline"));
  await store.activate(http, "KEY", () => NOW);

  await store.removeKey(http); // must not throw
  expect(store.isPro()).toBe(false);
  expect(persisted.at(-1)).toBeNull();
});

test("removeKey: without an active key it's a no-op on the network", async () => {
  const { store } = newStore();
  const { http, calls } = mockHttp();
  await store.removeKey(http);
  expect(calls).toHaveLength(0);
  expect(store.isPro()).toBe(false);
});

// --- ProStore.load --------------------------------------------------------------

test("load: revives persisted state (no network) and notifies on a real change", () => {
  const { store } = newStore();
  let notified = 0;
  store.subscribe(() => notified++);

  store.load({ licenseKey: "K", instanceId: "I", activatedAt: NOW });
  expect(store.isPro()).toBe(true);
  expect(notified).toBe(1);

  store.load(null); // e.g. data file hand-edited away
  expect(store.isPro()).toBe(false);
  expect(notified).toBe(2);

  store.load(null); // no change → no signal
  expect(notified).toBe(2);
});

test("load: garbage in plugin data never activates Pro", () => {
  const { store } = newStore();
  store.load({ licenseKey: 42 });
  expect(store.isPro()).toBe(false);
});

test("subscribe: unsubscribe stops the change signal", async () => {
  const { store } = newStore();
  let n = 0;
  const off = store.subscribe(() => n++);
  const { http } = mockHttp({ status: 200, json: activatedBody("i") });
  await store.activate(http, "K", () => NOW);
  expect(n).toBe(1);
  off();
  await store.removeKey(mockHttp({ status: 200, json: {} }).http);
  expect(n).toBe(1);
});

// --- The gift (0.2.1): Pro for every install, local, never granted twice --------

const GIFT = { grantedAt: "2026-12-10T00:00:00.000Z", grantedIn: "0.2.1" };

test("gift, everyone: a fresh install (no saved data) is granted", () => {
  expect(shouldGrantGift(null, "everyone")).toBe(true);
});

test("gift, everyone: an existing install is granted", () => {
  expect(shouldGrantGift({ theme: "dark" }, "everyone")).toBe(true);
});

test("gift: never granted twice", () => {
  expect(shouldGrantGift({ giftedPro: GIFT }, "everyone")).toBe(false);
  expect(shouldGrantGift({ giftedPro: GIFT }, "existing-only")).toBe(false);
});

test("gift, existing-only: a fresh install is not granted", () => {
  expect(shouldGrantGift(null, "existing-only")).toBe(false);
});

test("gift, existing-only: saved settings mean an update, granted", () => {
  expect(shouldGrantGift({ display: {} }, "existing-only")).toBe(true);
});

test("gift: the shipped rule from 0.3.0 (terminals behind Pro) is existing-only", () => {
  expect(GIFT_RULE).toBe("existing-only");
  // An update keeps Pro; a fresh install does not get it.
  expect(applyGift({ display: {} }, GIFT_RULE, "0.3.0", () => "t").data.giftedPro).toEqual({ grantedAt: "t", grantedIn: "0.3.0" });
  expect(applyGift(null, GIFT_RULE, "0.3.0", () => "t").data.giftedPro).toBeUndefined();
});

test("gift: a malformed gift parses to null; a good one round-trips", () => {
  expect(parseGiftState({ grantedAt: 3 })).toBeNull();
  expect(parseGiftState(null)).toBeNull();
  expect(parseGiftState(GIFT)).toEqual(GIFT);
});

test("gift alone makes Pro", () => {
  const s = new ProStore(async () => {});
  s.load(null, GIFT);
  expect(s.isPro()).toBe(true);
  expect(s.isGift()).toBe(true);
  expect(s.getState()).toBeNull();
});

test("no gift, no key: not Pro", () => {
  const s = new ProStore(async () => {});
  s.load(null, null);
  expect(s.isPro()).toBe(false);
  expect(s.isGift()).toBe(false);
});

test("a real key plus the gift: removing the key keeps Pro", async () => {
  const s = new ProStore(async () => {});
  s.load({ licenseKey: "K", instanceId: "I", activatedAt: "2026-08-01T00:00:00.000Z" }, GIFT);
  await s.removeKey(async () => ({ status: 200, json: { deactivated: true } }));
  expect(s.getState()).toBeNull();
  expect(s.isPro()).toBe(true);
  expect(s.isGift()).toBe(true);
});

// --- applyGift: the decision is made ONCE and recorded (review fix) ------------

const AT = "2026-12-10T00:00:00.000Z";

test("applyGift, existing-only: a fresh install's decline stays on the device, so later saved settings never grant", () => {
  const first = applyGift(null, "existing-only", "0.3.0", () => AT);
  // Nothing written to the (synced) settings file; the caller keeps the decline locally.
  expect(first.changed).toBe(false);
  expect(first.declined).toBe(true);
  expect(first.data.giftedPro).toBeUndefined();
  expect(first.data.giftDeclinedIn).toBeUndefined();
  // the user then opens a coral / changes a setting: data lands in the file
  const later = { showPictures: true };
  const second = applyGift(later, "existing-only", "0.3.0", () => AT, false, true);
  expect(second.changed).toBe(false);
  expect(second.declined).toBe(false);
  expect(second.data.giftedPro).toBeUndefined();
});

test("applyGift: a second device that loads before sync writes nothing (it cannot overwrite the first)", () => {
  const r = applyGift(null, "existing-only", "0.3.0", () => AT);
  expect(r.changed).toBe(false);
  // When the first device's settings arrive, they carry its gift: still Pro.
  const synced = { pro: null, giftedPro: { grantedAt: AT, grantedIn: "0.2.1" } };
  const later = applyGift(synced, "existing-only", "0.3.0", () => AT, false, true);
  expect(later.data.giftedPro).toEqual(synced.giftedPro);
});

test("applyGift, everyone: grants once, keeping every other field (a real key included)", () => {
  const key = { licenseKey: "K", instanceId: "I", activatedAt: "2026-08-01T00:00:00.000Z" };
  const r = applyGift({ pro: key, theme: "light" }, "everyone", "0.2.1", () => AT);
  expect(r.changed).toBe(true);
  expect(r.data.pro).toEqual(key);
  expect(r.data.theme).toBe("light");
  expect(r.data.giftedPro).toEqual({ grantedAt: AT, grantedIn: "0.2.1" });
  expect(applyGift(r.data, "everyone", "0.2.2", () => "later").changed).toBe(false);
});

test("round trip: key + gift → remove key (persisted the way main.ts does) → reload: still Pro", async () => {
  const key = { licenseKey: "K", instanceId: "I", activatedAt: "2026-08-01T00:00:00.000Z" };
  let file: Record<string, unknown> = { pro: key };
  const boot = () => {
    const r = applyGift(file, GIFT_RULE, "0.2.1", () => AT);
    if (r.changed) file = r.data;
    // main.ts's persist closure: read the file, set .pro, write it back
    const store = new ProStore(async (state) => { file = { ...file, pro: state }; });
    store.load(file.pro ?? null, file.giftedPro ?? null);
    return store;
  };
  const s1 = boot();
  await s1.removeKey(async () => ({ status: 200, json: { deactivated: true } }));
  const s2 = boot();
  expect(file.pro).toBeNull();
  expect(s2.isPro()).toBe(true);
  expect(s2.isGift()).toBe(true);
});

test("editionName: Pro or Basic; Basic names the one-time price", () => {
  expect(editionName(true).name).toBe("Liefwork Pro");
  expect(editionName(false).name).toBe("Liefwork Basic");
  expect(editionName(true).desc).not.toMatch(/€|\$|£|\d/);
  expect(editionName(false).desc).toContain(`one-time purchase of ${PRO_PRICE}`);
});

test("gift, existing-only: no saved settings but a coral in the saved layout is an existing install", () => {
  expect(shouldGrantGift(null, "existing-only", true)).toBe(true);
  expect(shouldGrantGift(null, "existing-only", false)).toBe(false);
  expect(applyGift(null, "existing-only", "0.3.0", () => "t", true).data.giftedPro).toEqual({ grantedAt: "t", grantedIn: "0.3.0" });
  // A recorded decline still wins (a fresh install's second launch).
  expect(shouldGrantGift({ giftDeclinedIn: "0.3.0" }, "existing-only", true)).toBe(false);
});

test("layoutShowsPriorUse finds the coral view type in workspace.json", () => {
  const ws = JSON.stringify({ main: { children: [{ type: "leaf", state: { type: "liefwork-plant-view", state: {} } }] } });
  expect(layoutShowsPriorUse(ws, "liefwork-plant-view")).toBe(true);
  expect(layoutShowsPriorUse(JSON.stringify({ main: { state: { type: "markdown" } } }), "liefwork-plant-view")).toBe(false);
  expect(layoutShowsPriorUse(null, "liefwork-plant-view")).toBe(false);
});

test("folderPredatesUpdate: an old plugin folder with a new main.js is an update; together, a fresh install", () => {
  const day = 24 * 60 * 60 * 1000;
  expect(folderPredatesUpdate(1_000_000_000_000, 1_000_000_000_000 + 30 * day)).toBe(true);
  expect(folderPredatesUpdate(1_000_000_000_000, 1_000_000_000_000 + 2000)).toBe(false);
  expect(folderPredatesUpdate(0, 1_000_000_000_000)).toBe(false);
});
