// PDF output: accreditation badges and the marketing photo book.
// jsPDF is loaded on demand from cdnjs so the main app stays small.
import logoUrl from './logo-competition.png'
import { urlToDataUrl } from './photos.jsx'

const NAVY = [18, 18, 54]
const MUTED = [74, 79, 110]
const LINE = [228, 230, 240]

let jspdfPromise = null
function loadJsPDF() {
  if (window.jspdf?.jsPDF) return Promise.resolve(window.jspdf)
  jspdfPromise = jspdfPromise || new Promise((res, rej) => {
    const s = document.createElement('script')
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js'
    s.onload = () => (window.jspdf?.jsPDF ? res(window.jspdf) : rej(new Error('PDF library did not load')))
    s.onerror = () => { jspdfPromise = null; rej(new Error('PDF library could not be downloaded. Check the internet connection.')) }
    document.head.appendChild(s)
  })
  return jspdfPromise
}

function hex(h) { const n = parseInt(h.replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255] }

async function logoPng() {
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = logoUrl })
    const c = document.createElement('canvas')
    c.width = img.naturalWidth; c.height = img.naturalHeight
    c.getContext('2d').drawImage(img, 0, 0)
    return { data: c.toDataURL('image/png'), ratio: img.naturalWidth / img.naturalHeight }
  } catch { return null }
}

// The built-in PDF fonts only cover basic Latin; swap the punctuation the meet name uses.
const pdfText = (t) => String(t || '').replace(/\s*·\s*/g, ' - ').replace(/[–—]/g, '-')

function imgSize(dataUrl) {
  return new Promise((res) => { const i = new Image(); i.onload = () => res({ w: i.naturalWidth, h: i.naturalHeight }); i.onerror = () => res(null); i.src = dataUrl })
}

// Fit an image inside a box, centred.
function fit(doc, data, fmt, x, y, w, h, size) {
  if (!data || !size) return
  const s = Math.min(w / size.w, h / size.h)
  const dw = size.w * s, dh = size.h * s
  doc.addImage(data, fmt, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh, undefined, 'FAST')
}

async function loadPhotos(people, onProgress) {
  const out = new Array(people.length)
  let n = 0
  const queue = people.map((p, i) => [p, i])
  async function worker() {
    while (queue.length) {
      const [p, i] = queue.shift()
      out[i] = await urlToDataUrl(p.photoUrl, 480)
      onProgress?.(++n, people.length)
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker))
  return out
}

function initials(name) {
  return String(name || '').split(/\s+/).filter(Boolean).slice(0, 2).map((t) => t[0].toUpperCase()).join('')
}

function photoOrPlaceholder(doc, photo, name, x, y, w, h) {
  if (photo) { doc.addImage(photo, 'JPEG', x, y, w, h, undefined, 'FAST'); return }
  doc.setFillColor(238, 240, 255); doc.rect(x, y, w, h, 'F')
  doc.setTextColor(31, 35, 201); doc.setFont('helvetica', 'bold'); doc.setFontSize(w * 0.9)
  doc.text(initials(name) || '?', x + w / 2, y + h / 2, { align: 'center', baseline: 'middle' })
}

// ---- Swimmer bag tag (marketing design "Swimmer Bag Tags | International 26") ----
// Measured from the artwork on a 105 x 148.5 mm card: the white photo circle, and the
// gap between the circle and the thin line above "SWIMMER. Obviously."
const TAG = { cx: 52.5, cy: 48.6, r: 24.05, textX: 9.0, textW: 87, textTop: 73.2, textH: 9.9 }

// Measure the photo circle (white disc) and the thin line on the uploaded design itself,
// so the photo always matches the artwork exactly, whatever size it was saved at.
async function measureTag(src) {
  const img = await loadImage(src)
  if (!img) return { ...TAG }
  const w = 630, h = Math.round(w * img.naturalHeight / img.naturalWidth) // 6 px per mm
  const c = document.createElement('canvas'); c.width = w; c.height = h
  const ctx = c.getContext('2d', { willReadFrequently: true }); ctx.drawImage(img, 0, 0, w, h)
  const d = ctx.getImageData(0, 0, w, h).data
  const mm = w / 105
  let x0 = w, x1 = -1, y0 = h, y1 = -1
  for (let y = 0; y < h * 0.55; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4
    if (d[i] > 225 && d[i + 1] > 225 && d[i + 2] > 225) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
  }
  const out = { ...TAG }
  const rr = Math.max(x1 - x0 + 1, y1 - y0 + 1) / 2 / mm
  if (x1 > 0 && rr > 15 && rr < 32) {
    out.cx = (x0 + x1 + 1) / 2 / mm; out.cy = (y0 + y1 + 1) / 2 / mm
    out.r = rr + 0.12 // just over the white edge, under the design's own black ring
  }
  // The thin dark line above "SWIMMER.": the first mostly-dark row below the circle.
  for (let y = Math.round((out.cy + out.r) * mm) + 2; y < h * 0.7; y++) {
    let dark = 0
    for (let x = Math.round(w * 0.15); x < w * 0.85; x++) { const i = (y * w + x) * 4; if (d[i] + d[i + 1] + d[i + 2] < 200) dark++ }
    if (dark > w * 0.5) { out.textTop = y / mm - 10.4; break }
  }
  return out
}
const TAG_BLUE = '#057EE9', TAG_INK = '#0A0A14'
const PX = 12 // canvas pixels per mm (≈ 300 dpi)

