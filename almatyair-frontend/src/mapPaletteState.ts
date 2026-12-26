import {useState} from 'react'
import {rawColors} from './live'

export const palettes = {
  viridis: {label: 'Viridis', colors: ['#440154','#414487','#2A788E','#22A884','#7AD151','#FDE725']},
  graphite: {label: 'Графит', colors: ['#edf0f3','#cbd2da','#a4afbd','#7b899c','#536276','#2c394b']},
  brown: {label: 'Коричневая', colors: rawColors},
  ocean: {label: 'Океан', colors: ['#e4f5f3','#b8dfda','#83c4bd','#4f9f98','#26766f','#104b47']},
  violet: {label: 'Фиолетовая', colors: ['#f3e7fc','#ddc0f0','#b993df','#905dbe','#653894','#391c63']},
}
export type Preset = keyof typeof palettes
type Choice = {preset: Preset | 'custom'; custom: string[]}
const storageKey = 'almatyair.mapPalette'

function readChoice(): Choice {
  const fallback: Choice = {preset: 'ocean', custom: [...rawColors]}
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || 'null') as {preset:string;custom:string[]} | null
    // Preserve the removed multihue preset as a user's custom palette.
    if (saved?.preset==='sunset') return {preset:'custom',custom:['#fff0b6','#fbd377','#ffa14d','#f36c40','#ca393a','#891c40']}
    if (saved && (saved.preset === 'custom' || Object.hasOwn(palettes, saved.preset))
      && Array.isArray(saved.custom) && saved.custom.length === rawColors.length
      && saved.custom.every(color => /^#[0-9a-f]{6}$/i.test(color))) return {preset:saved.preset as Choice['preset'],custom:saved.custom}
  } catch { /* Storage can be unavailable or contain an obsolete setting. */ }
  return fallback
}

export function useMapPalette() {
  const [choice, setChoice] = useState(readChoice)
  function save(next: Choice) {
    setChoice(next)
    try { localStorage.setItem(storageKey, JSON.stringify(next)) } catch { /* Keep the in-session choice. */ }
  }
  const colors = choice.preset === 'custom' ? choice.custom : palettes[choice.preset].colors
  return {choice, save, colors}
}
