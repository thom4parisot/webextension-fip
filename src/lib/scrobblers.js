/**
 * A service which receives the scrobbles, with the Last.fm API.
 *
 * @typedef {Object} Scrobbler
 * @property {String} id
 * @property {String} name Shown to the user
 * @property {String} key API key, empty when the extension is built without it
 * @property {String} secret API secret, empty when the extension is built without it
 * @property {String} apiUrl
 * @property {String} authUrl Where the user grants access to the extension
 * @property {(username: String) => String} profileUrl
 */

/**
 * Supported scrobbling services, by id.
 *
 * @type {Object.<String, Scrobbler>}
 */
export const scrobblers = {
  lastfm: {
    id: 'lastfm',
    name: 'Last.fm',
    key: process.env.LAST_FM_KEY,
    secret: process.env.LAST_FM_SECRET,
    apiUrl: 'https://ws.audioscrobbler.com/2.0/',
    authUrl: 'https://www.last.fm/api/auth/',
    profileUrl: username => `https://www.last.fm/user/${username}`,
  },
  librefm: {
    id: 'librefm',
    name: 'Libre.fm',
    key: process.env.LIBRE_FM_KEY,
    secret: process.env.LIBRE_FM_SECRET,
    apiUrl: 'https://libre.fm/2.0/',
    authUrl: 'https://libre.fm/api/auth/',
    profileUrl: username => `https://libre.fm/user/${username}`,
  },
};

export const DEFAULT_SCROBBLER = 'lastfm';

/**
 * Service chosen in the options.
 *
 * @param {import('./preferences.js').default} preferences
 * @returns {Scrobbler}
 */
export function activeScrobbler (preferences) {
  return scrobblers[preferences.get('scrobbling.service', DEFAULT_SCROBBLER)] ?? scrobblers[DEFAULT_SCROBBLER];
}
