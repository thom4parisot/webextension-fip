import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import ScrobblingAPI from './scrobbling.js';
import { activeScrobbler, scrobblers } from './scrobblers.js';

describe('scrobblers', function(){
  it('should describe Last.fm', () => {
    assert.partialDeepStrictEqual(scrobblers.lastfm, {
      id: 'lastfm',
      name: 'Last.fm',
      apiUrl: 'https://ws.audioscrobbler.com/2.0/',
      authUrl: 'https://www.last.fm/api/auth/',
    });
    assert.equal(scrobblers.lastfm.profileUrl('jane'), 'https://www.last.fm/user/jane');
  });

  it('should describe Libre.fm', () => {
    assert.partialDeepStrictEqual(scrobblers.librefm, {
      id: 'librefm',
      name: 'Libre.fm',
      apiUrl: 'https://libre.fm/2.0/',
      authUrl: 'https://libre.fm/api/auth/',
    });
    assert.equal(scrobblers.librefm.profileUrl('jane'), 'https://libre.fm/user/jane');
  });

  it('should tell the service chosen in the options', () => {
    const preferences = values => ({ get: (key, fallback) => values[key] ?? fallback });

    assert.equal(activeScrobbler(preferences({})), scrobblers.lastfm);
    assert.equal(activeScrobbler(preferences({ 'scrobbling.service': 'librefm' })), scrobblers.librefm);
    assert.equal(activeScrobbler(preferences({ 'scrobbling.service': 'none' })), null);
  });

  it('should be enabled with the keys given at build time', () => {
    assert.equal(ScrobblingAPI.isEnabled(scrobblers.lastfm), true);
    assert.equal(ScrobblingAPI.isEnabled(scrobblers.librefm), true);
  });
});
