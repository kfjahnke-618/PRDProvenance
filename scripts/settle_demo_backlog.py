"""Demo history only (synthetic): settle the two packets that were left open before the 17 Nov meeting
(AMBERLINE 10 Nov, TINDERBOX 6 Nov), the way the earlier packets already are: each flag ruled with its own
reason and sent on, the Chief's meeting decision and the CMO's report decision recorded, and the case
officer's acknowledgement answered. With nothing older left open, the class demo follows only the 17 Nov packet.

Idempotent. Usage: python -m scripts.settle_demo_backlog <db> [<db> ...]"""
import json
import sqlite3
import sys
from datetime import datetime, timedelta

SETTLED = {"case_officer", "cmo", "chief_of_station"}
OPEN_Q = ["cmo", "chief_of_station"]          # "can't tell yet" never goes to the case officer

# finding_id: (decision, the validation officer's reason, the case officer's note back)
RULINGS = {
    # AMBERLINE, meeting of 10 Nov: ruled 11 Nov
    "F-0cba0c21": ("confirmed", "Four pings for the asset's personal phone between 17:50 and 19:14 are all away from Dejvice, so the phone was not left at home as the asset said. Re-debrief on phone handling.",
                   "Will raise phone handling at the 17 Nov meeting; the asset says they always leave it at home."),
    "F-4a034ebc": ("further_validation", "The Hradčanská tap on tram 2 at 17:28 supports the boarding, but the asset's phone travelling the same route raises the question of who carried it. Keep open until the phone question is settled.", None),
    "F-9eb0c81e": ("further_validation", "The Vyšehrad metro tap at 18:52 supports the boarding; the phone near Náměstí Míru at 19:05 sits badly with the phone-at-home account. Open until the asset explains the phone.", None),
    "F-444c668e": ("confirmed", "Station countersurveillance saw an unidentified man following the asset from Anděl toward Vyšehrad between 17:55 and 18:25; the asset reported no surveillance at all.",
                   "The asset did not notice anyone. Agreed a different route for 17 Nov so countersurveillance can cover it."),
    "F-1bcad550": ("confirmed", "On 29 Sept the asset said no deputy head post exists in the registry, and in January described themselves as a visa clerk. The new title is not supported by anything the Station holds.",
                   "Will ask the asset on 17 Nov when and how the promotion happened, and who announced it."),
    "F-de1c15b5": ("confirmed", "Radio Prague International named the three diplomats and the 12 Nov deadline on 9 Nov, the day before the asset reported it: public already, so not unique reporting.",
                   "Understood. The asset may simply have repeated the news; I will ask where they heard it."),
    "F-f1414af8": ("confirmed", "GS/TINDERBOX reported the same consular closure on 6 Nov in 73%-similar wording, with no press coverage: a possible shared sub-source. Raised with counterintelligence.",
                   "Noted. I will not mention TINDERBOX to the asset; I will ask who else in the embassy talks about the closure."),
    "F-42a93898": ("confirmed", "The same TINDERBOX report gives the same reason, a security review, in near-identical words. Treat both as one line of reporting until a third source confirms it.",
                   "Understood; I will ask the asset who first gave them the security-review reason."),
    # TINDERBOX, meeting of 6 Nov: ruled 7 Nov
    "F-4193c658": ("confirmed", "Both pings for the asset's personal phone in the meeting window place it away from the parked mission vehicle at Holešovice Market, so the phone was not left in the car as stated.",
                   "Will re-debrief on 20 Nov: the asset says the car was moved during the meeting, which I will check."),
    "F-6cfb1817": ("further_validation", "No press or other-source reporting on the consular closure yet, and in April the asset said mission staff rarely discuss the consular section. Needs a second source.", None),
}
PACKAGES = {  # package_id: (asset, ruled from, CO user, meeting decision, meeting note, report decision, report note, decisions at)
    "PKG-2026-1110": ("A-017", "2026-11-11 10:00:00", "u.co", "go_conditions",
                      "Meet on 17 Nov as the asset asked, on a new route with a full countersurveillance team; re-debrief on phone handling, the new title and the consular-closure story.",
                      "disseminate_caveat", "Expulsion names were public the day before; the consular closure is single-sourced and echoed by TINDERBOX. Source reliability under review.",
                      "2026-11-12 09:00:00"),
    "PKG-2026-1106": ("A-022", "2026-11-07 10:00:00", "u.co22", "go_conditions",
                      "Meet in Karlín on 20 Nov with countersurveillance; ask how the asset heard about the consular closure, and about the phone.",
                      "disseminate_caveat", "Consular closure is single-source and not yet confirmed; treat as unconfirmed.",
                      "2026-11-08 09:00:00"),
}
VO_THANKS = "Thank you. The ruling stands; we will look at the answer after the next meeting."


