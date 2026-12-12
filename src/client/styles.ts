export const styles = `
.dvp {
  --paper: #f1f5f1; --card: #fcfdfb; --inset: #e8f0ed; --ink: #162823;
  --muted: #506760; --line: #d9e5df; --teal: #1a5c4e; --primary: #155849;
  --primary-ink: #fff; --tag: #e2efe8; --alert: #8d2928; --alert-bg: #f9e8e5;
  --glow: #b2d3c4; --focus: #297d68;
  --syn-keyword: #cf222e; --syn-string: #0a3069; --syn-number: #0550ae;
  --syn-function: #8250df; --syn-comment: #6e7781; --syn-property: #116329;
  --syn-tag: #116329; --syn-attr: #0550ae; --syn-operator: #0550ae;
  color: var(--ink); background: radial-gradient(ellipse at 6% 0%, var(--inset), transparent 56%), var(--paper);
  width: 100%; height: 100%; min-height: 0; overflow: auto; box-sizing: border-box;
  font-family: inherit; color-scheme: light;
}
@media (prefers-color-scheme: dark) { .dvp { --paper:#141c1a; --card:#1d2724; --inset:#263831; --ink:#eef5ef;
  --muted:#acc2b7; --line:#3b5148; --teal:#a3d6c1; --primary:#a6d6c1; --primary-ink:#102d24; --tag:#30483e;
  --alert:#ffb9b2; --alert-bg:#4a2726; --glow:#446857; --focus:#a3d6c1; color-scheme:dark;
  --syn-keyword:#ff7b72; --syn-string:#a5d6ff; --syn-number:#79c0ff;
  --syn-function:#d2a8ff; --syn-comment:#8b949e; --syn-property:#7ee787;
  --syn-tag:#7ee787; --syn-attr:#79c0ff; --syn-operator:#79c0ff; } }
.dvp, .dvp * { box-sizing: border-box; }
.dvp h1, .dvp h2, .dvp p { margin: 0; }
.dvp-shell { max-width: 1070px; margin: 0 auto; padding: 40px clamp(18px, 5vw, 56px); }
.dvp-hero { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center;
  gap: 14px; margin-bottom: 25px; }
.dvp-hero h1 { font-size: clamp(29px, 3.6vw, 43px); font-weight: 770; letter-spacing: -.045em; line-height: 1.13; }
.dvp-hero p { margin-top: 9px; color: var(--muted); line-height: 1.65; font-size: 14px; }
.dvp-route { display: flex; gap: 6px; flex-wrap: wrap; }
.dvp-tag { background: var(--tag); border-radius: 30px; padding: 7px 11px; color: var(--teal); font-size: 12px; font-weight: 650; }
.dvp-layout { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(275px, 1fr); gap: 18px; align-items: start; }
.dvp-card { min-width: 0; background: var(--card); border: 1px solid var(--line); border-radius: 20px;
  box-shadow: 0 3px 22px rgba(18, 45, 35, .045); padding: 20px; }
.dvp-card h2 { font-size: 15px; font-weight: 720; }
.dvp-studio { display: grid; justify-items: center; gap: 12px; padding: 26px 10px 20px;
  border-radius: 15px; background: linear-gradient(145deg, var(--inset), var(--card)); text-align: center; }
.dvp-status { min-height: 23px; color: var(--muted); font-size: 13px; line-height: 1.5; }
.dvp-mic { width: 72px; height: 72px; display: grid; place-items: center; border-radius: 24px;
  color: var(--teal); background: var(--card); border: 1px solid var(--line); font-size: 36px;
  box-shadow: 0 8px 24px rgba(24, 81, 65, .09); }
.dvp-mic svg { width: 35px; height: 35px; fill: none; stroke: currentColor; stroke-width: 1.6; }
.dvp-studio[data-phase="recording"] .dvp-mic, .dvp-studio[data-phase="speaking"] .dvp-mic {
  animation: dvp-pulse 1.8s ease-in-out infinite;
}
@keyframes dvp-pulse { 50% { box-shadow: 0 0 0 8px var(--glow); } }
.dvp-studio[data-phase="listening"] .dvp-mic { color: var(--teal); background: var(--tag); }
.dvp-toggle { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.dvp .dvp-toggle input { width: 16px; height: 16px; min-height: 0; margin: 0; accent-color: var(--teal); }
.dvp-actions, .dvp-small-actions { display: flex; justify-content: center; gap: 8px; flex-wrap: wrap; }
.dvp-text-row { display: flex; gap: 8px; width: 100%; max-width: 520px; }
.dvp-text-row .dvp-text-input { flex: 1; min-width: 0; }
.dvp-text-row button { flex: none; }
.dvp-small-actions { justify-content: flex-start; margin-top: 8px; }
.dvp button, .dvp select, .dvp input, .dvp textarea { font: inherit; color: var(--ink); border: 1px solid var(--line);
  border-radius: 9px; background: var(--card); padding: 8px 10px; font-size: 13px; }
.dvp button { font-weight: 650; cursor: pointer; }
.dvp button:not(:disabled):hover { border-color: var(--teal); }
.dvp :is(button,input,select,summary,textarea):focus-visible { outline: 2px solid var(--focus); outline-offset: 3px; }
.dvp button:disabled, .dvp select:disabled, .dvp input:disabled, .dvp textarea:disabled { opacity: .55; cursor: default; }
.dvp button.dvp-primary { background: var(--primary); border-color: var(--primary); color: var(--primary-ink);
  padding: 12px 23px; font-size: 14px; min-width: 128px; }
.dvp button.dvp-primary:not(:disabled):hover { filter: brightness(1.12); }
.dvp-chat-heading { display:flex; justify-content:space-between; align-items:center; gap:8px; margin-top:17px; }
.dvp-utterances { display: grid; gap: 10px; padding-top: 9px; max-height: 340px; overflow: auto; }
.dvp textarea { width: 100%; resize: vertical; min-height: 92px; line-height: 1.5; }
.dvp-message small { display: block; margin-top: 4px; }
.dvp-message { border: 1px solid var(--line); border-radius: 13px; padding: 11px 13px; overflow-wrap: anywhere; }
.dvp-message[data-side="pet"] { background: var(--inset); }
.dvp-message strong { font-size: 12px; color: var(--teal); }
.dvp-message p { margin-top: 4px; font-size: 14px; line-height: 1.65; white-space: pre-wrap; }
.dvp-settings { display: grid; gap: 12px; }
.dvp-settings-title { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.dvp-field-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; min-width: 0; }
.dvp-field, .dvp-field-grid label { min-width: 0; display: grid; gap: 5px; font-size: 12px; font-weight: 640; }
.dvp select, .dvp input { display: block; width: 100%; min-width: 0; font-weight: 500; min-height: 37px; }
.dvp-cloud-note { display: grid; gap: 2px; background: var(--inset); padding: 9px 10px; border-radius: 9px;
  font-size: 12px; color: var(--muted); line-height: 1.55; }
.dvp-key { border-top: 1px solid var(--line); padding-top: 9px; }
.dvp summary { cursor: pointer; font-size: 13px; font-weight: 680; color: var(--teal); }
.dvp-key summary span { font-weight: 500; color: var(--muted); display: block; padding: 3px 0 0 14px; }
.dvp-key form { margin-top: 10px; }
.dvp-muted { font-size: 12px; color: var(--muted); line-height: 1.55; }
.dvp-error { color: var(--alert); background: var(--alert-bg); padding: 9px 11px; border-radius: 9px;
  font-size: 13px; line-height: 1.5; }
.dvp-key p { margin-top: 7px; }
.dvp-diagnostics { margin-top: 16px; }
.dvp-diagnostics ul { display: flex; flex-wrap: wrap; gap: 12px; margin: 12px 0 0; padding: 0; list-style: none; }
.dvp-diagnostics li { display: grid; gap: 5px; max-width: 240px; }
@media (max-width: 900px) { .dvp-layout { grid-template-columns: minmax(0, 1.15fr) minmax(250px, 1fr); } .dvp-card { padding: 15px; } }
@media (max-width: 720px) { .dvp-layout { grid-template-columns: minmax(0, 1fr); } .dvp-shell { padding-top: 22px; } }
@media (prefers-reduced-motion: reduce) { .dvp-mic { animation: none !important; } }

.dvp-workspace { margin: 12px 0 18px; }
.dvp-workspace-top { display: flex; gap: 20px; align-items: center; flex-wrap: wrap; margin-bottom: 12px; }
.dvp-workspace-top > label { flex: 1; min-width: 180px; }
.dvp-window { flex: 2; display: grid; gap: 5px; font-size: 12px; min-width: 200px; }
.dvp-window progress { width: 100%; accent-color: var(--teal); }
.dvp-workspace-tabs, .dvp-workspace-row { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0; }
.dvp-workspace-row input { flex: 1; min-width: 160px; }
.dvp-workspace form { display: grid; gap: 10px; margin: 12px 0; }
.dvp-workspace textarea { width: 100%; box-sizing: border-box; }
.dvp-workspace button[aria-pressed="true"] { background: var(--teal); color: white; }
.dvp-library-mounts { display: flex; flex-wrap: wrap; gap: 12px; }
.dvp-file-list > div { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 8px 0; border-bottom: 1px solid var(--line); }
.dvp-file-list span { flex: 1; font-size: 12px; }
.dvp-memory { display: grid; gap: 8px; margin: 12px 0; padding: 12px; border: 1px solid var(--line); border-radius: 10px; }
.dvp-memory-summary { display: flex; align-items: center; gap: 8px; justify-content: space-between; }
.dvp-memory-summary strong { font-size: 13px; font-weight: 700; overflow-wrap: anywhere; }
.dvp-memory-summary .dvp-tag { padding: 3px 8px; font-size: 11px; flex: none; }
.dvp-profile-list { list-style: none; padding: 0; margin: 6px 0 10px; display: grid; gap: 6px; }
.dvp-profile-list li { display: flex; align-items: center; justify-content: space-between; gap: 8px;
  border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; font-size: 13px; }
.dvp-profile-list span { overflow-wrap: anywhere; }
.dvp-profile-list button { padding: 4px 9px; font-size: 12px; flex: none; }
.dvp-summary { white-space: pre-wrap; word-break: break-word; max-height: 250px; overflow: auto; font-size: 12px; }
.dvp-workspace .dvp-small-actions select { width: auto; max-width: 220px; }

/* 微信式对话布局 */
.dvp { overflow: hidden; }
.dvp-shell { display: flex; flex-direction: column; height: 100%; min-height: 0; padding: 18px clamp(12px, 2.6vw, 32px); }
.dvp-chat-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 12px; }
.dvp-chat-head h1 { font-size: clamp(22px, 2.4vw, 30px); font-weight: 760; letter-spacing: -.03em; }
.dvp-chat-head p { margin-top: 4px; font-size: 13px; }
.dvp-head-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.dvp-chat { flex: 1; min-height: 0; display: flex; flex-direction: column; border: 1px solid var(--line);
  border-radius: 18px; background: var(--card); overflow: hidden; }
.dvp-work { max-height: 42%; overflow: auto; overflow-wrap: anywhere; display: grid; gap: 7px; padding: 12px 16px; background: var(--inset); border-bottom: 1px solid var(--line); font-size: 13px; }
.dvp-work .dvp-composer-row { align-items: center; flex-wrap: wrap; }
.dvp-approval { flex-shrink: 0; border-top: 1px solid var(--line); }
.dvp-approval pre { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; }
.dvp-approval label { display: block; padding: 4px; }
.dvp-work select { flex: 1; min-width: 110px; max-width: 100%; }
.dvp-work small, .dvp-work-path { color: var(--muted); overflow-wrap: anywhere; }
.dvp-transcript { flex: 1; min-height: 0; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 10px; }
.dvp-chat-empty { text-align: center; margin-top: 24px; }
.dvp-bubble { max-width: 78%; padding: 9px 12px; border-radius: 13px; font-size: 14px; line-height: 1.65;
  white-space: normal; overflow-wrap: anywhere; }
.dvp-bubble p { margin: 0; }
.dvp-bubble[data-side="me"] { align-self: flex-end; background: var(--primary); color: var(--primary-ink); border-bottom-right-radius: 4px; }
.dvp-bubble[data-side="pet"] { align-self: flex-start; background: var(--inset); border-bottom-left-radius: 4px; }
.dvp-bubble small { display: block; margin-top: 4px; font-size: 11px; opacity: .86; }
.dvp-md { display: block; overflow-wrap: anywhere; }
.dvp-md > :first-child { margin-top: 0; }
.dvp-md > :last-child { margin-bottom: 0; }
.dvp-md p { margin: 0 0 .5em; }
.dvp-md h1, .dvp-md h2, .dvp-md h3, .dvp-md h4, .dvp-md h5, .dvp-md h6 {
  margin: .65em 0 .35em; line-height: 1.3; font-weight: 720; }
.dvp-md h1 { font-size: 1.3em; }
.dvp-md h2 { font-size: 1.2em; }
.dvp-md h3 { font-size: 1.1em; }
.dvp-md ul, .dvp-md ol { margin: .3em 0 .6em; padding-left: 1.4em; }
.dvp-md li { margin: .15em 0; }
.dvp-md blockquote { margin: .5em 0; padding: .1em 0 .1em .8em; border-left: 3px solid var(--line); color: var(--muted); }
.dvp-md code { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: .9em;
  background: color-mix(in srgb, var(--muted) 15%, transparent); border-radius: 5px; padding: .1em .35em; }
.dvp-md pre { margin: .5em 0; padding: 10px 12px; background: color-mix(in srgb, var(--muted) 16%, transparent);
  border: 1px solid var(--line); border-radius: 10px; overflow-x: auto; }
.dvp-md pre code { background: transparent; padding: 0; font-size: .88em; }
.dvp-md .tok-comment { color: var(--syn-comment); font-style: italic; }
.dvp-md .tok-keyword { color: var(--syn-keyword); font-weight: 600; }
.dvp-md .tok-string { color: var(--syn-string); }
.dvp-md .tok-number { color: var(--syn-number); }
.dvp-md .tok-function { color: var(--syn-function); }
.dvp-md .tok-class { color: var(--syn-function); font-weight: 600; }
.dvp-md .tok-property { color: var(--syn-property); }
.dvp-md .tok-tag { color: var(--syn-tag); }
.dvp-md .tok-attr { color: var(--syn-attr); }
.dvp-md .tok-operator { color: var(--syn-operator); }
.dvp-md .tok-add { color: var(--syn-property); }
.dvp-md .tok-del { color: var(--syn-keyword); }
.dvp-md .tok-hunk { color: var(--syn-function); }
.dvp-md-path { color: var(--teal); text-decoration: underline dotted; text-underline-offset: 3px; cursor: pointer; }
.dvp-md-path:hover { opacity: .8; }
.dvp-md-math { display: inline-block; vertical-align: middle; }
.dvp-md-math-block { display: block; margin: .6em 0; text-align: center; overflow-x: auto; }
.dvp-md-math math { font-size: 1.02em; }
.dvp-md-note { margin-top: 4px; font-size: 11px; color: var(--alert); }
.dvp-turn-divider { align-self: stretch; height: 1px; background: var(--line); margin: 7px 0; opacity: .85; }
.dvp-md a { color: var(--teal); text-decoration: underline; text-underline-offset: 2px; }
.dvp-md a:hover { opacity: .82; }
.dvp-md-table { display: block; width: 100%; overflow-x: auto; margin: .5em auto; }
/* 有表格时让气泡撑开到对话区宽度，表格才能铺满并居中。 */
.dvp-bubble:has(.dvp-md-table) { width: min(78%, 100%); }
.dvp-md table { width: 100%; border-collapse: collapse; font-size: .95em; }
.dvp-md th, .dvp-md td { border: 1px solid var(--line); padding: 5px 9px; text-align: left; vertical-align: top; }
.dvp-md th { background: color-mix(in srgb, var(--muted) 12%, transparent); font-weight: 650; }
.dvp-md hr { border: 0; border-top: 1px solid var(--line); margin: .8em 0; }
.dvp-md del { opacity: .7; }
.dvp-bubble[data-side="me"] .dvp-md code { background: rgba(255, 255, 255, .16); }
.dvp-bubble[data-side="me"] .dvp-md pre { background: rgba(255, 255, 255, .14); border-color: rgba(255, 255, 255, .26); }
.dvp-bubble[data-side="me"] .dvp-md th { background: rgba(255, 255, 255, .12); }
.dvp-bubble[data-side="me"] .dvp-md a, .dvp-bubble[data-side="me"] .dvp-md-path { color: inherit; }
.dvp-bubble[data-side="me"] .dvp-md .tok-comment { color: rgba(255, 255, 255, .78); }
.dvp-bubble[data-side="me"] .dvp-md .tok-keyword { color: inherit; font-weight: 700; }
.dvp-bubble[data-side="me"] .dvp-md [class^="tok-"] { color: inherit; }
.dvp-sources { align-self: stretch; font-size: 12px; color: var(--muted); }
.dvp-composer-area { border-top: 1px solid var(--line); padding: 10px 12px; background: var(--card); }
.dvp-composer { display: grid; gap: 8px; }
.dvp-composer-row { display: flex; gap: 8px; }
.dvp-composer-row .dvp-text-input { flex: 1; min-width: 0; }
.dvp-composer-actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.dvp-voice-bar { display: flex; align-items: center; gap: 10px; }
.dvp-voice-bar button { flex: none; }
.dvp-mic-dot { width: 10px; height: 10px; border-radius: 50%; background: var(--muted); flex: none; }
.dvp-mic-dot[data-live="true"] { background: var(--primary); box-shadow: 0 0 0 4px var(--glow); }
.dvp-meter { flex: 1; height: 10px; border-radius: 6px; background: var(--inset); overflow: hidden; min-width: 80px; }
.dvp-meter span { display: block; height: 100%; background: linear-gradient(90deg, var(--glow), var(--primary)); transition: width .08s linear; }

/* 设置抽屉 */
.dvp-drawer { position: fixed; inset: 0; z-index: 60; display: flex; justify-content: flex-end; }
.dvp-drawer-mask { position: absolute; inset: 0; background: rgba(8, 18, 14, .38); }
.dvp-drawer-panel { position: relative; width: min(780px, 96vw); height: 100%; background: var(--card);
  border-left: 1px solid var(--line); display: flex; flex-direction: column; box-shadow: -14px 0 44px rgba(8, 18, 14, .22); }
.dvp-drawer-head { display: flex; justify-content: space-between; align-items: center; gap: 10px;
  padding: 14px 16px; border-bottom: 1px solid var(--line); }
.dvp-drawer-head h2 { font-size: 16px; font-weight: 720; }
.dvp-drawer-body { flex: 1; min-height: 0; display: flex; }
.dvp-vtabs { width: 152px; flex: none; border-right: 1px solid var(--line); padding: 10px 8px;
  display: flex; flex-direction: column; gap: 4px; overflow: auto; }
.dvp-vtabs button { text-align: left; border: 1px solid transparent; background: transparent; padding: 9px 10px; border-radius: 8px; }
.dvp-vtabs button[aria-pressed="true"] { background: var(--inset); color: var(--teal); font-weight: 700; }
.dvp-vtab-content { flex: 1; min-width: 0; overflow: auto; padding: 16px; display: grid; gap: 10px; align-content: start; }
.dvp-vtab-content h3 { font-size: 14px; font-weight: 720; }
.dvp-checks { list-style: none; padding: 0; margin: 0; display: grid; gap: 8px; }
.dvp-checks li { display: flex; gap: 10px; align-items: center; }
@media (max-width: 640px) { .dvp-drawer-panel { width: 100%; } .dvp-vtabs { width: 120px; } }
`
