import type {ExpoConfig} from "expo/config"
import {withXcodeProject, type ConfigPlugin} from "expo/config-plugins"
import {version} from "./package.json"

// Expo makes the Xcode project from this file, so it isn't kept here. The one Swift file talks to the player.

/** AetherEngine comes as a Swift package, which Expo has no setting for. */
const withAether: ConfigPlugin = config => withXcodeProject(config, c => {
  const all = c.modResults.hash.project.objects, own = c.modResults.getFirstTarget()
  const add = (kind: string, id: string, name: string, value: object) => { (all[kind] ??= {})[id] = {isa: kind, ...value}; all[kind][id + "_comment"] = name; return {value: id, comment: name} }
  const from = add("XCRemoteSwiftPackageReference", "AE7E00000000000000000001", "AetherEngine", {repositoryURL: '"https://github.com/superuser404notfound/AetherEngine"', requirement: {kind: "exactVersion", version: "7.87.0"}})
  const product = add("XCSwiftPackageProductDependency", "AE7E00000000000000000002", "AetherEngine", {package: from.value, productName: "AetherEngine"})
  const linked = add("PBXBuildFile", "AE7E00000000000000000003", "AetherEngine in Frameworks", {productRef: product.value})
  const project = c.modResults.getFirstProject().firstProject, target = all.PBXNativeTarget[own.uuid]
  ;(project.packageReferences ??= []).push(from); (target.packageProductDependencies ??= []).push(product)
  c.modResults.pbxFrameworksBuildPhaseObj(own.uuid).files.push(linked)
  return c
})

const SIDES = ["Portrait", "LandscapeLeft", "LandscapeRight", "PortraitUpsideDown"].map(s => "UIInterfaceOrientation" + s)

const config: ExpoConfig = {
  name: "Mizly",
  slug: "mizly",
  version,
  scheme: "mizly",   // invite links can open the app: mizly:https://address/#/room/…
  icon: "assets/icon.png",
  platforms: ["ios"],
  ios: {
    bundleIdentifier: "io.github.jakethesnkae.mizly",
    buildNumber: "1",
    deploymentTarget: "17.4",   // what AetherEngine needs
    supportsTablet: true, requireFullScreen: true,   // iPads only let an app turn the screen when it has all of it
    infoPlist: {
      UIUserInterfaceStyle: "Dark",
      UISupportedInterfaceOrientations: SIDES.slice(0, 3), "UISupportedInterfaceOrientations~ipad": SIDES,
      NSAppTransportSecurity: {NSAllowsArbitraryLoads: true},   // many people run Mizly or a media server at home without a certificate
      NSLocalNetworkUsageDescription: "So films come straight from your media server when you're at home.",
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  experiments: {inlineModules: {watchedDirectories: ["apple"]}},   // built into the app itself, next to the Swift package it needs
}
export default withAether(config)
