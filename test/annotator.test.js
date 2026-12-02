import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAnnotator } from '../public/annotator.js';
import { createStore } from '../public/store.js';
import { makeWindow, renderChat, lendTo, fakeApi, selectText, fakeHighlights, layoutPassages, clickAt, typeInto, press } from './fixture.js';

const CHAT = [
  { user: 'Plan the migration.' },
  { html: '<p>First we add the column.</p><p>Then we backfill it in batches.</p><p>Finally we drop the old table.</p>' },
];

function setup({ storage, session = 's1', lend = false } = {}) {
  const window = makeWindow();
  const { document } = window;
  if (lend) lendTo(document, document.querySelector('.job-mc-host'));
  renderChat(document, CHAT);
  const board = fakeApi({ session, document });
  storage ||= window.localStorage;
  const store = createStore({ storage });
  const ann = createAnnotator({ document, api: board.api, store, storage });
  return { window, document, board, ann, storage, store };
}

const wait = (window) => new Promise((r) => window.setTimeout(r, 5));

async function annotate(t, text, note) {
  selectText(t.window, text);
  t.document.dispatchEvent(new t.window.MouseEvent('mouseup', { bubbles: true }));
  await wait(t.window);
  const add = t.document.querySelector('.aw-annot-add');
  assert.equal(add.hidden, false, 'the Annotate button shows over a fresh selection');
  add.click();
  const editor = t.document.querySelector('.aw-annot-editor');
  assert.equal(editor.hidden, false);
  editor.querySelector('textarea').value = note;
  editor.querySelector('button[type=submit]').click();
  assert.equal(editor.hidden, true);
}

const items = (document) => [...document.querySelectorAll('.aw-annot-item')].map((li) => ({
  quote: li.querySelector('.aw-annot-quote').textContent,
  note: li.querySelector('.aw-annot-note')?.textContent,
}));

test('highlight, note, see it in the tray; edit and remove it', async () => {
  const t = setup();
  await annotate(t, 'add the column', 'Which type?');
  await annotate(t, 'in batches', 'How big is a batch?');
  await annotate(t, 'drop the old table', 'Keep it a week first.');
  const tray = t.document.querySelector('.aw-annot-tray');
  assert.equal(tray.hidden, false);
  assert.ok(tray.parentNode.id === 'chat-wrap' && tray.nextElementSibling.id === 'chat-composer', 'the tray sits above the composer');
  assert.equal(tray.querySelector('.aw-annot-title').textContent, '3 notes');
  assert.deepEqual(items(t.document).map((i) => i.note), ['Which type?', 'How big is a batch?', 'Keep it a week first.']);

  // Edit the second note.
  t.document.querySelectorAll('.aw-annot-item')[1].querySelector('.aw-annot-actions button').click();
  const box = t.document.querySelector('.aw-annot-item.editing textarea');
  assert.equal(box.value, 'How big is a batch?');
  box.value = 'Batches of 10k rows?';
  [...t.document.querySelectorAll('.aw-annot-item.editing button')].find((b) => b.textContent === 'Save').click();
  assert.equal(items(t.document)[1].note, 'Batches of 10k rows?');

  // Remove the first.
  t.document.querySelector('.aw-annot-item .aw-annot-remove').click();
  assert.deepEqual(items(t.document).map((i) => i.note), ['Batches of 10k rows?', 'Keep it a week first.']);
  t.ann.destroy();
});

test('the box\'s Send types one numbered message into the shown session and clears its notes', async () => {
  const t = setup();
  await annotate(t, 'add the column', 'Which type?');
  await annotate(t, 'drop the old table', 'Keep it a week first.');
  t.document.getElementById('chat-send').click();
  assert.equal(t.board.typed.length, 1);
  assert.deepEqual(t.board.typed[0], {
    session: 's1',
    submit: true,
    text: 'I have notes on 2 passages of this conversation:\n\n1. > add the column\n\n   Which type?\n\n2. > drop the old table\n\n   Keep it a week first.\n\nPlease answer each note in turn and start each answer with its label ("Re note 1:", "Re note 2:" and so on) so I can tell which note it answers.',
  });
  assert.equal(t.document.querySelector('.aw-annot-tray').hidden, true);
  assert.equal(t.storage.getItem('aw-annotations:v1:s1'), null);
  assert.equal(t.board.toasts.at(-1).severity, 'success');
  t.ann.destroy();
});

