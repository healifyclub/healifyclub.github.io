/* Public Healify starter content. English only.
   APP_NAME is the display name. lists are the home-screen buttons, in order.
   backgrounds keep the same ids and image files as the picker. */
var BAL_SOON = { he: "Explanation coming soon", en: "Explanation coming soon" };
window.BAL_DATA = {
  APP_NAME: { he: "Healify", en: "Healify" },
  subtitle: {
    he: "Calm, balance, and practical steps for hard moments.",
    en: "Calm, balance, and practical steps for hard moments."
  },
  instruction: {
    he: "Choose one or more of these lists to help yourself settle, reset, and move through the day.",
    en: "Choose one or more of these lists to help yourself settle, reset, and move through the day."
  },
  lists: [
    {
      id: "stress", icon: "🌊",
      title: { he: "High Stress Right Now", en: "High Stress Right Now" },
      items: [
        { he: "Put both feet on the floor", en: "Put both feet on the floor",
          detail: { he: "Press your feet down and name five things you can see.", en: "Press your feet down and name five things you can see." } },
        { he: "Unclench jaw and shoulders", en: "Unclench jaw and shoulders",
          detail: { he: "Drop your shoulders, soften your jaw, and let the next breath be slower.", en: "Drop your shoulders, soften your jaw, and let the next breath be slower." } },
        { he: "Drink a glass of water", en: "Drink a glass of water",
          detail: { he: "Sip slowly. Give your body a simple, finished task.", en: "Sip slowly. Give your body a simple, finished task." } },
        { he: "Step outside or to a window", en: "Step outside or to a window",
          detail: { he: "Look at something far away for one minute.", en: "Look at something far away for one minute." } },
        { he: "Screens off for 10 minutes", en: "Screens off for 10 minutes",
          detail: { he: "Put the phone down and let your eyes rest.", en: "Put the phone down and let your eyes rest." } },
        { he: "Ask: what do I need right now?", en: "Ask: what do I need right now?",
          detail: { he: "Water, quiet, movement, or a short pause all count.", en: "Water, quiet, movement, or a short pause all count." } }
      ]
    },
    {
      id: "ground", icon: "🪨",
      title: { he: "Grounding & Reset", en: "Grounding & Reset" },
      items: [
        { he: "Name 5 things you can see", en: "Name 5 things you can see",
          detail: { he: "Say them out loud or in your head, one by one.", en: "Say them out loud or in your head, one by one." } },
        { he: "Name 4 things you can feel", en: "Name 4 things you can feel",
          detail: { he: "Clothes, chair, air on your skin, feet on the floor.", en: "Clothes, chair, air on your skin, feet on the floor." } },
        { he: "Hold something cool or textured", en: "Hold something cool or textured",
          detail: { he: "A glass, a stone, or fabric. Notice the temperature and weight.", en: "A glass, a stone, or fabric. Notice the temperature and weight." } },
        { he: "Walk to another room and back", en: "Walk to another room and back",
          detail: { he: "Move slowly and notice each step.", en: "Move slowly and notice each step." } },
        { he: "Wash your hands with warm water", en: "Wash your hands with warm water",
          detail: { he: "Feel the water, then dry your hands fully.", en: "Feel the water, then dry your hands fully." } }
      ]
    },
    {
      id: "calm", icon: "🌬️",
      title: { he: "Calm & Breathing", en: "Calm & Breathing" },
      items: [
        { he: "Breathe in for 4, out for 6", en: "Breathe in for 4, out for 6",
          detail: { he: "Repeat six times. Longer exhales help the body settle.", en: "Repeat six times. Longer exhales help the body settle." } },
        { he: "Box breathing: 4-4-4-4", en: "Box breathing: 4-4-4-4",
          detail: { he: "In, hold, out, hold. Keep the count gentle.", en: "In, hold, out, hold. Keep the count gentle." } },
        { he: "Hand on chest, hand on belly", en: "Hand on chest, hand on belly",
          detail: { he: "Let the belly rise more than the chest.", en: "Let the belly rise more than the chest." } },
        { he: "Sigh out loud once", en: "Sigh out loud once",
          detail: { he: "A long audible exhale can drop tension quickly.", en: "A long audible exhale can drop tension quickly." } },
        { he: "Sit and count 10 slow breaths", en: "Sit and count 10 slow breaths",
          detail: { he: "If you lose count, start again from one.", en: "If you lose count, start again from one." } }
      ]
    },
    {
      id: "habits", icon: "🌿",
      title: { he: "Daily Balance Habits", en: "Daily Balance Habits" },
      items: [
        { he: "Drink water after waking", en: "Drink water after waking",
          detail: { he: "Start the day with one simple care step.", en: "Start the day with one simple care step." } },
        { he: "Get daylight for a few minutes", en: "Get daylight for a few minutes",
          detail: { he: "Stand by a window or step outside.", en: "Stand by a window or step outside." } },
        { he: "Eat one regular meal", en: "Eat one regular meal",
          detail: { he: "Keep it simple. Steady food helps steady mood.", en: "Keep it simple. Steady food helps steady mood." } },
        { he: "Move your body for 5 minutes", en: "Move your body for 5 minutes",
          detail: { he: "Walk, stretch, or shake out your arms.", en: "Walk, stretch, or shake out your arms." } },
        { he: "Write one thing that went okay", en: "Write one thing that went okay",
          detail: { he: "A small note is enough.", en: "A small note is enough." } },
        { he: "Set a wind-down time tonight", en: "Set a wind-down time tonight",
          detail: { he: "Pick a time to dim screens and slow down.", en: "Pick a time to dim screens and slow down." } }
      ]
    },
    {
      id: "focus", icon: "🎯",
      title: { he: "Focus & Clarity", en: "Focus & Clarity" },
      items: [
        { he: "Write the next one step", en: "Write the next one step",
          detail: { he: "Make it small enough to start in two minutes.", en: "Make it small enough to start in two minutes." } },
        { he: "Clear one surface", en: "Clear one surface",
          detail: { he: "A desk corner or table is enough.", en: "A desk corner or table is enough." } },
        { he: "Set a 10-minute timer", en: "Set a 10-minute timer",
          detail: { he: "Work on only the next step until it rings.", en: "Work on only the next step until it rings." } },
        { he: "Close extra tabs", en: "Close extra tabs",
          detail: { he: "Keep only what this task needs.", en: "Keep only what this task needs." } },
        { he: "Stand up and reset posture", en: "Stand up and reset posture",
          detail: { he: "Roll your shoulders and look away from the screen.", en: "Roll your shoulders and look away from the screen." } }
      ]
    }
  ],
  defaultBg: "sunset",
  backgrounds: [
    { id: "sunset",    he: "Sunset",       en: "Sunset" },
    { id: "forest",    he: "Forest",       en: "Forest" },
    { id: "mountains", he: "Mountains",    en: "Mountains" },
    { id: "house",     he: "Safe house",   en: "Safe house" },
    { id: "sea",       he: "Beach",        en: "Beach" },
    { id: "lake",      he: "Lake",         en: "Lake" },
    { id: "meadow",    he: "Meadow",       en: "Meadow" },
    { id: "stars",     he: "Starry night", en: "Starry night" },
    { id: "waterfall", he: "Waterfall",    en: "Waterfall" },
    { id: "snow",      he: "Snowy cabin",  en: "Snowy cabin" }
  ]
};
