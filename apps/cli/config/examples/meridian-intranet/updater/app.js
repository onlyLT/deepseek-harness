/** Upload files without buffering them in JavaScript; poll the independent update service. */
import { zh as t } from './locales.js';
const $ = id => document.getElementById(id);
for (const element of document.querySelectorAll('[data-text]')) element.textContent = t[element.dataset.text];
document.title = `Meridian · ${t.title}`;
let token = sessionStorage.getItem('meridian-updater-token') || '';
let state = null;
let busy = false;
let timer;
const headers = () => ({ Authorization: `Bearer ${token}` });
function actions() {
  const confirmed = $('confirm').checked;
  $('apply').disabled = busy || !confirmed || state?.phase !== 'ready';
  $('rollback').disabled = busy || !confirmed || !state?.canRollback;
  $('upload').disabled = busy || ['uploading', 'verifying', 'extracting', 'backing-up', 'switching', 'checking', 'recovering', 'recovery-failed'].includes(state?.phase);
}
function show(value) {
  state = value;
  $('version').textContent = value.currentVersion;
  $('status').textContent = value.message;
  $('detail').textContent = [value.backup, value.reason, value.error].filter(Boolean).join('\n');
  $('release').hidden = value.phase !== 'ready';
  $('target').textContent = value.version || '';
  $('notes').textContent = value.notes || '';
  actions();
}
async function request(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { ...headers(), ...options.headers }, cache: 'no-store' });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}
async function poll() {
  clearTimeout(timer);
  if (!token) return;
  try {
    show(await request('/api/status'));
    $('login').hidden = true; $('controls').hidden = false;
    $('error').textContent = '';
  } catch (error) { $('error').textContent = error.message || t.network; }
  timer = setTimeout(poll, 2500);
}
$('connect').onclick = async () => {
  token = $('token').value.trim();
  try {
    show(await request('/api/status'));
    sessionStorage.setItem('meridian-updater-token', token);
    $('token').value = '';
    await poll();
  } catch (error) { token = ''; $('error').textContent = error.message; }
};
$('logout').onclick = () => {
  token = ''; sessionStorage.removeItem('meridian-updater-token'); clearTimeout(timer);
  $('login').hidden = false; $('controls').hidden = true; $('status').textContent = t.initial;
  $('detail').textContent = ''; $('error').textContent = '';
};
$('confirm').onchange = actions;
$('upload').onclick = () => {
  const file = $('package').files[0];
  if (!file || !file.name.endsWith('.mup')) { $('error').textContent = t.missing; return; }
  busy = true; actions(); clearTimeout(timer); $('error').textContent = '';
  const xhr = new XMLHttpRequest();
  xhr.open('POST', '/api/upload');
  xhr.setRequestHeader('Authorization', `Bearer ${token}`);
  xhr.setRequestHeader('Content-Type', 'application/octet-stream');
  $('progress').hidden = false;
  xhr.upload.onprogress = event => {
    const progress = event.lengthComputable ? Math.round(event.loaded / event.total * 100) : 0;
    $('progress').value = progress;
    $('status').textContent = progress === 100 ? t.uploaded : t.uploading + progress + '%';
  };
  xhr.onload = () => {
    busy = false; actions();
    try {
      const result = JSON.parse(xhr.responseText);
      if (xhr.status !== 200) throw new Error(result.error);
      show(result); void poll();
    } catch (error) { $('error').textContent = error.message; }
  };
  xhr.onerror = () => { busy = false; actions(); $('error').textContent = t.network; };
  xhr.send(file);
};
async function operate(action) {
  busy = true; actions(); $('error').textContent = '';
  try {
    await request(`/api/${action}`, { method: 'POST', headers: { 'X-Meridian-Confirm': 'maintenance' } });
    $('status').textContent = t.pending;
    $('confirm').checked = false;
    await poll();
  } catch (error) { $('error').textContent = error.message; }
  finally { busy = false; actions(); }
}
$('apply').onclick = () => { void operate('apply'); };
$('rollback').onclick = () => { if (window.confirm(t.rollbackConfirm)) void operate('rollback'); };
if (token) void poll();
