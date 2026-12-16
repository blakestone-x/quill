// From the repo root: npm run build && node tests/character-count.electron.cjs
const run = require('./renderer-smoke.cjs');
const assert = require('node:assert/strict');

async function exercise() {
  const pause = () => new Promise(resolve => setTimeout(resolve, 20));
  for (let i = 0; i < 100 && !document.querySelector('textarea'); i++) await pause();
  const editor = document.querySelector('textarea');
  editor.focus();
  const results = [];
  for (const text of ['abc def', 'Café', 'Cafe\u0301', '👍🏽', '🇺🇸 👩‍💻', '東京\n🌙', 'plain']) {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(editor, text);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    await pause();
    if (editor.value !== text || editor.selectionStart !== text.length) {
      throw new Error('Counting changed the text or caret');
    }
    results.push([...document.querySelectorAll('span')].find(s => /^\d+ chars? · /.test(s.textContent)).textContent);
  }
  return results;
}

run(__filename, exercise, results => {
  console.log(results);
  assert.deepEqual(results, [
    '7 chars · 2 words', '4 chars · 1 word', '4 chars · 1 word',
    '1 char · 1 word', '3 chars · 2 words', '4 chars · 2 words', '5 chars · 1 word'
  ]);
});
