// Player actions (04 §1, §3–§8): pure functions `(player, view, content, args) -> { player, error? }`.
// `view` is the latest re-run result the UI holds. An action never mutates its input; one that changes
// `pins` is an edit, which the UI sends to the worker as a preview (04 §4). A refused action returns
// the player unchanged and the reason.
import type { Content } from '../content/schemas/content';
import { mulPm } from '../sim/math';
import { followedCats } from '../sim/readers';
import { need } from '../sim/types';
import type {
  CardId,
  CatId,
  NodeId,
  ObjectId,
  Pin,
  PinId,
  PowerId,
  RecomputeResult,
  WatchedFact,
} from '../sim/types';
import { frontierAfter } from './frontier';
import { reward } from './rewards';
import {
  addSorted,
  byLog,
  frameAt,
  type CardZone,
  type PlayerState,
  type PlayerView,
  type Reward,
} from './state';

export type Refusal =
  | 'cardNotInHand'
  | 'placeNotRevealed'
  | 'objectHidden'
  | 'catNowhereRevealed'
  | 'wrongCat'
  | 'noBranch'
  | 'pastEdge'
  | 'chargeShort'
  | 'specialUsed'
  | 'notAvailable'
  | 'notFollowable'
  | 'noPin'
  | 'notAtPlayhead';

export interface ActionResult {
  player: PlayerState;
  error?: Refusal;
  rewards?: Reward[];
}

export type Target = { cat: CatId } | { object: ObjectId } | { place: NodeId };

const no = (player: PlayerState, error: Refusal): ActionResult => ({ player, error });

/** P(visible) of an object at a tick: its frame's chance, certain without `visibleWhen`. */
function visibleAt(c: Content, view: PlayerView, tick: number, id: ObjectId): number {
  const o = c.object[id];
  if (!o) return 0;
  if (!o.visibleWhen) return 1_000_000;
  return frameAt(view, tick)?.visible[id] ?? 0;
}

/** Checks an object can be looked at or played on now: its place revealed, it visible (04 §3.1, §8). */
function objectRefusal(c: Content, p: PlayerState, view: PlayerView, id: ObjectId): Refusal | null {
  const o = c.object[id];
  if (!o || !p.revealed.includes(o.node)) return 'placeNotRevealed';
  if (visibleAt(c, view, p.playhead, id) <= 0) return 'objectHidden';
  return null;
}

/** Pins at the playhead get the next sequence number; the log stays sorted. */
const withPin = (p: PlayerState, make: (id: PinId, seq: number) => Pin): PlayerState => {
  const seq = p.nextSeq;
  const pin = make(`pin${seq}`, seq);
  return { ...p, pins: byLog([...p.pins, pin]), nextSeq: seq + 1 };
};

/** Inspect an object (04 §8): the first time, its story joins the journal and its card the hand. */
export function inspect(
  p: PlayerState,
  view: PlayerView,
  c: Content,
  { object }: { object: ObjectId },
): ActionResult {
  const refused = objectRefusal(c, p, view, object);
  if (refused) return no(p, refused);
  const key = `inspect:${object}`;
  if (p.paid.includes(key)) return { player: p, rewards: [] };
  const card = c.object[object]?.grantsCard;
  const gives = card !== undefined && p.cards[card]?.zone === 'unfound';
  const player: PlayerState = {
    ...p,
    paid: addSorted(p.paid, key),
    journal: { ...p.journal, stories: [...p.journal.stories, object] },
    cards: gives ? { ...p.cards, [card]: { zone: 'hand' } } : p.cards,
  };
  return { player, rewards: [{ key, ...(gives && { cards: [card] }) }] };
}

/**
 * Why a card cannot be played on a target at the playhead now (04 §3.1), or null when it can. The
 * hand's targets (`targetsOf`) and `playCard` ask this one function.
 */
export function cardRefusal(
  p: PlayerState,
  view: PlayerView,
  c: Content,
  card: CardId,
  target: Target,
): Refusal | null {
  const def = c.card[card];
  if (!def || p.cards[card]?.zone !== 'hand') return 'cardNotInHand';
  if (p.playhead > view.edge) return 'pastEdge';
  const onSource = 'object' in target && def.special?.on === target.object;
  const special = onSource && !p.specialsUsed.includes(card);
  const branch = 'cat' in target ? def.on.cat : 'object' in target ? def.on.object : def.on.place;
  if (!branch && !special) return onSource ? 'specialUsed' : 'noBranch';
  if ('place' in target) return p.revealed.includes(target.place) ? null : 'placeNotRevealed';
  if ('object' in target) return objectRefusal(c, p, view, target.object);
  if (def.bound !== null && def.bound !== target.cat) return 'wrongCat';
  const ghosts = frameAt(view, p.playhead)?.cats[target.cat] ?? [];
  if (!ghosts.some((g) => g.p > 0 && p.revealed.includes(g.node))) return 'catNowhereRevealed';
  return null;
}

