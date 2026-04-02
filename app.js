'use strict';

const SNAPSHOT_API = 'https://hub.snapshot.org/graphql';
const REFRESH_MS = 90_000;

// Curated top DAO spaces
const TOP_SPACE_IDS = [
  'uniswap', 'aave.eth', 'compound-governance.eth', 'ens.eth',
  'gitcoindao.eth', 'balancer.eth', 'curve.eth', 'sushigov.eth',
  'yearn', 'lido-snapshot.eth', 'arbitrumfoundation.eth', 'optimismfoundation.eth',
  'safe.eth', 'snapshot.dcl.eth', 'gnosis.eth', 'apecoin.eth',
  'opcollective.eth', 'dydx.eth', 'radicle.eth', 'frax.eth',
  'silo-dao.eth', 'beets.eth', 'moonbeam-foundation.eth', 'across-protocol.eth'
];

let allProposals = [];
let filteredProposals = [];
let spaceMap = {};
let currentFilter = 'active';
let currentSort = 'created';
let searchQuery = '';
let displayCount = 20;
let activityChart = null;
let outcomeChart = null;

// ─── GraphQL Queries ───────────────────────────────────────────────────────────

async function gql(query, variables = {}) {
  const res = await fetch(SNAPSHOT_API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables })
  });
  if (!res.ok) throw new Error(`Snapshot API error: ${res.status}`);
  const data = await res.json();
  if (data.errors) throw new Error(data.errors[0].message);
  return data.data;
}

async function fetchProposals(state) {
  const where = state === 'all' ? {} : { state };
  const query = `
    query Proposals($where: ProposalWhere, $first: Int) {
      proposals(first: $first, skip: 0, where: $where, orderBy: "created", orderDirection: desc) {
        id title state votes start end created
        scores scores_total quorum
        choices
        space { id name avatar members }
      }
    }
  `;
  const data = await gql(query, { where, first: 100 });
  return data.proposals || [];
}

async function fetchSpaces() {
  const query = `
    query Spaces($ids: [String]) {
      spaces(first: 50, where: { id_in: $ids }, orderBy: "proposalsCount", orderDirection: desc) {
        id name avatar members proposalsCount votesCount
      }
    }
  `;
  const data = await gql(query, { ids: TOP_SPACE_IDS });
  const spaces = data.spaces || [];
  spaces.forEach(s => { spaceMap[s.id] = s; });
  return spaces;
}

// ─── Data Refresh ─────────────────────────────────────────────────────────────

async function loadAll() {
  setRefreshSpinning(true);
  try {
    const [active, closed, spaces] = await Promise.all([
      fetchProposals('active'),
      fetchProposals('closed'),
      fetchSpaces()
    ]);

    // Merge and deduplicate
    const seen = new Set();
    allProposals = [];
    for (const p of [...active, ...closed]) {
      if (!seen.has(p.id)) { seen.add(p.id); allProposals.push(p); }
    }

    updateHeaderStats(active, spaces);
    applyFilters();
    renderTopDAOs(spaces);
    renderEndingSoon(active);
    renderActivityChart(active);
    renderOutcomeChart(closed.slice(0, 50));
  } catch (err) {
    console.error('Load error:', err);
    document.getElementById('proposals-grid').innerHTML =
      `<div class="empty-state"><div class="empty-icon">⚠️</div><p>Failed to load governance data. Retrying soon...</p></div>`;
  } finally {
    setRefreshSpinning(false);
  }
}

function setRefreshSpinning(v) {
  const btn = document.getElementById('refresh-btn');
  btn.classList.toggle('spinning', v);
}

// ─── Stats ─────────────────────────────────────────────────────────────────────

function updateHeaderStats(active, spaces) {
  document.getElementById('active-count').textContent = active.length;
  document.getElementById('dao-count').textContent = spaces.length;
  const totalVotes = allProposals.reduce((s, p) => s + (p.votes || 0), 0);
  document.getElementById('total-votes').textContent = fmtNum(totalVotes);
}

// ─── Filters & Sort ────────────────────────────────────────────────────────────

