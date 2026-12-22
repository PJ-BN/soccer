import fs from 'fs';
import path from 'path';

// Team news comes from the web, so everything is escaped before it reaches the page.
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const pct = (n, d = 0) => `${(n * 100).toFixed(d)}%`;

export class HtmlReporter {
  constructor() {
    this.outputPath = path.join(process.cwd(), 'soccer_dashboard.html');
  }

  generateDashboard(edges, slips, allPredictions) {
    const topEdges = edges.slice(0, 30);

    // Render cards using dark mode tailwind classes, cycling through a palette per slip
    const palette = [
      { border: 'border-green-500', text: 'text-green-400' },
      { border: 'border-yellow-500', text: 'text-yellow-400' },
      { border: 'border-red-500', text: 'text-red-400' },
      { border: 'border-blue-500', text: 'text-blue-400' }
    ];
    const slipsHTML = slips
      .map((slip, i) => {
        const colors = palette[i % palette.length];
        return this.renderSlipCard(slip, colors.border, 'bg-gray-800', colors.text, 'bg-gray-900');
      })
      .join('\n');

    const edgesHTML = this.renderEdgeRows(topEdges);
    const allGamesHTML = this.renderEdgeRows(allPredictions || []);

    const htmlTemplate = `
<!DOCTYPE html>
<html lang="en" class="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Soccer Predictive Dashboard</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <script>
    tailwind.config = {
      darkMode: 'class'
    }
  </script>
  <style>
    body { font-family: 'Inter', sans-serif; }
    .slip-card { transition: transform 0.2s, box-shadow 0.2s; }
    .slip-card:hover { transform: translateY(-4px); box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.5); }
    /* Hide scrollbar for cleaner look */
    ::-webkit-scrollbar { width: 8px; }
    ::-webkit-scrollbar-track { background: #1f2937; }
    ::-webkit-scrollbar-thumb { background: #4b5563; border-radius: 4px; }
    ::-webkit-scrollbar-thumb:hover { background: #6b7280; }
  </style>
</head>
<body class="bg-gray-900 text-gray-100 p-8 antialiased">
  
  <div class="max-w-7xl mx-auto">
    <header class="mb-10 flex flex-col md:flex-row justify-between md:items-end border-b border-gray-800 pb-4">
      <div>
        <h1 class="text-4xl font-extrabold tracking-tight text-white">⚽ Soccer Value Finder</h1>
        <p class="text-gray-400 mt-2">Goals model + Pinnacle prices, team news reviewed by Claude Opus 5.6</p>
      </div>
      <div class="text-sm font-semibold text-gray-500 mt-4 md:mt-0">
        Generated: ${new Date().toLocaleString()}
      </div>
    </header>

    <h2 class="text-2xl font-bold mb-6 flex items-center text-white">
      <span class="text-2xl mr-2">🎟️</span> Recommended Accumulators
    </h2>
    <div class="grid grid-cols-1 md:grid-cols-3 gap-6 mb-12">
      ${slipsHTML || '<p class="text-gray-400">Needs at least two value bets. None to build this run.</p>'}
    </div>

    <h2 class="text-2xl font-bold mb-6 flex items-center text-white">
      <span class="text-2xl mr-2">🔥</span> Value Bets
      <span class="ml-4 text-sm font-normal text-gray-500 bg-gray-800 px-3 py-1 rounded-full border border-gray-700">1xBet price beats our probability · Click a row for team news</span>
    </h2>
    <div class="bg-gray-800 shadow-xl rounded-lg border border-gray-700 overflow-hidden">
      <table class="min-w-full w-full">
        <thead>
          <tr class="bg-gray-900 text-gray-400 uppercase text-xs tracking-wider leading-normal">
            <th class="py-4 px-6 text-left">#</th>
            <th class="py-4 px-6 text-left">Matchup</th>
            <th class="py-4 px-6 text-center">Selection</th>
            <th class="py-4 px-6 text-center">Our chance</th>
            <th class="py-4 px-6 text-center">1xBet price</th>
            <th class="py-4 px-6 text-center">Edge</th>
            <th class="py-4 px-6 text-center">Stake</th>
            <th class="py-4 px-6 text-left">Team news</th>
          </tr>
        </thead>
        <tbody class="text-sm font-light">
          ${edgesHTML}
        </tbody>
      </table>
    </div>

    <h2 class="text-2xl font-bold mb-6 mt-12 flex items-center text-white">
      <span class="text-2xl mr-2">📋</span> All Matches
      <span class="ml-4 text-sm font-normal text-gray-500 bg-gray-800 px-3 py-1 rounded-full border border-gray-700">Most likely outcome, not a bet · Click a row for team news</span>
    </h2>
    <div class="bg-gray-800 shadow-xl rounded-lg border border-gray-700 overflow-hidden">
      <table class="min-w-full w-full">
        <thead>
          <tr class="bg-gray-900 text-gray-400 uppercase text-xs tracking-wider leading-normal">
            <th class="py-4 px-6 text-left">#</th>
            <th class="py-4 px-6 text-left">Matchup</th>
            <th class="py-4 px-6 text-center">Selection</th>
            <th class="py-4 px-6 text-center">Our chance</th>
            <th class="py-4 px-6 text-center">1xBet price</th>
            <th class="py-4 px-6 text-center">Edge</th>
            <th class="py-4 px-6 text-center">Stake</th>
            <th class="py-4 px-6 text-left">Team news</th>
          </tr>
        </thead>
        <tbody class="text-sm font-light">
          ${allGamesHTML}
        </tbody>
      </table>
    </div>
  </div>

  <!-- Modal Backdrop -->
  <div id="rationaleModal" class="fixed inset-0 bg-black bg-opacity-75 hidden flex items-center justify-center z-50 transition-opacity backdrop-blur-sm">
    <!-- Modal Content -->
    <div class="bg-gray-800 rounded-xl shadow-2xl border border-gray-600 w-11/12 max-w-3xl overflow-hidden transform transition-transform">
      <div class="p-6 border-b border-gray-700 flex justify-between items-start bg-gray-900">
        <div>
          <h3 id="modalMatchup" class="text-2xl font-extrabold text-white mb-1">Matchup</h3>
          <span id="modalLeague" class="text-sm text-gray-400 font-medium">League</span>
        </div>
        <button onclick="closeModal()" class="text-gray-400 hover:text-white transition bg-gray-800 hover:bg-gray-700 p-2 rounded-full">
          <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path>
          </svg>
        </button>
      </div>
      <div class="p-8 bg-gray-800">
        <div class="flex flex-wrap items-center gap-4 mb-6 pb-6 border-b border-gray-700">
          <div class="bg-blue-900/50 border border-blue-700 text-blue-200 py-2 px-4 rounded-lg text-sm font-bold flex flex-col items-center">
            <span class="text-[10px] uppercase tracking-wider text-blue-400 mb-1">Selection</span>
            <span id="modalSelection" class="text-base">Selection</span>
          </div>
          <div class="bg-green-900/30 border border-green-800 text-green-400 py-2 px-4 rounded-lg text-sm font-bold flex flex-col items-center">
            <span class="text-[10px] uppercase tracking-wider text-green-600 mb-1">Our chance</span>
            <span id="modalConfidence" class="text-base">Conf%</span>
          </div>
          <div class="bg-gray-900 border border-gray-700 text-gray-300 py-2 px-4 rounded-lg text-sm font-bold flex flex-col items-center">
            <span class="text-[10px] uppercase tracking-wider text-gray-500 mb-1">Est. Score</span>
            <span id="modalScore" class="text-base">Score</span>
          </div>
        </div>
        <h4 class="text-xs font-bold text-blue-400 uppercase tracking-widest mb-3 flex items-center">
          <svg class="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>
          Team news
        </h4>
        <p id="modalRationale" class="whitespace-pre-line text-gray-300 text-base leading-relaxed"></p>
      </div>
      <div class="p-4 border-t border-gray-700 bg-gray-900 flex justify-end">
        <button onclick="closeModal()" class="bg-blue-600 hover:bg-blue-500 text-white font-bold py-2 px-6 rounded shadow-lg transition">Close</button>
      </div>
    </div>
  </div>

  <script>
    function openModal(row) {
      document.getElementById('modalMatchup').innerText = row.getAttribute('data-matchup');
      document.getElementById('modalLeague').innerText = row.getAttribute('data-league');
      document.getElementById('modalSelection').innerText = row.getAttribute('data-selection');
      document.getElementById('modalConfidence').innerText = row.getAttribute('data-confidence');
      document.getElementById('modalScore').innerText = row.getAttribute('data-score');
      document.getElementById('modalRationale').innerText = row.getAttribute('data-rationale');
      
      const modal = document.getElementById('rationaleModal');
      modal.classList.remove('hidden');
    }

    function closeModal() {
      document.getElementById('rationaleModal').classList.add('hidden');
    }

    // Close on backdrop click or escape key
    document.getElementById('rationaleModal').addEventListener('click', function(e) {
      if(e.target === this) closeModal();
    });
    
    document.addEventListener('keydown', function(e) {
      if(e.key === 'Escape' && !document.getElementById('rationaleModal').classList.contains('hidden')) {
        closeModal();
      }
    });
  </script>
</body>
</html>`;

    fs.writeFileSync(this.outputPath, htmlTemplate);
    return this.outputPath;
  }

