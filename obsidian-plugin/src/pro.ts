import { PRO_PRICE } from "./pro-offer.ts";

/** Liefwork Pro entitlement — one-time Lemon Squeezy licence activation.
 *
 *  The whole network story of the plugin lives here: ONE call to the public
 *  licence-activation endpoint when the user pastes a key, an optional
 *  best-effort deactivation when they remove it, and nothing else — no
 *  recurring or startup validation ever. Once activated, the locally persisted
 *  state is trusted.
 *
 *  Obsidian-free by design (mirrors BindingStore): the HTTP transport is
 *  injected (`LicenseHttp`, adapted from `requestUrl` in settings-tab.ts), so
 *  every state transition and response branch is unit-testable offline. */

/** The LIVE Liefwork Pro checkout — founder-provided 23 July 2026, after the
 *  Lemon Squeezy store cleared review (20 July). Note it differs from the
 *  pre-approval uuid that stood in until then: **a placeholder and a live URL
 *  are identical in shape** (same domain, same `/checkout/buy/<uuid>`), which is
 *  why `scripts/verify-plugin-release.ts` pins every known non-live uuid and
 *  fails while one ships. Shape still can't prove liveness — the final proof is
 *  a real purchase.
 *
 *  Store licence config: activation limit **5**, unlimited duration. Five
 *  because every install POSTs its own activation and the plugin deactivates
 *  only best-effort when a key is removed — a reinstall, a second machine or a
 *  rebuilt vault each spend one; a limit of 1 (the common default) would lock a
 *  paying user out on their first reinstall. Unlimited duration matches what
 *  `activate` assumes: it checks only `activated === true` and never
 *  re-validates, so an expiring licence would go on working regardless.
 *
 *  Opened by the settings "Get a licence key" link and the "Upgrade now" button
 *  of the Pro prompt and the Basic welcome (pro-offer-modal.ts) — this
 *  constant is the only place it lives. Its price is PRO_PRICE (pro-offer.ts).
 *
 *  The flow itself was VERIFIED END-TO-END in test mode, 15 July: buy → key →
 *  activate → Pro surfaces live → remove key → back to free. */
export const PRO_CHECKOUT_URL =
  "https://liefwork.lemonsqueezy.com/checkout/buy/747d71b4-8a13-4110-a637-a9a43736c0de";

export const LS_ACTIVATE_URL = "https://api.lemonsqueezy.com/v1/licenses/activate";
export const LS_DEACTIVATE_URL = "https://api.lemonsqueezy.com/v1/licenses/deactivate";
/** Instance name shown in the buyer's Lemon Squeezy dashboard. */
export const LS_INSTANCE_NAME = "Liefwork Obsidian";

/** The persisted entitlement — present in plugin data iff Pro is active. */
export interface ProState {
  licenseKey: string;
  /** Lemon Squeezy instance id, needed to deactivate this install later. */
  instanceId: string;
  /** ISO timestamp of when this install was activated. */
  activatedAt: string;
}

/** Minimal slice of Obsidian's `requestUrl` the licence calls depend on.
 *  `throw: false` semantics: non-2xx resolves (with status + parsed body);
 *  only a transport failure (offline, DNS, …) rejects. */
export type LicenseHttp = (req: {
  url: string;
  method: "POST";
  contentType: string;
  headers: Record<string, string>;
  body: string;
  throw: false;
}) => Promise<{ status: number; json: unknown }>;

export type ActivationResult =
  | { ok: true; state: ProState }
  /** The store answered and refused the key (invalid, expired, or at its
   *  activation limit) — `message` carries the store's reason. */
  | { ok: false; reason: "rejected"; message: string }
  /** The store couldn't be reached (or answered nonsense) — worth retrying. */
  | { ok: false; reason: "network"; message: string };

function asRecord(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
}

/** Classify a licence-activation response. A 5xx (or a "success" missing the
 *  instance id) is a store hiccup, not a verdict on the key → "network". */
export function parseActivationResponse(
  status: number,
  json: unknown,
  licenseKey: string,
  activatedAt: string,
): ActivationResult {
  const body = asRecord(json);
  if (body.activated === true) {
    const instanceId = asRecord(body.instance).id;
    if (typeof instanceId === "string" && instanceId.length > 0) {
      return { ok: true, state: { licenseKey, instanceId, activatedAt } };
    }
    return { ok: false, reason: "network", message: "unexpected response from the store" };
  }
  if (status >= 500 || status === 0) {
    return { ok: false, reason: "network", message: `store error (HTTP ${status})` };
  }
  const message =
    typeof body.error === "string" && body.error.length > 0
      ? body.error
      : `the store rejected the key (HTTP ${status})`;
  return { ok: false, reason: "rejected", message };
}

