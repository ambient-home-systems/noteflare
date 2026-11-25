import { createContext, useContext } from 'react'

/**
 * Whether a card's own buttons (actions, pin, ⋯, a reminder chip) are Tab stops. On the board they
 * are only while focus is inside that card, so Tab goes card by card (plus each card's checkboxes)
 * instead of through every action of every card. Everywhere else (the editor) they always are.
 */
export const CardTabContext = createContext(true)

/** The tabIndex for a card's own button: unchanged where it's a Tab stop, -1 where it isn't. */
export const useCardTabIndex = (): number | undefined => (useContext(CardTabContext) ? undefined : -1)
