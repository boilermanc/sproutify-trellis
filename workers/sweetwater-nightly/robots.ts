// Keep values attached to their parameter. "max-image-preview: none" limits
// previews, while a standalone "none" means both nofollow and noindex.
export function robotsBlocks(value: string | undefined, rule: 'nofollow' | 'noindex', agent?: string): boolean {
  if (!value) return false;
  const prefix = agent ? agent.toLowerCase() + ':' : '';
  return value.toLowerCase().replace(/:\s*/g, ':').split(/[,\s]+/).some(token => {
    const directive = prefix && token.startsWith(prefix) ? token.slice(prefix.length) : token;
    return directive === rule || directive === 'none';
  });
}
