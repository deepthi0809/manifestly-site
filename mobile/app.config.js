const fs = require('node:fs');
const path = require('node:path');

module.exports = ({ config }) => {
  const configuredFile = process.env.GOOGLE_SERVICES_JSON;
  const firebaseAndroid = configuredFile || path.join(__dirname, 'google-services.json');
  let enabled = false;
  let warning = '';

  if (fs.existsSync(firebaseAndroid)) {
    try {
      const googleServices = JSON.parse(fs.readFileSync(firebaseAndroid, 'utf8'));
      const expectedPackage = config.android?.package;
      const hasMatchingAndroidClient = (googleServices.client || []).some(client =>
        client.client_info?.android_client_info?.package_name === expectedPackage
      );
      const expectedProject = 'manifest-and-bloom';
      if (googleServices.project_info?.project_id !== expectedProject) {
        warning = `google-services.json is for Firebase project "${googleServices.project_info?.project_id || 'unknown'}"; expected "${expectedProject}".`;
      } else if (!hasMatchingAndroidClient) {
        const actualPackages = [...new Set((googleServices.client || [])
          .map(client => client.client_info?.android_client_info?.package_name)
          .filter(Boolean))];
        warning = `google-services.json has no Android client for "${expectedPackage}" (found: ${actualPackages.join(', ') || 'none'}). Register the configured package in Firebase and download its matching file.`;
      } else {
        enabled = true;
      }
    } catch (error) {
      warning = `Could not read GOOGLE_SERVICES_JSON: ${error.message}`;
    }
  }
  if (warning) console.warn(`[Manifest & Bloom] ${warning} Firebase sign-in is disabled for this build.`);

  const plugins = [...(config.plugins || [])];
  if (enabled) {
    for (const plugin of ['@react-native-firebase/app', '@react-native-firebase/auth', 'react-native-nitro-google-signin']) {
      if (!plugins.some(entry => (Array.isArray(entry) ? entry[0] : entry) === plugin)) plugins.push(plugin);
    }
  }
  return {
    ...config,
    plugins,
    android: { ...config.android, ...(enabled ? { googleServicesFile: configuredFile || './google-services.json' } : {}) },
    extra: { ...config.extra, firebaseAndroidConfigured: enabled },
  };
};
