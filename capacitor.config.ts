import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.ashline.extraction',
  appName: 'ASHLINE',
  webDir: 'dist',
  ios: {
    contentInset: 'never',
    backgroundColor: '#090b0e',
    preferredContentMode: 'mobile',
    allowsLinkPreview: false,
    scrollEnabled: false,
  },
  plugins: {
    StatusBar: {
      overlaysWebView: true,
      style: 'DARK',
    },
  },
};

export default config;
