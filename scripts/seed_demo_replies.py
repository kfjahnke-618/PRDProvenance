"""Demo history only (synthetic): answered follow-up threads for older released rulings, so the case officer
sees two open questions rather than nine. Usage: seed_replies.py <db> [<db> ...]"""
import sqlite3, sys
T = {  # finding_id: (case officer message, station reply or None, CO date, station date)
 "F-fbdb759a": ("Re-debriefed on 2 Oct. The asset backed off 'direct access': they now say they see the incoming mail log only, not the cables themselves.",
                "Thank you. That matches their earlier reporting. The ruling stands as recorded.", "2026-10-02 15:10:00", "2026-10-03 09:40:00"),
 "F-20b6368f": ("Asked about the route on 2 Oct. The asset says they cut through Letná Park because of roadworks; they stand by the timings.",
                "Noted. The records still place the phone elsewhere in that window, so the ruling stands.", "2026-10-02 15:25:00", "2026-10-03 09:55:00"),
 "F-937a4793": ("Re-debriefed on 20 Oct. The asset says they drive for the mission on Tuesdays and Thursdays only, not daily as first reported.",
                "Thank you, that explains part of it. The ruling stands; we have noted the corrected schedule.", "2026-10-20 16:00:00", "2026-10-21 10:15:00"),
 "F-1c7f9b28": ("Thank you, noted. No further action from me.", None, "2026-10-06 11:00:00", "2026-10-06 14:00:00"),
 "F-63f4e052": ("Asked on 27 Oct where the staffing figure came from. The asset says a colleague told them; they did not see the order themselves.",
                "Thank you. That fits the records: the figure was public before the asset reported it. The ruling stands.", "2026-10-27 15:05:00", "2026-10-28 09:30:00"),
 "F-483fadc0": ("Re-debriefed on 27 Oct. The asset now says Gromov's posting was 'expected' to run to 2027, not confirmed.",
                "Noted, thank you. We will treat it as the asset's expectation, not reporting of a decision.", "2026-10-27 15:20:00", "2026-10-28 09:45:00"),
 "F-1fe99f5f": ("Raised it on 27 Oct. The asset insists they always leave the phone at home, but admitted they forgot once in September.",
                "Thank you. That admission matters. The ruling stands, and we will keep checking phone records on each route.", "2026-10-27 15:35:00", "2026-10-28 10:00:00"),
 "F-d065398b": ("Asked on 27 Oct how they saw the cable. The asset now says a registry colleague showed it to them; they did not log it themselves.",
                "Thank you. That changes the access claim; we have noted it against the asset's earlier statements.", "2026-10-27 15:50:00", "2026-10-28 10:20:00"),
 "F-0f3c0e5e": ("Told the asset on 27 Oct that someone may have been following. They had not noticed anyone; we agreed a new route for the next meeting.",
                "Good. Please send the new route before the meeting so countersurveillance can cover it.", "2026-10-27 16:05:00", "2026-10-28 10:35:00"),
 "F-73db7ef4": ("Asked on 30 Oct. The asset says they heard about the archive move at a staff meeting, not from documents.",
                "Thank you. Noted; the ruling stands on the dates in the records.", "2026-10-30 14:30:00", "2026-10-31 09:15:00"),
}
CO = {"A-017": "u.co", "A-022": "u.co22"}
def bump(ts, mins):
    from datetime import datetime, timedelta
    return (datetime.fromisoformat(ts) + timedelta(minutes=mins)).strftime("%Y-%m-%d %H:%M:%S")
for path in sys.argv[1:]:
    c = sqlite3.connect(path); n = 0
    for fid, (co_msg, vo_msg, t_co, t_vo) in T.items():
        row = c.execute("SELECT p.asset_id FROM findings f JOIN runs r ON r.run_id=f.run_id JOIN packages p ON p.package_id=r.package_id WHERE f.finding_id=?", (fid,)).fetchone()
        if not row or c.execute("SELECT 1 FROM followups WHERE subject_type='finding' AND subject_id=?", (fid,)).fetchone():
            continue
        a = row[0]
        ins = lambda kind, body, who, ts: c.execute("INSERT INTO followups (subject_type, subject_id, asset_id, kind, body, author, created_at) VALUES ('finding',?,?,?,?,?,?)", (fid, a, kind, body, who, ts))
        ins("message", co_msg, CO[a], t_co)
        if vo_msg: ins("message", vo_msg, "u.vo", t_vo)
        ins("resolved", "", "u.vo", bump(t_vo, 5)); n += 1
    c.commit(); print(path, "threads added:", n)
