// The words the placeholder page shows (PRD Rule 7). Every word on screen comes from here.
// The small top line "Project Brain" is place.brand (unit test U8 checks it equals the brand the helper puts in addresses).
// Plain words, short sentences. The Humanizer reviews them before release; unit test U8 locks them.
(function () {
  'use strict';
  var strings = {
    'place.brand': 'Project Brain',
    'place.notBuilt1': 'The brain for this project is not built yet.',
    'place.notBuilt2': 'When you want one, ask Claude to build it.',
    'place.error1': 'This section could not be opened.',
    'place.error2': 'Its folder or page was not found. Ask Claude to check it.',
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { strings: strings };
    return;
  }
  window.PB_PLACE_STRINGS = strings;
})();
