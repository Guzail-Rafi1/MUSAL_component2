'use strict';

// The production app passes no sink. A future reviewed build can attach one
// without adding observational events to the existing submission payload.
function createWorkspaceObserver(publish) {
  if (typeof publish !== 'function') return {panels() {}, hint() {}, end() {}};
  const opened = new Map();
  let activity = null;
  function close(panel, now) {
    publish({type: 'tool_close', activity, panel, elapsed_ms: Math.round(now - opened.get(panel))});
    opened.delete(panel);
  }
  return {
    panels(id, panels) {
      activity = id;
      const now = performance.now();
      for (const panel of opened.keys()) if (!panels.includes(panel)) close(panel, now);
      for (const panel of panels) {
        if (opened.has(panel)) continue;
        opened.set(panel, now);
        publish({type: 'tool_open', activity, panel});
      }
    },
    hint() {
      publish({type: 'workspace_hint', activity});
    },
    end() {
      const now = performance.now();
      for (const panel of opened.keys()) close(panel, now);
      activity = null;
    }
  };
}

function editorText(editor) {
  const blocks = new Set(['DIV', 'P', 'H2', 'H3', 'LI', 'BLOCKQUOTE', 'UL', 'OL']);
  const text = (node) => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent;
    if (node.nodeName === 'BR') return '\n';
    const children = Array.from(node.childNodes, text).join('');
    return blocks.has(node.nodeName) ? children + '\n' : children;
  };
  return Array.from(editor.childNodes, text).join('').replaceAll('\u00a0', ' ').replace(/\n{3,}/g, '\n\n');
}

function cleanEditorMarkup(editor) {
  const allowed = new Set(['DIV', 'P', 'H2', 'H3', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'SPAN']);
  const copy = editor.cloneNode(true);
  for (const element of copy.querySelectorAll('*')) {
    if (!allowed.has(element.tagName)) {
      element.replaceWith(...element.childNodes);
      continue;
    }
    for (const attribute of Array.from(element.attributes)) element.removeAttribute(attribute.name);
  }
  return copy.innerHTML;
}

function setupRichEditor(editor, toolbar, signal, onChange) {
  let selection = null;
  function rememberSelection() {
    const selected = window.getSelection();
    if (selected?.rangeCount && editor.contains(selected.getRangeAt(0).commonAncestorContainer)) {
      selection = selected.getRangeAt(0).cloneRange();
    }
    if (document.activeElement !== editor) return;
    for (const control of toolbar.querySelectorAll('[aria-pressed]')) {
      control.setAttribute('aria-pressed', String(document.queryCommandState(control.dataset.edit)));
    }
  }
  document.addEventListener('selectionchange', rememberSelection, {signal});
  editor.addEventListener('input', onChange);
  editor.addEventListener('paste', (event) => {
    event.preventDefault();
    const text = event.clipboardData?.getData('text/plain');
    if (text) document.execCommand('insertText', false, text);
  });
  editor.addEventListener('drop', (event) => event.preventDefault());
  toolbar.addEventListener('pointerdown', (event) => {
    if (event.target.closest('button')) event.preventDefault(); // Preserve the document selection for pointer input.
  });
  toolbar.addEventListener('click', (event) => {
    const control = event.target.closest('[data-edit]');
    if (!control) return;
    editor.focus();
    if (selection && editor.contains(selection.commonAncestorContainer)) {
      const selected = window.getSelection();
      selected.removeAllRanges();
      selected.addRange(selection);
    }
    document.execCommand('styleWithCSS', false, false);
    document.execCommand(control.dataset.edit, false, control.dataset.block || null);
    onChange();
    rememberSelection();
  });
}
