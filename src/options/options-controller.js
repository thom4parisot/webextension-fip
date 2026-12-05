import {stations} from '../lib/stations.js';
import ScrobblingAPI from '../lib/scrobbling.js';
import { scrobblers } from '../lib/scrobblers.js';

/**
 * Options Controller
 *
 * @param {ng.Scope} $scope
 * @param {Object} chrome
 * @constructor
 */
export default function OptionsController($scope, chrome, preferences, $timeout){
  $scope.stations = stations;

  $scope.currentStation = preferences.get('playback.station', 'fip-paris');
  $scope.quality = preferences.get('playback.quality', 'hd');
  $scope.saveStatus = 'idle';
  $scope.scrobbling_available = Object.values(scrobblers).some(service => ScrobblingAPI.isEnabled(service)) && chrome.canAuthenticate;

  $scope.save = function(){
    $scope.saveStatus = 'saved';
    preferences.setAll({
      'playback.station': $scope.currentStation,
      'playback.quality': $scope.quality,
    });

    $timeout(() => $scope.saveStatus = 'idle', 2000);
  };
}

OptionsController.$inject = ['$scope', 'chrome', 'preferences', '$timeout'];
