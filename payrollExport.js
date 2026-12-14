// Branded staff payment exports (Excel + PDF). Libraries load on demand from cdnjs.
import logoUrl from './logo-competition.png'

function loadScript(src, ready) {
  if (ready()) return Promise.resolve()
  return new Promise((res, rej) => {
    const s = document.createElement('script')
    s.src = src
    s.onload = () => (ready() ? res() : rej(new Error('Library did not load')))
    s.onerror = () => rej(new Error('Library could not be downloaded. Check the internet connection.'))
    document.head.appendChild(s)
  })
}

async function logo() {
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = logoUrl })
  const c = document.createElement('canvas')
  c.width = img.naturalWidth; c.height = img.naturalHeight
  c.getContext('2d').drawImage(img, 0, 0)
  return { data: c.toDataURL('image/png'), w: img.naturalWidth, h: img.naturalHeight }
}

const stamp = () => new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
const fileBase = (meet) => `vortex-staff-payments-${new Date().toISOString().slice(0, 10)}`

export async function payrollXlsx({ items, total, currency, meet, def }) {
  await loadScript('https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js', () => !!window.ExcelJS)
  const wb = new window.ExcelJS.Workbook()
  wb.creator = 'Vortex Aquatics'
  const ws = wb.addWorksheet('Staff payments', { views: [{ state: 'frozen', ySplit: 6, showGridLines: false }], pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } })
  ws.columns = [{ width: 6 }, { width: 34 }, { width: 28 }, { width: 14 }, { width: 18 }, { width: 34 }]
  const NAVY = 'FF121236', BLUE = 'FF1F23C9', SOFT = 'FFF3F5FF', LINE = 'FFE4E6F0'

  try {
    const l = await logo()
    const id = wb.addImage({ base64: l.data, extension: 'png' })
    const h = 62
    ws.addImage(id, { tl: { col: 0.2, row: 0.2 }, ext: { width: h * (l.w / l.h), height: h } })
  } catch { /* logo optional */ }
  ws.getRow(1).height = 26; ws.getRow(2).height = 26
  ws.mergeCells('C1:F1'); ws.mergeCells('C2:F2'); ws.mergeCells('C3:F3')
  Object.assign(ws.getCell('C1'), { value: 'Staff payments', font: { bold: true, size: 18, color: { argb: NAVY } }, alignment: { horizontal: 'right' } })
  Object.assign(ws.getCell('C2'), { value: meet?.name || 'Vortex International Championships', font: { bold: true, size: 11, color: { argb: BLUE } }, alignment: { horizontal: 'right' } })
  Object.assign(ws.getCell('C3'), { value: `${meet?.venue || ''}${meet?.meet_date ? ' · ' + meet.meet_date : ''} · Default ${def.toLocaleString('en-US')} ${currency} · Printed ${stamp()}`, font: { size: 9, color: { argb: 'FF4A4F6E' } }, alignment: { horizontal: 'right' } })
  ws.getRow(4).height = 6
  for (let c = 1; c <= 6; c++) ws.getRow(4).getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BLUE } }

  const head = ws.getRow(6)
  head.values = ['#', 'Name', 'Position', 'Form', `Amount (${currency})`, 'Note']
  head.height = 22
  head.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } }
    cell.alignment = { vertical: 'middle', horizontal: cell.col === 5 ? 'right' : 'left' }
  })
  items.forEach((x, i) => {
    const r = ws.addRow([x.no, x.name, x.position + (x.group && x.group !== x.position ? ` · ${x.group}` : ''), x.signed ? 'Signed' : 'Not signed', x.amount, x.note || ''])
    r.height = 18
    r.getCell(5).numFmt = '#,##0'
    r.getCell(5).alignment = { horizontal: 'right' }
    r.getCell(4).font = { color: { argb: x.signed ? 'FF11613A' : 'FFB42318' }, bold: true }
    r.eachCell({ includeEmpty: true }, (cell) => {
      if (i % 2 === 0) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SOFT } }
      cell.border = { bottom: { style: 'thin', color: { argb: LINE } } }
    })
  })
  const t = ws.addRow(['', '', '', 'TOTAL', total, `${items.length} people`])
  t.height = 22
  t.eachCell({ includeEmpty: true }, (cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 12 }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BLUE } }
  })
  t.getCell(5).numFmt = `#,##0 "${currency}"`; t.getCell(5).alignment = { horizontal: 'right' }
  ws.addRow([])
  const f = ws.addRow(['', 'Vortex Aquatics · Confidential — for payment processing only'])
  f.getCell(2).font = { italic: true, size: 9, color: { argb: 'FF4A4F6E' } }

  const buf = await wb.xlsx.writeBuffer()
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  a.download = `${fileBase(meet)}.xlsx`
  a.click()
}

