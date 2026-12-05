import assert from 'node:assert/strict';
import { beforeEach, describe, it, mock } from 'node:test';

import Queue from './queue.js';
import { ScrobblingError } from '../lib/scrobbling.js';
import { scrobblers } from '../lib/scrobblers.js';
import Preferences from '../lib/preferences.js';
import { createStorage } from '../lib/test-doubles.js';

const LADIES = { artist: 'Lee Fields', track: 'Ladies' };
const CAROUSEL = { artist: 'Vulfpeck', track: 'Carousel' };

function createClient (service = scrobblers.lastfm) {
  return {
    service,
    isConfigured: () => true,
    scrobble: mock.fn(() => Promise.resolve({})),
    love: mock.fn(() => Promise.resolve({})),
    unlove: mock.fn(() => Promise.resolve({})),
    isTemporary: error => !(error instanceof ScrobblingError),
  };
}

describe('Queue', function(){
  let preferences, client, queue;

  beforeEach(async function(){
    preferences = new Preferences(createStorage(), { length: 0 });
    await preferences.ready();

    client = createClient();
    queue = new Queue({ preferences });
  });

  it('should store the calls in the scrobbling.queue preference, send them in order, then forget them', async () => {
    queue.add({ service: 'lastfm', method: 'scrobble', params: LADIES });
    queue.add({ service: 'lastfm', method: 'love', params: CAROUSEL });
    assert.partialDeepStrictEqual(preferences.get('scrobbling.queue'), [{ service: 'lastfm', method: 'scrobble', params: LADIES }, { method: 'love' }]);

    await queue.replay(client);

    assert.deepStrictEqual(client.scrobble.mock.calls[0].arguments, [LADIES]);
    assert.deepStrictEqual(client.love.mock.calls[0].arguments, [CAROUSEL]);
    assert.deepStrictEqual(queue.items, []);
  });

  it('should keep the calls, and stop, after a temporary failure', async () => {
    client.scrobble.mock.mockImplementationOnce(() => Promise.reject(new TypeError('fetch failed')));
    queue.add({ service: 'lastfm', method: 'scrobble', params: LADIES });
    queue.add({ service: 'lastfm', method: 'love', params: CAROUSEL });

    await queue.replay(client);

    assert.equal(client.love.mock.callCount(), 0);
    assert.equal(queue.items.length, 2);
  });

  it('should forget a call refused by the service, then go on, telling whether each call was sent', async (t) => {
    t.mock.method(console, 'error', () => {});
    const settled = mock.fn();
    queue.onSettled(settled);
    client.love.mock.mockImplementationOnce(() => Promise.reject(new ScrobblingError({ error: 9, message: 'Invalid session key' })));
    queue.add({ service: 'lastfm', method: 'love', params: LADIES });
    queue.add({ service: 'lastfm', method: 'love', params: CAROUSEL });

    await queue.replay(client);

    assert.deepStrictEqual(settled.mock.calls.map(({ arguments: [item, sent] }) => [item.params.track, sent]), [['Ladies', false], ['Carousel', true]]);
    assert.deepStrictEqual(queue.items, []);
  });

  it('should only send the calls of the service of the client', async () => {
    queue.add({ service: 'librefm', method: 'scrobble', params: LADIES });
    queue.add({ service: 'lastfm', method: 'scrobble', params: CAROUSEL });

    await queue.replay(client);

    assert.deepStrictEqual(client.scrobble.mock.calls.map(call => call.arguments[0]), [CAROUSEL]);
    assert.partialDeepStrictEqual(queue.items, [{ service: 'librefm' }]);
  });

  it('should send nothing without a session, or when it cannot replay', async () => {
    queue = new Queue({ preferences, canReplay: () => false });
    queue.add({ service: 'lastfm', method: 'scrobble', params: LADIES });

    await queue.replay(client);
    client.isConfigured = () => false;
    await queue.replay(client);

    assert.equal(client.scrobble.mock.callCount(), 0);
  });

  it('should send the calls added while replaying', async () => {
    let answer;
    client.scrobble.mock.mockImplementationOnce(() => new Promise(resolve => answer = resolve));
    queue.add({ service: 'lastfm', method: 'scrobble', params: LADIES });

    const replaying = queue.replay(client);
    queue.add({ service: 'lastfm', method: 'love', params: CAROUSEL });
    const again = queue.replay(client);
    await new Promise(resolve => setImmediate(resolve)); // the first call is being sent
    answer({});
    await Promise.all([replaying, again]);

    assert.equal(client.love.mock.callCount(), 1);
    assert.deepStrictEqual(queue.items, []);
  });

  it('should cancel a queued love with an unlove of the same track on the same service, and the other way round', () => {
    assert.equal(queue.add({ service: 'lastfm', method: 'love', params: LADIES }), true);
    assert.equal(queue.add({ service: 'librefm', method: 'unlove', params: LADIES }), true);
    assert.equal(queue.add({ service: 'lastfm', method: 'unlove', params: { artist: 'LEE FIELDS', track: 'ladies' } }), false);

    assert.partialDeepStrictEqual(queue.items, [{ service: 'librefm' }]);
  });
});
