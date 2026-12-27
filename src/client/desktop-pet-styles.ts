export const desktopPetStyles = `
.dvp .dvp-head-actions button.dvp-pet-shortcut {
  display:inline-flex; align-items:center; gap:5px; padding:4px 12px 4px 7px;
}
.dvp-pet-shortcut[data-running=true] { background:var(--tag); border-color:var(--glow); color:var(--teal); }
.dvp-portrait-stack { display:flex; align-items:center; }
.dvp-portrait-stack > * { display:block; width:26px; height:26px; object-fit:contain; font-size:19px; }
.dvp-portrait-stack > * + * { margin-left:-7px; filter:drop-shadow(-1px 0 0 var(--card)); }
.dvp-desktop {
  container:companions / inline-size; min-width:0; display:grid; gap:12px;
  grid-template-columns:minmax(0,1fr); line-height:1.6; font-size:13px; overflow-wrap:anywhere;
}
.dvp-desktop header,.dvp-pet-options label,.dvp-pet-tools,.dvp-pet-options > div,.dvp-pet-chat,.dvp-pet-caption {
  display:flex; flex-wrap:wrap; align-items:center; gap:8px;
}
.dvp-desktop h3 { margin:0; }
.dvp-desktop header span {
  margin-left:auto; padding:2px 10px; border-radius:20px; background:var(--inset); color:var(--muted);
  font-size:12px; font-weight:650; font-variant-numeric:tabular-nums;
}
.dvp-desktop header span[data-running=true] { background:var(--ok-bg); color:var(--ok); }
.dvp-desktop [data-pet=cat] { --tone:#ca631e; --tint:#ffb456; }
.dvp-desktop [data-pet=penguin] { --tone:#675d94; --tint:#ad99ed; }
.dvp-desktop [data-pet=deepseek] { --tone:#2965cd; --tint:#619bff; }
@media (prefers-color-scheme:dark) {
  .dvp-desktop [data-pet=cat] { --tone:#ffb977; }
  .dvp-desktop [data-pet=penguin] { --tone:#d4bfff; }
  .dvp-desktop [data-pet=deepseek] { --tone:#92c5ff; }
}
.dvp-pet-lineup { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; }
.dvp-pet-card {
  position:relative; min-width:0; display:grid; gap:8px; grid-template-columns:minmax(0,1fr); padding:0 0 12px;
  border-radius:17px; border:1px solid var(--line);
  background:radial-gradient(ellipse at 50% 32%,var(--card),transparent 57%),
    linear-gradient(168deg,color-mix(in srgb,var(--tint) 24%,var(--card)),var(--card) 78%);
}
.dvp-pet-card[data-selected=true] {
  border-color:var(--tone); box-shadow:inset 0 0 0 1px var(--tone),0 4px 12px color-mix(in srgb,var(--tone) 10%,transparent);
}
.dvp-pet-card[data-selected=true]::after {
  content:""; position:absolute; bottom:-6px; left:calc(50% - 6px); width:10px; height:10px;
  transform:rotate(45deg); background:var(--card); border:solid var(--tone); border-width:0 2px 2px 0;
  pointer-events:none;
}
.dvp .dvp-pet-card button.dvp-portrait, .dvp .dvp-pet-card button.dvp-portrait[aria-pressed=true] {
  display:grid; grid-template-columns:minmax(0,1fr); justify-items:center; align-items:center;
  padding:6px 4px 0; border:none; border-radius:16px; background:transparent; color:var(--ink);
  line-height:1.5; opacity:1; min-width:0;
}
.dvp-portrait strong { margin-block:2px; font-size:16px; }
.dvp-portrait small { font-weight:400; color:var(--muted); font-size:12px; }
.dvp-portrait img,.dvp-portrait .dvp-pet-placeholder {
  display:grid; place-items:center; width:100%; height:clamp(68px,23cqi,140px); object-fit:contain;
  font-size:40px; filter:drop-shadow(0 4px 6px color-mix(in srgb,var(--tone) 14%,transparent));
}
.dvp .dvp-pet-card .dvp-pet-visibility {
  display:inline-flex; align-items:center; justify-content:center; gap:7px; min-width:0;
  background:transparent; border:none; color:var(--muted); font-size:12px; line-height:1.6;
  margin:0 auto; padding:5px 9px;
}
.dvp .dvp-pet-card .dvp-pet-visibility:hover { background:color-mix(in srgb,var(--tint) 14%,transparent); }
.dvp .dvp-pet-card .dvp-pet-visibility[aria-checked=true] { color:color-mix(in srgb,var(--tone) 73%,var(--ink)); }
.dvp .dvp-pet-card .dvp-pet-visibility[data-failed=true] { color:var(--alert); }
.dvp-pet-visibility i {
  flex:none; width:32px; height:18px; border-radius:12px; background:color-mix(in srgb,var(--muted) 64%,var(--line));
  padding:3px;
}
.dvp-pet-visibility i::before { display:block; content:""; width:12px; height:12px; border-radius:50%; background:white; }
.dvp-pet-visibility[aria-checked=true] i { background:var(--tone); }
.dvp-pet-visibility[aria-checked=true] i::before { transform:translateX(14px); background:var(--card); }
.dvp-pet-detail { display:grid; grid-template-columns:minmax(0,1fr); gap:14px; }
.dvp-pet-caption { margin-top:5px; color:var(--muted); }
.dvp-pet-caption strong { font-size:15px; color:color-mix(in srgb,var(--tone) 73%,var(--ink)); margin-right:3px; }
.dvp .dvp-pet-caption button {
  display:flex; align-items:center; gap:9px; margin-left:auto; padding:4px 11px;
  color:var(--tone); font-size:12px; border-radius:20px; background:var(--inset); border:1px solid transparent;
}
.dvp-pet-caption button::after {
  content:''; width:6px; height:6px; transform:translateY(-2px) rotate(45deg);
  border:solid currentColor; border-width:0 1.5px 1.5px 0;
}
.dvp-pet-caption button[aria-expanded=true]::after { transform:translateY(2px) rotate(225deg); }
.dvp-pet-gallery {
  display:grid; grid-template-columns:27% minmax(0,1fr); align-items:center; gap:12px;
  padding:10px 12px; background:linear-gradient(115deg,color-mix(in srgb,var(--tint) 14%,var(--card)),var(--paper));
  border-radius:14px; border:1px solid var(--line);
}
.dvp-pose-preview {
  display:grid; justify-items:center; gap:3px; text-align:center; font-size:12px; font-weight:650; color:var(--ink);
}
.dvp-pose-preview > :first-child { height:clamp(108px,22cqi,138px); width:100%; object-fit:contain; }
.dvp-pose-preview div span { margin-left:5px; font-weight:450; font-variant-numeric:tabular-nums; color:var(--muted); }
.dvp-pose-grid { display:grid; grid-template-columns:repeat(8,minmax(0,1fr)); gap:5px; }
.dvp .dvp-pose-grid button {
  display:grid; place-items:center; padding:2px; min-width:0; aspect-ratio:1;
  background:var(--card); border:1px solid transparent; border-radius:9px;
}
.dvp .dvp-pose-grid button[aria-pressed=true]:not(.dvp-workspace button) {
  background:color-mix(in srgb,var(--tint) 13%,var(--card)); border-color:var(--tone);
  box-shadow:inset 0 0 0 1px var(--tone);
}
.dvp-pose-grid img { width:100%; display:block; }
.dvp-pet-gallery .dvp-pet-placeholder { display:grid; place-items:center; }
.dvp-pet-tools button { font-size:12px; padding:7px 12px; font-variant-numeric:tabular-nums; }
.dvp-pet-options { display:grid; gap:10px; padding:12px 14px; background:var(--paper); border-radius:12px; }
.dvp-pet-options span { font-variant-numeric:tabular-nums; color:var(--muted); min-width:41px; text-align:right; }
.dvp-pet-options > div { column-gap:20px; }
.dvp-pet-options label { cursor:pointer; }
.dvp .dvp-pet-options input { margin:0; padding:0; width:16px; height:16px; min-height:0;
  accent-color:var(--tone); cursor:pointer; }
.dvp .dvp-pet-options input[type=range] { flex:1; height:22px; min-width:44px; }
.dvp .dvp-pet-options .dvp-pet-idle {
  display:flex; gap:8px 16px; border-top:1px solid var(--line); padding-top:10px;
}
.dvp-pet-idle label { min-width:0; flex:1 1 auto; }
.dvp .dvp-pet-idle select {
  flex:1; min-width:0; width:auto; max-width:100%; padding:5px 6px; font-size:13px;
  color:var(--ink); background:var(--card); border:1px solid var(--line); border-radius:8px;
}
.dvp-pet-chat { border-top:1px solid var(--line); padding-top:12px; }
.dvp-pet-chat span { min-width:0; color:var(--teal); font-size:12px; }
.dvp-pet-share { display:flex; gap:8px; align-items:center; width:100%; cursor:pointer; font-weight:650; }
.dvp .dvp-pet-share input { flex:none; width:16px; height:16px; min-height:0; padding:0; margin:0; accent-color:var(--tone); }
.dvp-pet-chat p { width:100%; }
.dvp .dvp-pet-origin { display:block; color:var(--teal); font-size:11px; font-weight:600; margin:0 0 4px; }

@media (prefers-reduced-motion:no-preference) {
  .dvp-pet-card[data-calm=false] .dvp-portrait img { transition:transform .24s ease-out; }
  .dvp-pet-card[data-calm=false] .dvp-portrait:hover img { transform:translateY(-3px) scale(1.04); }
  .dvp-pet-card[data-pet=cat][data-calm=false] .dvp-portrait:hover img { transform:rotate(-6deg) scale(1.07); }
  .dvp-pet-card[data-pet=penguin][data-calm=false] .dvp-portrait:hover img { animation:dvp-sway 1.15s ease-in-out infinite; transform-origin:50% 90%; }
  .dvp-pet-card[data-pet=deepseek][data-calm=false] .dvp-portrait:hover img { animation:dvp-float 2s ease-in-out infinite; }
  .dvp-pet-visibility i::before { transition:transform .15s; }
}
@keyframes dvp-sway { 0%,100% { transform:rotate(0); } 25% { transform:rotate(-6deg); } 75% { transform:rotate(6deg); } }
@keyframes dvp-float { 0%,100% { transform:translateY(0); } 50% { transform:translateY(-5px) rotate(2deg); } }
@container companions (max-width:480px) {
  .dvp-pose-grid { grid-template-columns:repeat(6,minmax(0,1fr)); }
  .dvp-pet-gallery { grid-template-columns:32% minmax(0,1fr); gap:8px; padding:8px; }
  .dvp-pet-caption:has(button) > span { order:1; flex-basis:100%; }
}
@container companions (max-width:355px) {
  .dvp-pet-gallery { grid-template-columns:minmax(0,1fr); }
  .dvp-pose-grid { gap:4px; }
}
@container companions (max-width:255px) {
  .dvp-pose-grid { grid-template-columns:repeat(4,minmax(0,1fr)); }
}
@container companions (max-width:400px) {
  .dvp-pet-lineup { gap:7px; }
  .dvp-pet-card { border-radius:12px; gap:4px; padding-bottom:6px; }
  .dvp-portrait strong { font-size:14px; }
  .dvp-portrait small { display:none; }
  .dvp .dvp-pet-card .dvp-pet-visibility { gap:4px; padding:5px; }
  .dvp-pet-tools { gap:6px; }
  .dvp-pet-options { padding:10px; font-size:12px; }
  .dvp-pet-options > div { column-gap:12px; }
  .dvp-pet-caption { font-size:12px; gap:4px; }
}
@container companions (max-width:285px) {
  .dvp-pet-lineup { gap:5px; }
  .dvp-portrait strong { font-size:12px; }
  .dvp-pet-visibility:not([data-failed=true]) span { display:none; }
  .dvp-pet-visibility[data-failed=true] { flex-direction:column; }
  .dvp-pet-options > div { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px 4px; }
  .dvp-pet-options label { gap:5px; }
  .dvp-pet-tools button { padding:6px 8px; }
  .dvp .dvp-pet-options input[type=range] { flex-basis:100%; order:1; }
  .dvp-pet-options span { margin-left:auto; }
}
@container pet (max-width:740px) {
  .dvp-pet-shortcut > span:last-child,.dvp-portrait-stack > * + * { display:none; }
  .dvp .dvp-head-actions button.dvp-pet-shortcut { padding:2px 6px; }
}
@container pet (max-width:440px) {
  .dvp-vtabs { max-width:104px; }
  .dvp-vtab-content { padding:10px; }
}
`
