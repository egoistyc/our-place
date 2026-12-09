const $ = (selector) => document.querySelector(selector);
const form = $('#gateForm'), error = $('#err'), button = $('#go');

try {
  const message = sessionStorage.getItem('pp-error');
  if (message) {
    error.textContent = message;
    error.hidden = false;
    sessionStorage.removeItem('pp-error');
  }
  if (sessionStorage.getItem('pp') || localStorage.getItem('pp')) location.replace('app.html');
} catch {}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  error.hidden = true;
  button.disabled = true;
  try {
    sessionStorage.removeItem('pp');
    localStorage.removeItem('pp');
    if ($('#remember').checked) localStorage.setItem('pp', $('#pass').value);
    else sessionStorage.setItem('pp', $('#pass').value);
    location.replace('app.html');
  } catch {
    error.textContent = 'Could not save your passphrase in this browser session.';
    error.hidden = false;
    button.disabled = false;
  }
});

$('#peek').addEventListener('click', () => {
  const input = $('#pass'), visible = input.type === 'password';
  input.type = visible ? 'text' : 'password';
  $('#peek').textContent = visible ? 'hide' : 'show';
  $('#peek').setAttribute('aria-pressed', String(visible));
});