test('a refused send keeps every note', async () => {
  const t = setup();
  await annotate(t, 'add the column', 'Which type?');
  t.board.refuse = 'gated';
  t.document.getElementById('chat-send').click();
  assert.equal(items(t.document).length, 1);
  assert.equal(t.board.toasts.at(-1).severity, 'error');
  t.ann.destroy();
});

const NOTE_MSG = 'I have a note on one passage of this conversation:\n\n1. > add the column\n\n   Which type?\n\nPlease start your answer with "Re note 1:" so I can tell which note it answers.';

// ── one Send: the message box's own ──────────────────────────────────────
const sendBtn = (d) => d.getElementById('chat-send');
const inputOf = (d) => d.getElementById('chat-input');

test('the tray has no Send button of its own; Clear stays', async () => {
  const t = setup();
  await annotate(t, 'add the column', 'Which type?');
  const tray = t.document.querySelector('.aw-annot-tray');
  assert.deepEqual([...tray.querySelectorAll('.aw-annot-head button')].map((b) => b.textContent.replace(/[▾▸]/, '')), ['1 note', 'Clear']);
  assert.equal(tray.querySelector('.aw-annot-send'), null);
  assert.ok(![...tray.querySelectorAll('button')].some((b) => /send/i.test(b.textContent)));
  assert.match(tray.querySelector('.aw-annot-foot').textContent, /Send in the message box sends these notes/);
  t.ann.destroy();
});

test('Send with notes and typed text sends one numbered message ending with the typed text', async () => {
  const t = setup();
  await annotate(t, 'add the column', 'Which type?');
  typeInto(t.window, inputOf(t.document), 'Also: ship it on Friday?');
  sendBtn(t.document).click();
  assert.equal(t.board.typed.length, 1, 'one message, and core\'s own send never ran');
  assert.equal(t.board.typed[0].via, undefined, 'it went through the notes send');
  assert.equal(t.board.typed[0].text, `${NOTE_MSG}\n\nAlso: ship it on Friday?`);
  assert.equal(inputOf(t.document).value, '');
  assert.equal(items(t.document).length, 0);
  assert.equal(sendBtn(t.document).disabled, true, 'no notes and an empty box: Send is core\'s again, and off');
  t.ann.destroy();
});

test('Enter (without Shift) in the message box sends the notes too; Shift+Enter is a new line', async () => {
  const t = setup();
  await annotate(t, 'add the column', 'Which type?');
  typeInto(t.window, inputOf(t.document), 'Thanks.');
  const shift = press(t.window, inputOf(t.document), 'Enter', { shiftKey: true });
  assert.equal(shift.defaultPrevented, false);
  assert.equal(t.board.typed.length, 0);
  const enter = press(t.window, inputOf(t.document));
  assert.equal(enter.defaultPrevented, true);
  assert.deepEqual(t.board.typed, [{ session: 's1', submit: true, text: `${NOTE_MSG}\n\nThanks.` }]);
  t.ann.destroy();
});

test('Send is usable with notes and an empty box, and sends the notes alone', async () => {
  const t = setup();
  assert.equal(sendBtn(t.document).disabled, true, 'empty box, no notes: off, as core draws it');
  await annotate(t, 'add the column', 'Which type?');
  assert.equal(sendBtn(t.document).disabled, false, 'notes waiting: on');
  // Core sets it again on every input; typing then deleting leaves it on.
  typeInto(t.window, inputOf(t.document), 'x');
  typeInto(t.window, inputOf(t.document), '');
  await wait(t.window);
  assert.equal(sendBtn(t.document).disabled, false);
  sendBtn(t.document).click();
  assert.deepEqual(t.board.typed, [{ session: 's1', submit: true, text: NOTE_MSG }]);
  t.ann.destroy();
});

test('with no notes Send and Enter behave exactly as before', async () => {
  const t = setup();
  typeInto(t.window, inputOf(t.document), 'plain prompt');
  sendBtn(t.document).click();
  typeInto(t.window, inputOf(t.document), 'by key');
  press(t.window, inputOf(t.document));
  assert.deepEqual(t.board.typed, [
    { session: 's1', submit: true, text: 'plain prompt', via: 'send' },
    { session: 's1', submit: true, text: 'by key', via: 'send' },
  ]);
  assert.equal(t.board.toasts.length, 0);
  // Once its notes are cleared, too.
  await annotate(t, 'add the column', 'Which type?');
  const clear = () => [...t.document.querySelectorAll('.aw-annot-tray button')].find((b) => /clear/i.test(b.textContent));
  clear().click(); clear().click();
  await wait(t.window);
  assert.equal(sendBtn(t.document).disabled, true);
  typeInto(t.window, inputOf(t.document), 'after clearing');
  sendBtn(t.document).click();
  assert.deepEqual(t.board.typed.at(-1), { session: 's1', submit: true, text: 'after clearing', via: 'send' });
  t.ann.destroy();
});

