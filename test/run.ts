// Uses the real app on a running iPhone simulator, against a made-up Jellyfin: node test/run.ts
// Expects the simulator to be booted with the app installed, and ffmpeg. A simulator shares the Mac's network, so the Mizly inside the app answers here too.
import {spawn} from "node:child_process"
import {createServer, request} from "node:http"
import {createServer as listenTo} from "node:net"
import {mkdirSync} from "node:fs"
import {run} from "./den.ts"

const APP = "io.github.jakethesnkae.mizly", pictures = new URL("pictures/", import.meta.url).pathname, notes: string[] = [], problems: string[] = []
mkdirSync(pictures, {recursive: true})
const sim = (...args: string[]) => run("xcrun", "simctl", ...args).toString()
const sleep = (s: number) => new Promise(ok => setTimeout(ok, s * 1000)), said = (e: unknown) => e instanceof Error ? e.message : String(e)
const note = (what: string, value: unknown) => { console.log(what, value); notes.push(`${what}: ${value}`) }
const shot = (name: string) => sim("io", "booted", "screenshot", `${pictures}iphone-${name}.png`)
async function until<T>(what: string, check: () => T | Promise<T>, seconds = 40): Promise<T> {
  let last: unknown
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(.5)) try { const got = await check(); if (got) return got; last = got } catch (e) { last = said(e) }
  throw Error(`Gave up waiting for: ${what} (${last})`)
}

// Apple has no way to look inside an app's page from a script. So the page comes through here, with a line in it that asks what to do.
type Wish = {code: string, ok(v: unknown): void, no(e: Error): void}
let wishes: Wish[] = [], asked: ((w: Wish) => void) | null = null, busy: Wish | null = null
const hands = `<script>(async () => { for (;;) { try {
  const code = await (await fetch("/test/next")).text(); if (!code) continue
  let out; try { out = {got: await (0, eval)(code)} } catch (e) { out = {error: String(e)} }
  await fetch("/test/did", {method: "POST", body: JSON.stringify(out)}) } catch { await new Promise(ok => setTimeout(ok, 500)) } } })()</script>`
createServer((req, res) => {
  if (req.url === "/test/next") {
    const give = (w: Wish) => { asked = null; clearTimeout(late); busy = w; res.end(w.code) }, late = setTimeout(() => { if (asked === give) asked = null; res.end() }, 10000)
    const next = wishes.shift()
    return next ? give(next) : void (asked = give)
  }
  if (req.url === "/test/did") { let text = ""; req.on("data", d => text += d).on("end", () => { const {got, error} = JSON.parse(text), w = busy; busy = null; res.end(); error ? w?.no(Error(error)) : w?.ok(got) }); return }
  const page = req.url === "/", to = request({port: 48842, path: req.url, method: req.method, headers: page ? {...req.headers, "accept-encoding": "identity", "if-none-match": ""} : req.headers}, from => {
    const headers = {...from.headers}; delete headers["content-security-policy"]
    if (!page) { res.writeHead(from.statusCode!, headers); return void from.pipe(res) }
    delete headers["content-length"]; delete headers.etag; let html = ""
    from.on("data", d => html += d).on("end", () => { res.writeHead(from.statusCode!, headers); res.end(html + hands) })
  })
  to.on("error", () => res.destroy()); req.pipe(to); res.on("close", () => to.destroy())
}).listen(8000)
const js = (code: string) => new Promise<any>((ok, no) => {
  const late = setTimeout(() => { wishes = wishes.filter(x => x !== w); no(Error("the page didn't answer")) }, 15000)
  const w: Wish = {code, ok: v => { clearTimeout(late); ok(v) }, no: e => { clearTimeout(late); no(e) }}
  asked ? asked(w) : wishes.push(w)
})
const page = (what: string, expression: string, seconds?: number) => until(what, () => js(expression), seconds)
const part = async (what: string, steps: () => Promise<void>) => { try { await steps() } catch (e) { shot("problem-" + problems.length); problems.push(`${what}: ${said(e)}`); note("PROBLEM", problems.at(-1)) } }
const pixels = (name: string, filter: string) => run("ffmpeg", "-v", "error", "-i", `${pictures}iphone-${name}.png`, "-vf", filter, "-f", "rawvideo", "-")
const white = (name: string, from: number) => pixels(name, `crop=iw:ih*0.3:0:ih*${from},format=gray`).reduce((n: number, v: number) => n + Number(v > 230), 0)
const green = (name: string) => { const [r, g, b] = pixels(name, "crop=8:8:iw/2:ih/2,scale=1:1,format=rgb24"); note(name, `${r},${g},${b}`); if (!(g > 110 && r < 90 && b < 110)) throw Error("the film isn't on the screen") }

