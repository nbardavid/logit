// Notes the user pins on a screen Claude showed: they land in the chat's composer, the picture
// with its numbered pins and one line per note, to read over and send.
import { createContext, use } from 'react'

import type { Image } from '../chat/model'
import type { Annotated } from '../report/blocks'

import { addToDraft } from './drafts'
import { LONG_EDGE, MAX_BYTES } from './pasted-images'
import { shotData } from './shots'

/** Set by a chat whose composer can take notes; without it, screens only zoom. */
export const AnnotateContext = createContext<((shots: Annotated[]) => void) | undefined>(undefined)
export const useAnnotate = () => use(AnnotateContext)

const percent = (n: number) => `${Math.round(n * 100)}%`

/** The notes in words; `places` says where each pin is, for a message without the picture. */
export function notesText(shot: Annotated, places: boolean): string {
  const which = [shot.side, shot.file].filter((s) => s !== undefined)
  const head = `Notes on “${shot.caption}”${which.length > 0 ? ` (${which.join(', ')})` : ''}:`
  const lines = shot.pins.map((p, i) => {
    const place = places ? `(${percent(p.x)} across, ${percent(p.y)} down) ` : ''
    // One line each, however it was typed: the numbers are the list.
    return `${i + 1}. ${place}${p.text.trim().replaceAll(/\s*\n\s*/g, ' ')}`
  })
  return [head, ...lines].join('\n')
}

/** The picture with its pins drawn on it, as Claude takes images. */
async function pinned(shot: Annotated): Promise<Image> {
  const img = document.createElement('img')
  img.src = await shotData(shot.url)
  await img.decode()
  const scale = Math.min(1, LONG_EDGE / Math.max(img.naturalWidth, img.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(img.naturalWidth * scale)
  canvas.height = Math.round(img.naturalHeight * scale)
  const ctx = canvas.getContext('2d')
  if (ctx === null) throw new Error('No canvas')
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  const look = getComputedStyle(document.documentElement)
  const ink = look.getPropertyValue('--foreground')
  const paper = look.getPropertyValue('--background')
  const r = Math.max(11, Math.max(canvas.width, canvas.height) * 0.012)
  ctx.font = `600 ${r * 1.15}px system-ui`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (const [i, p] of shot.pins.entries()) {
    const [x, y] = [p.x * canvas.width, p.y * canvas.height]
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fillStyle = ink
    ctx.fill()
    ctx.lineWidth = r * 0.2
    ctx.strokeStyle = paper
    ctx.stroke()
    ctx.fillStyle = paper
    ctx.fillText(String(i + 1), x, y + r * 0.06)
  }
  let url = canvas.toDataURL('image/png')
  if (url.length * 0.75 > MAX_BYTES) url = canvas.toDataURL('image/jpeg', 0.9)
  const [head = '', data = ''] = url.split(',')
  return { data, mediaType: head.slice('data:'.length, head.indexOf(';')) }
}

/**
 * Puts notes in a chat's composer. While Claude waits on a question (`asking`) they go as
 * words alone, each saying where its pin is: the answer to a question carries no picture. So
 * do the notes on a picture that can't be read again.
 */
export async function annotateInto(chat: string, shots: Annotated[], asking: boolean) {
  const parts = await Promise.all(
    shots.map(async (shot) => {
      const image = asking ? null : await pinned(shot).catch(() => null)
      return { images: image ? [image] : [], text: notesText(shot, image === null) }
    })
  )
  addToDraft(chat, {
    images: parts.flatMap((p) => p.images),
    text: parts.map((p) => p.text).join('\n\n'),
  })
}