/** Whether playing a card on a target is its special (04 §3.1): its own source object, the first time. */
export const isSpecial = (p: PlayerState, c: Content, card: CardId, target: Target): boolean =>
  'object' in target &&
  c.card[card]?.special?.on === target.object &&
  !p.specialsUsed.includes(card);

/**
 * Play a card at the playhead (04 §3.1). On the card's own source object, the first time, the pin is
 * the special (the UI has shown its confirm step). Where the card goes depends on the played-card
 * rule; a unique card is pinned under every rule, so it is never spent, discarded or drawn again.
 */
export function playCard(
  p: PlayerState,
  view: PlayerView,
  c: Content,
  { card, target }: { card: CardId; target: Target },
): ActionResult {
  const refused = cardRefusal(p, view, c, card, target);
  if (refused) return no(p, refused);
  const def = need(c.card, card, 'card');
  const special = isSpecial(p, c, card, target);
  const rule = c.tuning.player.playedCardRule;
  const zone: CardZone = def.unique ? 'pinned' : rule;
  let player = withPin(p, (id, seq) => ({
    id,
    seq,
    tick: p.playhead,
    kind: 'card',
    card,
    target,
    special,
  }));
  const pin = player.pins.find((x) => x.seq === p.nextSeq)?.id;
  player = {
    ...player,
    cards: { ...player.cards, [card]: zone === 'pinned' && pin ? { zone, pin } : { zone } },
    specialsUsed: special ? addSorted(player.specialsUsed, card) : player.specialsUsed,
  };
  return { player };
}

/**
 * Why a power cannot be placed at the playhead now (04 §3.2), or null when it can; without a place,
 * whether it can be held at all (the power buttons, 06 §5). `usePower` asks this one function.
 */
export function powerRefusal(
  p: PlayerState,
  view: PlayerView,
  c: Content,
  power: PowerId,
  place: NodeId | null,
): Refusal | null {
  const def = c.power[power];
  if (!def) return 'notAvailable';
  if (p.playhead > view.edge) return 'pastEdge';
  if (place !== null && !p.revealed.includes(place)) return 'placeNotRevealed';
  if (!(frameAt(view, p.playhead)?.powers.includes(power) ?? false)) return 'notAvailable';
  if (p.charge < def.cost) return 'chargeShort';
  return null;
}

/** Place a power at the playhead (04 §3.2): paid now, never refunded at once. */
export function usePower(
  p: PlayerState,
  view: PlayerView,
  c: Content,
  { power, place }: { power: PowerId; place: NodeId },
): ActionResult {
  const refused = powerRefusal(p, view, c, power, place);
  if (refused) return no(p, refused);
  const cost = need(c.power, power, 'power').cost;
  const player = withPin({ ...p, charge: p.charge - cost }, (id, seq) => ({
    id,
    seq,
    tick: p.playhead,
    kind: 'power',
    power,
    place,
  }));
  return { player };
}

/** The cost a withdrawn or moved power pin burns into afterglow (04 §3.2). */
const burned = (c: Content, power: PowerId): number =>
  mulPm(c.power[power]?.cost ?? 0, c.tuning.charge.afterglowReturnPerMille);

/**
 * Take a pin off the timeline (04 §3.3), any pin, a unique card's and pins ahead of the edge included:
 * a card on its pin (rule `pinned`, or a unique card) returns to the hand; a power's cost goes to
 * afterglow (§3.2), never back to charge at once.
 */
export function withdraw(
  p: PlayerState,
  _view: PlayerView,
  c: Content,
  { pin }: { pin: PinId },
): ActionResult {
  const x = p.pins.find((y) => y.id === pin);
  if (!x) return no(p, 'noPin');
  const pins = p.pins.filter((y) => y.id !== pin);
  if (x.kind === 'power')
    return { player: { ...p, pins, afterglow: p.afterglow + burned(c, x.power) } };
  const held = p.cards[x.card];
  const back = held?.zone === 'pinned' && held.pin === pin;
  return {
    player: { ...p, pins, cards: back ? { ...p.cards, [x.card]: { zone: 'hand' } } : p.cards },
  };
}

/**
 * Move a pin to another tick up to the edge (04 §3.3), a unique card's included: free for cards; for
 * powers the full cost again, and the old cost goes to afterglow (§3.2).
 */
export function movePin(
  p: PlayerState,
  view: PlayerView,
  c: Content,
  { pin, tick }: { pin: PinId; tick: number },
): ActionResult {
  const x = p.pins.find((y) => y.id === pin);
  if (!x) return no(p, 'noPin');
  if (tick < 0 || tick > view.edge) return no(p, 'pastEdge');
  let { charge, afterglow } = p;
  if (x.kind === 'power') {
    const cost = c.power[x.power]?.cost ?? 0;
    if (charge < cost) return no(p, 'chargeShort');
    charge -= cost;
    afterglow += burned(c, x.power);
  }
  const pins = byLog(p.pins.map((y) => (y.id === pin ? { ...y, tick } : y)));
  return { player: { ...p, pins, charge, afterglow } };
}