let fontReady
function loadTagFont() {
  // Closest free match to the design's grotesk lettering (the PDF has it as outlines).
  return (fontReady = fontReady || (async () => {
    try {
      if (!document.querySelector('link[data-tag-font]')) {
        const l = document.createElement('link')
        l.rel = 'stylesheet'; l.dataset.tagFont = '1'
        l.href = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap'
        document.head.appendChild(l)
        await new Promise((ok) => { l.onload = ok; l.onerror = ok; setTimeout(ok, 4000) })
      }
      await Promise.all(['500', '600'].map((w) => document.fonts.load(`${w} 48px Inter`)))
    } catch { /* falls back to the system sans-serif */ }
  })())
}
const FONT = "Inter, 'Helvetica Neue', Arial, sans-serif"
const displayName = (n) => (n && n.includes(',') ? `${n.split(',').slice(1).join(',').trim()} ${n.split(',')[0].trim()}` : String(n || '')).replace(/\s+/g, ' ').trim()

function loadImage(src) {
  return new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src })
}

// Round photo (or initials) that fills the design's white circle.
async function tagCircle(photo, name, R = TAG.r) {
  const d = Math.round(R * 2 * PX)
  const c = document.createElement('canvas'); c.width = d; c.height = d
  const ctx = c.getContext('2d')
  ctx.beginPath(); ctx.arc(d / 2, d / 2, d / 2, 0, Math.PI * 2); ctx.closePath(); ctx.clip()
  const img = photo ? await loadImage(photo) : null
  if (img) {
    // Fill the whole circle with the photo, edge to edge, keeping the full head.
    const iw = img.naturalWidth, ih = img.naturalHeight
    const t = document.createElement('canvas'); t.width = iw; t.height = ih
    const tc = t.getContext('2d', { willReadFrequently: true }); tc.drawImage(img, 0, 0)
    const px = tc.getImageData(0, 0, iw, ih).data
    const at = (x, y) => { const i = (Math.min(ih - 1, Math.max(0, y)) * iw + Math.min(iw - 1, Math.max(0, x))) * 4; return [px[i], px[i + 1], px[i + 2]] }
    const dist = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])
    // 1. Plain white padding around the photo (some uploads have it): skip it.
    const ink = (x, y) => { const c = at(x, y); return c[0] < 246 || c[1] < 246 || c[2] < 246 }
    let x0 = iw, x1 = -1, y0 = ih, y1 = -1
    for (let y = 0; y < ih; y += 2) for (let x = 0; x < iw; x += 2) if (ink(x, y)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
    if (x1 < 0) { x0 = 0; y0 = 0; x1 = iw - 1; y1 = ih - 1 }
    // 2. Background colour = the photo's side edges near the top (red wall, white studio…).
    const bgPts = []
    for (let f = 0.08; f <= 0.3; f += 0.02) { const y = Math.round(y0 + (y1 - y0) * f); bgPts.push(at(x0 + 3, y), at(x1 - 3, y)) }
    const bg = [0, 1, 2].map((k) => Math.round(bgPts.reduce((n, c) => n + c[k], 0) / bgPts.length))
    // 3. Strips across the top that are not the background (a white/grey band): skip them.
    const offRow = (y) => { let off = 0, n = 0; for (let x = x0; x <= x1; x += 6) { n++; if (dist(at(x, y), bg) > 90) off++ } return off / n > 0.7 }
    while (y0 < y1 - (y1 - y0) * 0.85 && offRow(y0)) y0 += 1
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1
    const side = Math.min(bw, bh)
    const sx = x0 + (bw - side) / 2
    // 4. Light background: a little air above the hair. Coloured background: start at the top.
    const light = bg[0] > 200 && bg[1] > 200 && bg[2] > 200
    // (On a light background the space above the photo is filled with that same colour.)
    const sy = light ? y0 - side * 0.08 : Math.max(0, Math.min(y0, ih - side))
    const k = d / side
    ctx.fillStyle = `rgb(${bg[0]},${bg[1]},${bg[2]})`; ctx.fillRect(0, 0, d, d)
    ctx.drawImage(img, -sx * k, -sy * k, iw * k, ih * k)
  } else {
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, d, d)
    ctx.fillStyle = TAG_BLUE; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    ctx.font = `600 ${Math.round(d * 0.3)}px ${FONT}`
    ctx.fillText(initials(displayName(name)) || '?', d / 2, d / 2 + d * 0.02)
  }
  return c.toDataURL('image/png')
}

// Name (white) and club (ink) set left-aligned like "SWIMMER. Obviously.".
function tagText(name, club) {
  const w = Math.round(TAG.textW * PX), h = Math.round(TAG.textH * PX)
  const c = document.createElement('canvas'); c.width = w; c.height = h
  const ctx = c.getContext('2d')
  ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left'
  let size = 7.4 * PX
  const nm = displayName(name)
  do { ctx.font = `500 ${size}px ${FONT}`; size -= 0.2 * PX } while (ctx.measureText(nm).width > w && size > 3.6 * PX)
  ctx.fillStyle = '#ffffff'
  ctx.fillText(nm, 0, 6.0 * PX)
  if (club) {
    const cl = String(club).toUpperCase()
    let cs = 2.5 * PX
    try { ctx.letterSpacing = `${0.12 * PX}px` } catch { /* older browsers */ }
    do { ctx.font = `600 ${cs}px ${FONT}`; cs -= 0.1 * PX } while (ctx.measureText(cl).width > w && cs > 1.6 * PX)
    ctx.fillStyle = TAG_INK
    ctx.fillText(cl, 0, 9.2 * PX)
  }
  return c.toDataURL('image/png')
}

