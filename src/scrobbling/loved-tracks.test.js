import assert from 'node:assert/strict';
import { beforeEach, describe, it, mock } from 'node:test';

import LovedTracks, { LOVED_TTL } from './loved-tracks.js';
import Queue from './queue.js';
import { ScrobblingError } from '../lib/scrobbling.js';
import Preferences from '../lib/preferences.js';
import { createStorage } from '../lib/test-doubles.js';
import { scrobblers } from '../lib/scrobblers.js';

const LADIES = { authors: 'Lee Fields', title: 'Ladies' };
const CAROUSEL = { authors: 'Vulfpeck', title: 'Carousel' };
const DAY = 24 * 60 * 60 * 1000;

function createClient (service = scrobblers.lastfm) {
  return {
    service,
    isConfigured: () => true,
    love: mock.fn(() => Promise.resolve({})),
    unlove: mock.fn(() => Promise.resolve({})),
    isLoved: mock.fn(() => Promise.resolve(true)),
    isTemporary: error => !(error instanceof ScrobblingError),
  };
}

describe('LovedTracks', function(){
  let preferences, client, lovedTracks;

  beforeEach(async function(){
    preferences = new Preferences(createStorage(), { length: 0 });
    await preferences.ready();
    await preferences.set('scrobbling.lastfm.username', 'jane');

    client = createClient();
    lovedTracks = new LovedTracks({ preferences, client, queue: new Queue({ preferences }) });
  });

  const state = () => lovedTracks.states['lee fields|ladies'];
  const queued = () => preferences.get('scrobbling.queue', []).map(call => call.method);

  describe('#love', () => {
    it('should show the state right away, then send it', async () => {
      const sending = lovedTracks.love(LADIES);
      assert.partialDeepStrictEqual(state(), { loved: true });

      await sending;
      assert.deepStrictEqual(client.love.mock.calls[0].arguments, [{ artist: 'Lee Fields', track: 'Ladies' }]);
      assert.deepStrictEqual(queued(), []);
    });

    it('should send only the last state of a burst: opposite actions cancel each other', async () => {
      lovedTracks.love(LADIES);
      lovedTracks.unlove(LADIES);
      await lovedTracks.love(LADIES);

      assert.equal(client.love.mock.callCount(), 1);
      assert.equal(client.unlove.mock.callCount(), 0);
    });

    it('should keep the action queued until the service receives it', async () => {
      client.isConfigured = () => false;
      await lovedTracks.unlove(LADIES);
      assert.deepStrictEqual(queued(), ['unlove']);

      client.isConfigured = () => true;
      await lovedTracks.flush();
      assert.equal(client.unlove.mock.callCount(), 1);
      assert.deepStrictEqual(queued(), []);
    });

    it('should undo an action refused by the service, and log it', async (t) => {
      const log = t.mock.method(console, 'error', () => {});
      client.love.mock.mockImplementationOnce(() => Promise.reject(new ScrobblingError({ error: 9, message: 'Invalid session key' })));

      await lovedTracks.love(LADIES);

      assert.partialDeepStrictEqual(state(), { loved: false });
      assert.match(log.mock.calls[0].arguments[0].message, /Invalid session key \(code 9\)/);
    });

    it('should only show the state without a chosen service', async () => {
      client.service = null;
      client.isConfigured = () => false;

      await lovedTracks.love(LADIES);

      assert.partialDeepStrictEqual(state(), { loved: true });
      assert.deepStrictEqual(queued(), []);
    });
  });

  describe('#refresh', () => {
    it('should ask the service about a track, even cached', async () => {
      client.isLoved.mock.mockImplementationOnce(() => Promise.resolve(false));
      await lovedTracks.refresh(LADIES);
      assert.partialDeepStrictEqual(state(), { loved: false });

      await lovedTracks.refresh(LADIES);
      assert.deepStrictEqual(client.isLoved.mock.calls[1].arguments, [{ artist: 'Lee Fields', track: 'Ladies', username: 'jane' }]);
      assert.partialDeepStrictEqual(state(), { loved: true });
    });

    it('should not ask without a session, a username, or authors', async () => {
      await lovedTracks.refresh({ title: 'Jingle' });
      await preferences.del('scrobbling.lastfm.username');
      await lovedTracks.refresh(LADIES);
      client.isConfigured = () => false;
      await lovedTracks.refresh(LADIES);

      assert.equal(client.isLoved.mock.callCount(), 0);
    });

    it('should remember a track unknown to the service as not loved, with the error code of each service', async () => {
      await preferences.set('scrobbling.librefm.username', 'jane');
      client = createClient(scrobblers.librefm);
      lovedTracks = new LovedTracks({ preferences, client, queue: new Queue({ preferences }) });
      client.isLoved.mock.mockImplementationOnce(() => Promise.reject(new ScrobblingError({ error: { code: '7', '#text': 'Invalid resource specified' } })));

      await lovedTracks.refresh(LADIES);

      assert.partialDeepStrictEqual(state(), { loved: false });
    });

    it('should cache nothing after another refusal, or a network failure', async (t) => {
      const log = t.mock.method(console, 'error', () => {});
      client.isLoved.mock.mockImplementationOnce(() => Promise.reject(new ScrobblingError({ error: 9, message: 'Invalid session key' })));
      client.isLoved.mock.mockImplementationOnce(() => Promise.reject(new TypeError('fetch failed')), 1);

      await lovedTracks.refresh(LADIES);
      await lovedTracks.refresh(LADIES);

      assert.equal(state(), undefined);
      assert.equal(log.mock.callCount(), 2);
    });

    it('should keep a pending action, even when changed while the service was asked', async () => {
      let answer;
      client.isConfigured = () => false;
      await lovedTracks.unlove(CAROUSEL);
      client.isConfigured = () => true;
      client.isLoved.mock.mockImplementationOnce(() => new Promise(resolve => answer = resolve));

      await lovedTracks.refresh(CAROUSEL);
      const asking = lovedTracks.refresh(LADIES);
      client.isConfigured = () => false;
      await lovedTracks.unlove(LADIES);
      answer(true);
      await asking;

      assert.equal(client.isLoved.mock.callCount(), 1);
      assert.partialDeepStrictEqual(state(), { loved: false });
    });
  });

  it('should drop expired states, but those waiting in the queue', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 0 });
    client.isConfigured = () => false;
    await lovedTracks.love(LADIES);
    client.isConfigured = () => true;
    await lovedTracks.refresh(CAROUSEL);

    t.mock.timers.setTime(LOVED_TTL + DAY);
    client.isConfigured = () => false;
    await lovedTracks.unlove({ authors: 'Jungle', title: 'Busy Earnin' });

    assert.deepStrictEqual(Object.keys(lovedTracks.states).sort(), ['jungle|busy earnin', 'lee fields|ladies']);
  });
});
