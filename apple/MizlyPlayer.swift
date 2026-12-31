internal import AetherEngine
internal import AVFoundation
internal import AVKit
internal import Combine
internal import ExpoModulesCore   // like in the list of modules that Expo writes
internal import MizlyCore
internal import Network
internal import UIKit

/// The only part of the app that isn't TypeScript: it puts AetherEngine on the screen, does what Mizly's page asks, and tells it what happens.
/// PlayerModule.kt in the Android app does the same with ExoPlayer, in the same words.
final class MizlyPlayer: Module {
  func definition() -> ModuleDefinition {
    Name("MizlyPlayer")

    // Mizly itself runs in this app (ios.go in its own project). It keeps its things in a folder that doesn't go into backups, because the keys to media servers are in there.
    AsyncFunction("door") { () -> String in
      var folder = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true).appendingPathComponent("mizly")
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      var values = URLResourceValues(); values.isExcludedFromBackup = true; try folder.setResourceValues(values)
      let path = strdup(folder.path), said = MizlyOpen(path)
      defer { free(path); free(said) }
      let at = said.map { String(cString: $0) } ?? "!"
      if at.hasPrefix("!") { throw NoMizly(errorDescription: String(at.dropFirst())) }
      return at
    }

    // Chromecasts at home. Apple only lets the app itself look for them, and Mizly then does the rest.
    AsyncFunction("casts") { () async -> [[String: String]] in await Around().look() }

    View(FilmView.self) {
      Events("onHeard")
      AsyncFunction("airplay") { (view: FilmView) in MainActor.assumeIsolated { view.airplay() } }.runOnQueue(.main)
      AsyncFunction("load") { (view: FilmView, url: String, start: Double, audio: Int, sub: Int) in MainActor.assumeIsolated { view.load(url, start, audio, sub) } }.runOnQueue(.main)
      AsyncFunction("stop") { (view: FilmView) in MainActor.assumeIsolated { view.stop() } }.runOnQueue(.main)
      AsyncFunction("set") { (view: FilmView, name: String, value: Double) in MainActor.assumeIsolated { view.set(name, value) } }.runOnQueue(.main)
    }
  }
}

struct NoMizly: LocalizedError { let errorDescription: String? }

/// Hears which Chromecasts are on the network, and where.
@MainActor final class Around {
  private var found: [String: [String: String]] = [:]
  private var asked: [String: NWConnection] = [:]

  func look() async -> [[String: String]] {
    let browser = NWBrowser(for: .bonjourWithTXTRecord(type: "_googlecast._tcp", domain: nil), using: NWParameters())
    browser.browseResultsChangedHandler = { [weak self] all, _ in MainActor.assumeIsolated { for one in all { self?.ask(one) } } }
    browser.start(queue: .main)
    try? await Task.sleep(for: .seconds(3))
    browser.cancel()
    for line in asked.values { line.cancel() }
    return Array(found.values)
  }

  /// Bonjour gives a name. Connecting for a moment tells the address behind it.
  private func ask(_ one: NWBrowser.Result) {
    guard case .bonjour(let about) = one.metadata, let id = about["id"], let name = about["fn"], asked[id] == nil else { return }
    if let can = about["ca"].flatMap({ Int($0) }), can & 1 == 0 { return }   // a speaker has no picture
    let way = NWParameters.tcp
    (way.defaultProtocolStack.internetProtocol as? NWProtocolIP.Options)?.version = .v4
    let line = NWConnection(to: one.endpoint, using: way), model = about["md"] ?? ""
    asked[id] = line
    line.stateUpdateHandler = { [weak self, weak line] now in
      MainActor.assumeIsolated {
        guard case .ready = now, case .hostPort(let host, let port)? = line?.currentPath?.remoteEndpoint else { return }
        self?.found[id] = ["id": id, "name": name, "model": model, "address": "\(host)".split(separator: "%")[0] + ":\(port)"]
        line?.cancel()
      }
    }
    line.start(queue: .main)
  }
}

