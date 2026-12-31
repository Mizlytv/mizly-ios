import {requireNativeModule, requireNativeView} from "expo"
import type {ComponentType, Ref} from "react"
import type {ViewProps} from "react-native"

/** AetherEngine, on the screen behind Mizly's page. What it hears has the same names as in the Windows and Android apps, so the page treats them alike. */
export type FilmPlayer = {load(url: string, start: number, audio: number, sub: number): Promise<void>, stop(): Promise<void>, set(name: string, value: number): Promise<void>, airplay(): Promise<void>}
type FilmProps = ViewProps & {ref?: Ref<FilmPlayer>, onHeard(e: {nativeEvent: {name: string, data?: unknown}}): void}
export const Film: ComponentType<FilmProps> = requireNativeView<FilmProps>("MizlyPlayer")

/** Starts the Mizly inside this app if it isn't running, and gives the address that lets the page in. */
export const door = () => requireNativeModule<{door(): Promise<string>}>("MizlyPlayer").door()

/** The Chromecasts at home. Looking takes three seconds, and the first time iOS asks whether the app may. */
export const casts = () => requireNativeModule<{casts(): Promise<{id: string, name: string, model: string, address: string}[]>}>("MizlyPlayer").casts()
