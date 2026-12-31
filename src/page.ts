// Runs inside Mizly's page once it has loaded, and tells the app what the page can't do by itself.
export const PAGE = `(() => {
  if (window.inMizlyApp) return
  window.inMizlyApp = true
  const say = what => ReactNativeWebView.postMessage(what)
  window.mizlyCast = {look: () => say("casts"), airplay: () => say("airplay")}
  navigator.share = async ({url}) => say("share?" + encodeURIComponent(url))
  addEventListener("click", e => { const a = e.target.closest?.("a[href^='mizly:']"); if (a) { e.preventDefault(); say(a.href.slice(6)) } }, true)
  document.addEventListener("fullscreenchange", () => say(document.fullscreenElement ? "wide" : "any"))
  // Leaving the app stops the video, and nothing in the page may start it again until someone is back.
  const play = HTMLMediaElement.prototype.play
  let going = null   // window.mizlyFloats comes from the app, once it knows
  HTMLMediaElement.prototype.play = function () { return document.hidden ? Promise.reject(new DOMException("The app is in the background", "AbortError")) : play.call(this) }
  document.addEventListener("visibilitychange", () => {
    // A film in the app's own player may go on in a small window. If it doesn't, the app stops it.
    const floats = window.mizlyFloats && typeof own === "boolean" && own
    if (document.hidden) { const v = document.querySelector("video"); going = v && !v.paused && !floats ? v : null; going?.pause() }
    else going?.play().catch(() => {})
  })
})(); true`