// Organizer pass with photo: the Officials design (photo frame and name), with its
// "OFFICIALS PASS" title replaced by the "ORGANIZER PASS" title from the Organizer design.
// Both designs share the same background, so the old title is erased with the other
// design's pixels. Positions in mm on the 105 x 148.5 mm card.
async function organizerPhotoFront(officialsUrl, organizerUrl) {
  const [oi, gi] = await Promise.all([officialsUrl, organizerUrl].map(async (u) => loadImage(await urlToDataUrl(u, 1240))))
  if (!oi || !gi) return urlToDataUrl(organizerUrl, 1240)
  const W = 1240, H = Math.round(W * 148.5 / 105), mm = W / 105
  const grab = (img) => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(img, 0, 0, W, H); return x.getImageData(0, 0, W, H) }
  const O = grab(oi), G = grab(gi)
  const y0 = Math.round(52 * mm), y1 = Math.round(76 * mm)
  // Text pixels: light and not blue (the background pattern is blue), grown by 2 px.
  const isText = (d, i) => (d[i] + d[i + 1] + d[i + 2]) / 3 > 30 && d[i + 2] - d[i] < 30
  const grow = (src) => {
    const m = new Uint8Array(W * (y1 - y0))
    for (let y = y0; y < y1; y++) for (let x = 0; x < W; x++) if (isText(src.data, (y * W + x) * 4)) {
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const yy = y + dy - y0, xx = x + dx
        if (yy >= 0 && yy < y1 - y0 && xx >= 0 && xx < W) m[yy * W + xx] = 1
      }
    }
    return m
  }
  const mo = grow(O), mg = grow(G)
  for (let y = y0; y < y1; y++) for (let x = 0; x < W; x++) {
    const k = (y - y0) * W + x, i = (y * W + x) * 4
    if (!mo[k]) continue
    for (let c = 0; c < 3; c++) O.data[i + c] = mg[k] ? 0 : G.data[i + c]
  }
  const c = document.createElement('canvas'); c.width = W; c.height = H
  const ctx = c.getContext('2d')
  ctx.putImageData(O, 0, 0)
  // The organizer title (its white letters only), scaled into the officials title area.
  const t0 = 76.3 * mm, t1 = 98.6 * mm, x0 = 6 * mm, x1 = 99 * mm
  const k = (73.6 - 54.9) / (98.6 - 76.3)
  const tw = Math.round((x1 - x0) * k), th = Math.round((t1 - t0) * k)
  const t = document.createElement('canvas'); t.width = tw; t.height = th
  const tx = t.getContext('2d')
  tx.drawImage(gi, x0 * gi.naturalWidth / W, t0 * gi.naturalHeight / H, (x1 - x0) * gi.naturalWidth / W, (t1 - t0) * gi.naturalHeight / H, 0, 0, tw, th)
  const td = tx.getImageData(0, 0, tw, th)
  for (let i = 0; i < td.data.length; i += 4) {
    const l = (td.data[i] + td.data[i + 1] + td.data[i + 2]) / 3
    td.data[i + 3] = Math.max(0, Math.min(255, (l - 110) / 120 * 255))
    td.data[i] = td.data[i + 1] = td.data[i + 2] = 255
  }
  tx.putImageData(td, 0, 0)
  ctx.drawImage(t, Math.round((W - tw) / 2), Math.round(54.9 * mm))
  return c.toDataURL('image/jpeg', 0.92)
}

// ---- VIC26 Short Course passes ----
let vicFontReady
function loadVicFont() {
  // The design's lettering is Funnel Display (free on Google Fonts).
  return (vicFontReady = vicFontReady || (async () => {
    try {
      if (!document.querySelector('link[data-vic-font]')) {
        const l = document.createElement('link')
        l.rel = 'stylesheet'; l.dataset.vicFont = '1'
        l.href = 'https://fonts.googleapis.com/css2?family=Funnel+Display:wght@500;700&display=swap'
        document.head.appendChild(l)
        await new Promise((ok) => { l.onload = ok; l.onerror = ok; setTimeout(ok, 4000) })
      }
      await document.fonts.load("500 48px 'Funnel Display'")
    } catch { /* falls back to the system sans-serif */ }
  })())
}
const VIC_FONT = "'Funnel Display', 'Helvetica Neue', Arial, sans-serif"

// "Last, First M" (HY-TEK) or "First Middle Last" -> ["FIRST M", "LAST"].
function nameLines(name) {
  const n = String(name || '').replace(/\s+/g, ' ').trim()
  if (n.includes(',')) return [n.split(',').slice(1).join(' ').trim(), n.split(',')[0].trim()].map((t) => t.toUpperCase())
  const w = n.split(' ')
  return w.length < 2 ? [n.toUpperCase(), ''] : [w.slice(0, -1).join(' ').toUpperCase(), w[w.length - 1].toUpperCase()]
}

// The photo cropped to a square that fills the frame edge to edge (head and shoulders:
// the crop keeps the top of the portrait). No photo: initials on grey.
async function vicPhoto(photo, name) {
  const d = 320 // ≈ 320 dpi on the 25.4 mm frame
  const c = document.createElement('canvas'); c.width = d; c.height = d
  const ctx = c.getContext('2d')
  const img = photo ? await loadImage(photo) : null
  if (img) {
    const iw = img.naturalWidth, ih = img.naturalHeight, side = Math.min(iw, ih)
    const sx = (iw - side) / 2, sy = (ih - side) * 0.12
    ctx.drawImage(img, sx, sy, side, side, 0, 0, d, d)
  } else {
    ctx.fillStyle = '#595960'; ctx.fillRect(0, 0, d, d)
    ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    ctx.font = `500 ${Math.round(d * 0.32)}px ${VIC_FONT}`
    ctx.fillText(initials(displayName(name)) || '', d / 2, d / 2)
  }
  return c.toDataURL('image/jpeg', 0.92)
}

