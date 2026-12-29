"use client"

import { createContext, useState, type ReactNode, type Dispatch, type SetStateAction } from "react"
import { initialPractice, type PracticeState } from "./practice-model"

export const PracticeMemory = createContext<
  [PracticeState, Dispatch<SetStateAction<PracticeState>>] | null
>(null)

// Survive a short-lived identity refresh when the tab goes into the background.
// Leaving the route, changing accounts and reloading all discard this memory.
export function PracticeSession({ children }: { children: ReactNode }) {
  const state = useState(() => initialPractice("hunter", Date.now()))
  return <PracticeMemory.Provider value={state}>{children}</PracticeMemory.Provider>
}
