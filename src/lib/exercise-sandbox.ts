interface FetchFixture {
  id: number;
  name: string;
}

type FetchMode = 'success' | 'not-found' | 'network-error';
const fetchLog: string[] = [];
let fetchMode: FetchMode = 'success';
let fetchFixture: FetchFixture = { id: 1, name: 'Test Student' };

export function resetExerciseFetch(fixture: FetchFixture): void {
  fetchLog.length = 0;
  fetchMode = 'success';
  fetchFixture = fixture;
}

export function setExerciseFetchMode(mode: FetchMode): void {
  fetchMode = mode;
}

export function exerciseFetchRequests(): string[] {
  return [...fetchLog];
}

class SandboxElement {
  readonly tagName: string;
  readonly attributes = new Map<string, string>();
  readonly children: Array<SandboxElement | string> = [];
  private ownText = '';
  private listeners = new Map<string, Array<(event: { target: SandboxElement }) => void>>();

  constructor(tagName: string, attrs: Record<string, string> = {}) {
    this.tagName = tagName.toUpperCase();
    for (const [key, value] of Object.entries(attrs)) this.attributes.set(key.toLowerCase(), value);
  }

  get id(): string { return this.attributes.get('id') || ''; }
  get textContent(): string { return this.ownText + this.children.map((child) => typeof child === 'string' ? child : child.textContent).join(''); }
  set textContent(value: string) { this.ownText = String(value); this.children.length = 0; }
  get innerText(): string { return this.textContent; }
  set innerText(value: string) { this.textContent = value; }
  get innerHTML(): string { return this.children.map((child) => typeof child === 'string' ? child : child.outerHTML).join(''); }
  set innerHTML(value: string) { this.ownText = ''; this.children.splice(0, this.children.length, ...parseMarkup(String(value))); }
  get outerHTML(): string {
    const attrs = [...this.attributes].map(([k, v]) => ` ${k}="${v}"`).join('');
    return `<${this.tagName.toLowerCase()}${attrs}>${this.innerHTML || this.ownText}</${this.tagName.toLowerCase()}>`;
  }

  appendText(text: string): void { this.children.push(decodeEntities(text)); }
  getAttribute(name: string): string | null { return this.attributes.get(name.toLowerCase()) ?? null; }
  setAttribute(name: string, value: string): void { this.attributes.set(name.toLowerCase(), String(value)); }
  addEventListener(type: string, handler: (event: { target: SandboxElement }) => void): void {
    const handlers = this.listeners.get(type) || [];
    handlers.push(handler);
    this.listeners.set(type, handlers);
  }
  click(): void { for (const handler of this.listeners.get('click') || []) handler({ target: this }); }
  querySelector(selector: string): SandboxElement | null { return this.querySelectorAll(selector)[0] || null; }
  querySelectorAll(selector: string): SandboxElement[] {
    const normalized = selector.trim();
    const match = (element: SandboxElement) => normalized.startsWith('#')
      ? element.id === normalized.slice(1)
      : normalized.startsWith('.')
        ? (element.getAttribute('class') || '').split(/\s+/).includes(normalized.slice(1))
        : element.tagName.toLowerCase() === normalized.toLowerCase();
    const result: SandboxElement[] = [];
    const visit = (parent: SandboxElement) => {
      for (const child of parent.children) {
        if (typeof child === 'string') continue;
        if (match(child)) result.push(child);
        visit(child);
      }
    };
    visit(this);
    return result;
  }
}

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

function decodeEntities(text: string): string {
  return text.replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'");
}

function parseMarkup(markup: string): SandboxElement[] {
  const root = new SandboxElement('root');
  const stack = [root];
  const token = /<!--[\s\S]*?-->|<\/?([a-z][\w:-]*)\b([^>]*)>|([^<]+)/gi;
  let match: RegExpExecArray | null;
  while ((match = token.exec(markup))) {
    if (match[0].startsWith('<!--')) continue;
    if (match[3] !== undefined) {
      stack[stack.length - 1].appendText(match[3]);
      continue;
    }
    const tag = match[1].toLowerCase();
    if (match[0][1] === '/') {
      for (let index = stack.length - 1; index > 0; index--) {
        if (stack[index].tagName.toLowerCase() === tag) { stack.length = index; break; }
      }
      continue;
    }
    const attrs: Record<string, string> = {};
    const attrText = match[2].replace(/\/$/, '');
    const attr = /([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
    let found: RegExpExecArray | null;
    while ((found = attr.exec(attrText))) attrs[found[1].toLowerCase()] = decodeEntities(found[2] ?? found[3] ?? found[4] ?? '');
    const element = new SandboxElement(tag, attrs);
    stack[stack.length - 1].children.push(element);
    if (tag === 'script') {
      const closePattern = /<\/script\s*>/ig;
      closePattern.lastIndex = token.lastIndex;
      const close = closePattern.exec(markup);
      if (close) {
        element.appendText(markup.slice(token.lastIndex, close.index));
        token.lastIndex = closePattern.lastIndex;
      }
      continue;
    }
    if (!VOID_TAGS.has(tag) && !/\/\s*$/.test(match[2])) stack.push(element);
  }
  return root.children.filter((child): child is SandboxElement => typeof child !== 'string');
}

export class SandboxDocument {
  private root: SandboxElement;
  readonly body: SandboxElement;

  constructor(markup = '') {
    this.root = new SandboxElement('document');
    this.root.children.push(...parseMarkup(markup));
    this.body = this.root.querySelector('body') || this.root;
  }
  createElement(tagName: string): SandboxElement { return new SandboxElement(tagName); }
  getElementById(id: string): SandboxElement | null { return this.root.querySelector(`#${id}`); }
  querySelector(selector: string): SandboxElement | null { return this.root.querySelector(selector); }
  querySelectorAll(selector: string): SandboxElement[] { return this.root.querySelectorAll(selector); }
}

export function installExerciseSandbox(): void {
  const sandbox = globalThis as typeof globalThis & { document?: unknown; DOMParser?: unknown };
  Object.defineProperty(sandbox, 'document', { configurable: false, writable: true, value: new SandboxDocument() });
  Object.defineProperty(sandbox, 'DOMParser', {
    configurable: false,
    writable: false,
    value: class { parseFromString(markup: string) { return new SandboxDocument(markup); } },
  });
  Object.defineProperty(sandbox, 'fetch', {
    configurable: false,
    writable: false,
    value: async (input: unknown) => {
      const url = new URL(String(input), 'https://jsonplaceholder.typicode.com').href;
      fetchLog.push(url);
      if (fetchMode === 'network-error') throw new TypeError('Simulated network failure');
      const parsed = new URL(url);
      const ok = fetchMode === 'success' && parsed.hostname === 'jsonplaceholder.typicode.com' &&
        parsed.pathname === `/users/${fetchFixture.id}`;
      return {
        ok,
        status: ok ? 200 : 404,
        async json() { return ok ? { id: fetchFixture.id, name: fetchFixture.name } : { message: 'Not found' }; },
      };
    },
  });
  for (const name of ['XMLHttpRequest', 'WebSocket', 'EventSource', 'Worker', 'SharedWorker', 'BroadcastChannel', 'WebTransport', 'RTCPeerConnection']) {
    try { Object.defineProperty(sandbox, name, { configurable: false, writable: false, value: undefined }); } catch { /* browser may expose a non-configurable API */ }
  }
}