function vicName(name, t, top, h) {
  const w = Math.round(VIC_SLOT_W * PX), hh = Math.round(h * PX)
  const c = document.createElement('canvas'); c.width = w; c.height = hh
  const ctx = c.getContext('2d')
  ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'
  const lines = nameLines(name)
  let size = t.size * PX
  const widest = () => Math.max(...lines.map((l) => ctx.measureText(l).width))
  ctx.font = `500 ${size}px ${VIC_FONT}`
  while (widest() > w && size > t.size * PX * 0.55) { size -= 0.05 * PX; ctx.font = `500 ${size}px ${VIC_FONT}` }
  ctx.fillText(lines[0], 0, (t.base1 - top) * PX)
  if (lines[1]) ctx.fillText(lines[1], 0, (t.base2 - top) * PX)
  return c.toDataURL('image/png')
}
const VIC_SLOT_W = 37.5

// Club name under the swimmer's / coach's name: white capitals in the pass font, on a
// curved label in the logo blue. One line, or two smaller lines for long names. Positions in mm.
// Blank pass: centre of the photo/name frame on the card (mm).
const VIC_CLUB_BLANK = { cx: 52.4, cy: 96.6, w: 68, h: 14, k: 1.6, center: true }
const VIC_CLUB = { top: 103.0, h: 6.6, pad: 0.9, one: { size: 2.6 }, two: { size: 2.2 } }
// opts: w / h (mm) of the image, k = size factor, center = label centred in the image.
function vicClub(club, opts = {}) {
  const k = opts.k || 1
  const W = (opts.w || VIC_SLOT_W) * PX, H = (opts.h || VIC_CLUB.h) * PX, pad = VIC_CLUB.pad * PX * k
  const c = document.createElement('canvas'); c.width = Math.round(W); c.height = Math.round(H)
  const ctx = c.getContext('2d')
  const text = String(club || '').replace(/\s+/g, ' ').trim().toUpperCase()
  const font = (mm) => { ctx.font = `500 ${mm * PX}px ${VIC_FONT}` }
  const maxW = W - pad * 2 - 2
  let lines = [text], size = VIC_CLUB.one.size * k
  font(size)
  if (ctx.measureText(text).width > maxW) {
    // Two lines: split at the word that balances them best, then shrink if still too wide.
    size = VIC_CLUB.two.size * k; font(size)
    const words = text.split(' ')
    let best = null
    for (let i = 1; i < words.length; i++) {
      const l = [words.slice(0, i).join(' '), words.slice(i).join(' ')]
      const m = Math.max(...l.map((t) => ctx.measureText(t).width))
      if (!best || m < best.m) best = { l, m }
    }
    if (best) lines = best.l
    while (Math.max(...lines.map((l) => ctx.measureText(l).width)) > maxW && size > 1.4) { size -= 0.05; font(size) }
  }
  const lh = size * PX * 1.18
  const textW = Math.max(...lines.map((l) => ctx.measureText(l).width))
  const boxW = Math.min(W - 2, textW + pad * 2 + (lines.length === 1 ? pad : 0)), boxH = lines.length * lh + pad * 1.2
  // Curved label in the logo's blue (the X goes from bright blue to deep blue).
  const r = Math.min(boxH / 2, 1.6 * PX * k)
  const ox = opts.center ? (W - boxW) / 2 - 1 : 0, oy = opts.center ? (H - boxH) / 2 - 1 : 0
  ctx.translate(ox, oy)
  const g = ctx.createLinearGradient(1, 0, 1 + boxW, 0)
  g.addColorStop(0, '#0078E8'); g.addColorStop(1, '#2424D2')
  ctx.beginPath(); ctx.roundRect(1, 1, boxW, boxH, r)
  ctx.fillStyle = g; ctx.fill()
  ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'
  lines.forEach((l, i) => ctx.fillText(l, 1 + pad + (lines.length === 1 ? pad / 2 : 0), 1 + pad * 0.6 + lh * (i + 1) - size * PX * 0.25))
  return c.toDataURL('image/png')
}

// people: [{ name, photoUrl, role, sub, color, id, pass }]
// designs: { coach: { front, back }, ... } signed URLs of the pass artwork (optional).
// Holders whose pass has artwork are printed on it; others get the plain Vortex badge.
// QR codes are drawn with qrcode-generator, loaded on demand like jsPDF.
let qrLib
function loadQR() {
  if (window.qrcode) return Promise.resolve(window.qrcode)
  return (qrLib = qrLib || new Promise((ok, fail) => {
    const s = document.createElement('script')
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js'
    s.onload = () => ok(window.qrcode)
    s.onerror = () => { qrLib = null; fail(new Error('Could not load the QR code tool. Check the internet connection.')) }
    document.head.appendChild(s)
  }))
}
function drawQR(doc, qrcode, text, x, y, size) {
  const q = qrcode(0, 'M'); q.addData(text); q.make()
  const n = q.getModuleCount(), pad = 1.5, cell = (size - pad * 2) / n
  doc.setFillColor(255, 255, 255); doc.roundedRect(x, y, size, size, 1.5, 1.5, 'F')
  doc.setFillColor(11, 16, 64)
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) doc.rect(x + pad + c * cell, y + pad + r * cell, cell + 0.02, cell + 0.02, 'F')
}

