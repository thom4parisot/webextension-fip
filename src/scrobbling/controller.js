import debug from '../lib/debug.js';
import {states} from '../lib/radio.js';
import Steps, {artistOf} from '../lib/steps.js';
import ScrobblingAPI from '../lib/scrobbling.js';
import { activeScrobbler, scrobblers } from '../lib/scrobblers.js';
import LovedTracks from './loved-tracks.js';
import Queue from './queue.js';

/** @typedef {import('../lib/stations.js').Step} Step */
/** @typedef {import('../lib/scrobblers.js').Scrobbler} Scrobbler */

const TOKEN_KEYS = Object.keys(scrobblers).map(id => `scrobbling.${id}.token`);

export default class ScrobblingController {
  /**
   * @param {Object} options
   * @param {import('../lib/preferences.js').default} options.preferences
   * @param {browser.identity} options.identity Where the user grants access to a service
   */
  constructor ({ preferences, identity }) {
    this.previousBroadcast = {};
    this.preferences = preferences;
    this.identity = identity;

    // no replay while offline, nor while the radio fails to play: the network is likely down
    this.queue = new Queue({
      preferences,
      canReplay: () => globalThis.navigator?.onLine !== false && preferences.get('radio.state') !== states.ERRORED,
    });
    this.client = this.createClient();
    this.lovedTracks = new LovedTracks({ preferences, client: this.client, queue: this.queue });

    // each service keeps its session: switching does not disconnect from the other one
    // the loved tracks belong to the previous service: they are asked again to the new one
    preferences.onChange(['scrobbling.service'], () => {
      this.useClient(this.createClient());
      preferences.del('scrobbling.loved').catch(debug);
    });

    // starts or stops scrobbling as soon as the user connects or disconnects
    preferences.onChange(TOKEN_KEYS, () => this.useClient(this.createClient()));
  }

  static init(options) {
    return new ScrobblingController(options);
  }

  /**
   * Client of the service chosen in the options, with its session if any.
   * Without a chosen service, the client is never configured: it sends nothing.
   *
   * @returns {ScrobblingAPI}
   */
  createClient() {
    const service = activeScrobbler(this.preferences);
    const client = new ScrobblingAPI(service, service && this.preferences.get(`scrobbling.${service.id}.token`));

    // the service answers again: the queued calls may reach it
    client.onSuccess = () => this.queue.replay(client);

    return client;
  }

  useClient(client) {
    this.client = client;
    this.lovedTracks.client = client;
  }

  /**
   * Sends the user to the authorization page of a service, then saves the session it grants.
   *
   * @param {String} id Service id
   * @returns {Promise}
   */
  authenticate(id) {
    const service = scrobblers[id];

    if (!ScrobblingAPI.isEnabled(service)) {
      return Promise.resolve();
    }

    const url = new URL(service.authUrl);
    url.searchParams.set('api_key', service.key);
    url.searchParams.set('cb', this.identity.getRedirectURL('auth.html'));

    return this.identity.launchWebAuthFlow({ interactive: true, url: url.toString() })
      .then(responseUrl => this.handleAuthResponse(responseUrl, service))
      .catch(debug);
  }

  /**
   * Saves the session granted by a service: the one which asked for it, even if the user chose another one meanwhile.
   *
   * @param {String} responseUrl
   * @param {Scrobbler} service
   * @returns {Promise}
   */
  handleAuthResponse(responseUrl, service) {
    const token = new URL(responseUrl).searchParams.get('token');

    if (!token) {
      return Promise.resolve();
    }

    return new ScrobblingAPI(service).getSessionKey(token).then(({ sessionKey, userName }) => {
      return this.preferences.setAll({
        [`scrobbling.${service.id}.token`]: sessionKey,
        [`scrobbling.${service.id}.username`]: userName,
      });
    });
  }

  scrobble(steps) {
    const radioState = this.preferences.get('radio.state');
    // only once the user enabled it: the loved tracks work anyway
    const isScrobblingEnabled = this.preferences.get('scrobbling.enabled') === true;

    if (radioState !== states.PLAYING || !isScrobblingEnabled) {
      return;
    }

    const current = Steps.getCurrent(steps);

    this.processNowPlaying(current);
    this.processScrobbling(current);

    if (current && current.title !== this.previousBroadcast.title) {
      this.previousBroadcast = current;
    }
  }

  /**
   * Retries the pending loved tracks.
   * Whether a track is loved is only asked by the popup, for the track it shows.
   *
   * @returns {Promise}
   */
  flushLovedTracks() {
    return this.lovedTracks.flush();
  }

  /**
   * Handles the messages sent by the popup and the options page.
   *
   * @param {Object} message
   * @returns {Promise}
   */
  handleMessage(message) {
    if ('scrobbling.auth.request' in message) {
      return this.authenticate(message['scrobbling.auth.request']);
    }

    if ('scrobbling.love' in message) {
      this.lovedTracks.love(message['scrobbling.love']);
    }

    if ('scrobbling.unlove' in message) {
      this.lovedTracks.unlove(message['scrobbling.unlove']);
    }

    if ('scrobbling.refresh' in message) {
      this.lovedTracks.refresh(message['scrobbling.refresh']);
    }

    return Promise.resolve();
  }

  processNowPlaying(step) {
    if (!this.client.isConfigured() || !step) {
      return;
    }

    const previous = this.previousBroadcast;

    if (step && step.authors && step.title !== previous.title && step.authors !== previous.authors) {
      this.client.nowPlaying({
        artist: artistOf(step),
        track: step.title
      });
    }
  }

  processScrobbling(step) {
    if (!this.client.isConfigured() || !step) {
      return;
    }

    var previous = this.previousBroadcast;

    if (step && previous.authors && step.title !== previous.title && step.authors !== previous.authors) {
      this.queue.add({
        service: this.client.service.id,
        method: 'scrobble',
        params: {
          artist: artistOf(previous),
          track: previous.title,
          when: Date.now() - 2 * 60 * 1000 // let's pretend we listened to it 2 minutes ago
        },
      });
      this.queue.replay(this.client);
    }
  }
}
