import { createContext, useContext } from 'react'

export const OutOfTouch = createContext(false)

export const useOutOfTouch = (): boolean => useContext(OutOfTouch)