export async function badgesPdf({ people, meet, designs = {}, backs = false, onProgress }) {
  // Officials passes say only "Official" — not the person's position (Referee, Timekeeper…).
  people = people.map((p) => (p.pass === 'officials' ? { ...p, role: 'Official', sub: '' } : p))
  const { jsPDF } = await loadJsPDF()
  const { PASS: PASS0, PHOTO_SLOT, LAYOUT, photoTemplate, VIC_SLOT } = await import('./passes.js')
  // The Organizer pass carries a photo only when the Officials design (photo frame) is uploaded.
  const orgPhoto = !!designs.officials?.front
  const PASS = { ...PASS0, organizer: { ...PASS0.organizer, photo: orgPhoto, vic: orgPhoto } }
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const logo = await logoPng()
  const sponsor = meet?.sponsor_banner || null
  const sponsorSize = sponsor ? await imgSize(sponsor) : null
  const W = 105, H = 148.5

  // Artwork for every pass type in this print run (built once, reused by alias).
  const art = {}
  for (const kind of new Set(people.map((p) => p.pass).filter((k) => designs[k]?.front))) {
    const d = designs[kind]
    art[kind] = {
      // The swimmer bag tag is printed exactly as designed (photo goes in its circle).
      front: kind === 'organizer' && designs.officials?.front ? await organizerPhotoFront(designs.officials.front, d.front)
        : PASS[kind]?.vic ? await urlToDataUrl(d.front, 1240) : kind === 'swimmer' ? await urlToDataUrl(d.front, 1400) : PASS[kind]?.photo ? await photoTemplate(d.front) : await urlToDataUrl(d.front, 1240),
      back: d.back ? await urlToDataUrl(d.back, 1240) : null
    }
  }
  const vic = (p) => !!(p.pass && PASS[p.pass]?.vic && art[p.pass])
  const qrcode = people.some((p) => p.qr && !vic(p)) ? await loadQR() : null
  if (people.some(vic)) await loadVicFont()
  const needPhoto = people.map((p) => !p.pass || !art[p.pass] || PASS[p.pass]?.photo)
  const photos = await loadPhotos(people.map((p, i) => (needPhoto[i] ? p : { ...p, photoUrl: null })), onProgress)

  function guides() {
    doc.setDrawColor(200, 200, 210); doc.setLineWidth(0.15); doc.setLineDashPattern([1.5, 1.5], 0)
    doc.line(W, 0, W, 297); doc.line(0, H, 210, H); doc.setLineDashPattern([], 0)
  }
  function fitText(text, maxW, size, min) {
    doc.setFontSize(size)
    while (size > min && doc.getTextWidth(text) > maxW) { size -= 0.5; doc.setFontSize(size) }
    return size
  }

  function drawPass(p, photo, x, y) {
    const a = art[p.pass], info = PASS[p.pass]
    doc.addImage(a.front, 'JPEG', x, y, W, H, `pass-${p.pass}`, 'FAST')
    const accent = hex(info.accent)
    const name = pdfText(p.name || '')
    const role = pdfText([p.role, p.sub].filter(Boolean).join('  |  ')).toUpperCase()
    if (info.photo) {
      const s = PHOTO_SLOT
      photoOrPlaceholder(doc, photo, p.name, x + s.x, y + s.y, s.w, s.h)
      doc.setDrawColor(...accent); doc.setLineWidth(0.6); doc.rect(x + s.x, y + s.y, s.w, s.h)
      doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold')
      fitText(name, W - 12, 13, 8)
      doc.text(name, x + W / 2, y + s.nameY, { align: 'center' })
      if (role) { doc.setFont('helvetica', 'normal'); doc.setTextColor(...accent); fitText(role, W - 14, 7.5, 5.5); doc.text(role, x + W / 2, y + s.roleY, { align: 'center' }) }
    } else if (name) {
      const mid = y + H * (LAYOUT.nameGap[0] + LAYOUT.nameGap[1]) / 2
      doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold')
      fitText(name, W - 14, 14, 8)
      doc.text(name, x + W / 2, mid - (role ? 1 : -1.5), { align: 'center' })
      if (role) { doc.setFont('helvetica', 'normal'); doc.setTextColor(...accent); fitText(role, W - 16, 7.5, 5.5); doc.text(role, x + W / 2, mid + 4.5, { align: 'center' }) }
    }
  }

  // VIC26 Swimmer / Coach pass: photo fills the square frame exactly; first name and
  // last name on two lines beside it, as on the design.
  async function drawVic(p, photo, x, y) {
    doc.addImage(art[p.pass].front, 'JPEG', x, y, W, H, `pass-${p.pass}`, 'FAST')
    const s = VIC_SLOT.photo
    // Cover the design's sample (grey figure and "NAME / LAST NAME") — the card is black there.
    doc.setFillColor(0, 0, 0); doc.rect(x + 47.5, y + 89.8, 41.8, 13.2, 'F')
    const bleed = 0.25
    if (photo || p.name) doc.addImage(await vicPhoto(photo, p.name), 'JPEG', x + s.x - bleed, y + s.y - bleed, s.size + bleed * 2, s.size + bleed * 2, undefined, 'FAST')
    // Blank pass (no name, no photo): hide the design's sample photo too — the box stays black.
    else { doc.rect(x + s.x - bleed, y + s.y - bleed, s.size + bleed * 2, s.size + bleed * 2, 'F') }
    if (p.name) {
      const t = VIC_SLOT[p.pass] || VIC_SLOT.swimmer
      const top = t.base1 - t.size * 1.05
      const h = t.base2 + t.size * 0.35 - top
      doc.addImage(vicName(p.name, t, top, h), 'PNG', x + VIC_SLOT.textX, y + top, VIC_SLOT.textMaxW, h, undefined, 'FAST')
    }
    if (p.club && (p.pass === 'swimmer' || p.pass === 'coach')) {
      if (p.name || photo) doc.addImage(vicClub(p.club), 'PNG', x + VIC_SLOT.textX, y + VIC_CLUB.top, VIC_SLOT.textMaxW, VIC_CLUB.h, undefined, 'FAST')
      // Blank pass: a bigger club label in the middle of the empty frame.
      else doc.addImage(vicClub(p.club, VIC_CLUB_BLANK), 'PNG', x + VIC_CLUB_BLANK.cx - VIC_CLUB_BLANK.w / 2, y + VIC_CLUB_BLANK.cy - VIC_CLUB_BLANK.h / 2, VIC_CLUB_BLANK.w, VIC_CLUB_BLANK.h, undefined, 'FAST')
    }
  }

  function drawClassic(p, photo, x, y) {
    const color = hex(p.color || '#1F23C9')
    doc.setDrawColor(...LINE); doc.setLineWidth(0.3); doc.roundedRect(x + W / 2 - 7, y + 4, 14, 3, 1.5, 1.5)
    if (logo) { const lw = 38, lh = lw / logo.ratio; doc.addImage(logo.data, 'PNG', x + (W - lw) / 2, y + 9.5, lw, lh, 'vc-logo', 'FAST') }
    doc.setTextColor(...MUTED); doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5)
    doc.text(doc.splitTextToSize(pdfText(meet?.name || 'Vortex Competition').toUpperCase(), W - 16).slice(0, 2), x + W / 2, y + 31.5, { align: 'center' })
    const pw = 40, ph = 53.3, px = x + (W - pw) / 2, py = y + 37
    photoOrPlaceholder(doc, photo, p.name, px, py, pw, ph)
    doc.setDrawColor(...color); doc.setLineWidth(0.8); doc.rect(px, py, pw, ph)
    doc.setTextColor(...NAVY); doc.setFont('helvetica', 'bold')
    let size = 16
    doc.setFontSize(size)
    let lines = doc.splitTextToSize(p.name, W - 14)
    while (lines.length > 2 && size > 11) { size -= 1; doc.setFontSize(size); lines = doc.splitTextToSize(p.name, W - 14) }
    doc.text(lines.slice(0, 2), x + W / 2, y + 99, { align: 'center' })
    doc.setFillColor(...color); doc.rect(x, y + 109, W, 13, 'F')
    doc.setTextColor(255, 255, 255); doc.setFontSize(12)
    doc.text(doc.splitTextToSize(String(p.role || '').toUpperCase(), W - 10)[0] || '', x + W / 2, y + 115.5, { align: 'center', baseline: 'middle' })
    doc.setTextColor(...MUTED); doc.setFont('helvetica', 'normal'); doc.setFontSize(8)
    if (p.sub) doc.text(doc.splitTextToSize(p.sub, W - 14)[0], x + W / 2, y + 127, { align: 'center' })
    if (sponsor) fit(doc, sponsor, 'PNG', x + 6, y + 130, W - 12, 12, sponsorSize)
    doc.setFontSize(6); doc.setTextColor(150, 152, 170)
    if (p.id) doc.text(`ID ${String(p.id).slice(0, 8).toUpperCase()}`, x + W - 5, y + H - 3, { align: 'right' })
  }

  // With back sides: each row is one pass, front on the left and its back on the
  // right (2 passes per A4 sheet) — cut out the pair and fold on the middle line.
  // Without: 4 fronts per sheet.
  const paired = backs && people.some((p) => art[p.pass]?.back)
  const per = paired ? 2 : 4
  for (let start = 0; start < people.length; start += per) {
    if (start) doc.addPage()
    const group = people.slice(start, start + per)
    for (let k = 0; k < group.length; k++) {
      const p = group[k]
      const x = paired ? 0 : (k % 2) * W
      const y = paired ? k * H : Math.floor(k / 2) * H
      if (vic(p)) await drawVic(p, photos[start + k], x, y)
      else if (p.pass && art[p.pass]) drawPass(p, photos[start + k], x, y)
      else drawClassic(p, photos[start + k], x, y)
      // Personal QR (swimmers): opens their races, heats, lanes and results.
      if (p.qr && qrcode && !vic(p)) { // the VIC26 passes carry their own printed QR on the back
        drawQR(doc, qrcode, p.qr, x + W - 23, y + 5, 18)
        doc.setFont('helvetica', 'bold'); doc.setFontSize(4.5)
        doc.setTextColor(120, 124, 150)
        doc.text('MY RACES', x + W - 14, y + 25.2, { align: 'center' })
      }
      const b = paired && art[p.pass]?.back
      if (b) doc.addImage(b, 'JPEG', W, y, W, H, `back-${p.pass}`, 'FAST')
    }
    guides()
  }
  return doc
}

