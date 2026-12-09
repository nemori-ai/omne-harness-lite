import { createContext, useContext } from 'react'

import { PROSE_TRANSLATIONS, type ProseTranslations } from './translations.ts'

export const WordsContext = createContext<ProseTranslations>(PROSE_TRANSLATIONS)

export const useWords = (): ProseTranslations => useContext(WordsContext)
