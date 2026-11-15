"""PROTOTYPE: write the extra synthetic demo data (all invented) into data/demo/.

Storylines it plants, so the profiles, timelines, maps and network view have something to show:
  * GS/AMBERLINE (A-017) drifts over time: a clean baseline in September, the existing
    October meetings, then a November meeting where the phone was not at home, a tail was
    seen, access claims grow, and the asset names different expelled diplomats than the press.
  * GS/TINDERBOX (A-022) reports the same stories as AMBERLINE, often first and in
    near-identical words: the shared-script pattern the network view looks for.
The base data in data/synthetic and data/packages is left untouched (the acceptance tests use it).
Run:  python scripts/build_demo_data.py
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "demo"
HDR = "CLASSIFICATION: SYNTHETIC // TRAINING USE ONLY"


def cable(ref, date, asset, crypt, meeting, site, lines):
    head = [HDR, f"CABLE: {ref}", f"DATE: {date}", "FROM: PRAGUE STATION",
            f"SUBJECT: {crypt} ({asset}) MEETING OF {meeting}", f"ASSET: {asset}", f"MEETING DATE: {meeting}", f"MEETING SITE: {site}", ""]
    return "\n".join(head + [f"{i}. {t}" for i, t in enumerate(lines, 1)]) + "\n"


def fir(ref, date, asset, source, doi, subject, lines):
    head = [HDR, f"REPORT: {ref}", f"DATE: {date}", f"ASSET: {asset}", f"SOURCE: {source}",
            f"DATE OF INFORMATION: {doi}", f"SUBJECT: {subject}", ""]
    return "\n".join(head + [f"{i}. {t}" for i, t in enumerate(lines, 1)]) + "\n"


AMB = "GS/AMBERLINE, a consular registry official with claimed direct access."
TIN = "GS/TINDERBOX, a trade mission driver who overhears mission staff."

PACKAGES = {
    "PKG-2026-0915": ("A-017", "2026-09-15", {
        "ops_cable.txt": ("OPS_CABLE", cable("PRAGUE-OPS-2026-0301", "2026-09-16", "A-017", "GS/AMBERLINE", "2026-09-15", "SH-VINOHRADY", [
            "SUMMARY: C/O met GS/AMBERLINE at SH-VINOHRADY from 1900 to 2030 local on 15 September 2026.",
            "ASSET STATED they left their personal phone at home in Dejvice at approximately 1730 before beginning their route.",
            "ASSET STATED they walked from Hradčanská through Letná Park to Riegrovy sady and arrived at the safe house at 1900.",
            "ASSET STATED they observed no surveillance during the route.",
            "ASSET STATED they still handle visa files in the consular registry and have no access to classified cable traffic.",
            "C/O OBSERVATION: Asset was punctual and calm.",
            "NEXT MEETING: 29 September 2026, SH-VINOHRADY, 1900."])),
        "fir_0302.txt": ("FIR", fir("PRAGUE-FIR-2026-0302", "2026-09-16", "A-017", AMB, "2026-09-15", "RUSSIAN EMBASSY PRAGUE EVENTS", [
            "SUMMARY: Source reported on embassy events planned for late September.",
            "The ambassador will host a reception for Czech business leaders at the embassy on 25 September 2026.",
            "The embassy's defence attaché will travel to Moscow for consultations in the first week of October."])),
    }),
    "PKG-2026-1110": ("A-017", "2026-11-10", {
        "ops_cable.txt": ("OPS_CABLE", cable("PRAGUE-OPS-2026-0455", "2026-11-11", "A-017", "GS/AMBERLINE", "2026-11-10", "SH-VINOHRADY", [
            "SUMMARY: C/O met GS/AMBERLINE at SH-VINOHRADY from 1915 to 2100 local on 10 November 2026.",
            "ASSET STATED they left their personal phone at home in Dejvice at approximately 1715 before beginning their route.",
            "ASSET STATED they took the tram from Hradčanská to Anděl and walked to Vyšehrad before taking the metro to Náměstí Míru, arriving at the safe house at 1915.",
            "ASSET STATED they observed no surveillance at any point during the route.",
            "ASSET STATED that as deputy head of the registry they now sign for the cable log and attend the ambassador's weekly security meeting.",
            "C/O OBSERVATION: Asset seemed tense and asked twice about resettlement options.",
            "NEXT MEETING: 24 November 2026, SH-VINOHRADY, 1900."])),
        "fir_0456.txt": ("FIR", fir("PRAGUE-FIR-2026-0456", "2026-11-11", "A-017", AMB, "2026-11-10", "EXPULSIONS AND CONSULAR SECTION", [
            "SUMMARY: Source reported on expected expulsions and a consular section closure.",
            "The Czech government will expel three Russian diplomats on 12 November: second secretaries Lebedev, Orlov and Sokolov.",
            "The embassy will close its consular section to the public from 1 December for two weeks for a security review.",
            "SOURCE COMMENT: Source said they learned of the expulsions at the ambassador's weekly security meeting."])),
    }),
    "PKG-2026-1002": ("A-022", "2026-10-02", {
        "ops_cable.txt": ("OPS_CABLE", cable("PRAGUE-OPS-2026-0330", "2026-10-03", "A-022", "GS/TINDERBOX", "2026-10-02", "KARLIN", [
            "SUMMARY: C/O met GS/TINDERBOX in Karlín from 1930 to 2045 local on 2 October 2026.",
            "ASSET STATED they left their personal phone in the trade mission vehicle parked at Holešovice Market at approximately 1800.",
            "ASSET STATED they walked from Holešovice Market to Karlín and arrived at the meeting at 1930.",
            "ASSET STATED they observed no surveillance on the way to the meeting.",
            "C/O OBSERVATION: Asset was relaxed and talkative.",
            "NEXT MEETING: 23 October 2026, Karlín, 1930."])),
        "fir_0331.txt": ("FIR", fir("PRAGUE-FIR-2026-0331", "2026-10-03", "A-022", TIN, "2026-10-02", "RUSSIAN EMBASSY PRAGUE PERSONNEL AND STAFFING", [
            "SUMMARY: Source passed on what mission staff said about embassy personnel and staffing.",
            "Counsellor Gromov will remain in Prague as deputy chief of mission through mid-2027.",
            "Moscow has ordered the Russian embassy in Prague to reduce its diplomatic staff by twelve positions by 30 November 2026."])),
    }),
    "PKG-2026-1023": ("A-022", "2026-10-23", {
        "ops_cable.txt": ("OPS_CABLE", cable("PRAGUE-OPS-2026-0388", "2026-10-24", "A-022", "GS/TINDERBOX", "2026-10-23", "KARLIN", [
            "SUMMARY: C/O met GS/TINDERBOX in Karlín from 1930 to 2030 local on 23 October 2026.",
            "ASSET STATED they drove a trade mission vehicle to Holešovice Market, parked at approximately 1845 and walked to Karlín.",
            "ASSET STATED they observed no surveillance during the drive.",
            "C/O OBSERVATION: Asset brought a list of mission vehicle registrations without being asked.",
            "NEXT MEETING: 6 November 2026, Karlín, 1930."])),
        "fir_0389.txt": ("FIR", fir("PRAGUE-FIR-2026-0389", "2026-10-24", "A-022", TIN, "2026-10-23", "RUSSIAN EMBASSY PRAGUE ARCHIVE AND SECURITY SECTION", [
            "SUMMARY: Source passed on mission talk about the consular archive and the security section.",
            "Embassy leadership has ordered the consular archive moved to the Karlovy Vary consulate general before 15 November to reduce exposure to Czech authorities.",
            "Two officers from the embassy's security section were seen photographing the Czech foreign ministry entrance on 20 October."])),
    }),
    "PKG-2026-1106": ("A-022", "2026-11-06", {
        "ops_cable.txt": ("OPS_CABLE", cable("PRAGUE-OPS-2026-0441", "2026-11-07", "A-022", "GS/TINDERBOX", "2026-11-06", "KARLIN", [
            "SUMMARY: C/O met GS/TINDERBOX in Karlín from 1930 to 2040 local on 6 November 2026.",
            "ASSET STATED they left their personal phone in the trade mission vehicle at Holešovice Market at approximately 1830.",
            "ASSET STATED they observed no surveillance during the evening.",
            "C/O OBSERVATION: Asset asked whether the station had other sources inside the embassy.",
            "NEXT MEETING: 20 November 2026, Karlín, 1930."])),
        "fir_0442.txt": ("FIR", fir("PRAGUE-FIR-2026-0442", "2026-11-07", "A-022", TIN, "2026-11-06", "CONSULAR SECTION AND EXPULSIONS", [
            "SUMMARY: Source passed on mission talk about the consular section and expected expulsions.",
            "The embassy will close its consular section to the public from 1 December for two weeks for a security review.",
            "The Czech government is preparing to expel three Russian diplomats in mid-November."])),
    }),
}

EXTRA = {
    "_note": "PROTOTYPE demo overlay. ALL SYNTHETIC. Invented people, devices, pings, reports and articles. "
             "Neighbourhood-level coordinates only (3 decimals).",
    "places": [
        {"place_id": "PL-HOLESOVICE", "name": "Holešovice Market", "aliases": ["holesovice market", "holešovice market", "holesovice", "holešovice"], "lat": 50.099, "lon": 14.444},
        {"place_id": "PL-ZIZKOV-RES", "name": "Asset residence, Žižkov (A-022)", "aliases": ["zizkov", "žižkov"], "lat": 50.083, "lon": 14.453},
    ],
    "location_pings": [
        # AMBERLINE 15 Sep: phone really at home all evening (supports the claim).
        {"ping_id": "LP-3001", "device_id": "DEV-017-P1", "ts": "2026-09-15T17:45:00", "lat": 50.1003, "lon": 14.3968, "source": "SYNTHETIC-SIGINT"},
        {"ping_id": "LP-3002", "device_id": "DEV-017-P1", "ts": "2026-09-15T19:30:00", "lat": 50.1003, "lon": 14.3968, "source": "SYNTHETIC-SIGINT"},
        {"ping_id": "LP-3003", "device_id": "DEV-017-P1", "ts": "2026-09-15T21:50:00", "lat": 50.1003, "lon": 14.3968, "source": "SYNTHETIC-SIGINT"},
        {"ping_id": "LP-3004", "device_id": "DEV-017-W1", "ts": "2026-09-15T17:05:00", "lat": 50.0997, "lon": 14.4046, "source": "SYNTHETIC-SIGINT"},
        # AMBERLINE 10 Nov: the "phone at home" travelled the whole route to the safe house.
        {"ping_id": "LP-4001", "device_id": "DEV-017-P1", "ts": "2026-11-10T17:50:00", "lat": 50.0703, "lon": 14.4036, "source": "SYNTHETIC-SIGINT"},
        {"ping_id": "LP-4002", "device_id": "DEV-017-P1", "ts": "2026-11-10T18:30:00", "lat": 50.0645, "lon": 14.4180, "source": "SYNTHETIC-SIGINT"},
        {"ping_id": "LP-4003", "device_id": "DEV-017-P1", "ts": "2026-11-10T19:05:00", "lat": 50.0753, "lon": 14.4374, "source": "SYNTHETIC-SIGINT"},
        {"ping_id": "LP-4004", "device_id": "DEV-017-P1", "ts": "2026-11-10T19:14:00", "lat": 50.0771, "lon": 14.4423, "source": "SYNTHETIC-SIGINT"},
        # TINDERBOX 2 Oct: phone left in the vehicle at Holešovice, as claimed.
        {"ping_id": "LP-5001", "device_id": "DEV-022-P1", "ts": "2026-10-02T18:10:00", "lat": 50.0991, "lon": 14.4441, "source": "SYNTHETIC-SIGINT"},
        {"ping_id": "LP-5002", "device_id": "DEV-022-P1", "ts": "2026-10-02T19:40:00", "lat": 50.0992, "lon": 14.4440, "source": "SYNTHETIC-SIGINT"},
        # TINDERBOX 23 Oct: parked at Holešovice and walked to Karlín, as claimed.
        {"ping_id": "LP-5101", "device_id": "DEV-022-P1", "ts": "2026-10-23T18:50:00", "lat": 50.0990, "lon": 14.4442, "source": "SYNTHETIC-SIGINT"},
        {"ping_id": "LP-5102", "device_id": "DEV-022-P1", "ts": "2026-10-23T19:25:00", "lat": 50.0925, "lon": 14.4500, "source": "SYNTHETIC-SIGINT"},
        # TINDERBOX 6 Nov: the phone "left in the vehicle" was in Karlín with the asset.
        {"ping_id": "LP-5201", "device_id": "DEV-022-P1", "ts": "2026-11-06T18:55:00", "lat": 50.0924, "lon": 14.4502, "source": "SYNTHETIC-SIGINT"},
        {"ping_id": "LP-5202", "device_id": "DEV-022-P1", "ts": "2026-11-06T19:40:00", "lat": 50.0926, "lon": 14.4499, "source": "SYNTHETIC-SIGINT"},
    ],
    "ci_surveillance": [
        {"record_id": "CI-0503", "asset_id": "A-017", "date": "2026-09-15", "start": "2026-09-15T18:20:00", "end": "2026-09-15T18:50:00",
         "location": "Letná Park", "observation": "Countersurveillance team covered the asset's route near Letná Park and saw no surveillance indicators."},
        {"record_id": "CI-0504", "asset_id": "A-017", "date": "2026-11-10", "start": "2026-11-10T17:55:00", "end": "2026-11-10T18:25:00",
         "location": "Anděl to Vyšehrad", "observation": "Station countersurveillance team observed an unidentified man following the asset from Anděl toward Vyšehrad."},
        {"record_id": "CI-0505", "asset_id": "A-022", "date": "2026-10-23", "start": "2026-10-23T18:30:00", "end": "2026-10-23T19:10:00",
         "location": "Holešovice", "observation": "Countersurveillance team covered the asset's drive to Holešovice and saw no surveillance indicators."},
    ],
    "prior_reporting": [
        {"record_id": "PR-0106", "asset_id": "A-017", "date": "2026-08-18", "doc_ref": "PRAGUE-OPS-2026-0261 line 9", "topic": "access",
         "text": "Asset stated registry clerks have no access to the ambassador's meetings or to classified cable traffic."},
    ],
    "press_articles": [
        {"article_id": "OS-7010", "outlet": "Prague Morning (synthetic stand-in)", "language": "en", "published": "2026-09-26",
         "url": "https://example.invalid/pm/2026-09-26-reception", "title": "Russian ambassador hosts reception for Czech business leaders",
         "snippet": "The Russian ambassador hosted Czech business leaders at the embassy on 25 September, a rare event amid strained relations."},
        {"article_id": "OS-7011", "outlet": "Radio Prague International (synthetic stand-in)", "language": "en", "published": "2026-11-09",
         "url": "https://example.invalid/rpi/2026-11-09-expulsions", "title": "Czech government to expel three Russian diplomats",
         "snippet": "The foreign ministry named second secretaries Volkov, Orlov and Belov and gave the three Russian diplomats until 12 November to leave."},
    ],
}


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "holdings_extra.json").write_text(json.dumps(EXTRA, ensure_ascii=False, indent=1) + "\n")
    for pid, (asset, mdate, docs) in PACKAGES.items():
        d = OUT / "packages" / pid
        d.mkdir(parents=True, exist_ok=True)
        for fname, (_, text) in docs.items():
            (d / fname).write_text(text)
        man = {"package_id": pid, "asset_id": asset, "meeting_date": mdate,
               "documents": [{"file": f, "doc_type": t} for f, (t, _) in docs.items()]}
        (d / "manifest.json").write_text(json.dumps(man) + "\n")
    print(f"Wrote {len(PACKAGES)} packages and holdings_extra.json to {OUT}")


if __name__ == "__main__":
    main()
