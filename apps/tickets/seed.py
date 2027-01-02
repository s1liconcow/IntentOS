#!/usr/bin/env python3
"""Makes data/tickets.fossil, the old server's database, and data/items.json, the list of what's in it.

Both are checked in, so you only need this to change them. It needs root and the amd64 build of the same
Fossil, unpacked: seed.py <folder with Ubuntu 14.04's fossil and its libraries>.
"""
import hashlib, json, os, pathlib, sqlite3, struct, subprocess, sys, zlib

root, here = pathlib.Path(sys.argv[1]).resolve(), pathlib.Path(__file__).parent
db, out = root / "data/tickets.fossil", here / "data"
PEOPLE = ["victoria", "ada", "grace", "ravi", "mei", "nadia", "tomas", "lena", "sam"]

# when, who, title, type, severity, text, then later changes: (when, who, fields, remark)
TICKETS = [
    ("2014-06-03T09:12", "victoria", "Boardroom projector only shows green", "Meeting_room", "Severe", "The board meets on Thursday. Everything on the screen is green, including the people.",
     [("2014-06-04T15:40", "sam", {"status": "Closed"}, "Loose VGA cable. Taped it. Please don't move the table.")]),
    ("2015-11-19T08:47", "mei", "Finance printer prints page 2 first", "Printer", "Minor", "Only on the 51st floor, and only for invoices.",
     [("2016-01-08T10:05", "sam", {"status": "In_progress"}, "New driver on order."), ("2019-03-22T11:30", "sam", {"status": "Closed"}, "Printer retired. So is the driver.")]),
    ("2018-02-12T17:20", "tomas", "Lift stops at 49 for no reason", "Building", "Minor", "Nobody works on 49. It still stops there, every evening at about six.",
     [("2018-02-13T09:00", "sam", {"status": "In_progress"}, "Building management say this is normal.")]),
    ("2021-09-06T10:31", "nadia", "New starters get the wrong Wi-Fi password", "Network", "Important", "The welcome sheet has the 2019 one on it.",
     [("2021-09-06T13:02", "sam", {"status": "Closed"}, "Sheet reprinted.")]),
    ("2024-04-18T14:05", "ravi", "Badge reader on 52 needs two taps", "Building", "Minor", "The first tap turns the light red. The second lets you in. Guests give up after one.",
     [("2024-05-02T16:44", "sam", {"status": "In_progress"}, "Reader firmware is from 2011. Vendor no longer exists.")]),
    ("2026-10-27T11:15", "lena", "Laptop fan sounds like a hairdryer on calls", "Laptop", "Important", "Clients have started asking about the weather.", []),
    ("2026-11-30T08:02", "grace", "VPN drops every hour, on the hour", "Network", "Severe", "Everyone on the platform team sees it. It comes straight back, but it kills long builds.",
     [("2026-11-30T09:20", "sam", {"status": "In_progress"}, "Looking at the session timeout on the concentrator.")]),
    ("2026-12-15T16:38", "sam", "Backup tape robot has stopped", "Server", "Critical", "It dropped a tape on Tuesday and hasn't moved since. Nightly backups are going to disk only.", []),
    ("2026-12-22T09:50", "ada", "Spare monitor for the Lisbon visit", "Laptop", "Minor", "One 27-inch monitor, 11 to 15 January.", []),
]