test('while the session is blocked Send stays off, and the notes and draft stay', async () => {
  const t = setup();
  await annotate(t, 'add the column', 'Which type?');
  typeInto(t.window, inputOf(t.document), 'draft');
  t.board.block(true);
  assert.equal(sendBtn(t.document).disabled, true, 'core\'s block is kept');
  t.board.block(false);
  assert.equal(sendBtn(t.document).disabled, false);
  assert.equal(inputOf(t.document).value, 'draft');
  assert.equal(items(t.document).length, 1);
  t.ann.destroy();
});

test('a message typed but not sent (no connection) leaves the box as it was, not holding the notes message', async () => {
  for (const draft of ['', 'my draft']) {
    const t = setup();
    await annotate(t, 'add the column', 'Which type?');
    typeInto(t.window, inputOf(t.document), draft);
    await wait(t.window);
    t.board.offline = true;
    sendBtn(t.document).click();
    assert.equal(t.board.typed.length, 0);
    assert.equal(inputOf(t.document).value, draft);
    assert.equal(items(t.document).length, 1);
    assert.match(t.board.toasts.at(-1).text, /press Send again/);
    t.board.offline = false;
    await wait(t.window);
    sendBtn(t.document).click();
    assert.equal(t.board.typed.length, 1);
    assert.equal(t.board.typed[0].text, draft ? `${NOTE_MSG}\n\n${draft}` : NOTE_MSG, 'sent once, not inside a second message');
    t.ann.destroy();
  }
});


test('a draft in the message box goes at the bottom of the notes, as one message, and leaves the box empty', async () => {
  const t = setup();
  await annotate(t, 'add the column', 'Which type?');
  const input = t.document.getElementById('chat-input');
  input.value = '  Also: ship it on Friday?\n\nThanks.  ';
  t.document.getElementById('chat-send').click();
  assert.equal(t.board.typed.length, 1, 'one message');
  assert.equal(t.board.typed[0].text, `${NOTE_MSG}\n\nAlso: ship it on Friday?\n\nThanks.`);
  assert.equal(input.value, '', 'the draft is consumed, not left behind');
  assert.equal(items(t.document).length, 0);
  assert.equal(t.store.sent('s1').at(-1).text, t.board.typed[0].text, 'the record keeps the whole message');
  t.ann.destroy();
});

test('an empty or blank message box sends the notes exactly as before', async () => {
  for (const blank of ['', '  \n ']) {
    const t = setup();
    await annotate(t, 'add the column', 'Which type?');
    t.document.getElementById('chat-input').value = blank;
    t.document.getElementById('chat-send').click();
    assert.deepEqual(t.board.typed, [{ session: 's1', submit: true, text: NOTE_MSG }]);
    t.ann.destroy();
  }
});

test('a refused send puts the draft back and keeps the notes', async () => {
  const t = setup();
  await annotate(t, 'add the column', 'Which type?');
  const input = t.document.getElementById('chat-input');
  input.value = 'half-typed thought';
  t.board.refuse = 'gated';
  t.document.getElementById('chat-send').click();
  assert.equal(t.board.typed.length, 0);
  assert.equal(input.value, 'half-typed thought');
  assert.equal(items(t.document).length, 1);
  assert.equal(t.board.toasts.at(-1).severity, 'error');
  t.ann.destroy();
});

test('works the same in the panel Wrangler² borrows (.job-mc-host)', async () => {
  const t = setup({ lend: true, session: 'idea-session' });
  await annotate(t, 'in batches', 'Size?');
  const tray = t.document.querySelector('.aw-annot-tray');
  assert.ok(tray.closest('.job-mc-host'), 'the tray is drawn inside the borrowed panel');
  t.document.getElementById('chat-send').click();
  assert.equal(t.board.typed[0].session, 'idea-session');
  t.ann.destroy();
});

