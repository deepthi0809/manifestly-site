import('./firebase-web.js').catch(error => {
  console.warn('Firebase Web SDK is unavailable. Guest mode remains available.', error);
  window.ManifestlyFirebase = null;
  window.dispatchEvent(new CustomEvent('manifestly-firebase-status', { detail: {
    status: navigator.onLine ? 'unavailable' : 'offline',
    message: navigator.onLine ? 'Google sign-in could not load. Guest mode and local data are available.' : 'Offline guest mode. Firebase will be available when you reconnect.',
    user: null, profile: { preferredName: '', cloudBackup: false },
  } }));
});
