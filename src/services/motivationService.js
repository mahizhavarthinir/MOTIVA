/**
 * MOTIVA Motivation Service
 * - Curated local quote collection across 6 categories
 * - Deterministic daily quote selection
 * - Rule-based Future-Self Motivation Engine (non-repetitive, compassionate, personalized)
 * - Small-step & achievement messages
 */

const QUOTE_CATEGORIES = [
  'Discipline',
  'Consistency',
  'Learning',
  'Career growth',
  'Focus',
  'Self-confidence',
];

const QUOTES = [
  // Discipline
  {
    quote: 'Small Steps. Strong Mind. Big Achievements.',
    author: 'MOTIVA',
    category: 'Discipline',
  },
  {
    quote: 'Discipline is choosing between what you want now and what you want most.',
    author: 'Abraham Lincoln',
    category: 'Discipline',
  },
  {
    quote: 'You do not have to feel ready to begin; starting creates the readiness.',
    author: 'MOTIVA',
    category: 'Discipline',
  },
  {
    quote: 'Self-respect grows every time you keep a small promise to yourself.',
    author: 'MOTIVA',
    category: 'Discipline',
  },
  // Consistency
  {
    quote: 'Success is the sum of small efforts, repeated day in and day out.',
    author: 'Robert Collier',
    category: 'Consistency',
  },
  {
    quote: 'Two focused minutes today beats two hours of perfect plans postponed until tomorrow.',
    author: 'MOTIVA',
    category: 'Consistency',
  },
  {
    quote: 'Missing a day does not erase your progress; returning gently is what builds momentum.',
    author: 'MOTIVA',
    category: 'Consistency',
  },
  {
    quote: 'It does not matter how slowly you go as long as you do not stop.',
    author: 'Confucius',
    category: 'Consistency',
  },
  // Learning
  {
    quote: 'Every expert was once a beginner who stayed curious long enough to improve.',
    author: 'MOTIVA',
    category: 'Learning',
  },
  {
    quote: 'Live as if you were to die tomorrow. Learn as if you were to live forever.',
    author: 'Mahatma Gandhi',
    category: 'Learning',
  },
  {
    quote: 'Confusion is the doorway to mastery—stay with the problem for two more minutes.',
    author: 'MOTIVA',
    category: 'Learning',
  },
  {
    quote: 'An investment in knowledge always pays the best interest.',
    author: 'Benjamin Franklin',
    category: 'Learning',
  },
  // Career growth
  {
    quote: 'Your future career is shaped by the quiet skill-building you choose today.',
    author: 'MOTIVA',
    category: 'Career growth',
  },
  {
    quote: 'Opportunities do not happen. You create them through steady preparation.',
    author: 'Chris Grosser',
    category: 'Career growth',
  },
  {
    quote: 'Build proof of your capability one finished task at a time.',
    author: 'MOTIVA',
    category: 'Career growth',
  },
  {
    quote: 'Quality is never an accident; it is always the result of intelligent effort.',
    author: 'John Ruskin',
    category: 'Career growth',
  },
  // Focus
  {
    quote: 'Starve your distractions and feed your focus, starting with one tiny step.',
    author: 'MOTIVA',
    category: 'Focus',
  },
  {
    quote: 'The successful warrior is the average person, with laser-like focus.',
    author: 'Bruce Lee',
    category: 'Focus',
  },
  {
    quote: 'Clarity comes from action, not from overthinking the whole mountain.',
    author: 'MOTIVA',
    category: 'Focus',
  },
  {
    quote: 'Where your attention goes, your energy and progress flow.',
    author: 'MOTIVA',
    category: 'Focus',
  },
  // Self-confidence
  {
    quote: 'Believe you can and you are halfway there.',
    author: 'Theodore Roosevelt',
    category: 'Self-confidence',
  },
  {
    quote: 'Confidence is built on evidence—give yourself one small win right now.',
    author: 'MOTIVA',
    category: 'Self-confidence',
  },
  {
    quote: 'You are more capable than yesterday’s doubts led you to believe.',
    author: 'MOTIVA',
    category: 'Self-confidence',
  },
  {
    quote: 'Progress belongs to those who take the next kind, steady step forward.',
    author: 'MOTIVA',
    category: 'Self-confidence',
  },
];