MENU = """<div class="mainmenu"><a href="$home/rptview?rn=1">Open tickets</a> <a href="$home/rptview?rn=2">All tickets</a> <a href="$home/tktnew">New ticket</a></div>"""
CONFIG = {
    "project-name": "Halden Rowe Service Desk", "short-project-name": "HRSD", "remote_user_ok": "1", "index-page": "/rptview?rn=1", "autosync": "0", "timeline-plaintext": "1",
    "header": """<html><head><base href="$baseurl/$current_page" /><title>$<project_name>: $<title></title>
<link rel="stylesheet" href="$home/style.css" type="text/css" media="screen" /></head><body>
<div class="header"><div class="title">$<project_name><small>$<title></small></div><div class="status"><th1>if {[info exists login]} {puts "Signed in as $login"}</th1></div></div>
""" + MENU,
    "footer": """<div class="footer">Service Desk runs on Fossil $release_version. Questions? Ring extension 4400.</div></body></html>""",
    "css": """body { margin: 0; background: #d8dde6; color: #111; font: 12px Verdana, Tahoma, Geneva, sans-serif; }
div.header { background: #2b4a7f; border-bottom: 3px solid #e0a030; color: #fff; padding: 10px 14px; overflow: hidden; }
div.title { float: left; font-size: 17px; font-weight: bold; }
div.title small { display: block; font-size: 11px; font-weight: normal; color: #c9d6ee; }
div.status { float: right; font-size: 11px; color: #c9d6ee; padding-top: 6px; }
div.mainmenu { background: #44639b; padding: 5px 10px; border-bottom: 1px solid #1d3560; }
div.mainmenu a { color: #fff; font-weight: bold; text-decoration: none; padding: 3px 10px; border-right: 1px solid #7f99c8; }
div.mainmenu a:hover { background: #e0a030; }
div.submenu, div.sectionmenu { display: none; }
div.content { background: #fff; border: 1px solid #9aa8c0; margin: 12px; padding: 12px; }
div.footer { color: #56627a; font-size: 10px; text-align: center; padding: 4px 0 14px; }
a { color: #1d4fa3; }
table.report, table { border-collapse: collapse; font-size: 12px; }
table.report { width: 100%; }
table.report td, table.report th { border: 1px solid #b6c0d2; padding: 4px 6px; text-align: left; }
table.report th { background: #e4e9f2; }
td.tktDspLabel { text-align: right; vertical-align: top; color: #44546f; padding: 3px 8px; }
td.tktDspValue { background: #f1f4f9; border: 1px solid #d3dae6; padding: 3px 8px; }
input, select, textarea { font: 12px Verdana, Tahoma, Geneva, sans-serif; }
input[type=submit] { background: #e6e9ef; border: 2px outset #f4f6fa; padding: 3px 14px; }
p.generalError, .tktError { color: #a00; font-weight: bold; }
""",
    "ticket-common": "set type_choices {Laptop Network Printer Meeting_room Building Server}\nset severity_choices {Critical Severe Important Minor}\nset status_choices {Open In_progress Closed}\n",
    "ticket-newpage": """<th1>if {[info exists submit]} {set status Open; set mimetype text/plain; submit_ticket}</th1>
<table><tr><td class="tktDspLabel">What's wrong?</td><td><input type="text" name="title" size="60" value="$<title>" /></td></tr>
<tr><td class="tktDspLabel">Type</td><td><th1>combobox type $type_choices 1</th1></td></tr>
<tr><td class="tktDspLabel">Severity</td><td><th1>combobox severity $severity_choices 1</th1></td></tr>
<tr><td class="tktDspLabel">Details</td><td><textarea name="icomment" cols="60" rows="6">$<icomment></textarea></td></tr>
<tr><td></td><td><input type="submit" name="submit" value="Submit" /></td></tr></table>""",
    "ticket-editpage": """<th1>if {![info exists icomment]} {set icomment {}}
if {[info exists submit]} {set mimetype text/plain; submit_ticket}</th1>
<table><tr><td class="tktDspLabel">Ticket</td><td><b>$<title></b></td></tr>
<tr><td class="tktDspLabel">Status</td><td><th1>combobox status $status_choices 1</th1></td></tr>
<tr><td class="tktDspLabel">Severity</td><td><th1>combobox severity $severity_choices 1</th1></td></tr>
<tr><td class="tktDspLabel">Remark</td><td><textarea name="icomment" cols="60" rows="5">$<icomment></textarea></td></tr>
<tr><td></td><td><input type="submit" name="submit" value="Submit" /></td></tr></table>""",
    "ticket-viewpage": """<table><tr><td class="tktDspLabel">Ticket</td><td class="tktDspValue"><th1>html [string range $tkt_uuid 0 9]</th1></td></tr>
<tr><td class="tktDspLabel">Title</td><td class="tktDspValue"><b>$<title></b></td></tr>
<tr><td class="tktDspLabel">Status</td><td class="tktDspValue">$<status></td></tr>
<tr><td class="tktDspLabel">Type</td><td class="tktDspValue">$<type></td></tr>
<tr><td class="tktDspLabel">Severity</td><td class="tktDspValue">$<severity></td></tr>
<tr><td class="tktDspLabel">Last changed</td><td class="tktDspValue">$<tkt_datetime></td></tr>
<th1>query {SELECT datetime(tkt_mtime) AS xdate, login AS xlogin, icomment AS xcomment FROM ticketchng WHERE tkt_id=$tkt_id AND length(icomment)>0} {
  html "<tr><td class='tktDspLabel'>[htmlize $xlogin]<br /><small>$xdate</small></td><td class='tktDspValue'>[htmlize $xcomment]</td></tr>\\n"
}</th1></table>
<p><a href="$home/tktedit?name=$<tkt_uuid>">Change or close this ticket</a></p>""",
}
COLOR = "CASE WHEN status='Closed' THEN '#dddddd' WHEN severity='Critical' THEN '#f6b8b0' WHEN severity='Severe' THEN '#fbdcae' ELSE '#ffffff' END AS 'bgcolor'"
REPORT = f"SELECT {COLOR}, substr(tkt_uuid,1,10) AS '#', title AS 'Title', type AS 'Type', severity AS 'Severity', status AS 'Status', date(tkt_mtime) AS 'Changed' FROM ticket"


