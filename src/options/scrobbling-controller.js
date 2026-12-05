import { scrobblers } from '../lib/scrobblers.js';

const getProfileUrl = scrobblers.lastfm.profileUrl;

export default function ScrobblingController($scope, chrome, preferences){
  $scope.scrobblingEnabled = preferences.get("scrobbling.enabled");
  $scope.lastfmUsername = preferences.get("scrobbling.lastfm.username");
  $scope.lastfmUserProfile = getProfileUrl($scope.lastfmUsername);

  $scope.$watch("scrobblingEnabled", function(value){
    preferences.set('scrobbling.enabled', value);
  });

  // the background page saves the session once the last.fm authentication succeeds
  preferences.onChange(['scrobbling.lastfm.username'], () => {
    $scope.$apply(() => {
      $scope.scrobblingEnabled = preferences.get("scrobbling.enabled");
      $scope.lastfmUsername = preferences.get("scrobbling.lastfm.username");
      $scope.lastfmUserProfile = getProfileUrl($scope.lastfmUsername);
    });
  });

  $scope.disconnect = ($event) => {
    $event.preventDefault();
    preferences.del("scrobbling.enabled");
    preferences.del("scrobbling.lastfm.username");
    preferences.del("scrobbling.lastfm.token");
    preferences.del("scrobbling.loved");
    $scope.lastfmUsername = null;
  };

  $scope.toggle = ($event) => {
    $event.preventDefault();
    $scope.scrobblingEnabled = !$scope.scrobblingEnabled;
  };

  $scope.startAuthentication = function($event){
    $event.preventDefault();
    const cb = chrome.getRedirectURL('auth.html');
    const authUrl = `${scrobblers.lastfm.authUrl}?cb=${cb}`;

    chrome.notify('lastfm.auth.request', authUrl);
  };
}

ScrobblingController.$inject = ['$scope', 'chrome', 'preferences'];
