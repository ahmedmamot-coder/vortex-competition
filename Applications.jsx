import { useEffect, useMemo, useState } from 'react'
import { supabase } from './supabase.js'
import { download, maskQid, toCsv } from './lib.js'
import { Avatar } from './photos.jsx'
import { DEFAULT_KEY, payFor, payrollRows, qar } from './payroll.js'

const FILTERS = ['all', 'pending', 'approved', 'declined']
const initials = (name = '') => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('') || '?'

export default function Applications({ data }) {
  const { apps, positions } = data
  const [filter, setFilter] = useState('pending')
  const [pos, setPos] = useState('')
  const [revealed, setRevealed] = useState({})
  const [copied, setCopied] = useState(false)

  const list = apps.filter((a) => (filter === 'all' || a.status === filter) && (!pos || a.position === pos))
  const regLink = `${window.location.origin}/register`
  const [open, setOpen] = useState(null) // application shown in the profile window
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState('')
  const group = useMemo(() => Object.fromEntries(positions.map((p) => [p.name, p.group_name])), [positions])

  // Pay — only the meet owner's accounts can read or change these (database RLS).
  const [owner, setOwner] = useState(false)
  const [rates, setRates] = useState({})
  const [pay, setPay] = useState({})
  const [dialog, setDialog] = useState('') // 'rates' | 'add'
  const meetId = data.meet?.id
  const loadPay = async () => {
    const { data: ok } = await supabase.rpc('vc_is_pay_owner')
    if (!ok || !meetId) { setOwner(false); return }
    const [r, p] = await Promise.all([
      supabase.from('vc_pay_rates').select('position, amount').eq('meet_id', meetId),
      supabase.from('vc_staff_pay').select('application_id, amount')
    ])
    setRates(Object.fromEntries((r.data || []).map((x) => [x.position, Number(x.amount)])))
    setPay(Object.fromEntries((p.data || []).filter((x) => x.amount != null).map((x) => [x.application_id, Number(x.amount)])))
    setOwner(true)
  }
  useEffect(() => { loadPay() }, [meetId]) // eslint-disable-line react-hooks/exhaustive-deps
  const payroll = useMemo(() => payrollRows(apps, pay, rates, group), [apps, pay, rates, group])
  const payTotal = payroll.reduce((s, r) => s + r.amount, 0)
  async function savePersonal(a, raw) {
    const v = String(raw).trim()
    if (v === '') {
      setPay((p) => { const n = { ...p }; delete n[a.id]; return n })
      await supabase.from('vc_staff_pay').delete().eq('application_id', a.id)
      return
    }
    const amount = Number(v)
    if (!(amount >= 0)) { setNote('Enter the amount as a number, e.g. 1200'); return }
    setPay((p) => ({ ...p, [a.id]: amount }))
    const { error } = await supabase.from('vc_staff_pay').upsert({ application_id: a.id, amount, updated_at: new Date().toISOString() })
    if (error) setNote(`Could not save the amount: ${error.message}`)
  }
  async function exportPayroll(kind) {
    if (!payroll.length) return
    setBusy(kind); setNote('')
    const name = `vortex-staff-payroll-${(data.meet?.name || 'meet').toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
    try {
      if (kind === 'xlsx') {
        const { payrollXlsx } = await import('./payroll.js')
        const blob = await payrollXlsx({ rows: payroll, meet: data.meet })
        const u = URL.createObjectURL(blob); const l = document.createElement('a'); l.href = u; l.download = name + '.xlsx'; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(u), 2000)
      } else {
        const { payrollPdf } = await import('./pdfout.js')
        const doc = await payrollPdf({ rows: payroll, meet: data.meet })
        doc.save(name + '.pdf')
      }
      setNote(`Payroll exported: ${payroll.length} staff, QAR ${qar(payTotal)}.`)
    } catch (x) { setNote(`Could not export the payroll: ${x.message}`) }
    setBusy('')
  }

  // Private photo links for the staff list (organizers only).
  const [urls, setUrls] = useState({})
  const paths = useMemo(() => [...new Set(apps.map((a) => a.photo_path).filter(Boolean))].sort().join('|'), [apps])
  useEffect(() => {
    const list = paths ? paths.split('|') : []
    if (!list.length) return
    let stop = false
    ;(async () => {
      const m = {}
      for (let i = 0; i < list.length; i += 100) {
        const { data: d } = await supabase.storage.from('vc-photos').createSignedUrls(list.slice(i, i + 100), 60 * 60 * 6)
        ;(d || []).forEach((x) => { if (x.signedUrl) m[x.path] = x.signedUrl })
      }
      if (!stop) setUrls(m)
    })()
    return () => { stop = true }
  }, [paths])

  // One PDF with a profile page for every person in the current list.
  async function downloadProfiles(people, name) {
    if (!people.length) return
    setBusy('pdf'); setNote('')
    try {
      const { staffProfilesPdf } = await import('./pdfout.js')
      const doc = await staffProfilesPdf({ people: people.map((a) => ({ ...a, group: group[a.position] || '', photoUrl: urls[a.photo_path] || null })), meet: data.meet, onProgress: (n, t) => setNote(`Preparing ${n} / ${t}…`) })
      doc.save(name)
      setNote(`Downloaded ${people.length} ${people.length === 1 ? 'profile' : 'profiles'} in one PDF.`)
    } catch (x) { setNote(`Could not make the PDF: ${x.message}`) }
    setBusy('')
  }
  const listLabel = `${filter === 'all' ? 'all' : filter}${pos ? `-${pos}` : ''}`.toLowerCase().replace(/[^a-z0-9]+/g, '-')

  async function setStatus(a, status) {
    data.setApps((xs) => xs.map((x) => (x.id === a.id ? { ...x, status } : x)))
    await supabase.from('vc_applications').update({ status }).eq('id', a.id)
  }
  async function changePosition(a, position) {
    data.setApps((xs) => xs.map((x) => (x.id === a.id ? { ...x, position } : x)))
    await supabase.from('vc_applications').update({ position }).eq('id', a.id)
  }
  function exportApproved() {
    const rows = [['Full name', 'QID', 'Mobile', 'Email', 'Position', 'Group', 'Bank', 'Account holder', 'IBAN', 'Fawran mobile', 'Registered']]
    apps.filter((a) => a.status === 'approved').forEach((a) => rows.push([a.full_name, a.qid, a.mobile ? '+974' + a.mobile : '', a.email, a.position, group[a.position] || '', a.bank_name, a.account_holder, a.iban || '', a.fawran_mobile ? '+974' + a.fawran_mobile : '', new Date(a.created_at).toLocaleString('en-GB')]))
    download('vortex-competition-approved-staff.csv', toCsv(rows))
  }
  async function copyLink() {
    try { await navigator.clipboard.writeText(regLink); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { /* ignore */ }
  }

  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 18 }} aria-label="Staff applications">
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12 }}>
        <div className="section-head">
          <h2>Staff applications</h2>
          <p className="muted" style={{ margin: '4px 0 0' }}>QID is masked — press Show details to reveal it.</p>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button className="btn sm dark" onClick={copyLink}>{copied ? 'Link copied' : 'Copy registration link'}</button>
          <a className="btn sm" href="/register" target="_blank" rel="noreferrer">Open form</a>
          <button className="btn sm" onClick={exportApproved}>Export approved (CSV)</button>
          <button className="btn sm primary" disabled={!!busy || !list.length} onClick={() => downloadProfiles(list, `vortex-staff-profiles-${listLabel}.pdf`)}>{busy === 'pdf' ? 'Preparing…' : `Download profiles PDF (${list.length})`}</button>
        </div>
      </div>
      {note && <div className="notice">{note}</div>}
      {owner && (
        <div className="card" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, justifyContent: 'space-between', alignItems: 'center', padding: '14px 16px', borderRadius: 14, border: '1px solid var(--line)', background: 'var(--soft)' }}>
          <div>
            <div className="small muted" style={{ fontWeight: 700 }}>Payroll · visible only to you</div>
            <div style={{ fontWeight: 800, fontSize: 22, color: 'var(--navy)' }}>QAR {qar(payTotal)} <span className="small muted" style={{ fontWeight: 600 }}>· {payroll.length} approved staff · default rate QAR {qar(rates[DEFAULT_KEY] || 0)}</span></div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button className="btn sm" onClick={() => setDialog('rates')}>Edit prices</button>
            <button className="btn sm" onClick={() => setDialog('add')}>Add staff (not signed up)</button>
            <button className="btn sm" disabled={!!busy || !payroll.length} onClick={() => exportPayroll('xlsx')}>{busy === 'xlsx' ? 'Preparing…' : 'Payroll Excel'}</button>
            <button className="btn sm dark" disabled={!!busy || !payroll.length} onClick={() => exportPayroll('pdf')}>{busy === 'pdf' ? 'Preparing…' : 'Payroll PDF'}</button>
          </div>
        </div>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <div className="pills" role="group" aria-label="Status filter">
          {FILTERS.map((f) => (
            <button key={f} className="pill" style={{ minHeight: 38 }} aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {f[0].toUpperCase() + f.slice(1)} ({f === 'all' ? apps.length : apps.filter((a) => a.status === f).length})
            </button>
          ))}
        </div>
        <select className="input" aria-label="Position filter" style={{ width: 'auto', minHeight: 38 }} value={pos} onChange={(e) => setPos(e.target.value)}>
          <option value="">All positions</option>
          {positions.map((p) => <option key={p.id} value={p.name}>{p.name}</option>)}
        </select>
      </div>

      <div className="table">
        <table style={{ minWidth: 1040 }}>
          <thead>
            <tr><th>Full name</th><th>QID</th><th>Bank / Fawran</th><th>Position</th><th>Status</th>{owner && <th style={{ textAlign: 'right' }}>Pay (QAR)</th>}<th style={{ textAlign: 'right' }}>Decision</th></tr>
          </thead>
          <tbody>
            {list.length === 0 && <tr><td colSpan={owner ? 7 : 6} className="empty">No applications here yet. Share the registration link with interested staff.</td></tr>}
            {list.map((a) => {
              const show = revealed[a.id]
              return (
                <tr key={a.id}>
                  <td>
                    <div className="applicant" role="button" tabIndex={0} title="Open profile" style={{ cursor: 'pointer' }}
                      onClick={() => setOpen(a)} onKeyDown={(e) => { if (e.key === 'Enter') setOpen(a) }}>
                      {urls[a.photo_path] ? <Avatar src={urls[a.photo_path]} name={a.full_name} size={44} radius={10} /> : <span className="avatar" aria-hidden="true">{initials(a.full_name)}</span>}
                      <div>
                        <div style={{ fontWeight: 700, color: 'var(--navy)', textDecoration: 'underline', textDecorationColor: '#c9cdf5', textUnderlineOffset: 3 }}>{a.full_name}</div>
                        <div className="small muted">{a.mobile ? `+974 ${a.mobile}` : 'No mobile on file'}{a.email ? ` · ${a.email}` : ''}</div>
                        {a.added_by_organizer && <span className="chip warn" style={{ marginTop: 4 }}>Not signed up</span>}
                        <div className="small muted">{new Date(a.created_at).toLocaleString()}</div>
                      </div>
                    </div>
                  </td>
                  <td><span className="num qid">{show ? a.qid : maskQid(a.qid)}</span></td>
                  <td>
                    <div className="small" style={{ fontWeight: 600 }}>{a.bank_name}{a.account_holder ? ` · ${a.account_holder}` : ''}</div>
                    <div className="num small">Fawran: {a.fawran_mobile ? `+974 ${a.fawran_mobile}` : '—'}</div>
                    <button className="link-btn" onClick={() => setRevealed((r) => ({ ...r, [a.id]: !show }))}>{show ? 'Hide details' : 'Show details'}</button>
                  </td>
                  <td>
                    <select className="input" aria-label="Position" style={{ minHeight: 36, minWidth: 170 }} value={a.position} onChange={(e) => changePosition(a, e.target.value)}>
                      {!positions.some((p) => p.name === a.position) && <option value={a.position}>{a.position}</option>}
                      {positions.map((p) => <option key={p.id} value={p.name}>{p.name}</option>)}
                    </select>
                  </td>
                  <td><span className={`chip status ${a.status === 'approved' ? 'ok' : a.status === 'declined' ? 'declined' : 'warn'}`}>{a.status}</span></td>
                  {owner && (() => { const p = payFor(a, pay, rates); return (
                    <td style={{ textAlign: 'right' }}>
                      <input key={`${a.id}-${pay[a.id] ?? ''}`} className="input num" type="number" min="0" step="50" inputMode="decimal" aria-label={`Pay for ${a.full_name}`}
                        defaultValue={pay[a.id] ?? ''} placeholder={qar(p.amount)} style={{ minHeight: 36, width: 110, textAlign: 'right' }}
                        onBlur={(e) => { if (e.target.value !== String(pay[a.id] ?? '')) savePersonal(a, e.target.value) }}
                        onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur() }} />
                      <div className="small muted">{p.source === 'personal' ? 'personal amount' : p.source === 'position' ? 'position rate' : 'default rate'}</div>
                    </td>) })()}
                  <td>
                    <div className="actions">
                      <button className="btn sm primary" disabled={a.status === 'approved'} onClick={() => setStatus(a, 'approved')}>Approve</button>
                      <button className="btn sm danger" disabled={a.status === 'declined'} onClick={() => setStatus(a, 'declined')}>Decline</button>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {open && (() => {
        const a = apps.find((x) => x.id === open.id) || open
        return <Profile a={a} photo={urls[a.photo_path]} group={group[a.position]} busy={busy}
          onClose={() => setOpen(null)} onStatus={(st) => setStatus(a, st)}
          onPdf={() => downloadProfiles([a], `vortex-staff-${a.full_name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf`)} />
      })()}
      {owner && dialog === 'rates' && <RatesDialog meetId={meetId} rates={rates} apps={apps} pay={pay} positions={positions} onClose={() => setDialog('')} onSaved={(r) => { setRates(r); setDialog(''); setNote('Prices saved. Everyone without a personal amount now uses the new rates.') }} />}
      {owner && dialog === 'add' && <AddStaffDialog meetId={meetId} positions={positions} onClose={() => setDialog('')} onAdded={(app, amount) => { data.setApps((xs) => [app, ...xs]); if (amount != null) setPay((p) => ({ ...p, [app.id]: amount })); setDialog(''); setNote(`${app.full_name} added as approved staff.`) }} />}
    </section>
  )
}

function Profile({ a, photo, group, busy, onClose, onStatus, onPdf }) {
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [onClose])
  const rows = [
    ['Position', `${a.position}${group && group !== a.position ? ` · ${group}` : ''}`],
    ['QID', a.qid],
    ['Mobile', a.mobile ? `+974 ${a.mobile}` : '—'],
    ['Signed up', a.added_by_organizer ? 'No — added by organizer' : 'Yes'],
    ['Email', a.email || '—'],
    ['Bank', a.bank_name || '—'],
    ['Account holder', a.account_holder || '—'],
    ['IBAN', a.iban || '—'],
    ['Fawran mobile', a.fawran_mobile ? `+974 ${a.fawran_mobile}` : '—'],
    ['Photo & badge consent', a.consent ? 'Yes' : 'No'],
    ['Marketing use', a.marketing_consent ? 'Yes' : 'No'],
    ['Registered', new Date(a.created_at).toLocaleString('en-GB')],
    ...(a.admin_note ? [['Note', a.admin_note]] : []),
  ]
  return (
    <div role="dialog" aria-modal="true" aria-label={`Profile of ${a.full_name}`} onClick={onClose}
      style={{ position: 'fixed', inset: 0, background: 'rgba(11,16,64,0.45)', zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', borderRadius: 18, width: 'min(560px, 100%)', maxHeight: '92vh', overflow: 'auto', padding: 22, display: 'flex', flexDirection: 'column', gap: 16, boxShadow: '0 20px 60px rgba(11,16,64,0.3)' }}>
        <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
          {photo ? <img src={photo} alt="" style={{ width: 96, height: 128, objectFit: 'cover', borderRadius: 12, border: '1px solid var(--line)' }} />
            : <span className="avatar" style={{ width: 96, height: 128, borderRadius: 12, fontSize: 28 }} aria-hidden="true">{initials(a.full_name)}</span>}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 800, fontSize: 20, color: 'var(--navy)' }}>{a.full_name}</div>
            <div className="small muted" style={{ marginTop: 4 }}>{a.position}</div>
            <span className={`chip status ${a.status === 'approved' ? 'ok' : a.status === 'declined' ? 'declined' : 'warn'}`} style={{ marginTop: 8, display: 'inline-flex' }}>{a.status}</span>
          </div>
          <button className="btn sm" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(120px, 38%) 1fr', border: '1px solid var(--line)', borderRadius: 12, overflow: 'hidden' }}>
          {rows.map(([k, v], i) => (
            <div key={k} style={{ display: 'contents' }}>
              <div className="small muted" style={{ padding: '9px 12px', background: i % 2 ? '#fff' : 'var(--soft-2)', fontWeight: 700 }}>{k}</div>
              <div className="small" style={{ padding: '9px 12px', background: i % 2 ? '#fff' : 'var(--soft-2)', wordBreak: 'break-word', fontVariantNumeric: 'tabular-nums' }}>{v}</div>
            </div>
          ))}
        </div>
        <div className="actions" style={{ justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          <button className="btn sm" disabled={!!busy} onClick={onPdf}>{busy === 'pdf' ? 'Preparing…' : 'Download profile (PDF)'}</button>
          <button className="btn sm danger" disabled={a.status === 'declined'} onClick={() => onStatus('declined')}>Decline</button>
          <button className="btn sm primary" disabled={a.status === 'approved'} onClick={() => onStatus('approved')}>Approve</button>
        </div>
      </div>
    </div>
  )
}

const modalWrap = { position: 'fixed', inset: 0, background: 'rgba(11,16,64,0.45)', zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }
const modalBox = { background: '#fff', borderRadius: 18, width: 'min(560px, 100%)', maxHeight: '92vh', overflow: 'auto', padding: 22, display: 'flex', flexDirection: 'column', gap: 14, boxShadow: '0 20px 60px rgba(11,16,64,0.3)' }

// Edit prices: one default rate for all staff, plus optional rates per position.
function RatesDialog({ meetId, rates, apps, pay, positions, onClose, onSaved }) {
  const names = [...new Set([...apps.filter((a) => a.status === 'approved').map((a) => a.position), ...positions.map((p) => p.name)])].sort()
  const [val, setVal] = useState(() => Object.fromEntries([[DEFAULT_KEY, rates[DEFAULT_KEY] ?? ''], ...names.map((n) => [n, rates[n] ?? ''])]))
  const [err, setErr] = useState(''); const [saving, setSaving] = useState(false)
  const count = (n) => apps.filter((a) => a.status === 'approved' && a.position === n).length
  const personal = (n) => apps.filter((a) => a.status === 'approved' && a.position === n && pay[a.id] != null).length
  async function save() {
    if (val[DEFAULT_KEY] === '' || !(Number(val[DEFAULT_KEY]) >= 0)) { setErr('Set the default rate for all staff.'); return }
    setSaving(true); setErr('')
    const up = [], del = []
    Object.entries(val).forEach(([k, v]) => { if (String(v).trim() === '') { if (rates[k] != null) del.push(k) } else up.push({ meet_id: meetId, position: k, amount: Number(v), updated_at: new Date().toISOString() }) })
    const r1 = up.length ? await supabase.from('vc_pay_rates').upsert(up) : {}
    const r2 = del.length ? await supabase.from('vc_pay_rates').delete().eq('meet_id', meetId).in('position', del) : {}
    setSaving(false)
    if (r1.error || r2.error) { setErr((r1.error || r2.error).message); return }
    onSaved(Object.fromEntries(up.map((x) => [x.position, x.amount])))
  }
  return (
    <div role="dialog" aria-modal="true" aria-label="Edit prices" style={modalWrap} onClick={onClose}>
      <div style={modalBox} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><div style={{ fontWeight: 800, fontSize: 20, color: 'var(--navy)' }}>Edit prices (QAR)</div><button className="btn sm" onClick={onClose} aria-label="Close">✕</button></div>
        <p className="small muted" style={{ margin: 0 }}>The default rate applies to every approved staff member. A position rate overrides it for that position; leave it blank to use the default. Personal amounts typed in the staff list always win.</p>
        <label style={{ display: 'grid', gap: 4 }}><span className="small" style={{ fontWeight: 700 }}>Default rate — all staff</span>
          <input className="input num" type="number" min="0" step="50" value={val[DEFAULT_KEY]} onChange={(e) => setVal((v) => ({ ...v, [DEFAULT_KEY]: e.target.value }))} /></label>
        <div style={{ display: 'grid', gap: 8 }}>
          {names.map((n) => (
            <div key={n} style={{ display: 'grid', gridTemplateColumns: '1fr 120px', gap: 10, alignItems: 'center', borderTop: '1px solid var(--line)', paddingTop: 8 }}>
              <div><div style={{ fontWeight: 700, color: 'var(--navy)' }}>{n}</div><div className="small muted">{count(n)} approved{personal(n) ? ` · ${personal(n)} with a personal amount` : ''}</div></div>
              <input className="input num" type="number" min="0" step="50" placeholder={`${val[DEFAULT_KEY] || 0} (default)`} aria-label={`Rate for ${n}`} value={val[n]} onChange={(e) => setVal((v) => ({ ...v, [n]: e.target.value }))} style={{ minHeight: 38, textAlign: 'right' }} />
            </div>
          ))}
        </div>
        {err && <div className="notice error">{err}</div>}
        <div className="actions" style={{ justifyContent: 'flex-end' }}><button className="btn sm" onClick={onClose}>Cancel</button><button className="btn sm primary" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save prices'}</button></div>
      </div>
    </div>
  )
}

// Add someone who is working the meet but did not fill in the registration form.
function AddStaffDialog({ meetId, positions, onClose, onAdded }) {
  const [f, setF] = useState({ name: '', position: '', mobile: '', amount: '' })
  const [err, setErr] = useState(''); const [saving, setSaving] = useState(false)
  const names = [...new Set(positions.map((p) => p.name))].sort()
  async function save() {
    const name = f.name.trim(), position = f.position.trim(), mobile = f.mobile.replace(/\D/g, '')
    if (name.length < 3) return setErr('Enter a name of at least 3 letters.')
    if (!position) return setErr('Choose or type a position.')
    if (mobile && mobile.length !== 8) return setErr('Mobile must be 8 digits, or leave it empty.')
    if (f.amount !== '' && !(Number(f.amount) >= 0)) return setErr('Amount must be a number.')
    setSaving(true); setErr('')
    const { data: app, error } = await supabase.from('vc_applications').insert({ meet_id: meetId, full_name: name, qid: '', mobile, bank_name: '', position, sessions: [], consent: false, status: 'approved', admin_note: 'Added by organizer — did not sign up', added_by_organizer: true }).select().single()
    if (error) { setSaving(false); return setErr(error.message) }
    const amount = f.amount === '' ? null : Number(f.amount)
    if (amount != null) await supabase.from('vc_staff_pay').upsert({ application_id: app.id, amount })
    setSaving(false); onAdded(app, amount)
  }
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  return (
    <div role="dialog" aria-modal="true" aria-label="Add staff" style={modalWrap} onClick={onClose}>
      <div style={modalBox} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><div style={{ fontWeight: 800, fontSize: 20, color: 'var(--navy)' }}>Add staff (not signed up)</div><button className="btn sm" onClick={onClose} aria-label="Close">✕</button></div>
        <p className="small muted" style={{ margin: 0 }}>Added as approved and marked “Not signed up”. QID and bank details can stay empty.</p>
        <label style={{ display: 'grid', gap: 4 }}><span className="small" style={{ fontWeight: 700 }}>Full name *</span><input className="input" value={f.name} onChange={set('name')} autoFocus /></label>
        <label style={{ display: 'grid', gap: 4 }}><span className="small" style={{ fontWeight: 700 }}>Position *</span><input className="input" list="vc-pos-list" value={f.position} onChange={set('position')} placeholder="e.g. Announcer, System Timing" /><datalist id="vc-pos-list">{names.map((n) => <option key={n} value={n} />)}</datalist></label>
        <label style={{ display: 'grid', gap: 4 }}><span className="small" style={{ fontWeight: 700 }}>Mobile (optional, 8 digits)</span><input className="input num" inputMode="numeric" value={f.mobile} onChange={set('mobile')} /></label>
        <label style={{ display: 'grid', gap: 4 }}><span className="small" style={{ fontWeight: 700 }}>Amount QAR (blank = rate)</span><input className="input num" type="number" min="0" step="50" value={f.amount} onChange={set('amount')} /></label>
        {err && <div className="notice error">{err}</div>}
        <div className="actions" style={{ justifyContent: 'flex-end' }}><button className="btn sm" onClick={onClose}>Cancel</button><button className="btn sm primary" disabled={saving} onClick={save}>{saving ? 'Adding…' : 'Add staff'}</button></div>
      </div>
    </div>
  )
}
