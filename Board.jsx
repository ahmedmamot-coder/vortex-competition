import { useEffect, useMemo, useState } from 'react'
import logoH from './logo-competition.svg'
import { useMeet } from './useMeet.js'
import { usePeople } from './photos.jsx'

// Full-screen call room display. Shows the heat most recently called (1st / 2nd / final),
// otherwise the next heat to be called. Updates live.
export default function Board() {
  const byHeat = new URLSearchParams(window.location.search).get('view') === 'heat'
  return byHeat ? <HeatBoard /> : <EventBoard />
}

// Call room screen by event: every heat of the event being called, on one screen.
// When an event has more heats than fit, the screen pages through them every 10 seconds.
const PER_PAGE = 8
function EventBoard() {
  const { meet, order, runIdx, entries, loading, laneStart, apps } = useMeet()
  const people = usePeople(apps, meet?.id)
  const [page, setPage] = useState(0)

  const ev = useMemo(() => {
    const after = order.slice(Math.max(runIdx + 1, 0))
    const calling = after.filter((h) => h.call_stage >= 1 && h.call_stage <= 3)
      .sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at))[0]
    const pick = calling || after.find((h) => h.call_stage === 0)
    if (!pick) return null
    const heats = after.filter((h) => h.event_no === pick.event_no && h.event_name === pick.event_name)
    return { event_no: pick.event_no, event_name: pick.event_name, heats, total: pick.heat_total, stage: calling ? calling.call_stage : 0 }
  }, [order, runIdx])

  const pages = ev ? Math.max(1, Math.ceil(ev.heats.length / PER_PAGE)) : 1
  useEffect(() => { setPage(0) }, [ev?.event_no, ev?.event_name])
  useEffect(() => {
    if (pages < 2) return
    const t = setInterval(() => setPage((p) => (p + 1) % pages), 10000)
    return () => clearInterval(t)
  }, [pages])

  const racing = runIdx >= 0 ? order[runIdx] : null
  const lastIdx = ev ? order.findIndex((h) => h.id === ev.heats[ev.heats.length - 1].id) : -1
  const nextEv = order.slice(lastIdx + 1).find((h) => h.event_no !== ev?.event_no)
  const stage = ev?.stage || 0
  const stageLabel = ['Upcoming', '1st call', '2nd call', 'Final call'][stage] || ''
  const stageBg = stage === 3 ? '#b4461a' : stage === 0 ? '#4a4f6e' : '#1f23c9'
  const shownHeats = ev ? ev.heats.slice(page * PER_PAGE, page * PER_PAGE + PER_PAGE) : []
  const n = meet?.lanes || 8

  return (
    <div className="board vx-page">
      <div className="board-head">
        <img src={logoH} alt="Vortex International Championships 2026" />
        <div style={{ textAlign: 'right' }}>
          <div className="eyebrow" style={{ fontSize: 'clamp(14px, 1.3vw, 22px)' }}>Call room</div>
          <div className="muted" style={{ fontSize: 'clamp(13px, 1.1vw, 20px)', fontWeight: 600 }}>{meet?.name}</div>
        </div>
      </div>

      {loading ? <div className="empty">Loading…</div> : !ev ? (
        <div className="empty" style={{ flex: 1, fontSize: 28 }}>No events waiting to be called.</div>
      ) : (
        <>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 24, flexWrap: 'wrap', borderBottom: '2px solid var(--line)', paddingBottom: '1.2vh' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div className="board-title" style={{ fontSize: 'clamp(26px, 6vh, 72px)' }}>Event {ev.event_no} · all heats</div>
              <div className="board-sub">{ev.event_name} · {ev.heats.length} heat{ev.heats.length === 1 ? '' : 's'}{pages > 1 ? ` · page ${page + 1} of ${pages}` : ''}</div>
            </div>
            <div className="board-stage" style={{ background: stageBg, fontSize: 'clamp(20px, 4.4vh, 48px)', padding: '1.2vh 2vw' }}>{stageLabel.toUpperCase()}</div>
          </div>

          <div className="board-heats">
            {shownHeats.map((h) => {
              const byLane = new Map(entries.filter((e) => e.heat_id === h.id).map((e) => [e.lane, e]))
              const lanes = Array.from({ length: n }, (_, i) => byLane.get(i + laneStart)).filter(Boolean)
              return (
                <div key={h.id} className="board-heat">
                  <div className="board-heat-h">Heat {h.heat_no}<span>of {h.heat_total}</span></div>
                  {lanes.map((l) => {
                    const ph = people.photoForEntry(l)
                    return (
                      <div key={l.id} className="board-heat-row" style={{ opacity: l.scratched || l.absent ? 0.4 : 1 }}>
                        <span className="board-heat-lane">{l.lane}</span>
                        {ph ? <img src={ph} alt="" /> : <i />}
                        <span className="nm">{l.swimmer_name}</span>
                        <span className="cl">{l.scratched ? 'SCR' : l.club}</span>
                      </div>
                    )
                  })}
                </div>
              )
            })}
          </div>
        </>
      )}

      {meet?.sponsor_banner && <img className="sponsors" src={meet.sponsor_banner} alt="Meet sponsors" style={{ maxHeight: '6vh', maxWidth: '100%', objectFit: 'contain', alignSelf: 'center', flex: 'none' }} />}

      <div className="board-foot" style={{ padding: '1vh 1.6vw', fontSize: 'clamp(14px, 2vh, 26px)', flex: 'none' }}>
        <span><strong>Now racing:</strong> {racing ? `Event ${racing.event_no} · Heat ${racing.heat_no} — ${racing.event_name}` : 'Not started'}</span>
        <span><strong>Next event:</strong> {nextEv ? `Event ${nextEv.event_no} · ${nextEv.event_name}` : '—'}</span>
      </div>
    </div>
  )
}

