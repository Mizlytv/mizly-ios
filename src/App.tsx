import AsyncStorage from "@react-native-async-storage/async-storage"
import * as ScreenOrientation from "expo-screen-orientation"
import {useEffect, useRef, useState} from "react"
import {Alert, Image, KeyboardAvoidingView, Linking, Pressable, ScrollView, Share, StatusBar, StyleSheet, Text, TextInput, View} from "react-native"
import {SafeAreaProvider, SafeAreaView} from "react-native-safe-area-context"
import {WebView} from "react-native-webview"
import {version} from "../package.json"
import {addressOf, findMizly} from "./address"
import {carry, home, who} from "./home"
import {PAGE} from "./page"
import {Film, type FilmPlayer} from "./player"

const USUAL = "https://app.mizly.org"   // what the app opens, until someone changes it to a Mizly of their own

/** Shows a Mizly full screen. Apart from asking for its address, everything on screen is Mizly's own page. */
export default function App() {
  const [saved, setSaved] = useState<string>()   // undefined until it has been read
  const [at, setAt] = useState<{server: string, url: string, turn: number}>()   // what the page shows; a new turn starts it afresh
  const [asking, setAsking] = useState(false)
  const [lost, setLost] = useState("")
  const [wide, setWide] = useState(false)   // the player fills the screen, bars and all
  const web = useRef<WebView<object>>(null), film = useRef<FilmPlayer>(null), page = useRef("")

  const open = (server: string, url = server + "/") => {
    setAsking(false); setLost("")
    if (at?.server === server && !lost) web.current?.injectJavaScript(`location.href = ${JSON.stringify(url)}; true`)
    else { page.current = ""; setAt({server, url, turn: (at?.turn ?? 0) + 1}) }
  }
  /** Opens mizly:https://address/#/room/… and says whether it was one of those. */
  const follow = (link: string | null | undefined) => {
    const url = link?.match(/^mizly:(https?:\/\/.*)/i)?.[1], server = addressOf(url)
    if (!url || !server) return false
    if (server === saved) open(server, url)
    // Any web page can make such a link, so nobody lands on a stranger's sign-in page without noticing.
    else Alert.alert("Open another Mizly?", `This link goes to ${server}. Only continue if you know who sent it.`, [{text: "Cancel", style: "cancel"}, {text: "Open", onPress: () => open(server, url)}])
    return server === saved
  }
  useEffect(() => { AsyncStorage.getItem("server").catch(() => null).then(s => setSaved(s ?? USUAL)) }, [])
  useEffect(() => {
    if (saved === undefined) return
    Linking.getInitialURL().catch(() => null).then(link => { if (!follow(link) && saved) open(saved) })
  }, [saved === undefined])
  // Renewed on every render, so it always sees the current state.
  useEffect(() => { const s = Linking.addEventListener("url", e => { follow(e.url) }); return () => s.remove() })

  /** What the page may ask of the app. */
  const command = (what: string) => {
    if (what === "servers") setAsking(true)
    else if (what === "wide" || what === "any") {
      setWide(what === "wide")
      void (what === "wide" ? ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE) : ScreenOrientation.unlockAsync()).catch(() => {})
    }
    else if (what.startsWith("own?")) own(JSON.parse(what.slice(4)))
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
  const heard = (what: object) => { if (addressOf(page.current) === at?.server) web.current?.injectJavaScript(`window.mizlyHear?.(${JSON.stringify(what)}); true`) }
  const plex = (url: string) => /^https:\/\/([a-z0-9-]+\.)*plex\.tv$/.test(addressOf(url) ?? "")
  const mayOpen = (url: string) => {
    if (url.startsWith("mizly:")) { if (addressOf(page.current) === at?.server) command(url.slice(6)); return false }
    // Connecting Plex goes through its own site and comes back. That site also loads parts from elsewhere.
    if (addressOf(url) === at?.server || plex(url) || plex(page.current)) return true
    if (addressOf(url)) Linking.openURL(url).catch(() => {})
    return false
  }

  const panel = asking || !!lost
  return <SafeAreaProvider style={look.ground}><SafeAreaView style={look.fill} edges={wide ? [] : ["top", "right", "bottom", "left"]}>
    {/* The web view makes room for the keyboard itself. */}
    <KeyboardAvoidingView style={look.fill} behavior="padding" enabled={panel}>
    <StatusBar barStyle="light-content" hidden={wide} />
    {at && <View style={[look.fill, panel && look.hidden]}>
      {/* The page is see-through while a film plays, and the film is behind it. */}
      <Film ref={film} style={StyleSheet.absoluteFill} pointerEvents="none" onHeard={e => heard({name: e.nativeEvent.name, data: e.nativeEvent.data})} />
      <WebView<object> key={at.turn} ref={web} source={{uri: at.url}} style={look.clear} containerStyle={look.clear}
        applicationNameForUserAgent={`MizlyApp/${version}+exo+home iOS`} originWhitelist={["*"]} setSupportMultipleWindows={false}   // +exo: this app has a player of its own, which speaks like Android's
        allowsInlineMediaPlayback allowsBackForwardNavigationGestures={!wide} mediaPlaybackRequiresUserAction={false}   // a room starts everyone's video by itself
        injectedJavaScript={PAGE} onShouldStartLoadWithRequest={r => mayOpen(r.url)}
        onMessage={e => { if (addressOf(e.nativeEvent.url) === at.server) command(e.nativeEvent.data) }}
        onNavigationStateChange={n => { page.current = n.url }}
        onLoadStart={() => { film.current?.stop().catch(() => {}) }}
        onError={({nativeEvent: {code}}) => setLost(code <= -1200 && code >= -1206 ? "This device doesn't trust its security certificate." : "Check that it's running and that this device is connected.")}
        onContentProcessDidTerminate={() => setAt({...at, url: at.server + "/", turn: at.turn + 1})} renderError={() => <View style={look.ground} />}
        webviewDebuggingEnabled />{/* takes a cable and a Mac, and the owner's permission */}
    </View>}
    {panel && (lost && !asking ? <Panel title={`Can't reach ${at!.server}`} text={lost}>
      <Choice text="Try again" main onPress={() => open(at!.server)} />
      <Choice text="Change address" onPress={() => setAsking(true)} />
    </Panel> : <Ask saved={saved && saved !== USUAL ? saved : ""} leave={at && !lost ? () => setAsking(false) : undefined} done={server => { AsyncStorage.setItem("server", server).catch(() => {}); setSaved(server); open(server) }} />)}
  </KeyboardAvoidingView></SafeAreaView></SafeAreaProvider>
}

