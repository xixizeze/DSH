export const companionStyles = `
.dvp .dvp-co-shortcut[data-on=true],.dvp-co-status[data-on=true] { background:var(--ok-bg); color:var(--ok); border-color:transparent; }
.dvp-co-status { background:var(--inset); color:var(--muted); font-size:12px; font-weight:600; padding:4px 10px; border-radius:20px; }
.dvp-co-status::before { display:inline-block; content:""; width:6px; height:6px; border-radius:100%; background:currentColor; margin:0 6px 2px 0; }
.dvp-co-tip { display:flex; gap:6px; flex-wrap:wrap; align-items:center; font-size:13px; line-height:1.6; background:var(--tag);
  border-radius:12px; padding:9px 12px; margin:10px 12px 0; }
.dvp-co-tip span { flex:1 1 160px; }
.dvp button.dvp-co-context { display:flex; flex-wrap:wrap; align-items:center; gap:4px 12px; margin:9px 12px 0;
  min-width:0; padding:6px 10px; border:1px solid var(--line); background:var(--inset); color:var(--teal);
  font-size:12px; font-weight:550; line-height:1.5; text-align:left; overflow-wrap:anywhere; }
.dvp-co-current { flex:1 1 160px; min-width:0; text-overflow:ellipsis; overflow:hidden; white-space:nowrap; }
.dvp-co-time { font-variant-numeric:tabular-nums; white-space:nowrap; }
.dvp-co-switch { margin:4px 12px 8px; font-size:13px; line-height:1.55; overflow-wrap:anywhere; }
.dvp-co-tip button,.dvp .dvp-companion button { padding:6px 10px; font-size:12px; white-space:normal; max-width:100%; }
.dvp-companion { min-width:0; display:grid; grid-template-columns:minmax(0,1fr); gap:16px; font-size:13px; line-height:1.55;
  overflow-wrap:anywhere; container-type:inline-size; }
.dvp-companion :is(h3,h4) { margin:0; font-size:14px; font-weight:700; }
.dvp-companion section { display:grid; gap:10px; grid-template-columns:minmax(0,1fr); }
.dvp-companion section+section { border-top:1px solid var(--line); padding-top:15px; }
.dvp-co-row,.dvp-co-actions { display:flex; align-items:center; flex-wrap:wrap; gap:6px; justify-content:space-between; }
.dvp-co-hero,.dvp-co-preview { padding:13px 15px; border-radius:14px; background:var(--inset); }
.dvp-companion .dvp-co-hero { background:linear-gradient(115deg,var(--tag),var(--inset)); gap:7px; }
.dvp-companion .dvp-co-hero+section { border-top:0; padding-top:0; }
.dvp-co-last { background:var(--card); border-radius:10px; padding:8px 10px; }
.dvp-co-last strong { color:var(--teal); }
.dvp-co-timeline { display:flex; flex-wrap:wrap; gap:5px; margin:4px 0 0; padding:0; list-style:none; }
.dvp-co-timeline li { display:inline-flex; align-items:baseline; gap:5px; padding:3px 8px; border-radius:8px;
  background:var(--card); color:var(--ink); font-size:12px; }
.dvp-co-timeline time { color:var(--muted); font-size:11px; font-variant-numeric:tabular-nums; }
.dvp .dvp-co-goal textarea { min-width:0; min-height:56px; padding:8px 10px; line-height:1.55; }
.dvp-co-goal .dvp-co-row > span { font-size:12px; color:var(--muted); font-variant-numeric:tabular-nums; }
.dvp-co-goal .dvp-co-row > span[role=status] { color:var(--ok); }
.dvp .dvp-co-goal button.dvp-primary { min-width:0; }
.dvp-co-goal .dvp-co-actions { justify-content:flex-end; margin-left:auto; }
.dvp-companion section p:not([role]),.dvp-co-check small,.dvp-co-last span { color:var(--muted); font-size:12px; line-height:1.65; }
.dvp-companion .dvp-co-check { display:flex; gap:9px; align-items:flex-start; cursor:pointer; font-weight:600; }
.dvp-companion .dvp-co-check input { accent-color:var(--primary); margin:2px 0 0; width:16px; height:16px; flex:none; cursor:pointer; }
.dvp-co-check small { display:block; font-weight:400; margin-top:2px; }
.dvp-co-grid { display:grid; grid-template-columns:minmax(0,2fr) minmax(0,3fr); gap:10px; }
.dvp-co-grid label { font-weight:600; min-width:0; }
.dvp-co-grid select,.dvp-co-preview input { min-width:0; width:100%; font-weight:400; padding:8px; margin-top:4px; }
.dvp-co-count { padding:9px; background:var(--warn-bg); color:var(--amber); border-radius:8px; }
.dvp-co-preview { display:grid; gap:9px; grid-template-columns:minmax(0,1fr); }
.dvp-co-preview button { justify-self:start; }
.dvp-co-preview .dvp-co-time { color:var(--teal); font-size:12px; }
.dvp-co-preview pre,.dvp-co-answer { border-radius:9px; padding:10px; color:var(--ink); background:var(--card); margin:0;
  max-height:190px; overflow:auto; font:inherit; font-size:13px; white-space:pre-wrap; overflow-wrap:anywhere; }
.dvp-co-answer { border-left:3px solid var(--primary); }
.dvp-co-day { background:var(--inset); padding:8px 12px; border-radius:10px; }
.dvp-co-day summary { font-weight:600; cursor:pointer; }
.dvp-co-day div { display:grid; align-items:center; grid-template-columns:4em minmax(0,1fr) auto; gap:8px; font-size:12px; padding-top:5px; }
.dvp-co-day meter { width:100%; min-width:0; }
.dvp-co-day meter::-webkit-meter-optimum-value { background:var(--primary); }
@container (max-width:370px) {
  .dvp-co-grid { grid-template-columns:minmax(0,1fr); }
  .dvp-co-hero,.dvp-co-preview { padding:10px; }
  .dvp-companion .dvp-co-grid select { padding:6px 3px; font-size:12px; }
}
`