function HeatBoard() {
  const { meet, order, runIdx, entries, loading, laneStart, apps } = useMeet()
  const people = usePeople(apps, meet?.id)

  const shown = useMemo(() => {
    const after = order.slice(Math.max(runIdx + 1, 0))
    const calling = after.filter((h) => h.call_stage >= 1 && h.call_stage <= 3)
      .sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at))[0]
    return calling || after.find((h) => h.call_stage === 0) || null
  }, [order, runIdx])

  const lanes = useMemo(() => {
    if (!shown) return []
    const n = meet?.lanes || 8
    const byLane = new Map(entries.filter((e) => e.heat_id === shown.id).map((e) => [e.lane, e]))
    return Array.from({ length: n }, (_, i) => byLane.get(i + laneStart) || { lane: i + laneStart, empty: true })
  }, [shown, entries, meet, laneStart])

  const racing = runIdx >= 0 ? order[runIdx] : null
  const shownIdx = shown ? order.findIndex((h) => h.id === shown.id) : -1
  const nextToCall = order.slice(shownIdx + 1).find((h) => h.call_stage === 0)
  const stage = shown?.call_stage || 0
  const stageLabel = ['Upcoming', '1st call', '2nd call', 'Final call'][stage] || ''
  const stageBg = stage === 3 ? '#b4461a' : stage === 0 ? '#4a4f6e' : '#1f23c9'

  return (
    <div className="board vx-page">
      <div className="board-head">
        <img src={logoH} alt="Vortex International Championships 2026" />
        <div style={{ textAlign: 'right' }}>
          <div className="eyebrow" style={{ fontSize: 'clamp(14px, 1.3vw, 22px)' }}>Call room</div>
          <div className="muted" style={{ fontSize: 'clamp(13px, 1.1vw, 20px)', fontWeight: 600 }}>{meet?.name}</div>
        </div>
      </div>

      {loading ? <div className="empty">Loading…</div> : !shown ? (
        <div className="empty" style={{ flex: 1, fontSize: 28 }}>No heats waiting to be called.</div>
      ) : (
        <>
          <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 24, flexWrap: 'wrap', borderBottom: '2px solid var(--line)', paddingBottom: '1.6vw' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="board-title">Event {shown.event_no} · Heat {shown.heat_no}</div>
              <div className="board-sub">{shown.event_name} · Heat {shown.heat_no} of {shown.heat_total}</div>
            </div>
            <div className="board-stage" style={{ background: stageBg }}>{stageLabel.toUpperCase()}</div>
          </div>

          <div className="board-lanes" style={{ '--rows': Math.ceil(lanes.length / 2) }}>
            {lanes.map((l) => (
              <div key={l.lane} className="board-lane" style={{ opacity: l.empty || l.scratched ? 0.45 : 1 }}>
                <span className="lane">{l.lane}</span>
                {!l.empty && people.photoForEntry(l) && <img src={people.photoForEntry(l)} alt="" className="board-photo" />}
                <span style={{ fontWeight: 700, flex: 1, minWidth: 0 }}>{l.empty ? '—' : l.swimmer_name}</span>
                <span className="muted" style={{ fontSize: '0.75em' }}>{l.empty ? '' : l.scratched ? 'Scratched' : l.club}</span>
              </div>
            ))}
          </div>
        </>
      )}

      {meet?.sponsor_banner && <img className="sponsors" src={meet.sponsor_banner} alt="Meet sponsors" style={{ maxHeight: '9vh', maxWidth: '100%', objectFit: 'contain', alignSelf: 'center' }} />}

      <div className="board-foot">
        <span><strong>Now racing:</strong> {racing ? `Event ${racing.event_no} · Heat ${racing.heat_no} — ${racing.event_name}` : 'Not started'}</span>
        <span><strong>Next to call:</strong> {nextToCall ? `Event ${nextToCall.event_no} · Heat ${nextToCall.heat_no}` : '—'}</span>
      </div>
    </div>
  )
}