function applyFilters() {
  let list = [...allProposals];

  // State filter
  if (currentFilter !== 'all') {
    list = list.filter(p => p.state === currentFilter);
  }

  // Search
  if (searchQuery) {
    const q = searchQuery.toLowerCase();
    list = list.filter(p =>
      p.title.toLowerCase().includes(q) ||
      (p.space?.name || '').toLowerCase().includes(q) ||
      (p.space?.id || '').toLowerCase().includes(q)
    );
  }

  // Sort
  if (currentSort === 'end') {
    list.sort((a, b) => a.end - b.end);
  } else if (currentSort === 'votes') {
    list.sort((a, b) => (b.votes || 0) - (a.votes || 0));
  } else {
    list.sort((a, b) => b.created - a.created);
  }

  filteredProposals = list;
  displayCount = 20;
  renderProposals();
}

// ─── Proposals Render ──────────────────────────────────────────────────────────

function renderProposals() {
  const grid = document.getElementById('proposals-grid');
  const title = document.getElementById('proposals-title');
  const countBadge = document.getElementById('proposals-count');
  const loadMoreBtn = document.getElementById('load-more-btn');

  title.textContent = currentFilter === 'active' ? 'Active Proposals'
    : currentFilter === 'closed' ? 'Recently Closed' : 'All Proposals';
  countBadge.textContent = filteredProposals.length;

  const slice = filteredProposals.slice(0, displayCount);

  if (slice.length === 0) {
    grid.innerHTML = `<div class="empty-state"><div class="empty-icon">🔍</div><p>No proposals found.</p></div>`;
    loadMoreBtn.style.display = 'none';
    return;
  }

  grid.innerHTML = slice.map(renderProposalCard).join('');
  loadMoreBtn.style.display = filteredProposals.length > displayCount ? 'block' : 'none';

  // Animate bars after DOM insert
  requestAnimationFrame(() => {
    document.querySelectorAll('.vote-bar-fill').forEach(bar => {
      const target = bar.dataset.pct || '0';
      bar.style.width = target + '%';
    });
  });
}

function renderProposalCard(p) {
  const space = p.space || {};
  const spaceName = space.name || space.id || 'Unknown DAO';
  const avatar = space.avatar || '';
  const avatarHtml = avatar
    ? `<img class="dao-avatar" src="${escHtml(avatar)}" onerror="this.style.display='none'" alt="" />`
    : `<div class="dao-avatar">${spaceName.charAt(0).toUpperCase()}</div>`;

  const stateCls = p.state === 'active' ? 'active' : p.state === 'pending' ? 'pending' : 'closed';

  const now = Date.now() / 1000;
  const remaining = p.end - now;
  let timeBadge = '';
  if (p.state === 'active') {
    timeBadge = `<span class="time-badge${remaining < 3600 ? ' very-urgent' : remaining < 86400 ? ' urgent' : ''}">
      ${remaining < 0 ? 'Ended' : '⏱ ' + fmtDuration(remaining)}
    </span>`;
  } else {
    timeBadge = `<span class="time-badge">Ended ${fmtAgo(p.end)}</span>`;
  }

  // Build vote bars
  const voteBars = buildVoteBars(p);

  return `
    <div class="proposal-card state-${stateCls}" onclick="openProposal('${escHtml(p.id)}')">
      <div class="proposal-header">
        <div class="proposal-meta">
          <span class="dao-badge">${avatarHtml} ${escHtml(spaceName)}</span>
          <span class="state-badge ${stateCls}">${p.state}</span>
          ${timeBadge}
        </div>
      </div>
      <div class="proposal-title">${escHtml(p.title)}</div>
      <div class="vote-section">
        ${voteBars}
      </div>
    </div>
  `;
}