// Marketing photo book: cover header, then a 4-column grid per section.
export async function photoBookPdf({ sections, meet, onProgress }) {
  const { jsPDF } = await loadJsPDF()
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const logo = await logoPng()
  const all = sections.flatMap((s) => s.people)
  const photos = await loadPhotos(all, onProgress)
  const M = 14, COLS = 5, GAP = 5
  const cw = (210 - 2 * M - GAP * (COLS - 1)) / COLS
  const phH = cw * 4 / 3
  const cardH = phH + 15
  let y = 0, k = 0, page = 1

  function header(first) {
    if (logo) { const lw = first ? 52 : 34; doc.addImage(logo.data, 'PNG', M, 10, lw, lw / logo.ratio, undefined, 'FAST') }
    doc.setTextColor(...MUTED); doc.setFont('helvetica', 'normal'); doc.setFontSize(8)
    doc.text(pdfText(`${meet?.name || 'Vortex Competition'}${meet?.meet_date ? ' · ' + meet.meet_date : ''}`), 210 - M, 14, { align: 'right' })
    if (first) {
      doc.setTextColor(...NAVY); doc.setFont('helvetica', 'bold'); doc.setFontSize(22)
      doc.text('People & photos', M, 38)
      doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(...MUTED)
      const counts = sections.map((s) => `${s.people.length} ${s.title.toLowerCase()}`).join(' · ')
      doc.text(`${counts} · Only people who agreed to marketing use are included · Exported ${new Date().toLocaleDateString('en-GB')}`, M, 45)
      y = 54
    } else y = 26
  }
  function footer() {
    doc.setFontSize(7.5); doc.setTextColor(150, 152, 170)
    doc.text(`Vortex Competition · page ${page}`, 105, 290, { align: 'center' })
  }

  header(true)
  sections.forEach((s) => {
    if (!s.people.length) return
    if (y + 10 + cardH > 282) { footer(); doc.addPage(); page++; header(false) }
    doc.setTextColor(...NAVY); doc.setFont('helvetica', 'bold'); doc.setFontSize(13)
    doc.text(`${s.title} (${s.people.length})`, M, y + 4)
    doc.setDrawColor(...LINE); doc.setLineWidth(0.3); doc.line(M, y + 6.5, 210 - M, y + 6.5)
    y += 11
    s.people.forEach((p, i) => {
      const col = i % COLS
      if (col === 0 && i > 0) y += cardH + GAP
      if (col === 0 && y + cardH > 282) { footer(); doc.addPage(); page++; header(false) }
      const x = M + col * (cw + GAP)
      photoOrPlaceholder(doc, photos[k++], p.name, x, y, cw, phH)
      doc.setTextColor(...NAVY); doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5)
      doc.text(doc.splitTextToSize(p.name, cw)[0], x, y + phH + 4.5)
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...MUTED)
      if (p.role) doc.text(doc.splitTextToSize(p.role, cw)[0], x, y + phH + 8.5)
      if (p.sub) doc.text(doc.splitTextToSize(p.sub, cw)[0], x, y + phH + 12)
    })
    y += cardH + GAP + 4
  })
  footer()
  return doc
}