const SMALL_STEP_SUGGESTIONS = [
  'Open the document or workspace and write just one sentence or line of code.',
  'Set a 2-minute timer and do only the setup step—no pressure to finish everything.',
  'Break your largest pending task into the smallest visible 2-minute milestone.',
  'Clear your desk or browser tabs so only your next priority remains visible.',
  'Read your "why" before starting—purpose turns effort into energy.',
];

/**
 * Deterministic daily quote based on local YYYY-MM-DD date string.
 */
function getDailyQuote(dateStr) {
  const targetDate = dateStr || new Date().toISOString().slice(0, 10);
  let hash = 0;
  for (let i = 0; i < targetDate.length; i += 1) {
    hash = (hash * 31 + targetDate.charCodeAt(i)) >>> 0;
  }
  const index = hash % QUOTES.length;
  return QUOTES[index];
}

function getAllQuotes(category) {
  if (category && QUOTE_CATEGORIES.includes(category)) {
    return QUOTES.filter((q) => q.category === category);
  }
  return QUOTES;
}

/**
 * Rule-based Future-Self Message Generator.
 * Never shames the user. Uses task title, personal_reason, starter_action,
 * priority, and avoids repeating the previous template index.
 */
function generateFutureSelfMessage(task, lastIndex = -1, isOverdue = false) {
  const title = (task.title || 'your task').trim();
  const reason = (task.personal_reason || '').trim();
  const starter = (task.starter_action || '').trim();
  const category = task.category || 'Personal';

  const templates = [
    () => ({
      headline: 'Your future self is built by the small things you do today.',
      body: reason
        ? `You set "${title}" because: "${reason}". Honor that vision with a calm first step.`
        : `Taking one calm step on "${title}" right now moves your ${category.toLowerCase()} goals forward.`,
      actionPrompt: starter
        ? `Don't think about completing the entire task. Start with your two-minute action: "${starter}".`
        : `Give "${title}" just two gentle minutes to build momentum.`,
      tone: 'encouraging',
    }),
    () => ({
      headline: 'Progress over perfection—just open the door.',
      body: reason
        ? `Remember why this matters to you: "${reason}". Even 1% forward today counts.`
        : `"${title}" doesn't need to be finished all at once. Small motion creates clarity.`,
      actionPrompt: starter
        ? `Your 2-minute starter is ready: "${starter}".`
        : `Take two minutes to outline or start the very first piece of "${title}".`,
      tone: 'compassionate',
    }),
    () => ({
      headline: isOverdue
        ? 'A fresh start is always available right now.'
        : 'Right now is a great moment for a small win.',
      body: reason
        ? `Your future self will thank you for remembering: "${reason}".`
        : `Every finished project begins with someone deciding to begin again without guilt.`,
      actionPrompt: starter
        ? `Skip the overwhelm—just do: "${starter}" (2 minutes).`
        : `Spend two minutes getting into position on "${title}".`,
      tone: 'calm',
    }),
    () => ({
      headline: 'Momentum loves tiny beginnings.',
      body: reason
        ? `Because "${reason}" matters to you, this task deserves a gentle start today.`
        : `Focus on starting "${title}", not finishing it. Once you begin, the resistance fades.`,
      actionPrompt: starter
        ? `Tap "Start My 2-Minute Action" and do: "${starter}".`
        : `Try a quick 2-minute session on "${title}" to break the inertia.`,
      tone: 'focused',
    }),
    () => ({
      headline: 'Keep one small promise to your future self.',
      body: reason
        ? `Reconnect with your purpose for "${title}": "${reason}".`
        : `Small consistent steps in ${category} compound faster than occasional bursts.`,
      actionPrompt: starter
        ? `All you need for the next 120 seconds: "${starter}".`
        : `Begin with the simplest action possible for "${title}".`,
      tone: 'inspiring',
    }),
  ];

  // Deterministic yet non-repeating index selection
  const seed = ((task.id || 1) + templates.length) % templates.length;
  let chosenIndex = seed;
  if (lastIndex >= 0 && lastIndex < templates.length) {
    chosenIndex = (lastIndex + 1) % templates.length;
  }

  const generated = templates[chosenIndex]();
  return {
    ...generated,
    messageIndex: chosenIndex,
    taskId: task.id,
    taskTitle: title,
    personalReason: reason,
    starterAction: starter,
  };
}

