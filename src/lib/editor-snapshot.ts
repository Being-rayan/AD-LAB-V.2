export interface TutorialEditorStore {
  takeSnapshot(): { files: Record<string, string> };
  documents: { get(): Record<string, { value?: unknown } | undefined> };
  currentDocument?: { get(): { filePath?: string } | undefined };
  setCurrentDocumentContent?(content: string): void;
}

/** Read the editor's painted CodeMirror text, then synchronously flush it to TutorialKit. */
export function getCurrentEditorFiles(
  store: TutorialEditorStore,
  root: ParentNode = document,
): Record<string, string> {
  const files: Record<string, string> = {};
  for (const [path, content] of Object.entries(store.takeSnapshot().files)) {
    files[path.replace(/^\/+/, '')] = content;
  }
  try {
    const docs = store.documents.get();
    for (const [path, doc] of Object.entries(docs)) {
      if (doc && typeof doc.value === 'string') files[path.replace(/^\/+/, '')] = doc.value;
    }

    const currentPath = store.currentDocument?.get()?.filePath;
    const editor = Array.from(root.querySelectorAll<HTMLElement>('.cm-editor'))
      .find((element) => element.getClientRects().length > 0);
    const content = editor?.querySelector<HTMLElement>('.cm-content');
    if (currentPath && content) {
      const lines = Array.from(content.querySelectorAll<HTMLElement>('.cm-line'));
      const visibleText = lines.length
        ? lines.map((line) => line.textContent || '').join('\n')
        : content.innerText.replace(/\r\n?/g, '\n');
      const path = currentPath.replace(/^\/+/, '');
      files[path] = visibleText;
      // `documents` is updated on a debounce. Updating the selected document
      // here flushes the text visible at click time into the editor/runner store.
      store.setCurrentDocumentContent?.(visibleText);
    }
  } catch {
    // Keep the freshest available store snapshot if the editor is unmounted.
  }
  return files;
}
