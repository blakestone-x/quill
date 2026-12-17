// From the repo root: npm run build && node tests/preview-long-lines.electron.cjs
const run = require('./renderer-smoke.cjs');
const assert = require('node:assert/strict');

async function exercise() {
  const get = selector => document.querySelector(selector);
  async function waitFor(predicate) {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error('Timed out: ' + predicate);
  }
  const token = 'demoIdentifier'.repeat(25);
  const source = [
    '# Synthetic layout',
    'A plain ' + token + ' token.',
    'An inline `' + token + '` token.',
    '```txt\n' + token + '\n```',
  ].join('\n\n');

  await waitFor(() => get('textarea'));
  const editor = get('textarea');
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(editor, source);
  editor.dispatchEvent(new Event('input', { bubbles: true }));

  const results = [];
  for (const layout of ['single', 'split']) {
    if (layout === 'split') {
      get('[title^="Vertical split"]').click();
      await waitFor(() => document.querySelectorAll('textarea').length === 2);
    }
    get('[title="Preview (markdown)"]').click();
    await waitFor(() => get('.markdown-body pre'));
    const article = get('.markdown-body');
    const preview = article.parentElement;
    const pre = get('.markdown-body pre');
    const paragraphs = [...article.querySelectorAll('p')].map(p => ({
      width: p.clientWidth,
      scrollWidth: p.scrollWidth,
    }));
    results.push({
      layout, width: preview.clientWidth, scrollWidth: preview.scrollWidth, paragraphs,
      codeScrolls: pre.scrollWidth > pre.clientWidth,
      sourcePreserved: pre.textContent === token + '\n',
    });
    get('[title="Edit"]').click();
    await waitFor(() => !get('.markdown-body'));
    if (get('textarea').value !== source) throw new Error('Preview changed the Markdown source');
  }
  return results;
}

run(__filename, exercise, results => {
  assert.ok(results[1].width < results[0].width / 1.5, "the split must exercise a substantially narrower pane");
  for (const { layout, width, scrollWidth, paragraphs, codeScrolls, sourcePreserved } of results) {
    console.log({ layout, width, scrollWidth, paragraphs, codeScrolls, sourcePreserved });
    assert.ok(scrollWidth <= width + 1, `${layout} preview overflowed: ${scrollWidth} > ${width}`);
    assert.ok(paragraphs.every(p => p.scrollWidth <= p.width + 1), `${layout}: prose overflowed`);
    assert.ok(codeScrolls && sourcePreserved, `${layout}: fenced code must retain its exact line and own scrollbar`);
  }
});