def fossil(*args):
    subprocess.run(["/usr/sbin/chroot", "--userspec=1000:1000", root, "/usr/bin/fossil", *args], check=True, env={"HOME": "/data", "USER": "setup"}, stdout=subprocess.DEVNULL)


def esc(s):
    return s.replace("\\", "\\\\").replace(" ", "\\s").replace("\n", "\\n")


def artifact(when, who, ticket, fields):
    """One change to a ticket, in Fossil's own format: cards in order, then an MD5 of what's above it."""
    cards = [f"D {when}:00.000"] + [f"J {k} {esc(v)}" for k, v in sorted(fields.items())] + [f"K {ticket}", f"U {who}"]
    text = "\n".join(cards) + "\n"
    return (text + f"Z {hashlib.md5(text.encode()).hexdigest()}\n").encode()


db.unlink(missing_ok=True)
fossil("new", "/data/tickets.fossil", "-A", "setup")
d, items = sqlite3.connect(db), []
for when, who, title, kind, severity, text, changes in TICKETS:
    ticket = hashlib.sha1((when + title).encode()).hexdigest()
    base = {"title": title, "type": kind, "severity": severity, "status": "Open", "icomment": text, "mimetype": "text/plain"}
    status = "Open"
    for at, by, fields in [(when, who, base)] + [(at, by, {**f, "icomment": note, "mimetype": "text/plain", "login": by}) for at, by, f, note in changes]:
        body = artifact(at, by, ticket, {**fields, "login": by})
        d.execute("INSERT INTO blob (rcvid, size, uuid, content) VALUES (1, ?, ?, ?)", (len(body), hashlib.sha1(body).hexdigest(), struct.pack(">I", len(body)) + zlib.compress(body, 9)))
        status = fields.get("status", status)
    items.append({"item": f"tkt_{ticket}", "by": f"person_{who}", "attrs": {"title": title, "type": kind, "severity": severity, "status": status}})
for k, v in CONFIG.items():
    d.execute("REPLACE INTO config (name, value, mtime) VALUES (?, ?, 0)", (k, v))
d.execute("DELETE FROM user WHERE login <> 'setup'")
d.execute("UPDATE user SET pw = '*'")  # nobody signs in with a password: the wrapper says who they are
for name in PEOPLE + ["agents"]:
    d.execute("INSERT INTO user (login, pw, cap, info, mtime) VALUES (?, '*', 'chnrw', '', 0)", (name,))
d.execute("DELETE FROM reportfmt")
for n, (title, sql) in enumerate([("Open tickets", REPORT + " WHERE status<>'Closed' ORDER BY tkt_mtime DESC"), ("All tickets", REPORT + " ORDER BY tkt_mtime DESC")], 1):
    d.execute("INSERT INTO reportfmt VALUES (?, 'setup', ?, 0, '', ?)", (n, title, sql))
d.commit()
d.close()
fossil("rebuild", "/data/tickets.fossil")
d = sqlite3.connect(db)
assert d.execute("SELECT count(*) FROM ticket").fetchone()[0] == len(TICKETS)
d.execute("VACUUM")
d.close()
out.mkdir(exist_ok=True)
(out / "tickets.fossil").write_bytes(db.read_bytes())
(out / "items.json").write_text(json.dumps(items, indent=1) + "\n")
print(f"{len(items)} tickets, {db.stat().st_size} bytes")
