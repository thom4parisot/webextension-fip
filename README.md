# FIP Radio — for Chrome, Firefox, Edge and Opera web browsers ![][status badge] ![][rating badge] ![][downloads badge] ![][version badge]

> Listen to [FIP Radio](https://www.fip.fr/) in a minimalistic browser interface.
> FIP is an eclectic and ad-free radio station.
> Optionnally scrobble tracks to your [Last.fm](https://www.last.fm) or [Libre.fm](https://libre.fm) account.

Oh, and it's **ads free** and **trackers free**.<br>
Check the [privacy policy](PRIVACY_POLICY.md) to know more how first-parties (aka. _not me_) may collect data about you.

I developed this extension to listen to my favourite radio station when [I moved from France to London](https://thom4.net/2013/every-day-is-a-brand-new-place/).

![Extension Showcase](resources/screenshots/popup-now-playing.png)


# Features

| One-click playback, volume control and song preview | Get to know what aired previously |
| ---              | ---                 |
| ![][img-now]     | ![][img-history]    |


| Select a station | Scrobble to Last.fm or Libre.fm |
| ---              | ---                             |
| ![][img-stations]| ![][img-lastfm]                 |

# Install in your browser

![](resources/webstore.jpg)


You are **one click away** from installing the extension in your favourite web browser.
_FIP Radio WebExtension_ is distributed on the  official web stores:

* Firefox: [via Firefox Add-ons][Firefox extension]
* Chrome: [via the Chrome Web Store][Chrome extension]
* Opera: [via the Chrome Web Store][Chrome extension]
* Edge: [via the Chrome Web Store][Chrome extension]

Once installed, the radio playback is accessible by clicking on the FIP logo, freshly added to your browser.

That's it!

# Support

Since December 2026, Last.fm only lets an extension love tracks when its API key owner pays for [Last.fm Pro](https://www.last.fm/pro).
Scrobbling stays free.

If you enjoy loving tracks from the popup, you can [support the extension on Liberapay](https://liberapay.com/thom4): 2€ per week cover the subscription.

# Contribute

Contributions are friendly welcomed, either they are code, ideas or bug reports.

The developer toolchain relies on:
- [Angular](http://angularjs.org/) for dynamic HTML templating;
- [Machina.js](https://github.com/ifandelse/machina.js) for State Machine management;
- [WebExtensions API](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions), to embed, run and distribute this browser extension.

If you don't know them much… well it's a good occasion to learn!

## Development Setup

You need [Node.js](https://nodejs.org/download/) v26 or later (see [`.nvmrc`](.nvmrc)) to use the development tooling.

Hit the `Clone or download` button above to get a copy of the source code. Then run these commands in a terminal:

```bash
$ npm install
$ npm run watch
```

Then load the **unpacked extension** or **temporary module** in your browser by typing a special URL:

| Firefox           | Chrome
| ---               | ---
| `about:debugging#/runtime/this-firefox`  | `chrome://extensions/`  |
| ![](./resources/debug-firefox.png)  | ![](./resources/debug-chrome.png) |

The browser will ask you to **locate the `build/manifest.json` file**: `npm run watch` rebuilds the `build/` folder on each change.

![](./resources/debug-load-extension.png)

After being loaded, any change in the source code will be taken in account immediately ⚠️ **except background page code** — which requires to hit the related `Refresh` or `Reload` button in the extension panel.

[Chrome Dev Tools](https://developers.google.com/chrome-developer-tools/) will
help you debugging by displaying errors or the various state change of the playback.

## Testing

Tests partially assert the code works as expected. You can check on your own:

```bash
$ npm test
```

If you don't think about it, no problem, tests are automated when you contribute back your code.

You will receive help and guidance if adding new tests is necessary.

Current status is pretty poor but the codebase is solid.

## Build from source

This section is meant for add-ons reviewers, to rebuild the published package.

Requirements: [Node.js](https://nodejs.org/download/) v26 or later and npm.

```bash
$ npm ci
$ npm run package
```

`npm run build` uses [Rollup](https://rollupjs.org/) to write the extension in the `build/` folder, configured in [`rollup.config.js`](rollup.config.js). There is no transpilation, no minification and no bundling: each file of `build/` matches a file of `src/`, with the same path.

- `src/**/*.js` → `build/**/*.js`: the source code as written. Only `process.env.*` values are inlined, and `import`/`export` statements are rewritten.
- `src/stations.json` → `build/stations.json.js`: the same data, as a JavaScript module.
- npm dependencies → `build/vendor/<package>/`: the published files, wrapped in `build/vendor/virtual/` when they are CommonJS modules.
- the manifest, HTML, CSS, images and translations are copied as they are.

`npm run package` builds the extension, then zips the `build/` folder into `dist/webextension-fip-v<version>.zip` with [web-ext](https://github.com/mozilla/web-ext). It also archives the committed source code (`git archive HEAD`) into `dist/webextension-fip-v<version>-source.zip`.

The scrobbling API credentials are inlined at build time from environment variables, or from a `.env` file (see [`.env.example`](.env.example)):

- `LAST_FM_KEY` and `LAST_FM_SECRET` for [Last.fm](https://www.last.fm/api/account/create);
- `LIBRE_FM_KEY` and `LIBRE_FM_SECRET` for [Libre.fm](https://libre.fm/api-keys.php).

Without them, the rebuilt files only differ from the published ones by these strings, and scrobbling to the matching service is disabled. The release workflow reads them from the secrets of the `Webstores` environment.

# Privacy Policy

[Read the end user privacy policy](PRIVACY_POLICY.md).

> tl;dr no data is collected.

# License

[MIT license](LICENSE).

[Chrome extension]: 	https://chrome.google.com/webstore/detail/fnhlecpfnocgmmmghkjcipmhdpmpddii
[Firefox extension]: https://addons.mozilla.org/firefox/addon/fip-radio/
[status badge]: https://github.com/thom4parisot/webextension-fip/actions/workflows/release.yml/badge.svg
[downloads badge]: 	https://img.shields.io/chrome-web-store/d/fnhlecpfnocgmmmghkjcipmhdpmpddii.svg
[version badge]: 	https://img.shields.io/chrome-web-store/v/fnhlecpfnocgmmmghkjcipmhdpmpddii.svg
[rating badge]: 	https://img.shields.io/chrome-web-store/rating/fnhlecpfnocgmmmghkjcipmhdpmpddii.svg

[img-now]: resources/screenshots/popup-now-playing.png
[img-history]: resources/screenshots/popup-relative-buffering.png
[img-stations]: resources/screenshots/options-stations.png
[img-lastfm]: resources/screenshots/options-logged-in.png
