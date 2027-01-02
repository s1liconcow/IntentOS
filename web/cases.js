// What each engine starts from: made-up cases for a made-up company. crates/engines reads this same file in its
// tests, so what's between the outermost braces has to stay plain JSON.
export const CASES = {
  "hunt": {
    "lines": [
      "fn late_fee(owed, days, tier)",
      "let grace = 5",
      "if days <= grace: return 0",
      "let late = days - grace",
      "let rate = 12",
      "if tier == 2: rate = 10",
      "let fee = owed * rate * late / 10000",
      "let most = owed / 10",
      "return max(250, min(fee, most))"
    ],
    "changes": [
      {"by": "person_ada", "says": "Tidy the comments"},
      {"by": "person_grace", "says": "Raise the daily rate", "line": 4, "text": "let rate = 15"},
      {"by": "agent_forge07", "says": "Add request tracing"},
      {"by": "person_ada", "says": "Cheaper rate for hotels", "line": 5, "text": "if tier == 2: rate = 12"},
      {"by": "person_ravi", "says": "Upgrade the web server"},
      {"by": "agent_forge07", "says": "Translate the emails"},
      {"by": "person_ada", "says": "Cap the fee at 8%", "line": 7, "text": "let most = owed * 8 / 100"},
      {"by": "person_grace", "says": "Retry failed payments"},
      {"by": "person_ada", "says": "Faster invoice list"},
      {"by": "agent_forge07", "says": "Tidy the settings page"},
      {"by": "person_grace", "says": "Log slow queries"},
      {"by": "person_ada", "says": "Show fees in euros"},
      {"by": "person_ravi", "says": "Turn on the new search"},
      {"by": "agent_forge07", "says": "Give rail customers ten days' grace", "line": 2, "text": "if days < grace + 5 * (tier == 3): return 0"},
      {"by": "person_grace", "says": "Count rail days from the later date", "line": 3, "text": "let late = days - grace - 5 * (tier == 3)"},
      {"by": "person_ada", "says": "New invoice template"},
      {"by": "person_grace", "says": "Smaller images"},
      {"by": "agent_forge07", "says": "Update the help pages"},
      {"by": "person_ada", "says": "Round fees down", "line": 6, "text": "let fee = owed * late * rate / 10000"},
      {"by": "person_ravi", "says": "Rotate the keys"},
      {"by": "person_ada", "says": "Dark mode for invoices"},
      {"by": "person_grace", "says": "Speed up sign-in"}
    ],
    "tests": [
      {"name": "Paid on day 5, the last free day, owes nothing", "args": [100000, 5, 1], "want": 0},
      {"name": "Paid on day 4 owes nothing", "args": [100000, 4, 1], "want": 0},
      {"name": "Paid on day 15 owes ten days' fee", "args": [100000, 15, 1], "want": 1500, "since": 2},
      {"name": "A hotel pays the cheaper rate", "args": [100000, 15, 2], "want": 1200, "since": 4},
      {"name": "The fee stops at 8%", "args": [100000, 400, 1], "want": 8000, "since": 7},
      {"name": "Rail paid on day 9 owes nothing", "args": [100000, 9, 3], "want": 0, "since": 14},
      {"name": "Rail paid on day 10 owes nothing", "args": [100000, 10, 3], "want": 0, "since": 14},
      {"name": "Rail paid on day 12 owes two days' fee", "args": [100000, 12, 3], "want": 300, "since": 15}
    ]
  },
  "release": {
    "traffic": 12000,
    "old": {"id": "Build 411", "says": "Live since Tuesday", "errors": 32, "slowest": 410},
    "new": [
      {"id": "Build 433", "says": "New invoice template, rail grace days", "errors": 118, "slowest": 402},
      {"id": "Build 434", "says": "The same, with the late fee repaired", "errors": 30, "slowest": 398}
    ],
    "trying": 0,
    "share": 1,
    "minutes": 5,
    "errors": 50,
    "slower": 15
  },
  "planner": {
    "days": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
    "hours": ["9:00", "10:00", "11:00", "12:00", "1:00", "2:00", "3:00", "4:00"],
    "rooms": 2,
    "people": [
      {
        "id": "person_grace",
        "asks": ["Systems", "Values"],
        "most": 3,
        "busy": [0, 1, 8, 9, 10, 19, 20, 24, 25, 27, 29, 38, 39],
        "holds": [{"slot": 13, "what": "Focus time", "mind": 2}, {"slot": 26, "what": "Roadmap review", "mind": 5}]
      },
      {
        "id": "person_ravi",
        "asks": ["Systems", "Leadership"],
        "most": 2,
        "busy": [2, 3, 10, 11, 13, 14, 15, 16, 17, 24, 26, 28, 29, 30, 32, 33],
        "holds": [{"slot": 27, "what": "Board prep", "mind": 5}, {"slot": 12, "what": "Team lunch", "mind": 3}]
      },
      {
        "id": "person_ada",
        "asks": ["Coding"],
        "most": 3,
        "busy": [4, 5, 8, 18, 24, 30, 34, 35],
        "holds": [{"slot": 14, "what": "Focus time", "mind": 1}, {"slot": 27, "what": "Pairing with App builder", "mind": 2}]
      },
      {
        "id": "person_nadia",
        "asks": ["Values"],
        "most": 3,
        "busy": [0, 9, 10, 12, 13, 21, 25, 26, 27, 30, 36],
        "holds": [{"slot": 28, "what": "1:1 with Sam", "mind": 3}]
      },
      {
        "id": "person_lena",
        "asks": ["Customers"],
        "most": 2,
        "busy": [0, 1, 2, 3, 4, 6, 7, 11, 16, 17, 18, 20, 21, 22, 23, 31],
        "holds": [{"slot": 5, "what": "Call with Calder Foods", "mind": 4}, {"slot": 19, "what": "Pipeline tidy-up", "mind": 1}]
      }
    ],
    "candidates": [
      {"name": "Ines Duarte", "role": "Site reliability engineer", "asks": ["Coding", "Systems", "Leadership", "Values"], "days": [1, 3], "from": 2, "to": 6},
      {"name": "Kwame Asante", "role": "Customer engineer", "asks": ["Coding", "Customers", "Values"], "days": [0, 2], "from": 0, "to": 7},
      {"name": "Yuki Sato", "role": "Machine learning engineer", "asks": ["Coding", "Systems", "Values"], "days": [3, 4], "from": 0, "to": 4}
    ],
    "moved": []
  },
  "pay": {
    "pool": 54000,
    "bands": {"Engineer 2": [98000, 128000], "Engineer 3": [122000, 158000], "Analyst 2": [72000, 94000]},
    "people": [
      {"name": "Rosa Iturbe", "level": "Engineer 2", "rating": 3, "salary": 104000},
      {"name": "Callum Reid", "level": "Engineer 2", "rating": 2, "salary": 112000},
      {"name": "Mina Farahani", "level": "Engineer 2", "rating": 2, "salary": 99500},
      {"name": "Jonas Weil", "level": "Engineer 2", "rating": 1, "salary": 116500},
      {"name": "Priya Raman", "level": "Engineer 3", "rating": 3, "salary": 133000},
      {"name": "Otis Blake", "level": "Engineer 3", "rating": 3, "salary": 149000},
      {"name": "Hanne Solberg", "level": "Engineer 3", "rating": 2, "salary": 138500},
      {"name": "Dario Conti", "level": "Engineer 3", "rating": 2, "salary": 127000},
      {"name": "Amara Obi", "level": "Analyst 2", "rating": 3, "salary": 78000},
      {"name": "Felix Braun", "level": "Analyst 2", "rating": 2, "salary": 71000},
      {"name": "Lucia Ferri", "level": "Analyst 2", "rating": 2, "salary": 77500}
    ],
    "raises": [600, 350, 350, 150, 600, 600, 350, 350, 600, 350, 350],
    "apart": 700
  },
  "copy": {
    "text": "Planner is the best way to run maintenance across every site you own.\n\nTeams that switch cut unplanned downtime by 45% and get their first schedule live in 9 days. Northgate Rail now plans 1,400 jobs a week with it, and never misses one.\n\nIt connects to the systems you already have, so there is nothing to install, no consultants to hire, no data to move by hand and no long project to sit through before the first crew goes out with a plan they can trust.\n\nSee it on your own sites in a 30 minute call.",
    "words": 85,
    "facts": [
      {"says": "Unplanned downtime fell in the Isola Hotels pilot", "value": 3800, "unit": "percent", "source": "Pilot report, October"},
      {"says": "Median time to a first live schedule", "value": 1200, "unit": "days", "source": "Product analytics, 2026"},
      {"says": "Jobs planned a week at Northgate Rail", "value": 140000, "unit": "jobs", "source": "Customer review, November"},
      {"says": "Length of a first demo", "value": 3000, "unit": "minutes", "source": "Sales handbook"},
      {"says": "Systems it connects to", "value": 2600, "unit": "systems", "source": "Product docs"}
    ],
    "names": [{"name": "Isola Hotels", "agreed": true, "instead": "a hotel group"}, {"name": "Northgate Rail", "agreed": false, "instead": "A national rail operator"}]
  },
  "mix": {
    "total": 60000,
    "channels": [
      {"name": "Search ads", "past": [[6000, 82], [8000, 96], [9500, 111], [12000, 123], [14000, 132], [18000, 156]]},
      {"name": "Trade shows", "past": [[10000, 31], [15000, 41], [22000, 54], [26000, 56], [30000, 64], [24000, 54]]},
      {"name": "Partner email", "past": [[1000, 32], [1500, 41], [2500, 56], [3000, 68], [4000, 78], [3500, 72]]},
      {"name": "LinkedIn", "past": [[4000, 33], [6000, 42], [8000, 52], [11000, 67], [9000, 59], [13000, 77]]},
      {"name": "Podcasts", "past": [[2000, 20], [3000, 25], [4500, 35], [5000, 38], [6000, 42], [4000, 31]]}
    ],
    "plan": [12000, 30000, 2000, 10000, 6000]
  },
  "matching": {
    "close": 31,
    "fee": 5000,
    "bank": [
      {"id": "b1", "day": 2, "text": "ISOLA HOTELS SPA REF 2291", "cents": 2400000},
      {"id": "b2", "day": 3, "text": "HETZNER ONLINE", "cents": -480000},
      {"id": "b3", "day": 5, "text": "COPPERLINE IT LTD", "cents": -1240000},
      {"id": "b4", "day": 7, "text": "DEPOSIT BATCH 118", "cents": 1893000},
      {"id": "b5", "day": 9, "text": "DOVETAIL OFFICE", "cents": -124000},
      {"id": "b6", "day": 12, "text": "PAYROLL RUN 12", "cents": -18642000},
      {"id": "b7", "day": 14, "text": "PELL HARROW LLP", "cents": 1172500},
      {"id": "b8", "day": 15, "text": "WIRE FEE", "cents": -2500},
      {"id": "b9", "day": 18, "text": "ATLAS COURIERS", "cents": -31840},
      {"id": "b10", "day": 19, "text": "CALDER FOODS WIRE", "cents": 698500},
      {"id": "b11", "day": 16, "text": "DOVETAIL OFFICE", "cents": -124000},
      {"id": "b12", "day": 23, "text": "HARBOR WATER", "cents": -87320},
      {"id": "b13", "day": 24, "text": "RENT 52 HARBOR STREET", "cents": -4200000},
      {"id": "b14", "day": 27, "text": "DEPOSIT BATCH 121", "cents": 946000},
      {"id": "b15", "day": 29, "text": "LUMEN POWER", "cents": -159630},
      {"id": "b16", "day": 30, "text": "CARD SETTLEMENT", "cents": -221075}
    ],
    "books": [
      {"id": "k1", "day": 1, "text": "Isola Hotels, invoice 2291", "cents": 2400000},
      {"id": "k2", "day": 2, "text": "Hetzner, build machines", "cents": -480000},
      {"id": "k3", "day": 5, "text": "Copperline IT, workstations", "cents": -1240000},
      {"id": "k4", "day": 6, "text": "Oriel Shipping, invoice 2287", "cents": 750000},
      {"id": "k5", "day": 6, "text": "Vantage Clinics, invoice 2288", "cents": 618000},
      {"id": "k6", "day": 7, "text": "Brightwater, invoice 2290", "cents": 525000},
      {"id": "k7", "day": 9, "text": "Dovetail Office, light laptop", "cents": -124000},
      {"id": "k8", "day": 12, "text": "Payroll, December", "cents": -18642000},
      {"id": "k9", "day": 13, "text": "Pell & Harrow, invoice 2294", "cents": 1172500},
      {"id": "k10", "day": 17, "text": "Atlas Couriers", "cents": -31840},
      {"id": "k11", "day": 18, "text": "Calder Foods, invoice 2296", "cents": 701000},
      {"id": "k12", "day": 22, "text": "Harbor Water", "cents": -87320},
      {"id": "k13", "day": 24, "text": "Rent, Harbor Street", "cents": -4200000},
      {"id": "k14", "day": 26, "text": "Oriel Shipping, invoice 2299", "cents": 516000},
      {"id": "k15", "day": 26, "text": "Isola Hotels, change order", "cents": 430000},
      {"id": "k16", "day": 28, "text": "Lumen Power", "cents": -156930},
      {"id": "k17", "day": 30, "text": "Company cards, December", "cents": -221075},
      {"id": "k18", "day": 30, "text": "Northgate Rail, invoice 2303", "cents": 1530000}
    ],
    "claims": []
  },
  "cash": {
    "opening": 505000,
    "floor": 250000,
    "risk": 500,
    "money_in": [
      {"who": "Isola Hotels", "amount": 96000, "week": 2, "every": 0, "late": 20},
      {"who": "Northgate Rail", "amount": 184000, "week": 4, "every": 0, "late": 55},
      {"who": "Vantage Clinics", "amount": 120000, "week": 6, "every": 0, "late": 35},
      {"who": "Pell & Harrow", "amount": 47000, "week": 3, "every": 0, "late": 25},
      {"who": "Oriel Shipping", "amount": 62500, "week": 7, "every": 0, "late": 40},
      {"who": "Monthly subscriptions", "amount": 138000, "week": 1, "every": 4, "late": 10}
    ],
    "money_out": [
      {"who": "Payroll", "amount": 186000, "week": 1, "every": 4, "late": 0},
      {"who": "Rent", "amount": 42000, "week": 0, "every": 4, "late": 0},
      {"who": "Cloud and tools", "amount": 31000, "week": 2, "every": 4, "late": 0},
      {"who": "Quarterly tax", "amount": 94000, "week": 5, "every": 0, "late": 0},
      {"who": "Trade show deposit", "amount": 48000, "week": 3, "every": 0, "late": 0},
      {"who": "Insurance", "amount": 36000, "week": 6, "every": 0, "late": 0},
      {"who": "Everything else", "amount": 9000, "week": 0, "every": 1, "late": 0}
    ],
    "levers": [
      {"says": "Call Northgate Rail about its invoice", "cost": 0, "does": "chase", "who": "Northgate Rail"},
      {"says": "Offer Vantage Clinics 1% to pay on time", "cost": 1200, "does": "chase", "who": "Vantage Clinics"},
      {"says": "Pay the trade show deposit four weeks later", "cost": 900, "does": "delay", "who": "Trade show deposit", "by": 4},
      {"says": "Spread the insurance to spring", "cost": 1400, "does": "delay", "who": "Insurance", "by": 7},
      {"says": "Draw $150,000 on the credit line", "cost": 3800, "does": "borrow", "by": 150000}
    ],
    "pulled": []
  },
  "quote": {
    "items": [
      {"name": "Planner", "price": 1450, "cost": 430},
      {"name": "Parts and stock", "price": 520, "cost": 170},
      {"name": "Sensor feed", "price": 680, "cost": 390, "must": true},
      {"name": "Weekend support", "price": 310, "cost": 205}
    ],
    "without": [],
    "sites": 34,
    "years": 1,
    "advance": false,
    "reference": false,
    "extra": 1200,
    "keep": 5600,
    "budget": 80000
  }
};