test('notes follow the session shown and survive a reload', async () => {
  const t = setup();
  await annotate(t, 'add the column', 'Which type?');
  t.board.show({ session: 's2' });
  assert.equal(t.document.querySelector('.aw-annot-tray').hidden, true, 'another session has its own (empty) list');
  t.board.show({ session: 's1' });
  assert.equal(items(t.document).length, 1);
  t.ann.destroy();

  // A reload: a fresh window over the same storage.
  const again = setup({ storage: t.storage });
  assert.deepEqual(items(again.document).map((i) => i.note), ['Which type?']);
  again.ann.destroy();
});

test('no Annotate button for a selection outside the stream or with no session', async () => {
  const t = setup({ session: null });
  selectText(t.window, 'in batches');
  t.document.dispatchEvent(new t.window.MouseEvent('mouseup', { bubbles: true }));
  await wait(t.window);
  assert.equal(t.document.querySelector('.aw-annot-add').hidden, true);
  t.ann.destroy();
});

test('the agent\'s "Re note N:" labels become chips; hover shows the note; they survive a redraw and a reload', async () => {
  const t = setup();
  await annotate(t, 'add the column', 'Which type?');
  await annotate(t, 'drop the old table', 'Keep it a week first.');
  t.document.getElementById('chat-send').click();
  const sent = t.board.typed[0].text;
  assert.ok(t.storage.getItem('aw-annotations:sent:v1:s1'), 'the sent batch is recorded');

  const withReply = [...CHAT, { user: sent }, { html: '<p><strong>Re note 1:</strong> a bigint.</p><p>Re note 2: agreed, a week.</p>' }];
  renderChat(t.document, withReply);
  await wait(t.window); await wait(t.window);
  const chips = () => [...t.document.querySelectorAll('#chat-stream .aw-annot-reply')];
  assert.deepEqual(chips().map((c) => c.textContent), ['Re note 1', 'Re note 2']);

  chips()[0].dispatchEvent(new t.window.MouseEvent('mouseover', { bubbles: true }));
  const pop = t.document.querySelector('.aw-annot-reply-pop');
  assert.equal(pop.hidden, false);
  assert.equal(pop.parentNode.id, 'chat-stream-wrap', 'the card is drawn inside the panel');
  assert.match(pop.textContent, /add the column/);
  assert.match(pop.textContent, /Which type\?/);
  chips()[0].dispatchEvent(new t.window.MouseEvent('mouseout', { bubbles: true }));
  assert.equal(pop.hidden, true);

  // The chat redraws: the chips come back.
  renderChat(t.document, withReply);
  await wait(t.window); await wait(t.window);
  assert.equal(chips().length, 2);
  t.ann.destroy();
  assert.equal(chips().length, 0, 'destroy takes the chips out');

  // A reload: a fresh window over the same storage.
  const again = setup({ storage: t.storage });
  renderChat(again.document, withReply);
  await wait(again.window); await wait(again.window);
  assert.deepEqual([...again.document.querySelectorAll('.aw-annot-reply')].map((c) => c.dataset.note), ['Which type?', 'Keep it a week first.']);
  again.ann.destroy();
});

const chipsIn = (document) => [...document.querySelectorAll('#chat-stream .aw-annot-reply')];
const key = (window, el, k) => {
  const e = new window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
  el.dispatchEvent(e);
  return e.defaultPrevented;
};