/** Revive a persisted ProState from plugin data; null on anything malformed. */
export function parseProState(raw: unknown): ProState | null {
  const r = asRecord(raw);
  if (
    typeof r.licenseKey === "string" && r.licenseKey.length > 0 &&
    typeof r.instanceId === "string" && r.instanceId.length > 0 &&
    typeof r.activatedAt === "string" && r.activatedAt.length > 0
  ) {
    return { licenseKey: r.licenseKey, instanceId: r.instanceId, activatedAt: r.activatedAt };
  }
  return null;
}

/** Pro as a gift (0.2.1, founder 9 December 2026): every install that runs a
 *  version with the gift gets Pro, recorded locally once and never phoned
 *  home — the same local-trust bar as an activated key. Kept apart from
 *  ProState so removing a key never removes the gift. */
export interface GiftState {
  /** ISO timestamp of the grant. */
  grantedAt: string;
  /** The plugin version that granted it, e.g. "0.2.1". */
  grantedIn: string;
}

/** Who a version grants the gift to. "everyone": every install that runs it
 *  (0.2.1). "existing-only": only installs that already had saved settings —
 *  updates, not fresh installs (the release that puts terminals behind Pro). */
export type GiftRule = "everyone" | "existing-only";

// 0.3.0 puts the built-in terminals behind Pro: from here the gift goes only
// to installs that already had Liefwork (saved settings), not fresh ones.
// Installs that got it from 0.2.1 keep it (a recorded gift is never undone).
export const GIFT_RULE: GiftRule = "existing-only";

/** Revive a persisted GiftState; null on anything malformed. */
export function parseGiftState(raw: unknown): GiftState | null {
  const r = asRecord(raw);
  if (
    typeof r.grantedAt === "string" && r.grantedAt.length > 0 &&
    typeof r.grantedIn === "string" && r.grantedIn.length > 0
  ) {
    return { grantedAt: r.grantedAt, grantedIn: r.grantedIn };
  }
  return null;
}

/** Should this load grant the gift? `data` is the plugin's saved data as
 *  loadData returned it (null for a fresh install). Decided ONCE per install:
 *  never twice, and never after a recorded decline (`giftDeclinedIn`) — else a
 *  fresh install under "existing-only" would be granted at its second launch,
 *  once any setting had created its data. Note a synced data.json carries the
 *  gift (or the decline) to the user's other devices. */
export function shouldGrantGift(data: unknown, rule: GiftRule, priorUse = false): boolean {
  const r = asRecord(data);
  if (parseGiftState(r.giftedPro) !== null) return false;
  if (typeof r.giftDeclinedIn === "string") return false;
  if (rule === "everyone") return true;
  // An existing install: saved settings (every release since 0.1.1 saves them
  // on the first coral open, a Pro key, or any setting change), or — for one
  // without (0.1.0, which saved nothing unless a setting changed; or a
  // settings file lost or not synced) — a Liefwork coral in the vault's saved
  // layout (`priorUse`, see layoutShowsPriorUse).
  return (typeof data === "object" && data !== null) || priorUse;
}

/** Whether the vault's saved layout (.obsidian/workspace.json, as text) holds
 *  a Liefwork coral: a sign of an existing install that saved no settings. */
export function layoutShowsPriorUse(workspaceJson: string | null, viewType: string): boolean {
  return workspaceJson !== null && workspaceJson.includes(`"${viewType}"`);
}

/** Whether the plugin's own folder predates the main.js inside it: Obsidian
 *  keeps the folder across an update and rewrites the files, while a fresh
 *  install (or a first sync onto a new device) creates both together. Ten
 *  minutes apart at least; an unknown creation time (0, some Linux disks)
 *  says nothing. The one sign that needs no saved settings or layout at all:
 *  "all existing users" (the founder, 16 December 2026). */
export function folderPredatesUpdate(folderBirthMs: number, mainJsWrittenMs: number): boolean {
  return folderBirthMs > 0 && mainJsWrittenMs - folderBirthMs > 10 * 60 * 1000;
}

/** The load-time gift decision applied to the saved data. A grant is written
 *  into the data (giftedPro; `changed`: save it). A decline is NOT: it is
 *  reported (`declined`) for the caller to keep on this device only — never in
 *  the synced settings file. Writing it there (as 0.2.1's design did) lets a
 *  second device that loads before the settings have synced write a nearly
 *  empty file over the first device's, licence key and gift included.
 *  `localDecline`: this device already declined (a fresh install's later
 *  launches, once settings exist). An old `giftDeclinedIn` still counts. */
