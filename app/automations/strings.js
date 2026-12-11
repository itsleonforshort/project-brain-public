// The words the Automations panel shows (PRD Rule 7; design-automations-panel.md 3.3). Every word on screen comes from here.
// These are the final words: the Designer's drafts (docs/designer-phase7-rulings.md part 5, section 23, DD168) with the Humanizer's
// changes (docs/humanizer-phase7.md, sections 1 and 2; task C9c). Unit test U8 locks them, and a change is made here and in U8 in the
// same step.
// - Words shown in capitals on screen (AUTOMATIONS, LIVE, OFF OR TEST, WORKING, FAILED and the rest) are stored in normal case
//   and shown in capitals by the style, so screen readers read words, not letters (DD168).
// - Words with a number, a name or a time are small functions, never holes in a string (U8 refuses braces).
// - Times are written by hand in automations.js from the pieces below (23.H), so they never depend on the PC's language.
(function () {
  'use strict';

  /** The fixed words. */
  var strings = Object.freeze({
    // A. The panel frame and header
    'panel.heading': 'Automations',
    'panel.close': 'Close the automations panel',
    'panel.checking': 'Checking your automations...',
    'panel.nothing': 'No automations to show.',
    'panel.configBroken': 'The automations list could not be read. Ask Claude.',
    // B. Summary lines
    'sum.jobsCantRead': 'Can\'t read the jobs on this PC right now',
    'sum.allWorking': 'All live automations are working',
    // C. A client's part
    'part.live': 'Live',
    'part.other': 'Other live workflows',
    'part.offOrTest': 'Off or test',
    'part.show': 'Show',
    'part.hide': 'Hide',
    'part.showLabel': 'Show the off or test list',
    'part.hideLabel': 'Hide the off or test list',
    'part.jobsNote': 'Windows keeps only the last run of each job. So a job shows Failed only if its last run failed.',
    // D. A source's line
    'src.linkMayBeOff': 'The ngrok link may be off.',
    'src.nothingYet': 'Nothing to show yet.',
    'src.panelOnly': 'It is still checked while this panel is open.',
    'src.noBarWarning': 'Until the 1st of next month, the bar at the bottom will not warn you about it.',
    'src.countLost': 'Project Brain lost its count of this month\'s requests.',
    'src.askClaude': 'Ask Claude.',
    // E. An n8n row
    'state.working': 'Working',
    'state.failed': 'Failed',
    'state.cantCheck': 'Can\'t check',
    'state.off': 'Off',
    'state.test': 'Test',
    'state.notPublished': 'Not published',
    'state.subNotPublished': 'Sub not published',
    'role.sub': 'Sub workflow',
    'role.error': 'Error workflow',
    'why.callsFail': 'Calls to it fail.',
    'why.alertsOff': 'Error alerts are off.',
    'tip.offN8n': 'Not published in n8n',
    'tip.testN8n': 'Counted as a test, from its name or the automations list',
    'tip.mainOff': 'Grey because its main workflow is off',
    'tip.mainTest': 'Grey because its main workflow is a test',
    'run.failedIn24h': 'A run failed in the last 24 hours.',
    'run.noRuns': 'No runs yet',
    'run.noSaved': 'No saved successful runs',
    'run.runningNow': 'Running now',
    'run.manyFailures': '100 or more failed runs',
    'row.open': 'Open in n8n',
    // F. A Windows job row
    'job.onPc': 'On this PC',
    'state.notRun': 'Did not run',
    'state.missing': 'Not found',
    'tip.offJob': 'Switched off in Windows Task Scheduler',
    'tip.testJob': 'Marked as a test in the automations list',
    'job.queued': 'Waiting to start',
    'job.alreadyRunning': 'Windows could not start it, because the last run was still going.',
    'job.conditionNotMet': 'Windows did not run it. A condition on the job was not met.',
    'job.stopped': 'Stopped before it finished',
    'job.cantRead': 'Can\'t read the jobs on this PC right now.',
    'job.missing': 'This job is not on this PC. It may have been removed or renamed. Ask Claude.',
    'job.noteFailed': 'Its result note says it failed.',
    'job.noteWaiting': 'Waiting for your approval',
    'job.noteUnreadable': 'Can\'t read the Daily Check\'s result note.',
    // H. Times: the 12-hour clock
    'time.am': 'AM',
    'time.pm': 'PM',
  });

  /** H. The month names, January first. */
  var months = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);

  /**
   * The words with a number, a name or a time. `n` is a whole number, `source` a source's name ("Acme's n8n"), `client` a client's
   * name, `name` a workflow's or job's name, `clock` a time like "7:02 AM", `at` an "at" time and `phrase` a whole "at" phrase
   * (both from automations.js, 23.H), `when` a run time inside a sentence ("today 7:02 AM").
   */
  var words = Object.freeze({
    // A
    'panel.lastChecked': function (at) { return 'Last checked ' + at + '.'; },
    'panel.pace': function (n) { return n === 1 ? 'Checks every minute while this panel is open.' : 'Checks every ' + n + ' minutes while this panel is open.'; },
    'panel.configBrokenRed': function (n) {
      return n === 1 ? 'The bar at the bottom still shows 1 failed automation, counted before the list could not be read.'
        : 'The bar at the bottom still shows ' + n + ' failed automations, counted before the list could not be read.';
    },
    // B
    'sum.failed': function (n) { return n === 1 ? '1 live automation failed' : n + ' live automations failed'; },
    'sum.subsNotPublished': function (n) { return n === 1 ? '1 sub workflow is not published' : n + ' sub workflows are not published'; },
    'sum.cantCheck': function (source) { return source + ' can\'t be checked right now'; },
    'sum.paused': function (source) { return 'Background checks of ' + source + ' are paused'; },
    'sum.stopped': function (source) { return 'Checks of ' + source + ' are stopped until the 1st of next month'; },
    'sum.jobsNotRun': function (n) { return n === 1 ? '1 job on this PC did not run' : n + ' jobs on this PC did not run'; },
    'sum.jobsMissing': function (n) { return n === 1 ? '1 listed job is not on this PC' : n + ' listed jobs are not on this PC'; },
    // C
    'part.lastChecked': function (at) { return 'Last checked ' + at + '.'; },
    'part.pace': function (source, n) { return n === 1 ? source + ' is checked every minute.' : source + ' is checked every ' + n + ' minutes.'; },
    'part.paceNgrok': function (source, n) {
      return n === 1 ? source + ' is checked every minute, to save the ngrok link\'s monthly limit.'
        : source + ' is checked every ' + n + ' minutes, to save the ngrok link\'s monthly limit.';
    },
    'part.ngrokNote': function (client) { return 'The first ' + client + ' link you open may show a warning page from ngrok. That is normal.'; },
    // D
    'src.unreachable': function (source) { return 'Can\'t reach ' + source + ' right now.'; },
    'src.keyMissing': function (source) { return 'Project Brain has no key for ' + source + '. Ask Claude.'; },
    'src.settingsUnreadable': function (source) { return 'Project Brain could not read Claude\'s settings file to find the key for ' + source + '. Ask Claude.'; },
    'src.keyRefused': function (source) { return source + ' did not accept the key. Ask Claude.'; },
    'src.unsupported': function (source) { return source + ' did not accept a question from Project Brain. Ask Claude.'; },
    'src.rateLimited': function (source, phrase) { return source + ' asked Project Brain to wait. It will check again ' + phrase + '.'; },
    'src.rateLimitedSoon': function (source) { return source + ' asked Project Brain to wait. It will check again soon.'; },
    'src.badAnswer': function (source) { return source + ' gave an answer Project Brain could not read. Ask Claude.'; },
    'src.tooMany': function (source) { return source + ' has more workflows than Project Brain can show. Ask Claude.'; },
    'src.unknown': function (source) { return 'Project Brain can\'t check ' + source + ' right now. Ask Claude.'; },
    'src.shownAt': function (phrase) { return 'Showing what it said ' + phrase + '.'; },
    'src.pausedLimit': function (source) { return 'Background checks of ' + source + ' are paused, to save the ngrok link\'s monthly limit.'; },
    'src.pausedLost': function (source) { return 'Background checks of ' + source + ' are paused.'; },
    'src.stoppedLimit': function (source) {
      return 'Checks of ' + source + ' are stopped until the 1st of next month, to save the ngrok link\'s monthly limit.';
    },
    'src.stopped': function (source) { return 'Checks of ' + source + ' are stopped until the 1st of next month.'; },
    // E
    'run.lastWorked': function (when) { return 'Last run worked, ' + when + '.'; },
    'run.failedLately': function (when) { return 'A run failed ' + when; },
    'sub.count': function (n) { return n === 1 ? 'Has 1 sub workflow.' : 'Has ' + n + ' sub workflows.'; },
    'sub.failed': function (n) { return n === 1 ? '1 of them failed.' : n + ' of them failed.'; },
    'sub.notPublished': function (n) { return n === 1 ? '1 of them is not published.' : n + ' of them are not published.'; },
    'row.unseen': function (n) { return n === 1 ? 'Calls 1 workflow Project Brain cannot see.' : 'Calls ' + n + ' workflows Project Brain cannot see.'; },
    'row.openLabel': function (name) { return 'Open ' + name + ' in n8n, in a new tab'; },
    'row.showSubs': function (name) { return 'Show the sub workflows of ' + name; },
    'row.hideSubs': function (name) { return 'Hide the sub workflows of ' + name; },
    // F (`code` is the Windows code, already written as 0x and 8 hex digits in capitals)
    'job.failed': function (code) { return 'Last run failed (Windows code ' + code + ')'; },
    // H. <when> at the start of a line
    'time.today': function (clock) { return 'Today ' + clock; },
    'time.yesterday': function (clock) { return 'Yesterday ' + clock; },
    'time.date': function (day, month, clock) { return day + ' ' + month + ', ' + clock; },
    'time.dateYear': function (day, month, year, clock) { return day + ' ' + month + ' ' + year + ', ' + clock; },
    // H. <when> inside a sentence (the date forms are the same as above)
    'time.todayIn': function (clock) { return 'today ' + clock; },
    'time.yesterdayIn': function (clock) { return 'yesterday ' + clock; },
    // H. <at>, after "Last checked"
    'time.atToday': function (clock) { return clock; },
    'time.atYesterday': function (clock) { return 'yesterday at ' + clock; },
    'time.atDate': function (day, month, clock) { return day + ' ' + month + ' at ' + clock; },
    'time.atDateYear': function (day, month, year, clock) { return day + ' ' + month + ' ' + year + ' at ' + clock; },
    // H. the whole <at phrase>, for "Showing what it said ..." and "It will check again ..."
    'time.phraseToday': function (clock) { return 'at ' + clock; },
    'time.phraseYesterday': function (clock) { return 'yesterday at ' + clock; },
    'time.phraseTomorrow': function (clock) { return 'tomorrow at ' + clock; },
    'time.phraseDate': function (day, month, clock) { return 'on ' + day + ' ' + month + ' at ' + clock; },
    'time.phraseDateYear': function (day, month, year, clock) { return 'on ' + day + ' ' + month + ' ' + year + ' at ' + clock; },
  });

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { strings: strings, words: words, months: months };
    return;
  }
  window.PB_AUTO_STRINGS = strings;
  window.PB_AUTO_WORDS = words;
  window.PB_AUTO_MONTHS = months;
})();
