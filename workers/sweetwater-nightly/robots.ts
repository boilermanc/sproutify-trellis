const parameters = new Set(['max-image-preview', 'max-snippet', 'max-video-preview', 'unavailable_after']);

// Each X-Robots-Tag field starts unscoped. A named crawler prefix applies
// to its entire directive list. Reports only claim general restrictions.
export function robotsBlocks(value: string | string[] | undefined, rule: 'nofollow' | 'noindex', agent?: string): boolean {
  if (!value) return false;
  return (Array.isArray(value) ? value : [value]).some(line => {
    let applies = true;
    for (const part of line.toLowerCase().split(',')) {
      let rules = part.trim();
      const prefix = /^([a-z*][a-z0-9_.*-]*)\s*:\s*/.exec(rules);
      if (prefix && !parameters.has(prefix[1])) {
        applies = prefix[1] === '*' || prefix[1] === agent?.toLowerCase();
        rules = rules.slice(prefix[0].length);
      }
      // The value of "max-image-preview: none" is not a standalone "none".
      if (applies && rules.replace(/:\s*/g, ':').split(/\s+/).some(token => token === rule || token === 'none')) {
        return true;
      }
    }
    return false;
  });
}