try {
  // As people have it
  sim("launch", "booted", APP); await until("the Mizly inside", async () => (await fetch("http://127.0.0.1:48842/healthz")).ok, 120); await sleep(12); shot("welcome")
  if (white("welcome", .1) + white("welcome", .4) < 300) throw Error("the welcome screen is empty")
  if ((await fetch("http://127.0.0.1:48842/api/home")).status !== 401) throw Error("anyone on this device can look in")
  sim("terminate", "booted", APP)
  // The same, with the hands in between
  const began = Date.now(); sim("launch", "booted", APP, "-test", "http://127.0.0.1:8000")
  await page("the first page", `!!document.querySelector(".first h1")`, 120)
  note("first page after", (Date.now() - began) / 1000 + " s"); note("agent", await js("navigator.userAgent"))
  await js(`api("/api/connect", {type: "jellyfin", address: "http://127.0.0.1:9001", username: "jake", password: "x"}).then(() => void setTimeout(() => location.reload(), 300))`)
  await page("titles", `document.querySelectorAll(".card").length > 5 && !!document.querySelector(".scene")`); await sleep(3); shot("home")

  const watch = async (id: string) => {
    await js(`location.hash = "#/item/" + home.rows[0].items[0].server + "/${id}"; 0`); await page("its page", `location.hash.endsWith("/${id}") && !!document.querySelector(".acts .main")`); await sleep(1)
    if (id === "f3") shot("title")
    await js(`document.querySelector(".acts .main").click()`)
    await page("the film", "video.currentTime > 3").catch(async e => { throw Error(said(e) + "\n" + await js(`JSON.stringify([own, spare, video.currentTime, video.readyState, video.error?.message, $("how").textContent, $("people").textContent, logs.slice(-4)])`)) })
  }
  const close = async () => { await js(`$("close").click()`); await sleep(1.5) }
  await part("AetherEngine", async () => {
    await watch("f3")
    if (!await js("own")) throw Error("the page played it by itself, " + await js("spare"))
    await js(`setPref("stats", true); box.classList.add("quiet")`); await sleep(2.5); note("stats", (await js(`$("stats").textContent`)).replaceAll("\n", ", ")); await js(`setPref("stats", false)`)
    await js("wake()"); await sleep(.5); shot("player")
    await js("screen_()"); await page("sideways", "innerWidth > innerHeight"); await sleep(2); await js("wake()"); await sleep(.5); shot("full")
    await js(`box.classList.add("quiet")`); await sleep(1); shot("film"); green("film")
    const words = Math.max(white("film", .6), white("film", .7)); note("subtitle", words + " white dots"); if (words < 300) throw Error("its subtitle isn't on the screen")
    if (await js("typeof setWords === 'function'")) {
      await js(`setWords("wordSize", 200)`); await sleep(1); shot("words"); const huge = Math.max(white("words", .5), white("words", .6), white("words", .7)); note("subtitle, huge", huge + " white dots"); if (huge < words * 1.8) throw Error("subtitles didn't get bigger")
      await js(`setWords("wordSize", 100); 0`)
      if (await js(`typeof setLate === "function"`)) {   // the subtitle is there from the start, so a minute later it isn't yet. Before night mode, which opens the film again in the middle of its only line
        const dots = (name: string) => { shot(name); return Math.max(white(name, .5), white(name, .6), white(name, .7)) }
        await js(`box.classList.add("quiet"); setLate("sub", 60); 0`); await sleep(2); const gone = dots("later"); await js(`setLate("sub", 0); 0`); await sleep(2); const there = dots("in time"); note("subtitle, a minute later and as it was", `${gone} and ${there} white dots`); if (there < 300 || gone > there / 2) throw Error("subtitles don't move")
      }
      await js(`setNight(true); 0`); await sleep(4); await page("playing in night mode", "!video.paused && video.readyState > 2"); const was = await js("video.currentTime"); await page("on and on", `video.currentTime > ${was + 1}`); note("night mode", await js(`JSON.stringify(aboutOwn().find(([n]) => n === "Audio")[1])`)); await js("setNight(false); 0"); await sleep(3); await page("and without", "!video.paused && video.readyState > 2")
      if (await js(`typeof setLate === "function"`)) {
        await js(`setLate("audio", .5); 0`); await sleep(4); await page("playing with later sound", "!video.paused && video.readyState > 2"); const at = await js("video.currentTime"); await page("on and on", `video.currentTime > ${at + 1}`); await js(`setLate("audio", 0); 0`); await sleep(3); await page("and as it was", "!video.paused && video.readyState > 2")
      }
    }
    await js("seekTo(5); 0"); await page("back at the start", "!video.seeking && video.currentTime > 5 && video.currentTime < 30")   // the film is only 90 s long
    const at = await js("video.currentTime")
    await js("skip(30)"); await page("a skip", `!video.seeking && video.currentTime > ${at + 30} && video.currentTime < ${at + 45}`)
    await js("toggle()"); await sleep(1.5); const held = await js("video.currentTime"); await sleep(1.5)
    if (await js("video.currentTime") !== held) throw Error("a pause doesn't hold")
    await js("toggle()"); await page("playing again", `video.currentTime > ${held + 1}`)
    // Without borders the picture reaches the edges, and whole again it doesn't. The film is 16:9, and an iPhone is wider. Its pictures always stand upright, so the side is at the top.
    const edge = async (name: string) => { await js(`box.classList.add("quiet")`); await sleep(1); shot(name); return [...pixels(name, "crop=8:8:iw*0.2:12,scale=1:1,format=rgb24")] as number[] }, isGreen = ([r, g, b]: number[]) => g > 110 && r < 90 && b < 110
    const filled = await edge("borderless"); note("borderless", await js(`JSON.stringify([borderless, closer(), visible, innerWidth, innerHeight])`)); await js(`$("size").click(); 0`); await sleep(1); const whole = await edge("bordered"); await js(`$("size").click(); 0`)
    note("the edge, filled and whole", `${filled} | ${whole}`); if (isGreen(filled) === isGreen(whole)) throw Error("the picture doesn't fill the screen")
    const can = await js("!!window.mizlyFloats")
    await js(`document.addEventListener("visibilitychange", () => { window.left = document.hidden ? video.currentTime : left }); window.left = 0`)   // a busy Mac takes seconds to open the other app
    sim("launch", "booted", "com.apple.Preferences"); await sleep(6); shot("floating"); sim("launch", "booted", APP); await sleep(2)
    const before = await js("left"), after = await js("video.currentTime"), waits = await js("video.paused"); note("6 s away", `${before.toFixed(1)} to ${after.toFixed(1)}, ${waits ? "waits" : "goes on"}, small window ${can}`)
    if (!before) throw Error("the app never went to the background")
    if (!can && after - before > 5) throw Error("the film went on without a window")   // iOS 26 stops the whole app before it hears that it left, so there the film goes on once someone is back
    await js("video.paused && toggle(); 0")   // like other players, it waits for you
    await page("playing after coming back", `!video.paused && video.currentTime > ${after + 1}`)
    await js(`box.classList.add("quiet")`); await sleep(1); shot("back"); green("back")
    await js("seekTo(video.duration - 2)"); await page("the end", "video.ended"); await js("seekTo(5); video.play(); 0"); await page("playing it again", "!video.ended && video.currentTime > 6")
    await close()
  })
  for (const [id, what] of [["f4", "dts"], ["f7", "truehd"], ["f5", "odd"], ["f6", "disc"]]) await part(what, async () => {
    try {
      await watch(id); await js(`setPref("stats", true)`); await sleep(2.5); note(what, (await js(`[own, $("how").textContent, video.error?.message].join(", ") + ", " + $("stats").textContent`)).replaceAll("\n", ", ")); await js(`setPref("stats", false)`)
      if (!await js("own")) throw Error("AetherEngine didn't play it")
      await js(`box.classList.add("quiet")`); await sleep(1); shot(what); green(what)
    } finally { await close() }
  })
  // Without ffmpeg, Mizly asks the media server to draw styled subtitles into the picture. The made-up one can't, so this only sees that such a film plays.
  await part("a film with styled subtitles", async () => { await watch("f1"); await close() })
  await part("TVs", async () => {
    if (!await js(`typeof castMenu === "function"`)) return note("TVs", "the Mizly inside is too old for them")
    // A made-up Chromecast on this Mac. The app hears it as it would hear one at home.
    const ear = listenTo(c => c.on("error", () => {})).listen(8019, "0.0.0.0")
    const told = spawn("dns-sd", ["-R", "Living Room", "_googlecast._tcp", "local", "8019", "id=abc123", "fn=Living Room TV", "md=Chromecast Ultra", "ca=4101"], {stdio: "ignore"})
    try {
      await watch("f3"); await js(`$("devices").click(); 0`)
      await page("the TV", `document.querySelector("dialog.pop")?.textContent.includes("Living Room TV") && document.querySelector("dialog.pop").textContent.includes("AirPlay")`, 40); await sleep(.5); shot("tvs")
      await js(`[...document.querySelectorAll("dialog.pop button")].find(b => b.textContent.includes("AirPlay")).click(); 0`); await sleep(4); shot("airplay")   // Apple's own list, over the film
    } finally { told.kill(); ear.close() }
  })
  await part("starting again", async () => {
    sim("terminate", "booted", APP); await sleep(2); sim("launch", "booted", APP, "-test", "http://127.0.0.1:8000")
    await page("everything remembered", `document.querySelectorAll(".card").length > 5`, 60)
  })
  console.log("::notice::" + notes.join("%0A"))
  if (problems.length) throw Error(problems.join("\n"))
  process.exit()
} catch (e) {
  try { shot("end") } catch {}
  console.log("::error::" + said(e).replaceAll("\n", "%0A")); console.log("::notice::" + notes.join("%0A")); process.exit(1)
}
