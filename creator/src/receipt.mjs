// The result a person can open and pass on. It holds no account names, no sign-in and no home folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Takes out what could identify a person or open an account. */
export function clean(text, home = os.homedir()) {
  const user = path.basename(home);
  return String(text)
    .replaceAll(home, '~').replaceAll(home.replaceAll('\\', '\\\\'), '~').replaceAll(home.replaceAll('\\', '/'), '~')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '(mail address)')
    .replace(/\b(sk|rt|sess|eyJ|ghp|github_pat|noacg_ak|AIza|ya29)[-_.\w]{12,}/g, '(key)')
    .replace(new RegExp(`([\\\\/](?:Users|home)[\\\\/]+)${user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[\\\\/]|$)`, 'gi'), '$1(user)');
}
const cleanAll = (value) => JSON.parse(JSON.stringify(value), (_key, part) => (typeof part === 'string' ? clean(part) : part));

const escape = (text) => String(text).replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`);

function stepHtml(step) {
  const questions = step.requests.filter((request) => request.by === 'person');
  const alone = step.requests.length - questions.length;
  return `<details${step.holds ? '' : ' open'}><summary><b class="${step.holds ? 'yes' : 'no'}">${step.holds ? 'Holds' : 'Does not hold'}</b> ${escape(step.title)} <small>${step.seconds} s</small></summary>
<ul>${step.facts.map((fact) => `<li class="${fact.holds ? '' : 'no'}">${escape(fact.text)}</li>`).join('')}</ul>
${alone ? `<p>${alone} request(s) allowed by the rule.</p>` : ''}
${Object.keys(step.unasked).length ? `<p>Done without a request: ${escape(Object.entries(step.unasked).map(([what, count]) => `${what} ${count}`).join(', '))}</p>` : ''}
${questions.length ? `<p>Questions for the person:</p><ul>${questions.map((request) => `<li>${escape(request.title || request.what)} (${escape(request.why)}; ${escape(request.told)}): ${escape(request.answer)}</li>`).join('')}</ul>` : ''}
${step.said ? `<p>Its last words:</p><blockquote>${escape(step.said)}</blockquote>` : ''}
${step.detail ? `<pre>${escape(step.detail)}</pre>` : ''}</details>`;
}

function agentHtml(result, folder) {
  const pictures = (list) => (list ?? []).map((file) => `<img src="${escape(path.relative(folder, file).split(path.sep).map(encodeURIComponent).join('/'))}" alt="${escape(path.basename(file))}">`).join('');
  return `<section><h2>${escape(result.name)}: ${result.holds ? 'everything holds' : 'something does not hold'}</h2>
${result.problem ? `<p class="no">${escape(result.problem)}</p></section>` : `<p>${escape([result.version && `version ${result.version}`, result.connection && `connection ${result.connection}`, `mode "${result.mode}"`, `sign-in: ${result.signIn ?? 'not reported'}`].filter(Boolean).join(', '))}</p>
${result.steps.map(stepHtml).join('\n')}
<div class="pictures">${pictures(result.pictures.made)}</div><p>After the label change:</p><div class="pictures">${pictures(result.pictures.label)}</div>
<p>Not protected:</p><ul>${result.notProtected.map((text) => `<li>${escape(text)}</li>`).join('')}</ul></section>`}`;
}

/** Writes receipt.json and result.html, again after every agent, so a stop in the middle loses nothing. */
export function writeReceipt(folder, receipt) {
  const safe = cleanAll(receipt);
  fs.writeFileSync(path.join(folder, 'receipt.json'), JSON.stringify(safe, null, 2));
  const body = safe.agents.map((result, i) => agentHtml({ ...result, pictures: receipt.agents[i].pictures }, folder)).join('\n');
  fs.writeFileSync(path.join(folder, 'result.html'), `<!doctype html><html lang="en"><meta charset="utf-8"><title>NoaCG agent test</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:960px;margin:2rem auto;padding:0 1rem;color:#1c2230;background:#fff}summary{cursor:pointer;padding:.3rem 0}.yes{color:#0a6b3d}.no{color:#a32020}blockquote,pre{background:#f3f5f8;padding:.6rem;white-space:pre-wrap;margin:.3rem 0}.pictures{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:.5rem}img{width:100%;background:#4a5568}</style>
<h1>NoaCG agent test</h1><p>${escape(`${safe.at}, ${safe.system}, noacg ${safe.noacg}`)}</p>
${body}</html>`);
}