test('a "Re note N" chip is a button: click, Enter or Space scrolls to the passage the note was on and flashes it', async () => {
  const t = setup();
  const hl = fakeHighlights(t.window);
  await annotate(t, 'add the column', 'Which type?');
  await annotate(t, 'drop the old table', 'Keep it a week first.');
  t.document.getElementById('chat-send').click();
  assert.deepEqual(t.store.sent('s1').at(-1).items.map((i) => [i.anchor, i.occurrence]), [['add the column', 0], ['drop the old table', 0]], 'the batch keeps where each passage is');
  assert.deepEqual(hl.flashed(), [], 'the live marks went with the send');

  const stream = renderChat(t.document, [...CHAT, { user: t.board.typed[0].text }, { html: '<p><strong>Re note 1:</strong> a bigint.</p><p>Re note 2: agreed, drop the old table in a week.</p>' }]);
  await wait(t.window); await wait(t.window);
  const chips = chipsIn(t.document);
  assert.deepEqual(chips.map((c) => c.getAttribute('role')), ['button', 'button']);

  // Lay the stream out: the passage sits 600px down a 300px-tall view.
  stream.getBoundingClientRect = () => ({ top: 0, bottom: 300, height: 300, left: 0, right: 400, width: 400 });
  const rangeBox = t.window.Range.prototype.getBoundingClientRect;
  t.window.Range.prototype.getBoundingClientRect = () => ({ top: 600, bottom: 620, height: 20, left: 0, right: 100, width: 100 });
  try {
    chips[1].click();
  } finally { t.window.Range.prototype.getBoundingClientRect = rangeBox; }
  assert.equal(stream.scrollTop, 500, 'scrolled so the passage is a third of the way down');
  assert.deepEqual(hl.flashed(), ['drop the old table']);
  assert.equal(hl.flashedIn()[0].closest('#chat-stream > *'), stream.children[1], 'the agent\'s original message, not the copy in the sent message or the reply');

  assert.equal(key(t.window, chips[0], 'Enter'), true);
  assert.deepEqual(hl.flashed(), ['add the column']);
  assert.equal(key(t.window, chips[1], ' '), true);
  assert.deepEqual(hl.flashed(), ['drop the old table']);
  assert.equal(key(t.window, chips[1], 'a'), false, 'other keys are left alone');
  assert.equal(t.board.toasts.filter((x) => x.severity === 'info').length, 0);

  await new Promise((r) => t.window.setTimeout(r, 1700));
  assert.deepEqual(hl.flashed(), [], 'the flash is brief');
  t.ann.destroy();
});

test('a chip from a batch saved before passages were kept finds the excerpt itself', async () => {
  const window = makeWindow();
  const msg = 'I have a note on one passage of this conversation:\n\n1. > First we add the column.\n   > Then we backfill it in batches.\n\n   Order?';
  window.localStorage.setItem('aw-annotations:sent:v1:s1', JSON.stringify([{ text: msg, sentAt: 1, items: [{ n: 1, quote: 'First we add the column.\nThen we backfill it in batches.', note: 'Order?' }] }]));
  const t = setup({ storage: window.localStorage });
  const hl = fakeHighlights(t.window);
  const stream = renderChat(t.document, [...CHAT, { user: msg }, { html: '<p>Re note 1: First we add the column, yes.</p>' }]);
  await wait(t.window); await wait(t.window);
  chipsIn(t.document)[0].click();
  assert.deepEqual(hl.flashed(), ['First we add the column.'], 'its first line, the paragraphs being separate in the stream');
  assert.equal(hl.flashedIn()[0].closest('#chat-stream > *'), stream.children[1]);
  t.ann.destroy();
});

test('a chip whose passage is outside the loaded conversation shows a toast, and never flashes the quoted copy', async () => {
  const t = setup();
  const hl = fakeHighlights(t.window);
  await annotate(t, 'add the column', 'Which type?');
  t.document.getElementById('chat-send').click();
  const sent = t.board.typed[0].text;
  const reply = { html: '<p>Re note 1: to add the column, use a bigint.</p>' };

  // Only the sent message and the reply are loaded: both quote the passage.
  renderChat(t.document, [{ user: sent }, reply]);
  await wait(t.window); await wait(t.window);
  chipsIn(t.document)[0].click();
  assert.deepEqual(hl.flashed(), []);
  assert.deepEqual(t.board.toasts.at(-1), { text: 'That passage is not in the loaded part of the conversation.', severity: 'info' });

  // Only the reply is loaded.
  renderChat(t.document, [reply]);
  await wait(t.window); await wait(t.window);
  const before = t.board.toasts.length;
  chipsIn(t.document)[0].click();
  assert.deepEqual(hl.flashed(), []);
  assert.equal(t.board.toasts.length, before + 1);
  assert.equal(t.board.toasts.at(-1).severity, 'info');
  t.ann.destroy();
});

// ── click a marked passage to edit its note ─────────────────────────────────
const BOXES = {
  'add the column': { left: 100, top: 40, width: 120, height: 18 },
  'backfill it in batches': { left: 100, top: 80, width: 180, height: 18 },
  'in batches': { left: 210, top: 80, width: 70, height: 18 },
};
const popover = (document) => document.querySelector('.aw-annot-editor');
const stream = (document) => document.getElementById('chat-stream');
const textIn = (document, text) => [...stream(document).querySelectorAll('p')].find((p) => p.textContent.includes(text));

