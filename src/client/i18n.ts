import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import pl from "./locales/pl.json";

i18n.use(initReactI18next).init({
  lng: "pl",
  fallbackLng: "pl",
  resources: { pl: { translation: pl } },
  // React already escapes what it renders.
  interpolation: { escapeValue: false },
  initAsync: false,
});

export const t = i18n.t.bind(i18n);
