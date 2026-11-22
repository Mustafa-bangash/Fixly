export const R1 =
  'Admins cannot choose a provider, accept bids, or change agreed prices. Customers pay providers directly; Fixly does not hold, transfer or refund service payments.'
export const RV = 'Admins cannot write or edit reviews or star ratings.'

const A = (l, c, v) => [l, c, v]

export const INITIAL_M = {
  customers: {
    t: 'Customer Management',
    d: 'Search customers and manage account restrictions.',
    cols: ['ID', 'Name', 'Contact', 'Area', 'Status', 'Joined', 'Requests', 'Completed'],
    st: 4,
    rows: [
      ['C-1001', 'Ayesha Khan', 'ayesha.k@mail.pk', 'F-10, Islamabad', 'Active', '2026-02-11', 6, 4],
      ['C-1002', 'Bilal Ahmed', 'bilal.a@mail.pk', 'Saddar, Rawalpindi', 'Active', '2026-03-02', 3, 2],
      ['C-1003', 'Hina Raza', 'hina.r@mail.pk', 'G-11, Islamabad', 'Restricted', '2026-04-19', 2, 0],
      ['C-1004', 'Usman Tariq', 'usman.t@mail.pk', 'Bahria Town, Rawalpindi', 'Suspended', '2026-05-07', 1, 0],
      ['C-1005', 'Sana Malik', 'sana.m@mail.pk', 'I-8, Islamabad', 'Active', '2026-08-23', 2, 1],
      ['C-1006', 'Farhan Siddiqui', 'farhan.s@mail.pk', 'DHA, Rawalpindi', 'Active', '2026-09-14', 4, 3],
      ['C-1007', 'Maria Aslam', 'maria.a@mail.pk', 'E-11, Islamabad', 'Active', '2026-09-30', 1, 1],
      ['C-1008', 'Tahir Mehmood', 'tahir.m@mail.pk', 'Satellite Town, Rawalpindi', 'Active', '2026-10-21', 2, 0]
    ],
    acts: [
      A('Restrict customer', 4, 'Restricted'),
      A('Remove restriction', 4, 'Active'),
      A('Suspend customer', 4, 'Suspended'),
      A('Remove suspension', 4, 'Active')
    ]
  },
  providers: {
    t: 'All Providers',
    d: 'Directory with verification and account status.',
    cols: ['ID', 'Provider', 'Categories', 'Areas', 'Verification', 'Status', 'Jobs', 'Rating'],
    st: 5,
    rows: [
      ['P-201', 'Imran Electric', 'Electrician', 'Rawalpindi', 'Approved', 'Active', 38, '4.7'],
      ['P-202', 'Zafar Plumbing', 'Plumber', 'Islamabad', 'Approved', 'Active', 52, '4.5'],
      ['P-203', 'Noman Cooling', 'AC Repair', 'Islamabad, Rawalpindi', 'Pending', 'Active', 0, '–'],
      ['P-204', 'Rashid Carpentry', 'Carpenter', 'Rawalpindi', 'Approved', 'Restricted', 14, '3.9'],
      ['P-205', 'Kamran Paint', 'Painter', 'Islamabad', 'Rejected', 'Deactivated', 0, '–'],
      ['P-206', 'Faisal Wiring', 'Electrician', 'Islamabad', 'Approved', 'Active', 21, '4.4'],
      ['P-207', 'Ali Sanitary', 'Plumber', 'Rawalpindi', 'Approved', 'Active', 17, '4.2']
    ],
    acts: [
      A('Restrict', 5, 'Restricted'),
      A('Suspend', 5, 'Suspended'),
      A('Deactivate', 5, 'Deactivated'),
      A('Reinstate', 5, 'Active')
    ]
  },
  verif: {
    t: 'Verification Requests',
    d: 'Documents, individual skills and final approval are separate decisions.',
    cols: ['ID', 'Provider', 'Step', 'Submitted', 'Status'],
    st: 4,
    rows: [
      ['V-31', 'Noman Cooling', 'Identity documents', '2026-11-15', 'Pending'],
      ['V-32', 'Noman Cooling', 'Skill: AC repair', '2026-11-15', 'Pending'],
      ['V-33', 'Sadia Cleaning', 'Identity documents', '2026-11-16', 'Pending'],
      ['V-34', 'Noman Cooling', 'Final provider approval', '2026-11-17', 'Pending']
    ],
    acts: [
      A('Approve', 4, 'Approved'),
      A('Request corrections', 4, 'Corrections requested'),
      A('Reject', 4, 'Rejected')
    ]
  },
  skilltests: {
    t: 'Skill Tests',
    d: 'Schedule tests, record dates and results, then decide each skill.',
    cols: ['ID', 'Provider', 'Skill', 'Test date', 'Status'],
    st: 4,
    rows: [
      ['T-11', 'Noman Cooling', 'AC repair', 'Not scheduled', 'Pending'],
      ['T-12', 'Sadia Cleaning', 'Deep cleaning', '2026-11-21', 'Scheduled'],
      ['T-13', 'Hamza Wiring', 'Wiring', '2026-11-12', 'Test passed']
    ],
    acts: [
      A('Schedule test', 4, 'Scheduled'),
      A('Record pass', 4, 'Test passed'),
      A('Record fail', 4, 'Test failed'),
      A('Approve skill', 4, 'Approved'),
      A('Reject skill', 4, 'Rejected')
    ]
  },
  cats: {
    t: 'Categories & Subcategories',
    d: 'Manage the service hierarchy.',
    cols: ['ID', 'Category', 'Subcategories', 'Open requests', 'Status'],
    st: 4,
    add: ['Category name'],
    rows: [
      ['K-1', 'Plumbing', 'Leaks, Geysers, Drains', 14, 'Active'],
      ['K-2', 'Electrical', 'Wiring, Fans, Switches', 19, 'Active'],
      ['K-3', 'AC Repair', 'Gas refill, Servicing', 9, 'Active'],
      ['K-4', 'Carpentry', 'Doors, Furniture', 3, 'Disabled']
    ],
    acts: [
      A('Disable', 4, 'Disabled'),
      A('Re-enable', 4, 'Active'),
      A('Archive', 4, 'Archived')
    ]
  },
  areas: {
    t: 'Service Areas',
    d: 'Fixly currently serves Islamabad and Rawalpindi only.',
    cols: ['ID', 'Area', 'City', 'Status'],
    st: 3,
    add: ['Area name'],
    rows: [
      ['A-1', 'F-10', 'Islamabad', 'Active'],
      ['A-2', 'G-11', 'Islamabad', 'Active'],
      ['A-3', 'Saddar', 'Rawalpindi', 'Active'],
      ['A-4', 'Bahria Town', 'Rawalpindi', 'Disabled']
    ],
    acts: [A('Disable', 3, 'Disabled'), A('Enable', 3, 'Active')]
  },
  jobs: {
    t: 'Bookings & Jobs',
    d: 'Monitor requests and jobs. Admins review; customers and providers move jobs forward.',
    note: R1,
    cols: ['ID', 'Customer', 'Provider', 'Category', 'Area', 'Status', 'Emergency', 'Attention'],
    st: 5,
    rows: [
      ['J-5001', 'Ayesha Khan', 'Imran Electric', 'Electrical', 'F-10', 'In progress', 'Normal', 'None'],
      ['J-5002', 'Bilal Ahmed', '–', 'Plumbing', 'Saddar', 'Bidding', 'Urgent', 'None'],
      ['J-5003', 'Hina Raza', 'Zafar Plumbing', 'Plumbing', 'G-11', 'Provider assigned', 'Normal', 'Delayed'],
      ['J-5004', 'Sana Malik', '–', 'AC Repair', 'I-8', 'Bidding', 'Normal', 'Zero bids'],
      ['J-5005', 'Usman Tariq', 'Rashid Carpentry', 'Carpentry', 'Bahria Town', 'Completed', 'Normal', 'None'],
      ['J-5006', 'Farhan Siddiqui', '–', 'Electrical', 'DHA', 'Bidding', 'Normal', 'None'],
      ['J-5007', 'Maria Aslam', 'Faisal Wiring', 'Electrical', 'E-11', 'In progress', 'Urgent', 'None']
    ],
    acts: [
      A('Mark for review (delayed)', 7, 'Needs review'),
      A('Contact customer', -1),
      A('Contact provider', -1),
      A('Review cancellation', -1),
      A('Cancel job', 5, 'Cancelled'),
      A('Reopen bidding (platform fault)', 5, 'Bidding reopened')
    ]
  },
  bids: {
    t: 'Bidding Management',
    d: 'Inspect bids and revisions. Admins cannot create or edit bids, or pick a winner.',
    note: R1,
    cols: ['Request', 'Category', 'Bids', 'Provider (latest bid, PKR)', 'Revisions', 'Status', 'Flag'],
    st: 5,
    rows: [
      ['J-5002', 'Plumbing', 3, 'Zafar 4,500 · Ali 5,200', 1, 'Open', 'None'],
      ['J-5006', 'Electrical', 2, 'Imran 3,000 · Faisal 600', 2, 'Open', 'Flagged'],
      ['J-5004', 'AC Repair', 0, '–', 0, 'Open', 'None'],
      ['J-5003', 'Plumbing', 4, 'Zafar 6,000', 3, 'Closed', 'None']
    ],
    acts: [
      A('Record warning', 6, 'Warning recorded'),
      A('Remove policy-breaking bid', 6, 'Bid removed'),
      A('Restrict provider', 6, 'Provider restricted'),
      A('Reopen bidding (platform fault)', 5, 'Reopened')
    ]
  },
  svcpay: {
    t: 'Service Payments',
    d: 'Customers pay providers directly. Fixly only tracks confirmations.',
    note: 'Notice: Fixly does not hold escrow or transfer service payments directly. This ledger tracks payment confirmation status.',
    cols: ['Job', 'Customer', 'Provider', 'Amount (PKR)', 'Reported', 'Status'],
    st: 5,
    rows: [
      ['J-5005', 'Usman Tariq', 'Rashid Carpentry', '8,000', '2026-11-14', 'Confirmed'],
      ['J-5001', 'Ayesha Khan', 'Imran Electric', '3,500', '2026-11-16', 'Mismatch'],
      ['J-4990', 'Sana Malik', 'Zafar Plumbing', '–', '–', 'Missing confirmation']
    ],
    acts: [A('Follow up with both parties', 5, 'Follow-up sent'), A('Add admin note', -1)]
  },
  commission: {
    t: 'Provider Commissions',
    d: 'Money owed to Fixly, tracked separately from service payments.',
    note: 'Commission calculations follow the standard Fixly platform fee policy.',
    cols: ['Provider', 'Job', 'Commission', 'Reported', 'Confirmed', 'Outstanding', 'Status'],
    st: 6,
    rows: [
      ['Imran Electric', 'J-5001', '350', '350', '0', '350', 'Unpaid'],
      ['Zafar Plumbing', 'J-4990', '600', '600', '400', '200', 'Partially paid'],
      ['Rashid Carpentry', 'J-5005', '800', '800', '800', '0', 'Paid']
    ],
    acts: [A('Record correction', 6, 'Correction recorded'), A('Flag discrepancy', 6, 'Under review')]
  },
  reviews: {
    t: 'Reviews & Ratings',
    d: 'Moderate reported reviews. Stars and text are never editable.',
    note: RV,
    cols: ['ID', 'Customer', 'Provider', 'Stars', 'Review', 'Reported', 'Moderation'],
    st: 6,
    rows: [
      ['RV-1', 'Ayesha Khan', 'Imran Electric', 5, 'Quick and tidy work.', 'No', 'Visible'],
      ['RV-2', 'Bilal Ahmed', 'Zafar Plumbing', 1, 'Abusive text about the provider.', 'Yes', 'Visible'],
      ['RV-3', 'Hina Raza', 'Rashid Carpentry', 2, 'Late by two days.', 'Yes', 'Text hidden']
    ],
    acts: [
      A('Keep review', 6, 'Visible'),
      A('Hide text, keep stars', 6, 'Text hidden'),
      A('Remove review', 6, 'Removed'),
      A('Restore review', 6, 'Visible')
    ]
  },
  cases: {
    t: 'All Cases',
    d: 'Complaints, disputes and safety reports.',
    cols: ['ID', 'Type', 'Customer', 'Provider', 'Job', 'Priority', 'Status'],
    st: 6,
    rows: [
      ['CS-71', 'Safety issue', 'Hina Raza', 'Zafar Plumbing', 'J-5003', 'High', 'Open'],
      ['CS-72', 'Payment disagreement', 'Ayesha Khan', 'Imran Electric', 'J-5001', 'Medium', 'Under review'],
      ['CS-73', 'Cancellation complaint', 'Sana Malik', '–', 'J-5004', 'Low', 'Open'],
      ['CS-74', 'Service dispute', 'Usman Tariq', 'Rashid Carpentry', 'J-5005', 'Medium', 'Closed']
    ],
    acts: [
      A('Start review', 6, 'Under review'),
      A('Contact both parties', -1),
      A('Request more information', 6, 'Awaiting info'),
      A('Add internal note', -1),
      A('Record finding', -1),
      A('Record decision', 6, 'Decision recorded'),
      A('Close case', 6, 'Closed'),
      A('Reopen case', 6, 'Reopened')
    ],
    note: 'Outcomes: no action, warning, restriction, job cancellation, review moderation, valid warranty repair. No Fixly refunds.'
  },
  warranty: {
    t: 'Warranty Claims',
    d: 'Warranty cases and follow-up.',
    cols: ['ID', 'Customer', 'Provider', 'Job', 'Status'],
    st: 4,
    rows: [
      ['W-11', 'Bilal Ahmed', 'Zafar Plumbing', 'J-4950', 'Open'],
      ['W-12', 'Ayesha Khan', 'Imran Electric', 'J-4921', 'Valid repair']
    ],
    acts: [
      A('Start review', 4, 'Under review'),
      A('Record valid warranty repair', 4, 'Valid repair'),
      A('Record no action', 4, 'No action'),
      A('Add internal note', -1)
    ]
  }
}

