import { loadFont } from '@remotion/google-fonts/Geist'
import { loadFont as loadMono } from '@remotion/google-fonts/GeistMono'

// Geist is the Hub's own typeface, so the videos read like the pages they sit on.
const { fontFamily } = loadFont('normal', { weights: ['400', '500', '600', '700', '800'], subsets: ['latin'] })
const { fontFamily: monoFamily } = loadMono('normal', { weights: ['400', '500'], subsets: ['latin'] })

export const FONT = `${fontFamily}, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`
export const MONO = `${monoFamily}, ui-monospace, Consolas, monospace`

export const C = {
  stage: '#070a10',
  stageGlow: '#13233b',
  ink: '#ffffff',
  inkSoft: 'rgba(255,255,255,0.62)',
  brand: '#7cc4f5',
  brandDeep: '#2b8fd6',
  green: '#22c55e',
  amber: '#f5b301',
  red: '#ef4444',
  tap: 'rgba(124,196,245,0.95)',
  // Google-style screens: plain, light, high contrast.
  g: { bg: '#ffffff', text: '#1f1f1f', soft: '#5f6368', line: '#dadce0', blue: '#0b57d0', blueSoft: '#d3e3fd', chip: '#f1f3f4' },
}
