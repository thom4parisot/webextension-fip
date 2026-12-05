import assert from 'node:assert/strict';
import { beforeEach, describe, it, mock } from 'node:test';

import ScrobblingController from './controller.js';
import Preferences from '../lib/preferences.js';
import { createStorage } from '../lib/test-doubles.js';

const LADIES = { authors: 'Lee Fields', title: 'Ladies' };

/**
 * Lets the requests prepared in the background reach `fetch`.
 */
const settle = () => new Promise(resolve => setImmediate(resolve));

/**
 * `browser.identity` double: the user grants access, and is sent back with `token`.
 */
function createIdentity (token = 'auth token') {
  return {
    getRedirectURL: path => `https://extension.test/${path}`,
    launchWebAuthFlow: mock.fn(() => Promise.resolve(`https://extension.test/auth.html?token=${token}`)),
  };
}

describe('ScrobblingController', function(){
  let preferences, identity, controller, request;

  beforeEach(async function(t){
    preferences = new Preferences(createStorage(), { length: 0 });
    await preferences.ready();
    await preferences.setAll({
      'scrobbling.lastfm.token': 'lastfm session',
      'scrobbling.lastfm.username': 'jane',
    });

    identity = createIdentity();
    request = t.mock.method(globalThis, 'fetch', () => Promise.resolve({
      json: () => ({ session: { key: 'new session', name: 'john' }, track: { userloved: '0' } }),
    }));
    controller = ScrobblingController.init({ preferences, identity });
  });

  const requestedUrls = () => request.mock.calls.map(call => new URL(call.arguments[0]).origin);

  it('should scrobble to Last.fm by default', async () => {
    controller.processNowPlaying(LADIES);
    await settle();

    assert.deepStrictEqual(requestedUrls(), ['https://ws.audioscrobbler.com']);
    assert.equal(Object.fromEntries(request.mock.calls[0].arguments[1].body).sk, 'lastfm session');
  });

  it('should scrobble to the service chosen in the options', async () => {
    await preferences.setAll({ 'scrobbling.librefm.token': 'librefm session', 'scrobbling.service': 'librefm' });

    controller.processNowPlaying(LADIES);
    await settle();

    assert.deepStrictEqual(requestedUrls(), ['https://libre.fm']);
    assert.equal(Object.fromEntries(request.mock.calls[0].arguments[1].body).sk, 'librefm session');
  });

  it('should keep the session of the other service', async () => {
    await preferences.setAll({ 'scrobbling.librefm.token': 'librefm session', 'scrobbling.service': 'librefm' });
    await preferences.set('scrobbling.service', 'lastfm');

    controller.processNowPlaying(LADIES);
    await settle();

    assert.deepStrictEqual(requestedUrls(), ['https://ws.audioscrobbler.com']);
    assert.equal(preferences.get('scrobbling.librefm.token'), 'librefm session');
  });

  it('should send nothing without a session on the chosen service', async () => {
    await preferences.set('scrobbling.service', 'librefm');

    controller.processNowPlaying(LADIES);
    await controller.handleMessage({ 'scrobbling.refresh': LADIES });
    await settle();

    assert.equal(request.mock.callCount(), 0);
  });

  it('should send nothing when no service is chosen', async () => {
    await preferences.set('scrobbling.service', 'none');

    controller.processNowPlaying(LADIES);
    await controller.handleMessage({ 'scrobbling.refresh': LADIES });
    await controller.handleMessage({ 'scrobbling.love': LADIES });
    await settle();

    assert.equal(request.mock.callCount(), 0);
  });

  describe('#scrobble', () => {
    const onAir = () => [{ ...LADIES, start_time: Date.now() - 60_000, end_time: Date.now() + 60_000 }];

    beforeEach(() => preferences.set('radio.state', 'PLAYING'));

    it('should scrobble once the user enabled it', async () => {
      await preferences.set('scrobbling.enabled', true);

      controller.scrobble(onAir());
      await settle();

      assert.deepStrictEqual(requestedUrls(), ['https://ws.audioscrobbler.com']);
    });

    it('should not scrobble until the user enabled it', async () => {
      controller.scrobble(onAir());
      await settle();

      assert.equal(request.mock.callCount(), 0);
    });

    it('should not scrobble once the user disabled it', async () => {
      await preferences.set('scrobbling.enabled', false);

      controller.scrobble(onAir());
      await settle();

      assert.equal(request.mock.callCount(), 0);
    });
  });

  it('should not ask the loved tracks in the background: only the popup asks', async () => {
    await preferences.set('scrobbling.lastfm.username', 'jane');

    await controller.flushLovedTracks();
    await settle();

    assert.equal(request.mock.callCount(), 0);
  });

  describe('queue', () => {
    const CAROUSEL = { authors: 'Vulfpeck', title: 'Carousel' };
    const methods = () => request.mock.calls.map(call => Object.fromEntries(call.arguments[1].body ?? new URL(call.arguments[0]).searchParams).method);

    const goOffline = (t) => {
      const navigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
      Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });
      t.after(() => Object.defineProperty(globalThis, 'navigator', navigator));

      return () => Object.defineProperty(globalThis, 'navigator', navigator);
    };

    it('should keep a scrobble while offline, then send it once another request succeeds', async (t) => {
      const goOnline = goOffline(t);

      controller.previousBroadcast = LADIES;
      controller.processScrobbling(CAROUSEL);
      await settle();
      assert.partialDeepStrictEqual(preferences.get('scrobbling.queue'), [{ service: 'lastfm', method: 'scrobble', params: { artist: 'Lee Fields', track: 'Ladies' } }]);

      goOnline();
      controller.processNowPlaying(CAROUSEL);
      await settle();
      await settle();

      assert.deepStrictEqual(methods(), ['track.updateNowPlaying', 'track.scrobble']);
      assert.deepStrictEqual(preferences.get('scrobbling.queue'), []);
    });

    it('should not send the queue while the radio is errored', async () => {
      await preferences.set('radio.state', 'ERRORED');
      await preferences.set('scrobbling.queue', [{ id: '1', service: 'lastfm', method: 'scrobble', params: { artist: 'Lee Fields', track: 'Ladies', when: 1000 } }]);

      controller.processNowPlaying(CAROUSEL);
      await settle();
      await settle();

      assert.deepStrictEqual(methods(), ['track.updateNowPlaying']);
    });
  });

  it('should forget the loved tracks of the previous service', async () => {
    await preferences.set('scrobbling.loved', { 'lee fields|ladies': { loved: true } });
    await preferences.set('scrobbling.service', 'librefm');

    assert.equal(preferences.get('scrobbling.loved'), null);
  });

  it('should ask the loved tracks of the chosen service user', async () => {
    await preferences.setAll({
      'scrobbling.librefm.token': 'librefm session',
      'scrobbling.librefm.username': 'john',
      'scrobbling.service': 'librefm',
    });

    await controller.handleMessage({ 'scrobbling.refresh': LADIES });
    await settle();

    const url = new URL(request.mock.calls[0].arguments[0]);
    assert.equal(url.origin, 'https://libre.fm');
    assert.equal(url.searchParams.get('username'), 'john');
  });

  it('should stop sending once disconnected', async () => {
    await preferences.del('scrobbling.lastfm.token');

    controller.processNowPlaying(LADIES);
    await settle();

    assert.equal(request.mock.callCount(), 0);
  });

  describe('authentication', () => {
    it('should send the user to the authorization page of a service', async () => {
      await controller.handleMessage({ 'scrobbling.auth.request': 'librefm' });

      const [{ url, interactive }] = identity.launchWebAuthFlow.mock.calls[0].arguments;
      const authUrl = new URL(url);

      assert.equal(interactive, true);
      assert.equal(authUrl.origin + authUrl.pathname, 'https://libre.fm/api/auth/');
      assert.equal(authUrl.searchParams.get('api_key'), 'test');
      assert.equal(authUrl.searchParams.get('cb'), 'https://extension.test/auth.html');
    });

    it('should save the session for the service which asked for it, without enabling scrobbling', async () => {
      await controller.handleMessage({ 'scrobbling.auth.request': 'librefm' });

      assert.deepStrictEqual(requestedUrls(), ['https://libre.fm']);
      assert.equal(new URL(request.mock.calls[0].arguments[0]).searchParams.get('token'), 'auth token');
      assert.equal(preferences.get('scrobbling.librefm.token'), 'new session');
      assert.equal(preferences.get('scrobbling.librefm.username'), 'john');
      assert.equal(preferences.get('scrobbling.lastfm.token'), 'lastfm session');
      assert.equal(preferences.get('scrobbling.enabled'), null);
    });

    it('should save the session for that service, even when the user switched meanwhile', async () => {
      let grant;
      identity.launchWebAuthFlow.mock.mockImplementationOnce(() => new Promise(resolve => grant = resolve));

      const authentication = controller.handleMessage({ 'scrobbling.auth.request': 'librefm' });
      await preferences.set('scrobbling.service', 'lastfm');
      grant('https://extension.test/auth.html?token=auth token');
      await authentication;

      assert.equal(preferences.get('scrobbling.librefm.token'), 'new session');
      assert.equal(preferences.get('scrobbling.lastfm.token'), 'lastfm session');
    });

    it('should ignore an unknown service', async () => {
      await controller.handleMessage({ 'scrobbling.auth.request': 'myspace' });

      assert.equal(identity.launchWebAuthFlow.mock.callCount(), 0);
    });
  });
});
