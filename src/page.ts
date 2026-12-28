// Runs inside Mizly's page once it has loaded, and tells the app what the page can't do by itself.
export const PAGE = `(() => {
  if (window.inMizlyApp) return
  window.inMizlyApp = true
  const say = what => ReactNativeWebView.postMessage(what)
  navigator.share = async ({url}) => say("share?" + encodeURIComponent(url))
  addEventListener("click", e => { const a = e.target.closest?.("a[href^='mizly:']"); if (a) { e.preventDefault(); say(a.href.slice(6)) } }, true)
  document.addEventListener("fullscreenchange", () => say(document.fullscreenElement ? "wide" : "any"))
  // Leaving the app stops the video, and nothing in the page may start it again until someone is back.
  const play = HTMLMediaElement.prototype.play
  let going = null
  HTMLMediaElement.prototype.play = function () { return document.hidden ? Promise.reject(new DOMException("The app is in the background", "AbortError")) : play.call(this) }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { const v = document.querySelector("video"); going = v && !v.paused ? v : null; going?.pause() }
    else going?.play().catch(() => {})
  })
})(); true`
