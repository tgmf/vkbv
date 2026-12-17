// Saving (04 §9): save, reload, continue gives the same state; anything that is not a valid save loads
// as null.
import { describe, expect, it } from 'vitest';
import { readChapterDir } from '../../src/cli/files';
import { TUNING_FILE } from '../../src/content/chapter1';
import { inspect, playCard } from '../../src/player/actions';
import {
  deserialize,
  load,
  SAVE_KEY,
  serialize,
  store,
  type Settings,
} from '../../src/player/save';
import type { Content } from '../../src/sim/types';
import { tiny, TINY_DIR } from '../sim/helpers';
import { driver } from '../helpers/playthrough';

const files = { chapter: readChapterDir(TINY_DIR), tuning: TUNING_FILE, pinsets: { sets: {} } };
const settings: Settings = {
  lang: 'ru',
  textSize: 125,
  reducedMotion: 'system',
  focusLayer: true,
  assist: false,
  volume: 80,
  telemetry: false,
  journalPinned: true,
};

/** A fake storage, as `localStorage` would be. */
const memory = () => {
  const m: Record<string, string> = {};
  return {
    getItem: (k: string) => m[k] ?? null,
    setItem: (k: string, v: string) => void (m[k] = v),
    m,
  };
};

describe('save, reload, continue (04 §9)', () => {
  it('gives a deep-equal state, and continuing gives the same day', () => {
    const a = driver(files);
    a.start(1, 1);
    a.act((p, v, c) => inspect(p, v, c, { object: 'mat' }));
    a.playTo(12);
    a.act((p, v, c) => playCard(p, v, c, { card: 'shift', target: { cat: 'hero' } }));
    a.playTo(20);
    a.scrubTo(15);
    const storage = memory();
    store(storage, a.player, settings);
    expect(Object.keys(storage.m)).toEqual([SAVE_KEY]);
    const saved = load(storage, tiny);
    expect(saved).toEqual({ player: a.player, settings });
    // reload: a new session re-runs from tick 0 to the frontier limit, then plays on
    const b = driver(files);
    b.start(1, 1);
    if (!saved) throw new Error('no save');
    b.player = saved.player;
    b.view = b.rerun();
    expect(b.view.edge).toBe(a.view.edge);
    a.playTo(40);
    b.playTo(40);
    expect(b.player).toEqual(a.player);
  });

  it('a corrupted string loads as null', () => {
    const p = driver(files);
    p.start(1, 1);
    const good = serialize(p.player, settings);
    expect(deserialize(good, tiny)).toEqual({ player: p.player, settings });
    // what was shown once per playthrough comes back with it (06 §7, §9)
    const shown = { ...p.player, seen: ['end', 'teaser', 'watch'] };
    expect(deserialize(serialize(shown, settings), tiny)).toEqual({ player: shown, settings });
    for (const bad of [
      '',
      'not json',
      good.slice(0, -3),
      JSON.stringify({ player: p.player }),
      JSON.stringify({ player: { ...p.player, charge: 1.5 }, settings }),
      JSON.stringify({ player: { ...p.player, v: 1 }, settings }),
      JSON.stringify({ player: { ...p.player, afterglow: -0.5 }, settings }),
      JSON.stringify({ player: { ...p.player, seen: [1] }, settings }),
      JSON.stringify({ player: p.player, settings: { ...settings, textSize: 110 } }),
    ])
      expect(deserialize(bad, tiny)).toBeNull();
    expect(load(memory(), tiny)).toBeNull();
  });

  it('a save from before M8, without the telemetry setting, loads with it on', () => {
    const p = driver(files);
    p.start(1, 1);
    const old: Partial<Settings> = { ...settings };
    delete old.telemetry;
    const got = deserialize(JSON.stringify({ player: p.player, settings: old }), tiny);
    expect(got?.settings).toEqual({ ...settings, telemetry: true });
  });

  it('a save from before M8.7, without the journal pinned setting, loads with it off', () => {
    const p = driver(files);
    p.start(1, 1);
    const old: Partial<Settings> = { ...settings };
    delete old.journalPinned;
    const got = deserialize(JSON.stringify({ player: p.player, settings: old }), tiny);
    expect(got?.settings).toEqual({ ...settings, journalPinned: false });
  });

  it('a v 2 save (before M8.4) loads as v 4: afterglow 0, unique cards out of spent, played 0 (04 §9)', () => {
    const d = driver(files);
    d.start(1, 1);
    const poke = tiny.card['poke'];
    const scare = tiny.card['scare'];
    if (!poke || !scare) throw new Error('no cards');
    const unique: Content = {
      ...tiny,
      card: { ...tiny.card, poke: { ...poke, unique: true }, scare: { ...scare, unique: true } },
    };
    const pin = {
      id: 'pin1',
      seq: 1,
      tick: 3,
      kind: 'card' as const,
      card: 'poke',
      target: { cat: 'hero' },
      special: false,
    };
    // v 2 spent unique cards under every rule: poke with its pin in the log, scare without
    const { story, pastTicks, storylets } = d.player.frontier;
    const v3Frontier = { story, pastTicks, storylets };
    const v2 = {
      ...d.player,
      afterglow: undefined,
      frontier: v3Frontier,
      v: 2,
      pins: [pin],
      nextSeq: 2,
      cards: {
        ...d.player.cards,
        poke: { zone: 'spent' },
        scare: { zone: 'spent' },
        shift: { zone: 'spent' },
      },
    };
    const got = deserialize(JSON.stringify({ player: v2, settings }), unique);
    expect(got?.player).toEqual({
      ...d.player,
      v: 4,
      afterglow: 0,
      pins: [pin],
      nextSeq: 2,
      cards: {
        ...d.player.cards,
        poke: { zone: 'pinned', pin: 'pin1' },
        scare: { zone: 'hand' },
        shift: { zone: 'spent' }, // an ordinary card stays where its rule put it
      },
    });
    // a v 2 save carrying afterglow is not a v 2 save
    expect(
      deserialize(JSON.stringify({ player: { ...v2, afterglow: 0 }, settings }), unique),
    ).toBeNull();
  });

  it('a v 3 save (M8.4) loads as v 4: played is its latest watched fact’s tick (04 §9)', () => {
    const d = driver(files);
    d.start(1, 1);
    d.playTo(20);
    d.scrubTo(8);
    expect(d.player.frontier.played).toBe(20);
    const { story, pastTicks, storylets } = d.player.frontier;
    const v3 = { ...d.player, v: 3, frontier: { story, pastTicks, storylets } };
    const got = deserialize(JSON.stringify({ player: v3, settings }), tiny);
    // the fact of the tick just played is that tick's predecessor: the latest is 19 at playhead 20
    const latest = Math.max(...d.player.watched.map((f) => f.tick));
    expect(latest).toBe(19);
    expect(got?.player).toEqual({
      ...d.player,
      frontier: { ...d.player.frontier, played: latest },
    });
    // a v 3 save carrying played is not a v 3 save
    expect(
      deserialize(
        JSON.stringify({ player: { ...v3, frontier: d.player.frontier }, settings }),
        tiny,
      ),
    ).toBeNull();
  });
});
