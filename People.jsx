import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from './supabase.js'
import { Avatar, logoToDataUrl, processPhoto, uploadPhoto } from './photos.jsx'
import Passes from './Passes.jsx'
import { PASS, passForPosition, usePassDesigns } from './passes.js'
import { readEntriesPdf } from './entries.js'
import { downloadClubMedia } from './mediazip.js'

const PALETTE = ['#121236', '#1F23C9', '#3A7BE0', '#0E7C66', '#7A3FC2', '#B4461A', '#A1185A', '#4A4F6E']
export const ATHLETE_COLOR = '#B4461A'

// People & photos database: staff and swimmers, badge printing and the marketing export.
export default function People({ data, people }) {
  const { apps, positions, meet, entries } = data
  const { swimmers, urls, swimmerFor } = people
  const [view, setView] = useState('staff')
  const passDesigns = usePassDesigns()
  const [clubFilter, setClubFilter] = useState('')
  const [clubs, setClubs] = useState([])
  const loadClubs = useCallback(async () => {
    if (!meet) return
    const { data: c } = await supabase.from('vc_clubs').select('*').eq('meet_id', meet.id)
    setClubs(c || [])
  }, [meet])
  useEffect(() => { loadClubs() }, [loadClubs])
  const clubName = useMemo(() => Object.fromEntries(clubs.map((c) => [c.code, c.full_name || c.code])), [clubs])
  // Clubs on the heat sheet (relay rows carry "TEAM · names" and are skipped).
  const clubStats = useMemo(() => {
    const m = {}
    entries.forEach((e) => {
      if (!e.club || e.club.includes('·')) return
      const c = (m[e.club] = m[e.club] || { code: e.club, names: new Set(), withPhoto: new Set(), swims: 0 })
      c.names.add(e.swimmer_name)
      c.swims++
      if (people.photoForEntry(e)) c.withPhoto.add(e.swimmer_name)
    })
    // Clubs set up before the heat sheet, and swimmers clubs registered themselves.
    const blank = (code) => ({ code, names: new Set(), withPhoto: new Set(), reg: [], swims: 0 })
    clubs.forEach((c) => { if (!m[c.code]) m[c.code] = blank(c.code) })
    // Swimmers marked "not in competition" stay in the database but are not counted.
    swimmers.forEach((sw) => { if (sw.club) { const c = (m[sw.club] = m[sw.club] || blank(sw.club)); c.reg = c.reg || []; c.out = c.out || 0; if (sw.competing === false) c.out++; else c.reg.push(sw) } })
    Object.values(m).forEach((c) => {
      // Before the heat sheet: count the club's own registrations.
      c.reg = c.reg || []
      c.out = c.out || 0
      c.total = c.names.size || c.reg.length
      // Individual entries: swims on the heat sheet, or the events imported from the club's entries PDF.
      c.entries = c.names.size ? c.swims : c.reg.reduce((n, x) => n + (Array.isArray(x.entries) ? x.entries.length : 0), 0)
      c.photos = c.names.size ? c.withPhoto.size : c.reg.filter((x) => x.photo_path).length
      // Boys / girls, from the registered swimmers (gender comes from the entries).
      c.male = c.reg.filter((x) => /^m/i.test(x.gender || '')).length
      c.female = c.reg.filter((x) => /^f/i.test(x.gender || '')).length
    })
    return Object.values(m).sort((a, b) => b.total - a.total || a.code.localeCompare(b.code))
  }, [entries, people, clubs, swimmers])
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(() => new Set())
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState('')
  const [copied, setCopied] = useState('')

  const groupColor = useMemo(() => {
    const m = {}
    let i = 0
    positions.forEach((p) => { if (!(p.group_name in m)) m[p.group_name] = PALETTE[i++ % PALETTE.length] })
    return m
  }, [positions])
  const posGroup = useMemo(() => Object.fromEntries(positions.map((p) => [p.name, p.group_name])), [positions])
  const posByName = useMemo(() => Object.fromEntries(positions.map((p) => [p.name, p])), [positions])

  // Heat-sheet entries per swimmer (auto-matched by name, or linked by hand).
  const entryNames = useMemo(() => [...new Set(entries.map((e) => e.swimmer_name).filter(Boolean))].sort(), [entries])
  const matches = useMemo(() => {
    const m = {}
    entries.forEach((e) => { const s = swimmerFor(e.swimmer_name); if (s) (m[s.id] = m[s.id] || []).push(e) })
    return m
  }, [entries, swimmerFor])

  const staffRows = useMemo(() => apps
    .filter((a) => (view === 'staff' ? a.status === 'approved' : a.status !== 'declined'))
    .map((a) => ({
      kind: 'staff', id: a.id, raw: a, name: a.full_name, photo_path: a.photo_path, photoUrl: urls[a.photo_path] || null,
      role: a.position, sub: posGroup[a.position] || 'Meet staff', color: groupColor[posGroup[a.position]] || '#1F23C9',
      marketing: a.marketing_consent, status: a.status, pass: passForPosition(posByName[a.position])
    })), [apps, view, urls, posGroup, groupColor, posByName])
  const swimmerRows = useMemo(() => swimmers.map((s) => ({
    kind: 'swimmer', id: s.id, raw: s, name: s.full_name, photo_path: s.photo_path, photoUrl: urls[s.photo_path] || null,
    role: 'Athlete', sub: [clubName[s.club] || s.club, s.birth_year].filter(Boolean).join(' · '), color: ATHLETE_COLOR, marketing: s.marketing_consent, out: s.competing === false, club: clubName[s.club] || s.club || '', pass: 'swimmer', qr: `${window.location.origin}/s/${s.id}`
  })), [swimmers, urls, clubName])

  const rows = (view === 'swimmers' ? swimmerRows : view === 'clubs' || view === 'passes' || view === 'coaches' ? [] : staffRows)
    .filter((r) => view !== 'swimmers' || !clubFilter || r.raw.club === clubFilter)
    .filter((r) => !q.trim() || `${r.name} ${r.role} ${r.sub}`.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => (a.out ? 1 : 0) - (b.out ? 1 : 0) || a.name.localeCompare(b.name))
  const chosen = rows.filter((r) => sel.has(r.id))
  const missing = rows.filter((r) => !r.photo_path).length

  function toggle(id) { setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n }) }
  function switchView(v) { setView(v); setSel(new Set()) }

  async function copy(path, which) {
    const url = `${window.location.origin}${path}`
    try { await navigator.clipboard.writeText(url) } catch { window.prompt('Copy this link', url) }
    setCopied(which); setTimeout(() => setCopied(''), 2000)
  }

  async function printBadges(override, label) {
    const list = override || (chosen.length ? chosen : rows)
    if (!list.length) return
    const noArt = [...new Set(list.map((p) => p.pass).filter((k) => k && k !== 'swimmer' && !passDesigns.designs[k]?.front))]
    if (noArt.length) {
      setNote(`Upload the pass designs first (People & Photos → Passes → Upload designs). Missing: ${noArt.map((k) => PASS[k]?.label || k).join(', ')}.`)
      return
    }
    setBusy('badges'); setNote('')
    try {
      const { badgesPdf } = await import('./pdfout.js')
      const doc = await badgesPdf({ people: list, meet, designs: passDesigns.designs, backs: true, onProgress: (n, t) => setNote(`Preparing photos ${n} / ${t}…`) })
      doc.save(`vortex-badges-${label || view}-${new Date().toISOString().slice(0, 10)}.pdf`)
      setNote(`Badges PDF downloaded: ${list.length} badge${list.length === 1 ? '' : 's'}, 4 per A4 page (A6 size, cut along the dotted lines).`)
    } catch (x) { setNote(`Could not make the badges: ${x.message}`) }
    setBusy('')
  }

  async function exportBook() {
    setBusy('book'); setNote('')
    try {
      const staff = apps.filter((a) => a.status === 'approved' && a.marketing_consent && a.photo_path)
        .map((a) => ({ name: a.full_name, photoUrl: urls[a.photo_path], role: a.position, sub: posGroup[a.position] || '' }))
        .sort((a, b) => a.name.localeCompare(b.name))
      const sw = swimmers.filter((s) => s.marketing_consent && s.photo_path)
        .map((s) => ({ name: s.full_name, photoUrl: urls[s.photo_path], role: s.club || '', sub: s.birth_year ? `Born ${s.birth_year}` : '' }))
        .sort((a, b) => a.name.localeCompare(b.name))
      if (!staff.length && !sw.length) { setNote('Nobody with a photo has agreed to marketing use yet, so there is nothing to export.'); setBusy(''); return }
      const { photoBookPdf } = await import('./pdfout.js')
      const doc = await photoBookPdf({ meet, sections: [{ title: 'Staff & officials', people: staff }, { title: 'Swimmers', people: sw }], onProgress: (n, t) => setNote(`Preparing photos ${n} / ${t}…`) })
      doc.save(`vortex-people-photos-${new Date().toISOString().slice(0, 10)}.pdf`)
      const left = apps.filter((a) => a.status === 'approved').length - staff.length + swimmers.length - sw.length
      setNote(`Marketing PDF downloaded: ${staff.length} staff and ${sw.length} swimmers. ${left > 0 ? `${left} people were left out (no marketing consent or no photo).` : ''}`)
    } catch (x) { setNote(`Could not make the PDF: ${x.message}`) }
    setBusy('')
  }

  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 20 }} aria-label="People and photos">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap' }}>
        <div className="section-head">
          <h2>People &amp; photos</h2>
          <p className="muted small" style={{ margin: '4px 0 0' }}>{apps.filter((a) => a.status === 'approved').length} approved staff · {swimmers.filter((s) => s.competing !== false).length} swimmers in the competition{swimmers.some((s) => s.competing === false) ? ` (${swimmers.filter((s) => s.competing === false).length} kept but not counted)` : ''} · photos are private to organizers</p>
        </div>
        <div className="actions">
          <button className="btn sm" onClick={() => copy('/swimmer', 'swimmer')}>{copied === 'swimmer' ? 'Link copied' : 'Copy swimmer registration link'}</button>
          <a className="btn sm" href="/heatsheet" target="_blank" rel="noreferrer">Heat sheet with photos</a>
          <button className="btn sm dark" onClick={exportBook} disabled={!!busy}>{busy === 'book' ? 'Building PDF…' : 'Export marketing PDF'}</button>
        </div>
      </div>

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
          <div className="pills">
            <button className="pill" aria-pressed={view === 'staff'} onClick={() => switchView('staff')}>Approved staff</button>
            <button className="pill" aria-pressed={view === 'allstaff'} onClick={() => switchView('allstaff')}>All staff applicants</button>
            <button className="pill" aria-pressed={view === 'swimmers'} onClick={() => switchView('swimmers')}>Swimmers</button>
            <button className="pill" aria-pressed={view === 'clubs'} onClick={() => switchView('clubs')}>Clubs</button>
            <button className="pill" aria-pressed={view === 'coaches'} onClick={() => switchView('coaches')}>Coaches</button>
            <button className="pill" aria-pressed={view === 'passes'} onClick={() => switchView('passes')}>Passes</button>
          </div>
          {view === 'swimmers' && (
            <select className="input" style={{ width: 'auto' }} value={clubFilter} onChange={(e) => { setClubFilter(e.target.value); setSel(new Set()) }} aria-label="Filter by club">
              <option value="">All clubs</option>
              {clubStats.map((c) => <option key={c.code} value={c.code}>{clubName[c.code] || c.code}</option>)}
            </select>
          )}
          {view !== 'clubs' && view !== 'passes' && view !== 'coaches' && <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <input className="input" style={{ width: 220 }} placeholder="Search name, role, club" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search people" />
            <button className="btn sm primary" onClick={() => printBadges()} disabled={!!busy || !rows.length}>
              {busy === 'badges' ? 'Building badges…' : `Print badges (${chosen.length || rows.length})`}
            </button>
          </div>}
        </div>
        {view === 'passes' ? (
          <Passes data={data} people={people} passDesigns={passDesigns} />
        ) : view === 'coaches' ? (
          <CoachesView meet={meet} clubStats={clubStats} clubName={clubName} busy={busy} note={note} onPrint={printBadges} />
        ) : view === 'clubs' ? (
          <ClubsTable clubStats={clubStats} clubs={clubs} meet={meet} reload={loadClubs} busy={busy}
            onBadges={(c) => printBadges((c.names.size
              ? [...c.names].sort().map((n) => ({ name: n, photoUrl: people.photoForEntry({ swimmer_name: n }), sid: (c.reg.find((r) => (r.entry_name || r.full_name || '').toLowerCase().trim() === n.toLowerCase().trim()) || people.swimmerFor(n))?.id }))
              : c.reg.map((x) => ({ name: x.full_name, photoUrl: urls[x.photo_path] || null, sid: x.id })).sort((a, b) => a.name.localeCompare(b.name))
            ).map(({ sid, ...x }) => ({ ...x, qr: sid ? `${window.location.origin}/s/${sid}` : null, role: 'Athlete', sub: clubName[c.code] || c.code, club: clubName[c.code] || c.code, color: ATHLETE_COLOR, id: null, pass: 'swimmer' })), `club-${c.code}`)} />
        ) : <>
        <div className="small muted">
          {chosen.length ? `${chosen.length} selected — only these will be printed. ` : 'Tick people to print only some badges. '}
          {missing ? `${missing} without a photo (their badge shows initials).` : ''}
          {chosen.length > 0 && <button className="btn sm" style={{ marginLeft: 8 }} onClick={() => setSel(new Set())}>Clear selection</button>}
        </div>
        {note && <div className="notice">{note}</div>}
        {people.error && <div className="notice error">{people.error}</div>}

        {!rows.length ? (
          <div className="empty">{view === 'swimmers' ? 'No swimmers registered yet. Share the swimmer registration link with parents.' : 'No staff in this list yet.'}</div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 12 }}>
            {rows.map((r) => (
              <PersonCard key={r.id} r={r} selected={sel.has(r.id)} onToggle={() => toggle(r.id)} data={data} people={people}
                matched={r.kind === 'swimmer' ? matches[r.id] || [] : null} entryNames={entryNames} />
            ))}
          </div>
        )}
        </>}
      </div>
    </section>
  )
}

