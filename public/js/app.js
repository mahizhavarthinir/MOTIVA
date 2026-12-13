/**
 * MOTIVA Frontend Interactive Controller
 * - Sidebar drawer toggle
 * - Timezone auto-sync
 * - Two-Minute Starter ("Just Start") countdown modal
 * - Quick Create Task modal & Delete confirmation modal
 * - Smart Reminder polling, Snooze / Dismiss / Complete, & Browser Notifications
 */
(function () {
  const csrfMeta = document.querySelector('meta[name="csrf-token"]');
  const CSRF_TOKEN = csrfMeta ? csrfMeta.getAttribute('content') : '';

  // ---------------------------------------------------------------------------
  // 1. Timezone cookie + server sync
  // ---------------------------------------------------------------------------
  try {
    const detectedTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (detectedTz) {
      document.cookie = `motiva_tz=${encodeURIComponent(detectedTz)}; path=/; max-age=2592000; SameSite=Lax`;
      if (document.body.dataset.authenticated === 'true' && document.body.dataset.userTz === 'UTC') {
        fetch('/api/timezone', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': CSRF_TOKEN,
          },
          body: JSON.stringify({ timezone: detectedTz }),
        }).catch(() => {});
      }
    }
  } catch (_) {
    // Ignore Intl errors in older environments
  }

  // Inject local tz_offset into task & reminder forms so datetime-local maps accurately to UTC
  document.querySelectorAll('input[name="tz_offset"]').forEach((input) => {
    input.value = String(new Date().getTimezoneOffset());
  });

  // ---------------------------------------------------------------------------
  // 2. Mobile Sidebar Drawer
  // ---------------------------------------------------------------------------
  const sidebar = document.getElementById('motivaSidebar');
  const backdrop = document.getElementById('sidebarBackdrop');
  const menuToggle = document.getElementById('mobileMenuBtn');

  function toggleSidebar(forceOpen) {
    if (!sidebar || !backdrop) return;
    const isOpen = typeof forceOpen === 'boolean' ? forceOpen : !sidebar.classList.contains('open');
    sidebar.classList.toggle('open', isOpen);
    backdrop.classList.toggle('open', isOpen);
  }

  if (menuToggle) {
    menuToggle.addEventListener('click', () => toggleSidebar());
  }
  if (backdrop) {
    backdrop.addEventListener('click', () => toggleSidebar(false));
  }

  // ---------------------------------------------------------------------------
  // 3. Modal Helpers
  // ---------------------------------------------------------------------------
  function openModal(modalId) {
    const el = document.getElementById(modalId);
    if (!el) return;
    if (modalId === 'quickCreateTaskModal') {
      const startInput = document.getElementById('qcStart');
      if (startInput && !startInput.value) {
        const now = new Date();
        const pad = (n) => String(n).padStart(2, '0');
        startInput.value = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
      }
    }
    el.classList.add('open');
  }

  function closeModal(modalId) {
    const el = document.getElementById(modalId);
    if (el) el.classList.remove('open');
  }

  document.querySelectorAll('[data-open-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openModal(btn.getAttribute('data-open-modal'));
    });
  });

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeModal(btn.getAttribute('data-close-modal'));
    });
  });

  document.querySelectorAll('.modal-backdrop').forEach((modal) => {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        modal.classList.remove('open');
        if (modal.id === 'starterModal') stopStarterTimer();
      }
    });
  });

  // ---------------------------------------------------------------------------
  // 4. Delete Confirmation Dialog
  // ---------------------------------------------------------------------------
  const deleteForm = document.getElementById('deleteConfirmForm');
  const deleteTitleEl = document.getElementById('deleteConfirmTitle');

  document.addEventListener('click', (e) => {
    const trigger = e.target.closest('.js-delete-task');
    if (!trigger) return;
    e.preventDefault();
    const actionUrl = trigger.getAttribute('data-delete-url');
    const taskTitle = trigger.getAttribute('data-task-title') || 'this task';
    if (deleteForm && deleteTitleEl) {
      deleteForm.setAttribute('action', actionUrl);
      deleteTitleEl.textContent = taskTitle;
      openModal('deleteConfirmModal');
    }
  });

  // ---------------------------------------------------------------------------
  // 5. Two-Minute Starter ("Just Start") Feature
  // ---------------------------------------------------------------------------
  let starterInterval = null;
  let starterSecondsLeft = 120;
  let activeStarterTaskId = null;

  const starterCountdownEl = document.getElementById('starterCountdown');
  const starterProgressEl = document.getElementById('starterProgressFill');
  const starterStartBtn = document.getElementById('starterStartTimerBtn');
  const starterCompleteBtn = document.getElementById('starterCompleteBtn');
  const starterStatusMsg = document.getElementById('starterFeedbackMsg');

  function formatMmSs(totalSec) {
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function renderStarterTimer() {
    if (starterCountdownEl) starterCountdownEl.textContent = formatMmSs(starterSecondsLeft);
    if (starterProgressEl) {
      const pct = Math.round(((120 - starterSecondsLeft) / 120) * 100);
      starterProgressEl.style.width = `${pct}%`;
    }
  }

  function stopStarterTimer() {
    if (starterInterval) {
      clearInterval(starterInterval);
      starterInterval = null;
    }
  }

  function resetStarterModal(taskData) {
    stopStarterTimer();
    starterSecondsLeft = 120;
    activeStarterTaskId = taskData.id;
    renderStarterTimer();

    const titleEl = document.getElementById('starterTaskTitle');
    const actionEl = document.getElementById('starterActionText');
    const durationEl = document.getElementById('starterDurationText');
    const statusEl = document.getElementById('starterStatusText');
    const reasonEl = document.getElementById('starterReasonText');

    if (titleEl) titleEl.textContent = taskData.title;
    if (actionEl) {
      actionEl.textContent =
        taskData.starter || 'Open your workspace and take one tiny 2-minute step on this task.';
    }
    if (durationEl) durationEl.textContent = `${taskData.minutes || 30} min estimated`;
    if (statusEl) statusEl.textContent = taskData.status || 'Pending';
    if (reasonEl) {
      reasonEl.textContent = taskData.reason
        ? `Your why: "${taskData.reason}"`
        : 'Small steps remove overwhelm and build instant momentum.';
    }
    if (starterStatusMsg) {
      starterStatusMsg.style.display = 'none';
      starterStatusMsg.textContent = '';
    }
    if (starterStartBtn) {
      starterStartBtn.textContent = 'Start 2:00 Countdown';
      starterStartBtn.disabled = false;
    }
    if (starterCompleteBtn) {
      starterCompleteBtn.disabled = false;
      starterCompleteBtn.textContent = 'Mark Starter Completed';
    }
  }

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.js-open-starter');
    if (!btn) return;
    resetStarterModal({
      id: btn.getAttribute('data-task-id'),
      title: btn.getAttribute('data-task-title'),
      starter: btn.getAttribute('data-task-starter'),
      minutes: btn.getAttribute('data-task-minutes'),
      status: btn.getAttribute('data-task-status'),
      reason: btn.getAttribute('data-task-reason'),
    });
    openModal('starterModal');
  });

  if (starterStartBtn) {
    starterStartBtn.addEventListener('click', () => {
      if (starterInterval) {
        stopStarterTimer();
        starterStartBtn.textContent = 'Resume Countdown';
        return;
      }
      starterStartBtn.textContent = 'Pause Countdown';
      starterInterval = setInterval(() => {
        if (starterSecondsLeft > 0) {
          starterSecondsLeft -= 1;
          renderStarterTimer();
        } else {
          stopStarterTimer();
          starterStartBtn.textContent = 'Time Complete!';
          if (starterStatusMsg) {
            starterStatusMsg.style.display = 'block';
            starterStatusMsg.textContent =
              'Two minutes done! Mark your starter completed and keep riding this momentum if you feel ready.';
          }
        }
      }, 1000);
    });
  }

  if (starterCompleteBtn) {
    starterCompleteBtn.addEventListener('click', async () => {
      if (!activeStarterTaskId) return;
      stopStarterTimer();
      starterCompleteBtn.disabled = true;
      try {
        const res = await fetch(`/api/tasks/${activeStarterTaskId}/starter-complete`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'X-CSRF-Token': CSRF_TOKEN,
          },
        });
        const data = await res.json();
        if (data.success) {
          if (starterStatusMsg) {
            starterStatusMsg.style.display = 'block';
            starterStatusMsg.textContent =
              data.encouragement ||
              'Awesome start! Feel free to continue the main task now.';
          }
          starterCompleteBtn.textContent = 'Starter Completed!';
          const cardBtn = document.querySelector(
            `.js-open-starter[data-task-id="${activeStarterTaskId}"]`
          );
          if (cardBtn) {
            cardBtn.classList.add('completed');
            cardBtn.textContent = '2-Min Starter Done';
          }
        }
      } catch (_) {
        starterCompleteBtn.disabled = false;
      }
    });
  }

  document.querySelectorAll('[data-close-modal="starterModal"]').forEach((btn) => {
    btn.addEventListener('click', stopStarterTimer);
  });

  // ---------------------------------------------------------------------------
  // 6. Smart Reminder Polling & Browser Notification Support (Honest Permission Handling)
  // ---------------------------------------------------------------------------
  const reminderBellCount = document.getElementById('reminderBellCount');
  const reminderDrawerList = document.getElementById('reminderDrawerList');
  const notifPermissionStatus = document.getElementById('browserNotifStatus');
  const enableNotifBtn = document.getElementById('enableBrowserNotifBtn');

  function updateBrowserNotifLabel() {
    if (!notifPermissionStatus) return;
    if (typeof Notification === 'undefined') {
      notifPermissionStatus.textContent = 'Browser notifications are not supported in this browser. In-app reminders remain active.';
      if (enableNotifBtn) enableNotifBtn.style.display = 'none';
      return;
    }
    if (Notification.permission === 'granted') {
      notifPermissionStatus.textContent = 'Browser notifications are enabled and ready.';
      if (enableNotifBtn) enableNotifBtn.style.display = 'none';
    } else if (Notification.permission === 'denied') {
      notifPermissionStatus.textContent = 'Browser notifications are blocked in browser settings. In-app reminders are still active.';
      if (enableNotifBtn) enableNotifBtn.style.display = 'none';
    } else {
      notifPermissionStatus.textContent = 'Browser notifications have not been enabled yet.';
    }
  }

  updateBrowserNotifLabel();

  if (enableNotifBtn && typeof Notification !== 'undefined') {
    enableNotifBtn.addEventListener('click', async () => {
      try {
        await Notification.requestPermission();
      } catch (_) {
        // Ignore
      }
      updateBrowserNotifLabel();
    });
  }

  const notifiedReminderIds = new Set(
    JSON.parse(sessionStorage.getItem('motiva_notified_reminders') || '[]')
  );

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderReminderDrawer(activeReminders) {
    if (reminderBellCount) {
      reminderBellCount.textContent = activeReminders.length;
      reminderBellCount.style.display = activeReminders.length > 0 ? 'inline-flex' : 'none';
    }
    if (!reminderDrawerList) return;
    if (activeReminders.length === 0) {
      reminderDrawerList.innerHTML =
        '<div class="empty-state"><p class="text-muted text-sm">You have no due reminders right now. Enjoy your calm focus!</p></div>';
      return;
    }

    reminderDrawerList.innerHTML = activeReminders
      .map((rem) => {
        const msg = rem.futureMessage || {};
        return `
          <div class="future-self-card" data-reminder-id="${rem.id}">
            <div class="flex items-center justify-between mb-1">
              <span class="future-self-tag">Future-Self Message</span>
              <span class="badge badge-priority-${escapeHtml(rem.priority)}">${escapeHtml(rem.priority)}</span>
            </div>
            <h4 style="margin:0.35rem 0 0.25rem;">${escapeHtml(rem.title)}</h4>
            <p class="fw-600 text-sm" style="margin:0 0 0.3rem; color:#4c1d95;">${escapeHtml(msg.headline)}</p>
            <p class="text-sm text-muted" style="margin:0 0 0.35rem;">${escapeHtml(msg.body)}</p>
            <p class="text-sm" style="margin:0 0 0.75rem;"><strong>Next tiny step:</strong> ${escapeHtml(msg.actionPrompt)}</p>
            <div class="flex flex-wrap gap-1">
              <button type="button" class="btn btn-outline btn-sm js-rem-snooze" data-id="${rem.id}" data-min="5">Snooze 5m</button>
              <button type="button" class="btn btn-outline btn-sm js-rem-snooze" data-id="${rem.id}" data-min="15">15m</button>
              <button type="button" class="btn btn-outline btn-sm js-rem-snooze" data-id="${rem.id}" data-min="60">1h</button>
              <button type="button" class="btn btn-secondary btn-sm js-rem-complete" data-id="${rem.id}">Done</button>
              <button type="button" class="btn btn-outline btn-sm js-rem-dismiss" data-id="${rem.id}">Dismiss</button>
            </div>
            <div class="flex flex-wrap items-center gap-1 mt-1">
              <input type="datetime-local" class="form-control js-rem-reschedule-input" data-id="${rem.id}" style="width:auto; padding:0.28rem 0.5rem; font-size:0.76rem;" aria-label="Reschedule reminder date and time" />
              <button type="button" class="btn btn-outline btn-sm js-rem-reschedule" data-id="${rem.id}">Reschedule</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  async function pollReminders() {
    if (document.body.dataset.authenticated !== 'true') return;
    try {
      const res = await fetch('/api/reminders', { headers: { Accept: 'application/json' } });
      if (!res.ok) return;
      const data = await res.json();
      if (!data.success) return;

      renderReminderDrawer(data.active || []);

      // Trigger real browser notification ONLY if user granted permission & user enabled notifications
      if (
        data.notificationsEnabled &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted'
      ) {
        (data.active || []).forEach((rem) => {
          if (!notifiedReminderIds.has(rem.id)) {
            notifiedReminderIds.add(rem.id);
            const msg = rem.futureMessage || {};
            new Notification(`MOTIVA Reminder: ${rem.title}`, {
              body: `${msg.headline || ''} ${msg.actionPrompt || ''}`.trim(),
            });
          }
        });
        sessionStorage.setItem(
          'motiva_notified_reminders',
          JSON.stringify(Array.from(notifiedReminderIds).slice(-50))
        );
      }
    } catch (_) {
      // Silent retry next cycle
    }
  }

  if (document.body.dataset.authenticated === 'true') {
    pollReminders();
    setInterval(pollReminders, 45000);
  }

  // Reminder action buttons inside drawer or dashboard cards
  document.addEventListener('click', async (e) => {
    const snoozeBtn = e.target.closest('.js-rem-snooze');
    const dismissBtn = e.target.closest('.js-rem-dismiss');
    const completeBtn = e.target.closest('.js-rem-complete');
    const rescheduleBtn = e.target.closest('.js-rem-reschedule');

    if (rescheduleBtn) {
      const id = rescheduleBtn.getAttribute('data-id');
      const input = document.querySelector(`.js-rem-reschedule-input[data-id="${id}"]`);
      if (!input || !input.value) {
        if (input) input.focus();
        return;
      }
      const res = await fetch(`/api/reminders/${id}/reschedule`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-CSRF-Token': CSRF_TOKEN,
        },
        body: JSON.stringify({
          scheduled_at: input.value,
          tz_offset: new Date().getTimezoneOffset(),
        }),
      });
      if (res.ok) {
        const card = document.querySelector(`[data-reminder-id="${id}"]`);
        if (card) card.remove();
        pollReminders();
      }
    } else if (snoozeBtn) {
      const id = snoozeBtn.getAttribute('data-id');
      const min = snoozeBtn.getAttribute('data-min') || '15';
      const res = await fetch(`/api/reminders/${id}/snooze`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-CSRF-Token': CSRF_TOKEN,
        },
        body: JSON.stringify({ minutes: Number(min) }),
      });
      if (res.ok) {
        const card = document.querySelector(`[data-reminder-id="${id}"]`);
        if (card) card.remove();
        pollReminders();
      }
    } else if (dismissBtn) {
      const id = dismissBtn.getAttribute('data-id');
      const res = await fetch(`/api/reminders/${id}/dismiss`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'X-CSRF-Token': CSRF_TOKEN },
      });
      if (res.ok) {
        const card = document.querySelector(`[data-reminder-id="${id}"]`);
        if (card) card.remove();
        pollReminders();
      }
    } else if (completeBtn) {
      const id = completeBtn.getAttribute('data-id');
      const res = await fetch(`/api/reminders/${id}/complete`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'X-CSRF-Token': CSRF_TOKEN },
      });
      if (res.ok) {
        const card = document.querySelector(`[data-reminder-id="${id}"]`);
        if (card) card.remove();
        pollReminders();
      }
    }
  });

  // Format UTC ISO reminder timestamps nicely into user's local readable string
  document.querySelectorAll('.js-local-datetime').forEach((el) => {
    const iso = el.getAttribute('data-iso');
    if (!iso) return;
    const d = new Date(iso);
    if (!Number.isNaN(d.getTime())) {
      el.textContent = d.toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      });
    }
  });

  // Pre-fill datetime-local inputs with local formatted value if data-iso is present
  document.querySelectorAll('input[type="datetime-local"][data-iso]').forEach((input) => {
    const iso = input.getAttribute('data-iso');
    if (!iso) return;
    const d = new Date(iso);
    if (!Number.isNaN(d.getTime())) {
      const pad = (n) => String(n).padStart(2, '0');
      input.value = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
        d.getHours()
      )}:${pad(d.getMinutes())}`;
    }
  });
})();
