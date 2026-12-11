// DEMO: a busy showcase that acts out nearly everything the office can show.
// Three projects overlap, so you see group briefings, several agents working at once,
// two-project bubbles, "waiting for Leo", a crowd watching the Coder, an all-hands
// moment with one lone pickleball player practising, and lots of breaks. Loops every 5 min.
(function () {
  'use strict';
  const AO = window.AO;
  const A = 'exec', B = 'sms', C = 'meme';
  const S = [];
  const at = (t, fn) => S.push([t, fn]);
  const steps = (t0, gap, role, p, list) => list.forEach((text, i) => at(t0 + i * gap, (st) => st.step(role, p, text)));
  const send = (t, by, role, p, task, first, wait = true) =>
    at(t, (st) => { st.startBy(by, role, p, task, first); if (wait) st.wait(by, p, role); });
  const done = (t, role, p, text) => at(t, (st) => st.finish(role, p, text));
  const waitFor = (t, role, p, who) => at(t, (st) => st.wait(role, p, who));

  // ---- Project A: Executive reporting (the full pipeline) ----
  at(0, (st) => { st.project(A, 'Executive reporting', '#4cc9f0'); st.start('boss', A, 'Build the weekly KPI rollup', 'Reading your request'); });
  steps(2, 1.5, 'boss', A, ['Reading docs/PRD.md']);
  // group briefing: Master Leon briefs three agents at once
  send(4, 'boss', 'orchestrator', A, 'Run the build pipeline', 'Reading docs/PRD.md');
  send(4, 'boss', 'designer', A, 'Design the KPI rollup workflow', 'Reading docs/PRD.md', false);
  send(4, 'boss', 'integrator', A, 'Check the Sheets and Slack APIs', 'Web search: Google Sheets API limits', false);
  steps(22, 4, 'orchestrator', A, ['Updating project-state.md', 'Setting the build order']);
  waitFor(30, 'orchestrator', A, 'designer');
  steps(22, 6, 'designer', A, ['Searching n8n nodes: Google Sheets', 'Planning retries and error routes', 'Writing v1-architecture.md', 'Drawing the node order', 'Checking the PRD again', 'Adding a human review step', 'Final layout pass', 'Writing hand-off notes', 'Done drawing']);
  done(78, 'designer', A);
  steps(22, 6, 'integrator', A, ['Reading developers.google.com', 'Checking Slack chat.postMessage', 'Checking rate limits (429)']);
  waitFor(42, 'integrator', A, 'Leo');
  steps(54, 6, 'integrator', A, ['Leo answered: use the bot token', 'Writing api-verification.md', 'Double-checking scopes']);
  done(74, 'integrator', A);
  at(80, (st) => st.step('orchestrator', A, 'Reading v1-architecture.md'));
  send(86, 'orchestrator', 'coder', A, 'Build the KPI rollup workflow', 'Creating workflow');
  steps(102, 7, 'coder', A, ['Adding node: Schedule Trigger - Every Monday', 'Adding node: Google Sheets - Read KPIs', 'Adding node: Code - Sum the week',
    'Adding node: IF - Missing Data?', 'Adding node: Slack - Post Summary', 'Wiring the error branch', 'Fixing an expression', 'Adding node: Wait - 2 minutes',
    'Adding node: Merge - Join results', 'Validating workflow', 'Fixing 2 warnings', 'Validating again', 'Saving workflow', 'Final check']);
  done(202, 'coder', A);
  send(148, 'orchestrator', 'tester', A, 'Prepare test data and run the tests', 'Making test rows', false);
  steps(164, 7, 'tester', A, ['Test 1 of 6: happy path', 'Test 2 of 6: missing field', 'Test 3 of 6: 429 rate limit', 'Test 4 of 6: empty sheet',
    'Waiting for the new build', 'Test 5 of 6: Slack is down', 'Test 6 of 6: duplicate run', 'Writing test-report.md', 'Re-running test 3', 'All tests passed']);
  done(236, 'tester', A);
  waitFor(204, 'orchestrator', A, 'qa');
  send(206, 'orchestrator', 'qa', A, 'Audit the KPI workflow', 'Checking node 1 of 9', false);
  steps(220, 4, 'qa', A, ['Checking node 3 of 9', 'Checking node 5 of 9', 'Checking node 7 of 9', 'Checking node 9 of 9', 'Writing qa-report.md']);
  done(242, 'qa', A);
  send(246, 'orchestrator', 'king', A, 'Decide: OK to deploy?', 'Reading test-report.md');
  steps(260, 5, 'king', A, ['Reading qa-report.md', 'Checking the PRD is still followed', 'APPROVED_FOR_DEPLOYMENT: true']);
  done(276, 'king', A, 'Approved');
  done(278, 'orchestrator', A, 'Pipeline complete');
  at(280, (st) => st.step('boss', A, 'Telling Leo it is approved'));
  done(286, 'boss', A);

  // ---- Project B: n8n test (texts) ----
  at(12, (st) => { st.project(B, 'n8n test', '#80ed99'); st.start('boss', B, 'Tidy the SMS reply texts', 'Reading replies.md'); });
  send(16, 'boss', 'humanizer', B, 'Rewrite 12 SMS replies', 'Reading replies.md');
  steps(34, 7, 'humanizer', B, ['Rewriting reply 1 of 12', 'Rewriting reply 2 of 12', 'Rewriting reply 3 of 12', 'Rewriting reply 4 of 12', 'Rewriting reply 5 of 12',
    'Rewriting reply 6 of 12', 'Rewriting reply 7 of 12', 'Rewriting reply 8 of 12', 'Rewriting reply 9 of 12', 'Rewriting reply 10 of 12', 'Rewriting reply 11 of 12',
    'Rewriting reply 12 of 12', 'Reading them out loud', 'Removing the em dashes', 'Final polish']);
  done(140, 'humanizer', B);
  send(96, 'boss', 'coder', B, 'Put the new texts in the workflow', 'Opening workflow: SMS Replies');
  steps(112, 6, 'coder', B, ['Editing node: Set - Reply Texts', 'Editing node: IF - Opted Out?', 'Validating workflow', 'Saving workflow']);
  done(140, 'coder', B);
  // one briefing for three: banner, demo clip plan and the audit
  send(146, 'boss', 'graphics-designer', B, 'Make a banner for the SMS launch', 'Reading the brand colours', false);
  steps(162, 6, 'graphics-designer', B, ['Laying out the banner', 'Writing the image prompt', 'Checking the text size', 'Writing banner-brief.md']);
  done(190, 'graphics-designer', B);
  send(148, 'boss', 'video-editor', B, 'Plan a 15-second demo clip', 'Watching the screen recording', false);
  steps(164, 6, 'video-editor', B, ['Marking the 3 key moments', 'Planning the captions', 'Choosing a sound effect', 'Writing clip-plan.md']);
  done(194, 'video-editor', B);
  send(156, 'boss', 'qa', B, 'Audit the reply changes', 'Checking node 1 of 4');
  steps(170, 5, 'qa', B, ['Checking node 2 of 4', 'Checking node 3 of 4', 'Checking node 4 of 4', 'All checks passed']);
  done(192, 'qa', B);
  at(194, (st) => st.step('boss', B, 'Telling Leo it is ready'));
  done(200, 'boss', B);

  // ---- Project C: Meme to video ----
  at(58, (st) => { st.project(C, 'Meme to video', '#f72585'); st.start('boss', C, 'Turn trending memes into short videos', 'Reading your request'); });
  send(62, 'boss', 'designer', C, 'Plan the meme-to-video flow', 'Reading the meme PRD', false);
  send(62, 'boss', 'integrator', C, 'Check the video API', 'Reading the video API docs', false);
  steps(80, 7, 'designer', C, ['Sketching the scene order', 'Planning captions', 'Choosing the music step', 'Writing flow-plan.md', 'Checking the PRD again',
    'Adding a fallback for long memes', 'Planning the thumbnail', 'Reviewing with the PRD', 'Writing hand-off notes', 'Done planning']);
  done(150, 'designer', C);
  steps(78, 7, 'integrator', C, ['Testing a 5-second render (free)', 'Checking upload limits', 'Checking webhook replies', 'Testing a retry', 'Checking file sizes',
    'Reading the error codes', 'Checking the free tier', 'Writing video-api-notes.md', 'Double-checking the webhook']);
  done(146, 'integrator', C);
  waitFor(100, 'boss', C, 'designer');
  // the creative pair: edit plan and thumbnail brief, in parallel
  send(70, 'boss', 'video-editor', C, 'Plan the edit for the first meme video', 'Reading the meme script', false);
  steps(86, 7, 'video-editor', C, ['Marking the hook (0 to 3s)', 'Planning cuts: 14 clips', 'Choosing caption style', 'Placing sound effects', 'Writing the colour grade',
    'Setting export: 1080x1920, 30fps', 'Writing edit-blueprint.md', 'Checking the pacing again', 'Final read-through']);
  done(154, 'video-editor', C);
  send(74, 'boss', 'graphics-designer', C, 'Design the thumbnail and brand look', 'Reading the brand notes', false);
  steps(90, 7, 'graphics-designer', C, ['Picking 3 brand colours', 'Choosing the title font', 'Sketching thumbnail layout A', 'Sketching thumbnail layout B', 'Writing the image prompt',
    'Sizing for Reels and Shorts', 'Writing design-brief.md', 'Checking contrast on mobile']);
  done(150, 'graphics-designer', C);
  send(122, 'boss', 'king', C, 'Approve the meme video plan', 'Reading flow-plan.md');
  steps(136, 5, 'king', C, ['Checking the cost per video', 'Checking the PRD is followed', 'Reading the API notes', 'Weighing the risks', 'Signing off']);
  waitFor(150, 'boss', C, 'Leo');
  done(162, 'king', C, 'Approved');
  steps(164, 4, 'boss', C, ['Leo said yes', 'Writing the go-ahead']);
  done(174, 'boss', C);

  S.sort((a, b) => a[0] - b[0]);
  const LOOP = 300;

  AO.Demo = {
    t: 0,
    i: 0,
    length: LOOP,
    update(dt, st) {
      this.t += dt;
      while (this.i < S.length && S[this.i][0] <= this.t) S[this.i++][1](st);
      if (this.t >= LOOP) {
        this.t = 0;
        this.i = 0;
        st.reset();
      }
    },
  };
})();
