import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.ramapharmacy.inventory',
  appName: 'صيدلية راما',
  webDir: 'dist',
  android: {
    allowMixedContent: false
  }
};

export default config;
