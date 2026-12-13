// Served as /style.css so the CSP can forbid inline styles. System fonts only: loading web
// fonts from a third party (e.g. Google Fonts) leaks visitors' IPs, a real GDPR issue.
export const STYLE = `
:root {
  --paper: #eef2f4;
  --ink: #13212b;
  --ink-soft: #4a5b68;
  --rule: #c9d3da;
  --bench-yellow: #f2c230;
  --critical: #b42318;
  --high: #c2410c;
  --medium: #8a5a06;
  --low: #52606d;
  --display: Bahnschrift, "DIN Alternate", "DIN Condensed", "Barlow Condensed", "Arial Narrow", sans-serif;
  --text: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  color-scheme: light;
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--paper); color: var(--ink); font: 1.0625rem/1.55 var(--text); }
.site, main { max-width: 46rem; margin: 0 auto; padding: 0 1.25rem; }
.site { padding-top: 1.5rem; }
main { padding-bottom: 4rem; }
.wordmark { font-family: var(--display); font-weight: 700; font-size: 1.25rem; color: var(--ink); text-decoration: none; }
h1 {
  font-family: var(--display); font-weight: 700; font-stretch: 75%;
  font-size: clamp(2.75rem, 9vw, 5.25rem); line-height: 0.95; letter-spacing: -0.01em;
  margin: 3.5rem 0 1.25rem;
}
h2 { font-family: var(--display); font-weight: 600; font-size: 1.375rem; line-height: 1.2; margin: 0 0 0.5rem; }
a { color: var(--ink); }
a:focus-visible { outline: 3px solid var(--ink); outline-offset: 3px; }
.lede { font-size: 1.25rem; max-width: 38rem; color: var(--ink-soft); margin: 0 0 2.5rem; }

.bench { margin: 0 0 3.5rem; }
.bench label { display: block; font-weight: 600; margin-bottom: 0.5rem; }
.bench-row { display: flex; border: 3px solid var(--ink); background: #fff; }
.bench-row:focus-within { box-shadow: 0 0 0 4px var(--bench-yellow); }
.bench input {
  flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--ink);
  padding: 1rem 1.125rem; font: inherit; font-size: 1.125rem;
}
.bench button {
  border: 0; border-left: 3px solid var(--ink); background: var(--bench-yellow); color: var(--ink);
  padding: 0 1.5rem; font-family: var(--display); font-weight: 700; font-size: 1.125rem; cursor: pointer;
}
.bench button:hover { background: #e3b11c; }
.bench button:focus-visible { outline: 3px solid var(--ink); outline-offset: -8px; }
.error { color: var(--critical); font-weight: 600; margin: 0.75rem 0 0; }
.note { color: var(--ink-soft); font-size: 0.9375rem; margin: 0.75rem 0 0; }

.checks { border-top: 1px solid var(--rule); padding-top: 2rem; }
.checks h2 { margin-bottom: 1.25rem; }
.checks dl { margin: 0; }
.checks dt { font-weight: 600; margin-top: 1.25rem; }
.checks dt:first-child { margin-top: 0; }
.checks dd { margin: 0.25rem 0 0; color: var(--ink-soft); }

.target { margin: 3rem 0 0; color: var(--ink-soft); overflow-wrap: anywhere; }
.target strong { color: var(--ink); }
.target + h1 { margin-top: 0.5rem; }
.waterline { height: 6px; background: var(--rule); overflow: hidden; margin: 0 0 1.5rem; }
.waterline::after {
  content: ""; display: block; width: 40%; height: 100%; background: var(--ink);
  animation: flow 1.6s ease-in-out infinite;
}
@keyframes flow { from { transform: translateX(-100%); } to { transform: translateX(250%); } }

.findings { list-style: none; padding: 0; margin: 2.5rem 0; }
.finding { --severity: var(--low); background: #fff; border-left: 6px solid var(--severity); padding: 1.25rem 1.5rem; margin-bottom: 1rem; }
.finding[data-severity="critical"] { --severity: var(--critical); }
.finding[data-severity="high"] { --severity: var(--high); }
.finding[data-severity="medium"] { --severity: var(--medium); }
.finding p { margin: 0.5rem 0 0; overflow-wrap: anywhere; }
.finding .severity { color: var(--severity); font-weight: 700; font-size: 0.9375rem; margin: 0 0 0.25rem; }
.finding .fix { border-top: 1px solid var(--rule); padding-top: 0.75rem; margin-top: 0.75rem; }
.incomplete { border: 2px dashed var(--medium); padding: 1.25rem 1.5rem; margin: 2rem 0; }
.incomplete ul { margin: 0.5rem 0 0; padding-left: 1.25rem; overflow-wrap: anywhere; }
.again { margin-top: 2.5rem; font-weight: 600; }

.site { display: flex; align-items: center; justify-content: space-between; gap: 1rem; flex-wrap: wrap; }
.account { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 1.25rem; font-weight: 600; }
.account > * { white-space: nowrap; }
.account .who { color: var(--ink-soft); font-weight: 400; }
.account form { margin: 0; }
.link { border: 0; background: none; padding: 0; font: inherit; color: var(--ink); text-decoration: underline; cursor: pointer; }
.login { margin: 0 0 3.5rem; }
.login button, .action {
  border: 3px solid var(--ink); background: var(--bench-yellow); color: var(--ink); cursor: pointer;
  padding: 0.875rem 1.5rem; font-family: var(--display); font-weight: 700; font-size: 1.125rem;
}
.login button:hover, .action:hover { background: #e3b11c; }
.login button:focus-visible, .action:focus-visible, .link:focus-visible, .account a:focus-visible {
  outline: 3px solid var(--ink); outline-offset: 3px;
}
.error a { color: var(--critical); }
.error ul { margin: 0.25rem 0 0; padding-left: 1.25rem; overflow-wrap: anywhere; }
div.error { margin-top: 1.25rem; }
div.error p { margin: 0; }

.empty { color: var(--ink-soft); }
.sites { list-style: none; padding: 0; margin: 0; }
.site-item { background: #fff; border-left: 6px solid var(--rule); padding: 1.25rem 1.5rem; margin-bottom: 1rem; }
.site-item[data-state="verified"] { border-left-color: var(--ink); }
.site-item[data-state="pending"] { border-left-color: var(--bench-yellow); }
.site-item h2 { overflow-wrap: anywhere; }
.site-item form { margin-top: 1.25rem; }
.site-item .remove { margin-top: 0.75rem; font-size: 0.9375rem; color: var(--ink-soft); }
.state { color: var(--ink-soft); font-weight: 600; margin: 0 0 1rem; }
.proofs dt { font-weight: 600; margin-top: 1rem; overflow-wrap: anywhere; }
.proofs dd { margin: 0.375rem 0 0; }
.proofs code { display: block; padding: 0.5rem 0.75rem; }
code {
  font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 0.875rem;
  background: var(--paper); padding: 0.125rem 0.375rem; overflow-wrap: anywhere;
}

.reports { list-style: none; padding: 0; margin: 0; }
.reports a {
  display: grid; gap: 0.25rem; background: #fff; border-left: 6px solid var(--rule);
  padding: 1rem 1.5rem; margin-bottom: 0.75rem; text-decoration: none; color: var(--ink);
}
.reports a:hover { border-left-color: var(--ink); }
.reports a:focus-visible { outline: 3px solid var(--ink); outline-offset: 3px; }
.reports strong { font-family: var(--display); font-size: 1.25rem; overflow-wrap: anywhere; }
.reports .when { color: var(--ink-soft); font-size: 0.9375rem; }
.reports .verdict { font-weight: 600; }
.reports .verdict[data-critical="true"] { color: var(--critical); }

.danger { border: 2px dashed var(--critical); padding: 1.25rem 1.5rem; margin-top: 2rem; }
.danger h2 { color: var(--critical); }
.danger p { margin: 0.5rem 0 0; }
.danger form { margin-top: 1.25rem; }
.confirm { display: flex; gap: 0.625rem; align-items: flex-start; font-weight: 600; }
.confirm input { width: 1.25rem; height: 1.25rem; margin: 0.15rem 0 0; accent-color: var(--critical); }
.danger-action { background: var(--critical); color: #fff; border-color: var(--critical); margin-top: 1.25rem; }
.danger-action:hover { background: #8f1c13; }

@media (max-width: 30rem) {
  .bench-row { flex-direction: column; }
  .bench button { border-left: 0; border-top: 3px solid var(--ink); padding: 1rem; }
}
@media (prefers-reduced-motion: reduce) {
  .waterline::after { animation: none; width: 100%; opacity: 0.35; }
}
`;
