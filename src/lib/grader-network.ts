const PROJECT_PATHS = new Set([
  '/', '/index.html', '/style.css', '/styles.css', '/main.js', '/script.js', '/app.js',
]);

export function isProjectRequestAllowed(requestUrl: string, projectOrigin: string, method: string): boolean {
  try {
    const target = new URL(requestUrl);
    return method === 'GET' && target.origin === projectOrigin && PROJECT_PATHS.has(target.pathname);
  } catch {
    return false;
  }
}