export async function payrollPdf({ items, total, currency, meet, def }) {
  await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js', () => !!window.jspdf?.jsPDF)
  const { jsPDF } = window.jspdf
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const W = 210, M = 14, NAVY = [18, 18, 54], BLUE = [31, 35, 201], MUTED = [74, 79, 110]
  const txt = (s) => String(s ?? '').replace(/[^\x20-\x7E]/g, (c) => ({ '·': '-', '—': '-', '–': '-' }[c] || ''))
  let lg = null
  try { lg = await logo() } catch { /* optional */ }
  const cols = [{ k: 'no', w: 10, t: '#' }, { k: 'name', w: 58, t: 'Name' }, { k: 'position', w: 50, t: 'Position' }, { k: 'form', w: 26, t: 'Form' }, { k: 'amount', w: 38, t: `Amount (${currency})`, r: true }]
  let page = 0
  const header = () => {
    page++
    if (lg) { const h = 18; doc.addImage(lg.data, 'PNG', M, 10, h * (lg.w / lg.h), h, 'logo', 'FAST') }
    doc.setTextColor(...NAVY); doc.setFont('helvetica', 'bold'); doc.setFontSize(18)
    doc.text('Staff payments', W - M, 17, { align: 'right' })
    doc.setFontSize(9.5); doc.setTextColor(...BLUE)
    doc.text(txt(meet?.name || 'Vortex International Championships'), W - M, 23, { align: 'right' })
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...MUTED)
    doc.text(txt(`Default ${def.toLocaleString('en-US')} ${currency} - Printed ${stamp()}`), W - M, 28, { align: 'right' })
    doc.setFillColor(...BLUE); doc.rect(M, 33, W - 2 * M, 1.4, 'F')
    let x = M
    doc.setFillColor(...NAVY); doc.rect(M, 38, W - 2 * M, 8, 'F')
    doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(9)
    cols.forEach((c) => { doc.text(c.t, c.r ? x + c.w - 2 : x + 2, 43.3, { align: c.r ? 'right' : 'left' }); x += c.w })
    return 46
  }
  let y = header()
  items.forEach((it, i) => {
    if (y > 270) { doc.addPage(); y = header() }
    if (i % 2 === 0) { doc.setFillColor(243, 245, 255); doc.rect(M, y, W - 2 * M, 7.5, 'F') }
    let x = M
    const vals = { no: String(it.no), name: it.name, position: it.position, form: it.signed ? 'Signed' : 'Not signed', amount: Number(it.amount).toLocaleString('en-US') }
    cols.forEach((c) => {
      doc.setFont('helvetica', c.k === 'name' || c.k === 'amount' ? 'bold' : 'normal'); doc.setFontSize(9)
      doc.setTextColor(...(c.k === 'form' ? (it.signed ? [17, 97, 58] : [180, 35, 24]) : NAVY))
      const v = doc.splitTextToSize(txt(vals[c.k]), c.w - 4)[0] || ''
      doc.text(v, c.r ? x + c.w - 2 : x + 2, y + 5, { align: c.r ? 'right' : 'left' })
      x += c.w
    })
    y += 7.5
  })
  if (y > 262) { doc.addPage(); y = header() }
  doc.setFillColor(...BLUE); doc.rect(M, y + 2, W - 2 * M, 10, 'F')
  doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(11)
  doc.text(`TOTAL - ${items.length} people`, M + 3, y + 8.6)
  doc.text(`${Number(total).toLocaleString('en-US')} ${currency}`, W - M - 2, y + 8.6, { align: 'right' })
  const pages = doc.getNumberOfPages()
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p); doc.setFont('helvetica', 'italic'); doc.setFontSize(7.5); doc.setTextColor(150, 152, 170)
    doc.text(`Vortex Aquatics - Confidential, for payment processing only - Page ${p} of ${pages}`, W / 2, 290, { align: 'center' })
  }
  doc.save(`${fileBase(meet)}.pdf`)
}
