/**
 * MOTIVA Charts Renderer (Chart.js)
 * Reads real database analytics JSON embedded by EJS and renders responsive charts.
 */
(function () {
  const dataEl = document.getElementById('motiva-chart-data');
  if (!dataEl || typeof Chart === 'undefined') return;

  let payload;
  try {
    payload = JSON.parse(dataEl.textContent);
  } catch (_) {
    return;
  }

  Chart.defaults.font.family =
    "'Plus Jakarta Sans', 'Inter', -apple-system, BlinkMacSystemFont, sans-serif";
  Chart.defaults.color = '#64748b';

  // 1. Daily Productivity Chart (Doughnut: Completed vs In Progress vs Pending)
  const dailyCtx = document.getElementById('dailyProductivityChart');
  if (dailyCtx && payload.counts) {
    const c = payload.counts;
    const hasTasks = c.total > 0;
    new Chart(dailyCtx, {
      type: 'doughnut',
      data: {
        labels: hasTasks ? ['Completed', 'In Progress', 'Pending'] : ['No tasks yet'],
        datasets: [
          {
            data: hasTasks ? [c.completed, c.inProgress, c.pending] : [1],
            backgroundColor: hasTasks
              ? ['#10b981', '#3b82f6', '#a78bfa']
              : ['#e2e8f0'],
            borderWidth: 0,
            hoverOffset: 6,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '68%',
        plugins: {
          legend: {
            position: 'bottom',
            labels: { usePointStyle: true, padding: 14 },
          },
        },
      },
    });
  }

  // 2. Weekly Progress Chart (Bar: Completed vs Created over last 7 days)
  const weeklyCtx = document.getElementById('weeklyProgressChart');
  if (weeklyCtx && payload.charts && payload.charts.weekly) {
    const w = payload.charts.weekly;
    new Chart(weeklyCtx, {
      type: 'bar',
      data: {
        labels: w.labels,
        datasets: [
          {
            label: 'Completed',
            data: w.completed,
            backgroundColor: 'rgba(124, 58, 237, 0.85)',
            borderRadius: 6,
          },
          {
            label: 'Created',
            data: w.created,
            backgroundColor: 'rgba(59, 130, 246, 0.3)',
            borderRadius: 6,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: {
            beginAtZero: true,
            ticks: { precision: 0 },
            grid: { color: '#f1f5f9' },
          },
          x: {
            grid: { display: false },
          },
        },
        plugins: {
          legend: {
            position: 'bottom',
            labels: { usePointStyle: true, padding: 12 },
          },
        },
      },
    });
  }

  // 3. Monthly Productivity Trend (Line chart over 30 days)
  const monthlyCtx = document.getElementById('monthlyProductivityChart');
  if (monthlyCtx && payload.charts && payload.charts.monthly) {
    const m = payload.charts.monthly;
    new Chart(monthlyCtx, {
      type: 'line',
      data: {
        labels: m.labels,
        datasets: [
          {
            label: 'Tasks Completed',
            data: m.completed,
            borderColor: '#7c3aed',
            backgroundColor: 'rgba(139, 92, 246, 0.14)',
            fill: true,
            tension: 0.35,
            pointRadius: 3,
            pointHoverRadius: 5,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: {
            beginAtZero: true,
            ticks: { precision: 0 },
            grid: { color: '#f1f5f9' },
          },
          x: {
            ticks: { maxTicksLimit: 10 },
            grid: { display: false },
          },
        },
        plugins: {
          legend: { display: false },
        },
      },
    });
  }

  // 4. Category Breakdown Chart
  const categoryCtx = document.getElementById('categoryBreakdownChart');
  if (categoryCtx && payload.charts && payload.charts.categories) {
    const cats = payload.charts.categories;
    const labels = Object.keys(cats);
    const totalData = labels.map((k) => cats[k].total);
    const completedData = labels.map((k) => cats[k].completed);

    new Chart(categoryCtx, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            label: 'Completed',
            data: completedData,
            backgroundColor: '#10b981',
            borderRadius: 6,
          },
          {
            label: 'Total Tasks',
            data: totalData,
            backgroundColor: 'rgba(139, 92, 246, 0.28)',
            borderRadius: 6,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: {
            beginAtZero: true,
            ticks: { precision: 0 },
            grid: { color: '#f1f5f9' },
          },
          x: { grid: { display: false } },
        },
        plugins: {
          legend: {
            position: 'bottom',
            labels: { usePointStyle: true, padding: 12 },
          },
        },
      },
    });
  }
})();
