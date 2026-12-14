import { useEffect, useMemo, useState } from 'react'
import { supabase } from './supabase.js'

// Staff payments — visible and editable only for the payroll owner (vc_is_payroll()).
// Approved staff get the default amount unless an amount is set for them.
// Extra people (announcer, timing, …) can be added even without a registration form.

const fmt = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })

export function usePayrollAccess() {
  const [ok, setOk] = useState(false)
  useEffect(() => {
    let live = true
    supabase.rpc('vc_is_payroll').then(({ data }) => { if (live) setOk(data === true) })
    return () => { live = false }
  }, [])
  return ok
}

export default function Payroll({ data, onClose }) {
  const { apps, meet, positions } = data
  const [rows, setRows] = useState(null)
  const [settings, setSettings] = useState({ default_amount: 1200, currency: 'QAR' })
  const [defDraft, setDefDraft] = useState('1200')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState('')
  const [add, setAdd] = useState({ full_name: '', position: '', amount: '', signed: false })
  const group = useMemo(() => Object.fromEntries(positions.map((p) => [p.name, p.group_name])), [positions])

  async function load() {
    const [s, r] = await Promise.all([
      supabase.from('vc_pay_settings').select('*').eq('meet_id', meet.id).maybeSingle(),
      supabase.from('vc_staff_pay').select('*').eq('meet_id', meet.id).order('created_at')
    ])
    if (r.error) { setMsg(`Could not load payments: ${r.error.message}`); setRows([]); return }
    if (s.data) { setSettings(s.data); setDefDraft(String(s.data.default_amount)) }
    setRows(r.data || [])
  }
  useEffect(() => { if (meet?.id) load() }, [meet?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const cur = settings.currency || 'QAR'
  const def = Number(settings.default_amount) || 0
  const list = useMemo(() => {
    if (!rows) return []
    const byApp = new Map(rows.filter((r) => r.application_id).map((r) => [r.application_id, r]))
    const approved = apps.filter((a) => a.status === 'approved').map((a) => {
      const r = byApp.get(a.id)
      return { key: a.id, appId: a.id, row: r, name: a.full_name, position: a.position, group: group[a.position] || '', signed: true, amount: r?.amount != null ? Number(r.amount) : def, custom: r?.amount != null, note: r?.note || '' }
    })
    const extra = rows.filter((r) => !r.application_id).map((r) => ({ key: r.id, row: r, name: r.full_name, position: r.position, group: '', signed: r.signed, amount: r.amount != null ? Number(r.amount) : def, custom: r.amount != null, note: r.note || '', extra: true }))
    return [...approved.sort((a, b) => a.name.localeCompare(b.name)), ...extra]
  }, [rows, apps, def, group])
  const total = list.reduce((s, x) => s + x.amount, 0)

  async function saveDefault() {
    const v = Number(defDraft)
    if (!(v >= 0)) return setMsg('Enter a valid default amount.')
    const { error } = await supabase.from('vc_pay_settings').upsert({ meet_id: meet.id, default_amount: v, currency: cur, updated_at: new Date().toISOString() })
    if (error) return setMsg(error.message)
    setSettings((s) => ({ ...s, default_amount: v })); setMsg(`Default amount set to ${fmt(v)} ${cur}.`)
  }
  async function setAmount(x, value) {
    const amount = value === '' ? null : Number(value)
    if (amount !== null && !(amount >= 0)) return
    if (x.row) {
      const { error } = await supabase.from('vc_staff_pay').update({ amount }).eq('id', x.row.id)
      if (error) return setMsg(error.message)
    } else {
      const { error } = await supabase.from('vc_staff_pay').insert({ meet_id: meet.id, application_id: x.appId, amount })
      if (error) return setMsg(error.message)
    }
    load()
  }
  async function patchExtra(x, patch) {
    const { error } = await supabase.from('vc_staff_pay').update(patch).eq('id', x.row.id)
    if (error) return setMsg(error.message)
    load()
  }
  async function removeExtra(x) {
    if (!window.confirm(`Remove ${x.name} from the payment list?`)) return
    const { error } = await supabase.from('vc_staff_pay').delete().eq('id', x.row.id)
    if (error) return setMsg(error.message)
    load()
  }
  async function addPerson(e) {
    e.preventDefault()
    if (!add.full_name.trim()) return setMsg('Enter a name.')
    const { error } = await supabase.from('vc_staff_pay').insert({
      meet_id: meet.id, full_name: add.full_name.trim(), position: add.position.trim() || null,
      amount: add.amount === '' ? null : Number(add.amount), signed: add.signed,
      note: add.signed ? null : 'Did not sign the registration form'
    })
    if (error) return setMsg(error.message)
    setAdd({ full_name: '', position: '', amount: '', signed: false }); setMsg('Added.'); load()
  }

  async function exportFile(kind) {
    setBusy(kind); setMsg('')
    try {
      const mod = await import('./payrollExport.js')
      const items = list.map((x, i) => ({ no: i + 1, name: x.name, position: x.position || '', group: x.group, signed: x.signed, amount: x.amount, note: x.note }))
      if (kind === 'xlsx') await mod.payrollXlsx({ items, total, currency: cur, meet, def })
      else await mod.payrollPdf({ items, total, currency: cur, meet, def })
    } catch (err) { setMsg(`Export failed: ${err.message}`) }
    setBusy('')
  }

  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14, borderColor: '#c9cdf5' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <div>
          <div className="eyebrow blue">Private · only you can see this</div>
          <h2 style={{ fontSize: 22 }}>Staff payments</h2>
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn sm primary" disabled={!!busy || !list.length} onClick={() => exportFile('xlsx')}>{busy === 'xlsx' ? 'Preparing…' : 'Export Excel'}</button>
          <button className="btn sm dark" disabled={!!busy || !list.length} onClick={() => exportFile('pdf')}>{busy === 'pdf' ? 'Preparing…' : 'Export PDF'}</button>
          {onClose && <button className="btn sm" onClick={onClose}>Close</button>}
        </div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-end' }}>
        <label className="small" style={{ display: 'flex', flexDirection: 'column', gap: 4, fontWeight: 700 }}>
          Default amount for all staff ({cur})
          <span style={{ display: 'flex', gap: 6 }}>
            <input className="input num" style={{ width: 130, minHeight: 40 }} inputMode="decimal" value={defDraft} onChange={(e) => setDefDraft(e.target.value.replace(/[^\d.]/g, ''))} />
            <button className="btn sm" onClick={saveDefault} disabled={String(def) === defDraft}>Save</button>
          </span>
        </label>
        <div className="kpi" style={{ marginLeft: 'auto', textAlign: 'right' }}>
          <div className="small muted" style={{ fontWeight: 700 }}>{list.length} people · total</div>
          {fmt(total)} {cur}
        </div>
      </div>
      {msg && <div className="notice">{msg}</div>}

      <div className="table">
        <table style={{ minWidth: 820 }}>
          <thead><tr><th>#</th><th>Name</th><th>Position</th><th>Form</th><th style={{ width: 170 }}>Amount ({cur})</th><th style={{ textAlign: 'right' }}></th></tr></thead>
          <tbody>
            {rows === null && <tr><td colSpan={6} className="empty">Loading…</td></tr>}
            {list.map((x, i) => (
              <tr key={x.key}>
                <td className="muted">{i + 1}</td>
                <td style={{ fontWeight: 700 }}>
                  {x.extra ? <input className="input" style={{ minHeight: 34 }} defaultValue={x.name} onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== x.name && patchExtra(x, { full_name: e.target.value.trim() })} /> : x.name}
                </td>
                <td className="small">
                  {x.extra ? <input className="input" style={{ minHeight: 34 }} defaultValue={x.position || ''} onBlur={(e) => e.target.value.trim() !== (x.position || '') && patchExtra(x, { position: e.target.value.trim() || null })} /> : <>{x.position}{x.group && x.group !== x.position ? <span className="muted"> · {x.group}</span> : null}</>}
                </td>
                <td>
                  {x.extra
                    ? <button className={`chip ${x.signed ? 'ok' : 'warn'}`} style={{ border: 0, cursor: 'pointer' }} onClick={() => patchExtra(x, { signed: !x.signed, note: x.signed ? 'Did not sign the registration form' : null })}>{x.signed ? 'Signed' : 'Not signed'}</button>
                    : <span className="chip ok">Signed</span>}
                </td>
                <td>
                  <input key={`${x.key}-${x.amount}-${x.custom}`} className="input num" inputMode="decimal" style={{ width: 120, minHeight: 34, fontWeight: x.custom ? 800 : 500 }}
                    defaultValue={x.custom ? x.amount : ''} placeholder={`${fmt(def)} (default)`}
                    onBlur={(e) => { const v = e.target.value.replace(/[^\d.]/g, ''); if (v !== (x.custom ? String(x.amount) : '')) setAmount(x, v) }} />
                </td>
                <td style={{ textAlign: 'right' }}>
                  {x.custom && !x.extra && <button className="link-btn" onClick={() => setAmount(x, '')}>Use default</button>}
                  {x.extra && <button className="btn sm danger" onClick={() => removeExtra(x)}>Remove</button>}
                </td>
              </tr>
            ))}
          </tbody>
          {list.length > 0 && <tfoot><tr><td colSpan={4} style={{ fontWeight: 800, textAlign: 'right' }}>Total</td><td colSpan={2} style={{ fontWeight: 800 }}>{fmt(total)} {cur}</td></tr></tfoot>}
        </table>
      </div>

      <form onSubmit={addPerson} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <strong className="small">Add a person without a form:</strong>
        <input className="input" style={{ flex: '1 1 180px', width: 'auto', minHeight: 38 }} placeholder="Name" value={add.full_name} onChange={(e) => setAdd({ ...add, full_name: e.target.value })} />
        <input className="input" style={{ flex: '1 1 150px', width: 'auto', minHeight: 38 }} placeholder="Role, e.g. Announcer" value={add.position} onChange={(e) => setAdd({ ...add, position: e.target.value })} />
        <input className="input num" style={{ width: 130, minHeight: 38 }} inputMode="decimal" placeholder={`Amount (${cur})`} value={add.amount} onChange={(e) => setAdd({ ...add, amount: e.target.value.replace(/[^\d.]/g, '') })} />
        <label className="small" style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={add.signed} onChange={(e) => setAdd({ ...add, signed: e.target.checked })} /> Signed</label>
        <button className="btn sm primary">Add</button>
      </form>
      <div className="small muted">Leave an amount empty to use the default. Changes save when you leave the box.</div>
    </div>
  )
}
