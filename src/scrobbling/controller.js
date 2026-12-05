import {states} from '../lib/radio.js';
import Steps, {artistOf} from '../lib/steps.js';
import ScrobblingAPI from '../lib/scrobbling.js';
import { scrobblers } from '../lib/scrobblers.js';
import LovedTracks from './loved-tracks.js';

/** @typedef {import('../lib/stations.js').Step} Step */

export default class ScrobblingController {
  constructor ({ preferences }) {
    this.previousBroadcast = {};
    this.preferences = preferences;

    this.client = new ScrobblingAPI(scrobblers.lastfm, preferences.get('scrobbling.lastfm.token'));
    this.lovedTracks = new LovedTracks({ preferences, client: this.client });

    // stops scrobbling as soon as the user disconnects from the options page
    preferences.onChange(['scrobbling.lastfm.token'], () => {
      this.client.session_key = preferences.get('scrobbling.lastfm.token');
    });
  }

  static init(options) {
    return new ScrobblingController(options);
  }

  updateUserInfos(token){
    const {preferences} = this;

    return this.client.getSessionKey(token).then(data => {
      this.client.session_key = data.sessionKey;

      preferences.set('scrobbling.lastfm.token', data.sessionKey);
      preferences.set('scrobbling.lastfm.username', data.userName);
      preferences.set('scrobbling.enabled', true);

      return data;
    });
  }

  scrobble(steps) {
    const radioState = this.preferences.get('radio.state');
    const isScrobblingEnabled = this.preferences.get('scrobbling.enabled', true);

    if (radioState !== states.PLAYING || isScrobblingEnabled === false) {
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
   * Retries the pending loved tracks, then fills the cache with the broadcast ones.
   *
   * @param {Array.<Step>} steps
   * @returns {Promise}
   */
  updateLovedTracks(steps) {
    return this.lovedTracks.flush().then(() => this.lovedTracks.lookup(steps));
  }

  /**
   * Handles the loved tracks messages sent by the popup.
   *
   * @param {Object} message
   */
  handleMessage(message) {
    if ('scrobbling.love' in message) {
      this.lovedTracks.love(message['scrobbling.love']);
    }

    if ('scrobbling.unlove' in message) {
      this.lovedTracks.unlove(message['scrobbling.unlove']);
    }

    if ('scrobbling.refresh' in message) {
      this.lovedTracks.refresh(message['scrobbling.refresh']);
    }
  }

  handleAuthResponse(url) {
    url.replace(/token=([^&]+)/, (m, token) => {
      this.updateUserInfos(token);
    });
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
      this.client.scrobble({
        artist: artistOf(previous),
        track: previous.title,
        when: Date.now() - 120 // let's pretend we listened to it 2 minutes ago
      });
    }
  }
}