def at(ts, mins):
    return (datetime.fromisoformat(ts) + timedelta(minutes=mins)).strftime("%Y-%m-%d %H:%M:%S")


def settle(path):
    c = sqlite3.connect(path)
    log = lambda ts, actor, action, asset, target, detail: c.execute(
        "INSERT INTO audit_log (ts, actor, action, asset_id, target, detail, outcome) VALUES (?,?,?,?,?,?, 'ok')",
        (ts, actor, action, asset, target, json.dumps(detail, ensure_ascii=False)))
    n_r = n_d = n_t = 0
    for pid, (asset, t0, co, mdec, mnote, rdec, rnote, tdec) in PACKAGES.items():
        if not c.execute("SELECT 1 FROM packages WHERE package_id=?", (pid,)).fetchone():
            continue
        run = c.execute("SELECT run_id FROM runs WHERE package_id=? AND status='complete' ORDER BY started_at DESC LIMIT 1", (pid,)).fetchone()[0]
        flags = [r[0] for r in c.execute("SELECT finding_id FROM findings WHERE run_id=? AND is_flag=1 ORDER BY finding_id", (run,))]
        for i, fid in enumerate(f for f in flags if f in RULINGS):
            if c.execute("SELECT 1 FROM dispositions WHERE finding_id=?", (fid,)).fetchone():
                continue
            dec, why, co_note = RULINGS[fid]
            to = OPEN_Q if dec == "further_validation" else sorted(SETTLED)
            ts = at(t0, 9 * i)
            c.execute("INSERT INTO dispositions (finding_id, decision, rationale, release_to, decided_by, decided_at) VALUES (?,?,?,?,?,?)",
                      (fid, dec, why, json.dumps(to), "u.vo", ts))
            log(ts, "u.vo", "disposition", asset, fid, {"finding_id": fid, "decision": dec, "release_to": to, "rationale": why})
            log(at(ts, 1), "u.vo", "release", asset, fid, {"finding_id": fid, "release_to": to})
            n_r += 1
            if co_note and not c.execute("SELECT 1 FROM followups WHERE subject_type='finding' AND subject_id=?", (fid,)).fetchone():
                ins = lambda kind, body, who, t: c.execute("INSERT INTO followups (subject_type, subject_id, asset_id, kind, body, author, created_at) VALUES ('finding',?,?,?,?,?,?)",
                                                           (fid, asset, kind, body, who, t))
                ins("message", co_note, co, at(ts, 180)); ins("message", VO_THANKS, "u.vo", at(ts, 240)); ins("resolved", "", "u.vo", at(ts, 245)); n_t += 1
        for kind, dec, note, who, t in (("meeting", mdec, mnote, "u.cos", tdec), ("report", rdec, rnote, "u.cmo", at(tdec, 120))):
            if c.execute("SELECT 1 FROM command_decisions WHERE package_id=? AND kind=?", (pid, kind)).fetchone():
                continue
            c.execute("INSERT INTO command_decisions (kind, package_id, asset_id, decision, note, decided_by, decided_at) VALUES (?,?,?,?,?,?,?)",
                      (kind, pid, asset, dec, note, who, t))
            log(t, who, f"{kind}_decision", asset, pid, {"package_id": pid, "decision": dec, "note": note})
            n_d += 1
    c.commit()
    print(f"{path}: {n_r} rulings, {n_d} decisions, {n_t} answered threads added")


if __name__ == "__main__":
    for p in sys.argv[1:]:
        settle(p)
