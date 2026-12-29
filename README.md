# Mizly for iPhone and iPad

Your own Plex, Jellyfin, Emby and Silo in one app. There is no login: [Mizly](https://github.com/Mizlytv/Mizly) itself runs inside the app, and your servers and settings stay on your device.

Films play in [AetherEngine](https://github.com/superuser404notfound/AetherEngine), straight from your media server: MKV files as they are, H.265, AV1, HDR10, Dolby Vision, TrueHD and DTS. It needs iOS 17.4 or newer.

## Install

[Mizly-iphone.ipa](https://github.com/Mizlytv/mizly-ios/releases/latest/download/Mizly-iphone.ipa) isn't signed, so a tap doesn't install it. Put it on your iPhone or iPad from a computer with an app such as
[AltStore](https://altstore.io) or [Sideloadly](https://sideloadly.io) and your own Apple account. With a free account it runs for 7 days, and then has to be renewed.

## Build it yourself

With Node 24, Go, Xcode 26.3 or 27, and CocoaPods:

```
npm ci
git clone https://github.com/Mizlytv/Mizly mizly && (cd mizly && npm ci --prefix ui && npm run build --prefix ui) && bash apple/core.sh mizly
npx expo run:ios --configuration Release
```

- `src/App.tsx`: starts Mizly, shows its page, and does what the page may ask of the app
- `apple/core.sh`: makes Mizly into something Swift can call
- `src/page.ts`: what the app adds to Mizly's page
- `src/home.ts`, `src/address.ts`: servers at home, and which addresses are accepted. The same as in the [Android app](https://github.com/Mizlytv/Mizly-android)
- `apple/MizlyPlayer.swift`: puts AetherEngine on the screen
- `app.config.ts`: Expo makes the Xcode project from this

GitHub builds every change to `main` and uses the app on a simulated iPhone (`test/run.ts`), against a made-up Jellyfin.

## License

[MIT](LICENSE). The app includes AetherEngine 7.87.0 (LGPL 3.0 with an App Store exception, [source](https://github.com/superuser404notfound/AetherEngine/tree/7.87.0)), and through it [FFmpeg](https://github.com/superuser404notfound/FFmpegBuild) (LGPL 2.1), dav1d, zimg, libzvbi and [libdovi](https://github.com/quietvoid/dovi_tool).