// Staff profiles: one A4 page per person, all in one PDF (organizers only — contains QID and bank details).
export async function staffProfilesPdf({ people, meet, onProgress }) {
  const { jsPDF } = await loadJsPDF()
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const logo = await logoPng()
  const photos = await loadPhotos(people, onProgress)
  const W = 210, M = 18
  people.forEach((a, i) => {
    if (i) doc.addPage()
    if (logo) { const lw = 46, lh = lw / logo.ratio; doc.addImage(logo.data, 'PNG', M, 14, lw, lh, 'vc-logo', 'FAST') }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(...MUTED)
    doc.text(pdfText(meet?.name || 'Vortex Competition'), W - M, 18, { align: 'right' })
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8)
    doc.text('Staff profile - confidential', W - M, 23, { align: 'right' })
    doc.setDrawColor(...LINE); doc.setLineWidth(0.4); doc.line(M, 34, W - M, 34)
    // Photo and name
    photoOrPlaceholder(doc, photos[i], a.full_name, M, 42, 42, 56)
    doc.setDrawColor(...LINE); doc.rect(M, 42, 42, 56)
    const tx = M + 50
    doc.setTextColor(...NAVY); doc.setFont('helvetica', 'bold'); doc.setFontSize(20)
    doc.text(doc.splitTextToSize(pdfText(a.full_name), W - tx - M).slice(0, 2), tx, 52)
    doc.setFontSize(12); doc.setTextColor(31, 35, 201)
    doc.text(pdfText(`${a.position}${a.group && a.group !== a.position ? ' - ' + a.group : ''}`), tx, 68)
    const st = String(a.status || '').toUpperCase()
    const col = a.status === 'approved' ? [14, 124, 102] : a.status === 'declined' ? [190, 40, 50] : [176, 120, 10]
    doc.setFillColor(...col); doc.roundedRect(tx, 74, doc.getTextWidth(st) * 0.75 + 8, 7, 3.5, 3.5, 'F')
    doc.setTextColor(255, 255, 255); doc.setFontSize(8.5); doc.text(st, tx + 4, 78.8)
    // Details
    const rows = [
      ['QID', a.qid], ['Mobile', `+974 ${a.mobile}`], ['Email', a.email || '-'],
      ['Bank', a.bank_name || '-'], ['Account holder', a.account_holder || '-'], ['IBAN', a.iban || '-'],
      ['Fawran mobile', a.fawran_mobile ? `+974 ${a.fawran_mobile}` : '-'],
      ['Photo & badge consent', a.consent ? 'Yes' : 'No'], ['Marketing use', a.marketing_consent ? 'Yes' : 'No'],
      ['Registered', new Date(a.created_at).toLocaleString('en-GB')],
      ...(a.admin_note ? [['Note', a.admin_note]] : []),
    ]
    let y = 112
    rows.forEach(([k, v], j) => {
      const lines = doc.splitTextToSize(pdfText(String(v ?? '-')), W - M * 2 - 62)
      const h = Math.max(10, lines.length * 5 + 5)
      if (j % 2 === 0) { doc.setFillColor(246, 247, 252); doc.rect(M, y, W - M * 2, h, 'F') }
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(...MUTED)
      doc.text(k, M + 4, y + 6.5)
      doc.setFont('helvetica', 'normal'); doc.setTextColor(...NAVY)
      doc.text(lines, M + 62, y + 6.5)
      y += h
    })
    doc.setFontSize(7.5); doc.setTextColor(150, 152, 170)
    doc.text(`${i + 1} / ${people.length}  ·  Printed ${new Date().toLocaleDateString('en-GB')}`.replace('·', '-'), W / 2, 289, { align: 'center' })
  })
  return doc
}