export const NAV = [
  { key: 'dashboard', label: 'Dashboard', icon: 'dash', path: '/dashboard' },
  { key: 'customers', label: 'Customer Management', icon: 'users', path: '/customers' },
  {
    key: 'providers_group',
    label: 'Service Providers',
    icon: 'tool',
    children: [
      { key: 'providers', label: 'All Providers', path: '/providers' },
      { key: 'verif', label: 'Verification Requests', path: '/verification' },
      { key: 'skilltests', label: 'Skill Tests', path: '/skill-tests' }
    ]
  },
  {
    key: 'services_group',
    label: 'Services & Categories',
    icon: 'layers',
    children: [
      { key: 'cats', label: 'Categories & Subcategories', path: '/categories' },
      { key: 'areas', label: 'Service Areas', path: '/service-areas' }
    ]
  },
  { key: 'jobs', label: 'Bookings & Jobs', icon: 'brief', path: '/bookings' },
  { key: 'bids', label: 'Bidding Management', icon: 'scale', path: '/bidding' },
  {
    key: 'payments_group',
    label: 'Payments & Commission',
    icon: 'wallet',
    children: [
      { key: 'svcpay', label: 'Service Payments', path: '/payments' },
      { key: 'commission', label: 'Provider Commissions', path: '/commissions' }
    ]
  },
  { key: 'reviews', label: 'Reviews & Ratings', icon: 'star', path: '/reviews' },
  {
    key: 'disputes_group',
    label: 'Complaints & Disputes',
    icon: 'alert',
    children: [
      { key: 'cases', label: 'All Cases', path: '/disputes' },
      { key: 'warranty', label: 'Warranty Claims', path: '/warranty' }
    ]
  },
  { key: 'reports', label: 'Reports & Analytics', icon: 'chart', path: '/reports' },
  { key: 'log', label: 'Admin Activity Log', icon: 'clock', path: '/activity-log' },
  { key: 'settings', label: 'Settings', icon: 'gear', path: '/settings' }
]