function Ask({saved, leave, done}: {saved: string, leave?: () => void, done: (server: string) => void}) {
  const [text, setText] = useState(saved), [note, setNote] = useState(""), [busy, setBusy] = useState(false), [on, setOn] = useState(false)
  const here = useRef(true)
  useEffect(() => { here.current = true; return () => { here.current = false } }, [])
  const connect = async () => {
    const address = addressOf(text.trim() || USUAL)
    if (busy) return
    if (!address) return setNote("That doesn't look like an address.")
    setBusy(true); setNote("Looking…")
    let sorry = `Something answered at ${address}, but it isn't Mizly.`
    const found = await findMizly(address).catch(() => { sorry = `No answer from ${address}. Check the address, and that this device is on the same network.`; return null })
    if (!here.current) return
    setBusy(false)
    if (found) done(found); else setNote(sorry)
  }
  return <Panel title="Where is your Mizly?" text={`Press Connect for ${USUAL.slice(8)}, or type another address.`} note={note}>
    <TextInput style={[look.field, on && look.on]} value={text} onChangeText={setText} onSubmitEditing={connect} autoFocus onFocus={() => setOn(true)} onBlur={() => setOn(false)}
      placeholder={USUAL.slice(8)} placeholderTextColor="#8c8c8c" inputMode="url" returnKeyType="go" submitBehavior="submit" autoCapitalize="none" autoCorrect={false} autoComplete="off" accessibilityLabel="Address" />
    <Choice text="Connect" main onPress={connect} />
    {leave && <Choice text="Cancel" onPress={leave} />}
  </Panel>
}

function Panel({title, text, note, children}: {title: string, text: string, note?: string, children: React.ReactNode}) {
  return <ScrollView contentContainerStyle={look.panel} keyboardShouldPersistTaps="handled"><View style={look.inside}>
    <Image source={require("../assets/logo.png")} style={look.logo} />
    <Text style={look.title} accessibilityRole="header">{title}</Text>
    <Text style={look.text}>{text}</Text>
    {children}
    <Text style={look.note} accessibilityLiveRegion="polite">{note}</Text>
  </View></ScrollView>
}

const Choice = ({text, main, onPress}: {text: string, main?: boolean, onPress: () => void}) => <Pressable style={({pressed}) => [look.choice, main && look.main, pressed && look.pressed]} accessibilityRole="button" onPress={onPress}>
  <Text style={[look.word, main && look.mainWord]}>{text}</Text>
</Pressable>

const look = StyleSheet.create({
  ground: {flex: 1, backgroundColor: "#101012"}, clear: {flex: 1, backgroundColor: "transparent"}, fill: {flex: 1}, hidden: {display: "none"},
  panel: {flexGrow: 1, justifyContent: "center", alignItems: "center", padding: 24}, inside: {width: "100%", maxWidth: 400},
  logo: {width: 60, height: 60}, title: {marginTop: 20, color: "#fff", fontSize: 30, fontWeight: "700"}, text: {marginTop: 8, marginBottom: 20, color: "#cfcfcf", fontSize: 16},
  field: {height: 56, paddingHorizontal: 18, marginBottom: 10, borderRadius: 16, borderWidth: 2, borderColor: "transparent", backgroundColor: "#2d2d2f", color: "#fff", fontSize: 17}, on: {borderColor: "#fff"},
  choice: {minHeight: 56, marginBottom: 10, alignItems: "center", justifyContent: "center", borderRadius: 28, backgroundColor: "#333336"}, main: {backgroundColor: "#fff"}, pressed: {opacity: .7},
  word: {color: "#fff", fontSize: 16, fontWeight: "500"}, mainWord: {color: "#000"}, note: {marginTop: 10, minHeight: 40, color: "#ffb38a", fontSize: 15},
})
