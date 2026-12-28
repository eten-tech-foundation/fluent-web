import { createInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';

import enCommon from '../../public/locales/en/common.json';

/**
 * Serves the English locale file, so tests read what people read. Pass `{}` for a file that did
 * not load.
 */
export const initShippedI18n = (common: object = enCommon) =>
  createInstance()
    .use(initReactI18next)
    .init({
      lng: 'en',
      ns: ['common'],
      defaultNS: 'common',
      resources: { en: { common } },
      interpolation: { escapeValue: false },
    });
