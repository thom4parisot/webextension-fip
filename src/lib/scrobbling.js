import md5 from 'blueimp-md5';

/** @typedef {import('./scrobblers.js').Scrobbler} Scrobbler */

/**
 * Supported API Methods.
 * Enables `sendRequest` autoconf.
 *
 * @type {Object}
 */
const API_METHODS = {
  "track.scrobble": "POST",
  "track.updateNowPlaying": "POST",
  "track.love": "POST",
  "track.unlove": "POST",
  "track.getInfo": "GET",
  "auth.getSession": "GET"
};

/**
 * How long a request may last, in milliseconds: an overloaded service may never answer.
 */
const TIMEOUT = 2000;

/**
 * Delays between the attempts of a failed request, in milliseconds; it is given up after the last one.
 */
const RETRY_DELAYS = [30_000, 60_000, 60_000];

/**
 * Generate a signature for the HTTP Call, with the credentials of a service.
 *
 * @see http://www.last.fm/api/authspec#8
 * @param {Object} params Parameters to sign, without `format`
 * @param {Pick<Scrobbler, 'key' | 'secret'>} credentials
 * @returns {String}
 */
export function generateSignature(params, { key, secret }) {
  const signed = { ...params, api_key: key };
  delete signed.api_sig;

  const signature = Object.keys(signed).sort().reduce((previous, name) => {
    return previous + name + signed[name];
  }, '');

  return md5(signature + secret);
}

/**
 * A track as known to scrobbling services.
 *
 * @typedef {Object} ScrobblingTrack
 * @property {String} artist
 * @property {String} track Track title
 */

/**
 * Request refused by the scrobbling service, as opposed to a network failure.
 *
 * Two shapes of error:
 * - Last.fm, and GNU FM `report_failure()`: `{error: 9, message: 'Invalid session key'}`;
 * - GNU FM errors converted from XML: `{error: {code: '7', '#text': 'Invalid resource specified'}}`.
 *
 * @see https://www.last.fm/api/errorcodes
 * @see https://github.com/someonewithpc/gnufm/blob/master/nixtape/api/JSONEncoder.php
 */
export class ScrobblingError extends Error {
  constructor({ error, message }) {
    const code = Number(typeof error === 'object' ? error.code : error);
    const text = typeof error === 'object' ? error['#text'] : message;

    // the code tells what went wrong, such as 9 for an invalid session
    super(`${text} (code ${code})`);
    this.name = 'ScrobblingError';
    this.code = code;
  }
}

export default class ScrobblingAPI {
  /**
   * @param {Scrobbler?} service None when the user chose no service
   * @param {String=} token Session key
   */
  constructor(service, token) {
    this.service = service;
    this.session_key = token || null;
    /** @type {Function?} Called after each successful request: the service is reachable again */
    this.onSuccess = null;
  }

  /**
   * Indicate if we have the permission to use the API.
   *
   * @returns {Boolean}
   */
  isConfigured() {
    return ScrobblingAPI.isEnabled(this.service) && Boolean(this.session_key);
  }

  /**
   * Whether the extension was built with the credentials of a service.
   *
   * @param {Scrobbler} service
   * @returns {Boolean}
   */
  static isEnabled(service) {
    return Boolean(service?.key && service?.secret);
  }

  /**
   * Whether a failed request may succeed later: any failure but a refusal of the service, unless it says so.
   *
   * @param {Error} error
   * @returns {Boolean}
   */
  isTemporary(error) {
    return !(error instanceof ScrobblingError) || this.service.errors.temporary.includes(error.code);
  }

  /**
   * Send a request to the scrobbling service, retried while it fails for a temporary reason.
   * No retry while offline: it would fail the same way.
   *
   * @param {Object} data
   */
  async sendRequest(data) {
    for (const delay of [...RETRY_DELAYS, undefined]) {
      try {
        return await this.sendOnce(data);
      }
      catch (error) {
        const isOnline = globalThis.navigator?.onLine !== false;

        if (delay === undefined || !isOnline || !this.isTemporary(error)) {
          throw error;
        }

        await new Promise(resolve => setTimeout(resolve, Math.max(delay, (error.retryAfter ?? 0) * 1000)));
      }
    }
  }

  /**
   * Send a raw HTTP request to the scrobbling service.
   * Also applies some signature magic.
   *
   * @param {Object} data
   */
  sendOnce(data) {
    const method = API_METHODS[data.method];
    const { key } = this.service;

    return Promise.resolve()
      .then(() => {
        const params = { ...data, api_key: key, ...(this.session_key && { sk: this.session_key }) };

        return { ...params, format: 'json', api_sig: generateSignature(params, this.service) };
      })
      .then((payload) => {
        const params = new URLSearchParams(payload);
        const options = {
          method,
          mode: 'cors',
          body: method === 'POST' ? params : null,
          signal: AbortSignal.timeout(TIMEOUT),
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded'
          }
        };
        return fetch(`${this.service.apiUrl}?${method === 'GET' ? params : ''}`, options);
      })
      .then((response) => {
        // overloaded or down: Retry-After tells how many seconds to wait, if any
        if (response.status === 429 || response.status >= 500) {
          throw Object.assign(new Error(`HTTP ${response.status}`), { retryAfter: Number(response.headers?.get('Retry-After')) || 0 });
        }

        return response.json();
      })
      .then((response) => {
        if (response.error) {
          throw new ScrobblingError(response);
        }

        this.onSuccess?.();
        return response;
      });
  }

  /**
   * Retrieve the session key after a user authentication.
   *
   * @param {string} token
   */
  getSessionKey(token) {
    return this.sendRequest({ method: 'auth.getSession', token: token })
      .then(response => {
        return {
          sessionKey: response.session.key,
          userName: response.session.name
        };
      });
  }

  /**
   * Track the listening of a song.
   *
   * @see http://www.last.fm/api/show/track.updateNowPlaying
   * @param {ScrobblingTrack & {when: Number=}} params
   */
  scrobble(params) {
    const data = {
      "method": 'track.scrobble',
      "artist": params.artist,
      "track": params.track,
      "timestamp": parseInt((params.when || Date.now()) / 1000, 10),
      "chosenByUser": 0
    };

    return this.sendRequest(data);
  }

  /**
   * Update the "Now Playing" status.
   *
   * @see http://www.last.fm/api/show/track.updateNowPlaying
   * @param {ScrobblingTrack} params
   * @param {Function=} done Success callback
   */
  nowPlaying(params) {
    const data = {
      "method": 'track.updateNowPlaying',
      "artist": params.artist,
      "track": params.track
    };

    return this.sendRequest(data);
  }

  /**
   * Add a track to the user loved tracks.
   *
   * @see https://www.last.fm/api/show/track.love
   * @param {ScrobblingTrack} params
   */
  love({ artist, track }) {
    return this.sendRequest({ method: 'track.love', artist, track });
  }

  /**
   * Remove a track from the user loved tracks.
   *
   * @see https://www.last.fm/api/show/track.unlove
   * @param {ScrobblingTrack} params
   */
  unlove({ artist, track }) {
    return this.sendRequest({ method: 'track.unlove', artist, track });
  }

  /**
   * Tell if a user loves a track.
   *
   * @see https://www.last.fm/api/show/track.getInfo
   * Not retried: the popup asks again each time it opens.
   *
   * @param {ScrobblingTrack & {username: String}} params
   * @returns {Promise.<Boolean>}
   */
  isLoved({ artist, track, username }) {
    return this.sendOnce({ method: 'track.getInfo', artist, track, username })
      .then(response => response.track.userloved === '1');
  }
}
