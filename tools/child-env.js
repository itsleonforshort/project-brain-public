'use strict';
// The environment a test starter gives the helper process it starts (QA phase 3, optional note; Designer's rulings 2.9 item 1).
//
// Before, every starter handed the child ALL of the starter's own environment (`{ ...process.env, USERPROFILE, HOME }`). That put
// whatever API keys are in Leon's environment into every test helper's environment. The helper never reads them (no code of the helper
// reads an environment value: CLAUDE.md rule 4), but a list is shorter than a leak: the child gets only the few words a Node program
// on Windows needs to run and to open sockets, and a scratch home for everything that names a home.
//
// This file reads NAMES from a fixed list. It never prints, logs or returns any value that is not on that list, and it never looks at
// the others. It is a tool for Claude: the helper and the pages never load it.

/**
 * The words that are copied from the starter's own environment when they exist. SystemRoot is the one Windows needs for network
 * sockets, even on 127.0.0.1. None of them holds a secret. TEMP, TMP and often PATH name folders under Leon's account; they are copied
 * as they are, and the helper writes nothing there (Designer's sign-off of the review round, 1.5).
 */
const COPIED = Object.freeze(['PATH', 'PATHEXT', 'SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'TEMP', 'TMP']);

/**
 * The environment for a test helper whose home folder is `home` (a scratch home): the COPIED words that exist, and a scratch value for
 * every word that names a home or an application-data folder, so nothing the child does by those words can reach Leon's own folders.
 * `source` is the environment to copy from (a test gives a made-up one).
 */
function childEnv(home, source = process.env) {
  const env = {};
  for (const name of COPIED) {
    const value = source[name];
    if (typeof value === 'string' && value !== '') env[name] = value;
  }
  // os.homedir() on Windows reads USERPROFILE; HOME is the same word for other tools
  env.USERPROFILE = home;
  env.HOME = home;
  env.APPDATA = `${home}\\AppData\\Roaming`;
  env.LOCALAPPDATA = `${home}\\AppData\\Local`;
  return env;
}

module.exports = { COPIED, childEnv };
