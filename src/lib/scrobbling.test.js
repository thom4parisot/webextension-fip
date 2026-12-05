import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import md5 from 'blueimp-md5';

import ScrobblingAPI, { generateSignature } from './scrobbling.js';
import { scrobblers } from './scrobblers.js';
import fixtures from '../../resources/fixtures/livemeta.json' with { type: 'json' };

import {withLivemetaResponse} from './stations.js';
import Steps from './steps.js';

describe('ScrobblingAPI', function(){
  const song = Steps.getAll(withLivemetaResponse(fixtures))[0];

  /**
   * Replaces `fetch`, and returns the parameters of the request it received.
   */
  const mockRequest = t => {
    const request = t.mock.method(globalThis, 'fetch', () => Promise.resolve({json: () => ({})}));

    return () => {
      const [url, options] = request.mock.calls[0].arguments;

      return { url, method: options.method, params: Object.fromEntries(options.body) };
    };
  };

  const lastfm = scrobblers.lastfm;

  it('should be enabled with an API key and secret only', () => {
    assert.equal(ScrobblingAPI.isEnabled(lastfm), true);
    assert.equal(ScrobblingAPI.isEnabled({ ...lastfm, key: '' }), false);
    assert.equal(ScrobblingAPI.isEnabled({ ...lastfm, secret: '' }), false);
  });

  it('should sign parameters with the credentials of a service', () => {
    const params = { method: 'auth.getSession', token: 'abc' };

    assert.equal(generateSignature(params, { key: 'k', secret: 's' }), md5('api_keykmethodauth.getSessiontokenabcs'));
  });

  it('should send requests to the API of the given service', async (t) => {
    const getRequest = mockRequest(t);
    const service = { ...lastfm, key: 'other key', secret: 'other secret', apiUrl: 'https://scrobbler.test/2.0/' };

    await new ScrobblingAPI(service, 'dummy token').nowPlaying({ artist: song.authors, track: song.title });

    const { url, params } = getRequest();
    const signed = { ...params };
    delete signed.format;

    assert.equal(url, 'https://scrobbler.test/2.0/?');
    assert.equal(params.api_key, 'other key');
    assert.equal(params.api_sig, generateSignature(signed, service));
  });

  it('should not be configured without a session', () => {
    assert.equal(new ScrobblingAPI(lastfm).isConfigured(), false);
    assert.equal(new ScrobblingAPI(lastfm, 'dummy token').isConfigured(), true);
  });

  it('should hint a _now playing_ tune', async (t) => {
    const getRequest = mockRequest(t);

    await new ScrobblingAPI(lastfm, 'dummy token').nowPlaying({
      artist: song.authors,
      track: song.title,
    });

    const { url, method, params } = getRequest();

    assert.equal(url, 'https://ws.audioscrobbler.com/2.0/?');
    assert.equal(method, 'POST');
    assert.match(params.api_sig, /^[0-9a-f]{32}$/);
    assert.partialDeepStrictEqual(params, {
      method: 'track.updateNowPlaying',
      artist: 'Lee Fields',
      track: 'Ladies',
      sk: 'dummy token',
      format: 'json',
    });
  });

  it('should scrobble a tune', async (t) => {
    const getRequest = mockRequest(t);

    await new ScrobblingAPI(lastfm, 'dummy token').scrobble({
      artist: song.authors,
      track: song.title,
      when: 1794830063000,
    });

    assert.partialDeepStrictEqual(getRequest().params, {
      method: 'track.scrobble',
      artist: 'Lee Fields',
      track: 'Ladies',
      timestamp: '1794830063',
      sk: 'dummy token',
    });
  });

  for (const method of ['love', 'unlove']) {
    it(`should ${method} a tune`, async (t) => {
      const getRequest = mockRequest(t);

      await new ScrobblingAPI(lastfm, 'dummy token')[method]({ artist: song.authors, track: song.title });

      assert.equal(getRequest().method, 'POST');
      assert.partialDeepStrictEqual(getRequest().params, {
        method: `track.${method}`,
        artist: 'Lee Fields',
        track: 'Ladies',
        sk: 'dummy token',
      });
    });
  }

  it('should tell if a user loves a tune', async (t) => {
    const request = t.mock.method(globalThis, 'fetch', () => Promise.resolve({
      json: () => ({ track: { userloved: '1' } }),
    }));

    const loved = await new ScrobblingAPI(lastfm, 'dummy token').isLoved({ artist: song.authors, track: song.title, username: 'jane' });
    const [url, options] = request.mock.calls[0].arguments;

    assert.equal(loved, true);
    assert.equal(options.method, 'GET');
    assert.partialDeepStrictEqual(Object.fromEntries(new URL(url).searchParams), {
      method: 'track.getInfo',
      artist: 'Lee Fields',
      track: 'Ladies',
      username: 'jane',
    });
  });

  it('should reject a request refused by Last.fm, without retrying it', async (t) => {
    const request = t.mock.method(globalThis, 'fetch', () => Promise.resolve({
      json: () => ({ error: 9, message: 'Invalid session key' }),
    }));

    await assert.rejects(new ScrobblingAPI(lastfm, 'dummy token').love({ artist: song.authors, track: song.title }), {
      name: 'ScrobblingError',
      code: 9,
    });
    assert.equal(request.mock.callCount(), 1);
  });
  it('should read the errors of GNU FM, converted from XML', async (t) => {
    t.mock.method(globalThis, 'fetch', () => Promise.resolve({
      json: () => ({ error: { '#text': 'Invalid resource specified', code: '7' } }),
    }));

    await assert.rejects(new ScrobblingAPI(scrobblers.librefm, 'dummy token').love({ artist: song.authors, track: song.title }), {
      name: 'ScrobblingError',
      message: 'Invalid resource specified (code 7)',
      code: 7,
    });
  });
  it('should give up a request after 2 seconds', async (t) => {
    const timeout = t.mock.method(AbortSignal, 'timeout');
    const request = t.mock.method(globalThis, 'fetch', () => Promise.resolve({ json: () => ({}) }));

    await new ScrobblingAPI(lastfm, 'dummy token').love({ artist: song.authors, track: song.title });

    assert.deepStrictEqual(timeout.mock.calls[0].arguments, [2000]);
    assert.equal(request.mock.calls[0].arguments[1].signal, timeout.mock.calls[0].result);
  });
  describe('retries', () => {
    const flush = () => new Promise(resolve => setImmediate(resolve));
    const networkFailure = () => Promise.reject(new TypeError('fetch failed'));
    const unavailable = (status, headers = {}) => () => Promise.resolve({ ok: false, status, headers: new Headers(headers), json: () => { throw new SyntaxError('HTML page'); } });
    const success = () => Promise.resolve({ ok: true, status: 200, json: () => ({}) });

    /**
     * Moves the mocked clock forward, letting the pending promises settle.
     */
    const elapse = async (t, ms) => {
      await flush();
      t.mock.timers.tick(ms);
      await flush();
    };

    it('should retry a failed request after 30 seconds, 1 minute, then 1 minute, then give up', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const request = t.mock.method(globalThis, 'fetch', unavailable(503));

      const love = new ScrobblingAPI(lastfm, 'dummy token').love({ artist: song.authors, track: song.title });
      const result = assert.rejects(love, /HTTP 503/);

      await elapse(t, 29_999);
      assert.equal(request.mock.callCount(), 1);
      await elapse(t, 1);
      assert.equal(request.mock.callCount(), 2);
      await elapse(t, 60_000);
      assert.equal(request.mock.callCount(), 3);
      await elapse(t, 60_000);
      assert.equal(request.mock.callCount(), 4);

      await result;
    });

    it('should wait as long as the service asks to, when it is longer', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const request = t.mock.method(globalThis, 'fetch', success);
      request.mock.mockImplementationOnce(unavailable(429, { 'Retry-After': '90' }));

      const love = new ScrobblingAPI(lastfm, 'dummy token').love({ artist: song.authors, track: song.title });

      await elapse(t, 89_999);
      assert.equal(request.mock.callCount(), 1);
      await elapse(t, 1);
      await love;
      assert.equal(request.mock.callCount(), 2);
    });

    it('should retry after an error the service tells temporary', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const request = t.mock.method(globalThis, 'fetch', success);
      request.mock.mockImplementationOnce(() => Promise.resolve({ ok: true, status: 200, json: () => ({ error: { code: '11', '#text': 'Service offline' } }) }));

      const love = new ScrobblingAPI(scrobblers.librefm, 'dummy token').love({ artist: song.authors, track: song.title });
      await elapse(t, 30_000);
      await love;

      assert.equal(request.mock.callCount(), 2);
    });

    it('should not retry asking whether a track is loved: the popup asks again', async (t) => {
      const request = t.mock.method(globalThis, 'fetch', networkFailure);

      await assert.rejects(new ScrobblingAPI(lastfm, 'dummy token').isLoved({ artist: song.authors, track: song.title, username: 'jane' }), TypeError);
      assert.equal(request.mock.callCount(), 1);
    });

    it('should not retry while offline', async (t) => {
      const navigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
      Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });
      t.after(() => Object.defineProperty(globalThis, 'navigator', navigator));
      const request = t.mock.method(globalThis, 'fetch', networkFailure);

      await assert.rejects(new ScrobblingAPI(lastfm, 'dummy token').love({ artist: song.authors, track: song.title }), TypeError);
      assert.equal(request.mock.callCount(), 1);
    });

  });

  it('should tell once a request succeeded', async (t) => {
    t.mock.method(globalThis, 'fetch', () => Promise.resolve({ json: () => ({}) }));
    const client = new ScrobblingAPI(lastfm, 'dummy token');
    client.onSuccess = t.mock.fn();

    await client.love({ artist: song.authors, track: song.title });

    assert.equal(client.onSuccess.mock.callCount(), 1);
  });
});
