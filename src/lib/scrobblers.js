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
 * @property {ScrobblerErrors} errors Codes of the errors the extension handles
 */

/**
 * Error codes of a service.
 *
 * @typedef {Object} ScrobblerErrors
 * @property {Number} trackNotFound A track unknown to the service, which cannot be loved
 * @property {Array.<Number>} temporary The request may succeed later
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
    // https://www.last.fm/api/errorcodes
    errors: { trackNotFound: 6, temporary: [11, 16, 29] },
  },
  librefm: {
    id: 'librefm',
    name: 'Libre.fm',
    key: process.env.LIBRE_FM_KEY,
    secret: process.env.LIBRE_FM_SECRET,
    apiUrl: 'https://libre.fm/2.0/',
    authUrl: 'https://libre.fm/api/auth/',
    profileUrl: username => `https://libre.fm/user/${username}`,
    // https://github.com/someonewithpc/gnufm/blob/master/nixtape/2.0/index.php
    errors: { trackNotFound: 7, temporary: [11] },
  },
};

export const DEFAULT_SCROBBLER = 'lastfm';

/**
 * Value of `scrobbling.service` when the user chose no service.
 */
export const NO_SCROBBLER = 'none';

/**
 * Service chosen in the options, or null when the user chose none.
 *
 * @param {import('./preferences.js').default} preferences
 * @returns {Scrobbler?}
 */
export function activeScrobbler (preferences) {
  const id = preferences.get('scrobbling.service', DEFAULT_SCROBBLER);

  return id === NO_SCROBBLER ? null : scrobblers[id] ?? scrobblers[DEFAULT_SCROBBLER];
}
