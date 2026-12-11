// Names, one-line job descriptions and each agent's own color.
(function () {
  'use strict';
  const AO = (window.AO = window.AO || {});
  AO.TEAM = {
    boss: { name: 'Master Leon', blurb: 'The main Claude chat. Takes your request, briefs the team and sends them off.', tag: '#d97757' },
    king: { name: 'King', blurb: 'Gives the final yes or no before anything goes live.', tag: '#b388ff' },
    orchestrator: { name: 'Orchestrator', blurb: 'Conducts the pipeline and decides who works next.', tag: '#ff8c1a' },
    designer: { name: 'Designer', blurb: 'Plans how the workflow should look before anything is built.', tag: '#ff6fae' },
    integrator: { name: 'Integrator', blurb: 'Checks that every outside service (API) really works.', tag: '#a3e635' },
    coder: { name: 'Coder', blurb: 'Builds the workflow.', tag: '#39ff14' },
    tester: { name: 'Tester', blurb: 'Runs the build with safe test data, including things going wrong.', tag: '#ff5d5d' },
    humanizer: { name: 'Humanizer', blurb: 'Rewrites text so it sounds like a person wrote it.', tag: '#e9c46a' },
    'graphics-designer': { name: 'Graphics Designer', blurb: 'Creative director. Brand looks, image prompts, thumbnails and ad visuals. Briefs only, never a paid call.', tag: '#ff3cac' },
    'video-editor': { name: 'Video Editor', blurb: 'Plans every cut, caption, sound and export for a video. Plans only, never renders.', tag: '#22d3ee' },
    qa: { name: 'QA', blurb: 'Inspects the build node by node. Never changes anything.', tag: '#3a86ff' },
  };
  AO.ORDER = ['boss', 'king', 'orchestrator', 'designer', 'integrator', 'coder', 'tester', 'humanizer', 'graphics-designer', 'video-editor', 'qa'];
})();
