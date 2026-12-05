import ScrobblingAPI from '../lib/scrobbling.js';
import { DEFAULT_SCROBBLER, scrobblers } from '../lib/scrobblers.js';

export default function ScrobblingController($scope, chrome, preferences){
  $scope.scrobblers = Object.values(scrobblers).filter(service => ScrobblingAPI.isEnabled(service));

  // `ng-repeat` creates child scopes: the radio buttons need an object to share the value
  $scope.settings = {};

  const load = () => {
    $scope.settings.service = preferences.get('scrobbling.service', DEFAULT_SCROBBLER);
    $scope.scrobblingEnabled = preferences.get('scrobbling.enabled');
    $scope.usernames = Object.fromEntries($scope.scrobblers.map(({ id }) => [id, preferences.get(`scrobbling.${id}.username`)]));
  };

  load();

  $scope.$watch('scrobblingEnabled', function(value){
    preferences.set('scrobbling.enabled', value);
  });

  // the background page saves the session once the authentication succeeds
  preferences.onChange($scope.scrobblers.map(({ id }) => `scrobbling.${id}.username`), () => {
    $scope.$apply(load);
  });

  $scope.saveService = () => {
    preferences.set('scrobbling.service', $scope.settings.service);
  };

  $scope.disconnect = ($event, { id }) => {
    $event.preventDefault();
    preferences.del(`scrobbling.${id}.username`);
    preferences.del(`scrobbling.${id}.token`);

    if (id === $scope.settings.service) {
      preferences.del('scrobbling.loved');
    }

    $scope.usernames[id] = null;
  };

  $scope.toggle = ($event) => {
    $event.preventDefault();
    $scope.scrobblingEnabled = !$scope.scrobblingEnabled;
  };

  // the background page builds the authorization URL, then waits for the session
  $scope.startAuthentication = function($event, { id }){
    $event.preventDefault();
    chrome.notify('scrobbling.auth.request', id);
  };
}

ScrobblingController.$inject = ['$scope', 'chrome', 'preferences'];
