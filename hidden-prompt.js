import { emitKeypressEvents } from 'node:readline';

export function promptHidden(prompt) {
  const input = process.stdin;
  if (!input.isTTY || typeof input.setRawMode !== 'function') {
    throw new Error('Passphrase entry requires an interactive terminal so input can be hidden.');
  }

  emitKeypressEvents(input);
  process.stdout.write(prompt);
  input.setRawMode(true);
  input.resume();

  return new Promise((resolve, reject) => {
    let value = '';
    const cleanup = () => {
      input.removeListener('keypress', onKeypress);
      input.setRawMode(false);
      input.pause();
      process.stdout.write('\n');
    };
    const onKeypress = (char, key) => {
      if (key.ctrl && key.name === 'c') {
        cleanup();
        const error = new Error('Passphrase entry cancelled.');
        error.code = 'ABORT_ERR';
        reject(error);
      } else if (key.name === 'return') {
        cleanup();
        resolve(value);
      } else if (key.name === 'backspace') {
        value = Array.from(value).slice(0, -1).join('');
      } else if (key.ctrl && key.name === 'u') {
        value = '';
      } else if (char && !key.ctrl && !key.meta) {
        value += char;
      }
    };
    input.on('keypress', onKeypress);
  });
}