async function marked(notes) {
  const t = setup();
  t.hl = fakeHighlights(t.window);
  for (const [text, note] of notes) await annotate(t, text, note);
  t.window.getSelection().removeAllRanges();
  t.unlayout = layoutPassages(t.window, BOXES);
  t.ann.refresh();
  return t;
}
const done = (t) => { t.unlayout(); t.ann.destroy(); };

test('clicking a marked passage opens its note prefilled beside it; Save updates the tray', async () => {
  const t = await marked([['add the column', 'Which type?'], ['backfill it in batches', 'Size?']]);
  clickAt(t.window, textIn(t.document, 'add the column'), 150, 50);
  const ed = popover(t.document);
  assert.equal(ed.hidden, false, 'the popover opens');
  assert.equal(ed.parentNode.id, 'chat-stream-wrap', 'beside the passage, inside the panel');
  assert.equal(ed.querySelector('.aw-annot-editor-title').textContent, 'Note 1');
  assert.equal(ed.querySelector('.aw-annot-editor-quote').textContent, 'add the column');
  const box = ed.querySelector('textarea');
  assert.equal(box.value, 'Which type?', 'prefilled with the note');
  assert.equal(t.document.activeElement, box);
  assert.equal(ed.querySelector('button[type=submit]').textContent, 'Save');
  assert.deepEqual(t.hl.flashed(), ['add the column'], 'the passage shows the focus highlight');
  assert.ok(t.document.querySelector('.aw-annot-item.editing-beside'), 'the tray marks the note being edited');

  box.value = '  A bigint?  ';
  ed.querySelector('button[type=submit]').click();
  assert.equal(ed.hidden, true);
  assert.deepEqual(items(t.document).map((i) => i.note), ['A bigint?', 'Size?']);
  assert.equal(JSON.parse(t.storage.getItem('aw-annotations:v1:s1'))[0].note, 'A bigint?');
  assert.deepEqual(t.hl.flashed(), [], 'the focus highlight goes with the editor');
  assert.equal(t.document.querySelector('.aw-annot-item.editing-beside'), null);
  done(t);
});