/**
 * One tick of playback (04 §7): afterglow returns into charge, `charge.afterglowPerTick` at most, up to
 * the cap. The UI calls it for every tick the playhead advances in playback, behind the edge or at it;
 * scrubbing, the shuttle backward or fast forward, re-runs and previews return nothing.
 */
export function playbackTick(p: PlayerState, c: Content): PlayerState {
  const d = Math.max(
    0,
    Math.min(c.tuning.charge.afterglowPerTick, p.afterglow, c.economy.charge.cap - p.charge),
  );
  return d === 0 ? p : { ...p, charge: p.charge + d, afterglow: p.afterglow - d };
}

/** Follow a protagonist (04 §5): the demo follows Marti only; every other cat is refused. */
export function follow(
  p: PlayerState,
  _view: PlayerView,
  c: Content,
  { cat }: { cat: CatId },
): ActionResult {
  if (!followedCats(c).includes(cat)) return no(p, 'notFollowable');
  return { player: { ...p, followed: [cat] } };
}

/** Scrub: move the playhead within 0..edge (04 §6). Observes nothing, changes nothing else. */
export function setPlayhead(
  p: PlayerState,
  view: PlayerView,
  _c: Content,
  { tick }: { tick: number },
): ActionResult {
  if (tick < 0 || tick > view.edge) return no(p, 'pastEdge');
  return { player: { ...p, playhead: tick } };
}

const sameFact = (a: WatchedFact, b: WatchedFact): boolean => a.tick === b.tick && a.cat === b.cat;

/**
 * Playback from the playhead t to t + 1 (04 §7): `fact` is the worker's watched fact of t (none when
 * `watched` already holds one). A new fact is recorded and pays; the frontier moves (04 §6); a tick
 * marked changed-unwatched is cleared once watched again.
 */
export function advance(
  p: PlayerState,
  view: PlayerView,
  c: Content,
  { fact }: { fact: WatchedFact | null },
): ActionResult {
  const t = p.playhead;
  if (t + 1 > view.edge) return no(p, 'pastEdge');
  if (fact && (fact.tick !== t || !p.followed.includes(fact.cat))) return no(p, 'notAtPlayhead');
  let player: PlayerState = { ...p, playhead: t + 1 };
  if (!fact || p.watched.some((f) => sameFact(f, fact))) return { player, rewards: [] };
  const watched = [...p.watched, fact].sort(
    (a, b) => a.tick - b.tick || (a.cat < b.cat ? -1 : a.cat > b.cat ? 1 : 0),
  );
  player = {
    ...player,
    watched,
    frontier: frontierAfter(p.frontier, view.frames, t + 1, fact),
    marks: { changedUnwatched: p.marks.changedUnwatched.filter((x) => x !== t) },
  };
  const r = reward(c, player, fact);
  return { player: r.player, rewards: r.rewards };
}

const factKey = (f: WatchedFact): string => `${f.tick}|${f.cat}|${f.digest}`;
const isPaid = (f: WatchedFact): boolean =>
  Object.values(f.summary.paidBy).some((ids) => ids.length > 0);

/** What the break alert lists before an edit lands (04 §4, 06 §6). */
export interface PreviewNotice {
  breaks: WatchedFact[]; // paid watched facts that would reopen
  alert: boolean; // whether the edit waits for Confirm or Cancel
}

/**
 * The break alert of a preview (04 §4): paid facts that would reopen. Pins left ahead of the new edge
 * are not listed: they wait (Tagir, 2026-12-16).
 */
export const previewNotice = (result: RecomputeResult): PreviewNotice => ({
  breaks: result.breaks,
  alert: result.breaks.length > 0,
});

/**
 * Commit a previewed edit (04 §4): reopened facts leave `watched` (the unpaid ones' ticks are marked)
 * and the playhead stays within the new edge. Every pin stays as the edit left it, pins ahead of the
 * new edge included (Tagir, 2026-12-16). Payouts stay paid, and the frontier is unchanged.
 */
export function applyPreview(
  p: PlayerState,
  _view: PlayerView,
  _c: Content,
  { result }: { result: RecomputeResult },
): ActionResult {
  const edge = result.edge;
  const gone = result.reopened.map(factKey);
  const unpaid = result.reopened.filter((f) => !isPaid(f)).map((f) => f.tick);
  return {
    player: {
      ...p,
      watched: p.watched.filter((f) => !gone.includes(factKey(f))),
      marks: { changedUnwatched: addSorted(p.marks.changedUnwatched, ...unpaid) },
      playhead: Math.min(p.playhead, edge),
    },
  };
}