final class FilmView: ExpoView {
  let onHeard = EventDispatcher()
  private let screen = AetherPlayerView(frame: .zero)
  private let words = UILabel()
  private let picture = UIImageView()   // subtitles of discs are pictures
  private var engine: AetherEngine?     // one for as long as the app runs
  private var ears = Set<AnyCancellable>()
  private var back = Set<AnyCancellable>()
  private var window_: PictureInPictureSession?   // the film in a small window, once someone leaves the app while it plays
  private var away = false                      // the app is in the background, where the page sleeps
  private var clock: Timer?
  private var film: (url: String, audio: Int, sub: Int)?
  private var turn = 0                  // goes up with every film, so an older one's news is ignored
  private var skips = 0
  private var ticks = 0
  private var paused = true
  private var speed: Float = 1
  private var lateWords = 0.0           // seconds that subtitles and sound come later than in the file
  private var lateSound = 0.0
  private var volume: Float = 1
  private var muted = false
  private var settled = false           // the engine has the right tracks
  private var opened = false            // the page has heard that the film is there
  private var skipping = false
  private var waiting = false
  private var going = false             // it really runs, so a pause that nobody asked for comes from elsewhere

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    words.numberOfLines = 0
    words.textAlignment = .center
    for view in [screen, picture, words] as [UIView] { view.isHidden = true; addSubview(view) }
    let app = NotificationCenter.default
    app.publisher(for: UIApplication.didBecomeActiveNotification).sink { [weak self] _ in
      guard let self else { return }
      away = false
      if settled, paused { tell("pause", true) }   // the page slept when it was told
    }.store(in: &back)
    app.publisher(for: UIApplication.didEnterBackgroundNotification).sink { [weak self] _ in self?.left() }.store(in: &back)   // at once, because someone may be back a moment later
  }

  /// Opens Apple's own list of TVs. Whoever picks one there wants the picture on it.
  func airplay() {
    let picker = AVRoutePickerView()
    picker.prioritizesVideoDevices = true
    picker.isHidden = true
    addSubview(picker)
    engine?.setAirPlayReceiverShowsVideo(true)
    chosen = true
    for case let button as UIButton in picker.subviews { button.sendActions(for: .touchUpInside) }   // the only way to open it from a button of one's own
    DispatchQueue.main.asyncAfter(deadline: .now() + 60) { picker.removeFromSuperview() }
  }
  private var chosen = false
  /// The film is on a TV, so it goes on when the app is left. A speaker looks the same to an app, so this only counts for someone who used the list above.
  private var onTV: Bool { chosen && AVAudioSession.sharedInstance().currentRoute.outputs.contains { $0.portType == .airPlay } }

  private func tell(_ name: String, _ data: Any? = nil) {
    var said: [String: Any] = ["name": name]
    if let data { said["data"] = data }
    onHeard(said)
  }

  private func fail(_ why: String) { stop(); tell("failed", why) }

  private func fail(_ error: PlaybackErrorInfo?, _ otherwise: String) {
    let kind = error?.kind
    let unreachable = kind == .sourceRefused || kind == .sourceRateLimited || kind == .sourceCertificateRejected || error?.underlyingDomain == NSURLErrorDomain
    fail((unreachable ? "network " : "") + (kind?.rawValue ?? otherwise))
  }

  func stop() {
    turn += 1
    scan?.cancel(); scan = nil; scanner = nil
    clock?.invalidate(); clock = nil
    ears.removeAll()
    if film != nil { engine?.stop() }
    film = nil
    settled = false; opened = false; skipping = false; waiting = false; going = false
    for view in [screen, picture, words] as [UIView] { view.isHidden = true }
    UIApplication.shared.isIdleTimerDisabled = false
  }

  /// Tracks count from 1 within their kind, as they are in the file. 0 is none.
  func load(_ url: String, _ start: Double, _ audio: Int, _ sub: Int) {
    stop()
    guard let from = URL(string: url) else { return fail("address") }
    let mine = turn
    film = (url, audio, sub)
    screen.isHidden = false
    Task {
      do {
        if self.engine == nil { self.engine = try AetherEngine() }
        guard let engine = self.engine else { return }
        if window_ == nil && PictureInPictureSession.isSupported {
          let small = PictureInPictureSession(engine: engine)
          small.canStartAutomaticallyFromInline = true
          small.onRestoreUserInterface = { done in done(true) }   // the player is still there, just as it was
          small.events.receive(on: DispatchQueue.main).sink { [weak self] in if $0 == .didStop && UIApplication.shared.applicationState == .background { self?.left() } }.store(in: &back)
          window_ = small
        }
        if window_ != nil { tell("floats") }   // only now, because asking Apple whether it can takes a while
        engine.nativeAudioSessionActivationEnabled = true
        engine.deactivatesAudioSessionOnStop = true
        engine.backgroundPlaybackEnabled = window_ != nil
        engine.bind(view: screen)
        var options = LoadOptions()
        options.autoplay = false
        options.audioShaping = shaping
        options.audioDelaySeconds = lateSound
        options.prepareNativeSubtitles = true   // so they go along to a TV
        options.transcodesVideoForAirPlayReceiver = true
        try await engine.load(url: from, startPosition: start > 0 ? start : nil, options: options)
        guard mine == turn else { return }
        try choose(engine, audio, sub)
        listen(engine)
      } catch is CancellationError {
      } catch let e as Missing {
        if mine == turn { fail("\(e.what) missing") }
      } catch {
        if mine == turn { fail(self.engine?.errorInfo, "\(error)") }
      }
    }
  }

  private struct Missing: Error { let what: String }

  private func choose(_ engine: AetherEngine, _ audio: Int, _ sub: Int) throws {
    func nth(_ tracks: [TrackInfo], _ n: Int, _ what: String) throws -> Int {
      let own = tracks.filter { !$0.isExternal }.sorted { $0.id < $1.id }
      guard own.indices.contains(n - 1) else { throw Missing(what: what) }
      return own[n - 1].id
    }
    if audio > 0 {
      let id = try nth(engine.audioTracks, audio, "sound")
      // shortcut: a language that isn't the file's first choice opens the film twice. Asking the file first would slow down every other film.
      if engine.activeAudioTrackIndex != id { engine.selectAudioTrack(index: id) }
    }
    if sub > 0 { engine.selectSubtitleTrack(index: try nth(engine.subtitleTracks, sub, "subtitles")) } else { engine.clearSubtitle() }
  }

  private func listen(_ engine: AetherEngine) {
    settled = true
    if engine.audioShaping != shaping { engine.setAudioShaping(shaping) }
    engine.setRate(speed)
    engine.volume = muted ? 0 : volume
    // Later in the same turn, because the engine tells before its own values have changed.
    engine.$playbackPhase.receive(on: DispatchQueue.main).sink { [weak self] in self?.changed($0) }.store(in: &ears)
    engine.clock.$sourceTime.combineLatest(engine.$subtitleCues).receive(on: DispatchQueue.main).sink { [weak self] in self?.subtitle($0, $1) }.store(in: &ears)
    clock = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.tick() } }
    if !paused { engine.play() }
  }

  func set(_ name: String, _ value: Double) {
    switch name {
    case "pause":
      paused = value != 0
      going = false
      if settled { paused ? engine?.pause() : engine?.play() }
    case "speed":
      speed = min(max(Float(value), 0.1), 3)
      if settled { engine?.setRate(speed) }
    case "volume": volume = min(max(Float(value), 0), 1)
    case "mute": muted = value != 0
    case "time": skip(value)
    case "zoom":
      zoom = min(max(value, 1), 4)
      UIView.animate(withDuration: 0.35) { self.place() }
    case "glimpse": look()
    case "sub-size": bigger = min(max(value, 50), 300) / 100; setNeedsLayout()
    case "sub-color": let v = Int(value); color = UIColor(red: Double(v >> 16 & 255) / 255, green: Double(v >> 8 & 255) / 255, blue: Double(v & 255) / 255, alpha: 1); setNeedsLayout()
    case "sub-delay":
      lateWords = min(max(value, -60), 60)
      if lateWords != 0 { engine?.maximumSubtitleOffsetSeconds = 60 }   // so it keeps those of a minute around
      engine?.setSoftwareSubtitleDelay(lateWords)
    case "audio-delay":
      lateSound = min(max(value, -5), 5)
      if settled { engine?.setAudioDelay(lateSound) }
    case "night": if night != (value != 0) { night = value != 0; calm() }
    default: break
    }
    if settled { engine?.volume = muted ? 0 : volume }
  }

  // ---------- without borders
  private var zoom = 1.0   // how much bigger than whole the picture shows. The page works that out
  private var scanner: PictureAreaScanner?
  private var scan: Task<Void, Never>?

  private func place() {
    screen.transform = .identity
    screen.frame = bounds
    screen.transform = CGAffineTransform(scaleX: zoom, y: zoom)
  }

  /// Looks for black bars that are part of the film, and tells the page how much of the height is picture. It looks ahead, so a taller scene is known before it comes.
  private func look() {
    guard let engine, let film, opened, scan == nil, engine.duration > 0, engine.sourceVideoHeight > 0, !film.url.contains(".m3u8"), let from = URL(string: film.url) else { return }
    let mine = turn
    scan = Task {
      let area: PictureArea?
      if let scanner { area = await scanner.advance(playhead: engine.currentTime) } else {
        let shape = Double(engine.sourceVideoWidth) * Double(engine.sourceVideoPixelAspectRatio) / Double(engine.sourceVideoHeight)
        let first = PictureAreaScanner(source: engine.makeFrameExtractor(url: from), duration: engine.duration, displayAspect: shape)
        scanner = first
        area = await first.firstPass()
      }
      guard mine == turn else { return }
      scan = nil
      if let area { tell("bars", Double(area.rect.height)) }
    }
  }

  private func skip(_ to: Double) {
    guard let engine, let film, settled else { return }
    // At the end the engine lets go of the film, so going back opens it again.
    if engine.playbackPhase == .ended { return load(film.url, to, film.audio, film.sub) }
    skips += 1
    let mine = (turn, skips)
    skipping = true; waiting = false
    Task {
      await engine.seek(to: to)
      guard mine == (turn, skips) else { return }
      skipping = false
      tell("time-pos", engine.currentTime)
      tell("ready")
    }
  }

  /// The app went to the background, or its small window was closed there. Without a window nobody watches, so the film waits.
  private func left() {   // iOS 26 still calls the app inactive while it says so
    away = true
    let mine = turn
    let wait = { [weak self] in
      guard let self, mine == turn, away, settled, !paused, window_?.isActive != true, !onTV else { return }
      set("pause", 1); tell("pause", true)
    }
    if window_ == nil { wait() } else { DispatchQueue.main.asyncAfter(deadline: .now() + 1, execute: wait) }   // the window may only just be opening
  }

  /// In the background the engine lets go of the picture. It stays paused until someone presses play.
  /// The clock asks for this, because the engine may only let go once the app is already back.
  private func restore() {
    guard let engine, settled, !skipping, engine.needsForegroundVideoRestore else { return }
    let mine = turn
    skipping = true
    Task {
      do {
        try await engine.reloadAtCurrentPosition()
        guard mine == turn else { return }
        skipping = false
        if !paused { engine.play() }
        tell("ready")
      } catch is CancellationError {
        if mine == turn { skipping = false }   // the clock tries again
      } catch { if mine == turn { fail(engine.errorInfo, "\(error)") } }
    }
  }

  private func changed(_ phase: PlaybackPhase) {
    guard let engine, settled else { return }
    UIApplication.shared.isIdleTimerDisabled = phase == .playing
    switch phase {
    case .playing, .paused:
      if !opened {
        opened = true
        about(engine)
        if engine.duration > 0 { tell("duration", engine.duration) }
        tell("loaded"); tell("ready")
      } else if waiting { waiting = false; tell("paused-for-cache", false) }
      if phase == .playing {
        going = true
        if paused && window_?.isActive == true { paused = false; tell("pause", false) }   // played from the small window
      }
      // Another app took the sound, or the headphones came out.
      else if going && !paused && !skipping { going = false; paused = true; tell("pause", true) }
    case .rebuffering, .stalled:
      if opened && !skipping && !waiting { waiting = true; tell("paused-for-cache", true) }
    case .ended: going = false; tell("eof-reached", true)
    case .error(let why): fail(engine.errorInfo, why)
    default: break
    }
  }

  /// The page runs its own clock in between, so rooms stay in step.
  private func tick() {
    guard let engine, opened, !away else { return }   // a sleeping page would get hours of this at once
    restore()
    if !skipping && engine.playbackPhase == .playing { tell("time-pos", engine.currentTime) }
    tell("demuxer-cache-time", engine.bufferedPosition)
    if ticks % 8 == 0 {
      tell("frame-drop-count", engine.liveTelemetry?.droppedFrameCount ?? 0)
      tell("hwdec-current", engine.activeVideoDecoder)
      tell("audio-decoder", engine.activeAudioDecoder)
    }
    ticks += 1
  }

  /// For the page's playback stats.
  private func about(_ engine: AetherEngine) {
    let kind = engine.sourceVideoFormat, dolby = kind == .dolbyVision, hdr = kind != .sdr
    tell("video-params", ["w": Int(engine.sourceVideoWidth), "h": Int(engine.sourceVideoHeight), "gamma": kind == .hlg ? "hlg" : hdr ? "pq" : "bt.1886", "colormatrix": dolby ? "dolbyvision" : ""])
    tell("video-target-params", ["gamma": hdr && engine.videoFormat != .sdr && AetherEngine.displayCapabilities.supportsHDR ? "pq" : "bt.1886"])
    tell("current-tracks/video/dolby-vision-profile", engine.sourceDVProfile)
    tell("container-fps", engine.sourceVideoFrameRate)
    tell("video-codec", engine.sourceVideoCodecName)
    tell("video-bitrate", engine.sourceVideoBitrate > 0 ? Int(engine.sourceVideoBitrate) : nil)
    tell("screen-hz", window?.screen.maximumFramesPerSecond)
    let sound = engine.audioTracks.first { $0.id == engine.activeAudioTrackIndex }
    tell("audio-codec-name", sound?.codec)
    tell("audio-bitrate", sound.flatMap { (track: TrackInfo) -> Int? in track.bitrate > 0 ? Int(track.bitrate) : nil })
    if let sound { tell("audio-params", ["samplerate": sound.sampleRate, "channel-count": sound.channels]) }
  }

  /// Loud scenes quieter, quiet ones louder.
  private var night = false
  private var shaping: AudioShaping { var s = AudioShaping(); if night { s.compressor = .night }; return s }
  private func calm() {
    if settled, let engine, engine.audioShaping != shaping { engine.setAudioShaping(shaping) }   // it opens the film again in the same place
    tell("night", night)
  }

  // ---------- subtitles from inside the file. White with a black edge, like everywhere else in Mizly, unless someone chose otherwise
  private var bigger = 1.0
  private var color = UIColor.white
  private var shown: [Int] = []

  private func subtitle(_ clock: Double, _ cues: [SubtitleCue]) {
    let time = clock - lateWords, now = cues.filter { $0.startTime <= time && time < $0.endTime }, ids = now.map(\.id)
    if ids == shown { return }
    shown = ids
    let text = now.compactMap(\.text).joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
    words.isHidden = text.isEmpty
    words.text = text
    top = now.contains { ($0.placement?.alignment ?? 2) >= 7 }
    drawing = now.lazy.compactMap { cue -> SubtitleImage? in if case .image(let image) = cue.body { return image } else { return nil } }.first
    picture.isHidden = drawing == nil
    picture.image = drawing.map { UIImage(cgImage: $0.cgImage) }
    setNeedsLayout()
  }
  private var top = false
  private var drawing: SubtitleImage?

  override func layoutSubviews() {
    super.layoutSubviews()
    place()
    let size = CGSize(width: Double(engine?.sourceVideoWidth ?? 16) * (engine?.sourceVideoPixelAspectRatio ?? 1), height: Double(engine?.sourceVideoHeight ?? 9))
    let film = size.width > 0 && size.height > 0 ? AVMakeRect(aspectRatio: size, insideRect: bounds) : bounds
    if let drawing {   // a disc's canvas can be taller than a film whose bars were cut off
      let canvas = drawing.canvasSize, tall = canvas.width > 0 && size.width > 0 ? film.width * canvas.height / canvas.width : film.height
      let on = CGRect(x: film.minX, y: film.midY - tall / 2, width: film.width, height: tall), at = drawing.position
      picture.frame = CGRect(x: on.minX + at.minX * on.width, y: on.minY + at.minY * on.height, width: at.width * on.width, height: at.height * on.height)
    }
    if !words.isHidden {
      let font = UIFont.systemFont(ofSize: max(17, film.height * 0.052) * bigger, weight: .semibold)
      words.attributedText = NSAttributedString(string: words.text ?? "", attributes: [.font: font, .foregroundColor: color, .strokeColor: UIColor.black, .strokeWidth: -3.5])
      words.textAlignment = .center
      let fits = words.sizeThatFits(CGSize(width: film.width * 0.9, height: film.height)), edge = film.height * 0.05
      words.frame = CGRect(x: film.midX - film.width * 0.45, y: top ? film.minY + edge : film.maxY - edge - fits.height, width: film.width * 0.9, height: fits.height)
    }
  }
}
