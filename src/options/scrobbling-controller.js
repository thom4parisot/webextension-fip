import ScrobblingAPI from '../lib/scrobbling.js';
import { DEFAULT_SCROBBLER, NO_SCROBBLER, scrobblers } from '../lib/scrobblers.js';

export default function ScrobblingController($scope, chrome, preferences){
  $scope.scrobblers = Object.values(scrobblers).filter(service => ScrobblingAPI.isEnabled(service));
  $scope.noScrobbler = NO_SCROBBLER;

  // `ng-repeat` creates child scopes: the radio buttons need an object to share their values
  $scope.settings = {};

  const load = () => {
    $scope.settings.service = preferences.get('scrobbling.service', DEFAULT_SCROBBLER);
    // off until the user enables it
    $scope.settings.enabled = preferences.get('scrobbling.enabled') === true;
    $scope.usernames = Object.fromEntries($scope.scrobblers.map(({ id }) => [id, preferences.get(`scrobbling.${id}.username`)]));
  };

  load();

  // the background page saves the session once the authentication succeeds
  preferences.onChange($scope.scrobblers.map(({ id }) => `scrobbling.${id}.username`), () => {
    $scope.$apply(load);
  });

  $scope.saveService = () => {
    preferences.set('scrobbling.service', $scope.settings.service);
  };

  $scope.saveEnabled = () => {
    preferences.set('scrobbling.enabled', $scope.settings.enabled);
  };

  // the chosen service stays chosen: scrobbling resumes once it is connected again
  $scope.disconnect = ($event, { id }) => {
    $event.preventDefault();
    preferences.del(`scrobbling.${id}.username`);
    preferences.del(`scrobbling.${id}.token`);

    if (id === $scope.settings.service) {
      preferences.del('scrobbling.loved');
    }

    $scope.usernames[id] = null;
  };

  // the background page builds the authorization URL, then waits for the session
  $scope.startAuthentication = function($event, { id }){
    $event.preventDefault();
    chrome.notify('scrobbling.auth.request', id);
  };
}

ScrobblingController.$inject = ['$scope', 'chrome', 'preferences'];
