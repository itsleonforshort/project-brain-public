/* Acme Brain - strings.js
 * Every word Leon reads on screen, in one place, in plain simple words: buttons, tips, messages, chip text,
 * region and note-kind names, and dates ("3 days ago").
 * This is the file to read when checking the wording. Functions here build sentences that hold a number or a name.
 * Names and titles that come from notes are only ever put in with textContent, never as HTML.
 * The page only shows notes (view only, 5 Nov 2026), so there are no words here for editing, saving, connecting a folder,
 * renaming, archiving or restoring. Where a change is needed, the words say to ask Claude.
 *
 * Two small things stay outside this file on purpose:
 *   - the two lines in Open Acme Brain.html that show before any script has loaded ("Opening Acme Brain...", the no-script note);
 *   - the app log lines (log.js). They are short diagnostics for Claude, they never hold note text, and Leon only
 *     sees them if he opens "Show app log" to send them on.
 * It has no needs of its own, so it loads FIRST: every other file may use it (the pure modules too, in Node).
 */
(function (root) {
  'use strict';
  const ACB = (root.ACB = root.ACB || {});

  const s = (n) => (n === 1 ? '' : 's');

  const T = {
    app: { name: 'Acme Brain' },
    cancel: 'Cancel',
    close: 'Close',
    ok: 'OK',

    /* Names of keys on the keyboard, as shown on key caps. */
    keys: { ctrlK: 'Ctrl K', up: 'Up', down: 'Down', enter: 'Enter', esc: 'Esc', greater: '>' },

    /* "today", "3 days ago" ... for the date of a note. */
    ago: {
      never: 'never',
      today: 'today',
      yesterday: 'yesterday',
      days: (n) => n + ' days ago',
      months: (n) => n + ' months ago',
      years: (n) => n + ' years ago',
    },

    /* The six regions. `label` is the name, `name` the same in capitals (shown on the 3D map), `holds` the plain hint. */
    regions: {
      frontal: { label: 'Frontal', name: 'FRONTAL', holds: 'Projects, Decisions' },
      parietal: { label: 'Parietal', name: 'PARIETAL', holds: 'Systems, Tools' },
      temporal: { label: 'Temporal', name: 'TEMPORAL', holds: 'People, Teams' },
      occipital: { label: 'Occipital', name: 'OCCIPITAL', holds: 'Files, Documents' },
      cerebellum: { label: 'Cerebellum', name: 'CEREBELLUM', holds: 'Day logs, Lessons' },
      stem: { label: 'Brain stem', name: 'BRAIN STEM', holds: 'Rules, Home' },
    },

    /* Kinds of note. `label` is the full name, `short` is for the small chips. */
    types: {
      home: { label: 'Front page', short: 'Front page' },
      rule: { label: 'Rule', short: 'Rule' },
      project: { label: 'Project', short: 'Project' },
      decision: { label: 'Decision', short: 'Decision' },
      workflow: { label: 'n8n workflow', short: 'Workflow' },
      credential: { label: 'Credential (name and id only)', short: 'Credential' },
      datatable: { label: 'Data table', short: 'Data table' },
      tool: { label: 'Tool or system', short: 'Tool' },
      person: { label: 'Person', short: 'Person' },
      team: { label: 'Team', short: 'Team' },
      org: { label: 'Outside organisation', short: 'Outside group' },
      source: { label: 'File or document', short: 'File' },
      incident: { label: 'Incident or lesson', short: 'Lesson' },
      daily: { label: 'Day log', short: 'Day log' },
    },

    /* What the secret check calls each kind of key. */
    secretKinds: {
      jwt: 'JWT token',
      sk: 'sk- key',
      supabase: 'Supabase secret key',
      github: 'GitHub token',
      bearer: 'Bearer token',
      aws: 'AWS access key',
    },

    /* Why a note title is not allowed (the title rule of the note format, util.checkTitle). */
    title: {
      empty: 'Type a title.',
      tooLong: 'Keep the title under 120 characters.',
      lineBreak: 'The title cannot have a line break.',
      badChar: (c) => 'The title cannot hold the character ' + (c === '`' ? 'back-tick' : c) + '. Use plain words.',
      endsBad: 'The title cannot end with a dot or a space.',
      startsSpace: 'The title cannot start with a space.',
      reserved: 'Windows does not allow this name. Pick another one.',
      taken: (t) => 'A note called "' + t + '" already exists. Pick another title.',
    },

    nav: {
      label: 'Main pages',
      brandTip: 'Back to the map',
      map: 'Map',
      home: 'Home',
      items: 'Open items',
      health: 'Health',
      search: 'Search notes',
      searchLabel: 'Search notes and commands',
      searchTip: 'Search notes, find words and run commands (Ctrl K)',
      archive: 'Archived notes',
      help: 'Keyboard shortcuts (?)',
      more: 'More',
      toDark: 'Switch to the dark theme',
      toLight: 'Switch to the light theme',
      healthSecret: 'A note may hold a secret key. Open Health.',
      healthProblems: (n) => n + ' thing' + s(n) + ' to look at',
      viewOnly: 'View only',
      viewOnlyTip: (when) => 'This page only shows your notes. It shows them as they were on ' + when + '. To change a note, ask Claude.',
      viewOnlyTipNoDate: 'This page only shows your notes. To change a note, ask Claude.',
    },

    banner: {
      label: 'Messages',
      secrets: (n) =>
        (n === 1 ? 'A note may hold a secret key.' : n + ' notes may hold secret keys.') +
        ' Keep keys in n8n credentials, never in notes. ' +
        (n === 1 ? 'Ask Claude to take the key out.' : 'Ask Claude to take the keys out.'),
      seeWhere: 'See where',
      noCopy: 'Your notes could not be loaded. Ask Claude to update Acme Brain.',
    },

    drawer: { label: 'Note panel', resize: 'Drag to change the width of this panel' },

    /* The small chips: region, kind, status, date, tags. */
    chips: {
      regionTip: (label, holds) => label + ' region: ' + holds,
      typeTip: 'What kind of note this is',
      statusTip: 'Status',
      noStatus: 'no status',
      noUpdate: 'no update date',
      noUpdateTip: 'This note has no update date.',
      updated: (ago) => 'updated ' + ago,
      updatedTip: (date, staleDays) => 'Last updated ' + date + (staleDays ? '. More than ' + staleDays + ' days ago.' : ''),
      links: (n) => n + ' link' + s(n),
    },

    /* Small texts that come out of a note's own words. */
    md: {
      archivedTip: 'This note is archived.',
      missingTip: 'Not written yet.',
      pictureTip: 'Pictures from the internet are not loaded.',
      pictureNotShown: 'picture not shown',
      cannotShow: 'This note could not be shown. Ask Claude to look at it.',
    },

    reader: {
      back: 'Back',
      forward: 'Forward',
      more: 'Note actions',
      howTo: 'How to change',
      howToTip: 'This page cannot change notes. Click to see how to get one changed.',
      focus: 'Focus on map',
      focusTip: 'Show this note and its neighbours on the map (F)',
      close: 'Close this panel',
      copyLink: 'Copy the [[link]]',
      copyFileName: 'Copy file path',
      archivedChip: 'archived',
      archivedNotice: (date, from) =>
        'This note is archived' + (date ? ' on ' + date : '') + (from ? '. It came from ' + (from === '(root)' ? 'the main folder' : from) : '') + '.',
      archivedAsk: 'To bring it back, ask Claude.',
      noFm: 'no details',
      noFmTip: 'This note has no details at the top, so its region and kind are guessed from its folder.',
      taskTip: 'To change this box, ask Claude.',
      linkedFrom: 'Linked from',
      linksTo: 'Links to',
      noBacklinks: 'No note links here yet.',
      noOutgoing: 'This note links to nothing.',
      notWritten: 'Not written yet',
      missingTitle: 'This note does not exist yet.',
      missingText: 'A link points here. To add the note, ask Claude.',
    },

    /* The box that says how to get a note changed (opened from the View only label, the note panel and the search). */
    howTo: {
      title: 'How to change a note',
      text1: 'This page only shows your notes. It cannot change them.',
      text2: 'To change a note, tell Claude in the chat. Claude edits the note. This page shows the change when you come back to it.',
      thisNote: (t) => 'This note: ' + t,
      copy: 'Copy note name',
      copyText: (t, p) => 'Acme Brain note "' + t + '" (' + p + ')',
    },

    map: {
      legendTitle: 'REGIONS',
      showing: (a, b) => 'Showing ' + a + ' of ' + b + ' notes',
      found: (n) => (n === 1 ? '1 match' : n + ' matches'),
      matchAt: (i, n) => 'Match ' + i + ' of ' + n,
      stats: (notes, links) => notes + ' notes, ' + links + ' links',
      hideRegion: 'Hide',
      showRegion: 'Show',
      regionPills: 'Regions',
      viewPills: 'View options',
      regionPillTip: (label, holds, on) => label + ': ' + holds + '. Click to ' + (on ? 'hide' : 'show') + '.',
      pillLabels: 'Labels',
      pillLabelsAll: 'All labels',
      pillLabelsOff: 'Labels off',
      pillAll: 'All',
      pillNone: 'None',
      pill3d: '3D',
      pill2d: '2D',
      pillGlow: 'Glow',
      pillArchived: 'Archived',
      pillGhosts: 'Missing links',
      pillFocus: 'Focus',
      pillStep1: '1 step',
      pillStep2: '2 steps',
      pillFit: 'Whole brain',
      findPlaceholder: 'Find on the map...',
      findLabel: 'Find notes on the map. The others fade.',
      findClear: 'Clear the search',
      labelsTip: 'Change which names show: main notes, every note, or none (L)',
      allTip: 'Show every region',
      noneTip: 'Hide every region',
      view3d: 'Show the 3D map',
      view2d: 'Show the flat map',
      glowTip: 'Glow around the dots (G)',
      archivedTip: 'Also show archived notes',
      ghostsTip: 'Show links to notes that are not written yet',
      focusTip: 'Show only this note and the notes next to it (F)',
      depth1: 'One step away',
      depth2: 'Two steps away',
      fitTip: 'Show the whole brain again',
      hint3d: 'Drag to turn. Scroll to zoom. Shift-drag to move.',
      hint2d: 'Drag to move. Scroll to zoom. Click a dot to open it.',
      emptyNoneTitle: 'No notes yet.',
      emptyNoneText: 'Ask Claude to update Acme Brain.',
      emptyHiddenTitle: 'All regions are hidden.',
      emptyHiddenText: 'Turn one on in the list on the left.',
      showAll: 'Show all',
      emptyNoMatchTitle: 'Nothing found for this search.',
      emptyNoMatchText: 'Try fewer words, or check the spelling.',
      emptyBrokenTitle: 'The map could not start.',
      emptyBrokenText: 'The rest of the app still works. Press Ctrl K to find notes.',
      ghostTip: 'Not written yet. Ask Claude to write it.',
      ghostChip: 'missing',
      lost3d: 'The 3D map stopped working. Showing the flat map instead.',
      no3d: '3D is not available on this computer.',
      glowOff: 'Glow was turned off because this computer is working hard. You can turn it on again.',
      focusNeedsNote: 'Open a note first, then use Focus.',
      focusNoLinks: 'This note has no links, so there is nothing nearby.',
    },

    palette: {
      label: 'Search',
      placeholder: 'Search notes, or type > for commands',
      recent: 'Recent notes',
      notes: 'Notes',
      textMatches: 'Words inside notes',
      commands: 'Commands',
      move: 'move',
      openIt: 'open',
      closeIt: 'close',
      commandsOnly: 'commands',
      noneTitle: 'Nothing found.',
      noneText: 'Try other words, or start with > to see commands.',
    },

    cmd: {
      home: 'Go to Home',
      map: 'Go to the map',
      items: 'Open items',
      health: 'Health check',
      archive: 'Archived notes',
      to2d: 'Switch to the flat 2D map',
      to3d: 'Switch to the 3D map',
      labels: 'Change which labels show',
      glow: 'Turn the glow on or off',
      theme: 'Switch the theme (dark or light)',
      shortcuts: 'Keyboard shortcuts',
      howTo: 'How to change a note',
      find: 'Find on the map',
      focusNote: (t) => 'Focus on "' + t + '" on the map',
      rescan: 'Refresh notes',
      log: 'Show app log',
    },

    archive: {
      title: 'Archived notes',
      sub: (n) => n + ' archived note' + s(n) + '. ' + (n === 1 ? 'It is' : 'They are') + ' kept here. To bring one back, ask Claude.',
      findPlaceholder: 'Find an archived note...',
      findLabel: 'Find an archived note',
      emptyTitle: 'Nothing archived.',
      emptyText: 'Archived notes are kept here. To archive a note, ask Claude.',
      noMatchTitle: 'Nothing found for this search.',
      noMatchText: 'Try fewer words.',
      archivedOn: (d) => 'Archived ' + d,
      cameFrom: (f) => 'From ' + f,
      rootFolder: 'the main folder',
      open: 'Open',
      openTip: 'Read this note (it stays archived)',
    },

    items: {
      title: 'Open items',
      summary: (open, groups, done) => open + ' open item' + s(open) + ' in ' + groups + ' place' + s(groups) + '. ' + done + ' done.',
      findPlaceholder: 'Find an open item...',
      findLabel: 'Find an open item',
    },

    board: {
      boxTip: 'To mark this done, ask Claude.',
      openItem: (t) => 'Open item: ' + t,
      emptyItem: '(empty item)',
      fromTip: 'The note this item is written in',
      openCount: (n) => n + ' open',
      countTip: 'Open items',
      doneCount: (n) => n + ' done',
      doneTip: 'Finished items',
      showMore: (n) => 'Show ' + n + ' more',
      emptyTitle: 'No open items.',
      emptyText: 'Nothing is waiting.',
      noMatchTitle: 'Nothing found for this search.',
      noMatchText: 'Try fewer words.',
    },

    home: {
      title: 'Acme Brain',
      summary: (notes, links, last) => notes + ' notes, ' + links + ' links. Last change ' + last + '.',
      howTo: 'This page only shows your notes. To change one, ask Claude.',
      asOf: (when) => 'These are the notes as they were on ' + when + '.',
      regionTip: (label) => 'Show only ' + label + ' on the map',
      lastChange: (a) => 'changed ' + a,
      noDate: 'no date',
      noStatus: 'no status',
      recent: 'Recently updated',
      projects: 'Projects',
      noProjects: 'No project notes yet.',
      waiting: 'Waiting for',
      waitingNote: 'Open items from every note, grouped by project. To mark one done, ask Claude.',
      health: 'Health check',
      healthTip: 'Open the Health page',
      brokenLinks: 'Broken links',
      orphans: 'Unlinked notes',
      missingInfo: 'Missing info',
      noSecrets: 'No secret keys found',
      secretsFound: (n) => 'Possible secret key in ' + n + ' note' + s(n),
      front: 'Front page',
      frontNote: 'This is Home.md, the page Claude reads first.',
      openFront: 'Open Home',
    },

    health: {
      title: 'Health',
      sub: (n) => 'Checks across ' + n + ' notes. To fix something here, ask Claude.',
      recheck: 'Check again',
      allGoodTitle: 'All good.',
      allGoodText: 'No broken links, unlinked notes or secret keys found.',
      cSecrets: 'Secret keys',
      cBroken: 'Broken links',
      cOrphans: 'Unlinked notes',
      cMissing: 'Missing info',
      cMismatch: 'Name differs',
      cStale: 'Old notes',
      cDuplicates: 'Same names',
      // the auto-update checks (Humanizer, 25 Nov 2026: docs/auto-update/humanizer-words-task5.md)
      cFacts: 'Facts that differ',
      cBehind: 'Maybe out of date',
      secretsTitle: 'Secret key check',
      secretsHelp:
        'Looks for text that could be a secret key. These start with eyJhbGciOi, sk-, sb_secret, ghp_, gho_, Bearer or AKIA. Keep keys in n8n credentials, never in notes. Only the first letters are shown.',
      secretLine: (kind, line) => kind + ', line ' + line,
      maskTip: 'Only the first letters are shown',
      // A note holds an id that a project's STATE.md lists as old (red, counted). "Line 17 says `1a2b3c4d`. STATE.md now says
      // `5e6f7a8b` (Workflow A live version)." A version id that is no fact's Now value has no Now value and no fact name: then
      // only the first sentence is said.
      factsTitle: 'Facts that do not match',
      factsHelp: 'This note has an id that the status file says is old. To fix it, ask Claude.',
      factLine: (line, value, now, fact) =>
        'Line ' + line + ' says `' + value + '`.' + (now ? ' STATE.md now says `' + now + '`' + (fact ? ' (' + fact + ')' : '') + '.' : ''),
      brokenTitle: 'Broken links',
      brokenHelp: 'A [[link]] points to a note that does not exist yet.',
      wantsNote: (t) => 'wants a note called "' + t + '"',
      orphansTitle: 'Unlinked notes',
      orphansHelp: 'Notes with no links to or from them. Claude can link them from Home or a project so they can be found.',
      missingTitle: 'Missing information',
      missingHelp: 'Notes without a description, region, kind or update date. Project, decision and system notes also need a status.',
      // What is missing ("Missing: description, update date"), then one short sentence for each value that is there but wrong.
      // When both are there the list ends with a full stop: "Missing: description. Status "x" is not a known status."
      missingList: (p, wrong) => {
        const bad = (wrong || []).map((w) => (w.kind === 'status' ? T.health.wrongStatus(w.word) : T.health.dateExtra));
        const gone = p && p.length ? 'Missing: ' + p.map((x) => (x === 'no frontmatter' ? 'the details at the top' : x === 'type' ? 'kind' : x === 'updated' ? 'update date' : x)).join(', ') + (bad.length ? '.' : '') : '';
        return [gone].concat(bad).filter(Boolean).join(' ');
      },
      wrongStatus: (word) => 'Status "' + word + '" is not a known status.',
      dateExtra: 'Extra text after the update date.',
      mismatchTitle: 'Title and file name differ',
      mismatchHelp: 'The title inside the note is not the same as its file name. Links work by title.',
      mismatchText: (t, f) => 'Title "' + t + '", file "' + f + '.md"',
      // "Maybe out of date": a calm reminder, never a problem. The dates are the note dates (YYYY-MM-DD), as elsewhere on the page.
      behindTitle: 'Maybe out of date',
      behindHelp: "The project's status file is newer than this note. This is only a reminder. To update the note, ask Claude.",
      behindLine: (newest, updated) => 'Status file: news up to ' + newest + '. This note: last updated ' + updated + '.',
      newFolderLine: (name) => 'The folder "' + name + '" is not in Acme Brain yet.',
      noStateLine: (name) => 'The folder "' + name + '" has no status file yet.',
      replacedLine: (old, by, part) => 'Points to a file that was ' + (part == null ? '' : 'partly ') + 'replaced: ' + old + '. The new file is ' + by + '.',
      staleTitle: 'Old notes',
      staleHelp: 'Not changed for more than 30 days. This is only a reminder. Nothing needs fixing.',
      duplicatesTitle: 'Same title or alias',
      duplicatesHelp: 'Two notes share a title or an alias (a second name for a note). Links go to the first one.',
      duplicateText: (kind, text) => 'Two notes use the ' + kind + ' "' + text + '":',
      noOutTitle: 'Links to nothing',
      noOutHelp: 'Notes that do not link to any other note. Only for your information.',
      toArchivedTitle: 'Links to archived notes',
      toArchivedHelp: 'These links still work, but the note they point to is archived.',
      linksArchived: (t) => 'links to the archived note "' + t + '"',
      showAll: (n) => 'Show all ' + n,
      showLess: 'Show fewer',
      clearTitle: 'Checked, nothing found',
      lineText: (n) => 'line ' + n,
      noDescription: 'No description',
    },

    toast: {
      rescanned: (n) => 'Refreshed. ' + n + ' notes found.',
      linkCopied: 'Link copied.',
      pathCopied: 'File path copied.',
      copyFailed: 'Could not copy.',
      detailsCopied: 'Details copied.',
      copyDetails: 'Copy details',
      copiedForClaude: 'Copied. Paste it in your message to Claude.',
      viewOnly: 'This page only shows notes. To change a note, ask Claude.',
      notesUpdated: 'The notes were updated. You are seeing the new version.',
      nothingNew: 'Nothing new to show.',
      refreshFailed: 'The notes could not be refreshed. You still see the earlier version. Tell Claude.',
      // Added in the QA fix round of 5 Nov 2026 (QA M3). The Coder proposed these two. The Humanizer kept them on 5 Nov 2026 (docs/humanizer-round6.md):
      refreshBusy: 'Already looking for new notes. Try again in a moment.',
      refreshFailedNoCopy: 'The notes still could not be loaded. Ask Claude to update Acme Brain.',
      onlyRegion: (label) => 'Showing only ' + label + '. Press All to see everything.',
      labels: (mode) => (mode === 'hubs' ? 'Labels: main notes' : mode === 'all' ? 'Labels: every note' : 'Labels: off'),
      glowOn: 'Glow on',
      glowOff: 'Glow off',
      oops: 'Something went wrong. Your notes are safe.',
    },

    menu: {
      rescan: 'Refresh notes',
      log: 'Show app log',
      shortcuts: 'Keyboard shortcuts',
      resetLayout: 'Reset the layout',
      resetTitle: 'Reset the layout?',
      resetText: 'Theme, panel width and map choices go back to how they started.',
      resetConfirm: 'Reset',
    },

    shortcuts: {
      title: 'Keyboard shortcuts',
      or: 'or',
      note: 'The single keys work when you are not typing in a box.',
      groups: [
        {
          title: 'ANYWHERE',
          items: [
            { keys: ['Ctrl K', 'Ctrl P'], text: 'Search notes, find words, run commands' },
            { keys: ['/'], text: 'Open the search' },
            { keys: ['?'], text: 'Show this sheet' },
            { keys: ['Esc'], text: 'Close a box, close the panel, or leave Focus' },
          ],
        },
        {
          title: 'PAGES',
          items: [
            { keys: ['M'], text: 'The map' },
            { keys: ['H'], text: 'Home' },
          ],
        },
        {
          title: 'THE MAP',
          items: [
            { keys: ['T'], text: 'Switch between 3D and flat' },
            { keys: ['L'], text: 'Change which labels show' },
            { keys: ['F'], text: 'Focus on the open note' },
            { keys: ['G'], text: 'Glow on or off' },
          ],
        },
      ],
    },

    log: {
      title: 'App log',
      note: 'The last 200 lines. It never holds the text of a note.',
      empty: 'Nothing logged yet.',
      copy: 'Copy',
      copied: 'Log copied.',
    },

    fatal: {
      title: 'Acme Brain could not start',
      text: 'Your notes are safe. Try again. If it keeps happening, tell Claude and paste the text below.',
      reload: 'Try again',
    },
  };

  ACB.T = T;
  if (typeof module === 'object' && module.exports) module.exports = T;
})(typeof window !== 'undefined' ? window : globalThis);
