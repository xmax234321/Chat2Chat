import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.chat2chat.app',
  appName: 'Chat2Chat',
  webDir: '../web/dist',
  ios: {
    contentInset: 'automatic',
    backgroundColor: '#E8F2F4',
    scheme: 'Chat2Chat',
    scrollEnabled: false,
  },
  server: {
    androidScheme: 'https',
  },
  plugins: {
    CapacitorHttp: {
      enabled: true,
    },
    SplashScreen: {
      launchAutoHide: true,
      launchFadeOutDuration: 200,
      backgroundColor: '#E8F2F4',
      showSpinner: false,
    },
    StatusBar: {
      style: 'LIGHT',
      backgroundColor: '#E8F2F4',
      overlaysWebView: false,
    },
    Keyboard: {
      resize: 'native',
    },
  },
};

export default config;
