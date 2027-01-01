import { en } from "./text.en.ts"
import { ru } from "./text.ru.ts"

const KEY = "stemroom.language"
/** Russian unless the user switched. Tests run without a browser and read the English words. */
const inBrowser = typeof document !== "undefined"
export const language = !inBrowser || localStorage.getItem(KEY) === "en" ? "en" : "ru"
export const text = language === "en" ? en : ru

if (inBrowser) document.documentElement.lang = language

export function switchLanguage() {
  localStorage.setItem(KEY, language === "en" ? "ru" : "en")
  location.reload()
}
