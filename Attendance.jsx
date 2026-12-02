import { useEffect, useMemo, useState } from 'react'
import logoH from './logo-competition.svg'
import { supabase } from './supabase.js'
import { heatCode } from './lib.js'
import { Avatar } from './photos.jsx'

// Call room attendance for the iPad: one heat at a time, big touch cards with
// the swimmer's photo. Present / Absent save at once and show on every screen.

export default function Attendance({ data, people }) {
  const [mode, setMode] = useState('take')
  return (
    <section className="att" aria-label="Attendance">
      <div className="att-head">
        <img src={logoH} alt="Vortex International Championships 2026" />
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow" style={{ color: '#a9b6f5' }}>Call room</div>
          <h2>Attendance</h2>
        </div>
        <nav className="att-tabs" aria-label="Attendance views">
          <button aria-pressed={mode === 'take'} onClick={() => setMode('take')}>Take attendance</button>
          <button aria-pressed={mode === 'absent'} onClick={() => setMode('absent')}>Absent list</button>
        </nav>
      </div>
      {mode === 'take' ? <TakeAttendance data={data} people={people} /> : <AbsentList data={data} people={people} />}
    </section>
  )
}

function TakeAttendance({ data, people }) {
  const { order, runIdx, entries, meet, laneStart } = data
  const [selId, setSelId] = useState(null)

  // Open on the first heat after the one racing that is still being called.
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

  if (!order.length) return <div className="card empty">No heats yet. Import the heat sheet in Meet Setup first.</div>
  if (!sel) return null

  const live = lanes.filter((l) => !l.empty && !l.scratched)
  const present = live.filter((l) => l.checked_in).length
  const absent = live.filter((l) => l.absent).length
  const unmarked = live.filter((l) => !l.checked_in && !l.absent)
  const scratched = lanes.filter((l) => !l.empty && l.scratched).length

  async function patch(ids, p) {
    data.setEntries((es) => es.map((x) => (ids.includes(x.id) ? { ...x, ...p } : x)))
    const { error } = await supabase.from('vc_entries').update(p).in('id', ids)
    if (error) { alert(`Could not save: ${error.message}`); data.reload() }
  }
  const mark = (l, state) => {
    if (state === 'present') patch([l.id], l.checked_in ? { checked_in: false } : { checked_in: true, absent: false })
    else patch([l.id], l.absent ? { absent: false } : { absent: true, checked_in: false })
  }
  function restAbsent() {
    if (!unmarked.length) return
    if (!window.confirm(`Mark ${unmarked.length} swimmer${unmarked.length === 1 ? '' : 's'} not marked as Absent?`)) return
    patch(unmarked.map((l) => l.id), { absent: true, checked_in: false })
  }
  const go = (i) => { if (order[i]) { setSelId(order[i].id); window.scrollTo({ top: 0, behavior: 'smooth' }) } }

  return (
    <>
      <div className="att-heat">
        <button className="att-nav" aria-label="Previous heat" disabled={selIdx <= 0} onClick={() => go(selIdx - 1)}>‹</button>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="eyebrow blue">{selIdx < runIdx ? 'Completed' : selIdx === runIdx ? 'Racing now' : heatCode(sel)}</div>
          <h3>Event {sel.event_no} · Heat {sel.heat_no} of {sel.heat_total}</h3>
          <div className="muted">{sel.event_name}</div>
        </div>
        <select className="input att-jump" aria-label="Go to heat" value={selId || ''} onChange={(e) => setSelId(e.target.value)}>
          {order.map((h) => <option key={h.id} value={h.id}>{heatCode(h)} · {h.event_name}</option>)}
        </select>
        <button className="att-nav" aria-label="Next heat" disabled={selIdx >= order.length - 1} onClick={() => go(selIdx + 1)}>›</button>
      </div>

      <div className="att-counts" role="status">
        <span className="att-pill p">✓ {present} Present</span>
        <span className="att-pill a">✕ {absent} Absent</span>
        <span className="att-pill n">{unmarked.length} Not marked</span>
        {scratched > 0 && <span className="att-pill s">{scratched} Scratched</span>}
      </div>

      <div className="att-grid">
        {lanes.map((l) => {
          if (l.empty) return <div key={`e${l.lane}`} className="att-card empty"><span className="att-lane">{l.lane}</span><span className="muted">Empty lane</span></div>
          const st = l.scratched ? 'scr' : l.checked_in ? 'present' : l.absent ? 'absent' : ''
          return (
            <div key={l.id} className={`att-card ${st}`}>
              <span className="att-lane">{l.lane}</span>
              <Avatar src={people?.photoForEntry(l)} name={l.swimmer_name} size={66} radius={12} />
              <div className="att-who">
                <div className="att-name">{l.swimmer_name}</div>
                <div className="att-club">{l.club || '—'} · {l.scratched ? 'Scratched' : l.seed_time || 'NT'}</div>
              </div>
              {!l.scratched && (
                <div className="att-btns">
                  <button className={`att-b ok ${l.checked_in ? 'on' : ''}`} aria-pressed={!!l.checked_in} onClick={() => mark(l, 'present')}>{l.checked_in ? '✓ Present' : 'Present'}</button>
                  <button className={`att-b no ${l.absent ? 'on' : ''}`} aria-pressed={!!l.absent} onClick={() => mark(l, 'absent')}>{l.absent ? '✕ Absent' : 'Absent'}</button>
                </div>
              )}
            </div>
          )
        })}
      </div>

      <div className="att-foot">
        <button className="att-big rest" disabled={!unmarked.length} onClick={restAbsent}>
          {unmarked.length ? `Mark the ${unmarked.length} not marked as Absent` : 'Everyone is marked'}
        </button>
        <button className="att-big next" disabled={selIdx >= order.length - 1} onClick={() => go(selIdx + 1)}>Next heat ›</button>
      </div>
    </>
  )
}