function buildVoteBars(p) {
  const scores = p.scores || [];
  const total = p.scores_total || scores.reduce((a, b) => a + b, 0) || 1;
  const choices = p.choices || [];

  if (scores.length === 0) {
    return `<div class="vote-footer"><span>${fmtNum(p.votes || 0)} votes</span></div>`;
  }

  // For standard For/Against/Abstain (3 choices), or first 3 choices
  const displayCount = Math.min(choices.length, 3);
  const barClasses = ['for', 'against', 'abstain', 'other', 'other'];

  let barsHtml = '<div class="vote-bars">';
  for (let i = 0; i < displayCount; i++) {
    const pct = total > 0 ? (scores[i] / total * 100) : 0;
    const label = choices[i] || `Choice ${i + 1}`;
    barsHtml += `
      <div class="vote-row">
        <span class="vote-label" title="${escHtml(label)}">${escHtml(truncate(label, 8))}</span>
        <div class="vote-bar-track">
          <div class="vote-bar-fill ${barClasses[i]}" style="width:0%" data-pct="${pct.toFixed(1)}"></div>
        </div>
        <span class="vote-pct">${pct.toFixed(1)}%</span>
      </div>
    `;
  }
  barsHtml += '</div>';

  // Outcome pill for closed
  let outcomeHtml = '';
  if (p.state === 'closed' && scores.length >= 2) {
    const passed = scores[0] > scores[1];
    outcomeHtml = `<span class="outcome-pill ${passed ? 'passed' : 'failed'}">${passed ? '✓ Passed' : '✗ Failed'}</span>`;
  }

  barsHtml += `<div class="vote-footer">
    <span>${fmtNum(p.votes || 0)} votes · ${fmtNum(Math.round(total))} tokens</span>
    ${outcomeHtml}
  </div>`;

  return barsHtml;
}

// ─── Top DAOs ──────────────────────────────────────────────────────────────────

function renderTopDAOs(spaces) {
  const list = document.getElementById('top-daos-list');

  // Count active proposals per space from allProposals
  const activeCount = {};
  allProposals.forEach(p => {
    if (p.state === 'active') {
      const id = p.space?.id || '';
      activeCount[id] = (activeCount[id] || 0) + 1;
    }
  });

  const sorted = [...spaces]
    .sort((a, b) => (b.proposalsCount || 0) - (a.proposalsCount || 0))
    .slice(0, 10);

  list.innerHTML = sorted.map((s, i) => {
    const avatar = s.avatar || '';
    const avatarHtml = avatar
      ? `<img class="dao-img" src="${escHtml(avatar)}" onerror="this.textContent='${s.name.charAt(0)}'" alt="" />`
      : `<div class="dao-img">${s.name.charAt(0).toUpperCase()}</div>`;
    const active = activeCount[s.id] || 0;

    return `
      <div class="dao-row" onclick="filterByDAO('${escHtml(s.id)}')">
        <span class="dao-rank">${i + 1}</span>
        ${avatarHtml}
        <div class="dao-info">
          <div class="dao-name">${escHtml(s.name)}</div>
          <div class="dao-sub">${fmtNum(s.members || 0)} members</div>
        </div>
        <div class="dao-activity">
          <div class="dao-proposals">${fmtNum(s.proposalsCount || 0)}</div>
          <div class="dao-members">${active > 0 ? `${active} active` : 'proposals'}</div>
        </div>
      </div>
    `;
  }).join('');
}

// ─── Ending Soon ───────────────────────────────────────────────────────────────

function renderEndingSoon(active) {
  const list = document.getElementById('ending-soon-list');
  const now = Date.now() / 1000;

  const ending = [...active]
    .filter(p => p.end > now)
    .sort((a, b) => a.end - b.end)
    .slice(0, 5);

  if (ending.length === 0) {
    list.innerHTML = '<div class="loading-mini">No active proposals ending soon</div>';
    return;
  }

  list.innerHTML = ending.map(p => {
    const remaining = p.end - now;
    const critical = remaining < 3600;
    return `
      <div class="ending-item" onclick="openProposal('${escHtml(p.id)}')">
        <div class="ending-title">${escHtml(p.title)}</div>
        <div class="ending-dao">${escHtml(p.space?.name || p.space?.id || '')}</div>
        <div class="ending-time ${critical ? 'critical' : ''}">⏱ ${fmtDuration(remaining)}</div>
      </div>
    `;
  }).join('');
}

// ─── Charts ────────────────────────────────────────────────────────────────────

