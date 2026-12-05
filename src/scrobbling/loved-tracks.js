import debug from '../lib/debug.js';
import { ScrobblingError } from '../lib/scrobbling.js';
import { artistOf, trackKey } from '../lib/steps.js';
import { sameTrack } from './queue.js';

/** @typedef {import('../lib/scrobbling.js').ScrobblingTrack} ScrobblingTrack */
/** @typedef {import('../lib/stations.js').Step} Step */
/** @typedef {import('../lib/preferences.js').default} Preferences */
/** @typedef {import('../lib/scrobbling.js').default} ScrobblingAPI */

/**
 * Whether the user loves a track.
 *
 * @typedef {Object} LoveState
 * @property {Boolean} loved State shown to the user
 * @property {Number} updatedAt Last change, in milliseconds
 */

/**
 * How long a loved state stays in the cache.
 */
export const LOVED_TTL = 7 * 24 * 60 * 60 * 1000;

const MAX_STATES = 200;

/**
 * Loved tracks, cached in the `scrobbling.loved` preference.
 *
 * User actions update the cache right away, and wait in the queue until the service receives them.
 * The service is asked about a track only when the popup shows it.
 */
export default class LovedTracks {
  /**
   * @param {Object} options
   * @param {Preferences} options.preferences
   * @param {ScrobblingAPI} options.client
   * @param {import('./queue.js').default} options.queue Where the actions wait to be sent
   */
  constructor ({ preferences, client, queue }) {
    this.preferences = preferences;
    this.client = client;
    this.queue = queue;

    queue.onSettled((call, sent) => this.settle(call, sent));
  }

  /**
   * Love states, by track key (see `trackKey()`).
   *
   * @returns {Object.<String, ScrobblingTrack & LoveState>}
   */
  get states () {
    return this.preferences.get('scrobbling.loved', {});
  }

  love (step) {
    return this.toggle(step, true);
  }

  unlove (step) {
    return this.toggle(step, false);
  }

  /**
   * Shows the state right away, and queues it; the queue cancels the opposite action still waiting.
   */
  toggle (step, loved) {
    const params = { artist: artistOf(step), track: step.title };

    this.saveState(trackKey(step), { ...params, loved });

    if (this.client.service) {
      this.queue.add({ service: this.client.service.id, method: loved ? 'love' : 'unlove', params });
    }

    return this.flush();
  }

  /**
   * Whether an action on a track waits in the queue.
   *
   * @param {ScrobblingTrack} params
   * @returns {Boolean}
   */
  isPending (params) {
    return this.queue.items.some(call => call.method !== 'scrobble'
      && call.service === this.client.service?.id
      && sameTrack(call.params, params));
  }

  /**
   * Asks the service whether the user loves a track, even when cached: it may have been loved elsewhere.
   * A track with a pending action is not asked: the action tells its state.
   *
   * @param {Step} step
   * @returns {Promise}
   */
  refresh (step) {
    const params = { artist: artistOf(step), track: step.title };
    const username = this.preferences.get(`scrobbling.${this.client.service?.id}.username`);

    if (!this.client.isConfigured() || !username || !step.authors || this.isPending(params)) {
      return Promise.resolve();
    }

    return this.client.isLoved({ ...params, username })
      // a track unknown to the service cannot be loved
      // other refusals (an invalid session…) tell nothing about the track: nothing is cached
      .catch(error => {
        if (error instanceof ScrobblingError && error.code === this.client.service.errors.trackNotFound) {
          return false;
        }

        throw error;
      })
      // the user may have changed it while the service was asked
      .then(loved => {
        if (!this.isPending(params)) {
          this.saveState(trackKey(step), { ...params, loved });
        }

        return loved;
      })
      .catch(debug);
  }

  /**
   * Sends the queued calls.
   *
   * @returns {Promise}
   */
  flush () {
    return this.queue.replay(this.client);
  }

  /**
   * An action refused by the service is undone.
   *
   * @param {import('./queue.js').QueuedCall} call
   * @param {Boolean} sent
   */
  settle ({ service, method, params }, sent) {
    const key = `${params.artist}|${params.track}`.toLowerCase();
    const state = this.states[key];

    if (!sent && method !== 'scrobble' && service === this.client.service?.id && state) {
      this.saveState(key, { ...state, loved: method !== 'love' });
    }
  }

  /**
   * Adds or replaces a cached state, dated now.
   *
   * @param {String} key Track key
   * @param {ScrobblingTrack & Omit<LoveState, 'updatedAt'>} state
   */
  saveState (key, state) {
    this.persist({ ...this.states, [key]: { ...state, updatedAt: Date.now() } });
  }

  /**
   * Stores the states in the `scrobbling.loved` preference.
   * Expired states are dropped, unless an action waits for them; only the most recent `MAX_STATES` are kept.
   *
   * @param {Object.<String, ScrobblingTrack & LoveState>} states
   */
  persist (states) {
    const kept = Object.entries(states)
      .filter(([, state]) => this.isPending(state) || Date.now() - state.updatedAt < LOVED_TTL)
      .sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_STATES);

    this.preferences.set('scrobbling.loved', Object.fromEntries(kept)).catch(debug);
  }
}