  renderEdgeRows(edges) {
    if (edges.length === 0) return '<tr><td colspan="8" class="py-6 px-6 text-center text-gray-400">No value found this run, so no bets.</td></tr>';
    return edges.map((edge, idx) => {
      const price = edge.decimalOdds ?? '–';
      const ev = edge.ev == null ? '–' : `${edge.ev > 0 ? '+' : ''}${pct(edge.ev, 1)}`;
      return `
        <tr class="border-b border-gray-700 hover:bg-gray-700 cursor-pointer transition-colors duration-150"
            onclick="openModal(this)"
            data-matchup="${esc(edge.gameMatchup)}"
            data-league="${esc(edge.league)}"
            data-selection="${esc(edge.selection)}"
            data-confidence="${pct(edge.prob)}"
            data-score="${esc(edge.scoreline)}"
            data-rationale="${esc(edge.rationale)}">
          <td class="py-4 px-6 font-bold text-gray-400">${idx + 1}</td>
          <td class="py-4 px-6 text-gray-200 font-medium">${esc(edge.gameMatchup)} <span class="text-xs text-gray-500 ml-1">(${esc(edge.league)})</span></td>
          <td class="py-4 px-6 text-center"><span class="bg-blue-900 text-blue-200 py-1 px-3 rounded-full text-xs font-bold whitespace-nowrap">${esc(edge.selection)}</span></td>
          <td class="py-4 px-6 text-center font-bold text-gray-200">${pct(edge.prob)}</td>
          <td class="py-4 px-6 text-center text-gray-300">${price}</td>
          <td class="py-4 px-6 text-center font-semibold ${edge.ev >= 0.03 ? 'text-green-400' : 'text-gray-400'}">${ev}</td>
          <td class="py-4 px-6 text-center text-gray-300">${edge.stakePct ? `${edge.stakePct.toFixed(2)}%` : '–'}</td>
          <td class="py-4 px-6 text-xs text-gray-400 max-w-xs truncate">${esc(edge.rationale)}</td>
        </tr>`;
    }).join('');
  }

