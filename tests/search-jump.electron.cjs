// From the repo root: npm run build && node tests/search-jump.electron.cjs
const run = require('./renderer-smoke.cjs');
const assert = require('node:assert/strict');

async function exercise() {
  const get = (selector) => document.querySelector(selector);
  async function waitFor(predicate) {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error('Timed out: ' + predicate);
  }
  function type(field, value) {
    const proto = Object.getPrototypeOf(field);
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }

  await waitFor(() => get('textarea'));
  type(get('textarea'), 'first: needleA; finish');
  get('[title^="New tab"]').click();
  await waitFor(() => !get('textarea'));
  type(get('[data-quill-title-for]'), 'İstanbul [Second]');
  await waitFor(() => get('textarea'));
  type(get('textarea'), 'second long prefix: needleB; finish');

  const positions = [];
  for (const query of ['needleA', 'needleB', 'needleA', 'needleB', 'needleB']) {
    get('textarea').setSelectionRange(0, 0);
    get('[title^="Search all notes"]').click();
    await waitFor(() => get('[role=combobox]'));
    const search = get('[role=combobox]');
    type(search, query);
    await waitFor(() => get('[role=option]'));
    if (positions.length < 2) {
      search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    } else {
      get('[role=option]').click();
    }
    await waitFor(() => !get('dialog') && get('textarea').value.includes(query));
    const editor = get('textarea');
    if (document.activeElement !== editor) throw new Error('Missing editor focus');
    positions.push(editor.selectionStart);
  }
  // A title result must lead to that field, not the start of the body.
  for (const query of ['needleA', '[second]', '[second]', 'needleB']) {
    get('[title^="Search all notes"]').click();
    await waitFor(() => get('[role=combobox]'));
    type(get('[role=combobox]'), query);
    await waitFor(() => get('[role=option]'));
    get('[role=option]').click();
    await waitFor(() => !get('dialog'));
    const isTitle = query === '[second]';
    const field = get(isTitle ? '[data-quill-title-for]' : 'textarea');
    const expected = isTitle ? 'İstanbul [Second]' : query;
    if (!field.value.includes(expected) || document.activeElement !== field ||
        field.selectionStart !== field.value.indexOf(isTitle ? '[Second]' : query) ||
        field.selectionEnd !== field.selectionStart) {
      throw new Error(query + ' landed in ' + document.activeElement.tagName +
        ' at ' + document.activeElement.selectionStart);
    }
  }

  // One logical line spanning many screens. Offsets alone do not guarantee
  // that the matching text is actually in the visible part of the textarea.
  const editor = get('textarea');
  const padding = 'a wrapped paragraph with several words per row '.repeat(200);
  const body = `startHit ${padding}centerHit ${padding}endHit`;
  type(editor, body);
  editor.scrollTop = 0;
  const scroll = [];
  for (const query of ['endHit', 'centerHit', 'startHit']) {
    get('[title^="Search all notes"]').click();
    await waitFor(() => get('[role=combobox]'));
    type(get('[role=combobox]'), query);
    await waitFor(() => get('[role=option]'));
    get('[role=option]').click();
    await waitFor(() => !get('dialog') && editor.selectionStart === body.indexOf(query));
    if (editor.value !== body || document.activeElement !== editor) {
      throw new Error('Search changed the note or lost editor focus');
    }
    scroll.push(editor.scrollTop);
  }
  // A long common title prefix should not hide what distinguishes the result.
  const title = 'weekly planning '.repeat(20) + 'distinctHit';
  type(get('[data-quill-title-for]'), title);
  get('[title^="Search all notes"]').click();
  await waitFor(() => get('[role=combobox]'));
  type(get('[role=combobox]'), 'distinctHit');
  await waitFor(() => get('[role=option]'));
  const highlight = [...get('[role=option]').querySelectorAll('span')]
    .find(el => el.textContent === 'distinctHit');
  get('[role=option]').style.width = '360px';
  const bounds = highlight.getBoundingClientRect();
  const row = get('[role=option]').getBoundingClientRect();
  if (bounds.left < row.left || bounds.right > row.right) {
    throw new Error('Title highlight clipped at ' + bounds.right + ' beyond row edge ' + row.right);
  }
  get('[role=option]').click();
  await waitFor(() => !get('dialog'));
  const field = get('[data-quill-title-for]');
  if (field.value !== title || field.selectionStart !== title.indexOf('distinctHit')) {
    throw new Error('Title jump lost its original offset');
  }
  return { positions, scroll, max: editor.scrollHeight - editor.clientHeight, height: editor.clientHeight };
}

run(__filename, exercise, ({ positions, scroll, max, height }) => {
  assert.deepEqual(positions, [7, 20, 7, 20, 20]);
  console.log('Cross-note and repeat search offsets:', positions);
  console.log('Wrapped end, middle, start scroll:', scroll, 'of', max);
  assert.ok(max > height * 2);
  for (const [i, target] of [max, max / 2, 0].entries()) {
    assert.ok(Math.abs(scroll[i] - target) < height / 3, 'Wrapped search result out of view');
  }
});
