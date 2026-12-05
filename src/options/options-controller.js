import ScrobblingAPI from '../lib/scrobbling.js';
import { scrobblers } from '../lib/scrobblers.js';

/**
 * Options Controller
 *
 * @param {ng.Scope} $scope
 * @param {Object} chrome
 * @constructor
 */
export default function OptionsController($scope, chrome, preferences){
  $scope.quality = preferences.get('playback.quality', 'hd');
  // yearly donations on Liberapay, in euros
  $scope.donations = ['2', '5', '10'];
  $scope.scrobbling_available = Object.values(scrobblers).some(service => ScrobblingAPI.isEnabled(service)) && chrome.canAuthenticate;

  // saved on each change, like the scrobbling settings
  $scope.saveQuality = () => preferences.set('playback.quality', $scope.quality);
}

OptionsController.$inject = ['$scope', 'chrome', 'preferences'];