test('the popover: Esc cancels, ⌘/Ctrl+Enter saves', async () => {
  const t = await marked([['add the column', 'Which type?']]);
  clickAt(t.window, textIn(t.document, 'add the column'), 150, 50);
  let box = popover(t.document).querySelector('textarea');
  box.value = 'thrown away';
  assert.equal(key(t.window, box, 'Escape'), true);
  assert.equal(popover(t.document).hidden, true);
  assert.equal(items(t.document)[0].note, 'Which type?');

  clickAt(t.window, textIn(t.document, 'add the column'), 150, 50);
  box = popover(t.document).querySelector('textarea');
  box.value = 'kept';
  box.dispatchEvent(new t.window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
  assert.equal(popover(t.document).hidden, true);
  assert.equal(items(t.document)[0].note, 'kept');
  done(t);
});

test('nested marks: the innermost note wins; outside every mark nothing opens', async () => {
  const t = await marked([['backfill it in batches', 'Outer'], ['in batches', 'Inner']]);
  const p = textIn(t.document, 'in batches');
  clickAt(t.window, p, 240, 85);
  assert.equal(popover(t.document).querySelector('textarea').value, 'Inner');
  key(t.window, popover(t.document).querySelector('textarea'), 'Escape');
  clickAt(t.window, p, 120, 85);
  assert.equal(popover(t.document).querySelector('textarea').value, 'Outer');
  key(t.window, popover(t.document).querySelector('textarea'), 'Escape');
  clickAt(t.window, p, 400, 300);
  assert.equal(popover(t.document).hidden, true);
  done(t);
});

test('a drag that starts on a mark still offers Annotate, and opens no note', async () => {
  const t = await marked([['backfill it in batches', 'Size?']]);
  const p = textIn(t.document, 'in batches');
  selectText(t.window, 'it in batches');
  clickAt(t.window, p, 260, 85, { from: [150, 85] });
  await wait(t.window);
  assert.equal(popover(t.document).hidden, true, 'no note opens');
  assert.equal(t.document.querySelector('.aw-annot-add').hidden, false, 'Annotate is offered');
  // A drag that ends where it began, with something selected, is not a click either.
  t.document.querySelector('.aw-annot-add').hidden = true;
  clickAt(t.window, p, 150, 85);
  await wait(t.window);
  assert.equal(popover(t.document).hidden, true);
  assert.equal(t.document.querySelector('.aw-annot-add').hidden, false);
  done(t);
});

test('a link, chip or button inside a mark keeps its own click; modified and double clicks are left alone', async () => {
  const t = await marked([['add the column', 'Which type?']]);
  const p = textIn(t.document, 'add the column');
  const link = t.document.createElement('a');
  link.href = '#x';
  link.textContent = 'docs';
  const btn = t.document.createElement('button');
  btn.textContent = 'copy';
  p.append(link, btn);
  let linkClicks = 0;
  link.addEventListener('click', (e) => { e.preventDefault(); linkClicks += 1; });
  clickAt(t.window, link, 150, 50);
  clickAt(t.window, btn, 150, 50);
  assert.equal(linkClicks, 1);
  assert.equal(popover(t.document).hidden, true);
  for (const mod of ['metaKey', 'ctrlKey', 'shiftKey', 'altKey']) {
    p.dispatchEvent(new t.window.MouseEvent('click', { bubbles: true, clientX: 150, clientY: 50, button: 0, detail: 1, [mod]: true }));
  }
  clickAt(t.window, p, 150, 50, { detail: 2 });
  assert.equal(popover(t.document).hidden, true);
  done(t);
});

test('pointer cursor: the stream carries a class while the pointer is over a mark', async () => {
  const t = await marked([['add the column', 'Which type?']]);
  const p = textIn(t.document, 'add the column');
  const move = (x, y, o = {}) => p.dispatchEvent(new t.window.MouseEvent('mousemove', { bubbles: true, clientX: x, clientY: y, buttons: 0, ...o }));
  move(150, 50);
  assert.ok(stream(t.document).classList.contains('aw-annot-over-mark'));
  move(400, 300);
  assert.ok(!stream(t.document).classList.contains('aw-annot-over-mark'));
  move(150, 50, { buttons: 1 });
  assert.ok(!stream(t.document).classList.contains('aw-annot-over-mark'), 'not while dragging a selection');
  move(150, 50);
  stream(t.document).dispatchEvent(new t.window.MouseEvent('mouseleave'));
  assert.ok(!stream(t.document).classList.contains('aw-annot-over-mark'));
  done(t);
});

test('one editor at a time: the tray\'s Edit and the popover hand over; Send waits for either', async () => {
  const t = await marked([['add the column', 'Which type?'], ['backfill it in batches', 'Size?']]);
  clickAt(t.window, textIn(t.document, 'add the column'), 150, 50);
  t.document.getElementById('chat-send').click();
  assert.equal(t.board.typed.length, 0, 'Send refuses while the popover is open');
  assert.equal(t.board.toasts.at(-1).severity, 'warning');
  assert.equal(items(t.document).length, 2);

  // The tray's Edit on the other note closes the popover.
  t.document.querySelectorAll('.aw-annot-item')[1].querySelector('.aw-annot-actions button').click();
  assert.equal(popover(t.document).hidden, true);
  assert.ok(t.document.querySelector('.aw-annot-item.editing'));
  assert.deepEqual(t.hl.flashed(), ['backfill it in batches']);

  // A click on a mark closes the tray's editor.
  clickAt(t.window, textIn(t.document, 'add the column'), 150, 50);
  assert.equal(popover(t.document).hidden, false);
  assert.equal(t.document.querySelector('.aw-annot-item.editing'), null);

  // Removing the note from the tray closes its popover.
  t.document.querySelector('.aw-annot-item .aw-annot-remove').click();
  assert.equal(popover(t.document).hidden, true);
  t.document.getElementById('chat-send').click();
  assert.equal(t.board.typed.length, 1, 'with no editor open Send goes');
  done(t);
});

test('a new note being written is not thrown away by a click on a mark', async () => {
  const t = await marked([['add the column', 'Which type?']]);
  selectText(t.window, 'drop the old table');
  t.document.dispatchEvent(new t.window.MouseEvent('mouseup', { bubbles: true }));
  await wait(t.window);
  t.document.querySelector('.aw-annot-add').click();
  popover(t.document).querySelector('textarea').value = 'half a thought';
  t.window.getSelection().removeAllRanges();
  clickAt(t.window, textIn(t.document, 'add the column'), 150, 50);
  assert.equal(popover(t.document).querySelector('textarea').value, 'half a thought');
  assert.equal(popover(t.document).querySelector('button[type=submit]').textContent, 'Add note');
  done(t);
});