// Branded staff payroll sheet (landscape A4) with totals and sign-off lines.
// Logo flattened onto white as JPEG: embeds reliably in every PDF viewer.
async function logoJpeg() {
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = logoUrl })
    const k = Math.min(1, 900 / img.naturalWidth), c = document.createElement('canvas')
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k)
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height)
    return { data: c.toDataURL('image/jpeg', 0.92), ratio: c.width / c.height, fmt: 'JPEG' }
  } catch { return null }
}

export async function payrollPdf({ rows, meet }) {
  const { jsPDF } = await loadJsPDF()
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' })
  const logo = await logoJpeg()
  const W = 297, H = 210, M = 14
  const total = rows.reduce((s, r) => s + r.amount, 0)
  const money = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const cols = [
    ['#', 9, 'r'], ['Full name', 66], ['Position', 42], ['Group', 36], ['Mobile', 28], ['Bank / Fawran', 42], ['Signed up', 18], ['Amount (QAR)', 28, 'r']
  ]
  const head = (first) => {
    doc.setFillColor(...NAVY); doc.rect(0, 0, W, 4, 'F')
    if (logo) { const lw = first ? 52 : 36, lh = lw / logo.ratio; doc.addImage(logo.data, 'JPEG', M, 9, lw, lh, 'vc-logo-pay') }
    doc.setFont('helvetica', 'bold'); doc.setTextColor(...NAVY); doc.setFontSize(first ? 18 : 12)
    doc.text('Staff payroll', W - M, first ? 17 : 14, { align: 'right' })
    doc.setFontSize(10); doc.setTextColor(31, 35, 201)
    doc.text(pdfText(meet?.name || 'Vortex Competition'), W - M, first ? 24 : 19.5, { align: 'right' })
    if (first) {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...MUTED)
      doc.text(`Vortex Aquatics - Hamad Aquatic Center, Doha - generated ${new Date().toLocaleString('en-GB')}`, W - M, 29.5, { align: 'right' })
    }
  }
  head(true)
  // Summary tiles
  const tiles = [['Approved staff', String(rows.length)], ['Signed up', String(rows.filter((r) => !r.added_by_organizer).length)], ['Added by organizer', String(rows.filter((r) => r.added_by_organizer).length)], ['Total payable', 'QAR ' + money(total)]]
  const tw = (W - M * 2 - 9) / 4
  tiles.forEach(([k, v], i) => {
    const x = M + i * (tw + 3)
    doc.setFillColor(i === 3 ? 31 : 243, i === 3 ? 35 : 245, i === 3 ? 201 : 255); doc.roundedRect(x, 37, tw, 18, 2.5, 2.5, 'F')
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...(i === 3 ? [220, 224, 255] : MUTED)); doc.text(k, x + 4, 43)
    doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.setTextColor(...(i === 3 ? [255, 255, 255] : NAVY)); doc.text(v, x + 4, 51.5)
  })
  const thead = (y) => {
    doc.setFillColor(...NAVY); doc.rect(M, y, W - M * 2, 8, 'F')
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(255, 255, 255)
    let x = M
    cols.forEach(([h, w, al]) => { doc.text(h, al === 'r' ? x + w - 2.5 : x + 2.5, y + 5.4, al === 'r' ? { align: 'right' } : undefined); x += w })
    return y + 8
  }
  let y = thead(62)
  const RH = 6.6
  rows.forEach((r, i) => {
    if (y + RH > H - 16) { doc.addPage(); head(false); y = thead(28) }
    if (i % 2) { doc.setFillColor(246, 247, 252); doc.rect(M, y, W - M * 2, RH, 'F') }
    doc.setDrawColor(...LINE); doc.setLineWidth(0.2); doc.line(M, y + RH, W - M, y + RH)
    const bank = [r.bank_name, r.fawran_mobile ? 'Fawran ' + r.fawran_mobile : ''].filter(Boolean).join(' / ') || '-'
    const cells = [String(i + 1), r.full_name, r.position, r.group || '-', r.mobile ? '+974 ' + r.mobile : '-', bank, r.added_by_organizer ? 'No' : 'Yes', money(r.amount)]
    let x = M
    cells.forEach((c, j) => {
      const [, w, al] = cols[j]
      doc.setFont('helvetica', j === 1 || j === 7 ? 'bold' : 'normal'); doc.setFontSize(8.5)
      doc.setTextColor(...(j === 6 && r.added_by_organizer ? [138, 58, 6] : NAVY))
      const t = doc.splitTextToSize(pdfText(c), w - 4)[0] || ''
      doc.text(t, al === 'r' ? x + w - 2.5 : x + 2.5, y + 4.4, al === 'r' ? { align: 'right' } : undefined)
      x += w
    })
    y += RH
  })
  if (y + 30 > H - 10) { doc.addPage(); head(false); y = 28 }
  doc.setFillColor(31, 35, 201); doc.rect(M, y, W - M * 2, 9, 'F')
  doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(255, 255, 255)
  doc.text(`TOTAL - ${rows.length} staff`, M + 2.5, y + 6); doc.text('QAR ' + money(total), W - M - 2.5, y + 6, { align: 'right' })
  y += 22
  doc.setDrawColor(...MUTED); doc.setLineWidth(0.3)
  doc.line(M, y, M + 80, y); doc.line(W - M - 80, y, W - M, y)
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...MUTED)
  doc.text('Prepared by', M, y + 5); doc.text('Approved by - Aquatic Manager', W - M - 80, y + 5)
  const n = doc.internal.getNumberOfPages()
  for (let p = 1; p <= n; p++) {
    doc.setPage(p); doc.setFontSize(7.5); doc.setTextColor(150, 152, 170)
    doc.text(`Confidential - payroll  |  Page ${p} of ${n}`, W / 2, H - 6, { align: 'center' })
  }
  return doc
}