function AbsentList({ data, people }) {
  const { order, entries } = data
  const [club, setClub] = useState('')
  const heatPos = useMemo(() => new Map(order.map((h, i) => [h.id, i])), [order])
  const rows = useMemo(() => entries
    .filter((e) => e.absent && !e.scratched && heatPos.has(e.heat_id))
    .map((e) => ({ ...e, heat: order[heatPos.get(e.heat_id)] }))
    .sort((a, b) => heatPos.get(a.heat_id) - heatPos.get(b.heat_id) || a.lane - b.lane), [entries, order, heatPos])
  const clubs = [...new Set(rows.map((r) => r.club).filter(Boolean))].sort()
  const list = club ? rows.filter((r) => r.club === club) : rows
  const swimmers = new Set(list.map((r) => r.swimmer_name)).size

  function exportCsv() {
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const lines = [['Event', 'Event name', 'Heat', 'Lane', 'Swimmer', 'Club', 'Seed'].map(q).join(',')]
    list.forEach((r) => lines.push([r.heat.event_no, r.heat.event_name, r.heat.heat_no, r.lane, r.swimmer_name, r.club, r.seed_time].map(q).join(',')))
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\n')], { type: 'text/csv' }))
    a.download = `absent-swimmers${club ? `-${club}` : ''}.csv`
    a.click()
  }

  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <div style={{ fontWeight: 800, fontSize: 18 }}>{list.length} absent entr{list.length === 1 ? 'y' : 'ies'} · {swimmers} swimmer{swimmers === 1 ? '' : 's'}</div>
        <select className="input" style={{ width: 'auto', minHeight: 44, marginLeft: 'auto' }} aria-label="Filter by club" value={club} onChange={(e) => setClub(e.target.value)}>
          <option value="">All clubs</option>
          {clubs.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <button className="btn" onClick={() => window.print()} disabled={!list.length}>Print</button>
        <button className="btn primary" onClick={exportCsv} disabled={!list.length}>Export CSV</button>
      </div>
      {!list.length ? <div className="empty muted">No swimmers marked absent{club ? ` for ${club}` : ''}.</div> : (
        <div className="table">
          <table>
            <thead><tr><th>Heat</th><th>Event</th><th style={{ width: 60 }}>Lane</th><th>Swimmer</th><th>Club</th><th>Seed</th></tr></thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.id}>
                  <td style={{ fontWeight: 800, whiteSpace: 'nowrap' }}>{heatCode(r.heat)}</td>
                  <td className="small">{r.heat.event_name}</td>
                  <td><span className="lane">{r.lane}</span></td>
                  <td style={{ fontWeight: 700 }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}><Avatar src={people?.photoForEntry(r)} name={r.swimmer_name} size={30} radius={6} />{r.swimmer_name}</span></td>
                  <td className="small">{r.club}</td>
                  <td className="num">{r.seed_time || 'NT'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
