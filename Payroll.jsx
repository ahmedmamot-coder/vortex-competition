import { useEffect, useMemo, useState } from 'react'
import { supabase } from './supabase.js'

// Staff payments — visible and editable only for the payroll owner (vc_is_pay_owner()).
// Approved staff get the default amount unless an amount is set for them.
// Extra people (announcer, timing, …) can be added even without a registration form.

const fmt = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })

export function usePayrollAccess() {
  const [ok, setOk] = useState(false)
  useEffect(() => {
    let live = true
    supabase.rpc('vc_is_pay_owner').then(({ data }) => { if (live) setOk(data === true) })
    return () => { live = false }
  }, [])
  return ok
}

const NOT_SIGNED = 'Added by organizer — did not sign up'
const notSigned = (a) => a.added_by_organizer === true || /did not sign/i.test(a.admin_note || '')

// Data: vc_pay_rates (meet_id, position, amount; position '*' = everyone),
// vc_staff_pay (application_id, amount = personal amount). People without a form are
// approved vc_applications rows with the "did not sign up" note.
export default function Payroll({ data, onClose }) {
  const { apps, meet, positions } = data
  const [rates, setRates] = useState(null)
  const [over, setOver] = useState({})
  const [defDraft, setDefDraft] = useState('1200')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState('')
  const [add, setAdd] = useState({ full_name: '', position: '', amount: '' })
  const group = useMemo(() => Object.fromEntries(positions.map((p) => [p.name, p.group_name])), [positions])
  const cur = 'QAR'

  async function load() {
    const [r, o] = await Promise.all([
      supabase.from('vc_pay_rates').select('*').eq('meet_id', meet.id),
      supabase.from('vc_staff_pay').select('application_id, amount')
    ])
    if (r.error || o.error) { setMsg(`Could not load payments: ${(r.error || o.error).message}`); setRates([]); return }
    setRates(r.data || [])
    setOver(Object.fromEntries((o.data || []).map((x) => [x.application_id, Number(x.amount)])))
    const d = (r.data || []).find((x) => x.position === '*')
    if (d) setDefDraft(String(Number(d.amount)))
  }
  useEffect(() => { if (meet?.id) load() }, [meet?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const rateOf = useMemo(() => Object.fromEntries((rates || []).map((x) => [x.position, Number(x.amount)])), [rates])
  const def = rateOf['*'] ?? 1200
  const list = useMemo(() => {
    if (!rates) return []
    return apps.filter((a) => a.status === 'approved').map((a) => {
      const base = rateOf[a.position] ?? def
      const custom = over[a.id] != null
      return { key: a.id, appId: a.id, a, name: a.full_name, position: a.position, group: group[a.position] || '', signed: !notSigned(a), amount: custom ? over[a.id] : base, custom, base, note: notSigned(a) ? 'Did not sign the registration form' : '', extra: notSigned(a) }
    }).sort((x, y) => Number(x.extra) - Number(y.extra) || x.name.localeCompare(y.name))
  }, [rates, apps, over, rateOf, def, group])
  const total = list.reduce((s, x) => s + x.amount, 0)

  async function saveDefault() {
    const v = Number(defDraft)
    if (!(v >= 0)) return setMsg('Enter a valid default amount.')
    const exists = (rates || []).some((x) => x.position === '*')
    const { error } = exists
      ? await supabase.from('vc_pay_rates').update({ amount: v, updated_at: new Date().toISOString() }).eq('meet_id', meet.id).eq('position', '*')
      : await supabase.from('vc_pay_rates').insert({ meet_id: meet.id, position: '*', amount: v })
    if (error) return setMsg(error.message)
    setMsg(`Default amount set to ${fmt(v)} ${cur}.`); load()
  }
  async function setAmount(x, value) {
    if (value === '') {
      const { error } = await supabase.from('vc_staff_pay').delete().eq('application_id', x.appId)
      if (error) return setMsg(error.message)
    } else {
      const amount = Number(value)
      if (!(amount >= 0)) return
      const { error } = await supabase.from('vc_staff_pay').upsert({ application_id: x.appId, amount, updated_at: new Date().toISOString() }, { onConflict: 'application_id' })
      if (error) return setMsg(error.message)
    }
    load()
  }
  async function patchApp(x, patch) {
    data.setApps((xs) => xs.map((y) => (y.id === x.appId ? { ...y, ...patch } : y)))
    const { error } = await supabase.from('vc_applications').update(patch).eq('id', x.appId)
    if (error) { setMsg(error.message); data.reload() }
  }
  async function removeExtra(x) {
    if (!window.confirm(`Remove ${x.name} from the staff and payment list?`)) return
    await supabase.from('vc_staff_pay').delete().eq('application_id', x.appId)
    patchApp(x, { status: 'declined' })
    load()
  }
  async function addPerson(e) {
    e.preventDefault()
    const name = add.full_name.trim()
    if (!name) return setMsg('Enter a name.')
    if (!add.position.trim()) return setMsg('Enter a role, e.g. Announcer.')
    const { data: row, error } = await supabase.from('vc_applications').insert({
      meet_id: meet.id, full_name: name, position: add.position.trim(), qid: '', mobile: '', bank_name: '', consent: false,
      status: 'approved', admin_note: NOT_SIGNED, added_by_organizer: true
    }).select('id').single()
    if (error) return setMsg(`Could not add: ${error.message}`)
    if (add.amount !== '') await supabase.from('vc_staff_pay').upsert({ application_id: row.id, amount: Number(add.amount) }, { onConflict: 'application_id' })
    setAdd({ full_name: '', position: '', amount: '' }); setMsg(`${name} added.`)
    await data.reload(); load()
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
            {rates === null && <tr><td colSpan={6} className="empty">Loading…</td></tr>}
            {list.map((x, i) => (
              <tr key={x.key}>
                <td className="muted">{i + 1}</td>
                <td style={{ fontWeight: 700 }}>
                  {x.extra ? <input className="input" style={{ minHeight: 34 }} defaultValue={x.name} onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== x.name && patchApp(x, { full_name: e.target.value.trim() })} /> : x.name}
                </td>
                <td className="small">
                  {x.extra ? <input className="input" style={{ minHeight: 34 }} defaultValue={x.position || ''} onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== (x.position || '') && patchApp(x, { position: e.target.value.trim() })} /> : <>{x.position}{x.group && x.group !== x.position ? <span className="muted"> · {x.group}</span> : null}</>}
                </td>
                <td>
                  <span className={`chip ${x.signed ? 'ok' : 'warn'}`}>{x.signed ? 'Signed' : 'Not signed'}</span>
                </td>
                <td>
                  <input key={`${x.key}-${x.amount}-${x.custom}`} className="input num" inputMode="decimal" style={{ width: 120, minHeight: 34, fontWeight: x.custom ? 800 : 500 }}
                    defaultValue={x.custom ? x.amount : ''} placeholder={`${fmt(x.base)} (default)`}
                    onBlur={(e) => { const v = e.target.value.replace(/[^\d.]/g, ''); if (v !== (x.custom ? String(x.amount) : '')) setAmount(x, v) }} />
                </td>
                <td style={{ textAlign: 'right' }}>
                  {x.custom && <button className="link-btn" onClick={() => setAmount(x, '')}>Use default</button>}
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
        <button className="btn sm primary">Add</button>
      </form>
      <div className="small muted">Leave an amount empty to use the default. Changes save when you leave the box.</div>
    </div>
  )
}