export function applyGift(
  raw: unknown,
  rule: GiftRule,
  version: string,
  now: () => string = () => new Date().toISOString(),
  priorUse = false,
  localDecline = false,
): { data: Record<string, unknown>; changed: boolean; declined: boolean } {
  const data = { ...asRecord(raw) };
  const r = asRecord(raw);
  if (parseGiftState(r.giftedPro) !== null || typeof r.giftDeclinedIn === "string" || localDecline) {
    return { data, changed: false, declined: false };
  }
  if (shouldGrantGift(raw, rule, priorUse)) {
    data.giftedPro = { grantedAt: now(), grantedIn: version };
    return { data, changed: true, declined: false };
  }
  return { data, changed: false, declined: true };
}

/** The device-local key (Obsidian's per-vault local storage) holding a decline. */
export const GIFT_DECLINE_KEY = "liefwork-gift-declined";

/** Holds the Pro entitlement for the whole plugin: `isPro()` + a subscribe
 *  change signal (same idiom as BindingStore). Persistence is injected so the
 *  store stays Obsidian-free. */
export class ProStore {
  private state: ProState | null = null;
  private gift: GiftState | null = null;
  private subs = new Set<() => void>();

  constructor(private readonly persist: (state: ProState | null) => Promise<void>) {}

  isPro(): boolean {
    return this.state !== null || this.gift !== null;
  }

  /** Pro by the gift (whether or not a key is also active). */
  isGift(): boolean {
    return this.gift !== null;
  }

  getState(): ProState | null {
    return this.state;
  }

  subscribe(cb: () => void): () => void {
    this.subs.add(cb);
    return () => this.subs.delete(cb);
  }

  /** Load the persisted entitlement at plugin start — no network, ever. */
  load(raw: unknown, gift: unknown = null): void {
    const wasPro = this.isPro();
    const wasKeyed = this.state !== null;
    this.state = parseProState(raw);
    this.gift = parseGiftState(gift);
    if (wasPro !== this.isPro() || wasKeyed !== (this.state !== null)) this.emit();
  }

  /** The one network call of the plugin: POST the key to the public activation
   *  endpoint; on success persist { licenseKey, instanceId, activatedAt } and
   *  trust it locally from then on. */
  async activate(
    http: LicenseHttp,
    licenseKey: string,
    now: () => string = () => new Date().toISOString(),
  ): Promise<ActivationResult> {
    const key = licenseKey.trim();
    if (key.length === 0) return { ok: false, reason: "rejected", message: "no key entered" };
    let res: { status: number; json: unknown };
    try {
      res = await http({
        url: LS_ACTIVATE_URL,
        method: "POST",
        contentType: "application/json",
        headers: { Accept: "application/json" },
        body: JSON.stringify({ license_key: key, instance_name: LS_INSTANCE_NAME }),
        throw: false,
      });
    } catch {
      return { ok: false, reason: "network", message: "couldn't reach the store" };
    }
    const result = parseActivationResponse(res.status, res.json, key, now());
    if (result.ok) {
      this.state = result.state;
      await this.persist(this.state);
      this.emit();
    }
    return result;
  }

  /** Clear the local entitlement. The deactivation call frees the activation
   *  slot in the buyer's Lemon Squeezy dashboard, but it's best-effort only —
   *  the local state is already gone whether or not the store is reachable. */
  async removeKey(http: LicenseHttp): Promise<void> {
    const prev = this.state;
    this.state = null;
    await this.persist(null);
    if (prev !== null) this.emit();
    if (prev === null) return;
    try {
      await http({
        url: LS_DEACTIVATE_URL,
        method: "POST",
        contentType: "application/json",
        headers: { Accept: "application/json" },
        body: JSON.stringify({ license_key: prev.licenseKey, instance_id: prev.instanceId }),
        throw: false,
      });
    } catch {
      /* best-effort — the slot can be freed from the Lemon Squeezy dashboard */
    }
  }

  private emit(): void {
    for (const cb of this.subs) cb();
  }
}

/** Which edition this install has, as Settings names it (item 7, founder
 *  16 December 2026). A gift counts as Pro. The price lives in pro-offer.ts. */
export function editionName(isPro: boolean): { name: string; desc: string } {
  return isPro
    ? { name: "Liefwork Pro", desc: "This install has Pro. Thank you for your support." }
    : {
        name: "Liefwork Basic",
        desc: `This install has the free edition. Liefwork Pro is a one-time purchase of ${PRO_PRICE}; activate your key below.`,
      };
}
