import debug from '../lib/debug.js';
import { ScrobblingError } from '../lib/scrobbling.js';
import { artistOf, trackKey } from '../lib/steps.js';

/** @typedef {import('../lib/scrobbling.js').ScrobblingTrack} ScrobblingTrack */
/** @typedef {import('../lib/stations.js').Step} Step */
/** @typedef {import('../lib/preferences.js').default} Preferences */
/** @typedef {import('../lib/scrobbling.js').default} ScrobblingAPI */

/**
 * Whether the user loves a track.
 *
 * @typedef {Object} LoveState
 * @property {Boolean} loved State shown to the user
 * @property {Boolean=} confirmed State last confirmed by Last.fm; undefined until Last.fm confirms a first one
 * @property {Number} updatedAt Last change, in milliseconds
 */

/**
 * How long we trust a loved state, before asking Last.fm again.
 */
export const LOVED_TTL = 7 * 24 * 60 * 60 * 1000;

const MAX_STATES = 200;

/**
 * Last.fm error code for a track it does not know.
 *
 * @see https://www.last.fm/api/errorcodes
 */
const TRACK_NOT_FOUND = 6;

/**
 * A state is pending until Last.fm confirms it.
 *
 * @param {LoveState} state
 * @returns {Boolean}
 */
const isPending = state => state.loved !== state.confirmed;

/**
 * A pending state is always fresh: it must reach Last.fm, whatever its age.
 *
 * @param {LoveState} state
 * @returns {Boolean}
 */
const isFresh = state => isPending(state) || Date.now() - state.updatedAt < LOVED_TTL;

/**
 * Loved tracks, cached in the `scrobbling.loved` preference.
 *
 * User actions update the cache right away, then are sent to Last.fm in the background.
 * Last.fm is only asked about tracks missing from the cache, or not checked for a week.
 */
export default class LovedTracks {
  /**
   * @param {Object} options
   * @param {Preferences} options.preferences
   * @param {ScrobblingAPI} options.client
   */
  constructor ({ preferences, client }) {
    this.preferences = preferences;
    this.client = client;
    this.syncing = Promise.resolve();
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

  toggle (step, loved) {
    const key = trackKey(step);

    this.saveState(key, { artist: artistOf(step), track: step.title, loved, confirmed: this.states[key]?.confirmed });

    return this.flush();
  }

  /**
   * Asks Last.fm whether the user loves the tracks missing from the cache.
   *
   * @param {Array.<Step>} steps
   * @returns {Promise}
   */
  lookup (steps) {
    return steps
      .filter(step => !this.isKnown(step))
      .reduce((previous, step) => previous.then(() => this.ask(step)), Promise.resolve());
  }

  /**
   * Asks Last.fm again about a track, even when cached: it may have been loved elsewhere.
   * Pending actions are kept as they are.
   *
   * @param {Step} step
   * @returns {Promise}
   */
  refresh (step) {
    return this.ask(step);
  }

  ask (step) {
    if (!this.client.isConfigured()) {
      return Promise.resolve();
    }

    const username = this.preferences.get(`scrobbling.${this.client.service.id}.username`);
    const before = this.states[trackKey(step)];

    if (!username || !step.authors || (before && isPending(before))) {
      return Promise.resolve();
    }

    return this.client.isLoved({ artist: artistOf(step), track: step.title, username })
      // a track unknown to Last.fm cannot be loved: no need to ask again before the TTL
      // other refusals (an invalid session…) tell nothing about the track: nothing is cached
      .catch(error => {
        if (error instanceof ScrobblingError && error.code === TRACK_NOT_FOUND) {
          return false;
        }

        throw error;
      })
      .then(loved => this.remember(step, loved, before))
      .catch(debug);
  }

  /**
   * Saves the state told by Last.fm, unless the user changed it in the meantime.
   *
   * @param {Step} step
   * @param {Boolean} loved State told by Last.fm
   * @param {LoveState=} before State when Last.fm was asked, if any
   */
  remember (step, loved, before) {
    const key = trackKey(step);
    const state = this.states[key];

    if (state?.loved === before?.loved && state?.confirmed === before?.confirmed) {
      this.saveState(key, { artist: artistOf(step), track: step.title, loved, confirmed: loved });
    }
  }

  isKnown (step) {
    const state = this.states[trackKey(step)];

    return Boolean(state) && isFresh(state);
  }

  /**
   * Sends the pending states to Last.fm, one flush after the other.
   *
   * @returns {Promise}
   */
  flush () {
    this.syncing = this.syncing.then(() => this.sync());

    return this.syncing;
  }

  /**
   * Sends each pending state to Last.fm, one request after the other.
   *
   * - accepted: the state is confirmed as it is;
   * - refused by Last.fm (`ScrobblingError`): the state goes back to the confirmed one, and the refusal is logged;
   * - network failure: the state stays pending, until the next flush.
   *
   * States are read when the sync starts: a click made meanwhile waits for the next flush.
   *
   * @returns {Promise}
   */
  sync () {
    if (!this.client.isConfigured()) {
      return Promise.resolve();
    }

    return Object.entries(this.states)
      .filter(([, state]) => isPending(state))
      .reduce((previous, [key, { artist, track, loved }]) => previous
        .then(() => loved ? this.client.love({ artist, track }) : this.client.unlove({ artist, track }))
        .then(() => this.updateState(key, { confirmed: loved }))
        .catch(error => {
          debug(error);

          if (error instanceof ScrobblingError) {
            this.revertState(key);
          }
        }), Promise.resolve());
  }

  /**
   * Changes some values of a cached state; nothing happens when the state is gone.
   *
   * @param {String} key Track key
   * @param {Partial<LoveState>} values
   */
  updateState (key, values) {
    const state = this.states[key];

    if (state) {
      this.saveState(key, { ...state, ...values });
    }
  }

  /**
   * Restores the state last confirmed by Last.fm, or forgets the track when none was.
   *
   * @param {String} key Track key
   */
  revertState (key) {
    const { confirmed } = this.states[key] ?? {};

    if (confirmed === undefined) {
      this.persist(Object.fromEntries(Object.entries(this.states).filter(([other]) => other !== key)));
    }
    else {
      this.updateState(key, { loved: confirmed });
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
   * Expired states are dropped, and only the most recent `MAX_STATES` are kept.
   *
   * @param {Object.<String, ScrobblingTrack & LoveState>} states
   */
  persist (states) {
    const kept = Object.entries(states)
      .filter(([, state]) => isFresh(state))
      .sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_STATES);

    this.preferences.set('scrobbling.loved', Object.fromEntries(kept)).catch(debug);
  }
}
