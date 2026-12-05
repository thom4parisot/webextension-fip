import debug from '../lib/debug.js';

/** @typedef {import('../lib/preferences.js').default} Preferences */
/** @typedef {import('../lib/scrobbling.js').default} ScrobblingAPI */

/**
 * A call to a scrobbling service, waiting to be sent.
 *
 * @typedef {Object} QueuedCall
 * @property {String} id
 * @property {String} service Service id
 * @property {'scrobble'|'love'|'unlove'} method Method of `ScrobblingAPI`
 * @property {import('../lib/scrobbling.js').ScrobblingTrack & {when: Number=}} params
 */

const OPPOSITES = { love: 'unlove', unlove: 'love' };

export const sameTrack = (a, b) => a.artist.toLowerCase() === b.artist.toLowerCase() && a.track.toLowerCase() === b.track.toLowerCase();

const isOnline = () => globalThis.navigator?.onLine !== false;

/**
 * Calls to the scrobbling services, stored in the `scrobbling.queue` preference until they are sent.
 * They are sent in order; a temporary failure stops the replay, until the next one.
 */
export default class Queue {
  /**
   * @param {Object} options
   * @param {Preferences} options.preferences
   * @param {() => Boolean=} options.canReplay Nothing is sent when false
   */
  constructor ({ preferences, canReplay = isOnline }) {
    this.preferences = preferences;
    this.canReplay = canReplay;
    this.listeners = [];
    this.replaying = Promise.resolve();
  }

  /**
   * @returns {Array.<QueuedCall>}
   */
  get items () {
    return this.preferences.get('scrobbling.queue', []);
  }

  /**
   * Queues a call. A love or an unlove cancels the opposite one queued for the same track, instead.
   *
   * @param {Omit<QueuedCall, 'id'>} call
   * @returns {Boolean} Whether the call was queued, rather than cancelling another one
   */
  add (call) {
    const opposite = this.items.find(item => item.service === call.service
      && item.method === OPPOSITES[call.method]
      && sameTrack(item.params, call.params));

    if (opposite) {
      this.remove(opposite);
      return false;
    }

    this.save([...this.items, { id: crypto.randomUUID(), ...call }]);
    return true;
  }

  remove ({ id }) {
    this.save(this.items.filter(item => item.id !== id));
  }

  save (items) {
    this.preferences.set('scrobbling.queue', items).catch(debug);
  }

  /**
   * @param {(call: QueuedCall, sent: Boolean) => void} listener Called once a call is sent, or refused by the service
   */
  onSettled (listener) {
    this.listeners.push(listener);
  }

  /**
   * Sends the queued calls of the service of the client, after the replay in progress.
   *
   * @param {ScrobblingAPI} client
   * @returns {Promise}
   */
  replay (client) {
    this.replaying = this.replaying.then(() => this.drain(client));

    return this.replaying;
  }

  async drain (client) {
    if (!client.isConfigured()) {
      return;
    }

    for (let call = this.next(client); call && this.canReplay(); call = this.next(client)) {
      try {
        await client[call.method](call.params);
        this.settle(call, true);
      }
      catch (error) {
        debug(error);

        if (client.isTemporary(error)) {
          return;
        }

        this.settle(call, false);
      }
    }
  }

  next (client) {
    return this.items.find(item => item.service === client.service?.id);
  }

  settle (call, sent) {
    this.remove(call);
    this.listeners.forEach(listener => listener(call, sent));
  }
}