/**
 * Dynamic encouragement & achievement messages based on real user stats.
 */
function getDailyEncouragement(stats) {
  const { total = 0, completed = 0, completedToday = 0, streak = 0 } = stats || {};

  if (total === 0) {
    return {
      title: 'A Fresh Canvas Awaits',
      message: 'Add one meaningful task with a 2-minute starter action to build gentle momentum today.',
      badge: 'Ready to Begin',
    };
  }
  if (completedToday >= 3) {
    return {
      title: 'Incredible Momentum Today!',
      message: `You have completed ${completedToday} tasks today. Celebrate your focus and take mindful breaks too.`,
      badge: 'Daily Champion',
    };
  }
  if (completedToday >= 1) {
    return {
      title: 'Strong Step Forward',
      message: `You already checked off ${completedToday} task${completedToday > 1 ? 's' : ''} today. Small steps compound into lasting results.`,
      badge: 'In Motion',
    };
  }
  if (streak >= 3) {
    return {
      title: `${streak}-Day Consistency Streak`,
      message: 'Your steady rhythm is paying off. Start with a 2-minute action when you are ready.',
      badge: 'Steady Builder',
    };
  }
  if (completed > 0) {
    return {
      title: 'Every Completed Task Counts',
      message: `You have completed ${completed} task${completed > 1 ? 's' : ''} overall. Pick one small starter action whenever you are ready.`,
      badge: 'Growing',
    };
  }
  return {
    title: 'Start Light, Start Kind',
    message: 'Pick just one task and press "Start My 2-Minute Action". Action creates motivation.',
    badge: 'First Step',
  };
}

function getAchievementMilestones(stats) {
  const { completed = 0, streak = 0, completedToday = 0, activeGoals = 0, completedGoals = 0 } = stats || {};
  return [
    {
      id: 'first-step',
      title: 'First Step Taken',
      description: 'Complete your first task in MOTIVA',
      unlocked: completed >= 1,
      progress: Math.min(1, completed),
      target: 1,
    },
    {
      id: 'momentum-5',
      title: 'Momentum Builder',
      description: 'Complete 5 tasks overall',
      unlocked: completed >= 5,
      progress: Math.min(5, completed),
      target: 5,
    },
    {
      id: 'achiever-20',
      title: 'Steady Achiever',
      description: 'Complete 20 tasks overall',
      unlocked: completed >= 20,
      progress: Math.min(20, completed),
      target: 20,
    },
    {
      id: 'streak-3',
      title: '3-Day Rhythm',
      description: 'Complete tasks on 3 consecutive days',
      unlocked: streak >= 3,
      progress: Math.min(3, streak),
      target: 3,
    },
    {
      id: 'daily-focus',
      title: 'Focused Day',
      description: 'Complete 3 tasks in a single day',
      unlocked: completedToday >= 3,
      progress: Math.min(3, completedToday),
      target: 3,
    },
    {
      id: 'goal-finisher',
      title: 'Vision Keeper',
      description: 'Complete a personal goal in Motivation Center',
      unlocked: completedGoals >= 1,
      progress: Math.min(1, completedGoals),
      target: 1,
      extra: `${activeGoals} active`,
    },
  ];
}

module.exports = {
  QUOTE_CATEGORIES,
  QUOTES,
  SMALL_STEP_SUGGESTIONS,
  getDailyQuote,
  getAllQuotes,
  generateFutureSelfMessage,
  getDailyEncouragement,
  getAchievementMilestones,
};
