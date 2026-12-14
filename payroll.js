// Staff payroll: who gets paid what, and the branded Excel / PDF exports.
// Pay tables are readable only by the meet owner's emails (RLS: vc_is_pay_owner).
import logoUrl from './logo-competition.png'

export const DEFAULT_KEY = '*'

// Personal amount wins, then the position's rate, then the default rate for all staff.
export function payFor(a, pay, rates) {
  if (pay[a.id] != null) return { amount: Number(pay[a.id]), source: 'personal' }
  if (rates[a.position] != null) return { amount: Number(rates[a.position]), source: 'position' }
  if (rates[DEFAULT_KEY] != null) return { amount: Number(rates[DEFAULT_KEY]), source: 'default' }
  return { amount: 0, source: 'none' }
}

export const qar = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })

export function payrollRows(apps, pay, rates, group) {
  return apps
    .filter((a) => a.status === 'approved')
    .map((a) => ({ ...a, group: group[a.position] || '', ...payFor(a, pay, rates) }))
    .sort((x, y) => (x.group ? 0 : 1) - (y.group ? 0 : 1) || (x.group || '').localeCompare(y.group || '') || x.position.localeCompare(y.position) || x.full_name.localeCompare(y.full_name))
}

async function logoBase64() {
  const r = await fetch(logoUrl)
  const b = await r.blob()
  return new Promise((res) => { const f = new FileReader(); f.onload = () => res(String(f.result)); f.readAsDataURL(b) })
}

const NAVY = '121236', BLUE = '1F23C9', SOFT = 'F3F5FF', LINE = 'E4E6F0'
const stamp = () => new Date().toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

export async function payrollXlsx({ rows, meet }) {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Vortex Aquatics'; wb.created = new Date()
  const ws = wb.addWorksheet('Payroll', { views: [{ state: 'frozen', ySplit: 6 }], pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 } })
  const cols = [['#', 5], ['Full name', 32], ['Position', 22], ['Group', 20], ['Mobile', 14], ['Bank', 18], ['Account holder', 24], ['IBAN', 32], ['Fawran mobile', 15], ['Signed up', 11], ['Rate source', 13], ['Amount (QAR)', 15]]
  ws.columns = cols.map(([, w]) => ({ width: w }))
  try {
    const img = wb.addImage({ base64: await logoBase64(), extension: 'png' })
    ws.addImage(img, { tl: { col: 0, row: 0 }, ext: { width: 170, height: 72 } })
  } catch { /* logo is optional */ }
  ws.getRow(1).height = 22; ws.getRow(2).height = 22; ws.getRow(3).height = 18
  ws.mergeCells('C1:L1'); ws.mergeCells('C2:L2'); ws.mergeCells('C3:L3')
  Object.assign(ws.getCell('C1'), { value: 'STAFF PAYROLL', font: { bold: true, size: 16, color: { argb: 'FF' + NAVY } }, alignment: { horizontal: 'right' } })
  Object.assign(ws.getCell('C2'), { value: meet?.name || 'Vortex Competition', font: { bold: true, size: 12, color: { argb: 'FF' + BLUE } }, alignment: { horizontal: 'right' } })
  Object.assign(ws.getCell('C3'), { value: `Vortex Aquatics · Hamad Aquatic Center, Doha · generated ${stamp()}`, font: { size: 9, color: { argb: 'FF4A4F6E' } }, alignment: { horizontal: 'right' } })
  const total = rows.reduce((s, r) => s + r.amount, 0)
  ws.mergeCells('A5:F5'); ws.mergeCells('G5:L5')
  Object.assign(ws.getCell('A5'), { value: `${rows.length} approved staff`, font: { bold: true, color: { argb: 'FF' + NAVY } } })
  Object.assign(ws.getCell('G5'), { value: `Total payable: QAR ${qar(total)}`, font: { bold: true, color: { argb: 'FF' + NAVY } }, alignment: { horizontal: 'right' } })
  const head = ws.getRow(6)
  head.values = cols.map(([h]) => h); head.height = 22
  head.eachCell((c) => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + NAVY } }; c.alignment = { vertical: 'middle', horizontal: c.col === 12 || c.col === 1 ? 'right' : 'left' } })
  const border = { bottom: { style: 'thin', color: { argb: 'FF' + LINE } } }
  rows.forEach((r, i) => {
    const row = ws.addRow([i + 1, r.full_name, r.position, r.group, r.mobile ? '+974 ' + r.mobile : '', r.bank_name || '', r.account_holder || '', r.iban || '', r.fawran_mobile ? '+974 ' + r.fawran_mobile : '', r.added_by_organizer ? 'No' : 'Yes', { personal: 'Personal', position: 'Position rate', default: 'Default rate', none: '—' }[r.source], r.amount])
    row.eachCell((c) => { c.border = border; if (i % 2) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + SOFT } } })
    row.getCell(12).numFmt = '#,##0.00'; row.getCell(12).font = { bold: true }
    if (r.added_by_organizer) row.getCell(10).font = { color: { argb: 'FF8A3A06' }, bold: true }
  })
  const first = 7, last = 6 + rows.length
  const tot = ws.addRow(['', 'TOTAL', '', '', '', '', '', '', '', '', '', rows.length ? { formula: `SUM(L${first}:L${last})`, result: total } : 0])
  tot.eachCell((c) => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + BLUE } } })
  tot.getCell(12).numFmt = '"QAR "#,##0.00'
  ws.addRow([]); ws.addRow(['', 'Prepared by: ____________________', '', '', '', '', 'Approved by: Aquatic Manager ____________________'])

  const s2 = wb.addWorksheet('By position')
  s2.columns = [{ header: 'Position', width: 28 }, { header: 'Group', width: 22 }, { header: 'Staff', width: 10 }, { header: 'Amount (QAR)', width: 16 }]
  const byPos = {}
  rows.forEach((r) => { const k = r.position; byPos[k] = byPos[k] || { g: r.group, n: 0, t: 0 }; byPos[k].n++; byPos[k].t += r.amount })
  s2.getRow(1).eachCell((c) => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + NAVY } } })
  Object.entries(byPos).sort((a, b) => b[1].t - a[1].t).forEach(([k, v]) => { const r = s2.addRow([k, v.g, v.n, v.t]); r.getCell(4).numFmt = '#,##0.00' })
  const t2 = s2.addRow(['TOTAL', '', rows.length, total]); t2.font = { bold: true }; t2.getCell(4).numFmt = '"QAR "#,##0.00'

  const buf = await wb.xlsx.writeBuffer()
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}
