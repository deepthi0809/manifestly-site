(function (root) {
  function normalizePreferredName(value) {
    if (typeof value !== 'string') return null;
    const normalized = value.normalize('NFC').trim().replace(/\s+/gu, ' ');
    const length = [...normalized].length;
    if (!normalized || length > 40 || !/^[\p{L}\p{M}]+(?: [\p{L}\p{M}]+)*$/u.test(normalized)) return null;
    return normalized;
  }
  const api = { normalizePreferredName, isValidPreferredName: value => normalizePreferredName(value) !== null, message: 'Please use letters and spaces only.' };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ManifestlyProfileName = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