export const D = {
  m: ['Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov'],
  isb: {
    req: [190, 205, 220, 238, 246, 252],
    done: [140, 152, 166, 178, 186, 190],
    canc: [16, 17, 19, 20, 22, 23],
    zb: [9, 10, 11, 12, 12, 13],
    pay: [520, 560, 610, 650, 690, 720],
    pc: [8, 9, 9, 10, 11, 10],
    owed: [52, 56, 62, 67, 71, 75],
    conf: [43, 46, 52, 55, 56, 58]
  },
  rwp: {
    req: [120, 132, 141, 152, 163, 168],
    done: [92, 100, 108, 116, 121, 120],
    canc: [10, 11, 12, 13, 14, 15],
    zb: [6, 7, 7, 8, 9, 9],
    pay: [380, 410, 440, 470, 500, 520],
    pc: [5, 6, 6, 7, 7, 7],
    owed: [36, 39, 42, 45, 47, 49],
    conf: [27, 30, 33, 35, 36, 38]
  }
}

export const INITIAL_LOG = [
  {
    t: '2026-11-17 16:20',
    a: 'Record warning',
    m: 'Bidding Management',
    rec: 'J-5006',
    why: 'Bid far below market, repeated pattern',
    res: 'Warning recorded'
  },
  {
    t: '2026-11-16 11:05',
    a: 'Approve',
    m: 'Verification Requests',
    rec: 'V-29',
    why: 'Documents match profile photo',
    res: 'Status → Approved'
  },
  {
    t: '2026-11-15 09:40',
    a: 'Hide text, keep stars',
    m: 'Reviews & Ratings',
    rec: 'RV-3',
    why: 'Contains personal phone number',
    res: 'Status → Text hidden'
  }
]

export const tone = (v) => {
  const s = String(v).toLowerCase()
  if (
    /unpaid|partially|mismatch|missing|pending|scheduled|bidding|open|review|awaiting|corrections|delayed|zero|follow|progress|assigned|text hidden|needs|correction rec|reopened|medium/.test(
      s
    )
  )
    return 'wn'
  if (
    /reject|suspend|cancel|restrict|flag|deactiv|removed|failed|warning|disabled|archiv|urgent|high/.test(
      s
    )
  )
    return 'er'
  if (
    /approved|active|completed|confirmed|paid|visible|passed|valid|closed|enabled|no action|decision/.test(
      s
    )
  )
    return 'ok'
  return ''
}

export const sum = (arr) => arr.reduce((x, y) => x + y, 0)
export const pkr = (n) => 'PKR ' + Math.round(n).toLocaleString('en-PK')

export const ag = (a, k, n = 6) =>
  D.m
    .map(
      (_, i) =>
        (a !== 'Rawalpindi' ? D.isb[k][i] : 0) + (a !== 'Islamabad' ? D.rwp[k][i] : 0)
    )
    .slice(-n)