// One row per club on the heat sheet: display name, photo progress, private upload link.
function ClubsTable({ clubStats, clubs, meet, reload, busy, onBadges }) {
  const [note, setNote] = useState('')
  const [newCode, setNewCode] = useState('')
  const [importing, setImporting] = useState(false)
  const [report, setReport] = useState([])
  const entriesRef = useRef(null)

  // Import HY-TEK entries PDFs (Meet Manager "Entries - All Events" or Team Manager
  // "Individual Meet Entries Report"): one club per file, found by its code or name.
  async function importEntries(e) {
    const files = [...(e.target.files || [])]
    e.target.value = ''
    if (!files.length) return
    setImporting(true); setReport([])
    const out = []
    let list = clubs
    for (const f of files) {
      try {
        const r = await readEntriesPdf(f)
        if (!r.team || !r.swimmers.length) throw new Error('No club entries found. Use the HY-TEK “Team Entries - All Events” or Team Manager “Individual Meet Entries Report”.')
        const norm = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]/g, '')
        let club = (r.code && list.find((c) => norm(c.code) === norm(r.code))) || list.find((c) => norm(c.full_name) === norm(r.team)) || list.find((c) => norm(c.code) === norm(r.team))
        let created = false
        if (!club) {
          let code = (r.code || r.team.split(/\s+/)[0] || r.team).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'CLUB'
          while (list.some((c) => c.code === code)) code += '1'
          const { data, error } = await supabase.from('vc_clubs').insert({ meet_id: meet.id, code, full_name: r.team }).select().single()
          if (error) throw new Error(error.message)
          club = data; list = [...list, data]; created = true
        }
        const { data: existing } = await supabase.from('vc_swimmers').select('id,full_name,entry_name').eq('meet_id', meet.id).eq('club', club.code)
        const byName = new Map((existing || []).map((x) => [norm(x.entry_name || x.full_name), x]))
        let added = 0, updated = 0
        const inserts = []
        for (const s of r.swimmers) {
          const row = { entry_name: s.name, gender: s.gender, age: s.age, entries: s.events }
          const ex = byName.get(norm(s.name))
          if (ex) { await supabase.from('vc_swimmers').update(row).eq('id', ex.id); updated++ }
          else inserts.push({ ...row, meet_id: meet.id, club: club.code, full_name: s.name, guardian_consent: false })
        }
        for (let i = 0; i < inserts.length; i += 100) {
          const { error } = await supabase.from('vc_swimmers').insert(inserts.slice(i, i + 100))
          if (error) throw new Error(error.message)
          added += inserts.slice(i, i + 100).length
        }
        if (!club.full_name && r.team && norm(r.team) !== norm(club.code)) { await supabase.from('vc_clubs').update({ full_name: r.team }).eq('id', club.id); club = { ...club, full_name: r.team } }
        const check = r.total == null ? '' : r.count === r.total ? ` (matches the report total ✓)` : ` (report says ${r.total} — please check)`
        out.push({ text: `${r.team}: ${r.swimmers.length} swimmers, ${r.count} individual entries${check}. ${added} added, ${updated} updated.${created ? ` New club created with team code ${club.code}${r.code ? ' (from the PDF)' : ' — correct the code below if HY-TEK uses a different one'}. It now counts as registered.` : ` Added to ${club.full_name || club.code} (${club.code}).`}` })
      } catch (x) { out.push({ error: true, text: `${f.name}: ${x.message}` }) }
      setReport([...out])
    }
    setImporting(false)
    reload()
  }
  const [newName, setNewName] = useState('')
  const byCode = Object.fromEntries(clubs.map((c) => [c.code, c]))

  async function ensure(code) {
    if (byCode[code]) return byCode[code]
    const { data, error } = await supabase.from('vc_clubs').insert({ meet_id: meet.id, code }).select().single()
    if (error) throw new Error(error.message)
    await reload()
    return data
  }
  async function copyLink(code) {
    try {
      const c = await ensure(code)
      const url = `${window.location.origin}/club?key=${c.access_key}`
      try { await navigator.clipboard.writeText(url) } catch { window.prompt('Copy this link', url) }
      setNote(`Link for ${c.full_name || code} copied. Send it only to that club’s coach or team manager.`)
    } catch (x) { setNote(x.message) }
  }
  async function newLink(code) {
    const c = byCode[code]
    if (!c || !window.confirm('Make a new link for this club? The old link will stop working.')) return
    const key = Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => b.toString(16).padStart(2, '0')).join('')
    const { error } = await supabase.from('vc_clubs').update({ access_key: key }).eq('id', c.id)
    setNote(error ? error.message : 'New link made. Copy it and send it to the club.')
    reload()
  }
  const [zipping, setZipping] = useState('')
  async function downloadMedia(list) {
    if (zipping) return
    const items = list.map((c) => {
      const row = byCode[c.code]
      return {
        code: c.code, name: row?.full_name || c.code, logo: row?.logo || null,
        swimmers: (c.reg || []).map((x) => ({ name: x.entry_name || x.full_name, gender: x.gender, age: x.age, photo_path: x.photo_path, consent: x.guardian_consent })),
      }
    })
    const photos = items.reduce((n, c) => n + c.swimmers.filter((x) => x.photo_path).length, 0)
    const logos = items.filter((c) => c.logo).length
    if (!photos && !logos) return setNote(list.length === 1 ? `${items[0].name} has not uploaded a logo or photos yet.` : 'No club logos or swimmer photos have been uploaded yet.')
    setZipping(list.length === 1 ? list[0].code : 'all'); setNote('')
    try {
      const title = list.length === 1 ? `${items[0].name} - logo and photos` : `${meet?.name || 'Competition'} - club logos and swimmer photos`
      const r = await downloadClubMedia({ title, clubs: items, onProgress: (d, t) => setNote(`Preparing download… ${d} of ${t} photos`) })
      setNote(`Downloaded ${r.logos} ${r.logos === 1 ? 'logo' : 'logos'} and ${r.photos} ${r.photos === 1 ? 'photo' : 'photos'}${r.failed ? ` (${r.failed} could not be read)` : ''}. Each club has its own folder; index.csv lists every swimmer.`)
    } catch (x) { setNote(x.message) }
    setZipping('')
  }
  async function copyShared() {
    const url = `${window.location.origin}/clubs`
    try { await navigator.clipboard.writeText(url) } catch { window.prompt('Copy this link', url) }
    setNote('Club registration link copied. Send this one link to all clubs: each club registers once and gets its own private page.')
  }
  async function changeCode(row, oldCode, value) {
    const code = value.trim().toUpperCase()
    if (!code || code === oldCode) return
    if (byCode[code]) { setNote(`${code} is already used by another club.`); return }
    try {
      const c = row || await ensure(oldCode)
      const { error } = await supabase.from('vc_clubs').update({ code }).eq('id', c.id)
      if (error) throw new Error(error.message)
      // Swimmers the club registered are filed under the club code: move them too.
      await supabase.from('vc_swimmers').update({ club: code }).eq('meet_id', meet.id).eq('club', oldCode)
      setNote(`Team code changed from ${oldCode} to ${code}.`); reload()
    } catch (x) { setNote(x.message) }
  }
  // Removing a club deletes everything that belongs to it in this competition:
  // the club (logo, coach details, link), its swimmers and their photos.
  async function removeClub(row, code) {
    // A club can also exist only through its swimmers (club record already removed).
    const name = row?.full_name || code
    const { data: sw, error: e1 } = await supabase.from('vc_swimmers').select('id,photo_path').eq('meet_id', meet.id).eq('club', code)
    if (e1) return setNote(e1.message)
    const paths = (sw || []).map((x) => x.photo_path).filter(Boolean)
    const what = [row ? `the club${row.logo ? ', its logo' : ''}${row.coach_name ? ' and coach details' : ''}` : 'the club', `${(sw || []).length} ${(sw || []).length === 1 ? 'swimmer' : 'swimmers'}`, `${paths.length} ${paths.length === 1 ? 'photo' : 'photos'}`]
    if (!window.confirm(`Delete ${name} (${code}) completely?\n\nThis permanently deletes ${what.join(', ')}. Its link stops working. This cannot be undone.`)) return
    setNote(`Deleting ${name}…`)
    if (paths.length) {
      for (let i = 0; i < paths.length; i += 100) {
        const { error } = await supabase.storage.from('vc-photos').remove(paths.slice(i, i + 100))
        if (error) return setNote(`Could not delete the photos: ${error.message}`)
      }
    }
    if ((sw || []).length) {
      const { error } = await supabase.from('vc_swimmers').delete().eq('meet_id', meet.id).eq('club', code)
      if (error) return setNote(`Could not delete the swimmers: ${error.message}`)
    }
    const { error } = row ? await supabase.from('vc_clubs').delete().eq('id', row.id) : { error: null }
    setNote(error ? error.message : `${name} deleted with ${what.slice(1).join(' and ')}. You can import its entries PDF again to start fresh.`)
    reload()
  }
  async function rename(code, full_name) {
    try {
      const c = await ensure(code)
      if ((c.full_name || '') === full_name.trim()) return
      const { error } = await supabase.from('vc_clubs').update({ full_name: full_name.trim() || null }).eq('id', c.id)
      setNote(error ? error.message : `Saved: ${full_name.trim() || code}.`)
      reload()
    } catch (x) { setNote(x.message) }
  }

  async function addClub(e) {
    e.preventDefault()
    const code = newCode.trim().toUpperCase()
    if (!code) return setNote('Enter the club’s team code as in HY-TEK (for example VTX).')
    if (byCode[code]) return setNote(`${code} is already in the list.`)
    const { error } = await supabase.from('vc_clubs').insert({ meet_id: meet.id, code, full_name: newName.trim() || null })
    if (error) return setNote(error.message)
    setNewCode(''); setNewName(''); setNote(`${newName.trim() || code} added. Click “Create club link” and send it to the club.`); reload()
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <p className="small muted" style={{ margin: 0 }}>Each club gets a private link where the coach registers the club’s swimmers with name and photo — even before the heat sheet is ready — and adds the club logo. Once the heat sheet is imported, names are matched automatically and each swimmer’s events appear. Photos show here, on badges and on the heat sheet straight away.</p>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', padding: 12, border: '1.5px solid #c9cdf5', borderRadius: 12 }}>
        <div style={{ flex: 1, minWidth: 240 }}>
          <div style={{ fontWeight: 800 }}>One link for all clubs</div>
          <div className="small muted">Send this single link to every club. Each club registers once (name, team code, coach and mobile), then adds its logo and swimmers on its own page. Clubs come back with the coach’s mobile number.</div>
        </div>
        <button type="button" className="btn sm dark" onClick={copyShared}>Copy club registration link</button>
        <a className="btn sm" href="/clubs" target="_blank" rel="noreferrer">Open</a>
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', padding: 12, border: '1.5px solid #c9cdf5', borderRadius: 12 }}>
        <div style={{ flex: 1, minWidth: 240 }}>
          <div style={{ fontWeight: 800 }}>Download logos and photos</div>
          <div className="small muted">One ZIP file with a folder per club: the club logo and every swimmer photo, named exactly as in HY-TEK, plus an index.csv list. Use “Download” on a club’s row for that club only.</div>
        </div>
        <button type="button" className="btn sm primary" disabled={!!zipping || !clubStats.length} onClick={() => downloadMedia(clubStats)}>{zipping === 'all' ? 'Preparing…' : 'Download all (ZIP)'}</button>
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', padding: 12, border: '1.5px solid #c9cdf5', borderRadius: 12 }}>
        <div style={{ flex: 1, minWidth: 240 }}>
          <div style={{ fontWeight: 800 }}>Import club entries (HY-TEK PDF)</div>
          <div className="small muted">Upload each club’s “Entries - All Events” PDF from HY-TEK (you can select several). Swimmers and their events are added to that club with names exactly as in HY-TEK, so the club only adds photos. Importing the same club again updates it and keeps the photos.</div>
        </div>
        <button type="button" className="btn sm primary" disabled={importing} onClick={() => entriesRef.current?.click()}>{importing ? 'Importing…' : 'Import entries PDF'}</button>
        <input ref={entriesRef} type="file" accept="application/pdf" multiple onChange={importEntries} style={{ display: 'none' }} />
      </div>
      {report.length > 0 && (
        <div className="notice" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {report.map((r, i) => <div key={i} className={r.error ? 'err-text' : ''}>{r.text}</div>)}
        </div>
      )}
      <form onSubmit={addClub} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', padding: 12, background: 'var(--soft-2)', borderRadius: 12 }}>
        <span className="small" style={{ fontWeight: 800 }}>Add a club</span>
        <input className="input" style={{ width: 150, minHeight: 36 }} placeholder="Team code (HY-TEK)" value={newCode} onChange={(e) => setNewCode(e.target.value)} aria-label="Team code" />
        <input className="input" style={{ width: 240, minHeight: 36 }} placeholder="Club or academy name" value={newName} onChange={(e) => setNewName(e.target.value)} aria-label="Club name" />
        <button className="btn sm primary">Add club</button>
      </form>
      {note && <div className="notice">{note}</div>}
      {!clubStats.length && <div className="empty">No clubs yet. Add each club above with its HY-TEK team code, then send it its link.</div>}
      <div className="table">
        <table>
          <thead><tr><th>Logo</th><th>Code</th><th>Club name (click to edit)</th><th>Swimmers</th><th>Entries</th><th>Photos</th><th /></tr></thead>
          <tbody>
            {clubStats.map((c) => {
              const row = byCode[c.code]
              const pct = c.total ? Math.round((c.photos / c.total) * 100) : 0
              return (
                <tr key={c.code}>
                  <td><LogoCell row={row} code={c.code} ensure={ensure} reload={reload} setNote={setNote} /></td>
                  <td><input className="input" key={`c-${c.code}`} defaultValue={c.code} onBlur={(e) => changeCode(row, c.code, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} style={{ minHeight: 34, fontSize: 13, width: 100, fontWeight: 800 }} aria-label={`Team code for ${c.code}`} /></td>
                  <td>
                    <input className="input" key={`n-${c.code}-${row?.full_name || ''}`} defaultValue={row?.full_name || ''} placeholder="Type the club’s full name" onBlur={(e) => rename(c.code, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} style={{ minHeight: 34, fontSize: 13, minWidth: 200 }} aria-label={`Full name for ${c.code}`} />
                    {row?.coach_name ? <div className="small muted" style={{ marginTop: 4 }}>{row.coach_name} · {String(row.coach_mobile || '').startsWith('+') ? row.coach_mobile : `+974 ${row.coach_mobile}`}{row.coach_email ? ` · ${row.coach_email}` : ''}</div>
                      : row && c.total > 0 ? <div className="small muted" style={{ marginTop: 4 }}>Registered from entries · coach has not opened the club page yet</div> : null}
                  </td>
                  <td className="num">{c.total}{!c.names.size && c.total ? <div className="small muted">registered</div> : null}{c.male + c.female > 0 && <div className="small muted" style={{ whiteSpace: 'nowrap' }}>{c.male} M · {c.female} F</div>}{c.out > 0 && <div className="small muted" style={{ whiteSpace: 'nowrap' }}>+{c.out} not counted</div>}</td>
                  <td className="num">{c.entries || '—'}</td>
                  <td style={{ minWidth: 120 }}>
                    <div className="small" style={{ fontWeight: 700 }}>{c.photos} / {c.total}</div>
                    <div className="bar"><div style={{ width: `${pct}%` }} /></div>
                  </td>
                  <td>
                    <div className="actions">
                      <button className="btn sm dark" onClick={() => copyLink(c.code)}>{row ? 'Copy club link' : 'Create club link'}</button>
                      {row && <a className="btn sm" href={`/club?key=${row.access_key}`} target="_blank" rel="noreferrer">Open</a>}
                      {row && <button className="btn sm" onClick={() => newLink(c.code)}>New link</button>}
                      <button className="btn sm" disabled={!!busy} onClick={() => onBadges(c)}>Badges</button>
                      <button className="btn sm" disabled={!!zipping} onClick={() => downloadMedia([c])}>{zipping === c.code ? 'Preparing…' : 'Download'}</button>
                      {(row || c.reg.length > 0) && <button className="btn sm danger" onClick={() => removeClub(row, c.code)}>Delete</button>}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
          {clubStats.length > 0 && (() => {
            const t = clubStats.reduce((a, c) => ({ swimmers: a.swimmers + c.total, entries: a.entries + (c.entries || 0), photos: a.photos + c.photos, male: a.male + c.male, female: a.female + c.female, out: a.out + (c.out || 0) }), { swimmers: 0, entries: 0, photos: 0, male: 0, female: 0, out: 0 })
            const pct = t.swimmers ? Math.round((t.photos / t.swimmers) * 100) : 0
            return (
              <tfoot>
                <tr style={{ fontWeight: 800, borderTop: '2px solid var(--navy)', background: 'var(--soft-2)' }}>
                  <td colSpan={3}>Total · {clubStats.length} {clubStats.length === 1 ? 'club' : 'clubs'}</td>
                  <td className="num">{t.swimmers}<div className="small" style={{ whiteSpace: 'nowrap', fontWeight: 700 }}>{t.male} male · {t.female} female</div>{t.swimmers - t.male - t.female > 0 && <div className="small muted" style={{ whiteSpace: 'nowrap' }}>{t.swimmers - t.male - t.female} not set</div>}{t.out > 0 && <div className="small muted" style={{ whiteSpace: 'nowrap' }}>+{t.out} kept, not counted</div>}</td>
                  <td className="num">{t.entries}</td>
                  <td style={{ minWidth: 120 }}>
                    <div className="small" style={{ fontWeight: 800 }}>{t.photos} / {t.swimmers}</div>
                    <div className="bar"><div style={{ width: `${pct}%` }} /></div>
                  </td>
                  <td />
                </tr>
              </tfoot>
            )
          })()}
        </table>
      </div>
    </div>
  )
}

function PersonCard({ r, selected, onToggle, data, people, matched, entryNames }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [linking, setLinking] = useState(false)
  const [link, setLink] = useState(r.raw.entry_name || '')
  const fileRef = useRef(null)
  const table = r.kind === 'swimmer' ? 'vc_swimmers' : 'vc_applications'

  async function replacePhoto(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBusy(true); setErr('')
    try {
      const { blob } = await processPhoto(file)
      const path = await uploadPhoto(r.kind === 'swimmer' ? 'swimmers' : 'staff', blob)
      const { error } = await supabase.from(table).update({ photo_path: path }).eq('id', r.id)
      if (error) throw new Error(error.message)
      if (r.photo_path) await supabase.storage.from('vc-photos').remove([r.photo_path])
      r.kind === 'swimmer' ? people.reload() : data.reload()
    } catch (x) { setErr(x.message) }
    setBusy(false)
  }
  async function toggleMarketing() {
    const { error } = await supabase.from(table).update({ marketing_consent: !r.marketing }).eq('id', r.id)
    if (error) return setErr(error.message)
    r.kind === 'swimmer' ? people.reload() : data.reload()
  }
  async function saveLink(e) {
    e.preventDefault()
    const { error } = await supabase.from('vc_swimmers').update({ entry_name: link.trim() || null }).eq('id', r.id)
    if (error) return setErr(error.message)
    setLinking(false); people.reload()
  }
  async function toggleCompeting() {
    const { error } = await supabase.from('vc_swimmers').update({ competing: !!r.out }).eq('id', r.id)
    if (error) return setErr(error.message)
    people.reload()
  }
  async function removeSwimmer() {
    if (!window.confirm(`Delete ${r.name} and their photo from the database?`)) return
    const { error } = await supabase.from('vc_swimmers').delete().eq('id', r.id)
    if (error) return setErr(error.message)
    if (r.photo_path) await supabase.storage.from('vc-photos').remove([r.photo_path])
    people.reload()
  }

  return (
    <div style={{ border: `1.5px solid ${selected ? '#1f23c9' : 'var(--line)'}`, borderRadius: 14, padding: 12, display: 'flex', gap: 12, background: selected ? '#f5f6ff' : r.out ? '#f6f6f8' : '#fff', opacity: r.out ? 0.75 : 1 }}>
      <button type="button" onClick={() => fileRef.current?.click()} disabled={busy} title={r.photo_path ? 'Replace photo' : 'Upload photo'} style={{ border: 0, padding: 0, background: 'none', cursor: 'pointer', position: 'relative', alignSelf: 'flex-start' }}>
        <Avatar src={r.photoUrl} name={r.name} size={72} radius={10} />
        <span style={{ position: 'absolute', left: 0, right: 0, bottom: 0, fontSize: 10.5, fontWeight: 700, color: '#fff', background: 'rgba(18,18,54,.7)', borderRadius: '0 0 10px 10px', padding: '2px 0', textAlign: 'center' }}>{busy ? '…' : r.photo_path ? 'Replace' : 'Upload'}</span>
      </button>
      <input ref={fileRef} type="file" accept="image/*" onChange={replacePhoto} style={{ display: 'none' }} />
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 5 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
          <div style={{ fontWeight: 800, color: 'var(--navy)', lineHeight: 1.25 }}>{r.name}</div>
          <input type="checkbox" checked={selected} onChange={onToggle} aria-label={`Select ${r.name} for badge printing`} style={{ width: 18, height: 18, accentColor: '#1f23c9', flex: 'none' }} />
        </div>
        <div className="small" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <span style={{ width: 8, height: 8, borderRadius: 4, background: r.color, flex: 'none' }} />
          <span style={{ fontWeight: 700 }}>{r.role}</span>
          {r.status && r.status !== 'approved' && <span className="chip warn">{r.status}</span>}
        </div>
        {r.sub && <div className="small muted">{r.sub}</div>}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
          {r.kind === 'swimmer' && <button className="chip" onClick={toggleCompeting} title="Click to change" style={{ border: 0, cursor: 'pointer', background: r.out ? '#fdecec' : '#e8f0ff', color: r.out ? '#b42318' : '#1f23c9' }}>{r.out ? 'Not in competition' : 'In competition'}</button>}
          <button className="chip" onClick={toggleMarketing} title="Click to change" style={{ border: 0, cursor: 'pointer', background: r.marketing ? '#e5f5ee' : '#f1f2f6', color: r.marketing ? '#0e7c66' : '#4a4f6e' }}>{r.marketing ? 'Marketing: yes' : 'Marketing: no'}</button>
          {matched && (matched.length
            ? <span className="chip ok">On heat sheet: {matched.length} swim{matched.length === 1 ? '' : 's'}</span>
            : <span className="chip warn">Not found on heat sheet</span>)}
        </div>
        {matched && (linking ? (
          <form onSubmit={saveLink} style={{ display: 'flex', gap: 6, marginTop: 4 }}>
            <input className="input" list={`names-${r.id}`} value={link} onChange={(e) => setLink(e.target.value)} placeholder="Name as on heat sheet" style={{ minHeight: 34, fontSize: 13 }} />
            <datalist id={`names-${r.id}`}>{entryNames.map((n) => <option key={n} value={n} />)}</datalist>
            <button className="btn sm primary">Save</button>
          </form>
        ) : (
          <div style={{ display: 'flex', gap: 6, marginTop: 2 }}>
            <button className="btn sm" onClick={() => setLinking(true)}>{r.raw.entry_name ? 'Change heat-sheet name' : 'Link heat-sheet name'}</button>
            <button className="btn sm" onClick={removeSwimmer}>Delete</button>
          </div>
        ))}
        {err && <span className="err-text">{err}</span>}
      </div>
    </div>
  )
}

// Organizers can add, replace or remove a club's logo here as well.
function LogoCell({ row, code, ensure, reload, setNote }) {
  const ref = useRef(null)
  const [busy, setBusy] = useState(false)
  async function pick(e) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setBusy(true)
    try {
      const club = await ensure(code)
      const logo = await logoToDataUrl(f)
      const { error } = await supabase.from('vc_clubs').update({ logo }).eq('id', club.id)
      if (error) throw new Error(error.message)
      setNote(`Logo saved for ${club.full_name || code}.`); reload()
    } catch (x) { setNote(x.message) }
    setBusy(false)
  }
  async function remove() {
    if (!row || !window.confirm(`Remove the ${row.full_name || code} logo?`)) return
    await supabase.from('vc_clubs').update({ logo: null }).eq('id', row.id)
    reload()
  }
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <button type="button" onClick={() => ref.current?.click()} disabled={busy} title={row?.logo ? 'Replace logo' : 'Add logo'}
        style={{ width: 48, height: 48, borderRadius: 8, border: row?.logo ? '1px solid var(--line)' : '2px dashed var(--line)', background: '#fff', padding: 3, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {row?.logo ? <img src={row.logo} alt={`${code} logo`} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} /> : <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--muted)' }}>{busy ? '…' : '+ Logo'}</span>}
      </button>
      {row?.logo && <button type="button" className="btn sm" style={{ minHeight: 26, fontSize: 11 }} onClick={remove} aria-label={`Remove ${code} logo`}>✕</button>}
      <input ref={ref} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={pick} style={{ display: 'none' }} />
    </div>
  )
}

// All club coaches together, club by club, for printing on the Coach pass. Each club also
// gets 2 extra Coach passes with no name and no photo (for coaches who arrive late).
const EXTRA_COACH_PASSES = 2
function CoachesView({ meet, clubStats, clubName, busy, note, onPrint }) {
  const [coaches, setCoaches] = useState(null)
  const [urls, setUrls] = useState({})
  useEffect(() => {
    if (!meet) return
    ;(async () => {
      const { data } = await supabase.from('vc_pass_holders').select('id,full_name,club_code,organization,photo_path').eq('meet_id', meet.id).eq('category', 'coach').order('full_name')
      setCoaches(data || [])
      const paths = (data || []).map((x) => x.photo_path).filter(Boolean)
      if (paths.length) {
        const { data: s } = await supabase.storage.from('vc-photos').createSignedUrls(paths, 60 * 60 * 6)
        setUrls(Object.fromEntries((s || []).filter((d) => d.signedUrl).map((d) => [d.path, d.signedUrl])))
      }
    })()
  }, [meet])

  const groups = useMemo(() => {
    const byClub = {}
    ;(coaches || []).forEach((c) => { const k = c.club_code || ''; (byClub[k] = byClub[k] || []).push(c) })
    const codes = [...new Set([...clubStats.map((c) => c.code), ...Object.keys(byClub).filter(Boolean)])]
    const list = codes.map((code) => ({ code, name: clubName[code] || code, coaches: byClub[code] || [], noExtra: /^IND\b/i.test(code) || /^independent/i.test(clubName[code] || '') }))
      .sort((a, b) => a.name.localeCompare(b.name))
    if (byClub['']) list.push({ code: '', name: 'No club', coaches: byClub[''], noExtra: true })
    return list
  }, [coaches, clubStats, clubName])

  const passesFor = (g) => [
    ...g.coaches.map((c) => ({ name: c.full_name || '', photoUrl: urls[c.photo_path] || null, role: 'Coach', sub: g.name, club: g.code ? g.name : (c.organization || ''), id: c.id, pass: 'coach' })),
    ...(g.noExtra ? [] : Array.from({ length: EXTRA_COACH_PASSES }, () => ({ name: '', photoUrl: null, role: 'Coach', sub: g.name, club: g.name, id: null, pass: 'coach' })))
  ]
  const total = groups.reduce((n, g) => n + g.coaches.length, 0)
  const extras = groups.filter((g) => !g.noExtra).length * EXTRA_COACH_PASSES

  if (!coaches) return <div className="empty">Loading coaches…</div>
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <div className="small muted">{total} coaches from {groups.filter((g) => g.coaches.length).length} clubs · plus {EXTRA_COACH_PASSES} extra Coach passes per club with no name and no photo ({extras}; none for the independent swimmers). Printed club by club, each club's coaches together.</div>
        <button className="btn sm primary" disabled={!!busy} onClick={() => onPrint(groups.flatMap(passesFor), 'coaches-all')}>
          {busy === 'badges' ? 'Building passes…' : `Print all coach passes (${total + extras})`}
        </button>
      </div>
      {note && <div className="notice">{note}</div>}
      <div className="table">
        <table>
          <thead><tr><th>Club</th><th>Coaches</th><th className="num">Passes</th><th /></tr></thead>
          <tbody>
            {groups.map((g) => (
              <tr key={g.code || 'none'}>
                <td style={{ fontWeight: 700 }}>{g.name}{g.code ? <div className="small muted">{g.code}</div> : null}</td>
                <td>
                  {g.coaches.length ? (
                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                      {g.coaches.map((c) => (
                        <div key={c.id} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                          <Avatar src={urls[c.photo_path]} name={c.full_name} size={28} radius={6} />
                          <span className="small">{c.full_name}</span>
                        </div>
                      ))}
                    </div>
                  ) : <span className="small muted">No coach added yet</span>}
                </td>
                <td className="num">{g.coaches.length}{g.noExtra ? '' : ` + ${EXTRA_COACH_PASSES}`}</td>
                <td><button className="btn sm" disabled={!!busy} onClick={() => onPrint(passesFor(g), `coaches-${g.code || 'no-club'}`)}>Print</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
