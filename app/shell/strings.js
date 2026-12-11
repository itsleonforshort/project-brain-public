// The words the Project Brain page shows (PRD Rule 7). Every word on screen comes from here, and nowhere else.
// Plain words, short sentences. The Humanizer reviews them before release; unit test U8 locks them.
(function () {
  'use strict';
  var strings = {
    // Changed in PRD 2.8 (D31): the HQ's shown name, Leon's own words. Every place the page shows the HQ reads this one word
    // (the chooser's button and row, the tab title, the HQ frame's title and shell.configNoteTip below).
    'shell.hq': 'AI Agent HQ',
    // Changed in PRD 2.8 (D29): the section chooser's name for screen readers (was "Other sections").
    'shell.navLabel': 'Sections',
    // New in PRD 2.8 (D29, D30): the chooser button's tooltip, its caption (shown in capitals) and the label on the row you
    // are on (shown in capitals). The Designer's drafts (docs/designer-phase5-sitting.md, B2.7); the Humanizer reviews them (B4).
    'shell.chooserTip': 'Choose a section',
    'shell.chooserCaption': 'Section',
    'shell.youAreHere': 'You are here',
    'shell.toLight': 'Switch to the light look',
    'shell.toDark': 'Switch to the dark look',
    'shell.waiting': 'Waiting for the helper...',
    'shell.helperStopped': 'The helper is stopped. Double-click the Project Brain icon to start it.',
    'shell.otherTab': 'Project Brain is also open in another tab. You can close this one.',
    'shell.needCookies': 'Project Brain needs cookies for its own address. Ask Claude.',
    // New in PRD 2.4 (DD73): the quiet note when the client list changed while this tab was open. The Humanizer kept it as it is (7 November 2026, docs/humanizer-phase3.md).
    'shell.sectionsChanged': 'The client list changed. Press F5 to see it.',
    'shell.tipNotBuilt': 'Brain not built yet',
    'shell.tipError': 'Could not open. Ask Claude.',
    'shell.configNote': 'Client list problem',
    // Changed in PRD 2.8 (D31): it names the HQ by its shown name, shell.hq (U8 checks that it holds it).
    'shell.configNoteTip': 'The client list could not be read, so only AI Agent HQ is shown. Ask Claude to check it.',
    // New in phase 7 (task C9b; design 3.2; docs/designer-phase7-rulings.md part 5, 23.G): the AUTOMATIONS button (shown in capitals),
    // the panel frame's title and the panel box's label; then the button's tooltip. The Designer's drafts, locked in U8 as they stand
    // (DD77's way) until the Humanizer's words replace them, here and in U8 in the same step.
    'shell.automations': 'Automations',
    'shell.automationsTip': 'Show or hide the automations panel',
  };
  // Words with a number in them are small functions, never holes (DD168). New in phase 7 (task C9b; 23.G): drafts, locked like the two above.
  var words = {
    // the red count above 0: beside the AUTOMATIONS button's triangle, and on the chooser's Automations row (shown in capitals there)
    'shell.failedCount': function (n) { return n + ' failed'; },
    // the AUTOMATIONS button's name for screen readers: the button's word alone at 0, then with the count
    'shell.automationsName': function (n) { return n > 0 ? strings['shell.automations'] + ', ' + words['shell.failedCount'](n) : strings['shell.automations']; },
  };
  // The tab title: "Project Brain - <name>".
  function title(name) {
    return 'Project Brain - ' + name;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { strings: strings, title: title, words: words };
    return;
  }
  window.PB_STRINGS = strings;
  window.PB_WORDS = words;
  window.PB_TITLE = title;
})();
