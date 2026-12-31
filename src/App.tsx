import * as ScreenOrientation from "expo-screen-orientation"
import {useEffect, useRef, useState} from "react"
import {AppState, Image, Linking, Pressable, ScrollView, Settings, Share, StatusBar, StyleSheet, Text, View} from "react-native"
import {SafeAreaProvider, SafeAreaView} from "react-native-safe-area-context"
import {WebView} from "react-native-webview"
import {version} from "../package.json"
import {addressOf, roomIn} from "./address"
import {carry, home, who} from "./home"
import {PAGE} from "./page"
import {casts, door, Film, type FilmPlayer} from "./player"

/** Shows Mizly full screen. It runs inside this app, and everything on screen is its own page. */
export default function App() {
  const [at, setAt] = useState<{url: string, turn: number}>()   // what the page shows; a new turn starts it afresh
  const [lost, setLost] = useState("")
  const [wide, setWide] = useState(false)   // the player fills the screen, bars and all
  const web = useRef<WebView<object>>(null), film = useRef<FilmPlayer>(null), page = useRef(""), inside = useRef("")
  const room = useRef(""), there = useRef(false)   // a room somebody was invited to, and whether the page is there to show it
  const server = addressOf(at?.url)

  /** Starts Mizly. After a while in the background it can need another address, and then the page starts afresh. */
  const enter = (again = false) => door().then(to => {
    if (to === inside.current && !again) return
    inside.current = to; page.current = ""; setLost("")
    const test = Settings.get("test")   // the test puts itself in between: simctl launch … -test http://…
    setAt(at => ({url: test ? to.replace(addressOf(to)!, test) : to, turn: (at?.turn ?? 0) + 1}))
  }).catch(e => setLost(String(e instanceof Error ? e.message : e)))
  useEffect(() => {
    void enter()
    const s = AppState.addEventListener("change", now => { if (now === "active") void enter() })
    return () => s.remove()
  }, [])

  /** Goes to the room once the page is there. It asks for a name first, so nobody joins by just opening a link. */
  const join = () => { if (room.current && there.current) { web.current?.injectJavaScript(`location.hash = "#/party/${room.current}"; true`); room.current = "" } }
  useEffect(() => {
    const follow = (link: string | null | undefined) => { if (roomIn(link)) { room.current = roomIn(link); join() } }
    void Linking.getInitialURL().then(follow).catch(() => {})
    const s = Linking.addEventListener("url", e => follow(e.url))
    return () => s.remove()
  }, [])

  /** What the page may ask of the app. */
  const command = (what: string) => {
    if (what === "wide" || what === "any") {
      setWide(what === "wide")
      void (what === "wide" ? ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE) : ScreenOrientation.unlockAsync()).catch(() => {})
    }
    else if (what.startsWith("own?")) own(JSON.parse(what.slice(4)))
    else if (what === "airplay") film.current?.airplay().catch(() => {})
    else if (what === "casts") void casts().then(found => { if (!!server && addressOf(page.current) === server) web.current?.injectJavaScript(`window.mizlyCasts?.(${JSON.stringify(found)}); true`) }).catch(() => {})
    else if (what.startsWith("share?")) Share.share({message: decodeURIComponent(what.slice(6))}).catch(() => {})
  }
  /** What the page asks of AetherEngine, and what it hears back. */
  const own = (o: {do: string, url?: unknown, start?: unknown, pick?: {audio?: unknown, sub?: unknown}, name?: unknown, value?: unknown, type?: unknown, id?: unknown, tried?: unknown, ask?: unknown, address?: unknown, method?: unknown, path?: unknown, headers?: unknown, body?: unknown}) => {
    const n = (v: unknown) => Number(v) || 0, answer = (got: Promise<unknown>, none: unknown) => void got.catch(() => none).then(got => heard({name: "answer", data: {ask: n(o.ask), got}}))
    if (o.do === "load" && /^https?:\/\//.test(String(o.url))) film.current?.load(String(o.url), n(o.start), n(o.pick?.audio), n(o.pick?.sub)).catch(() => {})
    // shortcut: finds no servers by itself, because Apple gives the permission to ask a whole network only on request. Typed addresses work.
    else if (o.do === "near") heard({name: "near", data: []})
    else if (o.do === "home") answer(home(o), "")
    else if (o.do === "who") answer(who(o.address), null)
    else if (o.do === "carry") answer(carry(o), {status: 0})
    else if (o.do === "stop") film.current?.stop().catch(() => {})
    else if (o.do === "set") film.current?.set(String(o.name), n(o.value)).catch(() => {})
  }
  const heard = (what: object) => { if (!!server && addressOf(page.current) === server) web.current?.injectJavaScript(`window.mizlyHear?.(${JSON.stringify(what)}); true`) }
  const plex = (url: string) => /^https:\/\/([a-z0-9-]+\.)*plex\.tv$/.test(addressOf(url) ?? "")
  const mayOpen = (url: string) => {
    if (url.startsWith("mizly:")) { if (!!server && addressOf(page.current) === server) command(url.slice(6)); return false }
    // Connecting Plex goes through its own site and comes back. That site also loads parts from elsewhere.
    if (addressOf(url) === server || plex(url) || plex(page.current)) return true
    if (addressOf(url)) Linking.openURL(url).catch(() => {})
    return false
  }

  return <SafeAreaProvider style={look.ground}><SafeAreaView style={look.fill} edges={wide ? [] : ["top", "right", "bottom", "left"]}>
    <StatusBar barStyle="light-content" hidden={wide} />
    {at && <View style={[look.fill, !!lost && look.hidden]}>
      {/* The page is see-through while a film plays, and the film is behind it. */}
      <Film ref={film} style={StyleSheet.absoluteFill} pointerEvents="none" onHeard={e => e.nativeEvent.name === "floats" ? web.current?.injectJavaScript("window.mizlyFloats = true; true") : heard({name: e.nativeEvent.name, data: e.nativeEvent.data})} />
      <WebView<object> key={at.turn} ref={web} source={{uri: at.url}} style={look.clear} containerStyle={look.clear}
        applicationNameForUserAgent={`MizlyApp/${version}+exo+home+zoom+words+night iOS`} originWhitelist={["*"]} setSupportMultipleWindows={false}   // +exo: this app has a player of its own, which speaks like Android's
        allowsInlineMediaPlayback allowsBackForwardNavigationGestures={!wide} mediaPlaybackRequiresUserAction={false}
        injectedJavaScript={PAGE} onShouldStartLoadWithRequest={r => mayOpen(r.url)}
        onMessage={e => { if (addressOf(e.nativeEvent.url) === server) command(e.nativeEvent.data) }}
        onNavigationStateChange={n => { page.current = n.url }}
        onLoad={e => { there.current = addressOf(e.nativeEvent.url) === server; join() }}
        onLoadStart={() => { there.current = false; film.current?.stop().catch(() => {}) }}
        onError={e => setLost(e.nativeEvent.description)}
        onContentProcessDidTerminate={() => void enter(true)} renderError={() => <View style={look.ground} />} />
    </View>}
    {!!lost && <ScrollView contentContainerStyle={look.panel}><View style={look.inside}>
      <Image source={require("../assets/logo.png")} style={look.logo} />
      <Text style={look.title} accessibilityRole="header">Mizly didn't start</Text>
      <Text style={look.text}>{lost}</Text>
      <Pressable style={({pressed}) => [look.choice, pressed && look.pressed]} accessibilityRole="button" onPress={() => void enter(true)}><Text style={look.word}>Try again</Text></Pressable>
    </View></ScrollView>}
  </SafeAreaView></SafeAreaProvider>
}

const look = StyleSheet.create({
  ground: {flex: 1, backgroundColor: "#101012"}, clear: {flex: 1, backgroundColor: "transparent"}, fill: {flex: 1}, hidden: {display: "none"},
  panel: {flexGrow: 1, justifyContent: "center", alignItems: "center", padding: 24}, inside: {width: "100%", maxWidth: 400},
  logo: {width: 60, height: 60}, title: {marginTop: 20, color: "#fff", fontSize: 30, fontWeight: "700"}, text: {marginTop: 8, marginBottom: 20, color: "#cfcfcf", fontSize: 16},
  choice: {minHeight: 56, alignItems: "center", justifyContent: "center", borderRadius: 28, backgroundColor: "#fff"}, pressed: {opacity: .7}, word: {color: "#000", fontSize: 16, fontWeight: "500"},
})
