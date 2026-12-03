import { useEffect, useMemo, useState } from 'react'
import { supabase } from './supabase.js'
import { STAGES, announceText, heatCode, statusFor, spokenEventName } from './lib.js'
import { Avatar } from './photos.jsx'

export default function CallRoom(props) {
  const [view, setView] = useState(() => { try { return localStorage.getItem('vc-call-view') || 'event' } catch { return 'event' } })
  const pickView = (v) => { setView(v); try { localStorage.setItem('vc-call-view', v) } catch { /* ignore */ } }
  const toggle = (
    <nav className="tabs" aria-label="Call by" style={{ alignSelf: 'flex-start' }}>
      <button aria-pressed={view === 'event'} onClick={() => pickView('event')}>Call by event</button>
      <button aria-pressed={view === 'heat'} onClick={() => pickView('heat')}>Call by heat</button>
    </nav>
  )
  if (!props.data.order.length) return <HeatCallRoom {...props} />
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {toggle}
      {view === 'event' ? <EventCallRoom {...props} /> : <HeatCallRoom {...props} />}
    </div>
  )
}

function HeatCallRoom({ data, people, onGoSetup }) {
  const { order, runIdx, entries, meet, laneStart } = data
  const [selId, setSelId] = useState(null)

  // Default selection: first heat after the one racing that is not yet released.
  useEffect(() => {
    if (selId && order.some((h) => h.id === selId)) return
    const start = Math.max(runIdx + 1, 0)
    const h = order.slice(start).find((x) => x.call_stage < 4) || order[start] || order[0]
    if (h) setSelId(h.id)
  }, [order, runIdx, selId])

  const selIdx = order.findIndex((h) => h.id === selId)
  const sel = order[selIdx]
  const lanes = useMemo(() => {
    if (!sel) return []
    const n = meet?.lanes || 8
    const byLane = new Map(entries.filter((e) => e.heat_id === sel.id).map((e) => [e.lane, e]))
    const out = []
    for (let l = laneStart; l < laneStart + n; l++) out.push(byLane.get(l) || { lane: l, empty: true })
    return out
  }, [sel, entries, meet, laneStart])

  const [autoTv, setAutoTv] = useState(() => { try { return localStorage.getItem('vc-auto-tv') !== '0' } catch { return true } })
  const [custom, setCustom] = useState('')
  const [tvNote, setTvNote] = useState('')

  if (!order.length) {
    return (
      <div className="card empty">
        <h2 style={{ fontSize: 20, marginBottom: 8, color: 'var(--navy)' }}>No heats yet</h2>
        <p>Add events and import the heat sheet in Meet Setup to start running the call room.</p>
        <button className="btn primary" onClick={onGoSetup}>Go to Meet Setup</button>
        <div style={{ marginTop: 20, textAlign: 'left' }}><PhoneAlertTest meet={meet} /></div>
      </div>
    )
  }

  const stage = sel?.call_stage || 0
  const active = lanes.filter((l) => !l.empty && !l.scratched)
  const checked = active.filter((l) => l.checked_in).length
  const scratched = lanes.filter((l) => !l.empty && l.scratched).length

  async function setStage(h, s) {
    const updated_at = new Date().toISOString()
    data.setHeats((hs) => hs.map((x) => (x.id === h.id ? { ...x, call_stage: s, updated_at } : x)))
    await supabase.from('vc_heats').update({ call_stage: s, updated_at }).eq('id', h.id)
    if (autoTv && s >= 1 && s <= 3) announce(h, s)
    // Phone alerts to the swimmers in this heat who turned them on.
    if (s >= 1 && s <= 3) {
      supabase.functions.invoke('vc-push', { body: { action: 'call', heat_id: h.id, stage: s } }).then(({ data: r, error }) => {
        if (error) setTvNote(`Phone alerts could not be sent: ${error.message}`)
        else if (r?.phones) setTvNote(`Phone alerts: ${['', 'First Call', 'Second Call', 'In Call'][s]} sent to ${r.sent} of ${r.phones} phones (${heatCode(h)}).`)
      })
    }
  }

  // ---- Spectator TV voice-over ----
  function toggleAutoTv(v) { setAutoTv(v); try { localStorage.setItem('vc-auto-tv', v ? '1' : '0') } catch { /* ignore */ } }
  async function announce(h, s) {
    const { error } = await supabase.from('vc_announcements').insert({ meet_id: meet.id, heat_id: h.id, stage: s })
    setTvNote(error ? `TV announcement failed: ${error.message}` : `Announced on the spectator TV: ${['', '1st', '2nd', 'final'][s]} call, ${heatCode(h)}`)
  }
  async function announceCustom(e) {
    e.preventDefault()
    const message = custom.trim()
    if (!message) return
    const { error } = await supabase.from('vc_announcements').insert({ meet_id: meet.id, message: message.slice(0, 400) })
    setTvNote(error ? `TV announcement failed: ${error.message}` : 'Custom announcement sent to the spectator TV.')
    if (!error) setCustom('')
  }
  async function patchEntry(e, patch) {
    data.setEntries((es) => es.map((x) => (x.id === e.id ? { ...x, ...patch } : x)))
    await supabase.from('vc_entries').update(patch).eq('id', e.id)
  }
  async function checkAll() {
    const ids = active.filter((l) => !l.checked_in && !l.absent).map((l) => l.id)
    if (!ids.length) return
    data.setEntries((es) => es.map((x) => (ids.includes(x.id) ? { ...x, checked_in: true } : x)))
    await supabase.from('vc_entries').update({ checked_in: true }).in('id', ids)
  }
  function primary() {
    if (stage < 4) setStage(sel, stage + 1)
    else if (order[selIdx + 1]) setSelId(order[selIdx + 1].id)
  }
  const btnLabel = ['Make 1st call', 'Make 2nd call', 'Make final call', 'Release to blocks', 'Go to next heat'][stage]
  const selStatus = selIdx < runIdx ? 'Completed' : selIdx === runIdx ? 'Racing now' : STAGES[stage]

  return (
    <section className="split" aria-label="Call room">
      <div className="side list">
        <div className="list-head">
          <h2 style={{ fontSize: 17 }}>Heat order</h2>
          <span className="small muted">{order.length} heats</span>
        </div>
        <div className="list-scroll">
          {order.map((h, i) => {
            const st = statusFor(i, runIdx, h.call_stage)
            return (
              <button key={h.id} className={`qrow ${h.id === selId ? 'sel' : ''}`} onClick={() => setSelId(h.id)}>
                <span className="code">{heatCode(h)}</span>
                <span className="nm">{h.event_name}</span>
                <span className={`chip ${st.cls}`}>{st.label}</span>
              </button>
            )
          })}
        </div>
      </div>

      {sel && (
        <div className="main">
          <div className="card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 18 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div className="eyebrow blue">Call room · {selStatus}</div>
                <h2 style={{ fontSize: 28 }}>Event {sel.event_no} · Heat {sel.heat_no} of {sel.heat_total}</h2>
                <div style={{ color: 'var(--ink-2)' }}>{sel.event_name}</div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn" aria-label="Previous heat" disabled={selIdx <= 0} onClick={() => setSelId(order[selIdx - 1].id)}>
                  <Chevron dir="left" />
                </button>
                <button className="btn" aria-label="Next heat" disabled={selIdx >= order.length - 1} onClick={() => setSelId(order[selIdx + 1].id)}>
                  <Chevron dir="right" />
                </button>
              </div>
            </div>

            <ol className="stages" aria-label="Call stages">
              {STAGES.map((n, i) => (
                <li key={n} className={`${i <= stage ? 'on' : ''} ${i === 3 && stage === 3 ? 'final' : ''}`}>
                  <span className="b" />{n}
                </li>
              ))}
            </ol>

            <div className="announce">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#1f23c9" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none', marginTop: 2 }}><path d="M11 5L6 9H2v6h4l5 4V5z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M19 5a10 10 0 0 1 0 14" /></svg>
              <div>
                <div className="eyebrow blue" style={{ fontSize: 11 }}>Announcer script</div>
                <div style={{ fontWeight: 600 }}>{announceText(sel, stage)}</div>
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
              <button className="btn primary" style={{ minHeight: 48 }} onClick={primary} disabled={stage === 4 && selIdx >= order.length - 1}>{btnLabel}</button>
              <button className="btn" onClick={checkAll}>Check in all present</button>
              <button className="btn" onClick={() => setStage(sel, 0)}>Reset heat</button>
              <button className="btn" disabled={stage < 1 || stage > 3} onClick={() => announce(sel, stage)} title="Read this call out again on the spectator TV">Announce again on TV</button>
              <span style={{ marginLeft: 'auto', fontWeight: 700 }}>
                {checked} / {active.length} checked in <span className="muted" style={{ fontWeight: 500 }}>· {scratched} scratched</span>
              </span>
            </div>

            <div style={{ borderTop: '1px solid var(--line)', paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <span className="eyebrow blue" style={{ fontSize: 11 }}>Spectator TV</span>
                <label className="small" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input type="checkbox" checked={autoTv} onChange={(e) => toggleAutoTv(e.target.checked)} /> Read each call out loud on the TV automatically
                </label>
                {meet?.display_key && <a className="small" href={`/tv?key=${meet.display_key}`} target="_blank" rel="noreferrer" style={{ marginLeft: 'auto' }}>Open TV screen</a>}
              </div>
              <form onSubmit={announceCustom} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input className="input" style={{ flex: '1 1 280px', width: 'auto', minHeight: 40 }} maxLength={400} placeholder="Custom announcement, e.g. All Event 12 swimmers to the call room (English or Arabic)" aria-label="Custom TV announcement" value={custom} onChange={(e) => setCustom(e.target.value)} />
                <button className="btn sm dark" style={{ minHeight: 40 }} disabled={!custom.trim()}>Announce</button>
              </form>
              {tvNote && <div className="small muted" role="status">{tvNote}</div>}
              <PhoneAlertTest meet={meet} />
            </div>
          </div>

          <div className="table">
            <table>
              <thead>
                <tr><th style={{ width: 70 }}>Lane</th><th>Swimmer</th><th>Club</th><th>Seed</th><th>Status</th><th style={{ textAlign: 'right', minWidth: 250 }}>Action</th></tr>
              </thead>
              <tbody>
                {lanes.map((l) => (
                  <LaneRow key={l.empty ? `e${l.lane}` : l.id} l={l} photo={people?.photoForEntry(l)} heat={sel} lanes={lanes} data={data} onToggleCheck={() => patchEntry(l, l.checked_in ? { checked_in: false } : { checked_in: true, absent: false })} onToggleScratch={() => patchEntry(l, { scratched: !l.scratched, checked_in: false })} />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  )
}

// One lane of the selected heat: shows the swimmer, or lets the organizer add / edit / remove one.
function LaneRow({ l, photo, heat, lanes, data, onToggleCheck, onToggleScratch }) {
  const [editing, setEditing] = useState(false)
  const [f, setF] = useState({ swimmer_name: '', club: '', seed_time: '', lane: l.lane })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  function start() {
    setF({ swimmer_name: l.swimmer_name || '', club: l.club || '', seed_time: l.seed_time || '', lane: l.lane })
    setErr(''); setEditing(true)
  }
  async function save(e) {
    e.preventDefault()
    const name = f.swimmer_name.trim()
    if (!name) return setErr('Enter the swimmer name.')
    const lane = parseInt(f.lane, 10)
    const taken = lanes.find((x) => !x.empty && x.lane === lane && x.id !== l.id)
    if (Number.isNaN(lane)) return setErr('Choose a lane.')
    if (taken) return setErr(`Lane ${lane} already has ${taken.swimmer_name}.`)
    setBusy(true)
    const row = { swimmer_name: name.slice(0, 200), club: f.club.trim() || null, seed_time: f.seed_time.trim() || null, lane }
    const { error } = l.empty
      ? await supabase.from('vc_entries').insert({ ...row, heat_id: heat.id })
      : await supabase.from('vc_entries').update(row).eq('id', l.id)
    setBusy(false)
    if (error) return setErr(error.message)
    setEditing(false)
    data.reload()
  }
  async function remove() {
    if (!window.confirm(`Remove ${l.swimmer_name} from lane ${l.lane}?`)) return
    const { error } = await supabase.from('vc_entries').delete().eq('id', l.id)
    if (error) return setErr(error.message)
    setEditing(false)
    data.reload()
  }

  if (editing) {
    return (
      <tr>
        <td><span className="lane">{l.lane}</span></td>
        <td colSpan={5}>
          <form onSubmit={save} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <input className="input" style={{ flex: '2 1 200px', width: 'auto', minHeight: 38 }} placeholder="Swimmer name (Last, First)" aria-label="Swimmer name" value={f.swimmer_name} onChange={(e) => setF({ ...f, swimmer_name: e.target.value })} autoFocus />
            <input className="input" style={{ flex: '1 1 110px', width: 'auto', minHeight: 38 }} placeholder="Club" aria-label="Club" value={f.club} onChange={(e) => setF({ ...f, club: e.target.value })} />
            <input className="input num" style={{ flex: '0 1 110px', width: 'auto', minHeight: 38 }} placeholder="Seed e.g. 1:05.32" aria-label="Seed time" value={f.seed_time} onChange={(e) => setF({ ...f, seed_time: e.target.value })} />
            {!l.empty && (
              <select className="input" style={{ width: 'auto', minHeight: 38 }} aria-label="Lane" value={f.lane} onChange={(e) => setF({ ...f, lane: e.target.value })}>
                {lanes.map((x) => <option key={x.lane} value={x.lane}>Lane {x.lane}</option>)}
              </select>
            )}
            <button className="btn sm primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
            <button type="button" className="btn sm" onClick={() => setEditing(false)}>Cancel</button>
            {!l.empty && <button type="button" className="btn sm danger" onClick={remove}>Remove swimmer</button>}
            {err && <span className="err-text" style={{ flexBasis: '100%' }}>{err}</span>}
          </form>
        </td>
      </tr>
    )
  }

  if (l.empty) {
    return (
      <tr>
        <td><span className="lane">{l.lane}</span></td>
        <td colSpan={4} className="muted small">Empty lane</td>
        <td><div className="actions"><button className="btn sm" onClick={start}>Add swimmer</button></div></td>
      </tr>
    )
  }

  return (
    <tr className={l.scratched ? 'scratched' : ''}>
      <td><span className="lane">{l.lane}</span></td>
      <td style={{ fontWeight: 700 }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}><Avatar src={photo} name={l.swimmer_name} size={30} radius={6} />{l.swimmer_name}</span></td>
      <td className="small" style={{ color: 'var(--ink-2)' }}>{l.club}</td>
      <td className="num" style={{ fontWeight: 600 }}>{l.seed_time || 'NT'}</td>
      <td>
        <span className={`chip ${l.scratched ? 'grey' : l.checked_in ? 'ok' : l.absent ? 'danger' : 'warn'}`} style={l.absent && !l.scratched && !l.checked_in ? { background: '#fde2e2', color: 'var(--danger)' } : undefined}>{l.scratched ? 'Scratched' : l.checked_in ? 'Present' : l.absent ? 'Absent' : 'Not in'}</span>
      </td>
      <td>
        <div className="actions">
          <button className={`btn sm ${l.checked_in ? 'dark' : ''}`} disabled={l.scratched} onClick={onToggleCheck}>{l.checked_in ? 'Present' : 'Check in'}</button>
          <button className="btn sm" onClick={onToggleScratch}>{l.scratched ? 'Restore' : 'Scratch'}</button>
          <button className="btn sm" onClick={start} aria-label={`Edit lane ${l.lane}`}>Edit</button>
        </div>
      </td>
    </tr>
  )
}

function Chevron({ dir }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={dir === 'left' ? 'M15 18l-6-6 6-6' : 'M9 18l6-6-6-6'} />
    </svg>
  )
}

// Practice phone alerts without a heat sheet: send First / Second / In Call to one
// swimmer whose phone has alerts turned on (from the QR code on their pass).
function PhoneAlertTest({ meet }) {
  const [list, setList] = useState(null)
  const [sid, setSid] = useState('')
  const [busy, setBusy] = useState(0)
  const [note, setNote] = useState('')
  async function load() {
    const { data: subs } = await supabase.from('vc_push_subscriptions').select('swimmer_id')
    const ids = [...new Set((subs || []).map((x) => x.swimmer_id))]
    if (!ids.length) { setList([]); return }
    const { data: sw } = await supabase.from('vc_swimmers').select('id, full_name, club').in('id', ids).eq('meet_id', meet?.id)
    const n = {}; (subs || []).forEach((x) => { n[x.swimmer_id] = (n[x.swimmer_id] || 0) + 1 })
    setList((sw || []).map((x) => ({ ...x, phones: n[x.id] })).sort((a, b) => a.full_name.localeCompare(b.full_name)))
  }
  useEffect(() => { if (meet?.id) load() }, [meet?.id])
  async function send(stage) {
    if (!sid) return setNote('Choose a swimmer first.')
    setBusy(stage); setNote('')
    const { data: r, error } = await supabase.functions.invoke('vc-push', { body: { action: 'test_call', swimmer_id: sid, stage } })
    setBusy(0)
    setNote(error ? `Could not send: ${error.message}` : `Test ${['', 'First Call', 'Second Call', 'In Call'][stage]} sent to ${r.sent} of ${r.phones} phone${r.phones === 1 ? '' : 's'}.`)
  }
  return (
    <details className="small" style={{ border: '1.5px solid #c9cdf5', borderRadius: 12, padding: '10px 12px' }} onToggle={(e) => { if (e.currentTarget.open) load() }}>
      <summary style={{ cursor: 'pointer', fontWeight: 800, color: 'var(--navy)' }}>Test phone alerts (no heat sheet needed)</summary>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
        <div className="muted">1. On your phone, scan a swimmer’s pass QR code and tap “Turn on alerts”. 2. Press Refresh, choose that swimmer, and send a call.</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <select className="input" style={{ width: 'auto', minWidth: 260, minHeight: 38 }} value={sid} onChange={(e) => setSid(e.target.value)} aria-label="Swimmer with alerts on">
            <option value="">{list === null ? 'Loading…' : list.length ? 'Choose a swimmer with alerts on' : 'No phones have turned on alerts yet'}</option>
            {(list || []).map((x) => <option key={x.id} value={x.id}>{x.full_name} · {x.club} · {x.phones} phone{x.phones === 1 ? '' : 's'}</option>)}
          </select>
          <button type="button" className="btn sm" onClick={load}>Refresh</button>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {[1, 2, 3].map((st) => (
            <button key={st} type="button" className={`btn sm ${st === 3 ? 'danger' : 'primary'}`} disabled={!!busy || !sid} onClick={() => send(st)}>
              {busy === st ? 'Sending…' : ['', 'Send First Call', 'Send Second Call', 'Send In Call'][st]}
            </button>
          ))}
        </div>
        {note && <div role="status" style={{ fontWeight: 700 }}>{note}</div>}
      </div>
    </details>
  )
}

// ---------- Call by event: every heat of one event is called together ----------
function EventCallRoom({ data, people }) {
  const { order, runIdx, entries, meet, laneStart } = data
  const events = useMemo(() => {
    const m = new Map()
    order.forEach((h, i) => {
      const k = `${h.event_no}|${h.event_name}`
      if (!m.has(k)) m.set(k, { key: k, event_no: h.event_no, event_name: h.event_name, heats: [], first: i })
      m.get(k).heats.push({ ...h, idx: i })
    })
    return [...m.values()]
  }, [order])
  const [selKey, setSelKey] = useState(null)
  const [autoTv] = useState(() => { try { return localStorage.getItem('vc-auto-tv') !== '0' } catch { return true } })
  const [note, setNote] = useState('')

  useEffect(() => {
    if (selKey && events.some((e) => e.key === selKey)) return
    const e = events.find((x) => x.heats.some((h) => h.idx > runIdx && h.call_stage < 4)) || events[0]
    if (e) setSelKey(e.key)
  }, [events, runIdx, selKey])

  const ei = events.findIndex((e) => e.key === selKey)
  const ev = events[ei]
  if (!ev) return null
  const stage = Math.min(...ev.heats.map((h) => h.call_stage || 0))
  const ids = new Set(ev.heats.map((h) => h.id))
  const evEntries = entries.filter((e) => ids.has(e.heat_id))
  const active = evEntries.filter((e) => !e.scratched)
  const present = active.filter((e) => e.checked_in).length
  const absent = active.filter((e) => e.absent).length
  const lanesFor = (h) => {
    const n = meet?.lanes || 8
    const byLane = new Map(evEntries.filter((e) => e.heat_id === h.id).map((e) => [e.lane, e]))
    const out = []
    for (let l = laneStart; l < laneStart + n; l++) out.push(byLane.get(l) || { lane: l, empty: true })
    return out
  }
  const evStatus = (e) => {
    const st = Math.min(...e.heats.map((h) => h.call_stage || 0))
    const last = e.heats[e.heats.length - 1].idx
    if (last <= runIdx) return { label: 'Completed', cls: 'grey' }
    if (e.heats.some((h) => h.idx === runIdx)) return { label: 'Racing', cls: 'ok' }
    return { label: STAGES[st], cls: st === 0 ? 'warn' : st >= 3 ? 'ok' : 'info' }
  }

  async function setStage(s) {
    const updated_at = new Date().toISOString()
    const hids = ev.heats.map((h) => h.id)
    data.setHeats((hs) => hs.map((x) => (hids.includes(x.id) ? { ...x, call_stage: s, updated_at } : x)))
    const { error } = await supabase.from('vc_heats').update({ call_stage: s, updated_at }).in('id', hids)
    if (error) { setNote(`Could not save: ${error.message}`); return }
    if (s >= 1 && s <= 3) {
      const word = ['', 'First call', 'Second call', 'Final call'][s]
      const wordAr = ['', 'النداء الأول', 'النداء الثاني', 'النداء الأخير'][s]
      const n = ev.heats.length
      if (autoTv) {
        const en = `${word}. Event ${ev.event_no}, ${spokenEventName(ev.event_name)}, all ${n} heat${n === 1 ? '' : 's'}. Swimmers, ${s === 3 ? 'report to the call room now' : 'please go to the call room'}.`
        const ar = `${wordAr}. السباق رقم ${ev.event_no}، جميع التصفيات. ${s === 3 ? 'على السباحين التوجه إلى غرفة النداء الآن.' : 'يرجى من السباحين التوجه إلى غرفة النداء.'}`
        await supabase.from('vc_announcements').insert({ meet_id: meet.id, message: en })
        await supabase.from('vc_announcements').insert({ meet_id: meet.id, message: ar })
      }
      let sent = 0, phones = 0
      await Promise.all(ev.heats.map((h) => supabase.functions.invoke('vc-push', { body: { action: 'call', heat_id: h.id, stage: s } })
        .then(({ data: r }) => { sent += r?.sent || 0; phones += r?.phones || 0 })))
      setNote(`${word} made for all ${n} heats of Event ${ev.event_no}${autoTv ? ' · announced on the TV' : ''}${phones ? ` · phone alerts ${sent} of ${phones}` : ''}.`)
    } else setNote(s === 4 ? `Event ${ev.event_no} released to the blocks.` : `Event ${ev.event_no} reset.`)
  }
  async function checkAll() {
    const idsIn = active.filter((l) => !l.checked_in && !l.absent).map((l) => l.id)
    if (!idsIn.length) return
    data.setEntries((es) => es.map((x) => (idsIn.includes(x.id) ? { ...x, checked_in: true } : x)))
    await supabase.from('vc_entries').update({ checked_in: true }).in('id', idsIn)
  }
  async function patchEntry(e, patch) {
    data.setEntries((es) => es.map((x) => (x.id === e.id ? { ...x, ...patch } : x)))
    await supabase.from('vc_entries').update(patch).eq('id', e.id)
  }
  const go = (i) => { if (events[i]) { setSelKey(events[i].key); setNote(''); window.scrollTo({ top: 0, behavior: 'smooth' }) } }
  const btnLabel = ['Make 1st call', 'Make 2nd call', 'Make final call', 'Release to blocks', 'Go to next event'][stage]
  function primary() { if (stage < 4) setStage(stage + 1); else go(ei + 1) }

  return (
    <section className="split" aria-label="Call room by event">
      <div className="side list">
        <div className="list-head">
          <h2 style={{ fontSize: 17 }}>Event order</h2>
          <span className="small muted">{events.length} events</span>
        </div>
        <div className="list-scroll">
          {events.map((e) => {
            const st = evStatus(e)
            return (
              <button key={e.key} className={`qrow ${e.key === selKey ? 'sel' : ''}`} onClick={() => { setSelKey(e.key); setNote('') }}>
                <span className="code">E{e.event_no}</span>
                <span className="nm">{e.event_name} <span className="muted small">· {e.heats.length} heat{e.heats.length === 1 ? '' : 's'}</span></span>
                <span className={`chip ${st.cls}`}>{st.label}</span>
              </button>
            )
          })}
        </div>
      </div>

      <div className="main">
        <div className="card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div className="eyebrow blue">Call room · by event · {evStatus(ev).label}</div>
              <h2 style={{ fontSize: 28 }}>Event {ev.event_no} · all {ev.heats.length} heat{ev.heats.length === 1 ? '' : 's'}</h2>
              <div style={{ color: 'var(--ink-2)' }}>{ev.event_name}</div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn" aria-label="Previous event" disabled={ei <= 0} onClick={() => go(ei - 1)}><Chevron dir="left" /></button>
              <button className="btn" aria-label="Next event" disabled={ei >= events.length - 1} onClick={() => go(ei + 1)}><Chevron dir="right" /></button>
            </div>
          </div>

          <ol className="stages" aria-label="Call stages">
            {STAGES.map((n, i) => (
              <li key={n} className={`${i <= stage ? 'on' : ''} ${i === 3 && stage === 3 ? 'final' : ''}`}><span className="b" />{n}</li>
            ))}
          </ol>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
            <button className="btn primary" style={{ minHeight: 48 }} onClick={primary} disabled={stage === 4 && ei >= events.length - 1}>{btnLabel}{stage < 4 ? ` · all ${ev.heats.length} heats` : ''}</button>
            <button className="btn" onClick={checkAll}>Check in all present</button>
            <button className="btn" onClick={() => setStage(0)}>Reset event</button>
            <span style={{ marginLeft: 'auto', fontWeight: 700 }}>
              {present} / {active.length} present <span className="muted" style={{ fontWeight: 500 }}>· {absent} absent · {evEntries.length - active.length} scratched</span>
            </span>
          </div>
          {note && <div className="small" role="status" style={{ fontWeight: 700, color: 'var(--navy)' }}>{note}</div>}
        </div>

        {ev.heats.map((h) => {
          const lanes = lanesFor(h)
          return (
            <div key={h.id} className="table">
              <table>
                <thead>
                  <tr><th colSpan={6} style={{ background: 'var(--soft)', color: 'var(--navy)', fontSize: 14 }}>Heat {h.heat_no} of {h.heat_total} <span className="muted" style={{ fontWeight: 600 }}>· {STAGES[h.call_stage || 0]}</span></th></tr>
                  <tr><th style={{ width: 70 }}>Lane</th><th>Swimmer</th><th>Club</th><th>Seed</th><th>Status</th><th style={{ textAlign: 'right', minWidth: 250 }}>Action</th></tr>
                </thead>
                <tbody>
                  {lanes.map((l) => (
                    <LaneRow key={l.empty ? `e${h.id}${l.lane}` : l.id} l={l} photo={people?.photoForEntry(l)} heat={h} lanes={lanes} data={data}
                      onToggleCheck={() => patchEntry(l, l.checked_in ? { checked_in: false } : { checked_in: true, absent: false })}
                      onToggleScratch={() => patchEntry(l, { scratched: !l.scratched, checked_in: false })} />
                  ))}
                </tbody>
              </table>
            </div>
          )
        })}
      </div>
    </section>
  )
}
