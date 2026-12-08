const fs = require('node:fs');
const path = require('node:path');

module.exports = ({ config }) => {
  const firebaseAndroid = process.env.GOOGLE_SERVICES_JSON || path.join(__dirname, 'google-services.json');
  const enabled = fs.existsSync(firebaseAndroid);
  const plugins = [...(config.plugins || [])];
  if (enabled) {
    for (const plugin of ['@react-native-firebase/app', '@react-native-firebase/auth', 'react-native-nitro-google-signin']) {
      if (!plugins.some(entry => (Array.isArray(entry) ? entry[0] : entry) === plugin)) plugins.push(plugin);
    }
  }
  return {
    ...config,
    plugins,
    android: { ...config.android, ...(enabled ? { googleServicesFile: './google-services.json' } : {}) },
    extra: { ...config.extra, firebaseAndroidConfigured: enabled },
  };
};