  renderSlipCard(slip, borderColor, bgColor, textColor, innerBgColor) {
    let legsList = '';
    slip.legs.forEach((leg, i) => {
      legsList += `
        <div class="py-3 border-b border-gray-700 last:border-0 flex justify-between items-center text-sm">
          <div>
            <span class="font-bold text-gray-500">${i + 1}.</span> 
            <span class="font-bold text-blue-400">${esc(leg.selection)}</span>
            <div class="text-xs text-gray-400 ml-4 mt-1">${esc(leg.gameMatchup)}</div>
          </div>
          <div class="text-right">
            <div class="font-bold text-gray-200">@ ${leg.decimalOdds}</div>
            <div class="text-xs text-green-400 font-semibold mt-1">Chance: ${pct(leg.prob)}</div>
          </div>
        </div>
      `;
    });

    return `
      <div class="slip-card border-t-4 ${borderColor} ${bgColor} shadow-xl rounded-xl flex flex-col h-full overflow-hidden border border-gray-700">
        <div class="${innerBgColor} p-5 border-b border-gray-700">
          <h3 class="font-extrabold text-lg ${textColor} truncate" title="${slip.name}">${slip.name}</h3>
          <p class="text-xs text-gray-400 mt-1">${slip.description}</p>
        </div>
        
        <div class="p-5 flex-grow">
          ${legsList}
        </div>

        <div class="${innerBgColor} p-5 border-t border-gray-700">
          <div class="flex justify-between items-center mb-3">
            <span class="text-sm text-gray-400 font-semibold">Total Odds:</span>
            <span class="text-2xl font-black text-gray-100">${slip.marketDecimalOdds}</span>
          </div>
          <div class="flex justify-between items-center bg-gray-800 border border-gray-700 p-3 rounded-lg mb-2">
            <span class="text-sm font-bold text-gray-400">Recommended Stake:</span>
            <span class="font-bold text-blue-400">${slip.recommendedStake}</span>
          </div>
          <div class="flex justify-between items-center text-green-400 bg-green-900/20 p-3 rounded-lg border border-green-900/50">
            <span class="text-sm font-bold">Est. Payout:</span>
            <span class="font-bold text-lg">${slip.payoutProjections.recommended}</span>
          </div>
        </div>
      </div>
    `;
  }
}