function renderActivityChart(active) {
  const canvas = document.getElementById('activity-chart');
  const ctx = canvas.getContext('2d');

  // Build 7-day vote activity from active proposals
  const days = [];
  const voteCounts = [];
  const now = Date.now() / 1000;

  for (let i = 6; i >= 0; i--) {
    const dayStart = now - (i + 1) * 86400;
    const dayEnd = now - i * 86400;
    const d = new Date((dayEnd) * 1000);
    days.push(d.toLocaleDateString('en', { weekday: 'short' }));

    // Count proposals whose voting period overlaps this day
    const count = active.filter(p => p.start <= dayEnd && p.end >= dayStart).length;
    voteCounts.push(count);
  }

  if (activityChart) activityChart.destroy();

  activityChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: days,
      datasets: [{
        label: 'Active Proposals',
        data: voteCounts,
        backgroundColor: 'rgba(108, 99, 255, 0.6)',
        borderColor: '#6c63ff',
        borderWidth: 1,
        borderRadius: 4,
      }]
    },
    options: {
      responsive: true,
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: ctx => `${ctx.raw} proposals` } }
      },
      scales: {
        x: { grid: { color: '#252a38' }, ticks: { color: '#64748b', font: { size: 10 } } },
        y: { grid: { color: '#252a38' }, ticks: { color: '#64748b', font: { size: 10 }, stepSize: 1 }, beginAtZero: true }
      }
    }
  });
}

function renderOutcomeChart(closed) {
  const canvas = document.getElementById('outcome-chart');
  const ctx = canvas.getContext('2d');
  const legend = document.getElementById('outcome-legend');

  let passed = 0, failed = 0, quorumFailed = 0;

  closed.forEach(p => {
    const scores = p.scores || [];
    const total = p.scores_total || 0;
    if (p.quorum && total < p.quorum) {
      quorumFailed++;
    } else if (scores.length >= 2) {
      if (scores[0] > scores[1]) passed++;
      else failed++;
    } else {
      passed++; // single choice = approved
    }
  });

  const data = [passed, failed, quorumFailed];
  const labels = ['Passed', 'Failed', 'Quorum Not Met'];
  const colors = ['#22c55e', '#ef4444', '#f59e0b'];

  if (outcomeChart) outcomeChart.destroy();

  outcomeChart = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels,
      datasets: [{
        data,
        backgroundColor: colors.map(c => c + 'cc'),
        borderColor: colors,
        borderWidth: 2,
        hoverOffset: 6,
      }]
    },
    options: {
      responsive: true,
      cutout: '65%',
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: ctx => `${ctx.label}: ${ctx.raw} proposals (${Math.round(ctx.raw / (passed + failed + quorumFailed) * 100) || 0}%)`
          }
        }
      }
    }
  });

  legend.innerHTML = labels.map((l, i) => `
    <div class="legend-item">
      <div class="legend-dot" style="background:${colors[i]}"></div>
      <span>${l}: ${data[i]}</span>
    </div>
  `).join('');
}

// ─── Interactions ──────────────────────────────────────────────────────────────

function openProposal(id) {
  window.open(`https://snapshot.org/#/proposal/${id}`, '_blank');
}

function filterByDAO(spaceId) {
  document.getElementById('search-input').value = spaceId;
  searchQuery = spaceId;
  currentFilter = 'all';
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  applyFilters();
}

// ─── Utilities ─────────────────────────────────────────────────────────────────

function fmtNum(n) {
  if (n >= 1e9) return (n / 1e9).toFixed(1) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return String(Math.round(n));
}

function fmtDuration(secs) {
  if (secs <= 0) return 'Ended';
  const d = Math.floor(secs / 86400);
  const h = Math.floor((secs % 86400) / 3600);
  const m = Math.floor((secs % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function fmtAgo(ts) {
  const secs = Date.now() / 1000 - ts;
  if (secs < 3600) return `${Math.floor(secs / 60)}m ago`;
  if (secs < 86400) return `${Math.floor(secs / 3600)}h ago`;
  if (secs < 604800) return `${Math.floor(secs / 86400)}d ago`;
  return new Date(ts * 1000).toLocaleDateString();
}

function truncate(s, max) {
  return s.length > max ? s.slice(0, max) + '…' : s;
}

function escHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ─── Event Listeners ───────────────────────────────────────────────────────────

document.getElementById('refresh-btn').addEventListener('click', loadAll);

document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    currentFilter = tab.dataset.filter;
    displayCount = 20;
    applyFilters();
  });
});

document.getElementById('search-input').addEventListener('input', e => {
  searchQuery = e.target.value.trim();
  applyFilters();
});

document.getElementById('sort-select').addEventListener('change', e => {
  currentSort = e.target.value;
  applyFilters();
});

document.getElementById('load-more-btn').addEventListener('click', () => {
  displayCount += 20;
  renderProposals();
});

// ─── Init ──────────────────────────────────────────────────────────────────────

loadAll();
setInterval(loadAll, REFRESH_MS);
